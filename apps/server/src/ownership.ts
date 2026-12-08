import type { OwnerSuccession } from '@poker/contracts';
import { playerBindings, type PersistedPlayerBinding, type PersistedTable } from './aggregate.js';
import { closedTable } from './closing.js';

/**
 * Table Ownership of an Online Table passes when its owner leaves (ADR-0034): to the player who joined
 * earliest among those still at the table, watchers included. A Bot never owns a table. With no other player there,
 * the table closes.
 *
 * Join order is the record's own: every join of an Online Table, the owner's at creation included, is a `join-table`
 * command in its poker record, and a User who left and returned joined again with a new one. So the order is that of
 * each Participant's latest `join-table` command, and nothing else needs storing.
 */
function joinOrder(aggregate: PersistedTable): ReadonlyMap<string, number> {
  const order = new Map<string, number>();
  aggregate.pokerRecord.commands.forEach((command, index) => { if (command.type === 'join-table') order.set(command.participantId, index); });
  return order;
}

/**
 * The joined players other than the owner, earliest-joined first, leaving out `excluded`. A player with no join
 * command, which an Online Table never has, sorts last.
 */
function successors(aggregate: PersistedTable, excluded: ReadonlySet<string> = new Set()): PersistedPlayerBinding[] {
  const order = joinOrder(aggregate);
  const at = (binding: PersistedPlayerBinding) => order.get(binding.participantId) ?? Number.MAX_SAFE_INTEGER;
  return playerBindings(aggregate)
    .filter(binding => binding.membership === 'joined' && binding.userId !== aggregate.ownerUserId && !excluded.has(binding.participantId))
    .sort((a, b) => at(a) - at(b));
}

/**
 * The next aggregate of a transition, with ownership settled: if the owner's membership ended in it, ownership passes
 * to the earliest-joined player still at the table, or, with nobody to take it, the table closes in the same transition
 * (and the same table revision). Otherwise it is returned unchanged. Practice Tables are never left.
 */
export function withOwnershipSettled(next: PersistedTable): PersistedTable {
  if (next.mode !== 'online' || next.closed) return next;
  const owner = playerBindings(next).find(binding => binding.userId === next.ownerUserId);
  if (owner?.membership === 'joined') return next;
  const successor = successors(next)[0];
  return successor ? { ...next, ownerUserId: successor.userId } : { ...closedTable(next), tableRevision: next.tableRevision };
}

/**
 * What the owner's Leave Table would do to ownership if asked now, for the owner's own view. Their leave takes effect
 * at once, or after the Hand (`afterHand`), together with every other pending Leave Table and Removal: those players
 * are gone by then, so they are not counted.
 */
export function ownerSuccession(aggregate: PersistedTable, afterHand: boolean): OwnerSuccession {
  const departing = new Set(afterHand ? aggregate.pendingChanges.filter(entry => entry.change === 'leave-table' || entry.change === 'remove').map(entry => entry.participantId) : []);
  const successor = successors(aggregate, departing)[0];
  return successor ? { successorParticipantId: successor.participantId } : { closes: true };
}
