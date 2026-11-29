import { useEffect, useRef, useState, type RefObject } from 'react';
import { historyFilterParams } from '@poker/contracts';
import type { HistoryFilter, SavedTable, SittingBreakdown, SittingsSummary, StrategyDescriptor, TableMode } from '@poker/contracts';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { api, RequestFailure } from '@poker/client';
import { Card } from './cards.js';
import { Icon } from './icons.js';
import { Skeleton } from './loading-skeleton.js';
import { chips } from './table-model.js';
import { HistoryLink } from './table-history-screen.js';
import type { LiveDetails } from './saved-tables.js';
import type { LedgerRow } from './sittings-ledger.js';
import { handRow, moreHands, sheetRow, type DecisionButton, type HandRow, type SittingRef } from './sitting-sheet.js';
import { scoredDecisions, summaryFilter, type SummaryOptions } from './sitting-summaries.js';
import { SittingsSummaryPanel } from './sitting-summary-view.js';

/**
 * What the sheet needs of the page's Score Summaries: Summarize this Sitting's state in the address and how to change
 * it, the page's filter (its hand filters apply), and Summarize all's Reference Strategy summary, whose finished scores
 * show beside the decisions it covers.
 */
export interface SheetSummary extends SummaryOptions {
  readonly compared: readonly StrategyDescriptor[];
  readonly filter: HistoryFilter;
  readonly scored: SittingsSummary | undefined;
  readonly tableName: (tableSessionId: string) => string | undefined;
  readonly onOpen: (open: boolean) => void;
  readonly onBreakdown: (next: SittingBreakdown | undefined) => void;
  readonly onCompare: (next: readonly StrategyDescriptor[]) => void;
}
import { handFilterSize, matchCount, type HandFilter } from './hand-filters.js';
import { HandFilterBar } from './hand-filter-bar.js';
import { ScoreAnalysisLine, useScoreAnalysis } from './score-analysis-line.js';
import { sittingHandsKey } from './live-sittings.js';

/** The ledger row that describes the open Sitting. */
type SittingLedgerRow = Extract<LedgerRow, { row: 'sitting' }>;

/** The table's status, as the ledger's Status column says it. */
function SheetStatus({ row }: { row: SittingLedgerRow }) {
  if (row.status === undefined) return null;
  if (row.kind === 'closed') return <span className="ledger-closed-tag">{row.status}</span>;
  if (row.kind !== 'current') return <span className="muted">{row.status}</span>;
  const { live } = row;
  return <span className="ledger-live"><b>{row.status}</b>{live && <> · {live.handInProgress ? 'Hand in progress' : 'Between hands'}{live.stack !== undefined ? <> · <span className="numeric">{chips(live.stack)} chips</span></> : null}</>}</span>;
}

/** The latest Sitting's way back to play, in the ledger's own words. A Closed Table has none: its Table History is the way in. */
function TableAction({ row }: { row: SittingLedgerRow }) {
  if (row.kind === 'closed') return null;
  const { tableSessionId } = row, className = row.kind === 'current' ? 'primary small-button' : 'quiet-button small-button';
  return row.kind === 'practice'
    ? <Link className={`button-link ${className}`} to="/practice/$tableSessionId" params={{ tableSessionId }}>{row.action}<Icon name="arrow" size={15} /></Link>
    : <Link className={`button-link ${className}`} to="/online/$tableSessionId" params={{ tableSessionId }}>{row.action}<Icon name="arrow" size={15} /></Link>;
}

/** The Hand's cards as the app draws them: hole cards, a hairline, then the board; cards still to come at the decision pointed at stay face up, dimmed. */
function HandCards({ row, seen }: { row: HandRow; seen: number | undefined }) {
  return <span className="sheet-cards">
    <span className="sheet-hole">{row.holeCards.map(card => <Card key={card} card={card} small />)}</span>
    {row.board.length
      ? <span className="sheet-board">{row.board.map((card, index) => <span key={card} className={`sheet-board-card${seen !== undefined && index >= seen ? ' is-to-come' : ''}`}><Card card={card} small /></span>)}</span>
      : <span className="sheet-no-board">No flop</span>}
  </span>;
}

