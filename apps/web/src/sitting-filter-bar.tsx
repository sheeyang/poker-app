import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.js';
import { clearedSittingFilter, countLine, filterLabels, playedDay, sittingFilterSize, toggledTable, withPlayedDay, withResult, type SittingFilter } from './sitting-filters.js';

/** A table the Table filter offers: one with at least one Sitting. */
export interface TableChoice { readonly tableSessionId: string; readonly label: string }

/** A filter's button and the menu it opens: closed by Escape (returning to its button) or by pressing outside it. Shared by the hand filters. */
export function Popover({ label, active, children }: { label: string; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menuId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    // The Escape it handles is marked as handled, so a sheet around it stays open (`event.defaultPrevented`).
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onEscape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', onEscape); };
  }, [open]);
  return <div className="sitting-pop" ref={ref}>
    <button ref={trigger} type="button" className={`sitting-pop-trigger${active ? ' is-active' : ''}`} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
      {label}<span className="sitting-caret" aria-hidden="true"><Icon name="chevron" size={12} /></span>
    </button>
    {open && <div id={menuId} className="sitting-pop-menu">{children}</div>}
  </div>;
}

/**
 * The filters above the ledger (ADR-0042): Table, Played and Result, which choose which Sittings are listed, then the
 * count line that follows them. Clear shows while any is set. While hand filters are set, `handChip` says so beside
 * them, and the count line reads "n of m hands" (`matchingHands`).
 */
export function SittingFilterBar({ filter, onChange, tables, total, hands, matchingHands, handChip, trailing }: {
  filter: SittingFilter; onChange: (filter: SittingFilter) => void; tables: readonly TableChoice[]; total: number; hands: number; matchingHands?: number; handChip?: ReactNode; trailing?: ReactNode;
}) {
  const size = sittingFilterSize(filter), filtered = size > 0;
  const labels = filterLabels(filter, id => tables.find(table => table.tableSessionId === id)?.label ?? 'Table · 1');
  const count = countLine({ total, hands, ...(matchingHands !== undefined ? { matchingHands } : {}) }, filtered);
  const [first, ...rest] = count.text.split(' · ');

  return <div className="sitting-bar">
    <div className="sitting-filters" role="group" aria-label="Filter Sittings">
      <Popover label={labels.table} active={!!filter.tables?.length}>
        {tables.length === 0 ? <p className="sitting-pop-note">No tables with Sittings yet.</p>
          : <ul className="sitting-checks">{tables.map(table => <li key={table.tableSessionId}><label className="sitting-check"><input type="checkbox" checked={!!filter.tables?.includes(table.tableSessionId)} onChange={() => onChange(toggledTable(filter, table.tableSessionId))} /><span>{table.label}</span></label></li>)}</ul>}
      </Popover>
      <Popover label={labels.played} active={!!filter.window}>
        <fieldset className="sitting-group sitting-more">
          <legend>Played</legend>
          <div className="sitting-range">
            <label><span>From</span><input type="date" value={playedDay(filter, 'min')} max={playedDay(filter, 'max') || undefined} onChange={event => onChange(withPlayedDay(filter, 'min', event.target.value))} /></label>
            <span aria-hidden="true">–</span>
            <label><span>To</span><input type="date" value={playedDay(filter, 'max')} min={playedDay(filter, 'min') || undefined} onChange={event => onChange(withPlayedDay(filter, 'max', event.target.value))} /></label>
          </div>
          <p className="sitting-pop-note">Your own calendar days. A Sitting counts when any part of it falls inside.</p>
        </fieldset>
      </Popover>
      <Popover label={labels.result} active={!!filter.result}>
        <fieldset className="sitting-group sitting-more">
          <legend>Result</legend>
          <div className="sitting-seg">
            {([[undefined, 'Any'], ['won', 'Won'], ['lost', 'Lost']] as const).map(([value, name]) => <button key={name} type="button" aria-pressed={filter.result === value} onClick={() => onChange(withResult(filter, value))}>{name}</button>)}
          </div>
          <p className="sitting-pop-note">A Sitting that broke exactly even shows only with this off.</p>
        </fieldset>
      </Popover>
      {filtered && <button type="button" className="text-button" onClick={() => onChange(clearedSittingFilter())}>Clear</button>}
      {handChip}
    </div>
    <p className="sitting-count numeric" role="status">{count.empty ? count.text : <><strong>{first}</strong>{rest.map(part => <span key={part}> · {part}</span>)}</>}</p>
    {trailing}
  </div>;
}
