import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, type ConcreteAction, type ObservableTableSession, type SittingHands, type TableHandReplay, type TableHistory } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { nameGuest } from './fixtures/guest.js';
import { ManualClock } from './fixtures/clock.js';

// A Sitting's Hands (ADR-0042), read through the server's HTTP API, against a real PostgreSQL test database. Time stands
// still until a test moves it, so each script says when its Hand completes.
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
const tableHistory = async (id: string, cookie: string): Promise<TableHistory> => (await get('/api/table-sessions/' + id + '/history', cookie)).json();
/** One page of a Sitting's Hands, as the response came. */
const sittingHands = (id: string, number: number, cookie: string, page: { limit?: number; offset?: number } = {}) =>
  get(`/api/table-sessions/${id}/sittings/${number}/hands?` + new URLSearchParams({ ...(page.limit !== undefined ? { limit: String(page.limit) } : {}), ...(page.offset !== undefined ? { offset: String(page.offset) } : {}) }), cookie);
const sittingHandsOk = async (...args: Parameters<typeof sittingHands>): Promise<SittingHands> => { const response = await sittingHands(...args); expect(response.status).toBe(200); return response.json(); };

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

test("a Sitting's Hands come newest first, each with its Position, the User's hole cards, the board, every decision, the net result and where its Replay opens; a walk is listed with no decisions", async () => {
  const t = await practice(await guest('Ann'));
  await threeBet(t);
  await walk(t, clock.now() + minute);
  await smallBlindFold(t, clock.now() + minute);
  await steal(t, clock.now() + minute);
  const history = await tableHistory(t.id, t.owner);
  const handOf = (handNumber: number) => history.hands.find(hand => hand.handNumber === handNumber)!;
  const own = (handNumber: number) => handOf(handNumber).dealtIn.find(dealt => dealt.participantId === history.viewerParticipantId)!.holeCards;

  const { sitting, total, offset, hands } = await sittingHandsOk(t.id, 1, t.owner);
  expect(sitting).toMatchObject({ tableSessionId: t.id, mode: 'practice', number: 1, handCount: 4, net: 190 + 10 - 10 + 30, latest: true });
  expect([total, offset]).toEqual([4, 0]);
  expect(hands.map(hand => hand.handNumber)).toEqual([4, 3, 2, 1]);
  expect(hands.map(hand => hand.completedAt)).toEqual(history.hands.map(hand => hand.completedAt).reverse());
  expect(hands.map(hand => [hand.position, hand.net])).toEqual([['BTN', 30], ['SB', -10], ['BB', 10], ['BTN', 190]]);
  expect(hands.map(hand => hand.holeCards)).toEqual([own(4), own(3), own(2), own(1)]);
  expect(hands.map(hand => hand.holeCards.length)).toEqual([2, 2, 2, 2]);
  expect(hands.map(hand => hand.board)).toEqual([4, 3, 2, 1].map(number => handOf(number).board));
  expect(hands.map(hand => hand.handId)).toEqual([4, 3, 2, 1].map(number => handOf(number).handId));

  // Hand 1: three decisions. Each carries the pot as faced: the blinds (30), everything in before the call (250), then the pot at the flop bet (370).
  expect(hands[3]!.decisions.map(({ street, action, pot, potBigBlinds }) => ({ street, action, pot, potBigBlinds }))).toEqual([
    { street: 'preflop', action: { type: 'raise', raiseTo: 60 }, pot: 30, potBigBlinds: 1.5 },
    { street: 'preflop', action: { type: 'call' }, pot: 250, potBigBlinds: 12.5 },
    { street: 'flop', action: { type: 'bet', betTo: 100 }, pot: 370, potBigBlinds: 18.5 },
  ]);
  expect(hands[3]!.decisions.map(decision => decision.step)).toEqual(['decision-1', 'decision-4', 'decision-6']);
  // Hand 2 was a walk: the User is listed, without a decision. Hand 3's one decision is the fold.
  expect(hands[2]!.decisions).toEqual([]);
  expect(hands[1]!.decisions.map(({ street, action }) => ({ street, action }))).toEqual([{ street: 'preflop', action: { type: 'fold' } }]);

  // A decision opens the Replay of its Hand at its step: that Hand's Replay has the step.
  const decision = hands[3]!.decisions[1]!;
  const replay: TableHandReplay = await (await get(`/api/table-sessions/${t.id}/history/${hands[3]!.handId}`, t.owner)).json();
  expect(replay.steps.map(step => step.state.decisionId)).toContain(decision.decisionId);
  expect(decision.decisionId.endsWith('/' + decision.step)).toBe(true);
});

test("a Sitting lists fifty Hands a page, and its totals cover every page", async () => {
  const t = await practice(await guest('Ann'));
  const scripts = [steal, walk, smallBlindFold];
  for (let index = 0; index < 51; index++) await scripts[index % 3]!(t, clock.now() + minute);
  const first = await sittingHandsOk(t.id, 1, t.owner);
  expect(first).toMatchObject({ total: 51, offset: 0 });
  expect(first.sitting).toMatchObject({ handCount: 51, number: 1 });
  expect(first.hands.map(hand => hand.handNumber)).toEqual(Array.from({ length: 50 }, (_, index) => 51 - index));
  const second = await sittingHandsOk(t.id, 1, t.owner, { offset: 50 });
  expect(second).toMatchObject({ total: 51, offset: 50 });
  expect(second.hands.map(hand => hand.handNumber)).toEqual([1]);
  expect((await sittingHandsOk(t.id, 1, t.owner, { limit: 3, offset: 1 })).hands.map(hand => hand.handNumber)).toEqual([51, 50, 49]);
}, 180_000);

test("a Sitting lists its own Hands only, and a table's Sittings are read by their number", async () => {
  const t = await practice(await guest('Ann'));
  await threeBet(t);
  await walk(t, clock.now() + minute);
  clock.advance(31 * minute);
  await smallBlindFold(t);
  expect((await sittingHandsOk(t.id, 1, t.owner)).hands.map(hand => hand.handNumber)).toEqual([2, 1]);
  const second = await sittingHandsOk(t.id, 2, t.owner);
  expect(second.hands.map(hand => hand.handNumber)).toEqual([3]);
  expect(second.sitting).toMatchObject({ number: 2, latest: true, handCount: 1, net: -10 });
});

test("a User cannot read another User's Sitting, nor one that is not there, nor without signing in", async () => {
  const t = await practice(await guest('Ann'));
  await threeBet(t);
  const stranger = await guest('Ben');
  for (const [number, cookie] of [[1, stranger], [2, t.owner], [0, t.owner], [-1, t.owner], [1.5, t.owner]] as const) {
    const response = await sittingHands(t.id, number, cookie);
    expect(response.status).toBe(404);
    expect((await response.json()).rejection.code).toBe('not-found');
  }
  expect((await sittingHands(randomUUID(), 1, t.owner)).status).toBe(404);
  expect((await sittingHands('not-a-table', 1, t.owner)).status).toBe(404);
  expect((await fetch(`${base}/api/table-sessions/${t.id}/sittings/1/hands`)).status).toBe(401);
  // Hers still reads.
  expect((await sittingHands(t.id, 1, t.owner)).status).toBe(200);
});
