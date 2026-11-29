import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, type ConcreteAction, type ObservableTableSession, type Sittings, type TableHistory, type TableMode } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { nameGuest } from './fixtures/guest.js';
import { ManualClock } from './fixtures/clock.js';

// Time stands still until a test moves it, so a Hand completes exactly at the clock's time when its last action commits.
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

/** The User's Sittings in one mode, a page of them. */
async function sittings(cookie: string, mode: TableMode, page: { limit?: number; offset?: number } = {}): Promise<Sittings> {
  const query = new URLSearchParams({ mode, ...(page.limit !== undefined ? { limit: String(page.limit) } : {}), ...(page.offset !== undefined ? { offset: String(page.offset) } : {}) });
  const response = await get('/api/sittings?' + query, cookie);
  expect(response.status).toBe(200);
  return response.json();
}
const tableHistory = async (id: string, cookie: string): Promise<TableHistory> => (await get('/api/table-sessions/' + id + '/history', cookie)).json();

// ---- Practice Tables played by script -------------------------------------------------------------------------------
type Table = { id: string; owner: string; player: string; bots: string[] };
/** A Practice Table at blinds 10/20, the User in seat 1 and the Bots after them; the button starts at seat 1 and moves one seat a Hand. */
async function practice(owner: string, seatCount: number): Promise<Table> {
  const response = await post('/api/table-sessions', owner, { requestId: randomUUID(), configuration: { seatCount, smallBlind: 10, bigBlind: 20 }, bots: Array.from({ length: seatCount - 1 }, (_, index) => ({ name: 'Bot' + (index + 1), playingStrategy: baselinePlayingStrategy })) });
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
const minute = 60_000, hour = 60 * minute;

/*
 * Three-handed, blinds 10/20. The button starts at seat 1, the User's, so the User is the button in Hands 1, 4, 7…, the
 * big blind in Hands 2, 5…, and the small blind in Hands 3, 6…. Each script ends the Hand with its last action at `at`.
 */
/** The User raises to 60 from the button, Bot2 re-raises to 180 and the User calls; the User bets 100 on the flop and Bot2 folds. The User wins 190. */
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
/** The User raises to 60 from the button and both blinds fold. They win the blinds, 30. */
async function steal(t: Table, at?: number) {
  await deal(t);
  await turn(t, 'player', { type: 'raise', raiseTo: 60 });
  await turn(t, 0, { type: 'fold' });
  await turn(t, 1, { type: 'fold' }, at);
}

test("a User's Hands at one table on two evenings are two Sittings, numbered 1 and 2 at that table, newest first", async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  await walk(t, clock.now() + 20 * minute);
  clock.advance(22 * hour);
  await smallBlindFold(t);
  await steal(t, clock.now() + 25 * minute);
  const times = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect(times).toHaveLength(4);

  const { sittings: listed, total } = await sittings(t.owner, 'practice');
  expect(total).toBe(2);
  expect(listed).toEqual([
    { tableSessionId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 2, startedAt: times[2], endedAt: times[3], handCount: 2, net: -10 + 30, latest: true },
    { tableSessionId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 1, startedAt: times[0], endedAt: times[1], handCount: 2, net: 190 + 10, latest: false },
  ]);
});
