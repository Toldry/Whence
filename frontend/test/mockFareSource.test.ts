import { describe, expect, it } from 'vitest';
import { monthQueries } from '../src/api/acrossMonths';
import { buildOutboundResponse, buildResponse } from '../src/api/mockFareSource';
import type { OutboundQuery, TripQuery } from '../src/api/types';

const trip: TripQuery = {
  trip: 'round', dateMode: 'flex', month: '2027-04', flexKind: 'weekend', length: 7,
  depart: '', returnDate: '',
};

describe('mock outbound search', () => {
  it('flies from the origin to places across the map', () => {
    const response = buildOutboundResponse({ ...trip, origin: 'LYS' });
    expect(response.origin).toBe('LYS');
    expect(response.fares.length).toBeGreaterThan(20);
    expect(response.fares.every(fare => fare.origin === 'LYS')).toBe(true);
    expect(response.fares.some(fare => fare.destination === 'LYS')).toBe(false);
    for (const fare of response.fares) expect(response.airports[fare.destination]).toBeDefined();
  });

  it('prices a route the same in both directions of search', () => {
    const outbound = buildOutboundResponse({ ...trip, origin: 'LYS' });
    const inbound = buildResponse({ ...trip, destination: 'LIS' });
    const price = (fares: typeof inbound.fares) =>
      fares.filter(fare => fare.origin === 'LYS' && fare.destination === 'LIS').map(fare => fare.price);
    expect(price(outbound.fares)).toEqual(price(inbound.fares));
    expect(price(outbound.fares).length).toBeGreaterThan(0);
  });

  it('can start from a destination-only city', () => {
    const response = buildOutboundResponse({ ...trip, origin: 'FAO' });
    expect(response.airports.FAO.city).toBe('Faro');
    expect(response.fares.length).toBeGreaterThan(0);
  });

  it('returns nothing for an unknown origin', () => {
    expect(buildOutboundResponse({ ...trip, origin: 'XXX' }).fares).toEqual([]);
  });
});

describe('monthQueries', () => {
  it('splits an outbound query by month and keeps the origin', () => {
    const query: OutboundQuery = { ...trip, origin: 'LYS', monthTo: '2027-05', departFrom: '2027-04-20' };
    const parts = monthQueries(query);
    expect(parts.map(part => [part.origin, part.month, part.departFrom])).toEqual([
      ['LYS', '2027-04', '2027-04-20'], ['LYS', '2027-05', undefined],
    ]);
  });
});
