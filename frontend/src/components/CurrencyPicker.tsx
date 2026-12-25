import { useState } from 'react';
import { currencyName, displayCurrency, matchesCurrency, menuCurrencies, useRates } from '../lib/currencies';
import { currencySymbol, formatDay } from '../lib/format';
import { Dropdown, Icon, hasFinePointer } from './ui';

/** The currency menu in the header: a search field over every currency with a rate. */
export function CurrencyPicker({ value, open, onToggle, onPick }: {
  value: string; open: boolean; onToggle(): void; onPick(code: string): void;
}) {
  const { rates, date } = useRates();
  const [query, setQuery] = useState('');
  const shown = displayCurrency(value);
  const codes = menuCurrencies(rates).filter(code => matchesCurrency(code, query));
  const pick = (code: string) => { setQuery(''); onPick(code); };

  return (
    <Dropdown open={open} onToggle={onToggle} align="right" width={300}
      triggerClassName="pill-button with-caret" label={`Currency: ${currencyName(shown)}`}
      trigger={<>{shown} · {currencySymbol(shown)}<Icon name="expand_more" className="muted" /></>}>
      <div className="popover-body tight currency-body">
        <label className="search-input">
          <Icon name="search" className="faint" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search currencies"
            aria-label="Search currencies" autoFocus={hasFinePointer()}
            onKeyDown={e => { if (e.key === 'Enter' && codes[0]) { e.preventDefault(); pick(codes[0]); } }} />
        </label>
        <div className="option-list scroll currency-list">
          {codes.map(code => (
            <button type="button" key={code} className={`option ${shown === code ? 'is-selected' : ''}`}
              onClick={() => pick(code)}>
              <span className="strong currency-code">{code}</span>
              <span className="grow subtle-left">{currencyName(code)}</span>
              {shown === code && <Icon name="check" className="accent" />}
            </button>
          ))}
          {codes.length === 0 && <p className="popover-note">No currency matches “{query.trim()}”.</p>}
        </div>
        <p className="popover-explainer currency-note">
          {date
            ? `Fares are priced in euros and converted at central-bank rates from ${formatDay(date)}.`
            : 'Fares are priced in euros and converted at approximate rates until today’s rates load.'}
        </p>
      </div>
    </Dropdown>
  );
}
