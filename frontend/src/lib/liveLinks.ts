import type { Fare } from '../api/types';
import type { HomeCity } from '../data/places';
import type { ResultRow } from './results';
import type { HomeFlightPick } from './homeFlight';

/** One "Check ticket" button: a separate ticket to look up live. */
export interface LiveTicket {
  origin: string;
  destination: string;
  link: string;
  /** True for the flight from the home city, whose price is only an estimate. */
  fromHome: boolean;
}

const FALLBACK_SITE = 'https://www.aviasales.com';
/** "/search/LYS2512BCN28121": origin, DDMM, destination, optional return DDMM, then the party. */
const SEARCH_PATH = /^\/search\/[A-Z0-9]{3}\d{4}[A-Z0-9]{3}(?:\d{4})?(.*)$/;
/** Query parameters worth carrying over from the fare's link; the rest describe that one fare. */
const KEPT_PARAMS = ['marker'];

/**
 * Every ticket the trip needs, in travel order: the flight from home when the way to the
 * airport is a flight, then the fare's own ticket or its self-transfer legs.
 */
export function liveTickets(
  row: ResultRow, home: HomeCity | null, arrivalIata = row.fare.destination, currency?: string,
): LiveTicket[] {
  const fareTickets: LiveTicket[] = row.via && row.fare.self_transfer?.legs.length
    ? row.fare.self_transfer.legs.map(leg => ({
      origin: leg.origin, destination: leg.destination, link: leg.link, fromHome: false,
    }))
    : [{ origin: row.departure.iata, destination: arrivalIata, link: row.fare.link, fromHome: false }];
  const feeder = home && row.ground?.mode === 'flight'
    ? feederTicket(home, row.departure.iata, row.fare, row.homeFlight) : null;
  const tickets = feeder ? [feeder, ...fareTickets] : fareTickets;
  return currency ? tickets.map(ticket => ({ ...ticket, link: withCurrency(ticket.link, currency) })) : tickets;
}

/** Opens an Aviasales link in the currency Whence shows ("?currency=eur"); other links are left alone. */
export function withCurrency(link: string, currency: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  if (!/(^|\.)aviasales\.[a-z.]+$/.test(url.hostname)) return link;
  url.searchParams.set('currency', currency.toLowerCase());
  return url.toString();
}

/**
 * A live search for the flight from home to the departure airport, and back on the day
 * the main flight returns. With a pick it searches the day and airport the pick chose
 * (the cached fare's, or the latest day that should connect); without one, the same day.
 * Null when the home city has no code.
 */
export function feederTicket(
  home: HomeCity, departureIata: string, fare: Fare, pick?: HomeFlightPick | null,
): LiveTicket | null {
  const arrivalIata = pick?.landsAt.iata ?? departureIata;
  if (!home.iata || home.iata === arrivalIata) return null;
  const outDate = ddmm(pick?.departDate ?? fare.departure_at);
  if (!outDate) return null;
  const returnDate = fare.return_at ? ddmm(fare.return_at) : '';
  const { site, party, params } = linkParts(fare.link);
  const query = params.toString();
  const path = `/search/${home.iata}${outDate}${arrivalIata}${returnDate ?? ''}${party}`;
  return {
    origin: home.iata, destination: arrivalIata, fromHome: true,
    link: `${site}${path}${query ? `?${query}` : ''}`,
  };
}

/** The site, party code (adults, children, infants, cabin) and affiliate marker of a fare link. */
function linkParts(link: string): { site: string; party: string; params: URLSearchParams } {
  const params = new URLSearchParams();
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return { site: FALLBACK_SITE, party: '1', params };
  }
  for (const name of KEPT_PARAMS) {
    const value = url.searchParams.get(name);
    if (value) params.set(name, value);
  }
  const match = SEARCH_PATH.exec(url.pathname);
  const site = match ? url.origin : FALLBACK_SITE;
  return { site, party: match?.[1] || '1', params };
}

/** "2026-12-25T08:30:00+01:00" → "2512", read from the date as written (the airport's local day). */
function ddmm(isoDate: string): string | null {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(isoDate);
  return match ? `${match[2]}${match[1]}` : null;
}
