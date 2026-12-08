import { useEffect, useRef, useState, type RefObject } from 'react';
import { historyFilterParams } from '@poker/contracts';
import type { HistoryFilter, SavedTable, SessionBreakdown, SessionsSummary, StrategyDescriptor, TableMode } from '@poker/contracts';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { api, RequestFailure } from '@poker/client';
import { Card } from './cards.js';
import { Icon } from './icons.js';
import { Skeleton } from './loading-skeleton.js';
import { chips } from './table-model.js';
import { HistoryLink, ReviewHead, ReviewRow } from './hand-row.js';
import type { LiveDetails } from './saved-tables.js';
import type { LedgerRow } from './sessions-ledger.js';
import { handRow, moreHands, sheetRow, type SessionRef } from './session-sheet.js';
import { scoredDecisions, summaryFilter, type SummaryOptions } from './session-summaries.js';
import { SessionsSummaryPanel } from './session-summary-view.js';

/**
 * What the sheet needs of the page's Score Summaries: Summarize this Session's state in the address and how to change
 * it, the page's filter (its hand filters apply), and Summarize all's Reference Strategy summary, whose finished scores
 * show beside the decisions it covers.
 */
export interface SheetSummary extends SummaryOptions {
  readonly compared: readonly StrategyDescriptor[];
  readonly filter: HistoryFilter;
  readonly scored: SessionsSummary | undefined;
  readonly tableName: (tableId: string) => string | undefined;
  readonly onOpen: (open: boolean) => void;
  readonly onBreakdown: (next: SessionBreakdown | undefined) => void;
  readonly onCompare: (next: readonly StrategyDescriptor[]) => void;
}
import { handFilterSize, matchCount, type HandFilter } from './hand-filters.js';
import { HandFilterBar } from './hand-filter-bar.js';
import { ScoreAnalysisLine, useScoreAnalysis } from './score-analysis-line.js';
import { sessionHandsKey } from './live-sessions.js';

/** The ledger row that describes the open Session. */
type SessionLedgerRow = Extract<LedgerRow, { row: 'session' }>;

/** The table's status, as the ledger's Status column says it. */
function SheetStatus({ row }: { row: SessionLedgerRow }) {
  if (row.status === undefined) return null;
  if (row.kind === 'closed') return <span className="ledger-closed-tag">{row.status}</span>;
  if (row.kind !== 'current') return <span className="muted">{row.status}</span>;
  const { live } = row;
  return <span className="ledger-live"><b>{row.status}</b>{live && <> · {live.handInProgress ? 'Hand in progress' : 'Between hands'}{live.stack !== undefined ? <> · <span className="numeric">{chips(live.stack)} chips</span></> : null}</>}</span>;
}

/** The latest Session's way back to play, in the ledger's own words. A Closed Table has none: its Table History is the way in. */
function TableAction({ row }: { row: SessionLedgerRow }) {
  if (row.kind === 'closed') return null;
  const { tableId } = row, className = row.kind === 'current' ? 'primary small-button' : 'quiet-button small-button';
  return row.kind === 'practice'
    ? <Link className={`button-link ${className}`} to="/practice/$tableId" params={{ tableId }}>{row.action}<Icon name="arrow" size={15} /></Link>
    : <Link className={`button-link ${className}`} to="/online/$tableId" params={{ tableId }}>{row.action}<Icon name="arrow" size={15} /></Link>;
}

/**
 * What every sheet beside the ledger does with the keyboard: opening one brings its heading into focus (the page keys the
 * sheet by what it shows), and Escape closes it, unless the Escape was handled by a menu or dialog above it (a filter menu or the account menu marks it `defaultPrevented`; a dialog keeps it from reaching the window).
 */
export function useSheetKeys(onClose: () => void, scroller: RefObject<HTMLElement | null>, heading: RefObject<HTMLHeadingElement | null>) {
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); heading.current?.focus({ preventScroll: true }); }, [scroller, heading]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    addEventListener('keydown', close);
    return () => removeEventListener('keydown', close);
  }, [onClose]);
}

/**
 * A Session opened beside the ledger for review (ADR-0042): its facts, the way back to its table (the latest Session
 * only), a link to its full Table History, the hand filters, and the Hands they admit, newest first,
 * fifty at a time, each listing the User's decisions with their scores. The hand filters belong to the
 * page, not the sheet: they stay set as another Session opens. Escape and the close button close it, unless the Escape
 * closes a filter's menu; on a phone it fills the screen and "All Sessions" leads back to the ledger.
 */
