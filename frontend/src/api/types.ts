/**
 * The contract between the front end and any fare source (mock or HTTP).
 * Mirrors docs/inbound-api.md (v0.3).
 * Field names follow the Travelpayouts / Aviasales Data API where they map cleanly.
 */

export type TripType = 'round' | 'oneway';
export type DateMode = 'flex' | 'exact';
export type FlexKind = 'weekend' | 'week' | 'custom';

/** The trip shape and dates; the same in both directions. */
export interface TripQuery {
  trip: TripType;
  dateMode: DateMode;
  /** YYYY-MM, used when dateMode is 'flex'. */
  month: string;
  flexKind: FlexKind;
  /** Trip length in days, used when flexKind is 'custom'. */
  length: number;
  /**
   * YYYY-MM, optional, flex only: the last month of a search spanning several months.
   * The API takes one month at a time, so searchAcrossMonths splits such a query.
   */
  monthTo?: string;
  /** YYYY-MM-DD, optional, flex only: earliest and latest departure (within `month` for the API). */
  departFrom?: string;
  departTo?: string;
  /** YYYY-MM-DD, used when dateMode is 'exact'. */
  depart: string;
  /** YYYY-MM-DD, used when dateMode is 'exact' and trip is 'round'. */
  returnDate: string;
}

/** "Every origin to one destination" (GET /api/inbound). */
export interface InboundQuery extends TripQuery {
  destination: string;
}

/** "Every destination from one origin" (GET /api/outbound). */
export interface OutboundQuery extends TripQuery {
  origin: string;
}

export interface Fare {
  /** IATA airport code, or a city code (e.g. LON) when the upstream only knows the city. */
  origin: string;
  destination: string;
  /** For 1 adult in economy, in the response currency. Round trip if trip=round. */
  price: number;
  transfers: number;
  /** Display names. May be empty when the upstream only knows the price. */
  airlines: string[];
  departure_at: string;
  return_at: string | null;
  duration_minutes?: number | null;
  /** ISO 8601 UTC timestamp of when the price was cached; null when unknown. */
  found_at: string | null;
  link: string;
  /** Two separate tickets joined at a hub by the back end; no airline protects the connection. */
  self_transfer?: SelfTransfer | null;
  /** What the cached fare includes for bags; absent or null when unknown. */
  baggage?: FareBaggage | null;
}

/**
 * Bags on the cached fare. Inclusion is read from the fare; the fees are the back end's
 * estimates, in EUR, per traveller, for every flight on the ticket (both ways on round trips).
 */
export interface FareBaggage {
  /** Full-size cabin bag for the overhead locker; null when unknown. */
  cabin_bag: boolean | null;
  /** At least one checked (hold) bag; null when unknown. */
  checked_bag: boolean | null;
  checked_bag_pieces: number | null;
  /** Per bag. */
  checked_bag_kg: number | null;
  /** 0 when included; null when unknown or not sold on its own. */
  cabin_bag_fee: number | null;
  checked_bag_fee: number | null;
}

export interface SelfTransfer {
  /** Hub airport, present in `airports`. */
  via: string;
  layover_minutes: number;
  legs: SelfTransferLeg[];
}

export interface SelfTransferLeg {
  origin: string;
  destination: string;
  /** Local departure time with offset. */
  departure_at: string;
  duration_minutes: number | null;
  price: number;
  airlines: string[];
  link: string;
  baggage?: FareBaggage | null;
}

export interface AirportInfo {
  iata: string;
  name: string;
  city: string;
  country: string;
  country_code?: string;
  lat: number;
  lon: number;
}

export interface InboundResponse {
  destination: string;
  currency: string;
  fares: Fare[];
  airports: Record<string, AirportInfo>;
  meta?: { provider?: string; cached?: boolean; stale?: boolean; generated_at?: string };
}

/** GET /api/outbound: InboundResponse with `origin` in place of `destination`. */
export type OutboundResponse = Omit<InboundResponse, 'destination'> & { origin: string };

/** A destination suggestion from GET /api/places. */
export interface PlaceSuggestion {
  iata: string;
  name: string;
  city: string;
  country: string;
  country_code?: string;
  lat: number;
  lon: number;
  type?: string;
}

/** An airport with flights near a point, from GET /api/airports/near. */
export interface NearbyAirport extends AirportInfo {
  /** Straight-line distance from the point asked about. */
  km: number;
}

export interface FareSource {
  searchInbound(query: InboundQuery, signal?: AbortSignal): Promise<InboundResponse>;
  searchOutbound(query: OutboundQuery, signal?: AbortSignal): Promise<OutboundResponse>;
  searchPlaces(text: string, signal?: AbortSignal): Promise<PlaceSuggestion[]>;
  /** Airports with flights within radiusKm of a point, nearest first. */
  nearbyAirports(lat: number, lon: number, radiusKm: number, signal?: AbortSignal): Promise<NearbyAirport[]>;
}
