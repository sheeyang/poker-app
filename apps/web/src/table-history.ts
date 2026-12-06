import type { Card, ObservableTableSession, ScoreSummary, TableHistory, TableHistoryHand, TableHistoryOutcome, TableHistorySitting } from '@poker/contracts';
import { actionWindowOpen, deadlineCountdown } from './presentation.js';
import { chips } from './table-model.js';
import { tablePath } from './table-address.js';
import { bigBlindsLabel, clockTime, playedLabel, resultLabel as netLabel, type PlayedLabel } from './sittings-ledger.js';
import type { Followed } from './request-progress.js';

/**
 * One completed Hand as a row of the Table History ledger, which tells what happened at the table: its number, time and
 * the viewer's Position; their cards beside the board; who won with the cards a showdown revealed; and their own result.
 * The viewer's decisions are not listed here: reviewing them is a Sitting's (its sheet and Find hands). Pure: the server
 * alone decides what each viewer may see.
 */
export interface HandRow {
  readonly key: string;
  readonly handId: string;
  /** "Hand 12": the table-wide number. */
  readonly label: string;
  /** When it completed, "19:07". */
  readonly time: string;
  /** The viewer's Position; absent in a Watched Hand. */
  readonly position?: string;
  /** The viewer's own hole cards; absent in a Watched Hand. */
  readonly holeCards?: readonly Card[];
  /** The final board; absent while it is held back until the replay's result step. */
  readonly board?: readonly Card[];
  /** The net result in big blinds at the table's big blind, signed and styled alike up or down; absent in a Watched Hand. */
  readonly result?: string;
  readonly handNumber: number;
  readonly completedAt: number;
  /** The viewer was dealt in; otherwise it is a Watched Hand. */
  readonly dealtIn: boolean;
  /** The viewer's Sitting the Hand belongs to; absent in a Watched Hand. */
  readonly sitting?: number;
  /**
   * The Hand is being replayed and has not reached its result step: its row then gives only its number, time, the viewer's
   * Position and their own hole cards, which the replay shows from its first step, so the ledger never shows what the
   * replay has not yet reached (Story 21). It has no board, winners, shown cards, ending or result.
   */
  readonly concealed: boolean;
  /** Each winner, the viewer as "You", with their share of the payouts in big blinds ("7.5 BB") and the cards a showdown revealed of theirs. */
  readonly winners: readonly { readonly participantId: string; readonly name: string; readonly amount: string; readonly cards?: readonly Card[] }[];
  /** Everyone else, not the viewer and not a winner, whose hole cards a showdown revealed, in seat order. */
  readonly alsoShown: readonly { readonly participantId: string; readonly name: string; readonly cards: readonly Card[] }[];
  readonly ending: 'Showdown' | 'No showdown' | undefined;
}

/** "Nov 22, 2:05 PM" in the viewer's zone (or `zone`). */
export function completedLabel(at: number, zone?: string): string {
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(at);
}

/** "You won 70 · Rex won 70": each winner's share of the payouts, named by `nameOf`. */
export function resultLabel(payouts: TableHistoryOutcome['payouts'], nameOf: (participantId: string) => string): string {
  const won = new Map<string, number>();
  for (const payout of payouts) won.set(payout.participantId, (won.get(payout.participantId) ?? 0) + payout.amount);
  return [...won].map(([participantId, amount]) => `${nameOf(participantId)} won ${chips(amount)}`).join(' · ');
}

/**
 * The Hands of a Table History as ledger rows, newest first, amounts in big blinds at `bigBlind`. `concealed` names the
 * Hand being replayed whose result step has not been reached: its row shows only its number, time, the viewer's Position
 * and own cards, with no board, winners, shown cards or result. Every other row is unchanged.
 */
