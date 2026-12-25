import type { FareBaggage } from '../types.ts';

/**
 * What a cached fare includes for bags, and a rough fee for adding the ones it lacks.
 *
 * Inclusion comes from the `static_fare_key` that prices_for_dates puts in each
 * booking link. It is undocumented; measured live in Dec 2026 over ~3,000 fares, it
 * reads e.g. `TY|P1|H0|L1_1_23|CH0|R0|TBC1`:
 *  - P  personal item (under the seat)        P0 / P1 (P1_JW also seen)
 *  - H  full-size cabin bag (overhead locker) H0 / H1
 *  - L  checked bags: L0 none, or L1_<pieces>_<total kg>, kg 0 when unknown
 *  - CH changes allowed, R refunds allowed
 * Low-cost carriers come back H0 L0 as expected (Ryanair, Wizz, easyJet, Frontier)
 * and Gulf carriers L1_1_23 or L1_2_46. But H0 also turns up on Lufthansa and Air
 * France fares that always include a cabin bag, so a 0 can mean "not stated". The
 * policy table below overrides that for airlines whose every economy fare includes
 * a cabin bag, and H0 counts as unknown for airlines it does not list.
 *
 * Fees are typical prices for adding a bag while booking, in EUR, per traveller and
 * per flight, gathered from airline sites and comparison guides in Dec 2026. Low-cost
 * carriers price bags by route, date and demand, so expect the real fee to be off by
 * a third or more. They are estimates and the API labels them as such.
 */

interface BagPolicy {
  /** Every economy fare includes a full-size cabin bag. */
  cabinIncluded?: boolean;
  /** Adding a cabin bag; null when it cannot be bought on its own (e.g. United Basic). */
  cabinFee?: number | null;
  /** Adding one checked bag, short haul. */
  checkedFee: number;
  /** Adding one checked bag on flights of LONG_HAUL_KM or more. Defaults to checkedFee. */
  checkedFeeLongHaul?: number;
}

export const LONG_HAUL_KM = 3500;

const LOW_COST_EUROPE: Record<string, BagPolicy> = {
  FR: { cabinFee: 20, checkedFee: 35 }, // Ryanair
  RK: { cabinFee: 20, checkedFee: 35 }, // Ryanair UK
  AL: { cabinFee: 20, checkedFee: 35 }, // Malta Air (Ryanair)
  MW: { cabinFee: 20, checkedFee: 35 }, // Malta Air, as Aviasales codes it
  OE: { cabinFee: 20, checkedFee: 35 }, // Lauda (Ryanair)
  LW: { cabinFee: 20, checkedFee: 35 }, // Lauda Europe (Ryanair)
  RR: { cabinFee: 20, checkedFee: 35 }, // Buzz (Ryanair)
  U2: { cabinFee: 15, checkedFee: 30 }, // easyJet
  EC: { cabinFee: 15, checkedFee: 30 }, // easyJet Europe
  DS: { cabinFee: 15, checkedFee: 30 }, // easyJet Switzerland
  W6: { cabinFee: 18, checkedFee: 28 }, // Wizz Air
  W4: { cabinFee: 18, checkedFee: 28 }, // Wizz Air Malta
  W9: { cabinFee: 18, checkedFee: 28 }, // Wizz Air UK
  '5W': { cabinFee: 18, checkedFee: 28 }, // Wizz Air Abu Dhabi
  VY: { cabinFee: 15, checkedFee: 30 }, // Vueling
  HV: { cabinFee: 15, checkedFee: 30 }, // Transavia
  TO: { cabinFee: 15, checkedFee: 30 }, // Transavia France
  EW: { cabinFee: 15, checkedFee: 30 }, // Eurowings
  E6: { cabinFee: 15, checkedFee: 30 }, // Eurowings Europe (Malta)
  V7: { cabinFee: 15, checkedFee: 28 }, // Volotea
  PC: { cabinFee: 12, checkedFee: 25 }, // Pegasus
  VF: { cabinFee: 12, checkedFee: 25 }, // AJet
  DY: { cabinFee: 15, checkedFee: 30 }, // Norwegian
  D8: { cabinFee: 15, checkedFee: 30 }, // Norwegian Air International
  EI: { cabinFee: 15, checkedFee: 30 }, // Aer Lingus Saver fares
  LS: { cabinIncluded: true, checkedFee: 35 }, // Jet2
  BT: { cabinIncluded: true, checkedFee: 30 }, // airBaltic
  XQ: { cabinIncluded: true, checkedFee: 25 }, // SunExpress
  GQ: { cabinIncluded: true, checkedFee: 25 }, // Sky Express
  DE: { cabinIncluded: true, checkedFee: 35, checkedFeeLongHaul: 70 }, // Condor
  FI: { cabinIncluded: true, checkedFee: 40, checkedFeeLongHaul: 60 }, // Icelandair
  BF: { cabinIncluded: true, checkedFee: 70 }, // French Bee
  TR: { cabinIncluded: true, checkedFee: 35, checkedFeeLongHaul: 60 }, // Scoot
};

