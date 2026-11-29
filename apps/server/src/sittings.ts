import type { FoundHands, FoundSittingHands, HistoryFilter, Sitting, SittingHands, Sittings, TableMode } from '@poker/contracts';
import { newestSittingsFirst, sittingAdmitted, sittingHands, tableSittings } from '@poker/research';
import { TableSessionRestorationError } from './mutations.js';
import { completedHands, historyViewer, seatsAndStakes, type ReadableTable } from './readable-table.js';
import type { ScoreGate } from './score-gate.js';

/** What the Sittings read uses: the User's tables of one mode, how a User may read one, and the score gate. */
export interface SittingsSources {
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableSessionId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
  /** How the reads apply a score range: only once every analysis it waits on has succeeded. */
  scoreGate: Pick<ScoreGate, 'gate'>;
}
/** Which items of the whole list to return. */
export interface SittingsPage { readonly limit: number; readonly offset: number }

/**
 * The Sittings of one mode for a User (ADR-0042): at every table of that mode they have ever been a Participant at, a
 * table they left and a Closed Table included, their Hands grouped into Sittings by Research (`tableSittings`), newest
 * first. Each table is read through `readableTable`, the one rule for reading a table's history, so nothing is loaded.
 * A saved table whose record cannot be restored adds no Sitting: the saved-tables list shows it as unreadable. Both
 * reads apply their hand filters through the score gate, so a score range narrows them only once decided.
 */
export function createSittings({ participationsIn, readableTable, scoreGate }: SittingsSources) {
  /** Every table of the mode the User may read. */
  async function readableTables(userId: string, mode: TableMode): Promise<ReadableTable[]> {
    const tables: ReadableTable[] = [];
    for (const { tableSessionId } of await participationsIn(userId, mode)) {
      let table: ReadableTable | undefined;
      try { table = await readableTable(tableSessionId, userId); } catch (error) { if (error instanceof TableSessionRestorationError) continue; throw error; }
      if (table) tables.push(table);
    }
    return tables;
  }
  const factsOf = (table: ReadableTable) => ({ tableSessionId: historyViewer(table).tableSessionId, mode: table.aggregate.mode, ...seatsAndStakes(table.aggregate) });
  return {
    async readSittings(userId: string, mode: TableMode, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<Sittings> {
      const tables = await readableTables(userId, mode);
      // A score range waits on the decisions of the Sittings the Sitting filters list, the other hand filters admit.
      const gated = await scoreGate.gate(userId, filter, tables.map(table => ({
        table, sittings: () => tableSittings(completedHands(table), historyViewer(table)).filter(sitting => sittingAdmitted({ tableSessionId: historyViewer(table).tableSessionId, ...sitting }, filter)).map(sitting => sitting.number),
      })));
      const sittings: Sitting[] = newestSittingsFirst(tables.flatMap(table => {
        const facts = factsOf(table);
        return tableSittings(completedHands(table), historyViewer(table), filter, gated.scoresAt(facts.tableSessionId)).map(sitting => ({ ...facts, ...sitting }));
      }));
      // The Sitting filters choose what is listed; the tables on offer are every table with a Sitting. The hand filters only count.
      const listed = sittings.filter(sitting => sittingAdmitted(sitting, filter));
      return {
        mode, total: listed.length, hands: listed.reduce((hands, sitting) => hands + sitting.handCount, 0), matchingHands: listed.reduce((hands, sitting) => hands + sitting.matchingHandCount, 0),
        offset, sittings: listed.slice(offset, offset + limit), tableSessionIds: [...new Set(sittings.map(sitting => sitting.tableSessionId))],
        ...(gated.scoreAnalysis ? { scoreAnalysis: gated.scoreAnalysis } : {}),
      };
    },
    /**
     * One of the User's Sittings and a page of its Hands, newest first. The table is read through `readableTable`, so only
     * someone who has been a Participant there reads it, and only their own Hands; undefined when the table or the
     * Sitting is not the User's to read.
     */
    async readSittingHands(userId: string, tableSessionId: string, number: number, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<SittingHands | undefined> {
      const table = await readableTable(tableSessionId, userId);
      if (!table) return undefined;
      const hands = completedHands(table), viewer = historyViewer(table);
      if (!sittingHands(hands, viewer, number)) return undefined;
      // A score range waits on this Sitting's decisions the other hand filters admit.
      const gated = await scoreGate.gate(userId, filter, [{ table, sittings: () => [number] }]);
      const scores = gated.scoresAt(tableSessionId);
      const sitting = tableSittings(hands, viewer, filter, scores).find(candidate => candidate.number === number)!;
      const listed = sittingHands(hands, viewer, number, filter, scores)!;
      return {
        sitting: { ...factsOf(table), ...sitting }, total: listed.length, offset, hands: listed.slice(offset, offset + limit),
        ...(gated.scoreAnalysis ? { scoreAnalysis: gated.scoreAnalysis } : {}),
      };
    },
    /**
     * Find hands: the Hands of every Sitting `readSittings` lists under the same Sitting filters, newest first, grouped
     * under their Sittings, a page of Hands (not Sittings). A Sitting's Hands are `sittingHands`', so the hand filters
     * apply exactly as they do in a Sitting's own sheet.
     */
    async readFoundHands(userId: string, mode: TableMode, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<FoundHands> {
      const tables = await readableTables(userId, mode);
      // The Sittings the Sitting filters list; a score range waits on the decisions of those, the other hand filters admit.
      const listedAt = (table: ReadableTable) => tableSittings(completedHands(table), historyViewer(table)).filter(sitting => sittingAdmitted({ tableSessionId: historyViewer(table).tableSessionId, ...sitting }, filter)).map(sitting => sitting.number);
      const gated = await scoreGate.gate(userId, filter, tables.map(table => ({ table, sittings: () => listedAt(table) })));
      const found: (FoundSittingHands & Pick<Sitting, 'tableSessionId' | 'number' | 'endedAt'>)[] = [];
      let listedSittings = 0;
      for (const table of tables) {
        const hands = completedHands(table), viewer = historyViewer(table), facts = factsOf(table), scores = gated.scoresAt(facts.tableSessionId);
        for (const sitting of tableSittings(hands, viewer, filter, scores)) {
          if (!sittingAdmitted({ tableSessionId: facts.tableSessionId, ...sitting }, filter)) continue;
          listedSittings++;
          const listed = sittingHands(hands, viewer, sitting.number, filter, scores) ?? [];
          if (listed.length) found.push({ sitting: { ...facts, ...sitting }, hands: listed, tableSessionId: facts.tableSessionId, number: sitting.number, endedAt: sitting.endedAt });
        }
      }
      const ordered = newestSittingsFirst(found);
      const total = ordered.reduce((count, group) => count + group.hands.length, 0);
      const groups: FoundSittingHands[] = [];
      let before = 0, room = limit;
      for (const { sitting, hands } of ordered) {
        const from = Math.max(0, offset - before), page = hands.slice(from, from + room);
        before += hands.length;
        if (page.length) { groups.push({ sitting, hands: page }); room -= page.length; }
        if (room === 0) break;
      }
      return { mode, listedSittings, total, sittings: ordered.length, offset, groups, ...(gated.scoreAnalysis ? { scoreAnalysis: gated.scoreAnalysis } : {}) };
    },
  };
}
