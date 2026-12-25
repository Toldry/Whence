/**
 * Turns a raw fare response plus the user's filters into one row per place on the open
 * side of the search: per origin airport for an inbound search, per destination for an
 * outbound one. Pure and UI-free so it can be unit-tested and reused by the list, the map
 * and empty states.
 */
import type { AirportInfo, Fare, FareBaggage, InboundResponse, TripType } from '../api/types';
import { distanceKm, estimateFlightMinutes, estimateGround, type GroundEstimate, type LatLon } from '../data/geo';
import type { HomeCity } from '../data/places';
import { formulaHomeFlight, pickHomeFlight, type HomeFareIndex, type HomeFlightPick } from './homeFlight';
import { countryCodeOf, regionsOfCountry } from '../data/regions';

export type OriginScope =
  | { type: 'anywhere' }
  /** Continent or subregion keys; an airport matches if it is in any of them. */
  | { type: 'region'; regions: string[] }
  /** ISO 3166 alpha-2 codes. */
  | { type: 'country'; countries: string[] }
  | { type: 'near'; lat: number; lon: number; radiusKm: number };

/**
 * inbound: one destination, every origin ("Anywhere → Lisbon").
 * outbound: one origin, every destination ("Lisbon → Anywhere"), after the ⇄ swap.
 */
export type Direction = 'inbound' | 'outbound';

export type StopsFilter = 'any' | '0' | '1';
export type SortKey = 'total' | 'price' | 'duration' | 'date' | 'fresh';

export const CABIN_MULTIPLIER: Record<string, number> = {
  Economy: 1, 'Premium economy': 1.6, Business: 3.1, First: 5.2,
};

export interface Travellers {
  adults: number;
  children: number;
  infants: number;
}

/** Bags the traveller is bringing; each one's estimated fee is added to the flight price. */
export interface BagChoice {
  /** A full-size cabin bag (overhead locker). */
  cabin: boolean;
  /** One checked bag. */
  checked: boolean;
}

export const NO_BAGS: BagChoice = { cabin: false, checked: false };

export interface ResultFilters {
  /**
   * Limits the open side: origins of an inbound search, destinations of an outbound one.
   * An inbound search with a home city also keeps the home airport (see isHomeAirport).
   */
  scope: OriginScope;
  stops: StopsFilter;
  /**
   * In EUR, after cabin and passenger scaling. Caps the flight price, or the total
   * trip cost (flight plus getting to the airport) when a home city is set.
   */
  maxPrice: number | null;
  airlines: string[];
  maxDurationHours: number | null;
  /** Inclusive YYYY-MM-DD bounds on the departure date; null or absent allows any. */
  departWindow?: { from: string; to: string } | null;
}

/** What computeRows needs of either direction's response. */
export interface FareSet {
  fares: Fare[];
  airports: Record<string, AirportInfo>;
  meta?: InboundResponse['meta'];
}

export interface ResultContext {
  /** Defaults to inbound. */
  direction?: Direction;
  response: FareSet | null;
  /** The destination of an inbound search; unused by an outbound one. */
  destination: LatLon | null;
  trip: TripType;
  cabin: string;
  travellers: Travellers;
  /** Home city for the "getting to the airport" estimate, or null when the toggle is off. */
  home: HomeCity | null;
  /** Bags to price in; absent means none. */
  bags?: BagChoice;
  /** Cached fares from home (indexHomeFares); absent or null prices that flight by formula. */
  homeFares?: HomeFareIndex | null;
  now: number;
}

export interface FareOption {
  fare: Fare;
  /** The row's place: the origin of an inbound fare, the destination of an outbound one. */
  airport: AirportInfo;
  /** Where the flight takes off, which is where the ground estimate goes to. */
  departure: AirportInfo;
  /** Flight distance. */
  km: number;
  durationMinutes: number;
  /** Ticket price for the whole party, EUR, before any bags. */
  ticket: number;
  /** Estimated fees for the chosen bags, whole party, EUR; 0 when none are chosen or all are included. */
  bagCost: number;
  /**
   * The chosen bags whose fee is unknown for this fare, so bagCost leaves them out.
   * Empty when every chosen bag is priced or included.
   */
  bagsUnpriced: (keyof BagChoice)[];
  /** Ticket plus bags for the whole party, EUR. Filters and sorting use this. */
  flight: number;
  ageHours: number | null;
  /** The hub when the fare is a self-transfer on separate tickets, else null. */
  via: AirportInfo | null;
}

