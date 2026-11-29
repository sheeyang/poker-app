import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import WebSocket from 'ws';
import { baselinePlayingStrategy, type ConcreteAction, type ObservableTableSession, type ServerLiveMessage, type Sittings, type TableHistory, type TableMode } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { idleTableCloseMs, idleTableSweepMs } from '../src/closing.js';
import { nameGuest } from './fixtures/guest.js';
import { ManualClock } from './fixtures/clock.js';
import { handEndsAt } from './fixtures/phases.js';
import { announcedCountdown, connectLive, type LiveConnection } from './fixtures/online.js';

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
async function sittings(cookie: string, mode: TableMode, page: { limit?: number; offset?: number } = {}, filter: Record<string, string> = {}): Promise<Sittings> {
  const query = new URLSearchParams({ mode, ...filter,...(page.limit !== undefined ? { limit: String(page.limit) } : {}), ...(page.offset !== undefined ? { offset: String(page.offset) } : {}) });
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
    { tableSessionId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 2, startedAt: times[2], endedAt: times[3], handCount: 2, matchingHandCount: 2, net: -10 + 30, latest: true },
    { tableSessionId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 1, startedAt: times[0], endedAt: times[1], handCount: 2, matchingHandCount: 2, net: 190 + 10, latest: false },
  ]);
});

test('Hands 29 minutes apart stay one Sitting, and 30 minutes or more apart start a new one', async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  const first = clock.now();
  await walk(t, first + 29 * minute);
  await smallBlindFold(t, first + 29 * minute + 30 * minute);
  await steal(t, first + 29 * minute + 30 * minute + 31 * minute);
  const times = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect(times).toEqual([first, first + 29 * minute, first + 59 * minute, first + 90 * minute]);
  const listed = (await sittings(t.owner, 'practice')).sittings.map(({ number, startedAt, endedAt, handCount }) => ({ number, startedAt, endedAt, handCount }));
  expect(listed).toEqual([
    { number: 3, startedAt: times[3], endedAt: times[3], handCount: 1 },
    { number: 2, startedAt: times[2], endedAt: times[2], handCount: 1 },
    { number: 1, startedAt: times[0], endedAt: times[1], handCount: 2 },
  ]);
});

// ---- an Online Table of three players --------------------------------------------------------------------------------
const stakes = { seatCount: 3, smallBlind: 10, bigBlind: 20, minimumBuyIn: 1000, defaultBuyIn: 1000, maximumBuyIn: 1000 };
type Player = { cookie: string; participantId: string };
/**
 * Ann's Online Table, with Ben and Cy joined and seated, all connected, so the table deals by itself. `playHand` checks or
 * calls the next Hand down to its end.
 */
async function online(ann: string) {
  const created = await (await post('/api/table-sessions', ann, { requestId: randomUUID(), mode: 'online', configuration: stakes })).json();
  const id = created.tableSessionId as string;
  const players: Player[] = [{ cookie: ann, participantId: created.bindings[0].participantId as string }];
  for (const name of ['Ben', 'Cy']) {
    const cookie = await guest(name);
    const joined = await (await post('/api/table-sessions/' + id + '/join-table', cookie, { requestId: randomUUID() })).json();
    players.push({ cookie, participantId: joined.participantId as string });
  }
  const [a, b, c] = players as [Player, Player, Player];
  const view = async (cookie = ann): Promise<ObservableTableSession> => (await get('/api/table-sessions/' + id, cookie)).json();
  const as = async (cookie: string, kind: string, fields: object = {}) => post('/api/table-sessions/' + id + '/' + kind, cookie, { requestId: randomUUID(), expectedPokerRevision: (await view(cookie)).pokerRevision, ...fields });
  const live = [];
  for (const player of players) live.push(await connectLive(base, player.cookie, id));
  for (const [seat, player] of players.entries()) expect((await as(player.cookie, 'seat-participant', { participantId: player.participantId, seat: seat + 1 })).status).toBe(200);
  const cookieOf = (participantId: string) => players.find(player => player.participantId === participantId)!.cookie;
  async function playHand(handId: string) {
    await expect.poll(async () => (await view()).schedule.nextHandCountdown).toBeDefined();
    clock.advanceTo((await announcedCountdown(() => view())).endsAt);
    await expect.poll(async () => (await view()).view.state.handId).toBe(handId);
    for (let current = await view(); current.view.state.status === 'active-hand'; current = await view()) {
      const window = current.schedule.actionWindow!;
      if (clock.now() < window.opensAt) clock.advanceTo(window.opensAt);
      const actor = window.participantId, own = await view(cookieOf(actor));
      expect((await as(cookieOf(actor), 'act', { participantId: actor, action: { type: own.view.state.legalActions.some(legal => legal.type === 'check') ? 'check' : 'call' } })).status).toBe(200);
    }
    clock.advanceTo(handEndsAt(await view()));
  }
  return { id, ann: a, ben: b, cy: c, view, as, live, playHand };
}

