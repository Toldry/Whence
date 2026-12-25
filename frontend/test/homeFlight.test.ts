import { describe, expect, it } from 'vitest';
import type { AirportInfo, Fare, InboundResponse, OutboundResponse } from '../src/api/types';
import { estimateFlightFare, estimateGround } from '../src/data/geo';
import type { HomeCity } from '../src/data/places';
import {
  daysEarlyNeeded, homeSearchMonths, indexHomeFares, pickHomeFlight,
} from '../src/lib/homeFlight';
import { computeRows, type ResultContext } from '../src/lib/results';
import { tripLegs } from '../src/lib/tripLegs';
import { liveTickets } from '../src/lib/liveLinks';

const place = (iata: string, city: string, country: string, country_code: string, lat: number, lon: number): AirportInfo =>
  ({ iata, name: iata, city, country, country_code, lat, lon });
const BZE = place('BZE', 'Belize City', 'Belize', 'BZ', 17.539, -88.308);
const VCP = place('VCP', 'Sao Paulo', 'Brazil', 'BR', -23.01, -47.142);
const GRU = place('GRU', 'Sao Paulo', 'Brazil', 'BR', -23.426, -46.482);
const RIO = place('RIO', 'Rio de Janeiro', 'Brazil', 'BR', -22.9, -43.2);
const belize: HomeCity = { name: 'Belize City', iata: 'BZE', country: 'Belize', lat: 17.497, lon: -88.187 };

const fare = (origin: string, destination: string, day: string, price: number, over: Partial<Fare> = {}): Fare => ({
  origin, destination, price, transfers: 1, airlines: [], departure_at: day, return_at: null,
  found_at: null, link: `https://www.aviasales.com/search/${origin}${day.slice(8, 10)}${day.slice(5, 7)}${destination}1`, ...over,
});
const fromHome = (fares: Fare[]): OutboundResponse => ({
  origin: 'BZE', currency: 'EUR', fares, airports: { BZE, VCP, GRU },
});

describe('the fallback formula', () => {
  it('prices Belize City to Viracopos near the cached fares, not like a European hop', () => {
    // Cached on 6 Jan 2027: €566 to São Paulo-Guarulhos, €746 to Viracopos.
    const price = estimateFlightFare(belize, VCP);
    expect(price).toBeGreaterThan(500);
    expect(price).toBeLessThan(750);
  });

  it('no longer files Central America under Europe', () => {
    // Belize to Brazil crosses the Darién Gap, so it can never be a train.
    expect(estimateGround(belize, VCP).mode).toBe('flight');
  });

  it('keeps short flights inside Europe cheap', () => {
    const lyon = place('LYS', 'Lyon', 'France', 'FR', 45.72, 5.08);
    const athens = place('ATH', 'Athens', 'Greece', 'GR', 37.936, 23.947);
    expect(estimateFlightFare(lyon, athens)).toBeLessThan(110);
  });
});

describe('pickHomeFlight', () => {
  it('takes a cached fare that leaves early enough to land before the next flight', () => {
    // 34 h with three stops: it must leave two days early.
    const slow = fare('BZE', 'VCP', '2027-01-04', 620, { duration_minutes: 34 * 60 });
    const tooLate = fare('BZE', 'VCP', '2027-01-06', 500, { duration_minutes: 34 * 60 });
    const pick = pickHomeFlight(indexHomeFares(fromHome([slow, tooLate])), belize, VCP, '2027-01-06')!;
    expect(pick.basis).toBe('fare');
    expect(pick.fare).toBe(slow);
    expect(pick.departDate).toBe('2027-01-04');
  });

  it('lands at another airport in the same city when that is cheaper, adding the transfer', () => {
    const toGru = fare('BZE', 'GRU', '2027-01-04', 566, { duration_minutes: 30 * 60 });
    const toVcp = fare('BZE', 'VCP', '2027-01-04', 746, { duration_minutes: 30 * 60 });
    const pick = pickHomeFlight(indexHomeFares(fromHome([toGru, toVcp])), belize, VCP, '2027-01-06')!;
    expect(pick.landsAt.iata).toBe('GRU');
    expect(pick.transfer?.mode).toBe('bus');
    expect(pick.transfer!.cost).toBeLessThan(30);
  });

  it('falls back to the route’s cheapest day, marked as an estimate, when no day connects', () => {
    const lateInMonth = fare('BZE', 'GRU', '2027-01-20', 400, { duration_minutes: 30 * 60 });
    const pick = pickHomeFlight(indexHomeFares(fromHome([lateInMonth])), belize, VCP, '2027-01-06')!;
    expect(pick.basis).toBe('route');
    expect(pick.price).toBe(500);
    expect(pick.departDate).toBe('2027-01-04');
  });

  it('returns null when the search from home has nothing for the city', () => {
    expect(pickHomeFlight(indexHomeFares(fromHome([])), belize, VCP, '2027-01-06')).toBeNull();
  });
});

