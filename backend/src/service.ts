import type { FareCache } from './cache.ts';
import { fitsTripShape, outboundCacheKey, queryCacheKey } from './query.ts';
import type {
  AirportInfo, Fare, FareProvider, InboundQuery, InboundResponse, InboundResult, NearbyAirport, OutboundQuery,
  OutboundResponse, OutboundResult, Place, ResponseMeta, SearchResult, TripQuery,
} from './types.ts';

/** The widest circle GET /api/airports/near searches. */
export const MAX_NEARBY_KM = 500;

export interface InboundServiceOptions {
  /** Holds both directions; their cache keys never collide (see outboundCacheKey). */
  cache: FareCache<SearchResult>;
  placesCache?: FareCache<Place[]>;
  now?: () => Date;
}

/**
 * Provider-independent search logic: caching, trip-shape filtering, and
 * trimming to the fares the client actually shows.
 */
export class InboundService {
  private readonly now: () => Date;
  private readonly provider: FareProvider;
  private readonly options: InboundServiceOptions;
  constructor(provider: FareProvider, options: InboundServiceOptions) {
    this.provider = provider;
    this.options = options;
    this.now = options.now ?? (() => new Date());
  }

  get providerName(): string { return this.provider.name; }

  async searchInbound(query: InboundQuery): Promise<InboundResponse> {
    const hit = await this.options.cache.getOrLoad(queryCacheKey(query), async () => {
      const raw = await this.provider.searchInbound(query);
      return finalizeResult(raw, query, this.today());
    });
    return { ...(hit.value as InboundResult), meta: this.meta(hit) };
  }

  async searchOutbound(query: OutboundQuery): Promise<OutboundResponse> {
    const hit = await this.options.cache.getOrLoad(outboundCacheKey(query), async () => {
      const raw = await this.provider.searchOutbound(query);
      return finalizeOutbound(raw, query, this.today());
    });
    return { ...(hit.value as OutboundResult), meta: this.meta(hit) };
  }

  async searchPlaces(term: string, limit = 10): Promise<Place[]> {
    const normalized = term.trim().toLowerCase();
    if (normalized.length < 2) return [];
    const load = () => this.provider.searchPlaces(normalized, limit);
    if (!this.options.placesCache) return load();
    return (await this.options.placesCache.getOrLoad(`${normalized}|${limit}`, load)).value;
  }

  /** Airports to fly from near a home city; the reference data only changes with a deploy. */
  async nearbyAirports(lat: number, lon: number, radiusKm: number, limit = 12): Promise<NearbyAirport[]> {
    return this.provider.nearbyAirports(lat, lon, Math.min(Math.max(radiusKm, 0), MAX_NEARBY_KM), limit);
  }

  private today(): string { return this.now().toISOString().slice(0, 10); }

  private meta(hit: { cached: boolean; stale: boolean }): ResponseMeta {
    return { provider: this.provider.name, cached: hit.cached, stale: hit.stale, generated_at: this.now().toISOString() };
  }
}

/**
 * Keeps fares that fit the query and can be plotted, then trims each origin
 * to its cheapest fare, cheapest nonstop and cheapest with at most one stop
 * (what the client's stop filters can show).
 */
export function finalizeResult(raw: InboundResult, query: InboundQuery, today: string): InboundResult {
  const trimmed = trimFares(raw.fares, raw.airports, raw.destination, (fare) => fare.origin, query, today);
  return { destination: raw.destination, currency: raw.currency, ...trimmed };
}

/** finalizeResult turned around: one origin, trimmed per destination. */
export function finalizeOutbound(raw: OutboundResult, query: OutboundQuery, today: string): OutboundResult {
  const trimmed = trimFares(raw.fares, raw.airports, raw.origin, (fare) => fare.destination, query, today);
  return { origin: raw.origin, currency: raw.currency, ...trimmed };
}

/**
 * The shared trimming. `anchor` is the one place the search is about; `farEnd`
 * picks the other end of a fare (the origin inbound, the destination outbound).
 */
function trimFares(
  rawFares: Fare[], rawAirports: Record<string, AirportInfo>, anchor: string, farEnd: (fare: Fare) => string,
  query: TripQuery, today: string,
): { fares: Fare[]; airports: Record<string, AirportInfo> } {
  const fitting = rawFares.filter((fare) =>
    farEnd(fare) !== anchor && rawAirports[farEnd(fare)] !== undefined
    && Number.isFinite(fare.price) && fare.price > 0
    && fitsTripShape(query, fare.departure_at, fare.return_at, today));

  const byFarEnd = new Map<string, Fare[]>();
  for (const fare of fitting) {
    const list = byFarEnd.get(farEnd(fare)) ?? [];
    list.push(fare);
    byFarEnd.set(farEnd(fare), list);
  }
  const fares: Fare[] = [];
  for (const list of byFarEnd.values()) {
    list.sort((a, b) => a.price - b.price || a.transfers - b.transfers);
    const cheapest = list[0]!;
    fares.push(cheapest);
    for (const maxStops of [0, 1]) {
      const fewStops = list.find((fare) => fare.transfers <= maxStops);
      if (fewStops && !fares.includes(fewStops)) fares.push(fewStops);
    }
  }
  fares.sort((a, b) => a.price - b.price);

  const airports: Record<string, AirportInfo> = {};
  const hubs = fares.flatMap((fare) => (fare.self_transfer ? [fare.self_transfer.via] : []));
  for (const code of [anchor, ...byFarEnd.keys(), ...hubs]) {
    const info = rawAirports[code];
    if (info) airports[code] = info;
  }
  return { fares, airports };
}
