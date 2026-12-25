import { displayCurrency, rateFor } from './currencies';

/** Formats a EUR amount in the chosen currency; EUR when that currency has no rate yet. */
export function formatMoney(amountEur: number, currency: string): string {
  const shown = displayCurrency(currency);
  return new Intl.NumberFormat('en-GB', {
    style: 'currency', currency: shown, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0, minimumFractionDigits: 0,
  }).format(Math.round(amountEur * (rateFor(shown) ?? 1)));
}

export function currencySymbol(currency: string): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find(part => part.type === 'currency')?.value ?? currency;
}

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours ? `${hours} h ${String(rest).padStart(2, '0')}` : `${rest} min`;
}

export function formatDay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}

export function formatMonth(yearMonth: string, style: 'long' | 'short' = 'long'): string {
  return new Date(`${yearMonth}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
}

export function formatAge(hours: number | null): string {
  if (hours === null) return 'age unknown';
  if (hours < 1) return 'just now';
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const km = (value: number) => `${Math.round(value).toLocaleString('en-GB')} km`;
