import { hashKey } from '@tanstack/react-query';
import type { ObservableTable } from '@poker/contracts';

/** Hands in the viewer's history that have a recorded result; the Hand in progress has none. */
export function completedHandCount(table: Pick<ObservableTable, 'view'>): number {
  return table.view.history.filter(hand => hand.result !== undefined).length;
}

/**
 * Identifies one fresh Table summary request. A key is produced while the Table summary tab is open and changes
 * when the tab opens, when a Hand completes, or when the User's Reference Strategy changes, in this tab or another;
 * actions inside the Hand in progress never change it.
 * Callers request a fresh summary each time a non-null key differs from the one they last acted on.
 */
export function tableSummaryRefreshKey(table: Pick<ObservableTable, 'tableId' | 'view'> & Partial<Pick<ObservableTable, 'trainerConfiguration'>> | undefined, tabOpen: boolean): string | null {
  if (!table || !tabOpen) return null;
  return `${table.tableId}:${completedHandCount(table)}:${hashKey([table.trainerConfiguration?.referenceStrategy ?? null])}`;
}
