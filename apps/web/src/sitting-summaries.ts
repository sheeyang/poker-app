import { isSittingBreakdown, sittingBreakdowns, type DecisionActionType, type HistoryFilter, type Sitting, type SittingBreakdown, type SittingsSummary, type Street, type StrategyDescriptor } from '@poker/contracts';
import { streetName } from './replay.js';
import type { Followed } from './request-progress.js';
import { compareParam, comparedStrategies } from './table-address.js';

/**
 * The Score Summaries of the Practice and Online pages (ADR-0042), pure: Summarize all, over every decision in the
 * Sittings the ledger lists, and Summarize this Sitting, over the open Sitting's. Both apply the hand filters. The page
 * address holds which are open (`summarize`), each one's breakdown (`breakdown` for Summarize all, `sittingBreakdown`
 * for this Sitting) and the Strategies both compare beside the Reference Strategy (`compare`, as the page address writes it).
 */

/** Which summary: Summarize all, or Summarize this Sitting. */
export type SummaryScope = 'all' | 'sitting';
const scopes: readonly SummaryScope[] = ['all', 'sitting'];
/** What a mode page's address holds of its Score Summaries. */
export type SummarySearch = { summarize?: string; breakdown?: SittingBreakdown; sittingBreakdown?: Exclude<SittingBreakdown, 'table'>; compare?: string };
/** One summary's state in the address: whether it is open, and its breakdown. */
export interface SummaryOptions { readonly open: boolean; readonly breakdown?: SittingBreakdown }

const breakdownKey: Readonly<Record<SummaryScope, 'breakdown' | 'sittingBreakdown'>> = { all: 'breakdown', sitting: 'sittingBreakdown' };
/** Whether `scope`'s summary offers `breakdown`: one Sitting is at one table, so it has no Table breakdown. */
const offers = (scope: SummaryScope, breakdown: unknown): breakdown is SittingBreakdown => isSittingBreakdown(breakdown) && (scope === 'all' || breakdown !== 'table');
const openScopes = (search: Readonly<Record<string, unknown>>): SummaryScope[] => {
  const named = typeof search.summarize === 'string' ? search.summarize.split(',') : [];
  return scopes.filter(scope => named.includes(scope));
};

/** The route's search validation for the summaries: what the address held that they offer, normalized; the rest dropped. */
export function summarySearch(search: Readonly<Record<string, unknown>>): SummarySearch {
  const open = openScopes(search), compare = compareParam(comparedStrategies(search.compare));
  return {
    ...(open.length ? { summarize: open.join(',') } : {}),
    ...(offers('all', search.breakdown) ? { breakdown: search.breakdown } : {}),
    ...(offers('sitting', search.sittingBreakdown) ? { sittingBreakdown: search.sittingBreakdown as Exclude<SittingBreakdown, 'table'> } : {}),
    ...(compare ? { compare } : {}),
  };
}
/** Each summary's state, and the Strategies they compare, as the address holds them. */
export function summaryOfSearch(search: Readonly<Record<string, unknown>>): { readonly all: SummaryOptions; readonly sitting: SummaryOptions; readonly compared: StrategyDescriptor[] } {
  const open = openScopes(search);
  const options = (scope: SummaryScope): SummaryOptions => { const breakdown = search[breakdownKey[scope]]; return { open: open.includes(scope), ...(offers(scope, breakdown) ? { breakdown } : {}) }; };
  return { all: options('all'), sitting: options('sitting'), compared: comparedStrategies(search.compare) };
}
/** `search` with `scope`'s summary open or closed, whatever else it holds kept. */
export function withSummaryOpen<T extends Readonly<Record<string, unknown>>>(search: T, scope: SummaryScope, open: boolean): T {
  const { summarize: _previous, ...rest } = search;
  const next = scopes.filter(each => each === scope ? open : openScopes(search).includes(each));
  return (next.length ? { ...rest, summarize: next.join(',') } : rest) as unknown as T;
}
/** `search` with `scope`'s summary broken down by `breakdown`, or by nothing; a breakdown it does not offer is nothing. */
export function withSummaryBreakdown<T extends Readonly<Record<string, unknown>>>(search: T, scope: SummaryScope, breakdown: SittingBreakdown | undefined): T {
  const { [breakdownKey[scope]]: _previous, ...rest } = search;
  return (offers(scope, breakdown) ? { ...rest, [breakdownKey[scope]]: breakdown } : rest) as unknown as T;
}
/** `search` comparing `compared` beside the Reference Strategy, or none. */
export function withSummaryCompare<T extends Readonly<Record<string, unknown>>>(search: T, compared: readonly StrategyDescriptor[]): T {
  const { compare: _previous, ...rest } = search;
  const compare = compareParam(compared);
  return (compare ? { ...rest, compare } : rest) as unknown as T;
}

