import type { Card, SavedTable, Session, SessionHand, Street, TableMode } from '@poker/contracts';
import { chips, actionLabel } from './table-model.js';
import { savedRows, type LiveDetails } from './saved-tables.js';
import { sessionsSearch, type SessionsSearch } from './session-filters.js';
import { handsSearch, type HandsSearch } from './hand-filters.js';
import { clockTime, resultLabel, sessionRow, type LedgerRow } from './sessions-ledger.js';
import { summarySearch, withSummaryBreakdown, withSummaryOpen, type SummarySearch } from './session-summaries.js';

/**
 * A Session's sheet (ADR-0042), pure: the Session open beside the ledger, as the page's address holds it, and the rows of
 * its Hands. The address names a Session as its table and its number there, `session=<tableId>:<number>`, the
 * pair the server's Session read takes. Find hands (#143) is `find=hands`; a Session opened from it holds both, so "Found
 * hands" can lead back. The hand filters are not the sheet's: they live in the same address beside it.
 */

/** A Session as the address and the server name it: its table and its number there, the oldest Session 1. */
export interface SessionRef { readonly tableId: string; readonly number: number }
/** What a mode page's address holds of the sheet. */
export type SheetSearch = { session?: string; find?: 'hands' };

/** A Session as one address parameter. */
export const sessionParam = ({ tableId, number }: SessionRef): string => `${tableId}:${number}`;
const sessionPattern = /^([0-9A-Za-z-]{1,64}):([1-9]\d{0,8})$/;
/** The sheet an address holds: its Session when the parameter names one, and Find hands when it says so; otherwise nothing. */
export function sheetOfSearch(search: Readonly<Record<string, unknown>>): SheetSearch {
  const [, tableId] = typeof search.session === 'string' ? sessionPattern.exec(search.session) ?? [] : [];
  return { ...(search.find === 'hands' ? { find: 'hands' as const } : {}), ...(tableId ? { session: search.session as string } : {}) };
}
/** Which sheet is open beside the ledger: Find hands, or a Session (and whether it was opened from Find hands). */
export type OpenSheet = { readonly kind: 'find' } | { readonly kind: 'session'; readonly session: SessionRef; readonly fromFind: boolean };
/** The sheet a search holds open, if any. */
export function openedSheet(search: SheetSearch): OpenSheet | undefined {
  const session = openedSession(search);
  return session ? { kind: 'session', session, fromFind: search.find === 'hands' } : search.find === 'hands' ? { kind: 'find' } : undefined;
}
/** The Session a search holds open, if any. */
export function openedSession(search: SheetSearch): SessionRef | undefined {
  const [, tableId, number] = search.session ? sessionPattern.exec(search.session) ?? [] : [];
  return tableId && number ? { tableId, number: Number(number) } : undefined;
}
/** `search` without Summarize this Session and its breakdown, which belong to one Session: another Session starts without them. */
const closedSessionSummary = <T extends SheetSearch>(search: T): T => withSummaryBreakdown(withSummaryOpen(search, 'session', false), 'session', undefined);
/**
 * `search` holding `session` open in place of whatever sheet it held, or none. A Session opened from Find hands
 * (`fromFind`) keeps Find hands in the address, so "Found hands" leads back; any other leaves it behind. Summarize this Session stays behind too.
 */
export function withSession<T extends SheetSearch>(search: T, session: SessionRef | undefined, fromFind = false): T {
  const { session: _previous, find: _find, ...rest } = closedSessionSummary(search);
  return (session ? { ...rest, ...(fromFind ? { find: 'hands' } : {}), session: sessionParam(session) } : rest) as T;
}
/** `search` holding Find hands open in place of whatever sheet it held; from a Session opened from it, "Found hands". */
export function withFindHands<T extends SheetSearch>(search: T): T {
  const { session: _previous, find: _find, ...rest } = search;
  return { ...rest, find: 'hands' } as unknown as T;
}
/** A mode page's address, with a Session open when given. Colons stay readable. */
export const ledgerPath = (mode: TableMode, session?: SessionRef): string => `/${mode}${session ? `?session=${encodeURIComponent(sessionParam(session)).replaceAll('%3A', ':')}` : ''}`;

/**
 * The open Session's row of the ledger, which its sheet takes its facts from: the table, the number, when it was played,
 * the blinds, the status and the table action (the latest Session only) and the result. Nothing while its table is not
 * among the mode's saved tables, whose list a Session waits for.
 */
