/**
 * Exchange rates for showing prices in the user's currency.
 *
 * Fares arrive in EUR and are converted for display only. Rates come from Frankfurter
 * (https://frankfurter.dev), a free, key-less API that blends reference rates from central
 * banks and allows calls from the browser. The latest rates are cached in localStorage, and
 * a built-in table of approximate rates covers the first visit and any time the feed fails.
 */
import { useSyncExternalStore } from 'react';

const RATES_URL = 'https://api.frankfurter.dev/v2/rates';
const CACHE_KEY = 'whence.fx-rates';
const MAX_CACHE_AGE_MS = 12 * 60 * 60 * 1000;

/** Shown first in the menu, in this order; the rest follow alphabetically by name. */
export const POPULAR_CURRENCIES = ['EUR', 'GBP', 'USD', 'CHF', 'SEK', 'PLN'];

/**
 * Approximate units per EUR, used until live rates load. Rounded, and only good to a few
 * percent; the live feed replaces them.
 */
export const FALLBACK_RATES: Readonly<Record<string, number>> = {
  EUR: 1, GBP: 0.87, USD: 1.16, CHF: 0.93, SEK: 11, PLN: 4.25,
  NOK: 11.7, DKK: 7.46, ISK: 143, CZK: 24.3, HUF: 390, RON: 5.08, RSD: 117, TRY: 48, UAH: 48,
  ILS: 3.85, AED: 4.26, SAR: 4.35, QAR: 4.22, EGP: 55, MAD: 10.6, ZAR: 20.3,
  JPY: 175, CNY: 8.3, HKD: 9.05, TWD: 35.5, KRW: 1650, SGD: 1.5, MYR: 4.9, THB: 37.5, IDR: 19300,
  PHP: 67, VND: 30500, INR: 102, AUD: 1.77, NZD: 2, CAD: 1.61, MXN: 21.5, BRL: 6.3, CLP: 1100, COP: 4500,
};

/** Codes in the feed that are not money people pay with: metals, SDRs, test codes. */
const NOT_CURRENCIES = new Set([
  'XAU', 'XAG', 'XPT', 'XPD', 'XDR', 'XSU', 'XUA', 'XBA', 'XBB', 'XBC', 'XBD', 'XTS', 'XXX',
]);

/** Names that read better than the browser's own ("Polish Zloty"). */
const NAME_OVERRIDES: Record<string, string> = {
  EUR: 'Euro', GBP: 'British pound', USD: 'US dollar', CHF: 'Swiss franc', SEK: 'Swedish krona',
  PLN: 'Polish złoty', BAM: 'Bosnia-Herzegovina convertible mark',
};

export interface RateTable {
  /** Units of each currency per EUR. */
  rates: Record<string, number>;
  /** Date of the rates, YYYY-MM-DD; null for the built-in approximations. */
  date: string | null;
}

interface CachedRates extends RateTable { fetchedAt: number }

let table: RateTable = readCache() ?? { rates: { ...FALLBACK_RATES }, date: null };
const listeners = new Set<() => void>();

export function currentRates(): RateTable {
  return table;
}

export function rateFor(code: string): number | undefined {
  return table.rates[code];
}

/** The currency prices are shown in: the chosen one if it has a rate, else EUR. */
export function displayCurrency(code: string): string {
  return code in table.rates ? code : 'EUR';
}

/** Whether a code from a link can be kept: one with a rate, or any ISO currency whose rate may still load. */
export function isAcceptedCurrency(code: string): boolean {
  if (code in table.rates) return true;
  return isPayableCode(code) && supportedIsoCodes().has(code);
}

const displayNames = (() => {
  try {
    return new Intl.DisplayNames(['en-GB'], { type: 'currency' });
  } catch {
    return null;
  }
})();

export function currencyName(code: string): string {
  return NAME_OVERRIDES[code] ?? sentenceCaseUnit(displayNames?.of(code) ?? code);
}