const LOW_COST_AMERICAS: Record<string, BagPolicy> = {
  F9: { cabinFee: 55, checkedFee: 50 }, // Frontier
  NK: { cabinFee: 50, checkedFee: 45 }, // Spirit
  G4: { cabinFee: 40, checkedFee: 40 }, // Allegiant
  JA: { cabinFee: 25, checkedFee: 30 }, // JetSMART
  G3: { cabinIncluded: true, checkedFee: 25 }, // Gol
  AD: { cabinIncluded: true, checkedFee: 25 }, // Azul
};

/** US majors: first checked bag about $35-40 at home, about $75 across an ocean on basic fares. */
const US_MAJORS: Record<string, BagPolicy> = {
  AA: { cabinIncluded: true, checkedFee: 33, checkedFeeLongHaul: 70 },
  DL: { cabinIncluded: true, checkedFee: 33, checkedFeeLongHaul: 70 },
  AS: { cabinIncluded: true, checkedFee: 33 },
  WN: { cabinIncluded: true, checkedFee: 33 },
  // Basic Economy allows no cabin bag, and one cannot be bought on its own.
  UA: { cabinFee: null, checkedFee: 33, checkedFeeLongHaul: 70 },
  B6: { cabinFee: null, checkedFee: 33, checkedFeeLongHaul: 70 },
};

/** Full-service carriers: a cabin bag on every economy fare, checked bags extra on light fares. */
const FULL_SERVICE = Object.fromEntries([
  'LH', 'LX', 'OS', 'SN', 'EN', '4Y', 'AF', 'KL', 'BA', 'IB', 'I2', 'TP', 'AZ', 'SK', 'AY', 'LO', 'TK',
  'A3', 'OA', 'OU', 'JU', 'RO', 'LY', 'AT', 'MS', 'ET', 'EK', 'QR', 'EY', 'SV', 'GF', 'WY', 'SQ', 'CX',
  'TG', 'AC', 'AM', 'LA', 'AV', 'CM', 'NH', 'JL', 'KE', 'OZ', 'QF', 'NZ', 'UX', 'VS', 'RJ', 'J2', 'MU',
  'CA', 'CZ', 'SA', 'KQ', 'AI', 'PR', 'VN', 'MH', 'GA', 'UL', 'PK', 'BG', 'HU',
].map((code): [string, BagPolicy] => [code, { cabinIncluded: true, checkedFee: 40, checkedFeeLongHaul: 70 }]));

export const BAG_POLICIES: Record<string, BagPolicy> = {
  ...FULL_SERVICE, ...US_MAJORS, ...LOW_COST_EUROPE, ...LOW_COST_AMERICAS,
};

export interface FareKeyBags {
  cabinBag: boolean;
  checkedBag: boolean;
  checkedPieces: number | null;
  /** Per piece; null when the key gives 0. */
  checkedKg: number | null;
}