/** Every decision as a line of text, each a link into the Replay of its Hand at that decision. Pointing at one shows what was still to come. */
function Decisions({ row, mode, tableSessionId, focus }: { row: HandRow; mode: TableMode; tableSessionId: string; focus: (decision: DecisionButton | undefined) => void }) {
  if (!row.decisions.length) return <span className="sheet-no-decision">{row.noDecision}</span>;
  return <ol className="sheet-decisions" aria-label="Your decisions">{row.decisions.map(decision => <li key={decision.key} onPointerEnter={() => focus(decision)} onPointerLeave={() => focus(undefined)} onFocus={() => focus(decision)} onBlur={() => focus(undefined)}>
    <HistoryLink className={`sheet-decision${decision.dimmed ? ' is-dimmed' : ''}`} mode={mode} tableSessionId={tableSessionId} handId={row.handId} step={decision.step} label={`${row.label}, ${decision.streetName}: ${decision.action}${decision.scoreLabel ? `, ${decision.scoreLabel}` : ''}. Open the Replay at this decision`}>
      <abbr title={decision.title}>{decision.street}</abbr> {decision.action}{decision.score !== undefined && <span className="numeric sheet-decision-score" aria-hidden="true">{decision.score}</span>}
    </HistoryLink>
  </li>)}</ol>;
}

