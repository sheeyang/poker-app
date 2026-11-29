import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, type ConcreteAction, type ObservableTableSession, type SittingHands, type Sittings } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { nameGuest } from './fixtures/guest.js';
import { ManualClock } from './fixtures/clock.js';

// The hand filters (ADR-0042) on a Sitting's Hands and on the ledger of Sittings, read through the server's HTTP API,
// against a real PostgreSQL test database. Time stands still until a test moves it.
const clock = new ManualClock();
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a real PostgreSQL test database.');
const schema = 'test_' + randomUUID().replaceAll('-', '');
const administration = new Pool({ connectionString: databaseUrl });
let server: Awaited<ReturnType<typeof createServer>>;
let base: string;
let controller: TableSessionControllerCommands;
beforeAll(async () => {
  await administration.query('CREATE SCHEMA "' + schema + '"');
  server = await createServer({ journalConnectionTimeoutMs: 10_000, clock, automaticBots: false, databaseUrl: databaseUrl!, schema, onControllerCommandsReady: commands => { controller = commands; } });
  base = await server.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => { await server?.close(); await administration.query('DROP SCHEMA "' + schema + '" CASCADE'); await administration.end(); });

/** Each cookie is a separate Guest. */
async function guest(name: string) {
  const cookie = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
  await nameGuest(base, cookie, name);
  return cookie;
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie } });
const post = (path: string, cookie: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

// ---- Practice Tables played by script -------------------------------------------------------------------------------
type Table = { id: string; owner: string; player: string; bots: string[] };
/** A Practice Table at blinds 10/20, three-handed, the User in seat 1; the button starts at seat 1 and moves one seat a Hand. */
async function practice(owner: string): Promise<Table> {
  const response = await post('/api/table-sessions', owner, { requestId: randomUUID(), configuration: { seatCount: 3, smallBlind: 10, bigBlind: 20 }, bots: [1, 2].map(index => ({ name: 'Bot' + index, playingStrategy: baselinePlayingStrategy })) });
  expect(response.status).toBe(201);
  const created = await response.json();
  const t: Table = { id: created.tableSessionId, owner, player: created.bindings[0].participantId, bots: created.bindings.slice(1).map((binding: { participantId: string }) => binding.participantId) };
  for (const [index, participantId] of [t.player, ...t.bots].entries()) await command(t, 'seat-participant', { participantId, seat: index + 1 });
  return t;
}
const read = async (t: Table): Promise<ObservableTableSession> => (await get('/api/table-sessions/' + t.id, t.owner)).json();
async function command(t: Table, kind: string, contents: object = {}) {
  const response = await post('/api/table-sessions/' + t.id + '/' + kind, t.owner, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, ...contents });
  expect(response.status).toBe(200);
}
/** The next decision is `who`'s (a Bot's index, or `'player'`) and they take `action`, at server time `at` when given. */
async function turn(t: Table, who: 'player' | number, action: ConcreteAction, at?: number) {
  clock.settle();
  if (at !== undefined) clock.advanceTo(at);
  const participantId = who === 'player' ? t.player : t.bots[who]!;
  expect((await read(t)).view.state.actorId).toBe(participantId);
  if (who === 'player') await command(t, 'act', { participantId, action });
  else expect(await controller.submitAction(t.id, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, participantId, action })).toMatchObject({ ok: true });
}
const deal = async (t: Table) => { clock.settle(); await command(t, 'start-hand'); clock.settle(); };
const minute = 60_000;