/** "Australian Dollar" to "Australian dollar": the unit is a common noun; acronyms stay. */
function sentenceCaseUnit(name: string): string {
  return name.replace(/(\s)(\p{Lu})(\p{Ll}+)$/u, (_, space: string, first: string, rest: string) =>
    `${space}${first.toLowerCase()}${rest}`);
}

/** Codes in menu order: the popular ones, then the rest by name. */
export function menuCurrencies(rates: Record<string, number> = table.rates): string[] {
  const popular = POPULAR_CURRENCIES.filter(code => code in rates);
  const rest = Object.keys(rates)
    .filter(code => !POPULAR_CURRENCIES.includes(code))
    .sort((a, b) => currencyName(a).localeCompare(currencyName(b), 'en'));
  return [...popular, ...rest];
}

/** Matches a search against the code and the name, ignoring case and accents. */
export function matchesCurrency(code: string, query: string): boolean {
  const needle = fold(query.trim());
  if (!needle) return true;
  return fold(code).startsWith(needle) || fold(currencyName(code)).includes(needle);
}

/** Re-renders the caller when new rates arrive. */
export function useRates(): RateTable {
  return useSyncExternalStore(subscribe, currentRates, currentRates);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Turns the feed's rows into a rate table. Keeps only EUR-based rows for real currencies,
 * and always keeps EUR itself.
 */
export function parseRates(rows: unknown): RateTable | null {
  if (!Array.isArray(rows)) return null;
  const rates: Record<string, number> = { EUR: 1 };
  let date: string | null = null;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { base, quote, rate, date: rowDate } = row as Record<string, unknown>;
    if (base !== 'EUR' || typeof quote !== 'string' || !isPayableCode(quote)) continue;
    if (typeof rate !== 'number' || !(rate > 0) || !Number.isFinite(rate)) continue;
    rates[quote] = rate;
    if (typeof rowDate === 'string' && (!date || rowDate > date)) date = rowDate;
  }
  return Object.keys(rates).length > 1 ? { rates, date } : null;
}

/** Fetches the latest rates unless the cached ones are recent. Failures keep the current table. */
export async function refreshRates(fetcher: typeof fetch = fetch): Promise<void> {
  const cached = readCachedEntry();
  if (cached && Date.now() - cached.fetchedAt < MAX_CACHE_AGE_MS) return;
  try {
    const response = await fetcher(RATES_URL, { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const parsed = parseRates(await response.json());
    if (!parsed) return;
    setTable(parsed);
    writeCache({ ...parsed, fetchedAt: Date.now() });
  } catch {
    // Offline or blocked: the cached or built-in rates stay in use.
  }
}

/** Replaces the rate table and re-renders subscribers. Exported for tests. */
export function setTable(next: RateTable): void {
  table = next;
  for (const listener of listeners) listener();
}

function isPayableCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && !NOT_CURRENCIES.has(code);
}

let isoCodes: Set<string> | null = null;
function supportedIsoCodes(): Set<string> {
  if (!isoCodes) {
    try {
      isoCodes = new Set(Intl.supportedValuesOf('currency'));
    } catch {
      isoCodes = new Set(Object.keys(FALLBACK_RATES));
    }
  }
  return isoCodes;
}

function fold(text: string): string {
  // ł, ø and đ have no decomposed form, so NFD alone leaves them in place.
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/đ/g, 'd');
}

function readCachedEntry(): CachedRates | null {
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedRates;
    if (typeof value?.fetchedAt !== 'number' || !value.rates || typeof value.rates !== 'object') return null;
    return value;
  } catch {
    return null;
  }
}

function readCache(): RateTable | null {
  const cached = readCachedEntry();
  return cached ? { rates: cached.rates, date: cached.date ?? null } : null;
}

function writeCache(entry: CachedRates): void {
  try {
    globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage full or disabled: rates are fetched again next visit.
  }
}
