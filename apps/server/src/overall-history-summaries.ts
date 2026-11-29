import { randomUUID } from 'node:crypto';
import type { HistoryFilter, HistoryScoreSummary, OverallHistoryResource, OverallHistorySummary, SittingBreakdown, SittingsSummary, StrategyDescriptor, SummarizedDecision, TableMode } from '@poker/contracts';
import { immutableData } from '@poker/strategies';
import { scoreAdmission, type SummaryBreakdown } from '@poker/research';
import type { FrozenEvaluationInput } from './analysis.js';
import type { AcceptTableJobResult } from './mutations.js';
import { pendingRequest, type UserDelivery } from './pending-request.js';
import { progressOf, scoresOfMember, type Entry, type SharedAnalysisCoordinator } from './shared-analyses.js';
/**
 * An Overall History summary request, frozen (ADR-0041): the User's own decisions across every table they may read, as
 * `filter` declared them under one Strategy, and, with a breakdown, the same decisions in one set per bucket. Only that
 * User reads or retries it. Its members may come from many tables: each carries its own table and Participant.
 */
export interface FrozenHistorySummary {
  readonly userId: string;
  readonly filter: HistoryFilter;
  readonly breakdown?: SummaryBreakdown;
  readonly referenceStrategy: StrategyDescriptor;
  readonly members: readonly FrozenEvaluationInput[];
  readonly buckets?: readonly { readonly value: string; readonly members: readonly FrozenEvaluationInput[] }[];
}
/** A Participant at a table: whose results a history summary's decisions are accepted for. */
interface Membership { readonly tableSessionId: string; readonly participantId: string }
/** The distinct memberships the decisions of `members` come from, each once. */
function membershipsOf(members: readonly FrozenEvaluationInput[]): Membership[] {
  const byTable = new Map<string, Set<string>>();
  for (const { identity } of members) byTable.set(identity.tableSessionId, (byTable.get(identity.tableSessionId) ?? new Set()).add(identity.participantId));
  return [...byTable].flatMap(([tableSessionId, participants]) => [...participants].map(participantId => ({ tableSessionId, participantId })));
}
/** A Sittings summary request, frozen (ADR-0042): the same, over the Sittings of one mode, under its own breakdowns. */
export interface FrozenSittingsSummary extends FrozenHistorySummary { readonly mode: TableMode; readonly breakdown?: SittingBreakdown }
interface HistoryRequest { readonly input: FrozenHistorySummary; readonly requestId: string; attemptId: string; follow: () => void; whole: Entry; buckets: readonly { readonly value: string; readonly entry: Entry }[] }
/** What a summary request reads as, whatever its kind: the request, and the whole set's and each bucket's summary. */
interface HistorySummaryState { readonly requestId: string; readonly attemptId: string; readonly summary: HistoryScoreSummary; readonly buckets?: readonly { readonly value: string; readonly summary: HistoryScoreSummary }[]; readonly whole: Entry }
/**
 * Score Summaries over the User's own decisions across the tables they may read: Overall History's (ADR-0041) and the
 * Sittings' (ADR-0042), each kind under its own `resource` and read as `present` shapes it. Every analysis they need
 * is asked for as the User's `history-analysis`; the shared analyses are reused. While the whole set's summary is
 * pending its count travels on the User's progress channel, and each summary of the request, the whole set's and every
 * bucket's, publishes its completion or failure.
 */