/** The User is the button: they raise to 60, Bot2 re-raises to 180 and they call; they bet 100 on the flop and Bot2 folds. They win 190. */
async function threeBet(t: Table, at?: number) {
  await deal(t);
  await turn(t, 'player', { type: 'raise', raiseTo: 60 });
  await turn(t, 0, { type: 'fold' });
  await turn(t, 1, { type: 'raise', raiseTo: 180 });
  await turn(t, 'player', { type: 'call' });
  await turn(t, 1, { type: 'check' });
  await turn(t, 'player', { type: 'bet', betTo: 100 });
  await turn(t, 1, { type: 'fold' }, at);
}
/** The User is the big blind and both Bots fold to them: a walk. They make no decision and win the small blind, 10. */
async function walk(t: Table, at?: number) {
  await deal(t);
  await turn(t, 0, { type: 'fold' });
  await turn(t, 1, { type: 'fold' }, at);
}
/** The User is the small blind, the button folds and so does the User. They lose the small blind, 10. */
async function smallBlindFold(t: Table, at?: number) {
  await deal(t);
  await turn(t, 1, { type: 'fold' });
  await turn(t, 'player', { type: 'fold' }, at);
}
/** The User, on the button again, raises to 60 and both blinds fold. They win the blinds, 30. */
async function steal(t: Table, at?: number) {
  await deal(t);
  await turn(t, 'player', { type: 'raise', raiseTo: 60 });
  await turn(t, 0, { type: 'fold' });
  await turn(t, 1, { type: 'fold' }, at);
}
/** The Sittings of one mode, with the filters given in their flat encoding. */
async function sittingsOk(cookie: string, filter: Record<string, string> = {}): Promise<Sittings> {
  const response = await get('/api/sittings?' + new URLSearchParams({ mode: 'practice', ...filter }), cookie);
  expect(response.status).toBe(200);
  return response.json();
}
const filtered = (id: string, number: number, cookie: string, filter: Record<string, string>) => get(`/api/table-sessions/${id}/sittings/${number}/hands?` + new URLSearchParams(filter), cookie);
const filteredOk = async (...args: Parameters<typeof filtered>): Promise<SittingHands> => { const response = await filtered(...args); expect(response.status).toBe(200); return response.json(); };
/** Each listed Hand's number, with which of its decisions matched. */
const matched = (hands: SittingHands) => hands.hands.map(hand => [hand.handNumber, hand.decisions.map(decision => decision.matches)]);

/** One Sitting of four Hands: a three-bet pot (Hand 1), a walk (2), a small blind fold (3) and a steal (4). */
async function fourHands() {
  const t = await practice(await guest('Ann'));
  await threeBet(t);
  await walk(t, clock.now() + minute);
  await smallBlindFold(t, clock.now() + minute);
  await steal(t, clock.now() + minute);
  return t;
}

test("with no hand filter every Hand of a Sitting is listed and every decision matches", async () => {
  const t = await fourHands();
  const hands = await filteredOk(t.id, 1, t.owner, {});
  expect(matched(hands)).toEqual([[4, [true]], [3, [true]], [2, []], [1, [true, true, true]]]);
  expect([hands.total, hands.sitting.handCount, hands.sitting.matchingHandCount]).toEqual([4, 4, 4]);
});

test("Street and Action admit a Hand when any one of the User's decisions matches both; its other decisions are marked as not matching", async () => {
  const t = await fourHands();
  // Hand 1 has a preflop call and a flop bet, but no decision that is both a flop and a call.
  expect(matched(await filteredOk(t.id, 1, t.owner, { street: 'flop', action: 'call' }))).toEqual([]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { street: 'flop', action: 'bet' }))).toEqual([[1, [false, false, true]]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { street: 'preflop', action: 'raise' }))).toEqual([[4, [true]], [1, [true, false, false]]]);
  // Several values in a dimension admit any of them.
  const either = await filteredOk(t.id, 1, t.owner, { action: 'fold,call' });
  expect(matched(either)).toEqual([[3, [true]], [1, [false, true, false]]]);
  expect([either.total, either.sitting.handCount, either.sitting.matchingHandCount]).toEqual([2, 4, 2]);
});

test("Position admits by the Hand's Position, and keeps a walk when no decision-level filter is set", async () => {
  const t = await fourHands();
  expect(matched(await filteredOk(t.id, 1, t.owner, { position: 'BB' }))).toEqual([[2, []]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { position: 'SB,BB' }))).toEqual([[3, [true]], [2, []]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { position: 'BTN', street: 'flop' }))).toEqual([[1, [false, false, true]]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { position: 'SB', action: 'raise' }))).toEqual([]);
});

