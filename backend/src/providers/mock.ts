import type {
  AirportInfo, Fare, FareProvider, InboundQuery, InboundResult, NearbyAirport, OutboundQuery, OutboundResult, Place,
  TripQuery,
} from '../types.ts';
import { baggageOf, LONG_HAUL_KM } from './baggage.ts';
import { AIRLINE_POOL, AIRPORTS, COUNTRY_CODES, DESTINATIONS, LIS_FARES } from './mock-data.ts';
import type { MockAirport, MockDestination, MockFare } from './mock-data.ts';

/**
 * Deterministic fake fares, ported from the design prototype. Needs no token,
 * so the front end can integrate before Travelpayouts credentials exist.
 * Set `failNext` or `delayMs` to exercise loading and error states.
 */
export class MockProvider implements FareProvider {
  readonly name = 'mock';
  private readonly options: { delayMs?: number; now?: () => number };
  constructor(options: { delayMs?: number; now?: () => number } = {}) {
    this.options = options;
  }

  async searchInbound(query: InboundQuery): Promise<InboundResult> {
    if (this.options.delayMs) await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    const destination = DESTINATIONS.find((d) => d.iata === query.destination);
    const airports: Record<string, AirportInfo> = {};
    if (!destination) return { destination: query.destination, currency: 'EUR', fares: [], airports };
    airports[destination.iata] = describe(destination);
    const routes = AIRPORTS.map((airport) => ({ from: airport, to: destination as MockPlace }));
    const fares = this.routeFares(query, routes, airports);
    return { destination: destination.iata, currency: 'EUR', fares, airports };
  }

  /**
   * Every mock place is a destination. A route is priced exactly as the inbound
   * search prices it, so Lyon to Lisbon costs the same in both directions.
   */
  async searchOutbound(query: OutboundQuery): Promise<OutboundResult> {
    if (this.options.delayMs) await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    const origin = PLACES.find((place) => place.iata === query.origin);
    const airports: Record<string, AirportInfo> = {};
    if (!origin) return { origin: query.origin, currency: 'EUR', fares: [], airports };
    airports[origin.iata] = describe(origin);
    const routes = PLACES.map((place) => ({ from: asAirport(origin), to: place }));
    const fares = this.routeFares(query, routes, airports);
    return { origin: origin.iata, currency: 'EUR', fares, airports };
  }

  /** Fares for each route that fits the query; adds the far end of each to `airports`. */
  private routeFares(
    query: TripQuery, routes: { from: MockAirport; to: MockPlace }[], airports: Record<string, AirportInfo>,
  ): Fare[] {
    const now = this.options.now?.() ?? Date.now();
    const month = query.dateMode === 'exact' ? query.depart!.slice(0, 7) : query.month!;
    const kindFactor = query.dateMode === 'exact' ? 1.07 : query.flexKind === 'week' ? 0.96
      : query.flexKind === 'custom' ? ((query.length ?? 5) <= 2 ? 1.05 : (query.length ?? 5) >= 10 ? 0.97 : 1) : 1;
    const fares: Fare[] = [];
    for (const { from, to } of routes) {
      const km = distanceKm(from, to);
      if (from.iata === to.iata || km < 150) continue;
      const baseFares = to.iata === 'LIS' ? LIS_FARES[from.iata] ?? [] : generateFares(from, to);
      baseFares.forEach((base, index) => {
        const random = seededRandom(to.iata + from.iata + month + (query.flexKind ?? '') + index);
        const multiplier = (MONTH_FACTOR[month.slice(5)] ?? 1) * kindFactor * (0.93 + random() * 0.14)
          * (query.trip === 'oneway' ? 0.58 : 1);
        const [departDate, returnDate] = pickDates(query, random, now);
        if (!departDate) return;
        fares.push({
          origin: from.iata,
          destination: to.iata,
          price: Math.max(19, Math.round(base.p * multiplier)),
          transfers: base.s,
          airlines: base.a,
          departure_at: departDate,
          return_at: returnDate,
          duration_minutes: flightMinutes(km, base.s),
          found_at: new Date(now - (base.h + Math.floor(random() * 4)) * 3_600_000).toISOString(),
          link: `https://www.aviasales.com/search/${from.iata}${ddmm(departDate)}${to.iata}${ddmm(returnDate)}1`,
          baggage: mockBaggage(base.a[0], km, query.trip === 'round' ? 2 : 1),
        });
        airports[from.iata] = describe(from);
        airports[to.iata] = describe(to);
      });
    }
    return fares;
  }

  async searchPlaces(term: string, limit: number): Promise<Place[]> {
    const needle = term.toLowerCase();
    const places = new Map<string, Place>();
    for (const item of [...DESTINATIONS, ...AIRPORTS]) {
      const matches = item.iata.toLowerCase() === needle
        || item.city.toLowerCase().startsWith(needle) || item.airport.toLowerCase().startsWith(needle);
      if (matches && !places.has(item.iata)) places.set(item.iata, { ...describe(item), type: 'airport' });
    }
    return [...places.values()].slice(0, limit);
  }

  async nearbyAirports(lat: number, lon: number, radiusKm: number, limit: number): Promise<NearbyAirport[]> {
    return PLACES
      .map((place) => ({ ...describe(place), km: Math.round(distanceKm({ lat, lon }, place)) }))
      .filter((airport) => airport.km <= radiusKm)
      .sort((a, b) => a.km - b.km)
      .slice(0, limit);
  }
}