export interface ResultRow extends FareOption {
  ground: GroundEstimate | null;
  /** How the flight from home is priced, when getting to the airport is a flight. */
  homeFlight: HomeFlightPick | null;
  /** Ground cost for the whole party, both ways on round trips, EUR. */
  groundCost: number;
  /** Typical fees for the chosen bags on the flight from home, whole party, EUR; 0 otherwise. */
  groundBagCost: number;
  total: number;
  /** The value the list and map rank on: total when home is set, otherwise flight. */
  value: number;
  /** A nonstop alternative when the cheapest option has a stop. */
  nonstopAlternative: FareOption | null;
  /** 0 (cheapest fifth) to 4 (priciest fifth). */
  tier: number;
}

/** Travellers who bring bags: infants on a lap get no allowance to add to. */
export function bagTravellers(t: Travellers): number {
  return t.adults + t.children;
}

/** Bag kinds in the order they are listed. */
export const BAG_KINDS = ['cabin', 'checked'] as const;

/**
 * One chosen bag on one flight. A fare's single ticket carries its bags through, so it
 * gets one line per kind; each separate ticket of a self-transfer, and the flight from
 * home, gets its own.
 */
export interface BagLine {
  kind: keyof BagChoice;
  /**
   * included: costs nothing, because the cabin is above economy or the fare says so.
   * fee: an estimated fee in `cost`. unpriced: not included and no fee is known.
   */
  state: 'included' | 'fee' | 'unpriced';
  /** Why an included bag is free. */
  reason?: 'cabin' | 'fare';
  /** Whole party, EUR; 0 unless state is fee. */
  cost: number;
  /** The fee is a typical one for any airline, as the flight's airline is unknown. */
  generic?: boolean;
}

/** Bag lines for one ticket with known (or unknown) baggage, for the whole party. */
export function bagLinesFor(
  baggage: FareBaggage | null | undefined, bags: BagChoice, cabin: string, travellers: Travellers,
): BagLine[] {
  return BAG_KINDS.filter(kind => bags[kind]).map((kind): BagLine => {
    // Cabins above economy include both kinds of bag on almost every airline.
    if (cabin !== 'Economy') return { kind, state: 'included', reason: 'cabin', cost: 0 };
    const included = kind === 'cabin' ? baggage?.cabin_bag : baggage?.checked_bag;
    if (included === true) return { kind, state: 'included', reason: 'fare', cost: 0 };
    const fee = kind === 'cabin' ? baggage?.cabin_bag_fee : baggage?.checked_bag_fee;
    if (fee == null) return { kind, state: 'unpriced', cost: 0 };
    return { kind, state: 'fee', cost: fee * bagTravellers(travellers) };
  });
}

/**
 * Typical fees for adding a bag on one flight, per traveller, EUR, for the flight from
 * home, whose airline is unknown. In line with the back end's table for full-service
 * and US carriers (backend/src/providers/baggage.ts).
 */
export const GENERIC_BAG_FEES = { cabin: 20, checked: 35, checkedLongHaul: 65 };
export const LONG_HAUL_KM = 3500;

/** Bag lines for the flight from home: typical fees, per flight, both ways on round trips. */
export function homeFlightBagLines(
  ground: GroundEstimate | null, bags: BagChoice, cabin: string, travellers: Travellers, trip: TripType,
): BagLine[] {
  if (ground?.mode !== 'flight') return [];
  const flights = trip === 'round' ? 2 : 1;
  return BAG_KINDS.filter(kind => bags[kind]).map((kind): BagLine => {
    if (cabin !== 'Economy') return { kind, state: 'included', reason: 'cabin', cost: 0 };
    const fee = kind === 'cabin' ? GENERIC_BAG_FEES.cabin
      : ground.km >= LONG_HAUL_KM ? GENERIC_BAG_FEES.checkedLongHaul : GENERIC_BAG_FEES.checked;
    return { kind, state: 'fee', cost: fee * flights * bagTravellers(travellers), generic: true };
  });
}

