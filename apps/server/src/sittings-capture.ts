import { normalizeHistoryFilter, type HistoryFilter, type OverallHistoryDecision, type SittingBreakdown, type StrategyDescriptor, type TableMode } from '@poker/contracts';
import { filteredDecisions, ownDecisions, sittingAdmitted, summarySets, tableSittings } from '@poker/research';
import { immutableData } from '@poker/strategies';
import type { TrainerConfigurations } from './trainer-configuration.js';
import type { FrozenSittingsSummary } from './sitting-summaries.js';
import type { StudiedDecision } from './score-analysis-requests.js';
import { captureEvaluation } from './capture-evaluation.js';
import { TableSessionRestorationError } from './mutations.js';
import { completedHands, historyViewer, type ReadableTable } from './readable-table.js';

/** What a Sittings summary's capture reads: the User's tables of a mode, how a User may read one, and their Trainer Configuration. */
export interface SittingsCaptureSources {
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableSessionId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
  trainerConfigurations: Pick<TrainerConfigurations, 'studyStrategy'>;
}

/**
 * What a Sittings Score Summary request freezes (ADR-0042): the User's own decisions in the Sittings of a mode, each
 * frozen for analysis under their Reference Strategy. Each table is read through `readableTable`, the one rule for
 * reading a table's history, so nothing is loaded and no decision of anyone else's is shown.
 */
export function createSittingsCapture({ participationsIn, readableTable, trainerConfigurations }: SittingsCaptureSources) {
  /** The decisions of `tables` that the hand filters of `filter` admit, each frozen for analysis under `referenceStrategy`. */
  async function studiedDecisions(filter: HistoryFilter, referenceStrategy: StrategyDescriptor, tables: AsyncIterable<{ readonly table: ReadableTable; readonly decisions: OverallHistoryDecision[] }>): Promise<StudiedDecision[]> {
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
   * The User's own decisions in the Sittings of `mode` the Sitting filters of `filter` admit (ADR-0042): those the
   * ledger lists. A table whose saved record cannot be restored lists no Sitting, so it adds no decision either.
   */
  async function* sittingDecisionsAtTables(userId: string, mode: TableMode, filter: HistoryFilter): AsyncGenerator<{ readonly table: ReadableTable; readonly decisions: OverallHistoryDecision[] }> {
    for (const { tableSessionId } of await participationsIn(userId, mode)) {
      let table: ReadableTable | undefined;
      try { table = await readableTable(tableSessionId, userId); } catch (error) { if (error instanceof TableSessionRestorationError) continue; throw error; }
      if (!table) continue;
      const hands = completedHands(table);
      // Sittings at one table never overlap, so a decision belongs to the admitted Sitting whose span holds its Hand.
      const viewer = historyViewer(table), admitted = tableSittings(hands, viewer).filter(sitting => sittingAdmitted({ tableSessionId, ...sitting }, filter));
      const decisions = ownDecisions(hands, viewer).filter(decision => admitted.some(sitting => sitting.startedAt <= decision.completedAt && decision.completedAt <= sitting.endedAt));
      if (decisions.length) yield { table, decisions };
    }
  }
  /**
   * A Sittings Score Summary request, frozen (ADR-0042): the User's decisions in the Sittings of `mode` that the
   * Sitting filters admit, narrowed by the hand filters, each frozen for analysis, and with `breakdown` one set per
   * bucket. The page is one mode, so `filter`'s mode plays no part.
   */
  async function captureSittingsSummary(userId: string, mode: TableMode, filter: HistoryFilter, breakdown?: SittingBreakdown, strategy?: StrategyDescriptor): Promise<FrozenSittingsSummary> {
    const { mode: _mode, ...declared } = normalizeHistoryFilter(filter);
    const referenceStrategy = await trainerConfigurations.studyStrategy(userId, strategy);
    const decisions = await studiedDecisions(declared, referenceStrategy, sittingDecisionsAtTables(userId, mode, declared));
    return immutableData({ userId, mode, filter: declared, ...(breakdown ? { breakdown } : {}), referenceStrategy, ...summarySets(decisions, breakdown) });
  }
  return { captureSittingsSummary };
}
