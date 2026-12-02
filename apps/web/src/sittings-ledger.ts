import type { SavedTable, Sitting, Sittings, TableMode } from '@poker/contracts';
import { chips } from './table-model.js';
import { savedRows, type LiveDetails, type SavedRow } from './saved-tables.js';

/** A readable saved table, as its ledger rows describe it. */
type TableRow = Exclude<SavedRow, { kind: 'unreadable' }>;
/** The Current Table's live details, as its saved-tables row holds them. */
type Live = Pick<LiveDetails, 'handInProgress' | 'stack'>;
/** What a table's rows say of it, and what clicking them does: everything but its status and live details. */
type TableFacts = Pick<TableRow, 'kind' | 'tableSessionId' | 'seatCount' | 'name' | 'blinds' | 'ante' | 'action' | 'history'>;
/** The Played column: the day, and the span with its length, which trails off rather than running into the next column. */
export interface PlayedLabel { readonly day: string; readonly span: string }

/**
 * One row of a mode's ledger (ADR-0042). A Sitting's row describes its table and the Sitting; only the table's latest
 * Sitting carries the table's status (and, at the Current Table, its live details), and its action always shows. An
 * earlier Sitting's row opens the same table, but its action shows only while the row is hovered or focused. A table
 * with no Hands yet has one row of its own, and so does a saved table that could not be read.
 */
export type LedgerRow =
  | { readonly row: 'unreadable'; readonly key: string; readonly tableSessionId: string }
  | TableFacts & { readonly row: 'no-hands'; readonly key: string; readonly status: string; readonly live?: Live; readonly label: string }
  | TableFacts & {
    readonly row: 'sitting';
    readonly key: string;
    /** Its number at its table, the oldest Sitting there 1. */
    readonly number: number;
    /** "Sitting n": its number at its table, oldest first. */
    readonly sitting: string;
    readonly latest: boolean;
    /** Only on the table's latest Sitting. */
    readonly status?: string;
    /** Only on the Current Table's latest Sitting, and only while its live copy is loaded. */
    readonly live?: Live;
    readonly actionShows: 'always' | 'on-hover-or-focus';
    /** What the row's link says to assistive technology: where it goes, and which Sitting it is. */
    readonly label: string;
    readonly played: PlayedLabel;
    /** Its Hands: "14", or "3 / 14" while the hand filters admit fewer than every one. */
    readonly hands: string;
    /** Only while the hand filters admit none of its Hands: the row is dimmed, not hidden. */
    readonly noMatch?: true;
    readonly result: string;
  };

const tableFacts = ({ kind, tableSessionId, seatCount, name, blinds, ante, action, history }: TableRow): TableFacts =>
  ({ kind, tableSessionId, seatCount, name, blinds, ...(ante !== undefined ? { ante } : {}), action, history });
const shown = (row: TableRow) => ({ status: row.status, ...(row.kind !== 'closed' && row.live ? { live: row.live } : {}) });

/**
 * The rows of one mode's ledger, in the order to show them: the tables with no Hands yet (most recently opened first),
 * then saved tables that could not be read, then the Sittings loaded so far, in the server's order (newest first). The
 * Sittings name every table that has one (`tableSessionIds`), so a table whose Sittings are on a later page is never
 * taken for one with no Hands. A Closed Table with no Hands has nothing to open, and is left out. A Sitting at a table
 * the saved-tables list does not yet hold waits for it. While a Sitting filter is set (`filtered`), tables with no Hands drop out.
 */