/** The bags of each separate ticket on a fare: one per self-transfer leg, else the fare's own. */
export function ticketBaggage(fare: Fare): (FareBaggage | null | undefined)[] {
  return fare.self_transfer?.legs.length ? fare.self_transfer.legs.map(leg => leg.baggage) : [fare.baggage];
}

/** Estimated fees for the chosen bags on one fare, for the whole party, on every ticket. */
export function bagCostFor(
  fare: Fare, bags: BagChoice, cabin: string, travellers: Travellers,
): { bagCost: number; bagsUnpriced: (keyof BagChoice)[] } {
  const lines = ticketBaggage(fare).flatMap(baggage => bagLinesFor(baggage, bags, cabin, travellers));
  return summariseBags(lines);
}

function summariseBags(lines: BagLine[]): { bagCost: number; bagsUnpriced: (keyof BagChoice)[] } {
  return {
    bagCost: lines.reduce((sum, line) => sum + line.cost, 0),
    bagsUnpriced: BAG_KINDS.filter(kind => lines.some(line => line.kind === kind && line.state === 'unpriced')),
  };
}

export function passengerFactor(t: Travellers): number {
  return t.adults + t.children * 0.85 + t.infants * 0.12;
}
export function groundPassengerFactor(t: Travellers): number {
  return t.adults + t.children * 0.6;
}

function inScope(airport: AirportInfo, scope: OriginScope): boolean {
  switch (scope.type) {
    case 'anywhere': return true;
    case 'region': return regionsOfCountry(countryCodeOf(airport)).some(r => scope.regions.includes(r));
    case 'country': {
      const code = countryCodeOf(airport);
      return !!code && scope.countries.includes(code);
    }
    case 'near': return distanceKm(scope, airport) <= scope.radiusKm;
  }
}

/** Every fare in the response, scaled for cabin and party, with no filters applied. */
export function fareOptions(ctx: ResultContext): FareOption[] {
  const { response, destination } = ctx;
  const outbound = ctx.direction === 'outbound';
  if (!response || (!outbound && !destination)) return [];
  const scale = (CABIN_MULTIPLIER[ctx.cabin] ?? 1) * passengerFactor(ctx.travellers);
  // A city code can stand for several airports, so skip a "flight" from one of them to another.
  const departures = outbound ? new Set(response.fares.map(fare => fare.origin)) : null;
  const options: FareOption[] = [];
  for (const fare of response.fares) {
    if (departures?.has(fare.destination)) continue;
    const airport = response.airports[outbound ? fare.destination : fare.origin];
    const departure = outbound ? response.airports[fare.origin] : airport;
    if (!airport || !departure) continue;
    const km = distanceKm(departure, outbound ? airport : destination!);
    const ticket = fare.price * scale;
    const { bagCost, bagsUnpriced } = bagCostFor(fare, ctx.bags ?? NO_BAGS, ctx.cabin, ctx.travellers);
    options.push({
      fare, airport, departure, km,
      durationMinutes: fare.duration_minutes ?? estimateFlightMinutes(km, fare.transfers),
      ticket, bagCost, bagsUnpriced,
      flight: ticket + bagCost,
      ageHours: fare.found_at ? (ctx.now - Date.parse(fare.found_at)) / 3.6e6 : null,
      via: fare.self_transfer ? response.airports[fare.self_transfer.via] ?? null : null,
    });
  }
  return options;
}

interface GroundPart {
  ground: GroundEstimate | null;
  groundCost: number;
  groundBagCost: number;
  homeFlight: HomeFlightPick | null;
}

/**
 * Getting to `airport` from the home city for the whole party, both ways on round trips,
 * and, when that is a flight, typical fees for the chosen bags on it. A flight is priced
 * from the search from home when it has the city, else by the distance formula.
 */