const breakdownNames: Readonly<Record<SittingBreakdown, string>> = { street: 'Street', position: 'Position', action: 'Action', table: 'Table' };
/** The breakdowns a summary offers, in order, each with its name. */
export const summaryBreakdowns = (scope: SummaryScope): { value: SittingBreakdown; label: string }[] =>
  sittingBreakdowns.filter(breakdown => offers(scope, breakdown)).map(value => ({ value, label: breakdownNames[value] }));
export const breakdownName = (breakdown: SittingBreakdown): string => breakdownNames[breakdown];
const actionNames: Readonly<Record<DecisionActionType, string>> = { fold: 'Fold', check: 'Check', call: 'Call', bet: 'Bet', raise: 'Raise' };
/** A bucket's name, as the filters name its value; a table bucket by its table's name (`tableName`), or "Table" when it is not known. */
export const summaryBucketLabel = (breakdown: SittingBreakdown, value: string, tableName: (tableSessionId: string) => string | undefined): string =>
  breakdown === 'table' ? tableName(value) ?? 'Table' : breakdown === 'street' ? streetName(value as Street) : breakdown === 'action' ? actionNames[value as DecisionActionType] ?? value : value;

/**
 * What a summary asks for. Summarize all: the page's whole filter, the Sitting filters choosing the Sittings the ledger
 * lists and the hand filters narrowing their decisions. Summarize this Sitting: the hand filters, with the Sitting's
 * table and its span in place of the Sitting filters, which admit that one Sitting.
 */
export function summaryFilter(filter: HistoryFilter, sitting?: Pick<Sitting, 'tableSessionId' | 'startedAt' | 'endedAt'>): HistoryFilter {
  if (!sitting) return filter;
  const { tables: _tables, window: _window, result: _result, completed: _completed, ...hand } = filter;
  return { ...hand, tables: [sitting.tableSessionId], window: { min: sitting.startedAt, max: sitting.endedAt } };
}

/**
 * Each decision's Decision Score that a finished summary covers, across the summaries given (those still Analyzing, in
 * Error, or not asked add nothing): for one table, the score of a decision there by its ID, as the sheet's Hand rows take it.
 */
export function scoredDecisions(summaries: readonly (SittingsSummary | undefined)[]): (tableSessionId: string) => (decisionId: string) => number | undefined {
  const scores = new Map<string, number>();
  for (const summary of summaries) for (const decision of summary?.summary.status === 'complete' ? summary.decisions ?? [] : []) scores.set(`${decision.tableSessionId}/${decision.decisionId}`, decision.decisionScore);
  return tableSessionId => decisionId => scores.get(`${tableSessionId}/${decisionId}`);
}

/**
 * A Sittings summary as the page follows it on the user channel, as a table's is: its count is the
 * whole set's, which covers every bucket's, and a bucket still Analyzing after it is read again on its own notice.
 */
export const followedSittingsSummary: Followed<SittingsSummary> = {
  resource: 'sittings-summary',
  pending: request => request.summary.status === 'pending',
  settled: request => [request.summary, ...request.buckets?.map(bucket => bucket.summary) ?? []].every(summary => summary.status !== 'pending'),
  count: request => request.summary.progress,
  withCount: (request, progress) => ({ ...request, summary: { ...request.summary, progress } }),
};