test('at an Online Table, leaving and rejoining within the gap stays one Sitting, and the Hands played meanwhile are not in it', async () => {
  const t = await online(await guest('Ann'));
  await t.playHand('hand-1');
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');
  // Ben comes back through the Join Link as the same Participant, sits down and is dealt in again.
  expect(await (await post('/api/table-sessions/' + t.id + '/join-table', t.ben.cookie, { requestId: randomUUID() })).json()).toMatchObject({ ok: true, participantId: t.ben.participantId });
  await connectLive(base, t.ben.cookie, t.id);
  expect((await t.as(t.ben.cookie, 'seat-participant', { participantId: t.ben.participantId, seat: 2 })).status).toBe(200);
  await t.playHand('hand-3');
  const hands = (await tableHistory(t.id, t.ben.cookie)).hands;
  expect(hands.map(hand => hand.viewerDealtIn)).toEqual([true, false, true]);
  // A Hand Ben was not dealt into has no net result for him.
  expect(hands.map(hand => typeof hand.viewerNet)).toEqual(['number', 'undefined', 'number']);

  const ben = await sittings(t.ben.cookie, 'online');
  expect(ben.sittings).toEqual([expect.objectContaining({ tableSessionId: t.id, number: 1, startedAt: hands[0]!.completedAt, endedAt: hands[2]!.completedAt, handCount: 2, net: hands[0]!.viewerNet! + hands[2]!.viewerNet! })]);
  // Ann and Cy played all three.
  expect((await sittings(t.ann.cookie, 'online')).sittings).toEqual([expect.objectContaining({ number: 1, handCount: 3 })]);
});

test("only a table's latest Sitting is flagged latest, Sittings are the User's own in one mode, and a former Participant and a Closed Table's Sittings stay readable", async () => {
  const ann = await guest('Ann');
  const mine = await practice(ann, 3);
  await threeBet(mine);
  clock.advance(2 * hour);
  await walk(mine);
  const t = await online(ann);
  await t.playHand('hand-1');
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');

  const practiceSittings = await sittings(ann, 'practice');
  expect(practiceSittings.sittings.map(({ tableSessionId, number, latest }) => ({ tableSessionId, number, latest }))).toEqual([
    { tableSessionId: mine.id, number: 2, latest: true },
    { tableSessionId: mine.id, number: 1, latest: false },
  ]);
  expect(practiceSittings).toMatchObject({ mode: 'practice', total: 2, tableSessionIds: [mine.id] });
  // The Online page lists the Online Table only, and the Practice page never lists it.
  const onlineSittings = await sittings(ann, 'online');
  expect(onlineSittings).toMatchObject({ mode: 'online', total: 1, tableSessionIds: [t.id] });
  expect(onlineSittings.sittings).toEqual([expect.objectContaining({ tableSessionId: t.id, mode: 'online', number: 1, handCount: 2, latest: true })]);
  // Cy has only the Online Table; Ben, who left, still reads the one Hand he played there; Dee, never at either, has none.
  expect((await sittings(t.cy.cookie, 'online')).sittings).toEqual([expect.objectContaining({ tableSessionId: t.id, handCount: 2 })]);
  expect((await sittings(t.cy.cookie, 'practice'))).toMatchObject({ total: 0, sittings: [], tableSessionIds: [] });
  const ben = (await sittings(t.ben.cookie, 'online')).sittings;
  expect(ben).toEqual([expect.objectContaining({ tableSessionId: t.id, handCount: 1, latest: true })]);
  expect((await sittings(await guest('Dee'), 'online')).total).toBe(0);

  // Nobody plays for a day: the table closes, and every former Participant still reads their Sittings there.
  for (const player of [t.ann, t.cy]) expect((await t.as(player.cookie, 'stand-up-participant', { participantId: player.participantId })).status).toBe(200);
  for (const connection of t.live) await connection.close();
  await expect.poll(() => { clock.advance(minute); return controller.loadedTables().includes(t.id); }).toBe(false);
  clock.advance(idleTableCloseMs + idleTableSweepMs);
  await expect.poll(async () => (await tableHistory(t.id, ann)).closed).toBe(true);
  expect((await sittings(ann, 'online')).sittings).toEqual(onlineSittings.sittings);
  expect((await sittings(t.ben.cookie, 'online')).sittings).toEqual(ben);
});