function groundFor(ctx: ResultContext, airport: AirportInfo, departDate: string): GroundPart {
  if (!ctx.home) return { ground: null, groundCost: 0, groundBagCost: 0, homeFlight: null };
  const estimate = estimateGround(ctx.home, airport);
  const round = ctx.trip === 'round';
  const bagLines = homeFlightBagLines(estimate, ctx.bags ?? NO_BAGS, ctx.cabin, ctx.travellers, ctx.trip);
  const groundBagCost = bagLines.reduce((sum, line) => sum + line.cost, 0);
  if (estimate.mode !== 'flight') {
    return {
      ground: estimate, groundBagCost, homeFlight: null,
      groundCost: estimate.cost * (round ? 2 : 1) * groundPassengerFactor(ctx.travellers),
    };
  }
  const homeFlight = (ctx.homeFares && pickHomeFlight(ctx.homeFares, ctx.home, airport, departDate))
    ?? formulaHomeFlight(estimate, airport, departDate);
  const transfer = homeFlight.transfer;
  const flights = (homeFlight.price + (round ? homeFlight.returnPrice : 0)) * passengerFactor(ctx.travellers);
  const transfers = (transfer?.cost ?? 0) * (round ? 2 : 1) * groundPassengerFactor(ctx.travellers);
  const ground: GroundEstimate = {
    ...estimate,
    cost: homeFlight.price,
    minutes: homeFlight.minutes + (transfer?.minutes ?? 0),
    basis: homeFlight.basis,
    // The way back of a round trip is always estimated.
    fromFare: homeFlight.basis === 'fare' && !round,
  };
  return { ground, groundCost: flights + transfers, groundBagCost, homeFlight };
}

/**
 * An inbound origin the traveller can reach from home by a short transfer: their own
 * airport. With a home city set it is always listed, whatever the "From" area says,
 * so the direct trip sits beside the ones that start with a train or bus to elsewhere.
 */
export function isHomeAirport(ctx: ResultContext, option: FareOption): boolean {
  return !!ctx.home && ctx.direction !== 'outbound' && estimateGround(ctx.home, option.departure).mode === 'transfer';
}

export function computeRows(ctx: ResultContext, filters: ResultFilters): ResultRow[] {
  const byPlace = new Map<string, FareOption[]>();
  const groundByDeparture = new Map<string, GroundPart>();
  const groundOf = (option: FareOption) => {
    // The flight from home depends on the day too.
    const day = option.fare.departure_at.slice(0, 10);
    const key = `${option.departure.iata}|${day}`;
    if (!groundByDeparture.has(key)) groundByDeparture.set(key, groundFor(ctx, option.departure, day));
    return groundByDeparture.get(key)!;
  };
  const doorToDoor = (option: FareOption) => {
    const { groundCost, groundBagCost } = groundOf(option);
    return option.flight + groundCost + groundBagCost;
  };
  for (const option of fareOptions(ctx)) {
    if (!inScope(option.airport, filters.scope) && !isHomeAirport(ctx, option)) continue;
    if (filters.departWindow) {
      const departDate = option.fare.departure_at.slice(0, 10);
      if (departDate < filters.departWindow.from || departDate > filters.departWindow.to) continue;
    }
    if (filters.stops === '0' && option.fare.transfers > 0) continue;
    if (filters.stops === '1' && option.fare.transfers > 1) continue;
    if (filters.maxPrice != null && doorToDoor(option) > filters.maxPrice) continue;
    if (filters.maxDurationHours != null && option.durationMinutes > filters.maxDurationHours * 60) continue;
    if (filters.airlines.length && !option.fare.airlines.some(a => filters.airlines.includes(a))) continue;
    const list = byPlace.get(option.airport.iata) ?? [];
    list.push(option);
    byPlace.set(option.airport.iata, list);
  }

  const rows: ResultRow[] = [];
  for (const options of byPlace.values()) {
    // Outbound options can leave from different airports, so the cheapest is the cheapest door to door.
    options.sort((a, b) => doorToDoor(a) - doorToDoor(b));
    const best = options[0];
    const nonstopAlternative = best.fare.transfers > 0 ? options.find(o => o.fare.transfers === 0) ?? null : null;
    const { ground, groundCost, groundBagCost, homeFlight } = groundOf(best);
    const total = doorToDoor(best);
    rows.push({
      ...best, ground, groundCost, groundBagCost, homeFlight, total,
      value: ctx.home ? total : best.flight, nonstopAlternative, tier: 0,
    });
  }
  assignTiers(rows);
  return rows;
}

