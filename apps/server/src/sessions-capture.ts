import { normalizeHistoryFilter, type HistoryFilter, type HistoryDecision, type SessionBreakdown, type StrategyDescriptor, type TableMode } from '@poker/contracts';
import { filteredDecisions, ownDecisions, summarySets } from '@poker/research';
import { immutableData } from '@poker/strategies';
import type { TrainerConfigurations } from './trainer-configuration.js';
import type { FrozenSessionsSummary } from './session-summaries.js';
import type { StudiedDecision } from './score-gate-requests.js';
import { captureEvaluation } from './capture-evaluation.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';
import { admittedSessions, readableTablesOf, type TableSources } from './session-tables.js';

/** What a Sessions summary's capture reads: the User's tables of a mode, how a User may read one, and their Trainer Configuration. */
export interface SessionsCaptureSources extends TableSources {
  trainerConfigurations: Pick<TrainerConfigurations, 'studyStrategy'>;
}

/**
 * What a Sessions Score Summary request freezes (ADR-0042): the User's own decisions in the Sessions of a mode, each
 * frozen for analysis under their Reference Strategy. Each table is read through `readableTable`, the one rule for
 * reading a table's history, so nothing is loaded and no decision of anyone else's is shown.
 */
export function createSessionsCapture(sources: SessionsCaptureSources) {
  const { trainerConfigurations } = sources;
  /** The decisions of `tables` that the hand filters of `filter` admit, each frozen for analysis under `referenceStrategy`. */
  async function studiedDecisions(filter: HistoryFilter, referenceStrategy: StrategyDescriptor, tables: AsyncIterable<{ readonly table: ReadableTable; readonly decisions: HistoryDecision[] }>): Promise<StudiedDecision[]> {
    const decisions: StudiedDecision[] = [];
    for await (const { table, decisions: own } of tables) {
      const current = table.game.forParticipant(table.participantId).getView();
      for (const decision of filteredDecisions(own, filter)) {
        const input = captureEvaluation(table, table.participantId, decision.decisionId, referenceStrategy, current);
        if (input?.acceptedAction) decisions.push({ decision, input });
      }
    }
    return decisions;
  }
  /**
   * The User's own decisions in the Sessions of `mode` the Session filters of `filter` admit (ADR-0042): those the
   * ledger lists. A table whose saved record cannot be restored lists no Session, so it adds no decision either.
   */
  async function* sessionDecisionsAtTables(userId: string, mode: TableMode, filter: HistoryFilter): AsyncGenerator<{ readonly table: ReadableTable; readonly decisions: HistoryDecision[] }> {
    for await (const table of readableTablesOf(sources, userId, mode)) {
      // Sessions at one table never overlap, so a decision belongs to the admitted Session whose span holds its Hand.
      const admitted = admittedSessions(table, filter);
      const decisions = ownDecisions(completedHands(table), historyViewer(table)).filter(decision => admitted.some(session => session.startedAt <= decision.completedAt && decision.completedAt <= session.endedAt));
      if (decisions.length) yield { table, decisions };
    }
  }
  /**
   * A Sessions Score Summary request, frozen (ADR-0042): the User's decisions in the Sessions of `mode` that the
   * Session filters admit, narrowed by the hand filters, each frozen for analysis, and with `breakdown` one set per
   * bucket.
   */
  async function captureSessionsSummary(userId: string, mode: TableMode, filter: HistoryFilter, breakdown?: SessionBreakdown, strategy?: StrategyDescriptor): Promise<FrozenSessionsSummary> {
    const declared = normalizeHistoryFilter(filter);
    const referenceStrategy = await trainerConfigurations.studyStrategy(userId, strategy);
    const decisions = await studiedDecisions(declared, referenceStrategy, sessionDecisionsAtTables(userId, mode, declared));
    return immutableData({ userId, mode, filter: declared, ...(breakdown ? { breakdown } : {}), referenceStrategy, ...summarySets(decisions, breakdown) });
  }
  return { captureSessionsSummary };
}