test("Pot faced admits by the decision's pot in big blinds, edges included", async () => {
  const t = await fourHands();
  // Hand 1's pots as faced: 1.5, 12.5 and 18.5 BB. The fold and the steal each faced the blinds, 1.5 BB.
  expect(matched(await filteredOk(t.id, 1, t.owner, { potMin: '12.5' }))).toEqual([[1, [false, true, true]]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { potMax: '1.5' }))).toEqual([[4, [true]], [3, [true]], [1, [true, false, false]]]);
  expect(matched(await filteredOk(t.id, 1, t.owner, { potMin: '13', potMax: '18.5' }))).toEqual([[1, [false, false, true]]]);
});

test("a walk drops out under any decision-level filter", async () => {
  const t = await fourHands();
  const filters: Record<string, string>[] = [{ street: 'preflop' }, { action: 'fold,check,call,bet,raise' }, { potMin: '0' }, { position: 'BB', street: 'preflop,flop,turn,river' }];
  for (const filter of filters) {
    const hands = await filteredOk(t.id, 1, t.owner, filter);
    expect(hands.hands.map(hand => hand.handNumber)).not.toContain(2);
  }
});

test("a Sitting's Hands ignore the Sitting filters and the mode, and the hand-filtered list still pages", async () => {
  const t = await fourHands();
  const hands = await filteredOk(t.id, 1, t.owner, { street: 'preflop', tables: randomUUID(), result: 'lost', mode: 'online', limit: '1', offset: '1' });
  expect([hands.total, hands.offset, hands.hands.map(hand => hand.handNumber)]).toEqual([3, 1, [3]]);
});

test("each Sitting in the ledger reports how many of its Hands the hand filters admit, zero included, and the count line follows", async () => {
  const t = await practice(await guest('Ann'));
  await threeBet(t);
  await walk(t, clock.now() + minute);
  clock.advance(31 * minute);
  await smallBlindFold(t);
  await steal(t, clock.now() + minute);
  await walk(t, clock.now() + minute);
  const counts = (sittings: Sittings) => sittings.sittings.map(sitting => [sitting.number, sitting.matchingHandCount, sitting.handCount]);

  const all = await sittingsOk(t.owner);
  expect(counts(all)).toEqual([[2, 3, 3], [1, 2, 2]]);
  expect([all.total, all.hands, all.matchingHands]).toEqual([2, 5, 5]);

  // Only Hand 1 has a flop decision: Sitting 2 has none, and is still listed.
  const flop = await sittingsOk(t.owner, { street: 'flop' });
  expect(counts(flop)).toEqual([[2, 0, 3], [1, 1, 2]]);
  expect([flop.total, flop.hands, flop.matchingHands]).toEqual([2, 5, 1]);

  const blinds = await sittingsOk(t.owner, { position: 'SB,BB' });
  expect(counts(blinds)).toEqual([[2, 2, 3], [1, 1, 2]]);
  expect(blinds.matchingHands).toBe(3);

  // The Sitting filters still choose which Sittings are listed; the hand filters count within them.
  const won = await sittingsOk(t.owner, { result: 'won', action: 'raise' });
  expect(counts(won)).toEqual([[2, 1, 3], [1, 1, 2]]);
  const only = await sittingsOk(t.owner, { tables: t.id, windowFrom: String(clock.now() - 10 * minute), action: 'fold' });
  expect(counts(only)).toEqual([[2, 1, 3]]);
  expect([only.total, only.hands, only.matchingHands]).toEqual([1, 3, 1]);

  // A Sitting's own read agrees with its ledger row.
  const sheet = await filteredOk(t.id, 2, t.owner, { street: 'flop' });
  expect([sheet.total, sheet.sitting.matchingHandCount, sheet.sitting.handCount, sheet.hands]).toEqual([0, 0, 3, []]);
});
