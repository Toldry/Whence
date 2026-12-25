import type { LiveClient, LiveQuote, LiveResult, LiveStore, LiveTrip } from './types.ts';

export interface LiveOptions {
  /** Searches allowed per calendar month (UTC), across every visitor. */
  monthlyCap: number;
  /** Trips one check may search. */
  maxPerCheck: number;
  /** A stored quote younger than this is reused by a check instead of searching again. */
  freshHours: number;
  /** The passphrase a check must carry; checks are refused while it is unset. */
  passphrase: string;
  currency: string;
  now?: () => Date;
}

export interface LiveStatus {
  /** True when both the SerpApi key and the passphrase are set. */
  configured: boolean;
  month: string;
  used: number;
  cap: number;
  remaining: number;
  max_per_check: number;
  fresh_hours: number;
}

/** A refused check; routes.ts turns `status` and `code` into the error response. */
export class LiveError extends Error {
  override name = 'LiveError';
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const IATA = /^[A-Z0-9]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** More than a check could need; lookups are free but each one reads the store. */
export const MAX_LOOKUP_TRIPS = 60;

export function liveKey(trip: LiveTrip, currency: string): string {
  return [trip.origin, trip.destination, trip.depart, trip.return ?? '', currency.toUpperCase()].join('|');
}

/** Validates and de-duplicates the trips of a request body. */
export function parseTrips(body: unknown, max: number): LiveTrip[] {
  const list = (body as { trips?: unknown } | null)?.trips;
  if (!Array.isArray(list) || list.length === 0) throw new LiveError(400, 'invalid_params', 'trips must be a non-empty list');
  if (list.length > max) throw new LiveError(400, 'invalid_params', `At most ${max} trips per request`);
  const seen = new Set<string>();
  const trips: LiveTrip[] = [];
  for (const item of list) {
    const raw = item as Record<string, unknown>;
    const trip: LiveTrip = {
      origin: String(raw.origin ?? '').toUpperCase(),
      destination: String(raw.destination ?? '').toUpperCase(),
      depart: String(raw.depart ?? ''),
      return: raw.return ? String(raw.return) : null,
    };
    if (!IATA.test(trip.origin) || !IATA.test(trip.destination) || !DAY.test(trip.depart)
      || (trip.return !== null && (!DAY.test(trip.return) || trip.return < trip.depart))) {
      throw new LiveError(400, 'invalid_params', 'Each trip needs origin, destination, depart (YYYY-MM-DD) and optional return');
    }
    const key = liveKey(trip, 'X');
    if (!seen.has(key)) { seen.add(key); trips.push(trip); }
  }
  return trips;
}

/** Compares without stopping at the first difference, so timing says nothing about the passphrase. */
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

/**
 * Live prices on demand. Every quote is stored, so a search is only ever paid for once:
 * lookups return stored quotes to anyone for free, and checks reuse fresh ones.
 */
export class LiveService {
  private readonly client: LiveClient | null;
  private readonly store: LiveStore;
  private readonly options: LiveOptions & { now: () => Date };

  constructor(client: LiveClient | null, store: LiveStore, options: LiveOptions) {
    this.client = client;
    this.store = store;
    this.options = { now: () => new Date(), ...options };
  }

  get configured(): boolean { return this.client !== null && this.options.passphrase !== ''; }

  private month(): string { return this.options.now().toISOString().slice(0, 7); }

  async status(): Promise<LiveStatus> {
    const used = await this.store.usage(this.month());
    return {
      configured: this.configured, month: this.month(), used, cap: this.options.monthlyCap,
      remaining: Math.max(0, this.options.monthlyCap - used),
      max_per_check: this.options.maxPerCheck, fresh_hours: this.options.freshHours,
    };
  }

  /** Stored quotes only; never searches. */
  async lookup(trips: LiveTrip[]): Promise<LiveResult[]> {
    return Promise.all(trips.map(async (trip) => {
      const quote = await this.store.get(liveKey(trip, this.options.currency));
      return { trip, quote, source: quote ? 'stored' as const : 'none' as const };
    }));
  }

  /** Searches the trips without a fresh stored quote, within the month's budget. */
  async check(trips: LiveTrip[], passphrase: string | null): Promise<{ results: LiveResult[]; status: LiveStatus }> {
    if (!this.configured || !this.client) {
      throw new LiveError(503, 'live_unconfigured', 'Live prices are not set up on this server.');
    }
    if (!passphrase || !sameSecret(passphrase, this.options.passphrase)) {
      throw new LiveError(401, 'bad_passphrase', 'The live-price passphrase is wrong.');
    }
    if (trips.length > this.options.maxPerCheck) {
      throw new LiveError(400, 'invalid_params', `At most ${this.options.maxPerCheck} trips per check`);
    }
    const { currency, freshHours } = this.options;
    const nowMs = this.options.now().getTime();
    const stored = await Promise.all(trips.map((trip) => this.store.get(liveKey(trip, currency))));
    const isFresh = (quote: LiveQuote | null) =>
      !!quote && nowMs - Date.parse(quote.checked_at) < freshHours * 3_600_000;
    const toSearch = trips.filter((_, index) => !isFresh(stored[index]));

    // Spend is counted before searching, so a failure part-way can't let usage pass the cap.
    const month = this.month();
    const remaining = Math.max(0, this.options.monthlyCap - (await this.store.usage(month)));
    const allowed = new Set(toSearch.slice(0, remaining));
    if (allowed.size) await this.store.addUsage(month, allowed.size);

    const client = this.client;
    const results = await Promise.all(trips.map(async (trip, index): Promise<LiveResult> => {
      const previous = stored[index];
      if (isFresh(previous)) return { trip, quote: previous, source: 'stored' };
      const fallback = { trip, quote: previous, source: previous ? 'stored' as const : 'none' as const };
      if (!allowed.has(trip)) return { ...fallback, error: 'budget' };
      try {
        const quote = await client.quote(trip, currency);
        await this.store.put(liveKey(trip, currency), quote);
        return { trip, quote, source: 'fresh' };
      } catch (error) {
        console.error('[live]', error instanceof Error ? error.message : String(error));
        return { ...fallback, error: 'upstream' };
      }
    }));
    return { results, status: await this.status() };
  }
}
