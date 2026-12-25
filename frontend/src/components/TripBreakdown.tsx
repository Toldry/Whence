import type { HomeCity } from '../data/places';
import { formatDuration } from '../lib/format';
import type { BagLine } from '../lib/results';
import { legsTotal, type TripLeg } from '../lib/tripLegs';
import { GROUND_MODE } from './ResultsList';
import { Icon } from './ui';

const BAG_NAME = { cabin: 'Cabin bag', checked: 'Checked bag' } as const;
const BAG_ICON = { cabin: 'carry_on_bag', checked: 'luggage' } as const;

/**
 * The journey in the order it is made, top to bottom: getting to the airport, then each
 * flight, each with its own bags hanging off it, then the total.
 */
export function TripBreakdown({ legs, home, money, round, cabin, totalLabel, compact }: {
  legs: TripLeg[];
  home: HomeCity | null;
  money(v: number): string;
  round: boolean;
  /** The searched cabin, for "included in the Business fare". */
  cabin: string;
  totalLabel: string;
  /** The results list's smaller version. */
  compact?: boolean;
}) {
  return (
    <div className={`trip-legs ${compact ? 'is-compact' : ''}`}>
      {legs.map((leg, index) => (
        <div key={index} className="trip-leg">
          <div className="trip-line">
            <span className="trip-what">
              <Icon name={GROUND_MODE[leg.mode].icon} size={15} className="muted" />
              <span className="column">
                <span>{legTitle(leg, home)}</span>
                {legDetail(leg, round) && <span className="subtle">{legDetail(leg, round)}</span>}
              </span>
            </span>
            <strong className={leg.estimated ? 'is-estimate' : undefined}>{leg.estimated ? '~' : ''}{money(leg.cost)}</strong>
          </div>
          {leg.bags.map(bag => (
            <div key={bag.kind} className={`trip-line trip-bag is-${bag.state}`} title={bagTitle(bag, cabin, round)}>
              <span className="trip-what">
                <Icon name={BAG_ICON[bag.kind]} size={15} className="muted" />
                <span>{BAG_NAME[bag.kind]}{bagNote(bag)}</span>
              </span>
              <strong>{bag.state === 'unpriced' ? '?' : money(bag.cost)}</strong>
            </div>
          ))}
        </div>
      ))}
      <div className="trip-sep" />
      <div className="trip-line trip-sum"><span>{totalLabel}</span><span>{legs.some(leg => leg.estimated) ? '~' : ''}{money(legsTotal(legs))}</span></div>
    </div>
  );
}

function legTitle(leg: TripLeg, home: HomeCity | null): string {
  if (leg.kind === 'flight') return `Flight ${leg.from} → ${leg.to}`;
  if (leg.betweenAirports && leg.mode === 'transfer') return `${leg.from} → ${leg.to} by airport transfer`;
  if (leg.mode === 'transfer') return `${home?.name ?? leg.from} to the airport`;
  return `${leg.from} → ${leg.to} by ${GROUND_MODE[leg.mode].verb}`;
}

function legDetail(leg: TripLeg, round: boolean): string {
  if (leg.kind === 'ground') {
    const time = `${leg.minutes != null ? formatDuration(leg.minutes) : ''}${round ? ' each way, priced both ways' : ''}`;
    return [time, leg.note, leg.airlines.join(', ') || null].filter(Boolean).join(' · ');
  }
  const parts = [leg.departureAt ? legTime(leg.departureAt) : null, leg.airlines.join(', ') || null];
  return parts.filter(Boolean).join(' · ');
}

function bagNote(bag: BagLine): string {
  if (bag.state === 'included') return ' · included in ticket price';
  if (bag.state === 'unpriced') return ' · not priced';
  return bag.generic ? ' · typical fee, est.' : ' · est.';
}

function bagTitle(bag: BagLine, cabin: string, round: boolean): string {
  const both = round ? ', both ways' : '';
  if (bag.state === 'included') {
    return bag.reason === 'cabin' ? `${cabin} fares include this bag on almost every airline.` : 'This fare includes this bag.';
  }
  if (bag.state === 'unpriced') {
    return 'This fare doesn’t include the bag, and we have no typical fee for this airline, so the total leaves it out.';
  }
  return bag.generic
    ? `The airline of this flight isn’t known, so this is a typical fee for adding the bag${both}, for the whole party.`
    : `This airline’s usual fee for adding the bag${both}, for the whole party. Low-cost airlines change it by route and date.`;
}

/** "Wed 25 Nov, 16:20" in the airport's local time, as the upstream sends it. */
export function legTime(departureAt: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(departureAt);
  if (!match) return departureAt;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const label = day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${label}, ${match[4]}`;
}
