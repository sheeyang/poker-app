import { decodeHistoryFilter, historyFilterParams, type DecisionActionType, type HandFilter, type Position, type Street } from '@poker/contracts';

/**
 * The hand filters of the Practice and Online pages (ADR-0042), pure: Street, Position, Action and Pot faced, which choose
 * which of a Sitting's Hands show. They live in the sheet, stay set as the User opens another Sitting, and are counted on
 * every ledger row. They are the hand part of the server's one history filter (`HistoryFilter`), in Overall History's flat
 * encoding (`historyFilterParams`), which the address and both Sitting reads share. The Decision Score and Action Rank
 * Score ranges (More) are among them, under Overall History's address keys, but the server applies them only once
 * their analysis has finished (`score-analysis`).
 */
export type { HandFilter };
/** The hand filters as address search parameters: strings for choices, numbers for Pot faced and the score ranges (0 to 1). */
export type HandsSearch = { street?: string; position?: string; action?: string; potMin?: number; potMax?: number; decisionScoreMin?: number; decisionScoreMax?: number; actionRankScoreMin?: number; actionRankScoreMax?: number };

/** The hand filters an address holds, as `decodeHistoryFilter` reads them; everything else in the address is not theirs. */
export function handFilterOfSearch(search: Readonly<Record<string, unknown>>): HandFilter {
  const { street, position, action, pot, decisionScore, actionRankScore } = decodeHistoryFilter(search);
  return { ...(street ? { street } : {}), ...(position ? { position } : {}), ...(action ? { action } : {}), ...(pot ? { pot } : {}), ...(decisionScore ? { decisionScore } : {}), ...(actionRankScore ? { actionRankScore } : {}) };
}
/** The filter as address search parameters. */
export function handsSearchOf(filter: HandFilter): HandsSearch {
  const search: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(historyFilterParams(filter))) search[key] = /^(?:pot|decisionScore|actionRankScore)/.test(key) ? Number(value) : value;
  return search as HandsSearch;
}
/** The route's search validation for the hand filters: whatever the address held, as the filters it declares. */
export const handsSearch = (search: Record<string, unknown>): HandsSearch => handsSearchOf(handFilterOfSearch(search));
/** `search` with the hand filters in it replaced by `filter`'s, whatever else the address holds kept. */
export function withHandFilter(search: Readonly<Record<string, unknown>>, filter: HandFilter): Record<string, unknown> {
  const { street: _street, position: _position, action: _action, potMin: _min, potMax: _max, decisionScoreMin: _dsMin, decisionScoreMax: _dsMax, actionRankScoreMin: _arsMin, actionRankScoreMax: _arsMax, ...rest } = search;
  return { ...rest, ...handsSearchOf(filter) };
}
/** The query both Sitting reads take the hand filters in: the same encoding as the address. */
export const handFilterParams = (filter: HandFilter): Record<string, string> => historyFilterParams(filter);
export const clearedHandFilter = (): HandFilter => ({});

type ChoiceField = 'street' | 'position' | 'action';
type Choice<F extends ChoiceField> = F extends 'street' ? Street : F extends 'position' ? Position : DecisionActionType;
/** `filter` with one more value chosen in a dimension, or one fewer, in the dimension's declared order; none left drops it. */
export function toggledHand<F extends ChoiceField>(filter: HandFilter, field: F, value: Choice<F>): HandFilter {
  const chosen = (filter[field] as readonly string[] | undefined) ?? [];
  return handFilterOf({ ...filter, [field]: chosen.includes(value) ? chosen.filter(other => other !== value) : [...chosen, value] });
}
/**
 * `filter` with one edge of Pot faced set from a field's text, in big blinds: empty text clears the edge, and text that
 * is not a number at or above zero changes nothing. With neither edge, Pot faced is dropped.
 */
