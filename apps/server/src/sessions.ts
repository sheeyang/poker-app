import type { FoundHands, FoundSessionHands, HistoryFilter, Session, SessionHands, Sessions, TableMode } from '@poker/contracts';
import { newestSessionsFirst, sessionAdmitted, sessionHands, tableSessions } from '@poker/research';
import { completedHands, historyViewer, seatsAndStakes, type ReadableTable } from './readable-table.js';
import { scoreAnalysisOf, type ScoreGate } from './score-gate.js';
import { admittedSessions, readableTablesOf, type TableSources } from './session-tables.js';

/** What the Sessions read uses: the User's tables of one mode, how a User may read one, and the score gate. */
export interface SessionsSources extends TableSources {
  /** How the reads apply a score range: only once every analysis it waits on has succeeded. */
  scoreGate: Pick<ScoreGate, 'gate'>;
}
/** Which items of the whole list to return. */
export interface SessionsPage { readonly limit: number; readonly offset: number }

/**
 * The Sessions of one mode for a User (ADR-0042): at every table of that mode they have ever been a Participant at, a
 * table they left and a Closed Table included, their Hands grouped into Sessions by Research (`tableSessions`), newest
 * first. Each table is read through `readableTable`, the one rule for reading a table's history, so nothing is loaded.
 * A saved table whose record cannot be restored adds no Session: the saved-tables list shows it as unreadable. Both
 * reads apply their hand filters through the score gate, so a score range narrows them only once decided.
 */
export function createSessions(sources: SessionsSources) {
  const { readableTable, scoreGate } = sources;
  /** Every table of the mode the User may read. */
  const readableTables = async (userId: string, mode: TableMode): Promise<ReadableTable[]> => {
    const tables: ReadableTable[] = [];
    for await (const table of readableTablesOf(sources, userId, mode)) tables.push(table);
    return tables;
  };
  const factsOf = (table: ReadableTable) => ({ tableId: historyViewer(table).tableId, mode: table.aggregate.mode, ...seatsAndStakes(table.aggregate) });
  return {
    async readSessions(userId: string, mode: TableMode, { limit, offset }: SessionsPage, filter: HistoryFilter = {}): Promise<Sessions> {
      const tables = await readableTables(userId, mode);
      // A score range waits on the decisions of the Sessions the Session filters list, the other hand filters admit.
      const gated = await scoreGate.gate(userId, filter, tables.map(table => ({
        table, sessions: () => admittedSessions(table, filter).map(session => session.number),
      })));
      const sessions: Session[] = newestSessionsFirst(tables.flatMap(table => {
        const facts = factsOf(table);
        return tableSessions(completedHands(table), historyViewer(table), filter, gated.scoresAt(facts.tableId)).map(session => ({ ...facts, ...session }));
      }));
      // The Session filters choose what is listed; the tables on offer are every table with a Session. The hand filters only count.
      const listed = sessions.filter(session => sessionAdmitted(session, filter));
      return {
        mode, total: listed.length, hands: listed.reduce((hands, session) => hands + session.handCount, 0), matchingHands: listed.reduce((hands, session) => hands + session.matchingHandCount, 0),
        offset, sessions: listed.slice(offset, offset + limit), tableIds: [...new Set(sessions.map(session => session.tableId))],
        ...scoreAnalysisOf(gated),
      };
    },
    /**
     * One of the User's Sessions and a page of its Hands, newest first. The table is read through `readableTable`, so only
     * someone who has been a Participant there reads it, and only their own Hands; undefined when the table or the
     * Session is not the User's to read.
     */
    async readSessionHands(userId: string, tableId: string, number: number, { limit, offset }: SessionsPage, filter: HistoryFilter = {}): Promise<SessionHands | undefined> {
      const table = await readableTable(tableId, userId);
      if (!table) return undefined;
      const hands = completedHands(table), viewer = historyViewer(table);
      if (!sessionHands(hands, viewer, number)) return undefined;
      // A score range waits on this Session's decisions the other hand filters admit.
      const gated = await scoreGate.gate(userId, filter, [{ table, sessions: () => [number] }]);
      const scores = gated.scoresAt(tableId);
      const session = tableSessions(hands, viewer, filter, scores).find(candidate => candidate.number === number)!;
      const listed = sessionHands(hands, viewer, number, filter, scores)!;
      return {
        session: { ...factsOf(table), ...session }, total: listed.length, offset, hands: listed.slice(offset, offset + limit),
        ...scoreAnalysisOf(gated),
      };
    },
    /**
     * Find hands: the Hands of every Session `readSessions` lists under the same Session filters, newest first, grouped
     * under their Sessions, a page of Hands (not Sessions). A Session's Hands are `sessionHands`', so the hand filters
     * apply exactly as they do in a Session's own sheet.
     */
    async readFoundHands(userId: string, mode: TableMode, { limit, offset }: SessionsPage, filter: HistoryFilter = {}): Promise<FoundHands> {
      const tables = await readableTables(userId, mode);
      // The Sessions the Session filters list; a score range waits on the decisions of those, the other hand filters admit.
      const gated = await scoreGate.gate(userId, filter, tables.map(table => ({ table, sessions: () => admittedSessions(table, filter).map(session => session.number) })));
      const found: (FoundSessionHands & Pick<Session, 'tableId' | 'number' | 'endedAt'>)[] = [];
      let listedSessions = 0;
      for (const table of tables) {
        const hands = completedHands(table), viewer = historyViewer(table), facts = factsOf(table), scores = gated.scoresAt(facts.tableId);
        for (const session of tableSessions(hands, viewer, filter, scores)) {
          if (!sessionAdmitted({ tableId: facts.tableId, ...session }, filter)) continue;
          listedSessions++;
          const listed = sessionHands(hands, viewer, session.number, filter, scores) ?? [];
          if (listed.length) found.push({ session: { ...facts, ...session }, hands: listed, tableId: facts.tableId, number: session.number, endedAt: session.endedAt });
        }
      }
      const ordered = newestSessionsFirst(found);
      const total = ordered.reduce((count, group) => count + group.hands.length, 0);
      const groups: FoundSessionHands[] = [];
      let before = 0, room = limit;
      for (const { session, hands } of ordered) {
        const from = Math.max(0, offset - before), page = hands.slice(from, from + room);
        before += hands.length;
        if (page.length) { groups.push({ session, hands: page }); room -= page.length; }
        if (room === 0) break;
      }
      return { mode, listedSessions, total, sessions: ordered.length, offset, groups, ...scoreAnalysisOf(gated) };
    },
  };
}
