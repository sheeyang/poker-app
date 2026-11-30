import { useEffect } from 'react';
import { api } from '@poker/client';
import { historyFilterParams, strategyToken, type HistoryFilter, type HistoryScoreSummary, type SittingBreakdown, type SittingsSummary, type StrategyDescriptor, type TableMode } from '@poker/contracts';
import { HistorySummaryPanel, Means, MeansSkeleton, Progress, RequestAgainNotice, RetryNotice, SummaryColumnFrame } from './history-summary.js';
import { Icon } from './icons.js';
import { breakdownName, followedSittingsSummary, summaryBreakdowns, summaryBucketLabel, type SummaryScope } from './sitting-summaries.js';
import { strategyName } from './strategy-select.js';
import { bucketWaiting, summaryFigures } from './summary-figures.js';
import { summaryAskedAgainAfterHandCompleted } from './live-sittings.js';
import { useFollowedRequest } from './use-followed-request.js';

const failed = (summary: SittingsSummary | undefined) => !!summary && [summary.summary, ...summary.buckets?.map(bucket => bucket.summary) ?? []].some(each => each.status === 'error');

/** One row of a breakdown: the bucket, its decisions, and its means, or what it is waiting on. */
function BucketRow({ label, summary }: { label: string; summary: HistoryScoreSummary }) {
  const figures = summaryFigures(summary);
  return <tr className={`history-summary-bucket is-${summary.status}`}>
    <th scope="row">{label}</th>
    <td className="numeric">{summary.decisionCount?.toLocaleString('en') ?? '—'}</td>
    {summary.status === 'complete'
      ? <><td className="numeric history-summary-score">{figures.decisionScore}</td><td className="numeric history-summary-score is-secondary">{figures.actionRankScore}</td></>
      : <td colSpan={2} className="history-summary-waiting">{bucketWaiting(summary)}</td>}
  </tr>;
}

interface ColumnProps { mode: TableMode; scope: SummaryScope; filter: HistoryFilter; breakdown: SittingBreakdown | undefined; strategy: StrategyDescriptor | undefined; reference: boolean; idPrefix: string; tableName: (tableSessionId: string) => string | undefined; onRemove: () => void; onSummary?: (summary: SittingsSummary | undefined) => void }
/**
 * One Strategy's Score Summary of the set: its means, "Analyzing n / total" while its analyses run (its count following
 * the user channel), its own Error and Retry, and its breakdown. The Reference Strategy's column tells the page its
 * summary, so a finished one can show each covered decision's Decision Score in the sheet.
 */
function SummaryColumn({ mode, scope, filter, breakdown, strategy, reference, idPrefix, tableName, onRemove, onSummary }: ColumnProps) {
  const summary = useFollowedRequest({
    key: JSON.stringify([mode, historyFilterParams(filter), breakdown ?? null, strategy ? strategyToken(strategy) : null]),
    enabled: true, keepPrevious: true, model: followedSittingsSummary,
    create: () => api.requestSittingsSummary(mode, filter, breakdown, strategy),
    read: requestId => api.readSittingsSummary(requestId),
    retry: requestId => api.retrySittingsSummary(requestId),
    askAgainAfterHandCompleted: update => summaryAskedAgainAfterHandCompleted(update, { mode, scope, filter }),
  });
  const data = summary.data, loading = !data && summary.asking;
  useEffect(() => { onSummary?.(summary.stale ? undefined : data); }, [data, summary.stale, onSummary]);
  useEffect(() => () => onSummary?.(undefined), [onSummary]);
  return <SummaryColumnFrame idPrefix={idPrefix} strategy={strategy} named={data?.referenceStrategy ?? strategy} reference={reference} onRemove={onRemove} busy={summary.stale || loading}>
    {summary.error && !data && <RequestAgainNotice message={summary.error.message} onAgain={summary.again} />}
    {loading && <MeansSkeleton />}
    {data && <>
      <Means summary={data.summary} />
      <Progress summary={data.summary} />
      {data.summary.status === 'empty' && <p className="history-summary-note">{data.summary.progress.total ? 'No decisions fall in these score ranges, so there is no score.' : 'No decisions match these filters, so there is no score.'}</p>}
      {failed(data) && <RetryNotice message={summary.error ? summary.error.message : `Some analyses failed, so ${data.summary.status === 'error' ? 'this summary has' : 'some buckets have'} no score. ${data.summary.progress.succeeded.toLocaleString('en')} of ${data.summary.progress.total.toLocaleString('en')} succeeded; Retry analyzes only the failed ones again.`} retrying={summary.retrying} onRetry={summary.retry} />}
      {!failed(data) && summary.error && <RequestAgainNotice message={summary.error.message} onAgain={summary.again} />}
      {data.breakdown && data.buckets && data.buckets.length > 0 && <table className="history-summary-table">
        <caption className="visually-hidden">Score Summary by {breakdownName(data.breakdown).toLowerCase()}, under {strategyName(data.referenceStrategy)}</caption>
        <thead><tr><th scope="col">{breakdownName(data.breakdown)}</th><th scope="col">Decisions</th><th scope="col">Decision Score</th><th scope="col">Action Rank Score</th></tr></thead>
        <tbody>{data.buckets.map(bucket => <BucketRow key={bucket.value} label={summaryBucketLabel(data.breakdown!, bucket.value, tableName)} summary={bucket.summary} />)}</tbody>
      </table>}
    </>}
  </SummaryColumnFrame>;
}

