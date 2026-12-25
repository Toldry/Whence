import { useEffect, useRef } from 'react';
import { formatAge, formatDay, formatDuration, formatMoney } from '../lib/format';
import type { SearchAnchor } from '../lib/anchor';
import { priceWarnings, STALE_ROW_HOURS, type ResultRow, type SortKey } from '../lib/results';
import { liveWas } from '../lib/live';
import type { Store } from '../state';
import { TIERS } from '../theme';
import { BagTags } from './BagTags';
import { TripBreakdown } from './TripBreakdown';
import { tripLegs } from '../lib/tripLegs';
import { Dropdown, Icon, OptionList } from './ui';

export const GROUND_MODE = {
  transfer: { label: 'transfer', icon: 'directions_bus', verb: 'airport transfer' },
  bus: { label: 'bus', icon: 'directions_bus', verb: 'bus' },
  train: { label: 'train', icon: 'train', verb: 'train' },
  flight: { label: 'flight', icon: 'flight', verb: 'flight' },
} as const;

export interface EmptySuggestion { label: string; note: string; pick(): void }
export type ListStatus =
  | { kind: 'no-destination' }
  | { kind: 'no-origin' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'empty'; title: string; body: string; suggestions: EmptySuggestion[] }
  | { kind: 'rows' };

export const SORT_LABELS: Record<SortKey, [string, string]> = {
  total: ['Total cost', 'Total trip cost'],
  price: ['Price', 'Flight price'],
  duration: ['Duration', 'Flight duration'],
  date: ['Date', 'Departure date, earliest first'],
  fresh: ['Freshest', 'Most recently found'],
};