export function SessionSheet({ mode, session, saved, live, now, handFilter, onHandFilter, onClose, onFoundHands, summary }: {
  mode: TableMode; session: SessionRef; saved: readonly SavedTable[] | undefined; live?: LiveDetails; now: number;
  handFilter: HandFilter; onHandFilter: (filter: HandFilter) => void; onClose: () => void;
  /** Only a Session opened from Find hands: the "Found hands" link back to it. */
  onFoundHands?: () => void; summary: SheetSummary;
}) {
  const { tableId, number } = session;
  const params = historyFilterParams(handFilter), filtered = handFilterSize(handFilter) > 0;
  const hands = useInfiniteQuery({
    queryKey: sessionHandsKey(tableId, number, params), initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => api.readSessionHands(tableId, number, { offset: pageParam, filter: params }, signal),
    getNextPageParam: last => last.offset + last.hands.length < last.total ? last.offset + last.hands.length : undefined,
  });
  const first = hands.data?.pages[0], loaded = hands.data?.pages.flatMap(page => page.hands) ?? [];
  // A score range applies once its analysis has finished; until then the Hands follow the other filters and a line says so.
  const scoring = useScoreAnalysis(first?.scoreAnalysis, () => void hands.refetch());
  const row = first && saved ? sheetRow(saved, first.session, mode, now, live) : undefined;
  // Summarize this Session's Reference Strategy summary; with Summarize all's, its finished scores show beside each decision.
  const [own, setOwn] = useState<SessionsSummary>();
  const score = scoredDecisions([summary.scored, summary.open ? own : undefined])(tableId);
  const rows = first ? loaded.map(hand => handRow(hand, first.session.stakes.bigBlind, score)) : [];
  const more = first ? moreHands(first.total, loaded.length) : undefined;
  const missing = hands.error instanceof RequestFailure && hands.error.code === 'not-found';
  const heading = useRef<HTMLHeadingElement>(null), scroller = useRef<HTMLElement>(null);
  useSheetKeys(onClose, scroller, heading);
  const label = row ? `${row.name}, ${row.session}` : `Session ${number}`;
  return <aside className="session-sheet" ref={scroller} aria-labelledby="session-sheet-title">
    <header className="sheet-head">
      {onFoundHands && <button type="button" className="text-button sheet-found" onClick={onFoundHands}><span className="sheet-flip"><Icon name="chevron" size={14} /></span>Found hands</button>}
      <button type="button" className="text-button sheet-back" onClick={onClose}><span className="sheet-flip"><Icon name="chevron" size={14} /></span>All sessions</button>
      <button type="button" className="icon-button sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" size={18} /></button>
      <p className="sheet-kicker">Review</p>
      <h2 id="session-sheet-title" tabIndex={-1} ref={heading}>{row ? <>{row.name} <span className="sheet-number">{row.session}</span></> : label}</h2>
      {row && <>
        <dl className="sheet-facts">
          <div><dt>Played</dt><dd className="numeric">{row.played.day}, {row.played.span}</dd></div>
          <div><dt>Blinds</dt><dd className="numeric">{row.blinds}{row.ante ? <span className="ledger-ante"> · ante {row.ante}</span> : null}</dd></div>
          {row.status !== undefined && <div><dt>Status</dt><dd><SheetStatus row={row} /></dd></div>}
          <div><dt>Result</dt><dd className="numeric sheet-strong">{row.result}</dd></div>
        </dl>
        <div className="sheet-actions">
          {row.latest && <TableAction row={row} />}
          <HistoryLink fromHere className="button-link quiet-button small-button" mode={mode} tableId={tableId}><Icon name="cards" size={15} />Full Table History</HistoryLink>
          {!summary.open && <button type="button" className="quiet-button small-button" onClick={() => summary.onOpen(true)}><Icon name="chart" size={15} />Summarize this session</button>}
        </div>
      </>}
    </header>
    <div className="sheet-tools">
      <HandFilterBar filter={handFilter} onChange={onHandFilter} note="These stay set as you move between sessions; the ledger’s Hands column counts what matches." />
      {first && <p className="sheet-count numeric" role="status">{matchCount(first.total, first.session.handCount)}</p>}
      <ScoreAnalysisLine followed={scoring} />
    </div>
    {summary.open && first && <SessionsSummaryPanel mode={mode} scope="session" filter={summaryFilter(summary.filter, first.session)} breakdown={summary.breakdown} compared={summary.compared} tableName={summary.tableName}
      onBreakdown={summary.onBreakdown} onCompare={summary.onCompare} onClose={() => summary.onOpen(false)} onReference={setOwn} />}
    {hands.isPending && <div className="sheet-loading" role="status" aria-label="Loading the hands"><div aria-hidden="true">{[0, 1, 2, 3].map(index => <div key={index}><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /></div>)}</div></div>}
    {hands.isError && !hands.isFetchNextPageError && (missing
      ? <div className="sheet-note"><p>This session isn’t in your history.</p><button type="button" className="quiet-button small-button" onClick={onClose}>Back to all sessions</button></div>
      : <div className="notice-error sheet-problem" role="alert"><p>Couldn’t load this session’s hands.</p><button type="button" onClick={() => void hands.refetch()}>Try again</button></div>)}
    {first && first.total === 0 && filtered && <div className="sheet-note"><p>No hands in this session match.</p><button type="button" className="quiet-button small-button" onClick={() => onHandFilter({})}>Clear hand filters</button></div>}
    {!!rows.length && <table className="ledger sheet-hands">
      <thead><tr><th scope="col">Hand</th><th scope="col"><ReviewHead /></th><th scope="col" className="sheet-result-col">Result</th></tr></thead>
      <tbody>{rows.map(hand => <ReviewRow key={hand.key} row={hand} links={{ mode, tableId, fromHere: true }} />)}</tbody>
    </table>}
    {more && <div className="sheet-more"><button type="button" className="text-button" disabled={hands.isFetchingNextPage} onClick={() => void hands.fetchNextPage()}>{hands.isFetchingNextPage ? 'Loading…' : more}</button></div>}
    {hands.isFetchNextPageError && <div className="notice-error sheet-problem" role="alert"><p>Couldn’t load more hands.</p><button type="button" onClick={() => void hands.fetchNextPage()}>Try again</button></div>}
  </aside>;
}
