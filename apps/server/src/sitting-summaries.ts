import { randomUUID } from 'node:crypto';
import type { HistoryFilter, HistoryScoreSummary, HistoryAnalysisResource, SittingBreakdown, SittingsSummary, StrategyDescriptor, SummarizedDecision, TableMode } from '@poker/contracts';
import { immutableData } from '@poker/strategies';
import { scoreAdmission } from '@poker/research';
import type { FrozenEvaluationInput } from './analysis.js';
import type { AcceptTableJobResult } from './mutations.js';
import { pendingRequest, type UserDelivery } from './pending-request.js';
import { progressOf, scoresOfMember, type Entry, type SharedAnalysisCoordinator } from './shared-analyses.js';
/**
 * A Sittings Score Summary request, frozen (ADR-0042): the User's own decisions across the tables of one mode they may
 * read, as `filter` declared them under one Strategy, and, with a breakdown, the same decisions in one set per bucket.
 * Only that User reads or retries it. Its members may come from many tables: each carries its own table and Participant.
 */
export interface FrozenSittingsSummary {
  readonly userId: string;
  readonly mode: TableMode;
  readonly filter: HistoryFilter;
  readonly breakdown?: SittingBreakdown;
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
interface HistoryRequest { readonly input: FrozenSittingsSummary; readonly requestId: string; attemptId: string; follow: () => void; whole: Entry; buckets: readonly { readonly value: string; readonly entry: Entry }[] }
/**
 * Sittings Score Summaries (ADR-0042): Summarize all and Summarize this Sitting, over the User's own decisions across the
 * tables they may read, broken down by street, Position, action or table, on the user channel as `sittings-summary`. Every
 * analysis they need is asked for as the User's `history-analysis`; the shared analyses are reused. While the whole set's
 * summary is pending its count travels on the User's progress channel, and each summary of the request, the whole set's
 * and every bucket's, publishes its completion or failure. A complete one lists each decision it covers with its scores.
 */
export function createSittingsSummaries(shared: SharedAnalysisCoordinator, acceptJobResult: AcceptTableJobResult, delivery: UserDelivery) {
  const resource: HistoryAnalysisResource = 'sittings-summary';
  const { reduce, forUser, retryEntry } = shared;
  const historyRequests = new Map<string, HistoryRequest>();
  const historySummary = (entry: Entry): HistoryScoreSummary => {
    const decisionCount = entry.admits ? entry.admitted : entry.members.length;
    return immutableData({ ...(decisionCount === undefined ? {} : { decisionCount }), progress: progressOf(entry), ...entry.outcome } as HistoryScoreSummary);
  };
  const summaryOf = ({ input, requestId, attemptId, whole, buckets }: HistoryRequest): SittingsSummary => {
    const decisions = summarizedDecisions(whole);
    return immutableData({
      ok: true as const, requestId, attemptId, filter: input.filter, ...(input.breakdown ? { breakdown: input.breakdown } : {}), referenceStrategy: input.referenceStrategy,
      summary: historySummary(whole), ...(input.breakdown ? { buckets: buckets.map(bucket => ({ value: bucket.value, summary: historySummary(bucket.entry) })) } : {}),
      mode: input.mode, ...(decisions ? { decisions } : {}),
    }) as SittingsSummary;
  };
  return {
    /**
     * Starts a summary request. Every analysis it needs is asked for as the User's `history-analysis`,
     * reusing any matching analysis or stored result; the per-User bound holds back the rest. It answers at once; its
     * count travels on the User's progress channel while it runs, each of its summaries publishes its completion or
     * failure, and `readScoreSummary` reads it. Its results are accepted only while every table its decisions come from still
     * accepts its Participant's results, each checked as `acceptJobResult` checks one table's. With score ranges, every
     * summary of it waits for all of its set's analyses and then covers only the decisions the ranges admit.
     */
    createScoreSummary(input: FrozenSittingsSummary): SittingsSummary {
      const admits = scoreAdmission(input.filter);
      const memberships = membershipsOf(input.members);
      const userId = input.userId;
      // Readable before its sets are followed, so every notice names a request that can be read.
      const request = { input, requestId: randomUUID(), attemptId: randomUUID() } as HistoryRequest;
      historyRequests.set(request.requestId, request);
      // The request's count is the whole set's summary's, which every bucket's analyses are part of.
      const { owner, follow } = pendingRequest({
        userId, requestId: request.requestId, resource, progress: delivery.progress, runAs: userId, counted: () => request.whole,
        async accept(change) {
          for (const { tableSessionId, participantId } of memberships) if (!await acceptJobResult(tableSessionId, participantId, () => true)) return false;
          return change();
        },
        publish: entry => delivery.publish(userId, { type: 'history-analysis-update', resource, requestId: request.requestId, attemptId: request.attemptId, status: entry.outcome.status === 'error' ? 'error' : 'complete' }),
      });
      request.follow = () => follow(request.whole);
      // Each bucket's decisions are among the whole set's, so asking for the whole set asks for every one of them.
      request.whole = forUser(owner, input.members, { admits });
      request.buckets = (input.buckets ?? []).map(bucket => ({ value: bucket.value, entry: forUser(owner, bucket.members, { admits }) }));
      request.follow();
      return summaryOf(request);
    },
    readScoreSummary(requestId: string, userId: string): SittingsSummary | undefined {
      const request = historyRequests.get(requestId);
      return request?.input.userId === userId ? summaryOf(request) : undefined;
    },
    /** Retries every failed summary of the request, asking again for each failed analysis it needs; its count is followed again. */
    retryScoreSummary(requestId: string, userId: string): SittingsSummary | undefined {
      const request = historyRequests.get(requestId);
      if (request?.input.userId !== userId) return undefined;
      const entries = [request.whole, ...request.buckets.map(bucket => bucket.entry)];
      if (entries.map(retryEntry).some(Boolean)) request.attemptId = randomUUID();
      request.follow();
      for (const entry of entries) void reduce(entry);
      return summaryOf(request);
    },
  };
}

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
