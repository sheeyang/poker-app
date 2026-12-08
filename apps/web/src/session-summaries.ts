import { isSessionBreakdown, sessionBreakdowns, type DecisionActionType, type HistoryFilter, type Session, type SessionBreakdown, type SessionsSummary, type Street, type StrategyDescriptor } from '@poker/contracts';
import { streetName } from './replay.js';
import type { Followed } from './request-progress.js';
import { compareParam, comparedStrategies } from './table-address.js';

/**
 * The Score Summaries of the Practice and Online pages (ADR-0042), pure: Summarize all, over every decision in the
 * Sessions the ledger lists, and Summarize this Session, over the open Session's. Both apply the hand filters. The page
 * address holds which are open (`summarize`), each one's breakdown (`breakdown` for Summarize all, `sessionBreakdown`
 * for this Session) and the Strategies both compare beside the Reference Strategy (`compare`, as the page address writes it).
 */

/** Which summary: Summarize all, or Summarize this Session. */
export type SummaryScope = 'all' | 'session';
const scopes: readonly SummaryScope[] = ['all', 'session'];
/** What a mode page's address holds of its Score Summaries. */
export type SummarySearch = { summarize?: string; breakdown?: SessionBreakdown; sessionBreakdown?: Exclude<SessionBreakdown, 'table'>; compare?: string };
/** One summary's state in the address: whether it is open, and its breakdown. */
export interface SummaryOptions { readonly open: boolean; readonly breakdown?: SessionBreakdown }

const breakdownKey: Readonly<Record<SummaryScope, 'breakdown' | 'sessionBreakdown'>> = { all: 'breakdown', session: 'sessionBreakdown' };
/** Whether `scope`'s summary offers `breakdown`: one Session is at one table, so it has no Table breakdown. */
const offers = (scope: SummaryScope, breakdown: unknown): breakdown is SessionBreakdown => isSessionBreakdown(breakdown) && (scope === 'all' || breakdown !== 'table');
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
    ...(offers('session', search.sessionBreakdown) ? { sessionBreakdown: search.sessionBreakdown as Exclude<SessionBreakdown, 'table'> } : {}),
    ...(compare ? { compare } : {}),
  };
}
/** Each summary's state, and the Strategies they compare, as the address holds them. */
export function summaryOfSearch(search: Readonly<Record<string, unknown>>): { readonly all: SummaryOptions; readonly session: SummaryOptions; readonly compared: StrategyDescriptor[] } {
  const open = openScopes(search);
  const options = (scope: SummaryScope): SummaryOptions => { const breakdown = search[breakdownKey[scope]]; return { open: open.includes(scope), ...(offers(scope, breakdown) ? { breakdown } : {}) }; };
  return { all: options('all'), session: options('session'), compared: comparedStrategies(search.compare) };
}
/** `search` with `scope`'s summary open or closed, whatever else it holds kept. */
export function withSummaryOpen<T extends Readonly<Record<string, unknown>>>(search: T, scope: SummaryScope, open: boolean): T {
  const { summarize: _previous, ...rest } = search;
  const next = scopes.filter(each => each === scope ? open : openScopes(search).includes(each));
  return (next.length ? { ...rest, summarize: next.join(',') } : rest) as unknown as T;
}
/** `search` with `scope`'s summary broken down by `breakdown`, or by nothing; a breakdown it does not offer is nothing. */
export function withSummaryBreakdown<T extends Readonly<Record<string, unknown>>>(search: T, scope: SummaryScope, breakdown: SessionBreakdown | undefined): T {
  const { [breakdownKey[scope]]: _previous, ...rest } = search;
  return (offers(scope, breakdown) ? { ...rest, [breakdownKey[scope]]: breakdown } : rest) as unknown as T;
}
/** `search` comparing `compared` beside the Reference Strategy, or none. */
export function withSummaryCompare<T extends Readonly<Record<string, unknown>>>(search: T, compared: readonly StrategyDescriptor[]): T {
  const { compare: _previous, ...rest } = search;
  const compare = compareParam(compared);
  return (compare ? { ...rest, compare } : rest) as unknown as T;
}

const breakdownNames: Readonly<Record<SessionBreakdown, string>> = { street: 'Street', position: 'Position', action: 'Action', table: 'Table' };
/** The breakdowns a summary offers, in order, each with its name. */
export const summaryBreakdowns = (scope: SummaryScope): { value: SessionBreakdown; label: string }[] =>
  sessionBreakdowns.filter(breakdown => offers(scope, breakdown)).map(value => ({ value, label: breakdownNames[value] }));
export const breakdownName = (breakdown: SessionBreakdown): string => breakdownNames[breakdown];
const actionNames: Readonly<Record<DecisionActionType, string>> = { fold: 'Fold', check: 'Check', call: 'Call', bet: 'Bet', raise: 'Raise' };
/** A bucket's name, as the filters name its value; a table bucket by its table's name (`tableName`), or "Table" when it is not known. */
export const summaryBucketLabel = (breakdown: SessionBreakdown, value: string, tableName: (tableId: string) => string | undefined): string =>
  breakdown === 'table' ? tableName(value) ?? 'Table' : breakdown === 'street' ? streetName(value as Street) : breakdown === 'action' ? actionNames[value as DecisionActionType] ?? value : value;

/**
 * What a summary asks for. Summarize all: the page's whole filter, the Session filters choosing the Sessions the ledger
 * lists and the hand filters narrowing their decisions. Summarize this Session: the hand filters, with the Session's
 * table and its span in place of the Session filters, which admit that one Session.
 */
export function summaryFilter(filter: HistoryFilter, session?: Pick<Session, 'tableId' | 'startedAt' | 'endedAt'>): HistoryFilter {
  if (!session) return filter;
  const { tables: _tables, window: _window, result: _result, ...hand } = filter;
  return { ...hand, tables: [session.tableId], window: { min: session.startedAt, max: session.endedAt } };
}

/**
 * Each decision's Decision Score that a finished summary covers, across the summaries given (those still Analyzing, in
 * Error, or not asked add nothing): for one table, the score of a decision there by its ID, as the sheet's Hand rows take it.
 */
export function scoredDecisions(summaries: readonly (SessionsSummary | undefined)[]): (tableId: string) => (decisionId: string) => number | undefined {
  const scores = new Map<string, number>();
  for (const summary of summaries) for (const decision of summary?.summary.status === 'complete' ? summary.decisions ?? [] : []) scores.set(`${decision.tableId}/${decision.decisionId}`, decision.decisionScore);
  return tableId => decisionId => scores.get(`${tableId}/${decisionId}`);
}

/**
 * A Sessions summary as the page follows it on the user channel, as a table's is: its count is the
 * whole set's, which covers every bucket's, and a bucket still Analyzing after it is read again on its own notice.
 */
export const followedSessionsSummary: Followed<SessionsSummary> = {
  resource: 'sessions-summary',
  pending: request => request.summary.status === 'pending',
  settled: request => [request.summary, ...request.buckets?.map(bucket => bucket.summary) ?? []].every(summary => summary.status !== 'pending'),
  count: request => request.summary.progress,
  withCount: (request, progress) => ({ ...request, summary: { ...request.summary, progress } }),
};
