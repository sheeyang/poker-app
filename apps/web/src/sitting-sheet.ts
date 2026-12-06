import type { Card, SavedTable, Sitting, SittingHand, Street, TableMode } from '@poker/contracts';
import { chips, actionLabel } from './table-model.js';
import { savedRows, type LiveDetails } from './saved-tables.js';
import { sittingsSearch, type SittingsSearch } from './sitting-filters.js';
import { handsSearch, type HandsSearch } from './hand-filters.js';
import { clockTime, resultLabel, sittingRow, type LedgerRow } from './sittings-ledger.js';
import { summarySearch, withSummaryBreakdown, withSummaryOpen, type SummarySearch } from './sitting-summaries.js';

/**
 * A Sitting's sheet (ADR-0042), pure: the Sitting open beside the ledger, as the page's address holds it, and the rows of
 * its Hands. The address names a Sitting as its table and its number there, `sitting=<tableSessionId>:<number>`, the
 * pair the server's Sitting read takes. Find hands (#143) is `find=hands`; a Sitting opened from it holds both, so "Found
 * hands" can lead back. The hand filters are not the sheet's: they live in the same address beside it.
 */

/** A Sitting as the address and the server name it: its table and its number there, the oldest Sitting 1. */
export interface SittingRef { readonly tableSessionId: string; readonly number: number }
/** What a mode page's address holds of the sheet. */
export type SheetSearch = { sitting?: string; find?: 'hands' };

/** A Sitting as one address parameter. */
export const sittingParam = ({ tableSessionId, number }: SittingRef): string => `${tableSessionId}:${number}`;
const sittingPattern = /^([0-9A-Za-z-]{1,64}):([1-9]\d{0,8})$/;
/** The sheet an address holds: its Sitting when the parameter names one, and Find hands when it says so; otherwise nothing. */
export function sheetOfSearch(search: Readonly<Record<string, unknown>>): SheetSearch {
  const [, tableSessionId] = typeof search.sitting === 'string' ? sittingPattern.exec(search.sitting) ?? [] : [];
  return { ...(search.find === 'hands' ? { find: 'hands' as const } : {}), ...(tableSessionId ? { sitting: search.sitting as string } : {}) };
}
/** Which sheet is open beside the ledger: Find hands, or a Sitting (and whether it was opened from Find hands). */
export type OpenSheet = { readonly kind: 'find' } | { readonly kind: 'sitting'; readonly sitting: SittingRef; readonly fromFind: boolean };
/** The sheet a search holds open, if any. */
export function openedSheet(search: SheetSearch): OpenSheet | undefined {
  const sitting = openedSitting(search);
  return sitting ? { kind: 'sitting', sitting, fromFind: search.find === 'hands' } : search.find === 'hands' ? { kind: 'find' } : undefined;
}
/** The Sitting a search holds open, if any. */
export function openedSitting(search: SheetSearch): SittingRef | undefined {
  const [, tableSessionId, number] = search.sitting ? sittingPattern.exec(search.sitting) ?? [] : [];
  return tableSessionId && number ? { tableSessionId, number: Number(number) } : undefined;
}
/** `search` without Summarize this Sitting and its breakdown, which belong to one Sitting: another Sitting starts without them. */
const closedSittingSummary = <T extends SheetSearch>(search: T): T => withSummaryBreakdown(withSummaryOpen(search, 'sitting', false), 'sitting', undefined);
/**
 * `search` holding `sitting` open in place of whatever sheet it held, or none. A Sitting opened from Find hands
 * (`fromFind`) keeps Find hands in the address, so "Found hands" leads back; any other leaves it behind. Summarize this Sitting stays behind too.
 */
export function withSitting<T extends SheetSearch>(search: T, sitting: SittingRef | undefined, fromFind = false): T {
  const { sitting: _previous, find: _find, ...rest } = closedSittingSummary(search);
  return (sitting ? { ...rest, ...(fromFind ? { find: 'hands' } : {}), sitting: sittingParam(sitting) } : rest) as T;
}
/** `search` holding Find hands open in place of whatever sheet it held; from a Sitting opened from it, "Found hands". */
export function withFindHands<T extends SheetSearch>(search: T): T {
  const { sitting: _previous, find: _find, ...rest } = search;
  return { ...rest, find: 'hands' } as unknown as T;
}
/** A mode page's address, with a Sitting open when given. Colons stay readable. */
export const ledgerPath = (mode: TableMode, sitting?: SittingRef): string => `/${mode}${sitting ? `?sitting=${encodeURIComponent(sittingParam(sitting)).replaceAll('%3A', ':')}` : ''}`;

/**
 * The open Sitting's row of the ledger, which its sheet takes its facts from: the table, the number, when it was played,
 * the blinds, the status and the table action (the latest Sitting only) and the result. Nothing while its table is not
 * among the mode's saved tables, whose list a Sitting waits for.
 */
export function sheetRow(saved: readonly SavedTable[], sitting: Sitting, mode: TableMode, now: number, live?: LiveDetails): Extract<LedgerRow, { row: 'sitting' }> | undefined {
  const table = savedRows(saved, mode, live).find(row => row.kind !== 'unreadable' && row.tableSessionId === sitting.tableSessionId);
  return table && table.kind !== 'unreadable' ? sittingRow(table, sitting, now) : undefined;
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
 * One Hand of the User's review, in a Sitting's sheet or Find hands: always one they were dealt into. It is built around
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
export function decisionButton(decision: SittingHand['decisions'][number], score: number | undefined): DecisionButton {
  return {
    ...scoreOf(score),
    key: decision.decisionId, street: streetName[decision.street], action: actionLabel(decision.action), step: decision.step,
    pot: `${Number(decision.potBigBlinds.toFixed(1))} BB`, boardSeen: boardSeen(decision.street), ...(decision.matches ? {} : { dimmed: true as const }),
  };
}
/** A Hand's row; `score` gives a decision's Decision Score (0 to 1) when a finished summary covers it. */
export function handRow(hand: SittingHand, bigBlind: number, score: (decisionId: string) => number | undefined = () => undefined): HandRow {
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

/** What pages in more Hands says: all that are left; nothing once every Hand of the Sitting is loaded. */
export const moreHands = (total: number, loaded: number): string | undefined => total > loaded ? `Show the remaining ${chips(total - loaded)}` : undefined;

/**
 * The mode pages' search validation, the one both routes declare: the Sitting filters (ADR-0042), the hand filters, the
 * open Sitting and the Score Summaries side by side, each as its own parser reads it, so none strips another and anything
 * else in the address is dropped.
 */
export const modePageSearch = (search: Record<string, unknown>): SittingsSearch & HandsSearch & SheetSearch & SummarySearch => ({ ...sittingsSearch(search), ...handsSearch(search), ...sheetOfSearch(search), ...summarySearch(search) });
