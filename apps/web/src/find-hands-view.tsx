import { useMemo, useRef } from 'react';
import { historyFilterParams } from '@poker/contracts';
import type { SavedTable, SittingsSummary, TableMode } from '@poker/contracts';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@poker/client';
import { Icon } from './icons.js';
import { Skeleton } from './loading-skeleton.js';
import type { LiveDetails } from './saved-tables.js';
import { handFilterSize, type HandFilter } from './hand-filters.js';
import { HandFilterBar } from './hand-filter-bar.js';
import { ScoreAnalysisLine, useScoreAnalysis } from './score-analysis-line.js';
import { foundGroups, foundHandsCount, foundHandsNote, foundHandsTitle } from './find-hands.js';
import { moreHands, type SittingRef } from './sitting-sheet.js';
import { scoredDecisions } from './sitting-summaries.js';
import { useSheetKeys } from './sitting-sheet-view.js';
import { ReviewHead, ReviewRow } from './hand-row.js';
import { foundHandsKey } from './live-sittings.js';

/**
 * Find hands (ADR-0042) beside the ledger: every Hand of the Sittings the ledger lists, newest first and grouped under the
 * Sitting each was played in, fifty Hands at a time, under the hand filters the page holds (the same set a Sitting's sheet
 * and the ledger use). It covers what the Sitting filters (`sittingParams`) list. A group's header opens that Sitting;
 * the Sitting's sheet has "Found hands" back. It has no summary of its own: Summarize all covers the same set, and its
 * finished scores (`scored`) show beside the decisions it covers.
 */
export function FindHandsSheet({ mode, saved, live, now, sittingParams, sittingFiltered, handFilter, onHandFilter, onOpen, onClose, scored }: {
  mode: TableMode; saved: readonly SavedTable[] | undefined; live?: LiveDetails; now: number;
  /** The Sitting filters in their flat encoding, which choose the Sittings the ledger lists. */
  sittingParams: Readonly<Record<string, string>>; sittingFiltered: boolean;
  handFilter: HandFilter; onHandFilter: (filter: HandFilter) => void; onOpen: (sitting: SittingRef) => void; onClose: () => void; scored: SittingsSummary | undefined;
}) {
  const params = { ...sittingParams, ...historyFilterParams(handFilter) }, filtered = handFilterSize(handFilter) > 0;
  const found = useInfiniteQuery({
    queryKey: foundHandsKey(mode, params), initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => api.readFoundHands(mode, { offset: pageParam, filter: params }, signal),
    getNextPageParam: last => last.offset + last.groups.reduce((count, group) => count + group.hands.length, 0) < last.total ? last.offset + last.groups.reduce((count, group) => count + group.hands.length, 0) : undefined,
  });
  const pages = found.data?.pages, first = pages?.[0];
  const scoring = useScoreAnalysis(first?.scoreAnalysis, () => void found.refetch());
  const score = useMemo(() => scoredDecisions([scored]), [scored]);
  const groups = useMemo(() => pages && saved ? foundGroups(pages, saved, mode, now, live, score) : [], [pages, saved, mode, now, live, score]);
  const loaded = pages?.reduce((count, page) => count + page.groups.reduce((hands, group) => hands + group.hands.length, 0), 0) ?? 0;
  const more = first ? moreHands(first.total, loaded) : undefined;
  const heading = useRef<HTMLHeadingElement>(null), scroller = useRef<HTMLElement>(null);
  useSheetKeys(onClose, scroller, heading);
  return <aside id="find-sheet" className="sitting-sheet find-sheet" ref={scroller} aria-labelledby="find-sheet-title">
    <header className="sheet-head">
      <button type="button" className="text-button sheet-back" onClick={onClose}><span className="sheet-flip"><Icon name="chevron" size={14} /></span>All Sessions</button>
      <button type="button" className="icon-button sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" size={18} /></button>
      <h2 id="find-sheet-title" tabIndex={-1} ref={heading}>Find hands{first && <> <span className="sheet-number">· {foundHandsTitle(first.listedSittings)}</span></>}</h2>
      <p className="sheet-note-line">{foundHandsNote(sittingFiltered)}</p>
    </header>
    <div className="sheet-tools">
      <HandFilterBar filter={handFilter} onChange={onHandFilter} note="These stay set as you open a Session; the ledger’s Hands column counts what matches." />
      {first && <p className="sheet-count numeric" role="status"><strong>{foundHandsCount(first.total, first.sittings)}</strong></p>}
      <ScoreAnalysisLine followed={scoring} />
    </div>
    {found.isPending && <div className="sheet-loading" role="status" aria-label="Finding Hands"><div aria-hidden="true">{[0, 1, 2, 3].map(index => <div key={index}><Skeleton className="skeleton-table-title" /><Skeleton className="skeleton-table-detail" /></div>)}</div></div>}
    {found.isError && !found.isFetchNextPageError && <div className="notice-error sheet-problem" role="alert"><p>Couldn’t find Hands.</p><button type="button" onClick={() => void found.refetch()}>Retry</button></div>}
    {first && first.total === 0 && <div className="sheet-note"><p>{first.listedSittings === 0 ? 'No Sessions shown, so there are no Hands to find.' : 'No Hands match.'}</p>{filtered && <button type="button" className="quiet-button small-button" onClick={() => onHandFilter({})}>Clear hand filters</button>}</div>}
    {!!groups.length && <table className="ledger sheet-hands found-hands">
      <thead><tr><th scope="col">Hand</th><th scope="col"><ReviewHead /></th><th scope="col" className="sheet-result-col">Result</th></tr></thead>
      {groups.map(group => <tbody key={group.key} aria-label={group.label}>
        <tr className="found-group"><th colSpan={3} scope="rowgroup">
          <button type="button" className="found-sitting" aria-label={`Open ${group.label}`} onClick={() => onOpen(group.ref)}><span className="found-name">{group.name}</span><span className="sheet-number">{group.sitting}</span><Icon name="chevron" size={13} /></button>
          <span className="found-meta numeric">{group.played}, {group.span.split(' · ')[0]} · {group.found}</span>
        </th></tr>
        {group.rows.map(row => <ReviewRow key={row.key} row={row} links={{ mode, tableSessionId: group.tableSessionId, fromHere: true }} />)}
      </tbody>)}
    </table>}
    {more && <div className="sheet-more"><button type="button" className="text-button" disabled={found.isFetchingNextPage} onClick={() => void found.fetchNextPage()}>{found.isFetchingNextPage ? 'Loading…' : more}</button></div>}
    {found.isFetchNextPageError && <div className="notice-error sheet-problem" role="alert"><p>Couldn’t load more Hands.</p><button type="button" onClick={() => void found.fetchNextPage()}>Retry</button></div>}
  </aside>;
}