test('a Sitting asks for its mode, and a stranger to the service has no Sittings to read', async () => {
  const ann = await guest('Ann');
  for (const query of ['', '?mode=', '?mode=all', '?mode=practice,online']) {
    const response = await get('/api/sittings' + query, ann);
    expect(response.status).toBe(400);
    expect((await response.json()).rejection.code).toBe('invalid-mode');
  }
  expect((await fetch(base + '/api/sittings?mode=practice')).status).toBe(401);
});

test("each Hand gives the viewer's net result in chips, payouts and uncalled bets back less what they put in, and a Sitting's is their total", async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  await walk(t);
  await smallBlindFold(t);
  const { hands } = await tableHistory(t.id, t.owner);
  // Won: in for 280 (raise to 60, call to 180, bet 100), the 100 came back uncalled, and the pot of 370 is theirs.
  // No decision: in for the big blind, 20, which came back but for the 10 called by nobody, and the pot of the blinds, 20.
  // Lost: the small blind, 10.
  expect(hands.map(hand => [hand.handNumber, hand.viewerNet])).toEqual([[1, 190], [2, 10], [3, -10]]);
  expect((await sittings(t.owner, 'practice')).sittings).toEqual([expect.objectContaining({ number: 1, handCount: 3, net: 190 })]);
});