export function ResultsList({
  store, anchor, rows, status, sortKey, ageNote, showStaleBanner, onRetry, placePicks, priceCaption,
}: {
  store: Store;
  anchor: SearchAnchor | null;
  rows: ResultRow[];
  status: ListStatus;
  sortKey: SortKey;
  ageNote: string;
  showStaleBanner: boolean;
  onRetry(): void;
  /** Quick picks for the empty fixed side: destinations, or airports to fly from. */
  placePicks: { label: string; pick(): void }[];
  priceCaption: string;
}) {
  const { state: s, set, togglePopover } = store;
  const listRef = useRef<HTMLDivElement>(null);
  const money = (v: number) => formatMoney(v, s.currency);
  const hasHome = s.includeGround;
  const bags = { cabin: s.bagCabin, checked: s.bagChecked };
  const travellers = { adults: s.adults, children: s.children, infants: s.infants };
  // Where each row's flight lands: the fixed destination, or the row's own place on an outbound search.
  const warningsOf = (row: ResultRow) => priceWarnings(row, bags, s.cabin);
  const estimatedCount = rows.filter(row => warningsOf(row).estimatedHomeFlight).length;
  const bagLeftOutCount = rows.filter(row => warningsOf(row).checkedBag === 'left-out').length;
  const arrivalOf = (row: ResultRow) => (anchor?.direction === 'outbound' ? row.airport.iata : anchor?.iata ?? row.airport.iata);

  // When a marker is picked on the map, bring its row into view.
  const lastSelected = useRef<string | null>(null);
  useEffect(() => {
    if (s.selectedId === lastSelected.current) return;
    lastSelected.current = s.selectedId;
    const box = listRef.current;
    const el = s.selectedId && box?.querySelector<HTMLElement>(`[data-id="${s.selectedId}"]`);
    if (box && el && (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight)) {
      box.scrollTo({ top: el.offsetTop - 12, behavior: 'smooth' });
    }
  }, [s.selectedId]);

  const select = (id: string) => set(st => ({
    selectedId: id,
    fitRequest: { key: (st.fitRequest?.key ?? 0) + 1, id },
  }));

  return (
    <aside className="sidebar">
      {anchor && (
        <div className="list-head">
          <div className="list-head-top">
            <h1 className="list-title">{listTitle(anchor, status, rows.length)}</h1>
            <Dropdown open={s.popover === 'sort'} onToggle={() => togglePopover('sort')} align="right" width={220}
              triggerClassName="ghost-button small"
              trigger={<><Icon name="sort" className="muted" />{SORT_LABELS[sortKey][0]}<Icon name="expand_more" className="muted" /></>}>
              <OptionList
                options={(Object.keys(SORT_LABELS) as SortKey[]).filter(k => k !== 'total' || hasHome)
                  .map(k => [k, SORT_LABELS[k][1]] as [SortKey, string])}
                value={sortKey} onPick={sort => set({ sort, popover: null })} />
            </Dropdown>
          </div>
          <div className="age-note"><Icon name="history" size={16} />{ageNote}</div>
          {showStaleBanner && (
            <div className="banner-warning">
              <Icon name="warning" className="warning-icon" />
              <span>Most of these prices are over a week old. Fares have probably changed, so check the live price before you plan around one.</span>
            </div>
          )}
          {status.kind === 'rows' && estimatedCount > 0 && (
            <div className="banner-warning is-strong" role="status">
              <Icon name="warning" className="warning-icon" />
              <span>
                <strong>{estimatedCount === rows.length ? 'Every total' : `${estimatedCount} of ${rows.length} totals`} {estimatedCount === 1 ? 'guesses' : 'guess'} the
                  flight from {s.home.name}</strong>: no cached fare fits the day. Marked ~, they can be far too low.
              </span>
            </div>
          )}
          {status.kind === 'rows' && bagLeftOutCount > 0 && (
            <div className="banner-warning is-strong" role="status">
              <Icon name="luggage" className="warning-icon" />
              <span className="grow">
                <strong>Prices leave out a checked bag.</strong>{' '}
                {bagLeftOutCount === rows.length ? 'None of these trips include' : `${bagLeftOutCount} of ${rows.length} trips don’t include`} one,
                and adding it usually costs extra.
              </span>
              <button type="button" className="banner-action" onClick={() => set({ bagChecked: true })}>Add checked bag</button>
            </div>
          )}
        </div>
      )}

      <div className="list-scroll" ref={listRef}>
        {status.kind === 'loading' && <SkeletonRows />}

        {status.kind === 'rows' && (
          <>
            {rows.map(row => {
              const id = row.airport.iata;
              const selected = id === s.selectedId;
              const hovered = id === s.hoverId;
              const tier = TIERS[row.tier];
              const stale = row.ageHours !== null && row.ageHours >= STALE_ROW_HOURS;
              const warnings = warningsOf(row);
              return (
                <div key={id} data-id={id} role="button" tabIndex={0}
                  className={`row ${selected ? 'is-selected' : ''} ${hovered ? 'is-hovered' : ''}`}
                  onMouseEnter={() => set({ hoverId: id })} onMouseLeave={() => set(st => ({ hoverId: st.hoverId === id ? null : st.hoverId }))}
                  onClick={() => select(id)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(id); } }}
                >
                  <div className="row-main">
                    <div className="row-title">
                      <span className="row-city">{row.airport.city}</span>
                      <span className="row-code">{id}</span>
                      <span className="row-country">{row.airport.country}</span>
                    </div>
                    <div className="row-line">
                      <span className={row.fare.transfers ? 'stops' : 'stops nonstop'}>{stopsLabel(row.fare.transfers)}</span>
                      {row.via && <> in {row.via.city}</>}
                      {' · '}{formatDuration(row.durationMinutes)}
                      {row.fare.airlines.length > 0 && <> · {row.fare.airlines.join(', ')}</>}
                    </div>
                    {row.via && (
                      <div className="self-transfer-note" title={SELF_TRANSFER_WARNING}>
                        <Icon name="warning" size={15} />Self-transfer: connection not guaranteed
                      </div>
                    )}
                    {warnings.estimatedHomeFlight && (
                      <div className="row-warning" title={ESTIMATE_WARNING}>
                        <Icon name="warning" size={15} />Flight from {s.home.name} is an estimate
                      </div>
                    )}
                    {warnings.checkedBag === 'unpriced' && (
                      <div className="row-warning" title={UNPRICED_BAG_WARNING}>
                        <Icon name="luggage" size={15} />Checked bag fee unknown, not in the price
                      </div>
                    )}
                    <div className="row-meta">
                      <span>{dateRange(row.fare.departure_at, row.fare.return_at)}</span>
                      <span className="dot">·</span>
                      {row.fare.live ? (
                        <span className="age is-live" title="Checked on Google Flights">
                          <Icon name="bolt" size={15} />live {formatAge(row.ageHours)}
                          {' · '}<span className="live-was">{money(liveWas(row))}</span>
                        </span>
                      ) : (
                        <span className={`age ${stale ? 'is-stale' : ''}`}>
                          <Icon name={stale ? 'warning' : 'history'} size={15} />found {formatAge(row.ageHours)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="row-price">
                    <span className={`price-pill ${warnings.estimatedHomeFlight && hasHome ? 'is-estimate' : ''} ${row.fare.live ? 'is-live' : ''}`}
                      style={selected ? undefined : { background: tier.bg, color: tier.fg, borderColor: tier.bd }}>
                      {row.fare.live && <Icon name="bolt" size={14} />}
                      {warnings.estimatedHomeFlight && hasHome ? '~' : ''}{money(row.value)}
                    </span>
                    <span className="price-caption">
                      {hasHome ? (warnings.estimatedHomeFlight ? 'estimated total' : 'total trip') : priceCaption}
                    </span>
                  </div>
                  <BagTags baggage={row.fare.baggage} chosen={bags} money={money} round={s.trip === 'round'} cabin={s.cabin} />
                  {(() => {
                    const legs = tripLegs(row, { home: hasHome ? s.home : null, arrivalIata: arrivalOf(row), bags, cabin: s.cabin, travellers, trip: s.trip });
                    const itemised = !!row.ground || legs.some(leg => leg.bags.length > 0);
                    return itemised && (
                      <TripBreakdown legs={legs} home={hasHome ? s.home : null} money={money} round={s.trip === 'round'}
                        cabin={s.cabin} totalLabel={hasHome ? 'Total trip' : priceCaption} compact />
                    );
                  })()}
                </div>
              );
            })}
            <p className="list-footnote">
              Prices are cached from recent searches, not live fares. Ground costs are estimates for the cheapest usual option.
              {(s.bagCabin || s.bagChecked) && ' Bag fees are estimates of each airline’s usual price.'}
              {(s.adults + s.children + s.infants > 1 || s.cabin !== 'Economy') && ' Cabin and group prices are scaled estimates.'}
            </p>
          </>
        )}

        {status.kind === 'no-destination' && (
          <div className="state-panel">
            <Icon name="flight_land" size={32} className="accent" />
            <div className="state-title">Where do you want to go?</div>
            <div className="state-body">Pick a destination and we’ll show every airport you could fly from, with prices on the map.</div>
            <div className="chip-row wrap">
              {placePicks.map(d => <button type="button" key={d.label} className="pill-button" onClick={d.pick}>{d.label}</button>)}
            </div>
          </div>
        )}

        {status.kind === 'no-origin' && (
          <div className="state-panel">
            <Icon name="flight_takeoff" size={32} className="accent" />
            <div className="state-title">Where are you flying from?</div>
            <div className="state-body">Pick an airport or city and we’ll show everywhere you could fly to, with prices on the map.</div>
            <div className="chip-row wrap">
              {placePicks.map(d => <button type="button" key={d.label} className="pill-button" onClick={d.pick}>{d.label}</button>)}
            </div>
          </div>
        )}

        {status.kind === 'empty' && (
          <div className="state-panel">
            <Icon name="search" size={30} className="faint" />
            <div className="state-title">{status.title}</div>
            <div className="state-body">{status.body}</div>
            <div className="column gap-8">
              {status.suggestions.map(g => (
                <button type="button" key={g.label} className="suggestion" onClick={g.pick}>
                  <span>{g.label}</span><span className="subtle">{g.note}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {status.kind === 'error' && (
          <div className="state-panel">
            <Icon name="error" size={30} className="danger" />
            <div className="state-title">We couldn’t load prices</div>
            <div className="state-body">The fare cache didn’t respond. Your search and filters are kept, so try again in a moment.</div>
            <button type="button" className="primary-button with-icon" onClick={onRetry}><Icon name="refresh" />Try again</button>
          </div>
        )}
      </div>
    </aside>
  );
}

export const ESTIMATE_WARNING = 'No cached fare for the flight from your home city leaves on a day that connects '
  + '(and none ever covers the way back of a round trip), so Whence estimates it from cached fares on other days, '
  + 'or else from the distance. Real fares on thin or indirect routes can cost far more: check its live price.';

export const UNPRICED_BAG_WARNING = 'This fare doesn’t include a checked bag, and we have no typical fee for '
  + 'this airline, so the price leaves the bag out. Check the airline’s bag price.';

export const SELF_TRANSFER_WARNING = 'Whence joined two separate tickets here. No airline guarantees the '
  + 'connection: if the first flight is late you may miss the second and have to pay for a new ticket. '
  + 'Bags are not checked through, and you may need a transit visa to collect them and check in again.';

function listTitle(anchor: SearchAnchor, status: ListStatus, count: number): string {
  if (anchor.direction === 'outbound') {
    if (status.kind === 'loading') return `Finding flights from ${anchor.name}…`;
    if (status.kind === 'error') return `Flights from ${anchor.name}`;
    return `${count} ${count === 1 ? 'place' : 'places'} to fly to from ${anchor.name}`;
  }
  if (status.kind === 'loading') return `Finding flights to ${anchor.name}…`;
  if (status.kind === 'error') return `Flights to ${anchor.name}`;
  return `${count} ${count === 1 ? 'airport' : 'airports'} with flights to ${anchor.name}`;
}

export function unpricedLabel(kinds: string[]): string {
  return kinds.length > 1 ? 'Bags' : kinds[0] === 'cabin' ? 'Cabin bag' : 'Checked bag';
}

export function stopsLabel(transfers: number): string {
  return transfers === 0 ? 'Nonstop' : transfers === 1 ? '1 stop' : `${transfers} stops`;
}

export function dateRange(depart: string, ret: string | null, arrow = '–'): string {
  return ret ? `${formatDay(depart)} ${arrow} ${formatDay(ret)}` : formatDay(depart);
}

function SkeletonRows() {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="skeleton-row" style={{ animationDelay: `${i * 0.08}s` }}>
          <div>
            <div className="skeleton-bar" style={{ width: 90 + ((i * 37) % 70), height: 14 }} />
            <div className="skeleton-bar" style={{ width: 190, height: 10, marginTop: 10 }} />
            <div className="skeleton-bar" style={{ width: 130, height: 10, marginTop: 8 }} />
          </div>
          <div className="skeleton-bar" style={{ width: 58, height: 26 }} />
        </div>
      ))}
    </div>
  );
}