/** One Hand: its number, when it completed and the Position; its cards and decisions; the result. Its row opens the Replay of the Hand. */
export function HandRowView({ row, mode, tableSessionId }: { row: HandRow; mode: TableMode; tableSessionId: string }) {
  const [seen, setSeen] = useState<number>();
  return <tr className="sheet-hand">
    <th scope="row"><span className="sheet-hand-id">
      <HistoryLink className="sheet-hand-open" mode={mode} tableSessionId={tableSessionId} handId={row.handId}>{row.label}</HistoryLink>
      <span className="numeric">{row.time} · {row.position}</span>
    </span></th>
    <td><HandCards row={row} seen={seen} /><Decisions row={row} mode={mode} tableSessionId={tableSessionId} focus={decision => setSeen(decision?.boardSeen)} /></td>
    <td className="numeric sheet-result">{row.result}</td>
  </tr>;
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
 * A Sitting opened beside the ledger (ADR-0042): its facts, the way back to its table (the latest Sitting only), Open
 * Table History, the hand filters, and the Hands they admit, newest first, fifty at a time. The hand filters belong to the
 * page, not the sheet: they stay set as another Sitting opens. Escape and the close button close it, unless the Escape
 * closes a filter's menu; on a phone it fills the screen and "All Sittings" leads back to the ledger.
 */
export function SittingSheet({ mode, sitting, saved, live, now, handFilter, onHandFilter, onClose, onFoundHands, summary }: {
  mode: TableMode; sitting: SittingRef; saved: readonly SavedTable[] | undefined; live?: LiveDetails; now: number;
  handFilter: HandFilter; onHandFilter: (filter: HandFilter) => void; onClose: () => void;
  /** Only a Sitting opened from Find hands: the "Found hands" link back to it. */
  onFoundHands?: () => void; summary: SheetSummary;
}) {
  const { tableSessionId, number } = sitting;
  const params = historyFilterParams(handFilter), filtered = handFilterSize(handFilter) > 0;
  const hands = useInfiniteQuery({
    queryKey: sittingHandsKey(tableSessionId, number, params), initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => api.readSittingHands(tableSessionId, number, { offset: pageParam, filter: params }, signal),
    getNextPageParam: last => last.offset + last.hands.length < last.total ? last.offset + last.hands.length : undefined,
  });
  const first = hands.data?.pages[0], loaded = hands.data?.pages.flatMap(page => page.hands) ?? [];
  // A score range applies once its analysis has finished; until then the Hands follow the other filters and a line says so.
  const scoring = useScoreAnalysis(first?.scoreAnalysis, () => void hands.refetch());
  const row = first && saved ? sheetRow(saved, first.sitting, mode, now, live) : undefined;
  // Summarize this Sitting's Reference Strategy summary; with Summarize all's, its finished scores show beside each decision.
  const [own, setOwn] = useState<SittingsSummary>();
  const score = scoredDecisions([summary.scored, summary.open ? own : undefined])(tableSessionId);
  const rows = first ? loaded.map(hand => handRow(hand, first.sitting.stakes.bigBlind, score)) : [];
  const more = first ? moreHands(first.total, loaded.length) : undefined;
  const missing = hands.error instanceof RequestFailure && hands.error.code === 'not-found';
  const heading = useRef<HTMLHeadingElement>(null), scroller = useRef<HTMLElement>(null);
  useSheetKeys(onClose, scroller, heading);
  const label = row ? `${row.name}, ${row.sitting}` : `Sitting ${number}`;
  return <aside className="sitting-sheet" ref={scroller} aria-labelledby="sitting-sheet-title">
    <header className="sheet-head">
      {onFoundHands && <button type="button" className="text-button sheet-found" onClick={onFoundHands}><span className="sheet-flip"><Icon name="chevron" size={14} /></span>Found hands</button>}
      <button type="button" className="text-button sheet-back" onClick={onClose}><span className="sheet-flip"><Icon name="chevron" size={14} /></span>All Sittings</button>
      <button type="button" className="icon-button sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" size={18} /></button>
      <h2 id="sitting-sheet-title" tabIndex={-1} ref={heading}>{row ? <>{row.name} <span className="sheet-number">{row.sitting}</span></> : label}</h2>
      {row && <>
        <dl className="sheet-facts">
          <div><dt>Played</dt><dd className="numeric">{row.played.day}, {row.played.span}</dd></div>
          <div><dt>Blinds</dt><dd className="numeric">{row.blinds}{row.ante ? <span className="ledger-ante"> · ante {row.ante}</span> : null}</dd></div>
          {row.status !== undefined && <div><dt>Status</dt><dd><SheetStatus row={row} /></dd></div>}
          <div><dt>Result</dt><dd className="numeric sheet-strong">{row.result}</dd></div>
        </dl>
        <div className="sheet-actions">
          {row.latest && <TableAction row={row} />}
          <HistoryLink className="button-link quiet-button small-button" mode={mode} tableSessionId={tableSessionId}><Icon name="cards" size={15} />Open Table History</HistoryLink>
          {!summary.open && <button type="button" className="quiet-button small-button" onClick={() => summary.onOpen(true)}><Icon name="chart" size={15} />Summarize this Sitting</button>}
        </div>
      </>}
    </header>
    <div className="sheet-tools">
      <HandFilterBar filter={handFilter} onChange={onHandFilter} />
      {first && <p className="sheet-count numeric" role="status">{matchCount(first.total, first.sitting.handCount)}</p>}
      <ScoreAnalysisLine followed={scoring} />
      <p className="sheet-filter-note">These stay set as you move between Sittings; the ledger’s Hands column counts what matches.</p>
    </div>
    {summary.open && first && <SittingsSummaryPanel mode={mode} scope="sitting" filter={summaryFilter(summary.filter, first.sitting)} breakdown={summary.breakdown} compared={summary.compared} tableName={summary.tableName}
      onBreakdown={summary.onBreakdown} onCompare={summary.onCompare} onClose={() => summary.onOpen(false)} onReference={setOwn} />}
    {hands.isPending && <div className="sheet-loading" role="status" aria-label="Loading the Hands"><div aria-hidden="true">{[0, 1, 2, 3].map(index => <div key={index}><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /></div>)}</div></div>}
    {hands.isError && !hands.isFetchNextPageError && (missing
      ? <div className="sheet-note"><p>This Sitting isn’t in your history.</p><button type="button" className="quiet-button small-button" onClick={onClose}>Back to the ledger</button></div>
      : <div className="notice-error sheet-problem" role="alert"><p>Couldn’t load this Sitting’s Hands.</p><button type="button" onClick={() => void hands.refetch()}>Retry</button></div>)}
    {first && first.total === 0 && filtered && <div className="sheet-note"><p>No Hands in this Sitting match.</p><button type="button" className="quiet-button small-button" onClick={() => onHandFilter({})}>Clear hand filters</button></div>}
    {!!rows.length && <table className="ledger sheet-hands">
      <thead><tr><th scope="col">Hand</th><th scope="col">Cards</th><th scope="col" className="sheet-result-col">Result</th></tr></thead>
      <tbody>{rows.map(hand => <HandRowView key={hand.key} row={hand} mode={mode} tableSessionId={tableSessionId} />)}</tbody>
    </table>}
    {more && <div className="sheet-more"><button type="button" className="text-button" disabled={hands.isFetchingNextPage} onClick={() => void hands.fetchNextPage()}>{hands.isFetchingNextPage ? 'Loading…' : more}</button></div>}
    {hands.isFetchNextPageError && <div className="notice-error sheet-problem" role="alert"><p>Couldn’t load more Hands.</p><button type="button" onClick={() => void hands.fetchNextPage()}>Retry</button></div>}
  </aside>;
}