/** Reads the bag part of a link's static_fare_key, or null when there is none. */
export function parseFareKey(link: string | undefined): FareKeyBags | null {
  const match = /[?&]static_fare_key=([^&]*)/.exec(link ?? '');
  if (!match) return null;
  let key: string;
  try {
    key = decodeURIComponent(match[1]!.replace(/\+/g, ' '));
  } catch {
    return null;
  }
  const parts = new Map<string, string>();
  for (const part of key.split('|')) {
    const name = /^[A-Z]+/.exec(part)?.[0];
    if (name) parts.set(name, part.slice(name.length));
  }
  const cabin = parts.get('H');
  const checked = parts.get('L');
  if (cabin === undefined || checked === undefined) return null;
  const [flag, pieces, kg] = checked.split('_').map(Number);
  const checkedBag = (flag ?? 0) > 0;
  const pieceCount = checkedBag && pieces && pieces > 0 ? pieces : null;
  return {
    cabinBag: cabin.startsWith('1'),
    checkedBag,
    checkedPieces: pieceCount,
    checkedKg: pieceCount && kg && kg > 0 ? Math.round(kg / pieceCount) : null,
  };
}

export interface FlightBagInput {
  link: string | undefined;
  /** IATA carrier code, if the upstream gave one. */
  airline: string | undefined;
  /** Great-circle distance of the flight, for picking the long-haul fee. */
  km: number | null;
  /** Flights the fee is paid on: 2 for a round trip, 1 one way. */
  flights: number;
  /** Fees are in EUR; any other response currency leaves them out. */
  currency: string;
}

/** What one ticket includes, and the estimated fee per traveller for the whole ticket. */
export function baggageOf(input: FlightBagInput): FareBaggage | null {
  const key = parseFareKey(input.link);
  if (!key) return null;
  const policy = input.airline ? BAG_POLICIES[input.airline] : undefined;
  const feesKnown = input.currency.toUpperCase() === 'EUR' && policy !== undefined;

  const cabinBag = key.cabinBag || policy?.cabinIncluded ? true : policy ? false : null;
  const cabinFee = cabinBag === true ? 0
    : cabinBag === false && feesKnown && policy.cabinFee != null ? policy.cabinFee * input.flights : null;

  const longHaul = input.km != null && input.km >= LONG_HAUL_KM;
  const checkedFee = key.checkedBag ? 0
    : feesKnown ? (longHaul ? policy.checkedFeeLongHaul ?? policy.checkedFee : policy.checkedFee) * input.flights
      : null;

  return {
    cabin_bag: cabinBag,
    checked_bag: key.checkedBag,
    checked_bag_pieces: key.checkedPieces,
    checked_bag_kg: key.checkedKg,
    cabin_bag_fee: cabinFee,
    checked_bag_fee: checkedFee,
  };
}

/**
 * Two separate tickets: a bag is included only if both include it, and adding one
 * means paying on both. Unknown on either leg makes the whole trip unknown.
 */
export function combineBaggage(legs: (FareBaggage | null)[]): FareBaggage | null {
  if (!legs.length || legs.some((leg) => leg === null)) return null;
  const known = legs as FareBaggage[];
  const all = (pick: (leg: FareBaggage) => boolean | null): boolean | null =>
    known.some((leg) => pick(leg) === false) ? false : known.every((leg) => pick(leg) === true) ? true : null;
  const sum = (pick: (leg: FareBaggage) => number | null): number | null =>
    known.every((leg) => pick(leg) !== null) ? known.reduce((total, leg) => total + pick(leg)!, 0) : null;
  const checkedBag = all((leg) => leg.checked_bag);
  const pieces = known.map((leg) => leg.checked_bag_pieces);
  const kgs = known.map((leg) => leg.checked_bag_kg);
  return {
    cabin_bag: all((leg) => leg.cabin_bag),
    checked_bag: checkedBag,
    checked_bag_pieces: checkedBag && pieces.every((p) => p !== null) ? Math.min(...(pieces as number[])) : null,
    checked_bag_kg: checkedBag && kgs.every((k) => k !== null) ? Math.min(...(kgs as number[])) : null,
    cabin_bag_fee: sum((leg) => leg.cabin_bag_fee),
    checked_bag_fee: sum((leg) => leg.checked_bag_fee),
  };
}
