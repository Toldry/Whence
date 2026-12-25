/**
 * Prices the flight from the home city to a departure airport from cached fares: one
 * outbound search from home ("every destination from home") covers every airport it
 * has a fare to. Pure, so the list, the map and the live links agree.
 *
 *   home ──flight──▶ lands at A ──bus or transfer──▶ departure D ──the fare──▶ …
 *
 * A lands in D's city: D itself, or another airport there (GRU for VCP, Stansted for
 * Gatwick), in which case getting across is added.
 */
import type { AirportInfo, Fare } from '../api/types';
import {
  distanceKm, estimateFlightMinutes, estimateGround, FARE_DAY_PREMIUM,
  type GroundEstimate, type PriceBasis,
} from '../data/geo';
import type { HomeCity } from '../data/places';
import type { FareSet } from './results';

/** The flight from home may leave up to this many days before the fare it feeds. */
export const MAX_DAYS_EARLY = 3;
/** Time to land, collect bags and check in again for a separate ticket. */
export const CONNECTION_MINUTES = 180;
/**
 * A flight from home this short may connect on the same day, as a morning flight to an
 * afternoon departure. The cached fares carry no times, so that is not checked.
 */
export const SAME_DAY_MAX_MINUTES = 300;
/** Another airport in the same city counts only if it is this close by road. */
const MAX_TRANSFER_KM = 250;

export interface HomeFlightCandidate {
  fare: Fare;
  /** Where it lands. */
  airport: AirportInfo;
}

/** Cached fares from home, grouped by the city they land in. */
export type HomeFareIndex = Map<string, HomeFlightCandidate[]>;

const cityKey = (airport: Pick<AirportInfo, 'city' | 'country'>) => `${airport.city}|${airport.country}`.toLowerCase();

/** Groups an outbound search from home by the city each fare lands in. */
export function indexHomeFares(response: FareSet | null): HomeFareIndex {
  const index: HomeFareIndex = new Map();
  for (const fare of response?.fares ?? []) {
    // A cached ticket on separate tickets would need its own connection checked: skip it.
    if (fare.self_transfer) continue;
    const airport = response!.airports[fare.destination];
    if (!airport) continue;
    const key = cityKey(airport);
    const list = index.get(key) ?? [];
    list.push({ fare, airport });
    index.set(key, list);
  }
  return index;
}

export interface HomeFlightPick {
  /** fare: a cached fare on a day that connects. route: this route's cheapest day, plus a premium. */
  basis: PriceBasis;
  /** One way, one adult, EUR, the flight alone. */
  price: number;
  /** The way back on round trips, one adult, EUR. Always an estimate: no search covers it. */
  returnPrice: number;
  returnBasis: PriceBasis;
  /** The cached fare, when basis is fare. */
  fare: Fare | null;
  /** YYYY-MM-DD the flight from home leaves: the fare's day, or the latest day that should connect. */
  departDate: string;
  /** Where it lands; the departure airport itself unless another airport in its city was cheaper. */
  landsAt: AirportInfo;
  /** From landsAt to the departure airport, one way, one adult; null when it is the same airport. */
  transfer: GroundEstimate | null;
  /** Flight time, from the fare or estimated. */
  minutes: number;
  /** It leaves on the day of the fare it feeds, so the times need checking. */
  sameDay: boolean;
}

/** Days the flight from home must leave before the fare it feeds: 0 means the same day is possible. */
export function daysEarlyNeeded(minutes: number): number {
  return minutes <= SAME_DAY_MAX_MINUTES ? 0 : Math.ceil((minutes + CONNECTION_MINUTES) / (24 * 60));
}

/** YYYY-MM-DD plus `days`. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

interface Priced extends HomeFlightCandidate {
  transfer: GroundEstimate | null;
  minutes: number;
  /** Flight plus transfer, one adult. */
  door: number;
}

/**
 * The cheapest cached flight from home that should connect with a fare leaving
 * `departure` on `departDate`, or the route's cheapest day as an estimate, or null
 * when the search from home has nothing for that city.
 */
export function pickHomeFlight(
  index: HomeFareIndex, home: HomeCity, departure: AirportInfo, departDate: string,
): HomeFlightPick | null {
  const priced: Priced[] = [];
  for (const candidate of index.get(cityKey(departure)) ?? []) {
    let transfer: GroundEstimate | null = null;
    if (candidate.airport.iata !== departure.iata) {
      transfer = estimateGround(candidate.airport, departure);
      if (transfer.mode === 'flight' || transfer.km > MAX_TRANSFER_KM) continue;
    }
    const km = distanceKm(home, candidate.airport);
    const minutes = candidate.fare.duration_minutes ?? estimateFlightMinutes(km, candidate.fare.transfers);
    priced.push({ ...candidate, transfer, minutes, door: candidate.fare.price + (transfer?.cost ?? 0) });
  }
  if (!priced.length) return null;

  const day = departDate.slice(0, 10);
  const connecting = priced.filter(p => {
    const leaves = p.fare.departure_at.slice(0, 10);
    const latest = addDays(day, -daysEarlyNeeded(p.minutes + (p.transfer?.minutes ?? 0)));
    return leaves <= latest && leaves >= addDays(day, -MAX_DAYS_EARLY);
  });
  // Cheapest door to door; on a tie the later day, which means fewer nights away.
  const byDoor = (a: Priced, b: Priced) => a.door - b.door || b.fare.departure_at.localeCompare(a.fare.departure_at);
  const cheapestDay = [...priced].sort(byDoor)[0];
  const routeEstimate = Math.round(cheapestDay.fare.price * FARE_DAY_PREMIUM);
  const best = connecting.sort(byDoor)[0];
  if (best) {
    const leaves = best.fare.departure_at.slice(0, 10);
    return {
      basis: 'fare', price: best.fare.price, returnPrice: routeEstimate, returnBasis: 'route', fare: best.fare,
      departDate: leaves, landsAt: best.airport, transfer: best.transfer, minutes: best.minutes, sameDay: leaves === day,
    };
  }
  const early = daysEarlyNeeded(cheapestDay.minutes + (cheapestDay.transfer?.minutes ?? 0));
  return {
    basis: 'route', price: routeEstimate, returnPrice: routeEstimate, returnBasis: 'route', fare: null,
    departDate: addDays(day, -early), landsAt: cheapestDay.airport, transfer: cheapestDay.transfer,
    minutes: cheapestDay.minutes, sameDay: early === 0,
  };
}

/** The formula's flight from home, in the same shape, for when no cached fare reaches the city. */
export function formulaHomeFlight(ground: GroundEstimate, departure: AirportInfo, departDate: string): HomeFlightPick {
  const minutes = ground.minutes;
  const early = daysEarlyNeeded(minutes);
  return {
    basis: 'formula', price: ground.cost, returnPrice: ground.cost, returnBasis: 'formula', fare: null,
    departDate: addDays(departDate.slice(0, 10), -early), landsAt: departure, transfer: null, minutes, sameDay: early === 0,
  };
}

/**
 * The months an outbound search from home must cover so that every departure day in
 * [firstDay, lastDay] has MAX_DAYS_EARLY days before it: YYYY-MM, first and last.
 */
export function homeSearchMonths(firstDay: string, lastDay: string): { month: string; monthTo: string } {
  return { month: addDays(firstDay, -MAX_DAYS_EARLY).slice(0, 7), monthTo: lastDay.slice(0, 7) };
}