test('Sittings come newest first, ten to a page', async () => {
  const t = await practice(await guest('Ann'), 3);
  const scripts = [threeBet, walk, smallBlindFold];
  for (let index = 0; index < 12; index++) {
    await scripts[index % 3]!(t);
    clock.advance(31 * minute);
  }
  const first = await sittings(t.owner, 'practice');
  expect(first).toMatchObject({ total: 12, offset: 0 });
  expect(first.sittings.map(sitting => sitting.number)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  expect(first.sittings.map(sitting => sitting.latest)).toEqual([true, ...Array(9).fill(false)]);
  const second = await sittings(t.owner, 'practice', { offset: 10 });
  expect(second).toMatchObject({ total: 12, offset: 10, tableSessionIds: [t.id] });
  expect(second.sittings.map(sitting => sitting.number)).toEqual([2, 1]);
  expect((await sittings(t.owner, 'practice', { limit: 3, offset: 1 })).sittings.map(sitting => sitting.number)).toEqual([11, 10, 9]);
  expect((await sittings(t.owner, 'practice', { offset: 12 })).sittings).toEqual([]);
}, 60_000);

// ---- the Sitting filters: Table, Played, Result ----------------------------------------------------------------------
/**
 * Ann's Practice Tables. Table A has two Sittings: one won (+200: a three-bet pot and a walk, 20 minutes apart) and one
 * lost (-10, a small blind folded the next evening). Table B has one won (+30) and one that broke exactly even (+10 and -10).
 */
async function filteredLedger() {
  const ann = await guest('Ann');
  const a = await practice(ann, 3);
  await threeBet(a);
  await walk(a, clock.now() + 20 * minute);
  clock.advance(22 * hour);
  await smallBlindFold(a);
  clock.advance(2 * hour);
  const b = await practice(ann, 3);
  await steal(b);
  clock.advance(3 * hour);
  await walk(b);
  clock.advance(minute);
  await smallBlindFold(b);
  const byKey = new Map((await sittings(ann, 'practice')).sittings.map(sitting => [`${sitting.tableSessionId === a.id ? 'A' : 'B'}${sitting.number}`, sitting]));
  return { ann, a, b, sitting: (key: string) => byKey.get(key)! };
}
const keysOf = (listed: Sittings, ledger: { a: Table }) => listed.sittings.map(sitting => `${sitting.tableSessionId === ledger.a.id ? 'A' : 'B'}${sitting.number}`).sort();

test('the Table filter admits only the Sittings at the chosen tables, and the count follows it while the choices stay whole', async () => {
  const ledger = await filteredLedger();
  const { ann, a, b } = ledger;
  expect(keysOf(await sittings(ann, 'practice'), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  const onlyA = await sittings(ann, 'practice', {}, { tables: a.id });
  expect(keysOf(onlyA, ledger)).toEqual(['A1', 'A2']);
  // Every table with a Sitting stays on offer, so a chosen table can be unchosen; the totals follow the filter.
  expect(onlyA).toMatchObject({ total: 2, hands: 3, tableSessionIds: expect.arrayContaining([a.id, b.id]) });
  expect(keysOf(await sittings(ann, 'practice', {}, { tables: `${a.id},${b.id}` }), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  expect(await sittings(ann, 'practice', {}, { tables: 'no-such-table' })).toMatchObject({ total: 0, hands: 0, sittings: [] });
  expect((await sittings(ann, 'practice')).hands).toBe(6);
});

test('the Played filter admits a Sitting when any part of it falls in the range, at either edge', async () => {
  const ledger = await filteredLedger();
  const { ann } = ledger;
  const a1 = ledger.sitting('A1'), a2 = ledger.sitting('A2');
  const played = async (from?: number, to?: number) => keysOf(await sittings(ann, 'practice', {}, { ...(from !== undefined ? { windowFrom: String(from) } : {}), ...(to !== undefined ? { windowTo: String(to) } : {}) }), ledger);
  // A range ending exactly where A1 starts, or starting exactly where it ends, still touches it.
  expect(await played(undefined, a1.startedAt)).toEqual(['A1']);
  expect(await played(a1.endedAt, a1.endedAt)).toEqual(['A1']);
  expect(await played(undefined, a1.startedAt - 1)).toEqual([]);
  expect(await played(a1.endedAt + 1, a2.startedAt - 1)).toEqual([]);
  // A range inside A1's span, between its two Hands, admits it though no Hand completed in the range.
  expect(await played(a1.startedAt + minute, a1.startedAt + 2 * minute)).toEqual(['A1']);
  // A range that starts inside A1 and runs on reaches the Sittings after it.
  expect(await played(a1.endedAt - minute, a2.startedAt)).toEqual(['A1', 'A2']);
  expect(await played(a2.endedAt)).toEqual(['A2', 'B1', 'B2']);
});

test('Won admits the Sittings with a net above zero, Lost those below it, and a Sitting that broke even is in neither', async () => {
  const ledger = await filteredLedger();
  const { ann } = ledger;
  expect(ledger.sitting('B2').net).toBe(0);
  expect(keysOf(await sittings(ann, 'practice', {}, { result: 'won' }), ledger)).toEqual(['A1', 'B1']);
  expect(keysOf(await sittings(ann, 'practice', {}, { result: 'lost' }), ledger)).toEqual(['A2']);
  expect(keysOf(await sittings(ann, 'practice'), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  // The filters combine: Won at table B only.
  expect(keysOf(await sittings(ann, 'practice', {}, { result: 'won', tables: ledger.b.id }), ledger)).toEqual(['B1']);
  // Paging applies after filtering.
  const paged = await sittings(ann, 'practice', { limit: 1, offset: 1 }, { result: 'won' });
  expect(paged).toMatchObject({ total: 2, offset: 1, hands: 3 });
  expect(paged.sittings).toHaveLength(1);
});

// ---- live updates at the Current Table ----------------------------------------------------------------------------
/** One of the User's live connections, subscribed to no table: only their user channel, and what it has received. */
async function listen(cookie: string) {
  const socket = new WebSocket(base.replace('http:', 'ws:') + '/api/live', { headers: { cookie } });
  onTestFinished(() => { socket.terminate(); });
  const messages: ServerLiveMessage[] = [];
  socket.on('error', () => {});
  socket.on('message', data => messages.push(JSON.parse(data.toString())));
  await expect.poll(() => messages[0]).toEqual({ type: 'user-channel-ready' });
  return { completed: () => messages.filter(message => message.type === 'hand-completed') };
}
const completedNotices = (connection: { messages: ServerLiveMessage[] }) => connection.messages.filter(message => message.type === 'hand-completed');

test('completing a Hand at a Practice Table tells the User on their user channel, and the next read shows it in its Sitting with the count, span and net result', async () => {
  const t = await practice(await guest('Ann'), 3);
  const tab = await listen(t.owner);
  await threeBet(t);
  await expect.poll(() => tab.completed()).toEqual([{ type: 'hand-completed', tableSessionId: t.id, mode: 'practice' }]);
  const first = (await tableHistory(t.id, t.owner)).hands[0]!.completedAt;
  expect((await sittings(t.owner, 'practice')).sittings).toEqual([expect.objectContaining({ tableSessionId: t.id, number: 1, startedAt: first, endedAt: first, handCount: 1, net: 190, latest: true })]);

  await walk(t, clock.now() + 20 * minute);
  await expect.poll(() => tab.completed()).toHaveLength(2);
  const second = (await tableHistory(t.id, t.owner)).hands[1]!.completedAt;
  expect((await sittings(t.owner, 'practice')).sittings).toEqual([expect.objectContaining({ number: 1, startedAt: first, endedAt: second, handCount: 2, net: 200 })]);
  // Under a hand filter the row counts the Hands that match: the walk has no decision.
  expect((await sittings(t.owner, 'practice', {}, { street: 'preflop' })).sittings).toEqual([expect.objectContaining({ handCount: 2, matchingHandCount: 1 })]);
  // Dealing, and each decision short of the Hand's end, tells the user channel nothing.
  await deal(t);
  await turn(t, 1, { type: 'fold' });
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(tab.completed()).toHaveLength(2);
});

test('a Hand completing 30 minutes or more after the last one is told the same way and reads as a new Sitting', async () => {
  const t = await practice(await guest('Ann'), 3);
  const tab = await listen(t.owner);
  await threeBet(t);
  await walk(t, clock.now() + 30 * minute);
  await expect.poll(() => tab.completed()).toHaveLength(2);
  const [first, second] = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect((await sittings(t.owner, 'practice')).sittings.map(({ number, startedAt, endedAt, handCount, net, latest }) => ({ number, startedAt, endedAt, handCount, net, latest }))).toEqual([
    { number: 2, startedAt: second, endedAt: second, handCount: 1, net: 10, latest: true },
    { number: 1, startedAt: first, endedAt: first, handCount: 1, net: 190, latest: false },
  ]);
});

test('at an Online Table every User dealt into a completed Hand is told of it, and a User who left before it was dealt is not', async () => {
  const t = await online(await guest('Ann'));
  const [ann, ben, cy] = t.live as [LiveConnection, LiveConnection, LiveConnection];
  const notice = { type: 'hand-completed', tableSessionId: t.id, mode: 'online' };
  await t.playHand('hand-1');
  for (const connection of [ann, ben, cy]) await expect.poll(() => completedNotices(connection)).toEqual([notice]);
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');
  for (const connection of [ann, cy]) await expect.poll(() => completedNotices(connection)).toEqual([notice, notice]);
  expect(completedNotices(ben)).toEqual([notice]);
  expect((await sittings(t.cy.cookie, 'online')).sittings).toEqual([expect.objectContaining({ tableSessionId: t.id, handCount: 2 })]);
});
