import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usingMockData, type TripQuery } from './api';
import { countryCodeOf } from './data/regions';
import { distanceKm } from './data/geo';
import { DESTINATION_BY_IATA, MOCK_AIRPORTS, type Destination, type HomeCity } from './data/places';
import { formatAge, formatMoney, formatMonth } from './lib/format';
import { refreshRates, useRates } from './lib/currencies';
import type { SearchAnchor } from './lib/anchor';
import {
  assignTiers, computeRows, fareOptions, SORTERS, tierForBin,
  STALE_LIST_HOURS, type Direction, type FareSet, type ResultContext, type ResultFilters,
} from './lib/results';
import { useFareSearch, type FareSearch } from './lib/useFareSearch';
import { homeSearchMonths, indexHomeFares } from './lib/homeFlight';
import { departWindow, END_OF_SPAN, initialState, searchMonths, scopeFromState, upcomingMonths, type AppState, type PopoverKey, type StatePatch, type Store } from './state';
import { TIERS } from './theme';
import { FilterBar, type FilterRanges } from './components/FilterBar';
import { MapPanel } from './components/MapPanel';
import { ResultsList, type EmptySuggestion, type ListStatus } from './components/ResultsList';
import { SearchPanel } from './components/SearchPanel';
import type { AirportCounts } from './components/OriginPicker';
import { Icon } from './components/ui';
import { CurrencyPicker } from './components/CurrencyPicker';
import { BrandMark } from './components/BrandMark';
import { stateFromParams, urlForState } from './lib/urlState';
import { applyLive } from './lib/live';
import { useLive } from './lib/useLive';
import { LiveChip } from './components/LiveChip';
import type { Fare } from './api';

/** The starting state: the defaults, overridden by whatever the page URL carries. */
function stateFromUrl(): AppState {
  return stateFromParams(new URLSearchParams(window.location.search), initialState());
}

function useStore(): Store {
  const [state, setState] = useState<AppState>(stateFromUrl);
  const [defaults] = useState<AppState>(initialState);
  // Mirror the search into the URL without adding history entries, so links are shareable.
  useEffect(() => {
    const url = urlForState(state, defaults, window.location);
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (url !== current) window.history.replaceState(window.history.state, '', url);
  }, [state, defaults]);
  const set = useCallback((patch: StatePatch) => {
    setState(prev => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }));
  }, []);
  const togglePopover = useCallback((key: PopoverKey) => set(s => ({ popover: s.popover === key ? null : key })), [set]);
  const closePopover = useCallback(() => set({ popover: null }), [set]);
  return { state, set, togglePopover, closePopover };
}

