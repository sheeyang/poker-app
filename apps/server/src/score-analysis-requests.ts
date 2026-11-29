import { randomUUID } from 'node:crypto';
import type { OverallHistoryDecision, ScoreAverages, SittingsScoreAnalysis, StrategyDescriptor } from '@poker/contracts';
import { immutableData } from '@poker/strategies';
import type { FrozenEvaluationInput } from './analysis.js';
import { pendingRequest, type UserDelivery } from './pending-request.js';
import { progressOf, scoresOfMember, type Entry, type SharedAnalysisCoordinator } from './shared-analyses.js';

/** One of the User's listed decisions, frozen for analysis under the request's Strategy. */
export interface StudiedDecision { readonly decision: OverallHistoryDecision; readonly input: FrozenEvaluationInput }
/**
 * A score gate's set, frozen: the decisions a Sittings read's other filters admit, each with its frozen analysis input
 * under the User's Reference Strategy now. Its score ranges are the read's own, applied by the read once it is decided.
 */
export interface FrozenScoreGate {
  readonly userId: string;
  readonly referenceStrategy: StrategyDescriptor;
  readonly members: readonly FrozenEvaluationInput[];
}
/** A decided gate's scores, by table and Decision ID: every member's, once every analysis of the set has succeeded. */
export type GateScores = (tableSessionId: string, decisionId: string) => ScoreAverages | undefined;
interface GateRequest { readonly input: FrozenScoreGate; readonly requestId: string; entry: Entry; follow: () => void }

/**
 * Score gates (ADR-0042): each request is a set of the Score Summaries' own shared analyses, run as the User's
 * `history-analysis`, so a decision another request or summary has analyzed is not analyzed again. It follows a
 * summary's rules, being one that takes no mean: Error ahead of Analyzing, an Error kept until a Retry, and its count
 * from the same running total. While it is pending its count travels on the User's progress channel, and it publishes
 * its completion or failure.
 */
export function createScoreAnalysisRequests({ reduce, forUser, retryEntry, analysisKey }: SharedAnalysisCoordinator, delivery: UserDelivery) {
  /** Every score gate, by request and by the set it waits on, so reading the same set again follows the same request. */
  const gates = new Map<string, GateRequest>(), gatesBySet = new Map<string, GateRequest>();
  /** A gate's state as the Sittings reads report it: Error ahead of Analyzing, and complete once every analysis succeeded. */
  const gateState = ({ input, requestId, entry }: GateRequest): SittingsScoreAnalysis => {
    const identity = { requestId, attemptId: entry.attempt, referenceStrategy: input.referenceStrategy, progress: progressOf(entry) };
    if (entry.outcome.status === 'error') return immutableData({ ...identity, status: 'error', error: entry.outcome.error });
    return immutableData({ ...identity, status: entry.outcome.status === 'pending' ? 'pending' : 'complete' });
  };
  /** A decided gate's scores; nothing while any analysis of its set is pending or has failed. */
  const gateScores = ({ entry }: GateRequest): GateScores | undefined => {
    if (entry.outcome.status === 'pending' || entry.outcome.status === 'error') return undefined;
    const scores = new Map(entry.members.map(member => [member.input.identity.tableSessionId + '/' + member.input.identity.decisionId, scoresOfMember(member)]));
    return (tableSessionId, decisionId) => scores.get(tableSessionId + '/' + decisionId);
  };
  return {

    /**
     * The score gate a Sittings read with a score range waits on (ADR-0042): a request
     * over the set the read's other filters admit, as the User's `history-analysis` (matching analyses and stored
     * results are reused), its count and notices on the user channel as `sittings-scored`. A read of the same set under
     * the same Strategy finds the same request again, so reading again never starts another or loses its count; a
     * different set (a Hand completed since, another filter) is another request. `scores` is there only once decided.
     */
    gate(input: FrozenScoreGate): { readonly state: SittingsScoreAnalysis; readonly scores?: GateScores } {
      const set = JSON.stringify([input.userId, input.referenceStrategy, input.members.map(analysisKey).sort()]);
      let request = gatesBySet.get(set);
      if (!request) {
        const userId = input.userId, requestId = randomUUID();
        const { owner, follow } = pendingRequest({
          userId, requestId, resource: 'sittings-scored', progress: delivery.progress, runAs: userId,
          // Deciding a read's score ranges accepts no result into any table: nothing is written.
          accept: async change => change(),
          publish: entry => delivery.publish(userId, { type: 'overall-history-update', resource: 'sittings-scored', requestId, attemptId: entry.attempt, status: entry.outcome.status === 'error' ? 'error' : 'complete' }),
        });
        const created = { input, requestId } as GateRequest;
        request = created;
        gates.set(requestId, created); gatesBySet.set(set, created);
        created.entry = forUser(owner, input.members, { list: true });
        created.follow = () => follow(created.entry);
        created.follow();
      }
      const scores = gateScores(request);
      return { state: gateState(request), ...(scores ? { scores } : {}) };
    },
    /** Asks again for each failed analysis a score gate waits on, in a new attempt; the others are not run again. */
    retryGate(requestId: string, userId: string): SittingsScoreAnalysis | undefined {
      const request = gates.get(requestId);
      if (request?.input.userId !== userId) return undefined;
      retryEntry(request.entry);
      request.follow();
      void reduce(request.entry);
      return gateState(request);
    },
  };
}
