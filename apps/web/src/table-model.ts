import type { ConcreteAction, LegalAction, ObservableCashGameState, ObservableTableSession, ParticipantBinding, TableMode } from '@poker/contracts';

export const chips = (value: number) => new Intl.NumberFormat('en').format(value);
/** A count with its noun: "1 hand", "12 hands" (`one` is the singular), the count grouped as `chips` does. */
export const plural = (count: number, one: string) => `${chips(count)} ${count === 1 ? one : one + 's'}`;
export const actionLabel = (action: ConcreteAction) => action.type === 'bet' ? 'Bet-to ' + chips(action.betTo) : action.type === 'raise' ? 'Raise-to ' + chips(action.raiseTo) : action.type[0]!.toUpperCase() + action.type.slice(1);
export const potTotal = (state: ObservableCashGameState) => state.status === 'active-hand' ? state.participants.reduce((total, p) => total + (p.contribution ?? 0), 0) : state.pots.reduce((total, p) => total + p.amount, 0);
/** A table's format by its seat count, by its Seat count. */
export const tableFormat = (seatCount: number) => seatCount === 2 ? 'Heads-up' : seatCount === 6 ? '6-max' : seatCount === 9 ? 'Full ring' : `${seatCount}-max`;
/** The game a table plays by its format: "6-max Hold’em". */
export const gameLabel = (seatCount: number) => `${tableFormat(seatCount)} Hold’em`;
/** A table's blinds: "10 / 20". */
export const blindsLabel = (smallBlind: number, bigBlind: number) => `${chips(smallBlind)} / ${chips(bigBlind)}`;
/** A table by its format and stakes, "6-max Hold’em · 10 / 20": the one way the app names a table by what it plays. */
export const formatAndStakes = (seatCount: number, smallBlind: number, bigBlind: number) => `${gameLabel(seatCount)} · ${blindsLabel(smallBlind, bigBlind)}`;
export const modeLabel = (mode: TableMode) => mode === 'online' ? 'Online' : 'Practice';
/** The viewer is "You"; everyone else appears under the name they joined with. */
export const participantName = (table: ObservableTableSession, binding: ParticipantBinding) => binding.participantId === table.viewerParticipantId ? 'You' : binding.name;
/** Whether the viewer may manage this Participant: themselves, and at a table they own, its Bots. Never another player. */
export const canManage = (table: ObservableTableSession, binding: ParticipantBinding) =>
  binding.participantId === table.viewerParticipantId || table.viewerParticipantId === table.ownerParticipantId && binding.controller.kind === 'bot';
export type SizedAction = Extract<LegalAction, { minimum: number }>;
/** Presets are total street commitments and are always bounded by authoritative legality. */
export function presetTotal(action: SizedAction, pot: number, call: number, wager: number, fraction: number) {
  return Math.min(action.maximum, Math.max(action.minimum, Math.round(wager + call + (pot + call) * fraction)));
}
export function seatPosition(index: number, count: number) {
  const angle = Math.PI / 2 + index * Math.PI * 2 / count;
  return { left: `${50 + 39 * Math.cos(angle)}%`, top: `${50 + 39 * Math.sin(angle)}%` };
}
