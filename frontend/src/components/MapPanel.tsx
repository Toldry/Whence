import { useRef } from 'react';
import { MOCK_AIRPORTS, type HomeCity } from '../data/places';
import { liveWas } from '../lib/live';
import { formatAge, formatDuration, formatMoney, km } from '../lib/format';
import type { SearchAnchor } from '../lib/anchor';
import { liveTickets } from '../lib/liveLinks';
import { displayCurrency } from '../lib/currencies';
import {
  isEstimatedFlight, priceWarnings, STALE_ROW_HOURS, type BagChoice, type ResultRow, type Travellers,
} from '../lib/results';
import type { Store } from '../state';
import { ACCENT, TIERS } from '../theme';
import { InboundMap, type MapApi } from './InboundMap';
import { BagTags } from './BagTags';
import { legTime, TripBreakdown } from './TripBreakdown';
import { tripLegs } from '../lib/tripLegs';
import {
  dateRange, ESTIMATE_WARNING, SELF_TRANSFER_WARNING, stopsLabel, UNPRICED_BAG_WARNING, type ListStatus,
} from './ResultsList';
import { Icon } from './ui';

const CARD_WIDTH = 300;
const HALF_CARD = CARD_WIDTH / 2 + 12;

export function MapPanel({ store, anchor, rows, status, legend, priceCaption }: {
  store: Store;
  /** The fixed end of the search; null until one is chosen. */
  anchor: SearchAnchor | null;
  rows: ResultRow[];
  status: ListStatus;
  legend: { color: string; label: string }[];
  priceCaption: string;
}) {
  const { state: s, set } = store;
  const apiRef = useRef<MapApi | null>(null);
  const money = (v: number) => formatMoney(v, s.currency);
  const outbound = anchor?.direction === 'outbound';
  const home = s.includeGround ? s.home : null;
  const showing = status.kind === 'rows';

  const notice = status.kind === 'loading' ? { icon: 'history', text: 'Loading cached prices…' }
    : status.kind === 'error' ? { icon: 'error', text: 'Prices unavailable right now' }
      : status.kind === 'empty' ? { icon: 'search', text: outbound ? 'No places to show' : 'No airports to show' }
        : status.kind === 'no-destination' ? { icon: 'flight_land', text: 'Choose a destination' }
          : status.kind === 'no-origin' ? { icon: 'flight_takeoff', text: 'Choose where to fly from' } : null;

  // The card follows a hovered marker, otherwise the selected one.
  const selectedId = rows.some(r => r.airport.iata === s.selectedId) ? s.selectedId : null;
  const hoverId = s.hoverId && rows.some(r => r.airport.iata === s.hoverId) ? s.hoverId : null;
  const cardId = hoverId ?? selectedId;
  const cardRow = cardId ? rows.find(r => r.airport.iata === cardId) : undefined;
  const focus = s.focusPoint && cardRow && s.focusPoint.id === cardId ? s.focusPoint : null;

  return (
    <div className="map-panel">
      <InboundMap
        items={showing && anchor ? rows.map(r => ({
          id: r.airport.iata, lat: r.airport.lat, lon: r.airport.lon, label: (home && isEstimatedFlight(r.ground) ? '~' : '') + money(r.value), tier: r.tier, value: r.value,
          arcEnd: outbound ? r.departure : anchor, groundEnd: r.departure,
        })) : []}
        tiers={TIERS}
        anchor={anchor ? {
          key: `${anchor.direction}:${anchor.iata}`, label: anchor.name,
          icon: outbound ? 'flight_takeoff' : 'flight_land', lat: anchor.lat, lon: anchor.lon,
        } : null}
        home={home}
        groundFrom={home}
        loading={status.kind === 'loading'}
        skeleton={MOCK_AIRPORTS.filter(a => a.iata !== anchor?.iata)}
        hoverId={s.hoverId}
        selectedId={selectedId}
        focusId={cardId}
        fitRequest={s.fitRequest}
        accent={ACCENT}
        onHover={id => set({ hoverId: id })}
        onSelect={id => set({ selectedId: id, hoverId: null })}
        onFocusPoint={focusPoint => set({ focusPoint })}
        onReady={api => { apiRef.current = api; }}
      />

      <div className="map-controls">
        <div className="map-control-group">
          <button type="button" title="Zoom in" onClick={() => apiRef.current?.zoomIn()}><Icon name="add" size={20} /></button>
          <div className="map-control-sep" />
          <button type="button" title="Zoom out" onClick={() => apiRef.current?.zoomOut()}><Icon name="remove" size={20} /></button>
        </div>
        <button type="button" className="map-control-single" title={outbound ? 'Show all destinations' : 'Show all origins'}
          onClick={() => apiRef.current?.fitAll()}>
          <Icon name="fit_screen" size={20} />
        </button>
      </div>

      {notice && <div className="map-notice"><Icon name={notice.icon} className="muted" />{notice.text}</div>}

      {showing && legend.length > 0 && (
        <div className="legend">
          <div className="legend-head"><span>{home ? 'Total trip cost' : 'Flight price'}</span><span className="faint">cheaper → pricier</span></div>
          <div className="legend-scale">
            {legend.map((l, i) => (
              <div key={i} className="legend-step"><div className="legend-swatch" style={{ background: l.color }} /><span>{l.label}</span></div>
            ))}
          </div>
        </div>
      )}

      {cardRow && focus && anchor && (
        <RouteCard
          row={cardRow} focus={focus} pinned={cardId === selectedId && (!hoverId || hoverId === selectedId)}
          arrival={outbound ? cardRow.airport : { iata: anchor.iata, city: anchor.name }}
          home={home} money={money} currency={displayCurrency(s.currency)} round={s.trip === 'round'} caption={priceCaption}
          bags={{ cabin: s.bagCabin, checked: s.bagChecked }}
          cabin={s.cabin} travellers={{ adults: s.adults, children: s.children, infants: s.infants }}
          onClose={() => set({ selectedId: null })}
          onAddCheckedBag={() => set({ bagChecked: true })}
        />
      )}
    </div>
  );
}

