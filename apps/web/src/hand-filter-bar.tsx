import { useEffect, useState } from 'react';
import { decisionActionTypes, decisionStreets, positions } from '@poker/contracts';
import { Popover } from './sitting-filter-bar.js';
import { actionNames, clearedHandFilter, handFilterChip, handFilterLabels, handFilterSize, potText, streetNames, toggledHand, withPot, type HandFilter } from './hand-filters.js';

/** One dimension's choices as checkboxes, in their declared order. */
function Checks<V extends string>({ values, chosen, label, onToggle }: { values: readonly V[]; chosen: readonly V[] | undefined; label: (value: V) => string; onToggle: (value: V) => void }) {
  return <ul className="sitting-checks">{values.map(value => <li key={value}><label className="sitting-check"><input type="checkbox" checked={!!chosen?.includes(value)} onChange={() => onToggle(value)} /><span>{label(value)}</span></label></li>)}</ul>;
}

/** One edge of Pot faced. It keeps what is being typed ("2.") while the filter holds the number it reads as. */
function PotField({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(current => (current === '' ? value === '' : Number(current) === Number(value)) ? current : value); }, [value]);
  return <label><span>{label}</span><input type="number" inputMode="decimal" min="0" step="any" value={draft} onChange={event => { setDraft(event.target.value); onChange(event.target.value); }} /></label>;
}

/**
 * The hand filters in a Sitting's sheet (ADR-0042): Street, Position, Action, and More with Pot faced, which choose which
 * of its Hands show. They describe Hands, so they sit over the Hands they filter; Clear shows while any is set.
 */
export function HandFilterBar({ filter, onChange }: { filter: HandFilter; onChange: (filter: HandFilter) => void }) {
  const labels = handFilterLabels(filter);
  return <fieldset className="sitting-filters hand-filters" aria-label="Filter Hands">
    <Popover label={labels.street} active={!!filter.street?.length}>
      <Checks values={decisionStreets} chosen={filter.street} label={street => streetNames[street]} onToggle={street => onChange(toggledHand(filter, 'street', street))} />
    </Popover>
    <Popover label={labels.position} active={!!filter.position?.length}>
      <Checks values={positions} chosen={filter.position} label={position => position} onToggle={position => onChange(toggledHand(filter, 'position', position))} />
    </Popover>
    <Popover label={labels.action} active={!!filter.action?.length}>
      <Checks values={decisionActionTypes} chosen={filter.action} label={action => actionNames[action]} onToggle={action => onChange(toggledHand(filter, 'action', action))} />
    </Popover>
    <Popover label={labels.more} active={!!filter.pot}>
      <div className="sitting-more hand-more">
        <fieldset className="sitting-group">
          <legend>Pot faced</legend>
          <div className="sitting-range">
            <PotField label="From" value={potText(filter, 'min')} onChange={text => onChange(withPot(filter, 'min', text))} />
            <span aria-hidden="true">–</span>
            <PotField label="To" value={potText(filter, 'max')} onChange={text => onChange(withPot(filter, 'max', text))} />
            <span className="hand-unit">BB</span>
          </div>
          <p className="sitting-pop-note">The pot as you faced it at a decision, in big blinds.</p>
        </fieldset>
        {filter.pot && <button type="button" className="text-button" onClick={() => onChange(withPot(withPot(filter, 'min', ''), 'max', ''))}>Clear these</button>}
      </div>
    </Popover>
    {handFilterSize(filter) > 0 && <button type="button" className="text-button" onClick={() => onChange(clearedHandFilter())}>Clear</button>}
  </fieldset>;
}

/** Above the ledger while any hand filter is set, so the Hands column's "3 / 14" reads right with no sheet open. */
export function HandFilterChip({ filter, onClear }: { filter: HandFilter; onClear: () => void }) {
  const chip = handFilterChip(filter);
  if (!chip) return null;
  return <span className="hand-chip">{chip}<button type="button" className="text-button" aria-label="Clear the hand filters" onClick={onClear}>Clear</button></span>;
}
