import { useCallback, useEffect, useMemo, useState } from 'react';
import { usingMockData, type NearbyAirport, type TripQuery } from './api';
import { countryCodeOf } from './data/regions';
import { DESTINATION_BY_IATA } from './data/places';
import { CURRENCY_NAMES, CURRENCY_RATES, currencySymbol, formatAge, formatMoney, formatMonth } from './lib/format';
import type { SearchAnchor } from './lib/anchor';
import {
  assignTiers, computeRows, fareOptions, SORTERS, tierForBin,
  STALE_LIST_HOURS, type Direction, type FareSet, type ResultContext, type ResultFilters,
} from './lib/results';
import {
  airportsInReach, departureAirports, useFareSearch, useNearbyAirports, type FareSearch,
} from './lib/useFareSearch';
import { departWindow, END_OF_SPAN, initialState, searchMonths, scopeFromState, upcomingMonths, type AppState, type PopoverKey, type StatePatch, type Store } from './state';
import { TIERS } from './theme';
import { FilterBar, type FilterRanges } from './components/FilterBar';
import { MapPanel } from './components/MapPanel';
import { ResultsList, type EmptySuggestion, type ListStatus } from './components/ResultsList';
import { SearchPanel } from './components/SearchPanel';
import type { AirportCounts } from './components/OriginPicker';
import { Dropdown, Icon } from './components/ui';
import { BrandMark } from './components/BrandMark';
import { stateFromParams, urlForState } from './lib/urlState';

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

  // An outbound search leaves from the airports around home.
  const nearby = useNearbyAirports(outbound ? s.home : null);
  const departures = useMemo(() => {
    // Without an airport list, a home picked from search still has its own code to fly from.
    if (!nearby.loading && !nearby.airports.length && s.home.iata) {
      const { name, country, lat, lon, iata } = s.home;
      return [{ iata, name, city: name, country, lat, lon, km: 0 } satisfies NearbyAirport];
    }
    return departureAirports(nearby.airports, s.airportsKm, s.airportsOff);
  }, [nearby.airports, nearby.loading, s.home, s.airportsKm, s.airportsOff]);

  const fareSearch: FareSearch | null = outbound
    ? (departures.length ? { direction: 'outbound', origins: departures.map(a => a.iata), trip } : null)
    : s.destination ? { direction: 'inbound', query: { ...trip, destination: s.destination.iata } } : null;
  const search = useFareSearch(fareSearch);
  const loading = search.loading || (outbound && nearby.loading);

  const anchor: SearchAnchor | null = outbound
    ? { direction: 'outbound', name: s.home.name, iata: null, lat: s.home.lat, lon: s.home.lon, departures }
    : s.destination ? {
      direction: 'inbound', name: s.destination.city, iata: s.destination.iata,
      lat: s.destination.lat, lon: s.destination.lon, departures: [],
    } : null;

  // A new search clears the selection.
  useEffect(() => {
    if (loading) set({ selectedId: null, hoverId: null, focusPoint: null });
  }, [loading, set]);

  // Without a search (an outbound one with every airport left out) an old answer must not linger.
  const response = loading || !fareSearch ? null : search.response;
  const context: ResultContext = useMemo(() => ({
    direction: s.direction,
    response,
    destination: s.destination,
    trip: s.trip,
    cabin: s.cabin,
    travellers: { adults: s.adults, children: s.children, infants: s.infants },
    home: s.includeGround ? s.home : null,
    bags: { cabin: s.bagCabin, checked: s.bagChecked },
    now,
  }), [s.direction, response, s.destination, s.trip, s.cabin, s.adults, s.children, s.infants,
    s.includeGround, s.home, s.bagCabin, s.bagChecked, now]);

  const filters: ResultFilters = {
    scope: scopeFromState(outbound ? s.toArea : s.from), stops: s.stops, maxPrice: s.maxPrice,
    airlines: s.airlines, maxDurationHours: s.maxDurationHours,
    // The back end narrows by these days too; filtering here keeps an older back end honest.
    departWindow: departDays,
  };
  const sortKey = s.sort === 'total' && !context.home ? 'price' : s.sort;
  const rows = computeRows(context, filters).sort(SORTERS[sortKey]);
  const binStarts = assignTiers(rows);
  const totalFares = context.response?.fares.length ?? 0;

  const status: ListStatus = !anchor ? { kind: 'no-destination' }
    : loading ? { kind: 'loading' }
      : outbound && !departures.length ? noOriginStatus(s, set, nearby.airports)
        : search.error ? { kind: 'error' }
          : rows.length ? { kind: 'rows' }
            : emptyStatus(s, set, totalFares === 0, context, filters, anchor, airportsInReach(nearby.airports, 1e9));

  const money = (v: number) => formatMoney(v, s.currency);
  const pax = s.adults + s.children + s.infants;
  const priceCaption = (s.trip === 'round' ? 'round trip' : 'one way') + (pax > 1 ? ` · ${pax} travellers` : '')
    + (s.bagCabin || s.bagChecked ? ' · incl. bags' : '');

  const knownAges = rows.map(r => r.ageHours).filter((h): h is number => h !== null).sort((a, b) => a - b);
  const ageNote = loading ? 'Searching cached fares…'
    : knownAges.length ? `Cached prices, found ${formatAge(knownAges[0])} to ${formatAge(knownAges[knownAges.length - 1])}`
      : 'Cached prices, typically 2–7 days old';
  const ageNoteWithSource = context.response?.meta?.stale
    ? `${ageNote}. The fare service didn’t respond, so this is an older saved answer.` : ageNote;
  const medianAge = knownAges.length ? knownAges[Math.floor(knownAges.length / 2)] : 0;

  const ranges = filterRanges(context, filters);
  const legend = binStarts.map((v, i) => ({
    color: TIERS[tierForBin(i, binStarts.length)].bd, label: money(v) + (i ? '+' : ''),
  }));
  const airportCounts = useMemo(
    () => countPlacesByCountry(context.response, s.direction, s.destination?.iata),
    [context.response, s.direction, s.destination?.iata],
  );
  const scopeMatchCount = status.kind === 'rows' || status.kind === 'empty' ? rows.length : null;
  const destinationPicks = ['LIS', 'OPO', 'BCN', 'FCO', 'KEF'].map(iata => DESTINATION_BY_IATA[iata]).map(d => ({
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
        <Dropdown open={s.popover === 'currency'} onToggle={() => store.togglePopover('currency')} align="right" width={230}
          triggerClassName="pill-button with-caret"
          trigger={<>{s.currency} · {currencySymbol(s.currency)}<Icon name="expand_more" className="muted" /></>}>
          <div className="option-list">
            {Object.keys(CURRENCY_RATES).map(code => (
              <button type="button" key={code} className={`option ${s.currency === code ? 'is-selected' : ''}`}
                onClick={() => set({ currency: code, popover: null })}>
                <span className="strong currency-code">{code}</span><span className="grow subtle-left">{CURRENCY_NAMES[code]}</span>
                {s.currency === code && <Icon name="check" className="accent" />}
              </button>
            ))}
          </div>
        </Dropdown>
      </header>

      <div className="search-area">
        <SearchPanel store={store} airportCounts={airportCounts} matchCount={scopeMatchCount}
          nearby={nearby} departures={departures} />
      </div>
      <FilterBar store={store} ranges={ranges} />

      <main className="workspace">
        <ResultsList
          store={store} anchor={anchor} rows={rows} status={status} sortKey={sortKey} ageNote={ageNoteWithSource}
          showStaleBanner={status.kind === 'rows' && medianAge >= STALE_LIST_HOURS}
          onRetry={search.retry} destinationPicks={destinationPicks} priceCaption={priceCaption}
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

      {s.popover && (s.popover !== 'to' || outbound) && <div className="popover-scrim" onClick={store.closePopover} />}
    </div>
  );
}

/**
 * Places on the open side with at least one fare, per country code: origins of an inbound
 * search, destinations of an outbound one. Null until a search has answered.
 */
function countPlacesByCountry(response: FareSet | null, direction: Direction, destination?: string): AirportCounts {
  if (!response) return null;
  const outbound = direction === 'outbound';
  const departures = new Set(response.fares.map(fare => fare.origin));
  const withFares = new Set(response.fares.map(fare => (outbound ? fare.destination : fare.origin)));
  const counts: Record<string, number> = {};
  for (const airport of Object.values(response.airports)) {
    if (!withFares.has(airport.iata)) continue;
    if (outbound ? departures.has(airport.iata) : airport.iata === destination) continue;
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

/** An outbound search with no airport to leave from. */
function noOriginStatus(s: AppState, set: Store['set'], nearby: NearbyAirport[]): ListStatus {
  if (!nearby.length) {
    return {
      kind: 'no-origin', fix: null,
      body: `We found no airports with flights near ${s.home.name}. Search for a bigger city nearby in the From field.`,
    };
  }
  return {
    kind: 'no-origin',
    body: `Every airport near ${s.home.name} is unticked. Tick at least one in the From field.`,
    fix: {
      label: `Fly from ${nearby.length > 1 ? 'all nearby airports' : nearby[0].city}`, note: 'tick them again',
      pick: () => set({ airportsOff: [] }),
    },
  };
}

function emptyStatus(
  s: AppState, set: Store['set'], noFaresAtAll: boolean, ctx: ResultContext, filters: ResultFilters,
  anchor: SearchAnchor, nearby: NearbyAirport[],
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
  // Farther airports may have the fares the nearest ones lack.
  const farther = outbound ? nearby.find(airport => airport.km > s.airportsKm) : undefined;
  if (farther) {
    const reach = Math.ceil(farther.km / 10) * 10;
    suggestions.push({
      label: `Also fly from ${farther.city}`, note: `airports within ${reach} km`,
      pick: () => set({ airportsKm: reach }),
    });
  }
  return {
    kind: 'empty', title: 'No flights found', suggestions,
    body: `Nobody has searched these dates ${outbound ? 'from' : 'to'} ${city} recently, so there are no cached prices yet. `
      + 'Widen the search:',
  };
}
