import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, type ConcreteAction, type FoundHands, type ObservableTableSession } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { nameGuest } from './fixtures/guest.js';
import { ManualClock } from './fixtures/clock.js';

// Find hands (ADR-0042): the Hands of every listed Sitting, read through the server's HTTP API, against a real
// PostgreSQL test database. Time stands still until a test moves it, so each script says when its Hand completes.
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
const foundResponse = (cookie: string, query: Record<string, string> = {}, mode = 'practice') => get('/api/sittings/hands?' + new URLSearchParams({ mode, ...query }), cookie);
async function foundOk(cookie: string, query: Record<string, string> = {}): Promise<FoundHands> {
  const response = await foundResponse(cookie, query);
  expect(response.status).toBe(200);
  return response.json();
}
/** Each group as "<table>#<Sitting number>: <Hand numbers>", where `names` gives each table its letter. */
const outline = (found: FoundHands, names: Record<string, string>) => found.groups.map(group => `${names[group.sitting.tableSessionId]}#${group.sitting.number}: ${group.hands.map(hand => hand.handNumber).join(',')}`);

/**
 * Ann's practice tables, three Sittings in all: A's Sitting 1 (a three-bet pot, Hand 1, and a walk, Hand 2), then B's
 * only Sitting (a three-bet pot), then A's Sitting 2, 31 minutes later (a small blind fold, Hand 3, and a steal, Hand 4).
 */
async function threeSittings() {
  const ann = await guest('Ann');
  const a = await practice(ann), b = await practice(ann);
  await threeBet(a);
  await walk(a, clock.now() + minute);
  clock.advance(10 * minute);
  await threeBet(b);
  clock.advance(31 * minute);
  await smallBlindFold(a);
  await steal(a, clock.now() + minute);
  return { ann, a, b, names: { [a.id]: 'A', [b.id]: 'B' } };
}

test("with no hand filter, every Hand of every listed Sitting comes newest first, grouped under its Sitting with the Sitting's facts", async () => {
  const { ann, names } = await threeSittings();
  const found = await foundOk(ann);
  expect(outline(found, names)).toEqual(['A#2: 4,3', 'B#1: 1', 'A#1: 2,1']);
  expect([found.mode, found.listedSittings, found.total, found.sittings, found.offset]).toEqual(['practice', 3, 5, 3, 0]);
  expect(found.groups.map(group => [group.sitting.number, group.sitting.handCount, group.sitting.matchingHandCount, group.sitting.latest])).toEqual([[2, 2, 2, true], [1, 1, 1, true], [1, 2, 2, false]]);
  // A Hand is the Hand a Sitting's own sheet lists: its Position, cards, decisions and net result.
  expect(found.groups[0]!.hands.map(hand => [hand.position, hand.net, hand.holeCards.length, hand.decisions.length])).toEqual([['BTN', 30, 2, 1], ['SB', -10, 2, 1]]);
  expect(found.groups[2]!.hands.map(hand => [hand.position, hand.net, hand.decisions.length])).toEqual([['BB', 10, 0], ['BTN', 190, 3]]);
});

test("the Sitting filters choose which Sittings Find hands covers, as they choose the ledger's rows", async () => {
  const { ann, a, b, names } = await threeSittings();
  expect(outline(await foundOk(ann, { tables: b.id }), names)).toEqual(['B#1: 1']);
  expect(outline(await foundOk(ann, { tables: a.id }), names)).toEqual(['A#2: 4,3', 'A#1: 2,1']);
  const ledger = await (await get('/api/sittings?mode=practice&tables=' + a.id, ann)).json();
  expect((await foundOk(ann, { tables: a.id })).listedSittings).toBe(ledger.total);
  // Played: the window takes any Sitting partly inside it. Sitting A1 ended before B1 began.
  const b1 = (await foundOk(ann, { tables: b.id })).groups[0]!.sitting;
  expect(outline(await foundOk(ann, { windowFrom: String(b1.startedAt) }), names)).toEqual(['A#2: 4,3', 'B#1: 1']);
  // Result: every Sitting here was won, so Lost lists none; Won lists all.
  expect(await foundOk(ann, { result: 'lost' })).toMatchObject({ listedSittings: 0, total: 0, sittings: 0, groups: [] });
  expect((await foundOk(ann, { result: 'won' })).listedSittings).toBe(3);
});

