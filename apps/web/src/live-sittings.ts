import type { QueryKey } from '@tanstack/react-query';
import type { HandCompletedUpdate, TableMode } from '@poker/contracts';

/**
 * The reads of a mode's Sittings, and what a live notice reads again. Nothing is patched in the browser: a completed
 * Hand's notice carries no result, and the server places the Hand in its Sitting (or a new one after a 30-minute gap),
 * counts it under the hand filters and says whether Find hands admits it.
 */
type Params = Readonly<Record<string, string>>;
/** The ledger: a mode's Sittings under the Sitting filters and the hand filters. */
export const sittingsKey = (mode: TableMode, params: Params) => ['sittings', mode, params] as const;
/** An open Sitting sheet: that Sitting's Hands under the hand filters. */
export const sittingHandsKey = (tableSessionId: string, number: number, params: Params) => ['sitting-hands', tableSessionId, number, params] as const;
/** An open Find hands: the Hands of a mode's listed Sittings under both sets of filters. */
export const foundHandsKey = (mode: TableMode, params: Params) => ['found-hands', mode, params] as const;

/**
 * After a Hand completes at a table the User was dealt into: that mode's ledger and Find hands, and every open sheet
 * of that table's Sittings. A sheet of an earlier Sitting is read too, as only the server knows the Sitting a Hand is in.
 */
export function readAgainAfterHandCompleted(update: HandCompletedUpdate): (key: QueryKey) => boolean {
  return ([root, scope]) => (root === 'sittings' || root === 'found-hands') ? scope === update.mode : root === 'sitting-hands' && scope === update.tableSessionId;
}
/** After the user channel reconnects, any number of Hands may have completed unheard: every Sitting read, in both modes. */
export const readAgainAfterReconnect = ([root]: QueryKey): boolean => root === 'sittings' || root === 'sitting-hands' || root === 'found-hands';