/** Re-renders every minute so "found 3 h ago" stays true. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function App() {
  const store = useStore();
  const { state: s, set } = store;
  const now = useNow();
  // Re-render every price when live exchange rates arrive.
  useRates();
  useEffect(() => { void refreshRates(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') set({ popover: null }); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [set]);

  const outbound = s.direction === 'outbound';
  const departDays = departWindow(s);
  const trip: TripQuery = {
    trip: s.trip, dateMode: s.dateMode, month: s.month,
    ...(s.monthTo > s.month ? { monthTo: s.monthTo } : {}),
    // Trip length means nothing one way, so ask for every departure day in the month.
    flexKind: s.trip === 'oneway' ? 'week' : s.flexKind, length: s.length, depart: s.depart, returnDate: s.returnDate,
    ...(departDays ? { departFrom: departDays.from, departTo: departDays.to } : {}),
  };

  // The fixed end: the destination, or after a swap the origin.
  const fixed = outbound ? s.origin : s.destination;
  const fareSearch: FareSearch | null = !fixed ? null : outbound
    ? { direction: 'outbound', query: { ...trip, origin: fixed.iata } }
    : { direction: 'inbound', query: { ...trip, destination: fixed.iata } };
  const search = useFareSearch(fareSearch);
  // Cached fares from home price the flight to each departure airport, where they reach it.
  const homeSearch = homeFareSearch(s, departDays, fixed ? fixed.iata : null);
  const homeFareStatus = useFareSearch(homeSearch);
  const homeFares = useMemo(
    () => (homeFareStatus.loading ? null : indexHomeFares(homeFareStatus.response)),
    [homeFareStatus.loading, homeFareStatus.response],
  );
  const loading = search.loading;
  const anchor: SearchAnchor | null = fixed
    ? { direction: s.direction, name: fixed.city, iata: fixed.iata, lat: fixed.lat, lon: fixed.lon }
    : null;

  // A new search clears the selection.
  useEffect(() => {
    if (loading) set({ selectedId: null, hoverId: null, focusPoint: null });
  }, [loading, set]);

  // Without a search (the fixed side cleared) an old answer must not linger.
  const rawResponse = loading || !fareSearch ? null : search.response;
  // The fares an armed search checks live: the cheapest rows on screen (set below, each render).
  const liveCandidates = useRef<Fare[]>([]);
  const live = useLive(rawResponse, () => liveCandidates.current);
  // Live quotes replace the cached prices they cover, so rows, sorting and the map follow them.
  const response = useMemo(() => applyLive(rawResponse, live.quotes), [rawResponse, live.quotes]);
  const context: ResultContext = useMemo(() => ({
    direction: s.direction,
    response,
    destination: outbound ? null : s.destination,
    trip: s.trip,
    cabin: s.cabin,
    travellers: { adults: s.adults, children: s.children, infants: s.infants },
    home: s.includeGround ? s.home : null,
    bags: { cabin: s.bagCabin, checked: s.bagChecked },
    homeFares,
    now,
  }), [s.direction, response, s.destination, s.trip, s.cabin, s.adults, s.children, s.infants,
    s.includeGround, s.home, s.bagCabin, s.bagChecked, homeFares, now]);

  const filters: ResultFilters = {
    scope: scopeFromState(outbound ? s.toArea : s.from), stops: s.stops, maxPrice: s.maxPrice,
    airlines: s.airlines, maxDurationHours: s.maxDurationHours,
    // The back end narrows by these days too; filtering here keeps an older back end honest.
    departWindow: departDays,
  };
  const sortKey = s.sort === 'total' && !context.home ? 'price' : s.sort;
  const rows = computeRows(context, filters).sort(SORTERS[sortKey]);
  const binStarts = assignTiers(rows);
  const freshMs = (live.status?.fresh_hours ?? 6) * 3.6e6;
  liveCandidates.current = rows
    .filter(row => !row.via && !(row.fare.live && now - Date.parse(row.fare.live.checked_at) < freshMs))
    .sort((a, b) => a.value - b.value)
    .map(row => row.fare);
  const liveRows = rows.filter(row => row.fare.live).length;
  const totalFares = context.response?.fares.length ?? 0;

  const status: ListStatus = !anchor ? { kind: outbound ? 'no-origin' : 'no-destination' }
    : loading ? { kind: 'loading' }
      : search.error ? { kind: 'error' }
        : rows.length ? { kind: 'rows' }
          : emptyStatus(s, set, totalFares === 0, context, filters, anchor);

  const money = (v: number) => formatMoney(v, s.currency);
  const pax = s.adults + s.children + s.infants;
  const priceCaption = (s.trip === 'round' ? 'round trip' : 'one way') + (pax > 1 ? ` · ${pax} travellers` : '')
    + (s.bagCabin || s.bagChecked ? ' · incl. bags' : '');

  const knownAges = rows.filter(r => !r.fare.live).map(r => r.ageHours).filter((h): h is number => h !== null).sort((a, b) => a - b);
  const ageNote = loading ? 'Searching cached fares…'
    : knownAges.length ? `Cached prices, found ${formatAge(knownAges[0])} to ${formatAge(knownAges[knownAges.length - 1])}`
      : 'Cached prices, typically 2–7 days old';
  const ageNoteLive = liveRows && !loading ? `${ageNote} · ${liveRows} live from Google Flights` : ageNote;
  const ageNoteWithSource = context.response?.meta?.stale
    ? `${ageNoteLive}. The fare service didn’t respond, so this is an older saved answer.` : ageNoteLive;
  const medianAge = knownAges.length ? knownAges[Math.floor(knownAges.length / 2)] : 0;

  const ranges = filterRanges(context, filters);
  const legend = binStarts.map((v, i) => ({
    color: TIERS[tierForBin(i, binStarts.length)].bd, label: money(v) + (i ? '+' : ''),
  }));
  const airportCounts = useMemo(
    () => countPlacesByCountry(context.response, s.direction, fixed?.iata),
    [context.response, s.direction, fixed?.iata],
  );
  const scopeMatchCount = status.kind === 'rows' || status.kind === 'empty' ? rows.length : null;
  const placePicks = outbound
    ? airportsNear(s.home).map(d => ({ label: `${d.city} (${d.iata})`, pick: () => set({ origin: d }) }))
    : ['LIS', 'OPO', 'BCN', 'FCO', 'KEF'].map(iata => DESTINATION_BY_IATA[iata]).map(d => ({
      label: `${d.city} (${d.iata})`, pick: () => set({ destination: d }),
    }));

  return (
    <div className={`app view-${s.mobileView}`}>
      <header className="app-header">
        <div className="brand">
          <BrandMark />
          <span className="brand-name">whence</span>
          {usingMockData && <span className="mock-badge" title="Sample prices generated in your browser, not real fares.">demo data</span>}
        </div>
        <div className="grow" />
        <CurrencyPicker value={s.currency} open={s.popover === 'currency'} onToggle={() => store.togglePopover('currency')}
          onPick={code => set({ currency: code, popover: null })} />
      </header>

      <div className="search-area">
        <SearchPanel store={store} airportCounts={airportCounts} matchCount={scopeMatchCount}
          liveControl={<LiveChip live={live} open={s.popover === 'live'} onToggle={() => store.togglePopover('live')}
            onClose={store.closePopover} hasResults={!!rawResponse && rows.length > 0} />} />
      </div>
      <FilterBar store={store} ranges={ranges} />

      <main className="workspace">
        <ResultsList
          store={store} anchor={anchor} rows={rows} status={status} sortKey={sortKey} ageNote={ageNoteWithSource}
          showStaleBanner={status.kind === 'rows' && medianAge >= STALE_LIST_HOURS}
          onRetry={search.retry} placePicks={placePicks} priceCaption={priceCaption}
        />
        <MapPanel store={store} anchor={anchor} rows={rows} status={status} legend={legend} priceCaption={priceCaption} />
      </main>

      <div className="view-toggle" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-selected={s.mobileView === 'list'} onClick={() => set({ mobileView: 'list' })}>
          <Icon name="list" />List
        </button>
        <button type="button" role="tab" aria-selected={s.mobileView === 'map'} onClick={() => set({ mobileView: 'map' })}>
          <Icon name="map" />Map
        </button>
      </div>

      {s.popover && s.popover !== 'place' && <div className="popover-scrim" onClick={store.closePopover} />}
    </div>
  );
}

/**
 * One way from home to everywhere, over the months the fares can leave in plus the days
 * before them. Null when getting to the airport is off or home has no city code.
 */