function createHistorySummaries<I extends FrozenHistorySummary, O>(shared: SharedAnalysisCoordinator, acceptJobResult: AcceptTableJobResult, delivery: UserDelivery, resource: OverallHistoryResource, present: (input: I, state: HistorySummaryState) => O) {
  const { reduce, forUser, retryEntry } = shared;
  const historyRequests = new Map<string, HistoryRequest>();
  const historySummary = (entry: Entry): HistoryScoreSummary => {
    const decisionCount = entry.admits ? entry.admitted : entry.members.length;
    return immutableData({ ...(decisionCount === undefined ? {} : { decisionCount }), progress: progressOf(entry), ...entry.outcome } as HistoryScoreSummary);
  };
  const overallSummary = (request: HistoryRequest): O => immutableData(present(request.input as I, {
    requestId: request.requestId, attemptId: request.attemptId, whole: request.whole, summary: historySummary(request.whole),
    ...(request.input.breakdown ? { buckets: request.buckets.map(bucket => ({ value: bucket.value, summary: historySummary(bucket.entry) })) } : {}),
  }));
  return {
    /**
     * Starts an Overall History summary request. Every analysis it needs is asked for as the User's `history-analysis`,
     * reusing any matching analysis or stored result; the per-User bound holds back the rest. It answers at once; its
     * count travels on the User's progress channel while it runs, each of its summaries publishes its completion or
     * failure, and `readHistory` reads it. Its results are accepted only while every table its decisions come from still
     * accepts its Participant's results, each checked as `acceptJobResult` checks one table's. With score ranges, every
     * summary of it waits for all of its set's analyses and then covers only the decisions the ranges admit.
     */
    createHistory(input: I): O {
      const admits = scoreAdmission(input.filter);
      const memberships = membershipsOf(input.members);
      const userId = input.userId;
      // Readable before its sets are followed, so every notice names a request that can be read.
      const request = { input: input as FrozenHistorySummary, requestId: randomUUID(), attemptId: randomUUID() } as HistoryRequest;
      historyRequests.set(request.requestId, request);
      // The request's count is the whole set's summary's, which every bucket's analyses are part of.
      const { owner, follow } = pendingRequest({
        userId, requestId: request.requestId, resource, progress: delivery.progress, runAs: userId, counted: () => request.whole,
        async accept(change) {
          for (const { tableSessionId, participantId } of memberships) if (!await acceptJobResult(tableSessionId, participantId, () => true)) return false;
          return change();
        },
        publish: entry => delivery.publish(userId, { type: 'overall-history-update', resource, requestId: request.requestId, attemptId: request.attemptId, status: entry.outcome.status === 'error' ? 'error' : 'complete' }),
      });
      request.follow = () => follow(request.whole);
      // Each bucket's decisions are among the whole set's, so asking for the whole set asks for every one of them.
      request.whole = forUser(owner, input.members, { admits });
      request.buckets = (input.buckets ?? []).map(bucket => ({ value: bucket.value, entry: forUser(owner, bucket.members, { admits }) }));
      request.follow();
      return overallSummary(request);
    },
    readHistory(requestId: string, userId: string): O | undefined {
      const request = historyRequests.get(requestId);
      return request?.input.userId === userId ? overallSummary(request) : undefined;
    },
    /** Retries every failed summary of the request, asking again for each failed analysis it needs; its count is followed again. */
    retryHistory(requestId: string, userId: string): O | undefined {
      const request = historyRequests.get(requestId);
      if (request?.input.userId !== userId) return undefined;
      const entries = [request.whole, ...request.buckets.map(bucket => bucket.entry)];
      if (entries.map(retryEntry).some(Boolean)) request.attemptId = randomUUID();
      request.follow();
      for (const entry of entries) void reduce(entry);
      return overallSummary(request);
    },
  };
}

/** The request's own facts, as both kinds read them. */
const identity = (input: FrozenHistorySummary, state: HistorySummaryState) => ({
  ok: true as const, requestId: state.requestId, attemptId: state.attemptId, filter: input.filter,
  ...(input.breakdown ? { breakdown: input.breakdown } : {}), referenceStrategy: input.referenceStrategy,
  summary: state.summary, ...(state.buckets ? { buckets: state.buckets } : {}),
});
/** Overall History Score Summaries (ADR-0041), broken down by street, Position, action or mode. */
export const createOverallHistorySummaries = (shared: SharedAnalysisCoordinator, acceptJobResult: AcceptTableJobResult, delivery: UserDelivery) =>
  createHistorySummaries<FrozenHistorySummary, OverallHistorySummary>(shared, acceptJobResult, delivery, 'overall-history-summary', (input, state) => identity(input, state) as OverallHistorySummary);
/**
 * The decisions a complete summary covers, with their scores: every member's, or with score ranges those the ranges
 * admit. Nothing until the whole set's summary is complete, so no score shows before its summary has finished.
 */
function summarizedDecisions(whole: Entry): SummarizedDecision[] | undefined {
  if (whole.outcome.status !== 'complete') return undefined;
  return whole.members.flatMap(member => {
    const scores = scoresOfMember(member);
    return scores && (!whole.admits || whole.admits(scores)) ? [{ tableSessionId: member.input.identity.tableSessionId, decisionId: member.input.identity.decisionId, decisionScore: scores.decisionScore, actionRankScore: scores.actionRankScore }] : [];
  });
}
/**
 * Sittings Score Summaries (ADR-0042): Summarize all and Summarize this Sitting, broken down by street, Position, action
 * or table, on the user channel as `sittings-summary`. A complete one lists each decision it covers with its scores.
 */
export const createSittingsSummaries = (shared: SharedAnalysisCoordinator, acceptJobResult: AcceptTableJobResult, delivery: UserDelivery) =>
  createHistorySummaries<FrozenSittingsSummary, SittingsSummary>(shared, acceptJobResult, delivery, 'sittings-summary', (input, state) => {
    const decisions = summarizedDecisions(state.whole);
    return { ...identity(input, state), mode: input.mode, ...(decisions ? { decisions } : {}) } as SittingsSummary;
  });