describe('daysEarlyNeeded and homeSearchMonths', () => {
  it('allows the same day only for short flights', () => {
    expect(daysEarlyNeeded(120)).toBe(0);
    expect(daysEarlyNeeded(12 * 60)).toBe(1);
    expect(daysEarlyNeeded(34 * 60)).toBe(2);
  });

  it('reaches back into the previous month for departures early in a month', () => {
    expect(homeSearchMonths('2027-01-02', '2027-01-31')).toEqual({ month: '2026-12', monthTo: '2027-01' });
    expect(homeSearchMonths('2027-01-10', '2027-02-05')).toEqual({ month: '2027-01', monthTo: '2027-02' });
  });
});

describe('a row priced from the search from home', () => {
  const onward: InboundResponse = {
    destination: 'RIO', currency: 'EUR', airports: { VCP },
    fares: [fare('VCP', 'RIO', '2027-01-06', 45, { transfers: 0, airlines: ['Azul Airlines'] })],
  };
  const ctx = (homeFares: ResultContext['homeFares']): ResultContext => ({
    response: onward, destination: RIO, trip: 'oneway', cabin: 'Economy',
    travellers: { adults: 1, children: 0, infants: 0 }, home: belize, homeFares, now: Date.parse('2027-01-01'),
  });
  const filters = { scope: { type: 'anywhere' as const }, stops: 'any' as const, maxPrice: null, airlines: [], maxDurationHours: null };

  it('marks a cached fare as real, with a transfer leg and a live link on its day and airport', () => {
    const toGru = fare('BZE', 'GRU', '2027-01-04', 566, { duration_minutes: 30 * 60 });
    const [row] = computeRows(ctx(indexHomeFares(fromHome([toGru]))), filters);
    expect(row.ground?.fromFare).toBe(true);
    expect(row.ground?.basis).toBe('fare');
    const legs = tripLegs(row, {
      home: belize, arrivalIata: 'RIO', bags: { cabin: false, checked: false }, cabin: 'Economy',
      travellers: { adults: 1, children: 0, infants: 0 }, trip: 'oneway',
    });
    expect(legs.map(leg => `${leg.from}-${leg.to}`)).toEqual(['Belize City-GRU', 'GRU-VCP', 'VCP-RIO']);
    expect(legs[0].estimated).toBe(false);
    expect(legs[0].cost).toBe(566);
    expect(legs[0].note).toContain('2 days before');
    expect(row.total).toBeCloseTo(566 + legs[1].cost + 45);
    const [feeder] = liveTickets(row, belize, 'RIO');
    expect(feeder.link).toBe('https://www.aviasales.com/search/BZE0401GRU1');
  });

  it('stays an estimate by formula without a search from home', () => {
    const [row] = computeRows(ctx(null), filters);
    expect(row.ground?.fromFare).toBeFalsy();
    expect(row.ground?.basis).toBe('formula');
    // The formula's flight takes about 12 h, so the live link looks a day early.
    expect(liveTickets(row, belize, 'RIO')[0].link).toBe('https://www.aviasales.com/search/BZE0501VCP1');
  });
});
