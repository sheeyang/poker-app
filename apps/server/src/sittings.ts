import type { FoundHands, FoundSittingHands, HistoryFilter, Sitting, SittingHands, Sittings, TableMode } from '@poker/contracts';
import { newestSittingsFirst, sittingAdmitted, sittingHands, tableSittings } from '@poker/research';
import { TableSessionRestorationError } from './mutations.js';
import { completedHands, historyViewer, seatsAndStakes, type ReadableTable } from './readable-table.js';

/** What the Sittings read uses: the User's tables of one mode, and how a User may read one. */
export interface SittingsSources {
  /** The tables of `mode` the User has ever been a Participant at, in any status. */
  participationsIn(userId: string, mode: TableMode): Promise<readonly { readonly tableSessionId: string }[]>;
  readableTable(id: string, userId: string): Promise<ReadableTable | undefined>;
}
/** Which items of the whole list to return. */
export interface SittingsPage { readonly limit: number; readonly offset: number }

/**
 * The Sittings of one mode for a User (ADR-0042): at every table of that mode they have ever been a Participant at, a
 * table they left and a Closed Table included, their Hands grouped into Sittings by Research (`tableSittings`), newest
 * first. Each table is read through `readableTable`, the one rule for reading a table's history, so nothing is loaded.
 * A saved table whose record cannot be restored adds no Sitting: the saved-tables list shows it as unreadable.
 */
export function createSittings({ participationsIn, readableTable }: SittingsSources) {
  /** Every table of `mode` the User may read, with what a Sitting is worked out from; one that cannot be restored is skipped. */
  async function readTables(userId: string, mode: TableMode) {
    const tables: { readonly tableSessionId: string; readonly table: ReadableTable }[] = [];
    for (const { tableSessionId } of await participationsIn(userId, mode)) {
      try {
        const table = await readableTable(tableSessionId, userId);
        if (table) tables.push({ tableSessionId, table });
      } catch (error) { if (error instanceof TableSessionRestorationError) continue; throw error; }
    }
    return tables;
  }
  async function allSittings(userId: string, mode: TableMode, filter: HistoryFilter): Promise<Sitting[]> {
    const sittings: Sitting[] = [];
    for (const { tableSessionId, table } of await readTables(userId, mode)) {
      const facts = { tableSessionId, mode: table.aggregate.mode, ...seatsAndStakes(table.aggregate) };
      for (const sitting of tableSittings(completedHands(table), historyViewer(table), filter)) sittings.push({ ...facts, ...sitting });
    }
    return newestSittingsFirst(sittings);
  }
  return {
    async readSittings(userId: string, mode: TableMode, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<Sittings> {
      const sittings = await allSittings(userId, mode, filter);
      // The Sitting filters choose what is listed; the tables on offer are every table with a Sitting. The hand filters only count.
      const listed = sittings.filter(sitting => sittingAdmitted(sitting, filter));
      return { mode, total: listed.length, hands: listed.reduce((hands, sitting) => hands + sitting.handCount, 0), matchingHands: listed.reduce((hands, sitting) => hands + sitting.matchingHandCount, 0), offset, sittings: listed.slice(offset, offset + limit), tableSessionIds: [...new Set(sittings.map(sitting => sitting.tableSessionId))] };
    },
    /**
     * One of the User's Sittings and a page of its Hands, newest first. The table is read through `readableTable`, so only
     * someone who has been a Participant there reads it, and only their own Hands; undefined when the table or the
     * Sitting is not the User's to read.
     */
    async readSittingHands(userId: string, tableSessionId: string, number: number, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<SittingHands | undefined> {
      const table = await readableTable(tableSessionId, userId);
      if (!table) return undefined;
      const hands = completedHands(table), viewer = historyViewer(table), sitting = tableSittings(hands, viewer, filter).find(candidate => candidate.number === number);
      const listed = sittingHands(hands, viewer, number, filter);
      if (!sitting || !listed) return undefined;
      return { sitting: { tableSessionId, mode: table.aggregate.mode, ...seatsAndStakes(table.aggregate), ...sitting }, total: listed.length, offset, hands: listed.slice(offset, offset + limit) };
    },
    /**
     * Find hands: the Hands of every Sitting `readSittings` lists under the same Sitting filters, newest first, grouped
     * under their Sittings, a page of Hands (not Sittings). A Sitting's Hands are `sittingHands`', so the hand filters
     * apply exactly as they do in a Sitting's own sheet.
     */
    async readFoundHands(userId: string, mode: TableMode, { limit, offset }: SittingsPage, filter: HistoryFilter = {}): Promise<FoundHands> {
      const found: (FoundSittingHands & Pick<Sitting, 'tableSessionId' | 'number' | 'endedAt'>)[] = [];
      let listedSittings = 0;
      for (const { tableSessionId, table } of await readTables(userId, mode)) {
        const hands = completedHands(table), viewer = historyViewer(table), facts = { tableSessionId, mode: table.aggregate.mode, ...seatsAndStakes(table.aggregate) };
        for (const sitting of tableSittings(hands, viewer, filter)) {
          if (!sittingAdmitted({ tableSessionId, ...sitting }, filter)) continue;
          listedSittings++;
          const listed = sittingHands(hands, viewer, sitting.number, filter) ?? [];
          if (listed.length) found.push({ sitting: { ...facts, ...sitting }, hands: listed, tableSessionId, number: sitting.number, endedAt: sitting.endedAt });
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
      return { mode, listedSittings, total, sittings: ordered.length, offset, groups };
    },
  };
}
