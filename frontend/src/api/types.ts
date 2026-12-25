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
  /**
   * Set by the front end when a live Google Flights price replaced the cached one
   * (see lib/live.ts); price, transfers, airlines and found_at are then the live ones.
   */
  live?: FareLive | null;
}

/** Where a live price came from, kept on the fare it replaced. */
export interface FareLive {
  /** The cached price it replaced, same units as Fare.price. */
  cached_price: number;
  /** When the live search ran, ISO 8601 UTC. */
  checked_at: string;
  /** The search on Google Flights, or null. */
  link: string | null;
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

/** A place suggestion from GET /api/places, for either end of a search. */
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

export interface FareSource {
  searchInbound(query: InboundQuery, signal?: AbortSignal): Promise<InboundResponse>;
  searchOutbound(query: OutboundQuery, signal?: AbortSignal): Promise<OutboundResponse>;
  searchPlaces(text: string, signal?: AbortSignal): Promise<PlaceSuggestion[]>;
}

/** One route and day to price live (POST /api/live/lookup and /api/live/check). */
export interface LiveTrip {
  origin: string;
  destination: string;
  /** YYYY-MM-DD, the airport's local day. */
  depart: string;
  return: string | null;
}

export interface LiveOffer {
  /** 1 adult, economy, EUR; the whole trip on round trips. */
  price: number;
  transfers: number;
  airlines: string[];
  duration_minutes: number | null;
  departure_at: string | null;
}

export interface LiveQuote extends LiveTrip {
  currency: string;
  checked_at: string;
  cheapest: LiveOffer | null;
  nonstop: LiveOffer | null;
  link: string | null;
}

export interface LiveResult {
  trip: LiveTrip;
  quote: LiveQuote | null;
  source: 'fresh' | 'stored' | 'none';
  error?: 'budget' | 'upstream';
}

export interface LiveStatus {
  configured: boolean;
  month?: string;
  used?: number;
  cap?: number;
  remaining?: number;
  max_per_check?: number;
  fresh_hours?: number;
}

/** Live prices from the back end; absent with the in-browser mock. */
export interface LiveSource {
  status(signal?: AbortSignal): Promise<LiveStatus>;
  /** Stored quotes only, free and open to anyone. */
  lookup(trips: LiveTrip[], signal?: AbortSignal): Promise<LiveResult[]>;
  /** Searches what isn't stored yet; needs the passphrase. */
  check(trips: LiveTrip[], passphrase: string, signal?: AbortSignal): Promise<{ results: LiveResult[]; status: LiveStatus }>;
}