test("the hand filters narrow the Hands across Sittings, counting Hands and the Sittings that have them, and each decision says whether it matched", async () => {
  const { ann, a, names } = await threeSittings();
  const fold = await foundOk(ann, { action: 'fold' });
  expect(outline(fold, names)).toEqual(['A#2: 3']);
  expect([fold.listedSittings, fold.total, fold.sittings]).toEqual([3, 1, 1]);
  // The Sitting header still says "n of m hands": the Hands matching, of all it has.
  expect([fold.groups[0]!.sitting.matchingHandCount, fold.groups[0]!.sitting.handCount]).toEqual([1, 2]);

  const raise = await foundOk(ann, { action: 'raise' });
  expect(outline(raise, names)).toEqual(['A#2: 4', 'B#1: 1', 'A#1: 1']);
  expect([raise.total, raise.sittings]).toEqual([3, 3]);
  // Hand 1 had a raise, a call and a bet; only the raise matched.
  expect(raise.groups[1]!.hands[0]!.decisions.map(decision => decision.matches)).toEqual([true, false, false]);

  // Position drops the Hands from others; a decision filter drops a Hand with no decision (the walk).
  expect(outline(await foundOk(ann, { position: 'BTN' }), names)).toEqual(['A#2: 4', 'B#1: 1', 'A#1: 1']);
  expect(outline(await foundOk(ann, { street: 'flop' }), names)).toEqual(['B#1: 1', 'A#1: 1']);
  expect(await foundOk(ann, { street: 'river' })).toMatchObject({ listedSittings: 3, total: 0, sittings: 0, groups: [] });
  // Sitting and hand filters together.
  expect(outline(await foundOk(ann, { action: 'raise', tables: a.id }), names)).toEqual(['A#2: 4', 'A#1: 1']);
});

test("Find hands lists fifty Hands a page, across Sittings, and a Sitting split by the page break is in both pages", async () => {
  const ann = await guest('Ann');
  const t = await practice(ann);
  const scripts = [steal, walk, smallBlindFold];
  for (let index = 0; index < 51; index++) await scripts[index % 3]!(t, clock.now() + minute);
  clock.advance(31 * minute);
  await steal(t);
  const names = { [t.id]: 'T' };
  const first = await foundOk(ann);
  expect([first.total, first.sittings, first.listedSittings, first.offset]).toEqual([52, 2, 2, 0]);
  expect(outline(first, names)).toEqual(['T#2: 52', 'T#1: ' + Array.from({ length: 49 }, (_, index) => 51 - index).join(',')]);
  const second = await foundOk(ann, { offset: '50' });
  expect([second.total, second.offset]).toEqual([52, 50]);
  expect(outline(second, names)).toEqual(['T#1: 2,1']);
  // The Sitting's totals are the whole Sitting's, whichever page it appears on.
  expect(second.groups[0]!.sitting).toMatchObject({ number: 1, handCount: 51, matchingHandCount: 51 });
  expect(outline(await foundOk(ann, { limit: '3', offset: '1' }), names)).toEqual(['T#1: 51,50,49']);
}, 240_000);

test("Find hands covers one mode's Sittings, only the User's, and only when signed in", async () => {
  const { ann, names } = await threeSittings();
  expect(outline(await foundOk(ann), names)).toHaveLength(3);
  expect(await (await foundResponse(ann, {}, 'online')).json()).toMatchObject({ mode: 'online', listedSittings: 0, total: 0, groups: [] });
  expect(await foundOk(await guest('Ben'))).toMatchObject({ listedSittings: 0, total: 0, sittings: 0, groups: [] });
  for (const query of ['', '?mode=', '?mode=all', '?mode=practice,online']) {
    const response = await get('/api/sittings/hands' + query, ann);
    expect(response.status).toBe(400);
    expect((await response.json()).rejection.code).toBe('invalid-mode');
  }
  expect((await fetch(base + '/api/sittings/hands?mode=practice')).status).toBe(401);
});
