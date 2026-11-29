import { decodeHistoryFilter, historyFilterParams, type HandFilter, type HistoryFilter, type SittingResult, type TableMode } from '@poker/contracts';

/**
 * The Sitting filters of the Practice and Online pages (ADR-0042), pure: Table, Played and Result, which choose which
 * Sittings are listed. They are the Sitting part of the server's one history filter (`HistoryFilter`), in its one flat
 * encoding (`historyFilterParams`), which the address and the Sittings read share. Later filters, of Hands and of scores,
 * extend the same filter and the same address.
 */
export type SittingFilter = Pick<HistoryFilter, 'tables' | 'window' | 'result'>;
/** The Sitting filters as address search parameters: strings for choices, numbers for the time window, so the router writes them plainly. */
export type SittingsSearch = { tables?: string; result?: string; windowFrom?: number; windowTo?: number };

/** The Sitting filters an address holds, as `decodeHistoryFilter` reads them; everything else in the address is not theirs. */
export function sittingFilterOfSearch(search: Readonly<Record<string, unknown>>): SittingFilter {
  const { tables, window, result } = decodeHistoryFilter(search);
  return { ...(tables ? { tables } : {}), ...(window ? { window } : {}), ...(result ? { result } : {}) };
}
/** The filter as address search parameters. */
export function sittingsSearchOf(filter: SittingFilter): SittingsSearch {
  const search: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(historyFilterParams(filter))) search[key] = key.startsWith('window') ? Number(value) : value;
  return search as SittingsSearch;
}
/** The route's search validation: whatever the address held, as the Sitting filters it declares. */
export const sittingsSearch = (search: Record<string, unknown>): SittingsSearch => sittingsSearchOf(sittingFilterOfSearch(search));
/** `search` with the Sitting filters in it replaced by `filter`'s, whatever else the address holds kept. */
export function withSittingFilter(search: Readonly<Record<string, unknown>>, filter: SittingFilter): Record<string, unknown> {
  const { tables: _tables, result: _result, windowFrom: _from, windowTo: _to, ...rest } = search;
  return { ...rest, ...sittingsSearchOf(filter) };
}
/** The query a Sittings read takes the filters in: the same encoding as the address. */
export const sittingFilterParams = (filter: SittingFilter): Record<string, string> => historyFilterParams(filter);
/** The page's address holding `filter`, the Sitting filters and the hand filters alike. Commas stay readable. */
export function sittingsPath(mode: TableMode, filter: SittingFilter & HandFilter): string {
  const query = Object.entries(historyFilterParams(filter)).map(([key, value]) => `${key}=${encodeURIComponent(value).replaceAll('%2C', ',')}`).join('&');
  return `/${mode}` + (query ? '?' + query : '');
}

/** `filter` with a table chosen, or unchosen when it already was; no table left drops the dimension. */
export function toggledTable(filter: SittingFilter, tableSessionId: string): SittingFilter {
  const chosen = filter.tables ?? [];
  const tables = chosen.includes(tableSessionId) ? chosen.filter(id => id !== tableSessionId) : [...chosen, tableSessionId];
  const { tables: _replaced, ...rest } = filter;
  return tables.length ? { ...rest, tables } : rest;
}
/** `filter` with Won or Lost chosen, or no Result at all when `result` is undefined. */
export function withResult(filter: SittingFilter, result: SittingResult | undefined): SittingFilter {
  const { result: _replaced, ...rest } = filter;
  return result ? { ...rest, result } : rest;
}
/**
 * `filter` with one edge of Played set to a calendar day (`YYYY-MM-DD`) in the User's own time zone: the first
 * millisecond of the first day, the last of the last. Empty text clears the edge; text that is no day changes nothing.
 * An edge that would pass the other drops the other, so the range never reverses.
 */
export function withPlayedDay(filter: SittingFilter, edge: 'min' | 'max', day: string): SittingFilter {
  const at = day === '' ? undefined : edge === 'min' ? dayStartMs(day) : dayEndMs(day);
  if (day !== '' && at === undefined) return filter;
  const { window, ...rest } = filter;
  const otherEdge = edge === 'min' ? 'max' : 'min', other = window?.[otherEdge];
  const crossed = other !== undefined && at !== undefined && (edge === 'min' ? at > other : at < other);
  const next: { min?: number; max?: number } = { ...(other !== undefined && !crossed ? { [otherEdge]: other } : {}), ...(at !== undefined ? { [edge]: at } : {}) };
  return Object.keys(next).length ? { ...rest, window: next } : rest;
}
/** The calendar day an edge of Played falls on, for a date field; empty for none. */
export const playedDay = (filter: SittingFilter, edge: 'min' | 'max'): string => dateInputValue(filter.window?.[edge]);
export const clearedSittingFilter = (): SittingFilter => ({});
/** How many dimensions are set. */
export const sittingFilterSize = (filter: SittingFilter): number => (filter.tables?.length ? 1 : 0) + (filter.window ? 1 : 0) + (filter.result ? 1 : 0);

/** What each filter's button says: its name, or what it holds. `tableName` names a table in full, for the one chosen. */
export function filterLabels(filter: SittingFilter, tableName: (tableSessionId: string) => string): { table: string; played: string; result: string } {
  const tables = filter.tables ?? [];
  return {
    table: tables.length === 0 ? 'Table' : tables.length === 1 ? tableName(tables[0]!) : `Table · ${tables.length}`,
    played: filter.window ? 'Played · dates' : 'Played',
    result: filter.result === 'won' ? 'Won' : filter.result === 'lost' ? 'Lost' : 'Result',
  };
}

const plural = (count: number, one: string) => `${count.toLocaleString('en')} ${count === 1 ? one : one + 's'}`;
/**
 * The count line over the ledger: "12 Sittings · 136 hands", following the filters, and "12 Sittings · 46 of 136 hands"
 * while the hand filters admit fewer than every Hand. When Sitting filters are set and pass nothing it reads "No hands
 * match", and the page offers Clear.
 */
export function countLine({ total, hands, matchingHands = hands }: { total: number; hands: number; matchingHands?: number }, filtered: boolean): { text: string; empty: boolean } {
  if (filtered && total === 0) return { text: 'No hands match', empty: true };
  return { text: `${plural(total, 'Sitting')} · ${matchingHands < hands ? `${matchingHands.toLocaleString('en')} of ` : ''}${plural(hands, 'hand')}`, empty: false };
}

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The first millisecond of a calendar day (`YYYY-MM-DD`) in the User's own time zone; nothing for anything else. */
export function dayStartMs(date: string): number | undefined {
  const [, year, month, day] = dayPattern.exec(date) ?? [];
  if (!year) return undefined;
  const start = new Date(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(start.getTime()) || start.getDate() !== Number(day) ? undefined : start.getTime();
}
/** The last millisecond of that calendar day. */
export function dayEndMs(date: string): number | undefined {
  const start = dayStartMs(date);
  if (start === undefined) return undefined;
  const [, year, month, day] = dayPattern.exec(date)!;
  return new Date(Number(year), Number(month) - 1, Number(day) + 1).getTime() - 1;
}
/** The calendar day (`YYYY-MM-DD`) a server time falls on in the User's time zone, for a date field; empty for none. */
export function dateInputValue(at: number | undefined): string {
  if (at === undefined) return '';
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