const PALETTE_SIZE = 5;

/** Palette slot for price bin `bin` of `binCount`: cheapest is always green, dearest always red. */
export function tierForBin(bin: number, binCount: number): number {
  return binCount <= 1 ? 0 : Math.round(bin * (PALETTE_SIZE - 1) / (binCount - 1));
}

/**
 * Splits row values into up to five quintile bins and sets each row's palette tier.
 * Returns the bins' lower bounds, cheapest first. Thresholds that repeat or that equal
 * the cheapest value are merged, so the bins and the legend always rise strictly.
 */
export function assignTiers(rows: ResultRow[]): number[] {
  const values = rows.map(r => r.value).sort((a, b) => a - b);
  if (!values.length) return [];
  const quantile = (p: number) => values[Math.min(values.length - 1, Math.floor(p * values.length))];
  const thresholds: number[] = [];
  for (const t of [quantile(0.2), quantile(0.4), quantile(0.6), quantile(0.8)]) {
    // Compare whole euros so two bins never show the same legend label.
    if (Math.round(t) > Math.round(thresholds.at(-1) ?? values[0])) thresholds.push(t);
  }
  const binCount = thresholds.length + 1;
  for (const row of rows) row.tier = tierForBin(thresholds.filter(t => row.value >= t).length, binCount);
  return [values[0], ...thresholds];
}

const UNKNOWN_AGE = Number.POSITIVE_INFINITY;
export const SORTERS: Record<SortKey, (a: ResultRow, b: ResultRow) => number> = {
  total: (a, b) => a.total - b.total,
  price: (a, b) => a.flight - b.flight,
  duration: (a, b) => a.durationMinutes - b.durationMinutes,
  date: (a, b) => (Date.parse(a.fare.departure_at) - Date.parse(b.fare.departure_at)) || a.flight - b.flight,
  fresh: (a, b) => (a.ageHours ?? UNKNOWN_AGE) - (b.ageHours ?? UNKNOWN_AGE),
};

/** What a row's total leaves out or only guesses at, for the warnings on it. */
export interface PriceWarnings {
  /** The flight from home is priced by the distance formula, not a fare. */
  estimatedHomeFlight: boolean;
  /**
   * left-out: no checked bag is priced in, and some flight in the trip doesn't include one.
   * unpriced: a checked bag is chosen, but its fee on some ticket is unknown.
   */
  checkedBag: 'left-out' | 'unpriced' | null;
}

export function isEstimatedFlight(ground: GroundEstimate | null | undefined): boolean {
  return ground?.mode === 'flight' && !ground.fromFare;
}

export function priceWarnings(row: ResultRow, bags: BagChoice, cabin: string): PriceWarnings {
  let checkedBag: PriceWarnings['checkedBag'] = null;
  if (bags.checked) {
    if (row.bagsUnpriced.includes('checked')) checkedBag = 'unpriced';
  } else if (cabin === 'Economy') {
    // The flight from home has unknown bags; a fare's tickets say for themselves.
    const someTicketLacksBag = ticketBaggage(row.fare).some(baggage => baggage?.checked_bag !== true);
    if (someTicketLacksBag || row.ground?.mode === 'flight') checkedBag = 'left-out';
  }
  return { estimatedHomeFlight: isEstimatedFlight(row.ground), checkedBag };
}

/** Prices older than this get a warning on the row. */
export const STALE_ROW_HOURS = 6 * 24;
/** When the median age passes this, the list shows a banner. */
export const STALE_LIST_HOURS = 7 * 24;