export function withPot(filter: HandFilter, edge: 'min' | 'max', text: string): HandFilter {
  const value = text.trim() === '' ? undefined : Number(text);
  if (value !== undefined && !(Number.isFinite(value) && value >= 0)) return filter;
  const { pot, ...rest } = filter;
  const { [edge]: _replaced, ...other } = pot ?? {};
  const next = { ...other, ...(value !== undefined ? { [edge]: value } : {}) };
  return handFilterOf(Object.keys(next).length ? { ...rest, pot: next } : rest);
}
const handFilterOf = (filter: HandFilter): HandFilter => handFilterOfSearch(historyFilterParams(filter));
/** What a Pot faced field shows for an edge: its number, or nothing. */
export const potText = (filter: HandFilter, edge: 'min' | 'max'): string => filter.pot?.[edge] === undefined ? '' : String(filter.pot[edge]);

/** A score range of More: Decision Score or Action Rank Score. */
export type ScoreField = 'decisionScore' | 'actionRankScore';
/**
 * `filter` with one edge of a score range set from a field's text, out of 100 as scores show (the filter holds 0 to 1):
 * empty text clears the edge, a number above 100 is 100, and text that is not a number at or above zero changes nothing.
 * With neither edge, the range is dropped.
 */
export function withScore(filter: HandFilter, field: ScoreField, edge: 'min' | 'max', text: string): HandFilter {
  const value = text.trim() === '' ? undefined : Number(text);
  if (value !== undefined && !(Number.isFinite(value) && value >= 0)) return filter;
  const { [field]: range, ...rest } = filter;
  const { [edge]: _replaced, ...other } = range ?? {};
  const next = { ...other, ...(value !== undefined ? { [edge]: Number((Math.min(100, value) / 100).toFixed(6)) } : {}) };
  return handFilterOf(Object.keys(next).length ? { ...rest, [field]: next } : rest);
}
/** What a score field shows for an edge: out of 100, without float noise, or nothing. */
export const scoreText = (filter: HandFilter, field: ScoreField, edge: 'min' | 'max'): string => { const score = filter[field]?.[edge]; return score === undefined ? '' : String(Number((score * 100).toFixed(4))); };
/** How many of More's ranges are set: Pot faced, Decision Score and Action Rank Score, each one. */
const moreSize = (filter: HandFilter): number => (filter.pot ? 1 : 0) + (filter.decisionScore ? 1 : 0) + (filter.actionRankScore ? 1 : 0);

/** How many choices are set: each street, Position and action chosen, and each range of More as one. */
export const handFilterSize = (filter: HandFilter): number => (filter.street?.length ?? 0) + (filter.position?.length ?? 0) + (filter.action?.length ?? 0) + moreSize(filter);
/** The chip above the ledger while any hand filter is set, so its "n / m" counts read right with no sheet open. */
export const handFilterChip = (filter: HandFilter): string | undefined => { const size = handFilterSize(filter); return size ? `Hand filters · ${size}` : undefined; };

export const streetNames: Readonly<Record<Street, string>> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River' };
export const actionNames: Readonly<Record<DecisionActionType, string>> = { fold: 'Fold', check: 'Check', call: 'Call', bet: 'Bet', raise: 'Raise' };
const chipLabel = (name: string, chosen: readonly string[]) => chosen.length === 0 ? name : chosen.length === 1 ? chosen[0]! : `${name} · ${chosen.length}`;
/** What each filter's button says: its name, the one value it holds, or how many. */
export function handFilterLabels(filter: HandFilter): { street: string; position: string; action: string; more: string } {
  return {
    street: chipLabel('Street', (filter.street ?? []).map(street => streetNames[street])),
    position: chipLabel('Position', filter.position ?? []),
    action: chipLabel('Action', (filter.action ?? []).map(action => actionNames[action])),
    more: moreSize(filter) ? `More · ${moreSize(filter)}` : 'More',
  };
}

const plural = (count: number, one: string) => `${count.toLocaleString('en')} ${count === 1 ? one : one + 's'}`;
/** How many of a set of Hands the hand filters admit: "3 of 14 hands", or just "14 hands" when every one does. */
export const matchCount = (matching: number, total: number): string => matching < total ? `${matching.toLocaleString('en')} of ${plural(total, 'hand')}` : plural(total, 'hand');