export function handRows(hands: readonly TableHistoryHand[], viewerParticipantId: string, bigBlind: number, concealed?: string): HandRow[] {
  return [...hands].sort((a, b) => b.handNumber - a.handNumber).map(hand => {
    const name = (participantId: string) => participantId === viewerParticipantId ? 'You' : hand.dealtIn.find(dealt => dealt.participantId === participantId)?.name ?? '';
    const hidden = hand.handId === concealed;
    const won = new Map<string, number>();
    for (const payout of hand.payouts) won.set(payout.participantId, (won.get(payout.participantId) ?? 0) + payout.amount);
    // Cards a showdown revealed: the viewer's own are their hole cards, never "shown".
    const shownCards = (participantId: string) => participantId === viewerParticipantId ? undefined : hand.dealtIn.find(dealt => dealt.participantId === participantId)?.holeCards;
    const holeCards = hand.dealtIn.find(dealt => dealt.participantId === viewerParticipantId)?.holeCards;
    return {
      key: hand.handId, handId: hand.handId, handNumber: hand.handNumber, label: `Hand ${hand.handNumber}`, completedAt: hand.completedAt, time: clockTime(new Date(hand.completedAt)),
      dealtIn: hand.viewerDealtIn, concealed: hidden,
      ...(hand.position ? { position: hand.position } : {}), ...(holeCards ? { holeCards } : {}), ...(hand.sitting ? { sitting: hand.sitting } : {}),
      ...(hidden ? {} : { board: hand.board }),
      winners: hidden ? [] : [...won].map(([participantId, amount]) => {
        const cards = shownCards(participantId);
        return { participantId, name: name(participantId), amount: bigBlindsLabel(amount, bigBlind), ...(cards ? { cards } : {}) };
      }),
      alsoShown: hidden ? [] : hand.dealtIn.flatMap(dealt => !won.has(dealt.participantId) && dealt.participantId !== viewerParticipantId && dealt.holeCards ? [{ participantId: dealt.participantId, name: dealt.name, cards: dealt.holeCards }] : []),
      ending: hidden ? undefined : hand.showdown ? 'Showdown' : 'No showdown',
      ...(hidden || hand.viewerNet === undefined ? {} : { result: netLabel(hand.viewerNet, bigBlind) }),
    };
  });
}

/** Which Hands the ledger lists: every one, or only those the viewer was dealt into. */
export type HandScope = 'all' | 'dealt-in';

/**
 * The rows the ledger lists under `scope`. The Hand open in the replay always stays, so choosing "Dealt in" never closes a
 * Watched Hand.
 */
export function scopedRows(rows: readonly HandRow[], scope: HandScope, open: string | undefined): readonly HandRow[] {
  return scope === 'all' ? rows : rows.filter(row => row.dealtIn || row.key === open);
}

/**
 * A run of the ledger's Hands under one divider. A Sitting's group holds every Hand completed within its span, Watched
 * Hands included, though its count and result are the Sitting's own (`TableHistorySitting`), as the Sittings ledger
 * counts them. A Watched group holds a run of Watched Hands outside every Sitting, counted as listed.
 */
export type HistoryGroup =
  | { readonly kind: 'sitting'; readonly key: string; readonly number: number; readonly played: PlayedLabel; readonly hands: string; readonly result: string; readonly rows: readonly HandRow[] }
  | { readonly kind: 'watched'; readonly key: string; readonly played: PlayedLabel; readonly hands: string; readonly rows: readonly HandRow[] };

const handCount = (count: number) => `${chips(count)} ${count === 1 ? 'hand' : 'hands'}`;
/**
 * The ledger's rows (newest first) under their dividers: each run of consecutive rows that belong together. A Hand of the
 * viewer's belongs to its Sitting; a Watched Hand to the Sitting whose span it completed within, and otherwise to a Watched
 * group with the Watched Hands around it. The days and times are by the browser's clock, as of `now`.
 */
