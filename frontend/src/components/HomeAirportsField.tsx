/**
 * The "From" field of an outbound search: a home city and the airports around it. Every
 * airport within the chosen distance counts, so a cheaper flight from the next city over
 * shows up with the trip to its airport added.
 */
import { useState } from 'react';
import type { NearbyAirport } from '../api';
import type { HomeCity } from '../data/places';
import { estimateGround } from '../data/geo';
import { shortAirportName } from '../lib/anchor';
import { formatDuration, formatMoney, km } from '../lib/format';
import { homeKey, useCitySearch } from '../lib/useCitySearch';
import { airportsInReach, MAX_DEPARTURES, NEARBY_SEARCH_KM, type NearbyStatus } from '../lib/useFareSearch';
import type { Store } from '../state';
import { GROUND_MODE } from './ResultsList';
import { Dropdown, Icon, PrimaryButton } from './ui';

/** "Lyon", "Lyon and Geneva", "Lyon, Geneva and Grenoble", or "London, 4 airports". */
export function describeDepartures(departures: NearbyAirport[], home: HomeCity): string {
  if (!departures.length) return home.name;
  const cities = [...new Set(departures.map(airport => airport.city))];
  if (cities.length === 1) {
    return departures.length === 1 ? `${cities[0]} (${departures[0].iata})` : `${cities[0]}, ${departures.length} airports`;
  }
  if (cities.length <= 3) return `${cities.slice(0, -1).join(', ')} and ${cities.at(-1)}`;
  return `${cities.slice(0, 2).join(', ')} + ${cities.length - 2} more`;
}

export function HomeAirportsField({ store, nearby, departures }: {
  store: Store;
  nearby: NearbyStatus;
  /** The airports the search leaves from: ticked and in reach. */
  departures: NearbyAirport[];
}) {
  const { state: s, set, togglePopover, closePopover } = store;
  const open = s.popover === 'from';
  const [query, setQuery] = useState('');
  const { homes, searching, needle } = useCitySearch(query, open);
  const inReach = airportsInReach(nearby.airports, s.airportsKm);
  const money = (value: number) => formatMoney(value, s.currency);

  const pickHome = (home: HomeCity) => {
    // A new home brings new airports, so earlier choices no longer apply.
    set({ home, airportsOff: [], selectedId: null, hoverId: null });
    setQuery('');
  };
  const toggle = (iata: string) => set(st => ({
    airportsOff: st.airportsOff.includes(iata) ? st.airportsOff.filter(code => code !== iata) : [...st.airportsOff, iata],
  }));

  const count = departures.length;
  const label = count > 1 ? `From · ${count} airports near ${s.includeGround ? 'home' : s.home.name}` : 'From';
  const value = nearby.loading ? s.home.name : describeDepartures(departures, s.home);

  return (
    <Dropdown
      className="field-wrap field-from" open={open} onToggle={() => togglePopover('from')} width={420}
      triggerClassName="field"
      trigger={<>
        <Icon name="flight_takeoff" size={22} className="muted" />
        <span className="field-text">
          <span className="field-label">{label}</span>
          <span className="field-value">{value}</span>
        </span>
        <Icon name="expand_more" size={20} className="faint" />
      </>}
    >
      <div className="popover-body origin-body">
        <label className="search-input">
          <Icon name="search" className="faint" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search for your home city"
            aria-label="Your home city"
            onKeyDown={e => { if (e.key === 'Enter' && needle && homes[0]) { e.preventDefault(); pickHome(homes[0]); } }} />
          {needle && (
            <button type="button" className="icon-button-plain" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="close" size={18} />
            </button>
          )}
        </label>

        {needle ? (
          <div className="pick-list scroll" role="listbox" aria-label="Cities">
            {homes.map(home => (
              <button type="button" role="option" aria-selected={homeKey(home) === homeKey(s.home)} key={homeKey(home)}
                className="option" onClick={() => pickHome(home)}>
                <span className="grow">
                  <span className="strong">{home.name}</span>{home.country && <span className="subtle">, {home.country}</span>}
                </span>
                {home.iata && <span className="code-badge">{home.iata}</span>}
              </button>
            ))}
            {!homes.length && (
              <div className="popover-note">{searching ? 'Searching…' : `No cities match “${query.trim()}”.`}</div>
            )}
          </div>
        ) : (
          <>
            <div className="pick-heading">Airports near {s.home.name}</div>
            <div className="pick-list airport-list scroll" role="group" aria-label={`Airports near ${s.home.name}`}>
              {nearby.loading && <div className="popover-note">Finding airports near {s.home.name}…</div>}
              {nearby.failed && (
                <div className="popover-note">
                  Couldn’t load the airports near {s.home.name}.
                  {s.home.iata ? ` Flying from ${s.home.iata} only.` : ' Try another city.'}
                </div>
              )}
              {!nearby.loading && !nearby.failed && !inReach.length && (
                <div className="popover-note">No airports with flights within {km(NEARBY_SEARCH_KM)} of {s.home.name}.</div>
              )}
              {inReach.map(airport => {
                const checked = !s.airportsOff.includes(airport.iata);
                const ground = estimateGround(s.home, airport);
                const mode = GROUND_MODE[ground.mode];
                const name = shortAirportName(airport.name);
                return (
                  <button type="button" role="checkbox" aria-checked={checked} key={airport.iata}
                    className={`option pick-row airport-row ${checked ? 'is-selected' : ''}`} onClick={() => toggle(airport.iata)}>
                    <Icon name={checked ? 'check_box' : 'check_box_outline_blank'} size={20} className={checked ? 'accent' : 'faint'} />
                    <span className="grow column airport-text">
                      <span className="pick-label">
                        <span className="strong">{name}</span>
                        {!name.toLowerCase().includes(airport.city.toLowerCase()) && (
                          <span className="subtle"> · {airport.city}</span>
                        )}
                      </span>
                      <span className="subtle">
                        {s.includeGround
                          ? `${money(ground.cost)} ${mode.label} · ${formatDuration(ground.minutes)} from home`
                          : `${km(airport.km)} from ${s.home.name}`}
                      </span>
                    </span>
                    <span className="code-badge">{airport.iata}</span>
                  </button>
                );
              })}
            </div>
            <div className="control-group airports-reach">
              <div className="range-head">
                <span className="control-label">Airports within</span>
                <span className="strong tabular">{km(s.airportsKm)} of {s.home.name}</span>
              </div>
              <input type="range" min={0} max={NEARBY_SEARCH_KM} step={10} value={s.airportsKm}
                aria-label={`Distance from ${s.home.name}`}
                onChange={e => set({ airportsKm: Number(e.target.value) })} />
            </div>
          </>
        )}

        <div className="popover-footer">
          <span className="subtle">
            {inReach.filter(airport => !s.airportsOff.includes(airport.iata)).length > MAX_DEPARTURES
              ? `Searches the ${MAX_DEPARTURES} nearest ticked airports. `
              : ''}
            {s.includeGround
              ? 'Ground prices are one way, per adult. Each fare adds the trip there and back.'
              : 'Turn on “Include getting to the airport” to compare door to door.'}
          </span>
          <PrimaryButton onClick={closePopover}>Done</PrimaryButton>
        </div>
      </div>
    </Dropdown>
  );
}
