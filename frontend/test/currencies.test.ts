import { afterEach, describe, expect, it } from 'vitest';
import {
  FALLBACK_RATES, currentRates, displayCurrency, isAcceptedCurrency, matchesCurrency, menuCurrencies,
  parseRates, refreshRates, setTable,
} from '../src/lib/currencies';
import { formatMoney } from '../src/lib/format';

const original = currentRates();
afterEach(() => setTable(original));

describe('parseRates', () => {
  it('keeps EUR-based currency rows and drops metals and bad rows', () => {
    const table = parseRates([
      { date: '2026-12-24', base: 'EUR', quote: 'JPY', rate: 180.5 },
      { date: '2026-12-23', base: 'EUR', quote: 'BRL', rate: 6.1 },
      { date: '2026-12-24', base: 'EUR', quote: 'XAU', rate: 0.0004 },
      { date: '2026-12-24', base: 'USD', quote: 'GBP', rate: 0.75 },
      { date: '2026-12-24', base: 'EUR', quote: 'KRW', rate: -1 },
      null,
    ]);
    expect(table).toEqual({ rates: { EUR: 1, JPY: 180.5, BRL: 6.1 }, date: '2026-12-24' });
  });

  it('rejects responses with no usable rows', () => {
    expect(parseRates({ error: 'nope' })).toBeNull();
    expect(parseRates([])).toBeNull();
  });
});

describe('menu', () => {
  it('lists the popular currencies first, then the rest by name', () => {
    const codes = menuCurrencies({ EUR: 1, USD: 1.1, JPY: 170, AUD: 1.7, GBP: 0.9 });
    expect(codes).toEqual(['EUR', 'GBP', 'USD', 'AUD', 'JPY']);
  });

  it('matches searches by code or name, ignoring case and accents', () => {
    expect(matchesCurrency('JPY', 'jp')).toBe(true);
    expect(matchesCurrency('JPY', 'yen')).toBe(true);
    expect(matchesCurrency('PLN', 'zloty')).toBe(true);
    expect(matchesCurrency('JPY', 'dollar')).toBe(false);
    expect(matchesCurrency('USD', '  ')).toBe(true);
  });
});

describe('conversion', () => {
  it('converts with the loaded rate', () => {
    setTable({ rates: { EUR: 1, JPY: 200 }, date: '2026-12-24' });
    expect(formatMoney(100, 'JPY')).toBe('¥20,000');
  });

  it('shows euros for a currency with no rate rather than mislabelled amounts', () => {
    setTable({ rates: { EUR: 1 }, date: null });
    expect(displayCurrency('JPY')).toBe('EUR');
    expect(formatMoney(100, 'JPY')).toBe('€100');
  });

  it('accepts real currency codes from links and rejects made-up ones', () => {
    expect(isAcceptedCurrency('JPY')).toBe(true);
    expect(isAcceptedCurrency('XYZ')).toBe(false);
    expect(isAcceptedCurrency('XAU')).toBe(false);
  });

  it('has a built-in rate for every popular currency', () => {
    for (const code of ['EUR', 'GBP', 'USD', 'CHF', 'SEK', 'PLN']) expect(FALLBACK_RATES[code]).toBeGreaterThan(0);
  });

  it('loads live rates from the feed, and keeps the old ones when it fails', async () => {
    const ok = async () => new Response(JSON.stringify([{ date: '2026-12-24', base: 'EUR', quote: 'THB', rate: 38 }]));
    await refreshRates(ok as typeof fetch);
    expect(currentRates().rates.THB).toBe(38);
    const failing = async () => { throw new Error('offline'); };
    await refreshRates(failing as typeof fetch);
    expect(currentRates().rates.THB).toBe(38);
  });
});
