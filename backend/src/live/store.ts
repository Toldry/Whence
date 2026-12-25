import type { KvNamespaceLike } from '../kv-cache.ts';
import type { LiveQuote, LiveStore } from './types.ts';

/** In one Node process: quotes and counts last until it restarts. */
export class MemoryLiveStore implements LiveStore {
  private readonly quotes = new Map<string, LiveQuote>();
  private readonly counts = new Map<string, number>();

  async get(key: string): Promise<LiveQuote | null> { return this.quotes.get(key) ?? null; }
  async put(key: string, quote: LiveQuote): Promise<void> { this.quotes.set(key, quote); }
  async usage(month: string): Promise<number> { return this.counts.get(month) ?? 0; }
  async addUsage(month: string, count: number): Promise<number> {
    const total = (this.counts.get(month) ?? 0) + count;
    this.counts.set(month, total);
    return total;
  }
}

export interface KvLiveStoreOptions {
  kv: KvNamespaceLike;
  /** How long a quote is kept, in days. */
  keepDays: number;
  prefix?: string;
}

/**
 * Workers KV, shared by every isolate. The monthly count is a read-then-write, so two
 * checks in the same second can undercount by a few searches; the cap leaves room for that.
 */
export class KvLiveStore implements LiveStore {
  private readonly kv: KvNamespaceLike;
  private readonly keepSeconds: number;
  private readonly prefix: string;

  constructor({ kv, keepDays, prefix = 'live:v1:' }: KvLiveStoreOptions) {
    this.kv = kv;
    this.keepSeconds = Math.max(60, Math.round(keepDays * 86_400));
    this.prefix = prefix;
  }

  async get(key: string): Promise<LiveQuote | null> {
    return ((await this.kv.get(`${this.prefix}q:${key}`, 'json').catch(() => null)) as LiveQuote | null) ?? null;
  }

  async put(key: string, quote: LiveQuote): Promise<void> {
    await this.kv.put(`${this.prefix}q:${key}`, JSON.stringify(quote), { expirationTtl: this.keepSeconds })
      .catch((error: unknown) => console.warn('[live-store] write failed:', String(error)));
  }

  async usage(month: string): Promise<number> {
    const value = await this.kv.get(`${this.prefix}usage:${month}`, 'json').catch(() => null);
    return typeof value === 'number' ? value : 0;
  }

  async addUsage(month: string, count: number): Promise<number> {
    const total = (await this.usage(month)) + count;
    // Kept a little past the month's end, then dropped.
    await this.kv.put(`${this.prefix}usage:${month}`, JSON.stringify(total), { expirationTtl: 40 * 86_400 });
    return total;
  }
}
