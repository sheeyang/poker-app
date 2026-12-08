import { useEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { TableMode } from '@poker/contracts';
import { FlatCard } from './cards.js';
import { HistoryLink, type RowLinks } from './hand-row.js';
import { Icon } from './icons.js';
import { Skeleton } from './loading-skeleton.js';
import { ledgerPath } from './sitting-sheet.js';
import type { HandRow, HistoryGroup } from './table-history.js';

/**
 * The divider over a run of the list's Hands: a Sitting, with "Review Session 2" leading to its sheet, where the viewer's
 * decisions are, when it was played, its own Hands and its result; or, quieter, a run of Watched Hands with when and how
 * many.
 */
function GroupDivider({ group, mode, tableSessionId }: { group: HistoryGroup; mode: TableMode; tableSessionId: string }) {
  const navigate = useNavigate();
  const sheet = group.kind === 'sitting' ? ledgerPath(mode, { tableSessionId, number: group.number }) : undefined;
  return <h2 className={`history-divider is-${group.kind}`}>
    {group.kind === 'sitting' ? <a className="history-divider-name" href={sheet} onClick={event => { if (!sheet || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void navigate({ href: sheet }); }}>Review Session {group.number}<Icon name="chevron" size={12} /></a> : <span className="history-divider-name">Watched</span>}
    <span className="numeric">{group.played.day} {group.played.span}</span>
    <span className="numeric">{group.hands}</span>
    {group.kind === 'sitting' && <span className="numeric history-divider-result">{group.result}</span>}
  </h2>;
}

/** One Hand on one line: its number and the viewer's Position, their cards, the whole board, who won, when, and their result. The whole line puts it on the table. */
function HandLine({ row, links, current }: { row: HandRow; links: RowLinks; current: boolean }) {
  return <li aria-current={current ? 'true' : undefined}><HistoryLink {...links} handId={row.handId} className={`history-line${row.dealtIn ? '' : ' is-watched'}`}>
    <span className="history-line-number numeric"><span className="visually-hidden">Hand </span>{row.handNumber}</span>
    <span className="history-line-position">{row.position}</span>
    {row.holeCards ? <span className="history-line-cards" role="group" aria-label="Your cards">{row.holeCards.map(card => <FlatCard key={card} card={card} />)}</span> : <span className="history-line-watched">Watched</span>}
    {row.board.length ? <span className="history-line-cards history-line-board" role="group" aria-label="Final board">{row.board.map(card => <FlatCard key={card} card={card} />)}</span> : <span className="history-line-board">No flop</span>}
    <span className="history-line-winners">{row.concealed ? 'On the table' : row.winners.join(' · ')}</span>
    <span className="history-line-time numeric">{row.time}</span>
    <span className="history-line-result numeric">{row.result ?? (row.concealed && row.dealtIn ? <span aria-hidden="true">…</span> : null)}</span>
  </HistoryLink></li>;
}

/** Moves the list to its other place, below the table or beside it. The drawing is the layout it switches to. */
function MoveHands({ beside, onMove }: { beside: boolean; onMove: () => void }) {
  const label = beside ? 'Move hands below the table' : 'Move hands beside the table';
  const hands = beside ? { x: 2, y: 11, width: 11, height: 5 } : { x: 13, y: 2, width: 7, height: 7 };
  return <button type="button" className="history-move" aria-label={label} title={label} onClick={onMove}>
    <svg width="22" height="18" viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="1" y="1" width="20" height="16" rx="2.5" /><path d="M13 1v16" /><rect {...hands} fill="currentColor" stroke="none" /></svg>
  </button>;
}

/**
 * The place for Table History's Hands, which chooses the one on the table (`current`): newest first, a line a Hand, under
 * their Sittings, scrolling on its own. It sits below the table, or `beside` it over the analysis, where who won and when
 * give way to the narrower column. `groups` is undefined while the history loads.
 */
export function TableHands({ groups, links, current, format, scope, beside, onMove, earlier, onEarlier }: {
  groups: readonly HistoryGroup[] | undefined; links: RowLinks; current: string | undefined; format: string | undefined; scope: ReactNode;
  beside: boolean; onMove: () => void; earlier: number; onEarlier: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const loaded = groups !== undefined;
  // Keeps the Hand on the table in view by scrolling the list alone: `scrollIntoView` would move a phone's page too.
  useEffect(() => {
    const area = list.current, line = area?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!loaded || !area || !line) return;
    const divider = line.closest('section')?.querySelector<HTMLElement>('.history-divider')?.offsetHeight ?? 0;
    if (line.offsetTop - divider < area.scrollTop) area.scrollTop = line.offsetTop - divider;
    else if (line.offsetTop + line.offsetHeight > area.scrollTop + area.clientHeight) area.scrollTop = line.offsetTop + line.offsetHeight - area.clientHeight;
  }, [current, beside, loaded]);
  return <section className="history-hands" aria-labelledby="history-title">
    <header className="history-hands-head">
      <h1 id="history-title">Table History</h1>
      {format && <p>{format}</p>}
      <div className="history-hands-tools">{scope}<MoveHands beside={beside} onMove={onMove} /></div>
    </header>
    {groups ? <div className="history-lines" ref={list}>
      {groups.map(group => <section key={group.key}>
        <GroupDivider group={group} mode={links.mode} tableSessionId={links.tableSessionId} />
        <ol>{group.rows.map(row => <HandLine key={row.key} row={row} links={links} current={row.key === current} />)}</ol>
      </section>)}
      {earlier > 0 && <button type="button" className="text-button history-earlier" onClick={onEarlier}>Show {earlier} earlier {earlier === 1 ? 'hand' : 'hands'}</button>}
    </div> : <div className="sheet-loading" role="status" aria-label="Loading Table History"><div aria-hidden="true">{[0, 1].map(i => <div key={i}><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /></div>)}</div></div>}
  </section>;
}
