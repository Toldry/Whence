import type { AirportInfo } from '../api/types';
import type { Direction } from './results';

/** The fixed end of a search, as the list and the map describe it. */
export interface SearchAnchor {
  direction: Direction;
  /** The destination city of an inbound search, the home city of an outbound one. */
  name: string;
  /** The destination's code; null for an outbound search, which starts from a city. */
  iata: string | null;
  lat: number;
  lon: number;
  /** The airports an outbound search leaves from, nearest first; empty for an inbound one. */
  departures: AirportInfo[];
}

/** "Lyon", or "Lyon + 2" when two more airports nearby count too. */
export function anchorLabel(anchor: SearchAnchor): string {
  const extra = anchor.direction === 'outbound' ? anchor.departures.length - 1 : 0;
  return extra > 0 ? `${anchor.name} + ${extra}` : anchor.name;
}

/** "Lyon Saint-Exupery International Airport" reads as "Lyon Saint-Exupery". */
export function shortAirportName(name: string): string {
  return name.replace(/\s+(International\s+)?Airport$/i, '').trim() || name;
}

/**
 * What a row's "from …" says: the city, unless another departure airport shares it (London's
 * airports, or Grenoble, which the reference data files under Lyon); then the airport's name.
 */
export function departureLabel(departure: AirportInfo, departures: AirportInfo[]): string {
  const shared = departures.some(other => other.iata !== departure.iata && other.city === departure.city);
  return shared ? shortAirportName(departure.name) : departure.city;
}