function RouteCard({
  row, focus, pinned, arrival, home, money, currency, round, caption, bags, cabin, travellers, onClose, onAddCheckedBag,
}: {
  row: ResultRow;
  bags: BagChoice;
  cabin: string;
  travellers: Travellers;
  focus: { x: number; y: number; w: number; h: number };
  pinned: boolean;
  /** Where the flight lands: the search's destination, or the row's place on an outbound search. */
  arrival: { iata: string; city: string };
  home: HomeCity | null;
  money(v: number): string;
  /** Selected currency code, passed on to the live price links. */
  currency: string;
  round: boolean;
  caption: string;
  onClose(): void;
  onAddCheckedBag(): void;
}) {
  const warnings = priceWarnings(row, bags, cabin);
  const stale = row.ageHours !== null && row.ageHours >= STALE_ROW_HOURS;

  // Place above the marker, else below, else beside it.
  const legs = row.via ? row.fare.self_transfer?.legs ?? [] : [];
  // Leg prices scaled like the fare (cabin and party).
  const legScale = row.fare.price > 0 ? row.ticket / row.fare.price : 1;
  const tripParts = tripLegs(row, { home, arrivalIata: arrival.iata, bags, cabin, travellers, trip: round ? 'round' : 'oneway' });
  const bagLines = tripParts.reduce((count, part) => count + part.bags.length, 0);
  // The journey is listed leg by leg when it has more than one price in it.
  const itemised = tripParts.length > 1 || bagLines > 0;
  // One button per separate ticket, the flight from home included.
  const tickets = liveTickets(row, home, arrival.iata, currency);
  const warningCount = (warnings.estimatedHomeFlight ? 1 : 0) + (warnings.checkedBag ? 1 : 0);
  // What adding a checked bag would cost, from the same fees as when it is chosen.
  const checkedBagFee = warnings.checkedBag === 'left-out'
    ? tripLegs(row, { home, arrivalIata: arrival.iata, bags: { ...bags, checked: true }, cabin, travellers, trip: round ? 'round' : 'oneway' })
      .flatMap(part => part.bags).filter(bag => bag.kind === 'checked').reduce((sum, bag) => sum + bag.cost, 0)
    : 0;
  const estimatedHeight = 225 + 30 + 70 * warningCount + (itemised ? 60 + 45 * tripParts.length + 26 * bagLines : 0)
    + (row.nonstopAlternative ? 20 : 0) + (pinned ? 50 * tickets.length : 0) + (legs.length ? (itemised ? 90 : 150) : 0);
  const clampX = (x: number) => Math.max(HALF_CARD, Math.min(focus.w - HALF_CARD, x));
  let top: number | null = focus.y - 22 - estimatedHeight;
  let left = clampX(focus.x);
  if (top < 8) top = focus.y + 22 + estimatedHeight <= focus.h - 8 ? focus.y + 22 : null;
  if (top === null) {
    top = Math.max(8, Math.min(focus.h - estimatedHeight - 8, focus.y - estimatedHeight / 2));
    left = focus.x > focus.w / 2 ? clampX(focus.x - 186) : clampX(focus.x + 186);
  }

  return (
    <div className={`route-card ${pinned ? 'is-pinned' : ''}`}
      style={{ left, top, maxHeight: Math.max(160, focus.h - top - 8) }}
      onClick={e => e.stopPropagation()}>
      <div className="route-card-head">
        <div className="grow column">
          <div className="row-title"><span className="card-city">{row.airport.city}</span><span className="row-code">{row.airport.iata}</span></div>
          <span className="subtle">{row.departure.name} → {arrival.city} · {km(row.km)}</span>
        </div>
        {pinned && <button type="button" className="round-icon-button" title="Close" onClick={onClose}><Icon name="close" /></button>}
      </div>
      <div className="card-facts">
        <div><Icon name="schedule" size={16} className="faint" />
          <span><span className={row.fare.transfers ? 'stops' : 'stops nonstop'}>{stopsLabel(row.fare.transfers)}</span>{row.via && <> in {row.via.city}</>} · {formatDuration(row.durationMinutes)}</span></div>
        {row.fare.airlines.length > 0 && <div><Icon name="flight" size={16} className="faint" /><span>{row.fare.airlines.join(', ')}</span></div>}
        <div><Icon name="calendar_month" size={16} className="faint" />
          <span>{row.fare.return_at ? dateRange(row.fare.departure_at, row.fare.return_at, '→') : `${dateRange(row.fare.departure_at, null)} · one way`}</span></div>
        {row.nonstopAlternative && <div className="subtle indent">Nonstop from {money(row.nonstopAlternative.flight)}</div>}
      </div>
      <BagTags baggage={row.fare.baggage} chosen={bags} money={money} round={round} cabin={cabin} />
      {legs.length > 0 && row.via && row.fare.self_transfer && (
        <div className="self-transfer-box">
          <div className="self-transfer-head"><Icon name="warning" size={16} />Self-transfer on separate tickets</div>
          <p>{SELF_TRANSFER_WARNING}</p>
          {!itemised && legs.map((leg, index) => (
            <div key={index} className="card-line">
              <span>{leg.origin} → {leg.destination} · {legTime(leg.departure_at)}{leg.airlines.length ? ` · ${leg.airlines.join(', ')}` : ''}</span>
              <strong>{money(leg.price * legScale)}</strong>
            </div>
          ))}
          <div className="subtle">{formatDuration(row.fare.self_transfer.layover_minutes)} to change planes in {row.via.city}</div>
        </div>
      )}
      {warningCount > 0 && (
        <div className="price-warnings" role="status">
          {warnings.estimatedHomeFlight && home && (
            <div className="price-warning" title={ESTIMATE_WARNING}>
              <Icon name="warning" size={17} />
              <span><strong>Rough estimate.</strong> The flight from {home.name} is priced from distance, not a real
                fare. Live fares can be far higher: check {tickets.length > 1 ? 'ticket 1' : 'the live price'}.</span>
            </div>
          )}
          {warnings.checkedBag === 'left-out' && (
            <div className="price-warning">
              <Icon name="luggage" size={17} />
              <span className="grow"><strong>No checked bag in this price.</strong>{' '}
                {checkedBagFee > 0 ? `Adding one costs about ${money(checkedBagFee)} more.` : 'Adding one usually costs extra.'}</span>
              <button type="button" className="banner-action" onClick={onAddCheckedBag}>Add</button>
            </div>
          )}
          {warnings.checkedBag === 'unpriced' && (
            <div className="price-warning" title={UNPRICED_BAG_WARNING}>
              <Icon name="luggage" size={17} />
              <span><strong>Checked bag not priced.</strong> We don’t know this airline’s bag fee, so the total leaves it out.</span>
            </div>
          )}
        </div>
      )}
      {itemised ? (
        <div className="card-total">
          <TripBreakdown legs={tripParts} home={home} money={money} round={round} cabin={cabin}
            totalLabel={row.ground ? 'Total trip' : caption} />
        </div>
      ) : (
        <div className="card-price"><span className="card-price-value">{money(row.flight)}</span><span className="subtle">{caption}</span></div>
      )}
      {row.fare.live ? (
        <div className="age is-live">
          <Icon name="bolt" size={15} />
          <span>
            Live on Google Flights {formatAge(row.ageHours)}, was {money(liveWas(row))} cached
            {row.fare.live.link && (
              <> · <a href={row.fare.live.link} target="_blank" rel="noopener noreferrer">See it there</a></>
            )}
          </span>
        </div>
      ) : (
        <div className={`age ${stale ? 'is-stale' : ''}`}>
          <Icon name={stale ? 'warning' : 'history'} size={15} />
          {row.ageHours === null ? 'Price age unknown' : `Price found ${formatAge(row.ageHours)}`}{stale ? ' · may have changed' : ''}
        </div>
      )}
      {pinned && tickets.length > 1 && tickets.map((ticket, index) => (
        <a key={index} className="primary-button wide" href={ticket.link} target="_blank" rel="noopener noreferrer"
          title={ticket.fromHome ? `Live prices for the flight from ${home?.name}, on the day it should leave` : undefined}>
          Check ticket {index + 1}: {ticket.fromHome && home ? home.name : ticket.origin} → {ticket.destination}
          <Icon name="open_in_new" size={17} />
        </a>
      ))}
      {pinned && tickets.length === 1 && (
        <a className="primary-button wide" href={tickets[0].link} target="_blank" rel="noopener noreferrer">
          Check live price<Icon name="open_in_new" size={17} />
        </a>
      )}
    </div>
  );
}
