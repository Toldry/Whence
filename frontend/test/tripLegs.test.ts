import { describe, expect, it } from 'vitest';
import type { Fare, FareBaggage } from '../src/api/types';
import { HOME_BY_NAME, MOCK_AIRPORTS } from '../src/data/places';
import { estimateGround } from '../src/data/geo';
import { bagCostFor, homeFlightBagLines, priceWarnings, type ResultRow } from '../src/lib/results';
import { legsTotal, tripLegs } from '../src/lib/tripLegs';

const airport = (iata: string) => MOCK_AIRPORTS.find(a => a.iata === iata)!;
const baggage = (over: Partial<FareBaggage> = {}): FareBaggage => ({
  cabin_bag: true, checked_bag: false, checked_bag_pieces: null, checked_bag_kg: null,
  cabin_bag_fee: 0, checked_bag_fee: 40, ...over,
});
const fare = (over: Partial<Fare> = {}): Fare => ({
  origin: 'JFK', destination: 'LIS', price: 400, transfers: 0, airlines: ['Test Air'],
  departure_at: '2027-03-12T09:00:00-05:00', return_at: null, found_at: null, link: 'https://example.test',
  baggage: baggage(), ...over,
});
const solo = { adults: 1, children: 0, infants: 0 };
const checked = { cabin: false, checked: true };

function row(over: Partial<Fare> = {}, home = HOME_BY_NAME.Lyon): ResultRow {
  const ground = estimateGround(home, airport('JFK'));
  const theFare = fare(over);
  const { bagCost } = bagCostFor(theFare, checked, 'Economy', solo);
  const groundBagCost = homeFlightBagLines(ground, checked, 'Economy', solo, 'oneway').reduce((s, l) => s + l.cost, 0);
  return {
    fare: theFare, airport: airport('JFK'), departure: airport('JFK'), via: over.self_transfer ? { iata: 'KEF', city: 'Reykjavík' } : null,
    ticket: theFare.price, bagCost, bagsUnpriced: [], flight: theFare.price + bagCost, durationMinutes: 480,
    ground, groundCost: ground.cost, groundBagCost,
    total: theFare.price + bagCost + ground.cost + groundBagCost,
  } as unknown as ResultRow;
}
const ctx = { home: HOME_BY_NAME.Lyon, arrivalIata: 'LIS', bags: checked, cabin: 'Economy', travellers: solo, trip: 'oneway' as const };

describe('tripLegs', () => {
  it('starts with the flight from home and gives every flight its own checked bag', () => {
    const r = row();
    const legs = tripLegs(r, ctx);
    expect(legs.map(l => `${l.from}-${l.to}`)).toEqual(['Lyon-JFK', 'JFK-LIS']);
    expect(legs.map(l => l.bags.map(b => [b.state, b.cost, !!b.generic]))).toEqual([
      [['fee', 65, true]], [['fee', 40, false]],
    ]);
    expect(legsTotal(legs)).toBe(r.total);
  });

  it('lists self-transfer tickets by departure time, each with its own bag fee', () => {
    const leg = (origin: string, destination: string, departure_at: string, fee: number) => ({
      origin, destination, departure_at, duration_minutes: 200, price: 200, airlines: [], link: '',
      baggage: baggage({ checked_bag_fee: fee }),
    });
    const r = row({
      self_transfer: { via: 'KEF', layover_minutes: 120, legs: [
        leg('KEF', 'LIS', '2027-03-13T07:00:00+00:00', 35), leg('JFK', 'KEF', '2027-03-12T21:00:00-05:00', 60),
      ] },
    });
    const legs = tripLegs(r, ctx);
    expect(legs.map(l => `${l.from}-${l.to}`)).toEqual(['Lyon-JFK', 'JFK-KEF', 'KEF-LIS']);
    expect(legs.slice(1).map(l => l.bags[0].cost)).toEqual([60, 35]);
    expect(r.bagCost).toBe(95);
    expect(legsTotal(legs)).toBe(r.total);
  });

  it('shows included bags at no cost, by fare or above economy', () => {
    const included = tripLegs(row({ baggage: baggage({ checked_bag: true, checked_bag_fee: 0 }) }), ctx);
    expect(included[1].bags[0]).toMatchObject({ state: 'included', reason: 'fare', cost: 0 });
    const business = tripLegs(row(), { ...ctx, cabin: 'Business' });
    expect(business.map(l => l.bags[0])).toEqual([
      { kind: 'checked', state: 'included', reason: 'cabin', cost: 0 },
      { kind: 'checked', state: 'included', reason: 'cabin', cost: 0 },
    ]);
  });

  it('puts no bags on a ground transfer', () => {
    const r = { ...row(), ground: estimateGround(HOME_BY_NAME.Lyon, airport('LYS')) } as ResultRow;
    expect(tripLegs(r, ctx)[0]).toMatchObject({ mode: 'transfer', bags: [] });
  });
});

describe('priceWarnings', () => {
  const none = { cabin: false, checked: false };

  it('flags a flight from home priced by the distance formula, and drops the flag for a real fare', () => {
    const r = row();
    expect(r.ground?.mode).toBe('flight');
    expect(priceWarnings(r, checked, 'Economy').estimatedHomeFlight).toBe(true);
    expect(tripLegs(r, ctx)[0].estimated).toBe(true);
    const priced = { ...r, ground: { ...r.ground!, fromFare: true } };
    expect(priceWarnings(priced, checked, 'Economy').estimatedHomeFlight).toBe(false);
    expect(tripLegs(priced, ctx)[0].estimated).toBe(false);
  });

  it('says a checked bag is left out when it is not chosen and a flight lacks one', () => {
    expect(priceWarnings(row(), none, 'Economy').checkedBag).toBe('left-out');
    // Above economy the bag counts as included.
    expect(priceWarnings(row(), none, 'Business').checkedBag).toBe(null);
  });

  it('needs no bag warning when the bag is chosen and priced, or included with no flight from home', () => {
    expect(priceWarnings(row(), checked, 'Economy').checkedBag).toBe(null);
    const nearHome = { ...row({ baggage: baggage({ checked_bag: true }) }), ground: null };
    expect(priceWarnings(nearHome, none, 'Economy').checkedBag).toBe(null);
  });

  it('says a chosen checked bag is unpriced when its fee is unknown', () => {
    const r = { ...row({ baggage: baggage({ checked_bag_fee: null }) }), bagsUnpriced: ['checked'] } as ResultRow;
    expect(priceWarnings(r, checked, 'Economy').checkedBag).toBe('unpriced');
  });
});
