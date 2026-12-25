import { useState } from 'react';
import type { LiveState } from '../lib/useLive';
import { Icon } from './ui';

/**
 * The bolt chip in the trip row: arms live Google Flights prices for the next search
 * only. The first arm on a browser asks for the passphrase the server owner set.
 */
export function LiveChip({ live, open, onToggle, onClose, hasResults }: {
  live: LiveState;
  /** The passphrase popover. */
  open: boolean;
  onToggle(): void;
  onClose(): void;
  /** A search answer is on screen, so "check these now" makes sense. */
  hasResults: boolean;
}) {
  const [draft, setDraft] = useState('');
  if (!live.available) return null;
  const remaining = live.status?.remaining ?? 0;
  const cap = live.status?.cap ?? 0;
  const spend = Math.min(live.tripsPerSearch, remaining);
  const outOfBudget = remaining <= 0;
  const idle = !live.armed && !live.checking && !live.error && !live.lastCheck;

  const onChipClick = () => {
    if (live.armed) live.disarm();
    else if (!live.passphrase) onToggle();
    else live.arm();
  };
  const submit = () => {
    if (!draft.trim()) return;
    live.setPassphrase(draft);
    setDraft('');
    onClose();
    live.arm();
  };

  const chip = (
    <button type="button" className={`live-chip ${live.armed ? 'is-armed' : ''}`} onClick={onChipClick}
      aria-pressed={live.armed} aria-expanded={live.passphrase ? undefined : open} disabled={live.checking || (outOfBudget && !live.armed)}
      title={outOfBudget ? 'This month’s live searches are used up' : 'Check live Google Flights prices on the next search'}>
      <Icon name="bolt" size={17} />
      {live.armed ? <>Live · next search<span className="live-chip-x" aria-hidden="true">×</span></> : 'Live prices'}
    </button>
  );

  return (
    <div className="live-control">
      <div className="dropdown">
        {chip}
        {open && !live.passphrase && (
          <div className="popover popover-left" style={{ width: 300 }} role="dialog" aria-label="Live-price passphrase">
            <form className="popover-body live-form" onSubmit={e => { e.preventDefault(); submit(); }}>
              <label className="strong" htmlFor="live-passphrase">Live-price passphrase</label>
              <input id="live-passphrase" className="text-input" type="password" autoComplete="current-password"
                value={draft} onChange={e => setDraft(e.target.value)} autoFocus />
              <p className="popover-explainer">
                Live searches come out of a monthly allowance, so they are locked. This browser remembers the passphrase.
              </p>
              <div className="popover-footer end">
                <button type="submit" className="primary-button" disabled={!draft.trim()}>Arm next search</button>
              </div>
            </form>
          </div>
        )}
      </div>
      <span className={`live-note ${live.armed ? 'is-armed' : ''} ${live.error ? 'is-error' : ''} ${idle ? 'is-idle' : ''}`} aria-live="polite">
        {noteText(live, spend, remaining, cap)}
        {live.armed && hasResults && spend > 0 && (
          <> · <button type="button" className="link-button" onClick={live.checkNow}>check these results now</button></>
        )}
        {!live.armed && !live.checking && live.passphrase && (
          <> · <button type="button" className="link-button faint" onClick={() => live.setPassphrase('')}>Forget passphrase</button></>
        )}
      </span>
    </div>
  );
}

function noteText(live: LiveState, spend: number, remaining: number, cap: number): string {
  if (live.error) return live.error;
  if (live.checking) return 'Checking live prices on Google Flights…';
  if (live.armed) {
    return `Next search checks the ${spend} cheapest trips on Google Flights, using up to ${spend} of ${remaining} left`;
  }
  const last = live.lastCheck;
  if (last) {
    const parts = [
      last.checked && `${last.checked} checked live`,
      last.reused && `${last.reused} reused free`,
      last.failed && `${last.failed} failed`,
      last.overBudget && `${last.overBudget} skipped, allowance used up`,
    ].filter(Boolean);
    return `${parts.join(', ') || 'Nothing to check'} · ${remaining} of ${cap} left this month`;
  }
  return remaining > 0 ? `${remaining} of ${cap} live searches left this month` : 'Live searches used up until the 1st';
}
