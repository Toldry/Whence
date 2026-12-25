import type { Direction } from './results';

/** The fixed end of a search, as the list and the map describe it. */
export interface SearchAnchor {
  direction: Direction;
  /** The city of the destination (inbound) or of the origin (outbound). */
  name: string;
  iata: string;
  lat: number;
  lon: number;
}