/**
 * A Score Summary of the Practice or Online page (ADR-0042): Summarize all, over every decision in the Sittings the
 * ledger lists, or Summarize this Sitting, over the open Sitting's, both with the hand filters. Under the User's
 * Reference Strategy and, side by side, up to three more; broken down by one dimension at a time (Table only for
 * Summarize all). Its breakdown and compared Strategies are in the page address. `onReference` hears the Reference
 * Strategy's summary, finished or not.
 */
export function SittingsSummaryPanel({ mode, scope, filter, breakdown, compared, tableName, onBreakdown, onCompare, onClose, onReference }: {
  mode: TableMode; scope: SummaryScope; filter: HistoryFilter; breakdown: SittingBreakdown | undefined; compared: readonly StrategyDescriptor[];
  tableName: (tableSessionId: string) => string | undefined;
  onBreakdown: (next: SittingBreakdown | undefined) => void; onCompare: (next: readonly StrategyDescriptor[]) => void; onClose: () => void;
  onReference?: (summary: SittingsSummary | undefined) => void;
}) {
  const idPrefix = `sittings-summary-${scope}`;
  return <div className={`sittings-summary is-${scope}`}>
    <HistorySummaryPanel idPrefix={idPrefix} compared={compared} onCompare={onCompare} asked
      description={reference => scope === 'all'
        ? <>Mean scores of every decision in the Sittings listed, against your Reference Strategy{reference}, or side by side with others.</>
        : <>Mean scores of this Sitting’s decisions, against your Reference Strategy{reference}, or side by side with others.</>}
      controls={<div className="sittings-summary-controls">
        <fieldset className="history-summary-breakdown">
          <legend>Break down by</legend>
          <div className="summary-chips">
            <button type="button" className="summary-chip" aria-pressed={!breakdown} onClick={() => onBreakdown(undefined)}>Nothing</button>
            {summaryBreakdowns(scope).map(each => <button key={each.value} type="button" className="summary-chip" aria-pressed={breakdown === each.value} onClick={() => onBreakdown(each.value)}>{each.label}</button>)}
          </div>
        </fieldset>
        <button type="button" className="icon-button sittings-summary-close" aria-label="Close the Score Summary" onClick={onClose}><Icon name="close" size={16} /></button>
      </div>}
      ask={null}
      column={(strategy, reference, onRemove) => <SummaryColumn key={strategy ? strategyToken(strategy) : 'reference'} mode={mode} scope={scope} filter={filter} breakdown={breakdown} strategy={strategy} reference={reference} idPrefix={idPrefix} tableName={tableName} onRemove={onRemove} {...(reference ? { onSummary: onReference } : {})} />} />
  </div>;
}