function homeFareSearch(
  s: AppState, departDays: { from: string; to: string } | null, fixedIata: string | null,
): FareSearch | null {
  if (!s.includeGround || !s.home.iata || !fixedIata || s.home.iata === fixedIata) return null;
  const lastMonth = s.monthTo > s.month ? s.monthTo : s.month;
  const first = s.dateMode === 'exact' ? s.depart : departDays?.from ?? `${s.month}-01`;
  const last = s.dateMode === 'exact' ? s.depart : departDays?.to ?? `${lastMonth}-28`;
  if (!first || !last) return null;
  const { month, monthTo } = homeSearchMonths(first, last);
  return {
    direction: 'outbound',
    query: {
      origin: s.home.iata, trip: 'oneway', dateMode: 'flex', month, ...(monthTo > month ? { monthTo } : {}),
      flexKind: 'week', length: 1, depart: '', returnDate: '',
    },
  };
}

/** Airports to suggest flying from: the ones closest to home, one per city. */
function airportsNear(home: HomeCity, count = 5): Destination[] {
  const seen = new Set<string>();
  return [...MOCK_AIRPORTS]
    .sort((a, b) => distanceKm(home, a) - distanceKm(home, b))
    .filter(a => !seen.has(a.city) && seen.add(a.city))
    .slice(0, count)
    .map(({ iata, city, country, name, lat, lon }) => ({ iata, city, country, airport: name, lat, lon }));
}

/**
 * Places on the open side with at least one fare, per country code: origins of an inbound
 * search, destinations of an outbound one. Null until a search has answered.
 */
function countPlacesByCountry(response: FareSet | null, direction: Direction, fixed?: string): AirportCounts {
  if (!response) return null;
  const outbound = direction === 'outbound';
  const withFares = new Set(response.fares.map(fare => (outbound ? fare.destination : fare.origin)));
  const counts: Record<string, number> = {};
  for (const airport of Object.values(response.airports)) {
    if (!withFares.has(airport.iata) || airport.iata === fixed) continue;
    const code = countryCodeOf(airport);
    if (code) counts[code] = (counts[code] ?? 0) + 1;
  }
  return counts;
}