export function ledgerRows(saved: readonly SavedTable[], sittings: Sittings, mode: TableMode, now: number, live?: LiveDetails, filtered = false): LedgerRow[] {
  const tables = savedRows(saved, mode, live);
  const played = new Set(sittings.tableSessionIds);
  const readable = new Map(tables.flatMap(row => row.kind === 'unreadable' ? [] : [[row.tableSessionId, row] as const]));
  const unplayed = tables.flatMap((row): LedgerRow[] => filtered || row.kind === 'unreadable' || row.kind === 'closed' || played.has(row.tableSessionId) ? []
    : [{ row: 'no-hands', key: row.tableSessionId, ...tableFacts(row), ...shown(row), label: `${row.action}: ${row.name}, ${row.blinds} blinds, no hands yet` }]);
  const unreadable = tables.flatMap((row): LedgerRow[] => row.kind === 'unreadable' ? [{ row: 'unreadable', key: row.tableSessionId, tableSessionId: row.tableSessionId }] : []);
  const listed = sittings.sittings.flatMap((sitting): LedgerRow[] => {
    const table = readable.get(sitting.tableSessionId);
    return table ? [sittingRow(table, sitting, now)] : [];
  });
  return [...unplayed, ...unreadable, ...listed];
}

/** A Sitting's own row of the ledger, at its table's row: the sheet describes the Sitting the same way. */
export function sittingRow(table: TableRow, sitting: Sitting, now: number): Extract<LedgerRow, { row: 'sitting' }> {
  const name = `Sitting ${sitting.number}`;
  return {
    row: 'sitting', key: `${sitting.tableSessionId}/${sitting.number}`, number: sitting.number, ...tableFacts(table), sitting: name, latest: sitting.latest,
    ...(sitting.latest ? shown(table) : {}), actionShows: sitting.latest ? 'always' : 'on-hover-or-focus',
    label: `${table.action}: ${table.name}, ${name}, ${table.blinds} blinds${table.kind === 'closed' ? ', closed' : ''}`,
    played: playedLabel(sitting.startedAt, sitting.endedAt, now),
    hands: sitting.matchingHandCount < sitting.handCount ? `${chips(sitting.matchingHandCount)} / ${chips(sitting.handCount)}` : chips(sitting.handCount),
    ...(sitting.matchingHandCount === 0 ? { noMatch: true as const } : {}),
    result: resultLabel(sitting.net, sitting.stakes.bigBlind),
  };
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A time of day as HH:MM, by the browser's clock. */
export const clockTime = (at: Date) => `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
const dayOf = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
function dayLabel(at: Date, today: Date): string {
  const days = Math.round((dayOf(today) - dayOf(at)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return `${weekdays[at.getDay()]} ${at.getDate()} ${months[at.getMonth()]}${at.getFullYear() === today.getFullYear() ? '' : ` ${at.getFullYear()}`}`;
}
function lengthLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
/**
 * The Played column of a Sitting, by the browser's clock: the day it started, then the span from its first completed Hand
 * to its last and how long that was. A Sitting still being played runs to its last completed Hand. One whose Hands all
 * completed within the same minute shows that time alone.
 */
export function playedLabel(startedAt: number, endedAt: number, now: number): PlayedLabel {
  const start = new Date(startedAt), end = new Date(endedAt);
  const minutes = Math.floor((endedAt - startedAt) / 60_000);
  const day = dayLabel(start, new Date(now));
  if (clockTime(start) === clockTime(end) && minutes < 1) return { day, span: clockTime(start) };
  return { day, span: `${clockTime(start)}–${clockTime(end)} · ${lengthLabel(Math.max(1, minutes))}` };
}

/**
 * A net result in big blinds at the table's big blind, to one decimal place and signed, a true minus sign below zero.
 * It reads the same whether up or down: no colour and no word judges it.
 */
export function resultLabel(net: number, bigBlind: number): string {
  const rounded = Math.round((net / bigBlind) * 10) / 10;
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${bigBlindsLabel(net, bigBlind)}`;
}

/** An amount of chips in big blinds at the table's big blind, to one decimal place and unsigned: "7.5 BB". */
export function bigBlindsLabel(amount: number, bigBlind: number): string {
  const rounded = Math.round((amount / bigBlind) * 10) / 10;
  return `${new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(Math.abs(rounded))} BB`;
}

/** The pages of Sittings loaded so far, oldest page first, as one list: the newest page says how many there are and which tables have any. */
export function joinedPages(pages: readonly Sittings[]): Sittings {
  const last = pages.at(-1)!;
  return { ...last, offset: pages[0]?.offset ?? 0, sittings: pages.flatMap(page => page.sittings) };
}