/** IATA codes for the mock airline names, so mock fares get the real bag policies. */
const MOCK_AIRLINE_CODES: Record<string, string> = {
  Iberia: 'IB', Vueling: 'VY', 'TAP Air Portugal': 'TP', Ryanair: 'FR', easyJet: 'U2', 'British Airways': 'BA',
  'Aer Lingus': 'EI', 'Air France': 'AF', Transavia: 'HV', KLM: 'KL', 'Brussels Airlines': 'SN', Lufthansa: 'LH',
  Eurowings: 'EW', 'Wizz Air': 'W6', LOT: 'LO', Austrian: 'OS', SAS: 'SK', Norwegian: 'DY', Finnair: 'AY',
  'ITA Airways': 'AZ', Aegean: 'A3', 'Turkish Airlines': 'TK', Delta: 'DL', United: 'UA',
  'American Airlines': 'AA', 'Air Canada': 'AC', 'Air Transat': 'TS',
};
const MOCK_LOW_COST = new Set(['VY', 'FR', 'U2', 'HV', 'EW', 'W6', 'DY', 'EI']);

/** A fare key like the real cache sends: low-cost fares carry no bags, long-haul fares one checked bag. */
function mockBaggage(airlineName: string | undefined, km: number, flights: number) {
  const airline = airlineName ? MOCK_AIRLINE_CODES[airlineName] : undefined;
  if (!airline) return null;
  const cabin = MOCK_LOW_COST.has(airline) ? 'H0' : 'H1';
  const checked = !MOCK_LOW_COST.has(airline) && km >= LONG_HAUL_KM ? 'L1_1_23' : 'L0';
  const link = `https://example.invalid/?static_fare_key=${encodeURIComponent(`TY|P1|${cabin}|${checked}|CH0|R0`)}`;
  return baggageOf({ link, airline, km, flights, currency: 'EUR' });
}

type MockPlace = MockAirport | MockDestination;

/** Every mock airport and destination, once each. */
const PLACES: MockPlace[] = [
  ...AIRPORTS, ...DESTINATIONS.filter((d) => !AIRPORTS.some((airport) => airport.iata === d.iata)),
];

/** Pricing region of a destination that is not also a mock origin airport. */
const REGION_BY_COUNTRY: Record<string, string> = {
  Portugal: 'iberia', Spain: 'iberia', Italy: 'southern', Greece: 'southern', 'Türkiye': 'southern',
  Ireland: 'british', Iceland: 'nordic',
};

function asAirport(place: MockPlace): MockAirport {
  if ('region' in place) return place;
  return { ...place, region: REGION_BY_COUNTRY[place.country] ?? 'western', land: 'eu' };
}

function describe(item: MockPlace): AirportInfo {
  return {
    iata: item.iata, name: item.airport, city: item.city, country: item.country,
    country_code: COUNTRY_CODES[item.country] ?? '', lat: item.lat, lon: item.lon,
  };
}

const MONTH_FACTOR: Record<string, number> = {
  '01': 0.86, '02': 0.88, '03': 1, '04': 1.12, '05': 1.06, '06': 1.22,
  '07': 1.35, '08': 1.38, '09': 1.1, '10': 1, '11': 0.9, '12': 1.24,
};

function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const x = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}

function flightMinutes(km: number, stops: number): number {
  const direct = 30 + (km / 800) * 60;
  return Math.round((stops ? direct * 1.3 + 100 : direct) / 5) * 5;
}

function generateFares(airport: MockAirport, destination: MockPlace): MockFare[] {
  const random = seededRandom('g' + airport.iata + destination.iata);
  const km = distanceKm(airport, destination);
  let base = (airport.land === 'na' ? 300 + km * 0.035 : 38 + km * 0.05) * (0.8 + random() * 0.5);
  const stops = (km > 2500 && random() < 0.5) || random() < 0.22 ? 1 : 0;
  if (stops) base *= 0.85;
  const pool = AIRLINE_POOL[airport.region] ?? ['Unknown'];
  const airlines = [pool[Math.floor(random() * pool.length)]!];
  if (random() < 0.35) {
    const second = pool[Math.floor(random() * pool.length)]!;
    if (second !== airlines[0]) airlines.push(second);
  }
  return [{ p: Math.round(base), s: stops, a: airlines, h: 3 + Math.floor(random() * 160) }];
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, days: number) => isoDate(Date.parse(date + 'T00:00:00Z') + days * 86_400_000);
const ddmm = (date: string | null) => (date ? date.slice(8, 10) + date.slice(5, 7) : '');

function pickDates(query: TripQuery, random: () => number, now: number): [string | null, string | null] {
  if (query.dateMode === 'exact') return [query.depart!, query.trip === 'oneway' ? null : query.return!];
  const [year, month] = query.month!.split('-').map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const earliest = addDays(isoDate(now), 2);
  const wantedWeekday = query.flexKind === 'weekend' ? 5 : query.flexKind === 'week' ? 6 : -1;
  const stay = query.flexKind === 'weekend' ? 2 : query.flexKind === 'week' ? 7 : query.length ?? 5;
  const candidates: string[] = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const date = isoDate(Date.UTC(year, month - 1, day));
    if (date < earliest) continue;
    if ((query.departFrom && date < query.departFrom) || (query.departTo && date > query.departTo)) continue;
    if (wantedWeekday < 0 || new Date(date + 'T00:00:00Z').getUTCDay() === wantedWeekday) candidates.push(date);
  }
  if (!candidates.length) return [null, null];
  const depart = candidates[Math.floor(random() * candidates.length)]!;
  return [depart, query.trip === 'oneway' ? null : addDays(depart, stay)];
}
