import { describe, expect, it } from 'vitest';
import type { NearbyAirport } from '../src/api/types';
import { airportsInReach, departureAirports, MAX_DEPARTURES } from '../src/lib/useFareSearch';
import { describeDepartures } from '../src/components/HomeAirportsField';
import { departureLabel, shortAirportName } from '../src/lib/anchor';
import { HOME_BY_NAME } from '../src/data/places';

const near = (iata: string, city: string, km: number): NearbyAirport =>
  ({ iata, name: `${city} Airport`, city, country: 'France', lat: 45, lon: 5, km });
const lyon = [near('LYS', 'Lyon', 20), near('GNB', 'Grenoble', 59), near('GVA', 'Geneva', 111), near('CFE', 'Clermont', 130)];

describe('departure airports', () => {
  it('takes every airport in reach, and always the nearest', () => {
    expect(departureAirports(lyon, 100, []).map(a => a.iata)).toEqual(['LYS', 'GNB']);
    expect(departureAirports(lyon, 0, []).map(a => a.iata)).toEqual(['LYS']);
    expect(airportsInReach([near('KEF', 'Reykjavík', 48)], 10).map(a => a.iata)).toEqual(['KEF']);
  });

  it('leaves out unticked airports, even the nearest', () => {
    expect(departureAirports(lyon, 150, ['LYS', 'CFE']).map(a => a.iata)).toEqual(['GNB', 'GVA']);
  });

  it('caps a big ring of airports', () => {
    const london = Array.from({ length: 12 }, (_, i) => near(`L${String(i).padStart(2, '0')}`, 'London', 10 + i * 10));
    expect(departureAirports(london, 400, [])).toHaveLength(MAX_DEPARTURES);
  });
});

describe('describing departures', () => {
  it('names the cities, or the airport count for one city', () => {
    expect(describeDepartures(lyon.slice(0, 1), HOME_BY_NAME.Lyon)).toBe('Lyon (LYS)');
    expect(describeDepartures(lyon.slice(0, 3), HOME_BY_NAME.Lyon)).toBe('Lyon, Grenoble and Geneva');
    expect(describeDepartures(lyon, HOME_BY_NAME.Lyon)).toBe('Lyon, Grenoble + 2 more');
    expect(describeDepartures([near('LHR', 'London', 23), near('LGW', 'London', 39)], HOME_BY_NAME.London))
      .toBe('London, 2 airports');
    expect(describeDepartures([], HOME_BY_NAME.Lyon)).toBe('Lyon');
  });

  it('shortens airport names', () => {
    expect(shortAirportName('Lyon Saint-Exupery International Airport')).toBe('Lyon Saint-Exupery');
    expect(shortAirportName('Orly')).toBe('Orly');
  });
});

describe('departure labels', () => {
  it('names the airport when two departures share a city', () => {
    const lys = { ...near('LYS', 'Lyon', 20), name: 'Lyon Saint-Exupery International Airport' };
    const gnb = { ...near('GNB', 'Lyon', 59), name: 'Grenoble-Isere Airport' };
    const gva = near('GVA', 'Geneva', 111);
    expect(departureLabel(gnb, [lys, gnb, gva])).toBe('Grenoble-Isere');
    expect(departureLabel(lys, [lys, gnb, gva])).toBe('Lyon Saint-Exupery');
    expect(departureLabel(gva, [lys, gnb, gva])).toBe('Geneva');
  });
});
