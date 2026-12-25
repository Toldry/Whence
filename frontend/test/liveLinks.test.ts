import { describe, expect, it } from 'vitest';
import type { Fare } from '../src/api/types';
import { HOME_BY_NAME, MOCK_AIRPORTS } from '../src/data/places';
import { estimateGround } from '../src/data/geo';
import { feederTicket, liveTickets, withCurrency } from '../src/lib/liveLinks';
import type { ResultRow } from '../src/lib/results';

const airport = (iata: string) => MOCK_AIRPORTS.find(a => a.iata === iata)!;
const fare = (over: Partial<Fare> = {}): Fare => ({
  origin: 'JFK', destination: 'LIS', price: 400, transfers: 0, airlines: [],
  departure_at: '2027-03-12T09:00:00-05:00', return_at: '2027-03-20T18:00:00+00:00', found_at: null,
  link: 'https://www.aviasales.com/search/JFK1203LIS20032?t=XY1&static_fare_key=abc&marker=12345',
  ...over,
});
const row = (departure: string, home = HOME_BY_NAME.Lyon, over: Partial<Fare> = {}) => ({
  fare: fare(over), airport: airport(departure), departure: airport(departure), via: null,
  ground: estimateGround(home, airport(departure)),
}) as unknown as ResultRow;

describe('feederTicket', () => {
  it('searches home to the departure airport on the same days, keeping party and marker', () => {
    const ticket = feederTicket(HOME_BY_NAME.Lyon, 'JFK', fare())!;
    expect(ticket.link).toBe('https://www.aviasales.com/search/LYS1203JFK20032?marker=12345');
    expect(ticket.fromHome).toBe(true);
  });

  it('searches one way for a one-way fare and falls back when the link is not a search', () => {
    const ticket = feederTicket(HOME_BY_NAME.Lyon, 'JFK', fare({ return_at: null, link: 'https://example.test' }))!;
    expect(ticket.link).toBe('https://www.aviasales.com/search/LYS1203JFK1');
  });

  it('needs a code for the home city', () => {
    expect(feederTicket({ ...HOME_BY_NAME.Lyon, iata: undefined }, 'JFK', fare())).toBeNull();
  });
});

describe('liveTickets', () => {
  it('puts the flight from home first when getting to the airport is a flight', () => {
    const tickets = liveTickets(row('JFK'), HOME_BY_NAME.Lyon, 'LIS');
    expect(tickets.map(t => `${t.origin}-${t.destination}`)).toEqual(['LYS-JFK', 'JFK-LIS']);
  });

  it('keeps one ticket when the airport is reached by train, bus or transfer, or no home is set', () => {
    expect(liveTickets(row('GVA'), HOME_BY_NAME.Lyon)).toHaveLength(1);
    expect(liveTickets(row('JFK'), null)).toHaveLength(1);
  });

  it('adds the flight from home before self-transfer legs', () => {
    const legs = [
      { origin: 'JFK', destination: 'DUB', departure_at: '', duration_minutes: null, price: 1, airlines: [], link: 'a' },
      { origin: 'DUB', destination: 'LIS', departure_at: '', duration_minutes: null, price: 1, airlines: [], link: 'b' },
    ];
    const selfTransfer = { ...row('JFK'), via: airport('DUB'), fare: fare({ self_transfer: { via: 'DUB', layover_minutes: 120, legs } }) };
    expect(liveTickets(selfTransfer, HOME_BY_NAME.Lyon).map(t => (t.fromHome ? 'home' : t.link))).toEqual(['home', 'a', 'b']);
  });
});

describe('withCurrency', () => {
  it('adds the selected currency to Aviasales links only', () => {
    expect(withCurrency('https://www.aviasales.com/search/LYS1203JFK1?marker=1', 'EUR'))
      .toBe('https://www.aviasales.com/search/LYS1203JFK1?marker=1&currency=eur');
    expect(withCurrency('https://www.aviasales.com/search/LYS1203JFK1?currency=usd', 'GBP'))
      .toBe('https://www.aviasales.com/search/LYS1203JFK1?currency=gbp');
    expect(withCurrency('https://example.test/x', 'EUR')).toBe('https://example.test/x');
  });

  it('is applied to every ticket button', () => {
    const tickets = liveTickets(row('JFK'), HOME_BY_NAME.Lyon, 'LIS', 'USD');
    expect(tickets.every(t => t.link.endsWith('currency=usd'))).toBe(true);
  });
});
