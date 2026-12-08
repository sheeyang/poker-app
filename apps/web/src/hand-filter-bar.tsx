import { useEffect, useId, useState } from 'react';
import { Icon } from './icons.js';
import { decisionActionTypes, decisionStreets, positions } from '@poker/contracts';
import { Popover } from './session-filter-bar.js';
import { actionNames, handFilterChip, handFilterLabels, handFilterSize, potText, scoreText, streetNames, toggledHand, withPot, withScore, type HandFilter, type ScoreField } from './hand-filters.js';

/** One dimension's choices as checkboxes, in their declared order. */
function Checks<V extends string>({ values, chosen, label, onToggle }: { values: readonly V[]; chosen: readonly V[] | undefined; label: (value: V) => string; onToggle: (value: V) => void }) {
  return <ul className="session-checks">{values.map(value => <li key={value}><label className="session-check"><input type="checkbox" checked={!!chosen?.includes(value)} onChange={() => onToggle(value)} /><span>{label(value)}</span></label></li>)}</ul>;
}

/** One edge of a range of More. It keeps what is being typed ("2.") while the filter holds the number it reads as. */
function RangeField({ label, value, max, onChange }: { label: string; value: string; max?: number; onChange: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(current => (current === '' ? value === '' : Number(current) === Number(value)) ? current : value); }, [value]);
  return <label><span>{label}</span><input type="number" inputMode="decimal" min="0" max={max} step="any" value={draft} onChange={event => { setDraft(event.target.value); onChange(event.target.value); }} /></label>;
}

const scoreNames: Readonly<Record<ScoreField, string>> = { decisionScore: 'Decision Score', actionRankScore: 'Action Rank Score' };
/** A score range of More, out of 100 as scores show. */
function ScoreRange({ field, filter, onChange }: { field: ScoreField; filter: HandFilter; onChange: (filter: HandFilter) => void }) {
  return <fieldset className="session-group">
    <legend>{scoreNames[field]}</legend>
    <div className="session-range">
      <RangeField label="From" max={100} value={scoreText(filter, field, 'min')} onChange={text => onChange(withScore(filter, field, 'min', text))} />
      <span aria-hidden="true">–</span>
      <RangeField label="To" max={100} value={scoreText(filter, field, 'max')} onChange={text => onChange(withScore(filter, field, 'max', text))} />
      <span className="hand-unit">of 100</span>
    </div>
  </fieldset>;
}

/**
 * A note about the controls beside it, behind an info button: shown while the button is pointed at or focused, and
 * dismissed with Escape, which then goes no further, so it never also closes the sheet the controls sit in.
 */
function InfoTip({ label, children }: { label: string; children: string }) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  return <span className={`info-tip${dismissed ? ' is-dismissed' : ''}`} onPointerLeave={() => setDismissed(false)}>
    <button type="button" className="icon-button info-tip-button" aria-label={label} aria-describedby={id} onBlur={() => setDismissed(false)}
      onKeyDown={event => { if (event.key === 'Escape' && !dismissed) { event.preventDefault(); setDismissed(true); } }}><Icon name="info" size={16} /></button>
    <span role="tooltip" id={id} className="info-tip-text">{children}</span>
  </span>;
}

/**
 * The hand filters in a Session's sheet (ADR-0042): Street, Position, Action, and More with Pot faced, Decision Score and
 * Action Rank Score, which choose which of its Hands show. A score range waits for analysis (`ScoreAnalysisLine`). They describe Hands, so they sit over the Hands they filter; Clear shows while any is set.
 * `note`, how they behave as the viewer moves around the page, sits behind an info button at the end.
 */
export function HandFilterBar({ filter, onChange, note }: { filter: HandFilter; onChange: (filter: HandFilter) => void; note?: string }) {
  const labels = handFilterLabels(filter), more = !!(filter.pot || filter.decisionScore || filter.actionRankScore);
  return <fieldset className="session-filters hand-filters" aria-label="Filter hands">
    <Popover label={labels.street} active={!!filter.street?.length}>
      <Checks values={decisionStreets} chosen={filter.street} label={street => streetNames[street]} onToggle={street => onChange(toggledHand(filter, 'street', street))} />
    </Popover>
    <Popover label={labels.position} active={!!filter.position?.length}>
      <Checks values={positions} chosen={filter.position} label={position => position} onToggle={position => onChange(toggledHand(filter, 'position', position))} />
    </Popover>
    <Popover label={labels.action} active={!!filter.action?.length}>
      <Checks values={decisionActionTypes} chosen={filter.action} label={action => actionNames[action]} onToggle={action => onChange(toggledHand(filter, 'action', action))} />
    </Popover>
    <Popover label={labels.more} active={more}>
      <div className="session-more hand-more">
        <fieldset className="session-group">
          <legend>Pot faced</legend>
          <div className="session-range">
            <RangeField label="From" value={potText(filter, 'min')} onChange={text => onChange(withPot(filter, 'min', text))} />
            <span aria-hidden="true">–</span>
            <RangeField label="To" value={potText(filter, 'max')} onChange={text => onChange(withPot(filter, 'max', text))} />
            <span className="hand-unit">BB</span>
          </div>
          <p className="session-pop-note">The pot as you faced it at a decision, in big blinds.</p>
        </fieldset>
        <ScoreRange field="decisionScore" filter={filter} onChange={onChange} />
        <ScoreRange field="actionRankScore" filter={filter} onChange={onChange} />
        <p className="session-pop-note">Scored against your Reference Strategy. A score range applies once every decision it covers has been analyzed.</p>
        {more && <button type="button" className="text-button" onClick={() => { const { pot: _pot, decisionScore: _decision, actionRankScore: _rank, ...rest } = filter; onChange(rest); }}>Clear these</button>}
      </div>
    </Popover>
    {handFilterSize(filter) > 0 && <button type="button" className="text-button" onClick={() => onChange({})}>Clear</button>}
    {note && <InfoTip label="About these filters">{note}</InfoTip>}
  </fieldset>;
}

/** Above the ledger while any hand filter is set, so the Hands column's "3 / 14" reads right with no sheet open. */
export function HandFilterChip({ filter, onClear }: { filter: HandFilter; onClear: () => void }) {
  const chip = handFilterChip(filter);
  if (!chip) return null;
  return <span className="hand-chip">{chip}<button type="button" className="text-button" aria-label="Clear the hand filters" onClick={onClear}>Clear</button></span>;
}
