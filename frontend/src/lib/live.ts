/**
 * Live prices on top of cached fares: which trips to ask about, and how a live quote
 * replaces a cached fare. Pure, so it can be unit-tested.
 */
import type { Fare, LiveOffer, LiveQuote, LiveTrip } from '../api/types';
import type { FareSet, ResultRow } from './results';

/** How many trips an armed search checks, unless the server allows fewer. */
export const LIVE_TRIPS_PER_SEARCH = 5;
/** Stored quotes asked about after each search: the cheapest fares first. */
export const LIVE_LOOKUP_LIMIT = 60;

/** The route and days of a fare, or null for a self-transfer (two tickets, two searches). */
export function liveTripOf(fare: Fare): LiveTrip | null {
  if (fare.self_transfer?.legs.length) return null;
  const depart = fare.departure_at.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(depart)) return null;
  return { origin: fare.origin, destination: fare.destination, depart, return: fare.return_at?.slice(0, 10) || null };
}

export function liveTripKey(trip: LiveTrip): string {
  return [trip.origin, trip.destination, trip.depart, trip.return ?? ''].join('|');
}

/** The distinct trips of some fares, in order, at most `limit`. */
export function liveTripsOf(fares: Fare[], limit: number): LiveTrip[] {
  const seen = new Set<string>();
  const trips: LiveTrip[] = [];
  for (const fare of fares) {
    const trip = liveTripOf(fare);
    if (!trip) continue;
    const key = liveTripKey(trip);
    if (seen.has(key)) continue;
    seen.add(key);
    trips.push(trip);
    if (trips.length >= limit) break;
  }
  return trips;
}

/** The live offer that stands in for a cached fare: a nonstop for a nonstop, else the cheapest. */
export function offerFor(fare: Fare, quote: LiveQuote): LiveOffer | null {
  return fare.transfers === 0 ? quote.nonstop : quote.cheapest;
}

/** The fare with its live price, or the fare as it was when no quote fits it. */
export function withLivePrice(fare: Fare, quote: LiveQuote | undefined): Fare {
  if (!quote) return fare;
  const offer = offerFor(fare, quote);
  if (!offer) return fare;
  return {
    ...fare,
    price: offer.price,
    transfers: offer.transfers,
    airlines: offer.airlines.length ? offer.airlines : fare.airlines,
    duration_minutes: offer.duration_minutes ?? fare.duration_minutes,
    found_at: quote.checked_at,
    live: { cached_price: fare.price, checked_at: quote.checked_at, link: quote.link },
  };
}

/** Every fare that has a live quote gets its live price; everything else is untouched. */
export function applyLive(set: FareSet | null, quotes: ReadonlyMap<string, LiveQuote>): FareSet | null {
  if (!set || quotes.size === 0) return set;
  let changed = false;
  const fares = set.fares.map(fare => {
    const trip = liveTripOf(fare);
    const priced = trip ? withLivePrice(fare, quotes.get(liveTripKey(trip))) : fare;
    if (priced !== fare) changed = true;
    return priced;
  });
  return changed ? { ...set, fares } : set;
}

/** What the row cost before its live price: the same total with the cached ticket in it. */
export function liveWas(row: ResultRow): number {
  const live = row.fare.live;
  if (!live || !(row.fare.price > 0)) return row.value;
  const scale = row.ticket / row.fare.price;
  return row.value + (live.cached_price - row.fare.price) * scale;
}
