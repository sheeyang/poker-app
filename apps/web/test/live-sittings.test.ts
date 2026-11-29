import { describe, expect, it } from 'vitest';
import type { HandCompletedUpdate } from '@poker/contracts';
import { foundHandsKey, readAgainAfterHandCompleted, readAgainAfterReconnect, sittingHandsKey, sittingsKey, summaryAskedAgainAfterHandCompleted } from '../src/live-sittings.js';

const completed = (tableSessionId: string, mode: HandCompletedUpdate['mode']): HandCompletedUpdate => ({ type: 'hand-completed', tableSessionId, mode });

describe('live updates at the Current Table', () => {
  it("a Hand completing at a Practice Table reads that mode's ledger again, whatever its filters and pages", () => {
    const readAgain = readAgainAfterHandCompleted(completed('p', 'practice'));
    expect(readAgain(sittingsKey('practice', {}))).toBe(true);
    expect(readAgain(sittingsKey('practice', { tables: 'p,q', street: 'river', result: 'won' }))).toBe(true);
    // The Online page's ledger has no Hand of a Practice Table.
    expect(readAgain(sittingsKey('online', {}))).toBe(false);
  });

  it("reads again an open sheet of that table's Sittings, which gains the Hand when it is in that Sitting, and no other table's", () => {
    const readAgain = readAgainAfterHandCompleted(completed('p', 'practice'));
    expect(readAgain(sittingHandsKey('p', 3, {}))).toBe(true);
    // A sheet of an earlier Sitting is read again too: the server says whether the Hand is in it (a 30-minute gap starts a new Sitting).
    expect(readAgain(sittingHandsKey('p', 1, { street: 'flop' }))).toBe(true);
    expect(readAgain(sittingHandsKey('q', 3, {}))).toBe(false);
  });

  it("reads again an open Find hands of that mode, which gains the Hand under its Sitting when it passes the filters", () => {
    const readAgain = readAgainAfterHandCompleted(completed('o', 'online'));
    expect(readAgain(foundHandsKey('online', { action: 'call' }))).toBe(true);
    expect(readAgain(foundHandsKey('practice', {}))).toBe(false);
    expect(readAgain(sittingsKey('online', {}))).toBe(true);
  });

  it('reads nothing else again: not the saved tables, a table, or its Table History', () => {
    const readAgain = readAgainAfterHandCompleted(completed('p', 'practice'));
    for (const key of [['table-sessions'], ['table-session', 'p'], ['table-history', 'p'], ['identity']]) expect(readAgain(key)).toBe(false);
  });

  it('after the user channel reconnects, every Sitting read is read again, since a Hand may have completed meanwhile', () => {
    for (const key of [sittingsKey('practice', {}), sittingsKey('online', {}), sittingHandsKey('p', 2, {}), foundHandsKey('online', {})]) expect(readAgainAfterReconnect(key)).toBe(true);
    expect(readAgainAfterReconnect(['table-sessions'])).toBe(false);
  });

  it('asks an open Summarize all of that mode again, and an open Summarize this Sitting of that table', () => {
    const update = completed('p', 'practice');
    expect(summaryAskedAgainAfterHandCompleted(update, { mode: 'practice', scope: 'all', filter: { street: ['flop'] } })).toBe(true);
    expect(summaryAskedAgainAfterHandCompleted(update, { mode: 'online', scope: 'all', filter: {} })).toBe(false);
    expect(summaryAskedAgainAfterHandCompleted(update, { mode: 'practice', scope: 'sitting', filter: { tables: ['p'], window: { min: 1, max: 2 } } })).toBe(true);
    expect(summaryAskedAgainAfterHandCompleted(update, { mode: 'practice', scope: 'sitting', filter: { tables: ['q'], window: { min: 1, max: 2 } } })).toBe(false);
  });
});
