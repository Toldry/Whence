import { describe, expect, it } from 'vitest';
import type { Fare, LiveQuote } from '../src/api/types';
import { applyLive, liveTripKey, liveTripOf, liveTripsOf, liveWas, withLivePrice } from '../src/lib/live';
import type { ResultRow } from '../src/lib/results';

const fare = (over: Partial<Fare> = {}): Fare => ({
  origin: 'GUA', destination: 'JFK', price: 221, transfers: 0, airlines: ['Arajet'],
  departure_at: '2026-12-31T13:08:00-06:00', return_at: null, duration_minutes: 474,
  found_at: '2026-12-22T10:00:00Z', link: 'https://www.aviasales.com/search/GUA3112JFK1', ...over,
});
const quote: LiveQuote = {
  origin: 'GUA', destination: 'JFK', depart: '2026-12-31', return: null, currency: 'EUR',
  checked_at: '2026-12-25T12:00:00Z', link: 'https://www.google.com/travel/flights',
  cheapest: { price: 274, transfers: 1, airlines: ['American'], duration_minutes: 591, departure_at: null },
  nonstop: { price: 322, transfers: 0, airlines: ['Avianca'], duration_minutes: 275, departure_at: null },
};

describe('live prices', () => {
  it('reads the route and local days off a fare, and skips self-transfers', () => {
    expect(liveTripOf(fare({ return_at: '2027-01-05T09:00:00+01:00' })))
      .toEqual({ origin: 'GUA', destination: 'JFK', depart: '2026-12-31', return: '2027-01-05' });
    expect(liveTripOf(fare({ self_transfer: { via: 'MIA', layover_minutes: 120, legs: [fare() as never] } }))).toBeNull();
  });

  it('a nonstop fare takes the live nonstop, a fare with stops the cheapest', () => {
    const nonstop = withLivePrice(fare(), quote);
    expect(nonstop.price).toBe(322);
    expect(nonstop.airlines).toEqual(['Avianca']);
    expect(nonstop.live).toEqual({ cached_price: 221, checked_at: quote.checked_at, link: quote.link });
    expect(nonstop.found_at).toBe(quote.checked_at);
    expect(withLivePrice(fare({ transfers: 1 }), quote).price).toBe(274);
    // No live nonstop: the cached fare stands.
    expect(withLivePrice(fare(), { ...quote, nonstop: null })).toEqual(fare());
  });

  it('applies quotes by trip and leaves the set alone when none fit', () => {
    const set = { fares: [fare(), fare({ origin: 'SAL' })], airports: {} };
    const quotes = new Map([[liveTripKey(quote), quote]]);
    const applied = applyLive(set, quotes)!;
    expect(applied.fares.map(f => f.price)).toEqual([322, 221]);
    expect(applyLive(set, new Map())).toBe(set);
  });

  it('lists distinct trips up to a limit', () => {
    const trips = liveTripsOf([fare(), fare({ transfers: 1 }), fare({ origin: 'SAL' }), fare({ origin: 'SJO' })], 2);
    expect(trips.map(t => t.origin)).toEqual(['GUA', 'SAL']);
  });

  it('works out the cached total a live row replaced, scaled like the ticket', () => {
    const live = withLivePrice(fare(), quote);
    // Two travellers: the ticket is twice the fare, plus 50 to get to the airport.
    const row = { fare: live, ticket: 644, value: 694 } as ResultRow;
    expect(liveWas(row)).toBe(694 + (221 - 322) * 2);
  });
});
