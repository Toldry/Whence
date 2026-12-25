import type { FareBaggage } from '../api/types';
import type { BagChoice } from '../lib/results';
import { Icon } from './ui';

const KIND = {
  cabin: { name: 'Cabin bag', icon: 'carry_on_bag', what: 'a full-size cabin bag for the overhead locker' },
  checked: { name: 'Checked bag', icon: 'luggage', what: 'one checked bag' },
} as const;

/**
 * Two tags, cabin bag and checked bag, saying whether the fare includes each one and,
 * when it does not, roughly what adding one costs per traveller.
 */
export function BagTags({ baggage, chosen, money, round, cabin }: {
  baggage: FareBaggage | null | undefined;
  /** The searched cabin; above economy both bags count as included, as in the price. */
  cabin: string;
  /** Bags being priced in; their tags are highlighted. */
  chosen: BagChoice;
  money(v: number): string;
  round: boolean;
}) {
  return (
    <div className="bag-tags">
      <BagTag kind="cabin" baggage={baggage} chosen={chosen.cabin} money={money} round={round} cabin={cabin} />
      <BagTag kind="checked" baggage={baggage} chosen={chosen.checked} money={money} round={round} cabin={cabin} />
    </div>
  );
}

function BagTag({ kind, baggage, chosen, money, round, cabin }: {
  kind: keyof BagChoice; baggage: FareBaggage | null | undefined; chosen: boolean; money(v: number): string; round: boolean;
  cabin: string;
}) {
  const { name, icon, what } = KIND[kind];
  const included = kind === 'cabin' ? baggage?.cabin_bag : baggage?.checked_bag;
  const fee = kind === 'cabin' ? baggage?.cabin_bag_fee : baggage?.checked_bag_fee;
  const perTrip = round ? ' per traveller, both ways' : ' per traveller';

  let state: 'included' | 'fee' | 'none' | 'unknown';
  let label: string;
  let title: string;
  if (cabin !== 'Economy' && !included) {
    // Matches bagLinesFor: cabins above economy include both bags on almost every airline.
    state = 'included';
    label = name;
    title = `${cabin} fares include ${what} on almost every airline.`;
  } else if (included == null) {
    state = 'unknown';
    label = `${name} ?`;
    title = `The cached fare doesn’t say whether ${what} is included. Check the live price.`;
  } else if (included) {
    state = 'included';
    label = name + (kind === 'checked' ? checkedDetail(baggage!) : '');
    title = `${capitalise(what)} is included in this fare.`;
  } else if (fee != null) {
    state = 'fee';
    label = `${name} +${money(fee)}`;
    title = `Not included. Adding ${what} usually costs about ${money(fee)}${perTrip} with this airline. `
      + 'This is an estimate: low-cost airlines change bag prices by route and date.';
  } else {
    state = 'none';
    label = `No ${name.toLowerCase()}`;
    title = `Not included in this fare. We don’t have a typical price for adding ${what} with this airline.`;
  }
  return (
    <span className={`bag-tag is-${state} ${chosen ? 'is-chosen' : ''}`} title={title}>
      <Icon name={icon} size={15} />
      {state === 'included' && <Icon name="check" size={14} />}
      {label}
      {state === 'fee' && <span className="bag-est">est.</span>}
    </span>
  );
}

function checkedDetail(baggage: FareBaggage): string {
  const pieces = baggage.checked_bag_pieces;
  const kg = baggage.checked_bag_kg;
  if (pieces && pieces > 1) return kg ? ` ${pieces}×${kg} kg` : ` ×${pieces}`;
  return kg ? ` ${kg} kg` : '';
}

const capitalise = (text: string) => text[0].toUpperCase() + text.slice(1);
