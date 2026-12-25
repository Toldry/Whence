/** Distance, flight-time and ground-transport estimates. All distances in km. */
import { COUNTRY_BY_CODE, countryCodeOf } from './regions';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Place extends LatLon {
  /** Country name; country_code wins when both are set. */
  country: string;
  country_code?: string;
  iata?: string;
}

export type GroundMode = 'transfer' | 'bus' | 'train' | 'flight';

/**
 * Where a ground leg's price comes from. fare: a cached fare for the flight from home on a
 * day that connects. route: cached fares on this route, but none on a day that connects,
 * so the month's cheapest plus FARE_DAY_PREMIUM. formula: distance rules only.
 * Only fare is a real price; the others are estimates.
 */
export type PriceBasis = 'fare' | 'route' | 'formula';

export interface GroundEstimate {
  mode: GroundMode;
  /** One way, per adult, EUR. */
  cost: number;
  minutes: number;
  km: number;
  /**
   * True when `cost` is real cached fares only. A flight from home without it is
   * flagged as an estimate (see isEstimatedFlight).
   */
  fromFare?: boolean;
  /** Where the price of a flight from home comes from; absent means formula. */
  basis?: PriceBasis;
}

const EARTH_RADIUS_KM = 6371;

export function distanceKm(a: LatLon, b: LatLon): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Rough block time: 30 min overhead + 800 km/h, plus a connection penalty. */
export function estimateFlightMinutes(km: number, transfers: number): number {
  const direct = 30 + (km / 800) * 60;
  return Math.round((transfers ? direct * 1.3 + 100 : direct) / 5) * 5;
}

/**
 * Places joined by road and rail. North and Central America are one (the Darién Gap
 * cuts South America off). Islands, the Caribbean and Oceania never reach anything.
 */
type Landmass = 'gb' | 'ie' | 'europe' | 'north-central-america' | 'south-america' | 'asia' | 'africa' | 'island';
/** Airport and city codes (TCI is Tenerife, REK Reykjavík) on islands with no road to the mainland. */
const ISLAND_AIRPORTS = new Set(['FNC', 'PDL', 'PMI', 'IBZ', 'TFS', 'TCI', 'LPA', 'ACE', 'FUE', 'KEF', 'REK']);
const ISLAND_COUNTRIES = new Set(['IS', 'MT', 'CY']);

function landmassOf(place: Place): Landmass {
  const code = countryCodeOf(place);
  if ((place.iata && ISLAND_AIRPORTS.has(place.iata)) || (code && ISLAND_COUNTRIES.has(code))) return 'island';
  if (code === 'GB') return 'gb';
  if (code === 'IE') return 'ie';
  // Istanbul and Thrace join Europe by road and rail, though the UN files Türkiye under Asia.
  if (code === 'TR') return 'europe';
  const country = code ? COUNTRY_BY_CODE[code] : undefined;
  switch (country?.subregion) {
    case 'northern-america': case 'central-america': return 'north-central-america';
    case 'south-america': return 'south-america';
    case 'caribbean': return 'island';
  }
  switch (country?.continent) {
    case 'asia': return 'asia';
    case 'africa': return 'africa';
    case 'oceania': return 'island';
    // Unknown countries keep the old behaviour: treated as mainland Europe.
    default: return 'europe';
  }
}

/** Where fares are priced from: the home's part of the world. */
type FareMarket = 'europe' | 'north-america' | 'central-america' | 'south-america' | 'asia' | 'africa';

/**
 * Median cached one-way economy fare (EUR) by straight-line distance and home market,
 * from about 4,700 Travelpayouts fares out of 34 home cities (Feb 2027, measured Dec 2026).
 * Each is the cheapest day of its month, so FARE_DAY_PREMIUM turns it into a price on a
 * given day. Central America is dear at every distance: few airlines, little competition.
 */
const FARE_KM = [600, 1200, 2000, 3250, 5000, 7000, 9500, 14000];
const MEDIAN_FARE: Record<FareMarket, number[]> = {
  europe: [40, 48, 64, 112, 177, 369, 415, 529],
  'north-america': [72, 95, 99, 157, 265, 311, 458, 488],
  'central-america': [266, 280, 280, 285, 391, 550, 716, 745],
  'south-america': [40, 120, 144, 213, 279, 363, 557, 776],
  asia: [68, 110, 139, 177, 276, 380, 400, 639],
  africa: [72, 83, 90, 229, 348, 405, 490, 578],
};
/** A fare on one chosen day costs about this much more than the month's cheapest day. */
export const FARE_DAY_PREMIUM = 1.25;

function fareMarketOf(place: Place): FareMarket {
  const country = COUNTRY_BY_CODE[countryCodeOf(place) ?? ''];
  switch (country?.subregion) {
    case 'northern-america': return 'north-america';
    case 'central-america': case 'caribbean': return 'central-america';
    case 'south-america': return 'south-america';
  }
  switch (country?.continent) {
    case 'asia': case 'oceania': return 'asia';
    case 'africa': return 'africa';
    default: return 'europe';
  }
}

/** Typical one-way economy fare for one adult on a chosen day, EUR, when no cached fare is known. */
export function estimateFlightFare(from: Place, to: Place): number {
  const km = distanceKm(from, to);
  const medians = MEDIAN_FARE[fareMarketOf(from)];
  let median = medians[0];
  if (km >= FARE_KM[FARE_KM.length - 1]) median = medians[medians.length - 1];
  else {
    for (let i = 1; i < FARE_KM.length; i++) {
      if (km > FARE_KM[i]) continue;
      const share = Math.max(0, (km - FARE_KM[i - 1]) / (FARE_KM[i] - FARE_KM[i - 1]));
      median = medians[i - 1] + share * (medians[i] - medians[i - 1]);
      break;
    }
  }
  return Math.round(median * FARE_DAY_PREMIUM);
}

/** Cheapest usual way from a home city to an airport, one way, per adult. */
export function estimateGround(home: Place, airport: Place): GroundEstimate {
  const roadKm = distanceKm(home, airport) * 1.2;
  const homeLand = landmassOf(home);
  const airportLand = landmassOf(airport);
  const viaChannelTunnel = (homeLand === 'gb' && airportLand === 'europe') || (homeLand === 'europe' && airportLand === 'gb');
  const reachableOverland = (homeLand === airportLand && homeLand !== 'island') || (viaChannelTunnel && roadKm < 800);
  const km = Math.round(roadKm);

  if (roadKm < 45) return { mode: 'transfer', cost: 9, minutes: 50, km };
  if (reachableOverland && roadKm < 220 && !viaChannelTunnel) {
    return { mode: 'bus', cost: Math.round(6 + roadKm * 0.07), minutes: Math.round((roadKm / 65) * 60 + 25), km };
  }
  // Fast intercity trains are a European thing; elsewhere a long trip overland is a coach.
  const trains = homeLand === 'europe' || homeLand === 'gb' || homeLand === 'ie';
  if (reachableOverland && !trains && roadKm < 700) {
    return { mode: 'bus', cost: Math.round(6 + roadKm * 0.07), minutes: Math.round((roadKm / 60) * 60 + 25), km };
  }
  if (reachableOverland && trains && roadKm < 1150) {
    return {
      mode: 'train',
      cost: Math.round(14 + roadKm * 0.105 + (viaChannelTunnel ? 30 : 0)),
      minutes: Math.round((roadKm / 115) * 60 + 45),
      km,
    };
  }
  return {
    mode: 'flight', cost: estimateFlightFare(home, airport), minutes: Math.round((roadKm / 750) * 60 + 150), km,
    basis: 'formula',
  };
}