export function sheetRow(saved: readonly SavedTable[], session: Session, mode: TableMode, now: number, live?: LiveDetails): Extract<LedgerRow, { row: 'session' }> | undefined {
  const table = savedRows(saved, mode, live).find(row => row.kind !== 'unreadable' && row.tableId === session.tableId);
  return table && table.kind !== 'unreadable' ? sessionRow(table, session, now) : undefined;
}

const streetName: Readonly<Record<Street, string>> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River' };
const boardAtStreet: Readonly<Record<Street, number>> = { preflop: 0, flop: 3, turn: 4, river: 5 };
/** How many board cards were out when a decision was taken on `street`. */
export const boardSeen = (street: Street): number => boardAtStreet[street];

/**
 * One of the User's decisions as their review lists it, a link that opens the Replay of its Hand at `step`: the street,
 * the action, the pot it faced and, once a finished summary covers it, its Decision Score.
 */
export interface DecisionButton {
  readonly key: string;
  /** "Preflop", "Flop", "Turn", "River". */
  readonly street: string;
  /** "Raise-to 60". */
  readonly action: string;
  readonly step: string;
  /** The pot it faced in big blinds, "18.5 BB". */
  readonly pot: string;
  /** How many of the Hand's board cards were out; the rest were still to come at this decision. */
  readonly boardSeen: number;
  /** Its Decision Score out of 100, "92", once a summary covering it has finished; `scoreLabel` says it in words. */
  readonly score?: string;
  readonly scoreLabel?: string;
  /** Only when the hand filters are set and this decision does not pass them: it shows dimmed in a Hand that does. */
  readonly dimmed?: true;
}
/**
 * One Hand of the User's review, in a Session's sheet or Find hands: always one they were dealt into. It is built around
 * their decisions, with their cards and the board each was taken against; who won is Table History's. Opening it, or one
 * of its decisions, is the Replay of `handId` in the table's Table History.
 */
export interface HandRow {
  readonly key: string;
  readonly handId: string;
  /** "Hand 12": the table-wide number. */
  readonly label: string;
  /** When it completed, "19:07". */
  readonly time: string;
  readonly position: string;
  readonly holeCards: readonly Card[];
  /** The final board. */
  readonly board: readonly Card[];
  readonly decisions: readonly DecisionButton[];
  /** Only a Hand with no decision of the User's: a walk. */
  readonly noDecision?: 'No decision';
  /** The net result in big blinds at the table's big blind, signed and styled alike up or down. */
  readonly result: string;
}
/**
 * One of the User's decisions as a link into the Replay at its step; `score` is its Decision Score (0 to 1) once a
 * finished summary covers it, and `dimmed` says the hand filters pass the Hand but not this decision.
 */
export function decisionButton(decision: SessionHand['decisions'][number], score: number | undefined): DecisionButton {
  return {
    ...scoreOf(score),
    key: decision.decisionId, street: streetName[decision.street], action: actionLabel(decision.action), step: decision.step,
    pot: `${Number(decision.potBigBlinds.toFixed(1))} BB`, boardSeen: boardSeen(decision.street), ...(decision.matches ? {} : { dimmed: true as const }),
  };
}
/** A Hand's row; `score` gives a decision's Decision Score (0 to 1) when a finished summary covers it. */
export function handRow(hand: SessionHand, bigBlind: number, score: (decisionId: string) => number | undefined = () => undefined): HandRow {
  return {
    key: hand.handId, handId: hand.handId, label: `Hand ${hand.handNumber}`, time: clockTime(new Date(hand.completedAt)), position: hand.position,
    holeCards: hand.holeCards, board: hand.board,
    decisions: hand.decisions.map(decision => decisionButton(decision, score(decision.decisionId))),
    ...(hand.decisions.length === 0 ? { noDecision: 'No decision' as const } : {}),
    result: resultLabel(hand.net, bigBlind),
  };
}

const scoreOf = (score: number | undefined) => {
  if (score === undefined) return {};
  const shown = String(Math.round(score * 100));
  return { score: shown, scoreLabel: `Decision Score ${shown} out of 100` };
};

/** What pages in more Hands says: all that are left; nothing once every Hand of the Session is loaded. */
export const moreHands = (total: number, loaded: number): string | undefined => total > loaded ? `Show the remaining ${chips(total - loaded)}` : undefined;

/**
 * The mode pages' search validation, the one both routes declare: the Session filters (ADR-0042), the hand filters, the
 * open Session and the Score Summaries side by side, each as its own parser reads it, so none strips another and anything
 * else in the address is dropped.
 */
export const modePageSearch = (search: Record<string, unknown>): SessionsSearch & HandsSearch & SheetSearch & SummarySearch => ({ ...sessionsSearch(search), ...handsSearch(search), ...sheetOfSearch(search), ...summarySearch(search) });