function filterRanges(ctx: ResultContext, filters: ResultFilters): FilterRanges {
  const options = fareOptions(ctx);
  // The price slider tops out at the dearest row the other filters still allow,
  // so with "Nonstop only" on it does not stretch to a 3-stop fare nobody can see.
  const pricedRows = computeRows(ctx, { ...filters, maxPrice: null });
  // With a home city set the price filter caps the total trip cost, so the range follows it.
  const priceMax = Math.max(50, Math.ceil(Math.max(0, ...pricedRows.map(r => r.total)) / 10) * 10);
  const durationMax = Math.max(2, Math.ceil(Math.max(0, ...options.map(o => o.durationMinutes)) / 60));
  const airlineFrom: Record<string, number> = {};
  for (const o of options) {
    for (const airline of o.fare.airlines) {
      if (!(airline in airlineFrom) || o.flight < airlineFrom[airline]) airlineFrom[airline] = o.flight;
    }
  }
  return { priceMax, durationMax, airlineFrom };
}

function emptyStatus(
  s: AppState, set: Store['set'], noFaresAtAll: boolean, ctx: ResultContext, filters: ResultFilters,
  anchor: SearchAnchor,
): ListStatus {
  const outbound = anchor.direction === 'outbound';
  const city = anchor.name;
  const places = outbound ? 'places' : 'airports';
  if (!noFaresAtAll) {
    const countWith = (patch: Partial<ResultFilters>) => computeRows(ctx, { ...filters, ...patch }).length;
    const candidates: [string, Partial<ResultFilters>, Partial<AppState>][] = [];
    if (s.stops !== 'any') candidates.push(['Allow flights with a stop', { stops: 'any' }, { stops: 'any' }]);
    if (s.maxPrice != null) candidates.push(['Remove the price limit', { maxPrice: null }, { maxPrice: null }]);
    if (s.airlines.length) candidates.push(['Show all airlines', { airlines: [] }, { airlines: [] }]);
    if (s.maxDurationHours != null) candidates.push(['Any flight duration', { maxDurationHours: null }, { maxDurationHours: null }]);
    if (!outbound && s.from.type !== 'anywhere') {
      candidates.push(['Fly from anywhere', { scope: { type: 'anywhere' } }, { from: { ...s.from, type: 'anywhere' } }]);
    }
    if (outbound && s.toArea.type !== 'anywhere') {
      candidates.push(['Go anywhere', { scope: { type: 'anywhere' } }, { toArea: { ...s.toArea, type: 'anywhere' } }]);
    }
    const suggestions: EmptySuggestion[] = candidates
      .map(([label, filterPatch, statePatch]) => ({ label, count: countWith(filterPatch), statePatch }))
      .filter(c => c.count > 0)
      .map(c => ({ label: c.label, note: `${c.count} ${places}`, pick: () => set(c.statePatch) }));
    return {
      kind: 'empty', title: 'No flights match these filters', suggestions,
      body: `There are cached fares ${outbound ? 'from' : 'to'} ${city}, just not for this combination. Loosen one of these:`,
    };
  }
  const months = upcomingMonths();
  const span = searchMonths(s);
  const next = months[(months.indexOf(span[span.length - 1]) + 1) % months.length];
  const suggestions: EmptySuggestion[] = [];
  if (departWindow(s)) {
    const label = span.length > 1
      ? `Any day, ${formatMonth(span[0], 'short')} – ${formatMonth(span[span.length - 1], 'short')}`
      : `Any day in ${formatMonth(s.month)}`;
    suggestions.push({ label, note: span.length > 1 ? 'whole range' : 'whole month', pick: () => set({ departFrom: 1, departTo: END_OF_SPAN }) });
  }
  if (s.dateMode === 'exact') suggestions.push({ label: 'Use flexible dates', note: s.trip === 'round' ? 'any weekend' : 'any day', pick: () => set({ dateMode: 'flex' }) });
  suggestions.push({ label: `Try ${formatMonth(next)}`, note: 'next month', pick: () => set({ dateMode: 'flex', month: next, monthTo: '', departFrom: 1, departTo: END_OF_SPAN }) });
  if (s.trip === 'round' && (s.flexKind !== 'custom' || s.dateMode === 'exact')) {
    suggestions.push({ label: 'Any trip length', note: '1–31 days', pick: () => set({ dateMode: 'flex', flexKind: 'custom', length: 7 }) });
  }
  return {
    kind: 'empty', title: 'No flights found', suggestions,
    body: `Nobody has searched these dates ${outbound ? 'from' : 'to'} ${city} recently, so there are no cached prices yet. `
      + 'Widen the search:',
  };
}
