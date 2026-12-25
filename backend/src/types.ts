// Shapes of the public API (see docs/inbound-api.md) and the provider seam.

export type TripType = 'round' | 'oneway';
export type DateMode = 'flex' | 'exact';
export type FlexKind = 'weekend' | 'week' | 'custom';

/** The trip shape and dates of a search, shared by both directions. */
export interface TripQuery {
  trip: TripType;
  dateMode: DateMode;
  /** YYYY-MM, flex mode only. */
  month?: string;
  flexKind?: FlexKind;
  /** Trip length in days, flex_kind=custom only. */
  length?: number;
  /** YYYY-MM-DD, flex mode only, optional: earliest and latest departure within `month`. */
  departFrom?: string;
  departTo?: string;
  /** YYYY-MM-DD, exact mode only. */
  depart?: string;
  /** YYYY-MM-DD, exact round trips only. */
  return?: string;
}

/** "Every origin with a cached fare to one destination." */
export interface InboundQuery extends TripQuery {
  destination: string;
}

/** "Every destination with a cached fare from one origin": the reverse of InboundQuery. */
export interface OutboundQuery extends TripQuery {
  origin: string;
}

export interface Fare {
  origin: string;
  destination: string;
  /** 1 adult, economy, in the response currency; round trip if trip=round. */
  price: number;
  transfers: number;
  /** Display names; may be empty when the upstream does not say. */
  airlines: string[];
  departure_at: string;
  return_at: string | null;
  duration_minutes: number | null;
  /** When the price was seen, ISO 8601 UTC; null when the upstream does not say. */
  found_at: string | null;
  link: string;
  /**
   * Set when the fare is two separate tickets joined at a hub by Whence, not an
   * itinerary an airline sells. Absent or null for ordinary fares.
   */
  self_transfer?: SelfTransfer | null;
  /** What the fare includes for bags; absent or null when the upstream does not say. */
  baggage?: FareBaggage | null;
}

/**
 * Bags on the cheapest fare that was cached. Inclusion is read from the fare; fees
 * are Whence's estimates of what adding the bag usually costs with that airline.
 */
export interface FareBaggage {
  /** Full-size cabin bag for the overhead locker. null when unknown. */
  cabin_bag: boolean | null;
  /** At least one checked (hold) bag. null when unknown. */
  checked_bag: boolean | null;
  /** When checked_bag is true: bags per traveller and kg per bag, null when not stated. */
  checked_bag_pieces: number | null;
  checked_bag_kg: number | null;
  /**
   * Estimated cost to add one bag of that kind, per traveller, for every flight on
   * the ticket (both ways on round trips), in the response currency. 0 when included,
   * null when unknown or when the airline does not sell it on its own.
   */
  cabin_bag_fee: number | null;
  checked_bag_fee: number | null;
}

export interface SelfTransfer {
  /** The hub airport where the traveller changes planes. */
  via: string;
  /** Time between landing at the hub and the next departure. */
  layover_minutes: number;
  /** The two tickets, in order. */
  legs: SelfTransferLeg[];
}

export interface SelfTransferLeg {
  origin: string;
  destination: string;
  /** Local departure time with offset, e.g. 2026-11-25T16:20:00+01:00. */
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
  country_code: string;
  lat: number;
  lon: number;
}

export interface Place extends AirportInfo {
  type: 'airport' | 'city';
}

/** An airport with scheduled flights near a point, from GET /api/airports/near. */
export interface NearbyAirport extends AirportInfo {
  /** Straight-line distance from the point asked about. */
  km: number;
}

export interface InboundResult {
  destination: string;
  currency: string;
  fares: Fare[];
  airports: Record<string, AirportInfo>;
}

export interface OutboundResult {
  origin: string;
  currency: string;
  fares: Fare[];
  airports: Record<string, AirportInfo>;
}

/** What the service caches: either direction's result. Cache keys keep the two apart. */
export type SearchResult = InboundResult | OutboundResult;

export interface ResponseMeta { provider: string; cached: boolean; stale: boolean; generated_at: string }

export interface InboundResponse extends InboundResult {
  meta: ResponseMeta;
}

export interface OutboundResponse extends OutboundResult {
  meta: ResponseMeta;
}

/** The swappable data source. Implementations: mock, travelpayouts. */
export interface FareProvider {
  readonly name: string;
  /**
   * Every origin with a cached fare to query.destination that fits the
   * query's dates. Filtering by trip shape may be left to the service.
   */
  searchInbound(query: InboundQuery, signal?: AbortSignal): Promise<InboundResult>;
  /**
   * Every destination with a cached fare from query.origin that fits the query's
   * dates: the same search turned around.
   */
  searchOutbound(query: OutboundQuery, signal?: AbortSignal): Promise<OutboundResult>;
  searchPlaces(term: string, limit: number): Promise<Place[]>;
  /** Airports with scheduled flights within radiusKm of a point, nearest first. */
  nearbyAirports(lat: number, lon: number, radiusKm: number, limit: number): Promise<NearbyAirport[]>;
}

/** The upstream fare source failed; maps to 502 upstream_unavailable. */
export class UpstreamError extends Error {
  override name = 'UpstreamError';
}