export function historyGroups(rows: readonly HandRow[], sittings: readonly TableHistorySitting[], bigBlind: number, now: number): HistoryGroup[] {
  const groups: { readonly sitting: TableHistorySitting | undefined; readonly rows: HandRow[] }[] = [];
  for (const row of rows) {
    const sitting = row.sitting !== undefined ? sittings.find(each => each.number === row.sitting)
      : sittings.find(each => each.startedAt <= row.completedAt && row.completedAt <= each.endedAt);
    const last = groups.at(-1);
    if (last && last.sitting === sitting) last.rows.push(row);
    else groups.push({ sitting, rows: [row] });
  }
  return groups.map(({ sitting, rows: grouped }): HistoryGroup => sitting
    ? { kind: 'sitting', key: `sitting-${sitting.number}`, number: sitting.number, played: playedLabel(sitting.startedAt, sitting.endedAt, now), hands: handCount(sitting.handCount), result: netLabel(sitting.net, bigBlind), rows: grouped }
    : { kind: 'watched', key: `watched-${grouped[0]!.key}`, played: playedLabel(grouped.at(-1)!.completedAt, grouped[0]!.completedAt, now), hands: handCount(grouped.length), rows: grouped });
}

/** How many Hands the ledger draws at a time. */
export const historyPageSize = 50;

/**
 * The rows the ledger draws: the newest `shown` of `rows`, and always as far back as the open Hand, so a Hand opened from
 * an address or by previous and next Hand is never off the page. `earlier` says how many more "Show earlier hands" draws
 * next, none once every row is drawn.
 */
export function pagedRows(rows: readonly HandRow[], shown: number, open: string | undefined): { readonly rows: readonly HandRow[]; readonly earlier: number } {
  const count = Math.max(shown, rows.findIndex(row => row.key === open) + 1);
  return { rows: rows.slice(0, count), earlier: Math.min(historyPageSize, Math.max(0, rows.length - count)) };
}

/**
 * The Hands before and after the open one, in the order they were played, among the rows the ledger lists: where previous
 * and next Hand go. None past either end, and none when no Hand is open or the ledger does not list it.
 */
export function neighbourHands(rows: readonly HandRow[], open: string | undefined): { readonly previous?: HandRow; readonly next?: HandRow } {
  const at = rows.findIndex(row => row.key === open);
  if (at < 0) return {};
  // The ledger lists the newest first: the previous Hand is the row below, the next the row above.
  return { ...(rows[at + 1] ? { previous: rows[at + 1] } : {}), ...(at > 0 ? { next: rows[at - 1] } : {}) };
}

/**
 * Why the viewer of a Table History cannot play at its table, if they cannot: they are a former Participant, or it is a
 * Closed Table, which nobody can join or play at again (ADR-0041). Either way they still read every Hand.
 */
export function historyStanding(history: TableHistory): { readonly kind: 'left' | 'closed'; readonly title: string; readonly detail: string } | undefined {
  if (history.closed) return { kind: 'closed', title: 'This table is closed.', detail: 'Nobody can join or play here again. Its hands stay here for everyone who played.' };
  if (history.left) return { kind: 'left', title: 'You’re no longer at this table.', detail: 'Every hand stays here for you, including hands played after you left. Its Join Link returns you to play.' };
  return undefined;
}

/**
 * The bar that follows a viewer through Table History while they are seated: it appears whenever their Action Window
 * opens, names the way back to the table, and carries the seconds left to their Action Deadline, which never pauses.
 * Undefined while it is not their turn.
 */
export function returnBar(table: ObservableTableSession, serverNow: number): { readonly href: string; readonly countdown?: number } | undefined {
  const seated = table.view.state.participants.some(participant => participant.participantId === table.viewerParticipantId && participant.seat !== null);
  if (!seated || !actionWindowOpen(table, table.viewerParticipantId, serverNow)) return undefined;
  const countdown = deadlineCountdown(table, serverNow);
  return { href: tablePath(table.mode, table.tableSessionId), ...(countdown !== undefined ? { countdown } : {}) };
}

/**
 * A table's Score Summary (a Hand's, the Session's, or Table History's) as the Trainer follows it on the user channel:
 * Analyzing with its count until it is complete, empty or in Error, which only a Retry moves on from.
 */
export const followedTableSummary: Followed<ScoreSummary> = {
  resource: 'summary',
  pending: summary => summary.status === 'pending',
  settled: summary => summary.status !== 'pending',
  count: summary => summary.progress,
  withCount: (summary, progress) => ({ ...summary, progress }),
};
