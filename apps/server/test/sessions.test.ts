import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import WebSocket from 'ws';
import type { ObservableTable, ServerLiveMessage, Sessions, TableHistory, TableMode } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableControllerCommands } from '../src/mutations.js';
import { idleTableCloseMs, idleTableSweepMs } from '../src/closing.js';
import { ManualClock } from './fixtures/clock.js';
import { practiceScripts, type ScriptedTable } from './fixtures/practice-scripts.js';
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
let controller: TableControllerCommands;
beforeAll(async () => {
  await administration.query('CREATE SCHEMA "' + schema + '"');
  server = await createServer({ journalConnectionTimeoutMs: 10_000, clock, automaticBots: false, databaseUrl: databaseUrl!, schema, onControllerCommandsReady: commands => { controller = commands; } });
  base = await server.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => { await server?.close(); await administration.query('DROP SCHEMA "' + schema + '" CASCADE'); await administration.end(); });

const { guest, get, post, practice, turn, deal, threeBet, walk, smallBlindFold, steal } = practiceScripts({ base: () => base, clock, controller: () => controller });
type Table = ScriptedTable;
const minute = 60_000, hour = 60 * minute;

/** The User's Sessions in one mode, a page of them. */
async function sessions(cookie: string, mode: TableMode, page: { limit?: number; offset?: number } = {}, filter: Record<string, string> = {}): Promise<Sessions> {
  const query = new URLSearchParams({ mode, ...filter,...(page.limit !== undefined ? { limit: String(page.limit) } : {}), ...(page.offset !== undefined ? { offset: String(page.offset) } : {}) });
  const response = await get('/api/sessions?' + query, cookie);
  expect(response.status).toBe(200);
  return response.json();
}
const tableHistory = async (id: string, cookie: string): Promise<TableHistory> => (await get('/api/tables/' + id + '/history', cookie)).json();



test("a User's Hands at one table on two evenings are two Sessions, numbered 1 and 2 at that table, newest first", async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  await walk(t, clock.now() + 20 * minute);
  clock.advance(22 * hour);
  await smallBlindFold(t);
  await steal(t, clock.now() + 25 * minute);
  const times = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect(times).toHaveLength(4);

  const { sessions: listed, total } = await sessions(t.owner, 'practice');
  expect(total).toBe(2);
  expect(listed).toEqual([
    { tableId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 2, startedAt: times[2], endedAt: times[3], handCount: 2, matchingHandCount: 2, net: -10 + 30, latest: true },
    { tableId: t.id, mode: 'practice', seatCount: 3, stakes: { smallBlind: 10, bigBlind: 20, ante: 0 }, number: 1, startedAt: times[0], endedAt: times[1], handCount: 2, matchingHandCount: 2, net: 190 + 10, latest: false },
  ]);
});

test('Hands 29 minutes apart stay one Session, and 30 minutes or more apart start a new one', async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  const first = clock.now();
  await walk(t, first + 29 * minute);
  await smallBlindFold(t, first + 29 * minute + 30 * minute);
  await steal(t, first + 29 * minute + 30 * minute + 31 * minute);
  const times = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect(times).toEqual([first, first + 29 * minute, first + 59 * minute, first + 90 * minute]);
  const listed = (await sessions(t.owner, 'practice')).sessions.map(({ number, startedAt, endedAt, handCount }) => ({ number, startedAt, endedAt, handCount }));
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
  const created = await (await post('/api/tables', ann, { requestId: randomUUID(), mode: 'online', configuration: stakes })).json();
  const id = created.tableId as string;
  const players: Player[] = [{ cookie: ann, participantId: created.bindings[0].participantId as string }];
  for (const name of ['Ben', 'Cy']) {
    const cookie = await guest(name);
    const joined = await (await post('/api/tables/' + id + '/join-table', cookie, { requestId: randomUUID() })).json();
    players.push({ cookie, participantId: joined.participantId as string });
  }
  const [a, b, c] = players as [Player, Player, Player];
  const view = async (cookie = ann): Promise<ObservableTable> => (await get('/api/tables/' + id, cookie)).json();
  const as = async (cookie: string, kind: string, fields: object = {}) => post('/api/tables/' + id + '/' + kind, cookie, { requestId: randomUUID(), expectedPokerRevision: (await view(cookie)).pokerRevision, ...fields });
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

test('at an Online Table, leaving and rejoining within the gap stays one Session, and the Hands played meanwhile are not in it', async () => {
  const t = await online(await guest('Ann'));
  await t.playHand('hand-1');
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');
  // Ben comes back through the Join Link as the same Participant, sits down and is dealt in again.
  expect(await (await post('/api/tables/' + t.id + '/join-table', t.ben.cookie, { requestId: randomUUID() })).json()).toMatchObject({ ok: true, participantId: t.ben.participantId });
  await connectLive(base, t.ben.cookie, t.id);
  expect((await t.as(t.ben.cookie, 'seat-participant', { participantId: t.ben.participantId, seat: 2 })).status).toBe(200);
  await t.playHand('hand-3');
  const hands = (await tableHistory(t.id, t.ben.cookie)).hands;
  expect(hands.map(hand => hand.viewerDealtIn)).toEqual([true, false, true]);
  // A Hand Ben was not dealt into has no net result for him.
  expect(hands.map(hand => typeof hand.viewerNet)).toEqual(['number', 'undefined', 'number']);

  const ben = await sessions(t.ben.cookie, 'online');
  expect(ben.sessions).toEqual([expect.objectContaining({ tableId: t.id, number: 1, startedAt: hands[0]!.completedAt, endedAt: hands[2]!.completedAt, handCount: 2, net: hands[0]!.viewerNet! + hands[2]!.viewerNet! })]);
  // Ann and Cy played all three.
  expect((await sessions(t.ann.cookie, 'online')).sessions).toEqual([expect.objectContaining({ number: 1, handCount: 3 })]);
});

test("only a table's latest Session is flagged latest, Sessions are the User's own in one mode, and a former Participant and a Closed Table's Sessions stay readable", async () => {
  const ann = await guest('Ann');
  const mine = await practice(ann, 3);
  await threeBet(mine);
  clock.advance(2 * hour);
  await walk(mine);
  const t = await online(ann);
  await t.playHand('hand-1');
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');

  const practiceSessions = await sessions(ann, 'practice');
  expect(practiceSessions.sessions.map(({ tableId, number, latest }) => ({ tableId, number, latest }))).toEqual([
    { tableId: mine.id, number: 2, latest: true },
    { tableId: mine.id, number: 1, latest: false },
  ]);
  expect(practiceSessions).toMatchObject({ mode: 'practice', total: 2, tableIds: [mine.id] });
  // The Online page lists the Online Table only, and the Practice page never lists it.
  const onlineSessions = await sessions(ann, 'online');
  expect(onlineSessions).toMatchObject({ mode: 'online', total: 1, tableIds: [t.id] });
  expect(onlineSessions.sessions).toEqual([expect.objectContaining({ tableId: t.id, mode: 'online', number: 1, handCount: 2, latest: true })]);
  // Cy has only the Online Table; Ben, who left, still reads the one Hand he played there; Dee, never at either, has none.
  expect((await sessions(t.cy.cookie, 'online')).sessions).toEqual([expect.objectContaining({ tableId: t.id, handCount: 2 })]);
  expect((await sessions(t.cy.cookie, 'practice'))).toMatchObject({ total: 0, sessions: [], tableIds: [] });
  const ben = (await sessions(t.ben.cookie, 'online')).sessions;
  expect(ben).toEqual([expect.objectContaining({ tableId: t.id, handCount: 1, latest: true })]);
  expect((await sessions(await guest('Dee'), 'online')).total).toBe(0);

  // Nobody plays for a day: the table closes, and every former Participant still reads their Sessions there.
  for (const player of [t.ann, t.cy]) expect((await t.as(player.cookie, 'stand-up-participant', { participantId: player.participantId })).status).toBe(200);
  for (const connection of t.live) await connection.close();
  await expect.poll(() => { clock.advance(minute); return controller.loadedTables().includes(t.id); }).toBe(false);
  clock.advance(idleTableCloseMs + idleTableSweepMs);
  await expect.poll(async () => (await tableHistory(t.id, ann)).closed).toBe(true);
  expect((await sessions(ann, 'online')).sessions).toEqual(onlineSessions.sessions);
  expect((await sessions(t.ben.cookie, 'online')).sessions).toEqual(ben);
});

test('a Session asks for its mode, and a stranger to the service has no Sessions to read', async () => {
  const ann = await guest('Ann');
  for (const query of ['', '?mode=', '?mode=all', '?mode=practice,online']) {
    const response = await get('/api/sessions' + query, ann);
    expect(response.status).toBe(400);
    expect((await response.json()).rejection.code).toBe('invalid-mode');
  }
  expect((await fetch(base + '/api/sessions?mode=practice')).status).toBe(401);
});

test("each Hand gives the viewer's net result in chips, payouts and uncalled bets back less what they put in, and a Session's is their total", async () => {
  const t = await practice(await guest('Ann'), 3);
  await threeBet(t);
  await walk(t);
  await smallBlindFold(t);
  const { hands } = await tableHistory(t.id, t.owner);
  // Won: in for 280 (raise to 60, call to 180, bet 100), the 100 came back uncalled, and the pot of 370 is theirs.
  // No decision: in for the big blind, 20, which came back but for the 10 called by nobody, and the pot of the blinds, 20.
  // Lost: the small blind, 10.
  expect(hands.map(hand => [hand.handNumber, hand.viewerNet])).toEqual([[1, 190], [2, 10], [3, -10]]);
  expect((await sessions(t.owner, 'practice')).sessions).toEqual([expect.objectContaining({ number: 1, handCount: 3, net: 190 })]);
});

test('Sessions come newest first, ten to a page', async () => {
  const t = await practice(await guest('Ann'), 3);
  const scripts = [threeBet, walk, smallBlindFold];
  for (let index = 0; index < 12; index++) {
    await scripts[index % 3]!(t);
    clock.advance(31 * minute);
  }
  const first = await sessions(t.owner, 'practice');
  expect(first).toMatchObject({ total: 12, offset: 0 });
  expect(first.sessions.map(session => session.number)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  expect(first.sessions.map(session => session.latest)).toEqual([true, ...Array(9).fill(false)]);
  const second = await sessions(t.owner, 'practice', { offset: 10 });
  expect(second).toMatchObject({ total: 12, offset: 10, tableIds: [t.id] });
  expect(second.sessions.map(session => session.number)).toEqual([2, 1]);
  expect((await sessions(t.owner, 'practice', { limit: 3, offset: 1 })).sessions.map(session => session.number)).toEqual([11, 10, 9]);
  expect((await sessions(t.owner, 'practice', { offset: 12 })).sessions).toEqual([]);
}, 60_000);

// ---- the Session filters: Table, Played, Result ----------------------------------------------------------------------
/**
 * Ann's Practice Tables. Table A has two Sessions: one won (+200: a three-bet pot and a walk, 20 minutes apart) and one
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
  const byKey = new Map((await sessions(ann, 'practice')).sessions.map(session => [`${session.tableId === a.id ? 'A' : 'B'}${session.number}`, session]));
  return { ann, a, b, session: (key: string) => byKey.get(key)! };
}
const keysOf = (listed: Sessions, ledger: { a: Table }) => listed.sessions.map(session => `${session.tableId === ledger.a.id ? 'A' : 'B'}${session.number}`).sort();

test('the Table filter admits only the Sessions at the chosen tables, and the count follows it while the choices stay whole', async () => {
  const ledger = await filteredLedger();
  const { ann, a, b } = ledger;
  expect(keysOf(await sessions(ann, 'practice'), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  const onlyA = await sessions(ann, 'practice', {}, { tables: a.id });
  expect(keysOf(onlyA, ledger)).toEqual(['A1', 'A2']);
  // Every table with a Session stays on offer, so a chosen table can be unchosen; the totals follow the filter.
  expect(onlyA).toMatchObject({ total: 2, hands: 3, tableIds: expect.arrayContaining([a.id, b.id]) });
  expect(keysOf(await sessions(ann, 'practice', {}, { tables: `${a.id},${b.id}` }), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  expect(await sessions(ann, 'practice', {}, { tables: 'no-such-table' })).toMatchObject({ total: 0, hands: 0, sessions: [] });
  expect((await sessions(ann, 'practice')).hands).toBe(6);
});

test('the Played filter admits a Session when any part of it falls in the range, at either edge', async () => {
  const ledger = await filteredLedger();
  const { ann } = ledger;
  const a1 = ledger.session('A1'), a2 = ledger.session('A2');
  const played = async (from?: number, to?: number) => keysOf(await sessions(ann, 'practice', {}, { ...(from !== undefined ? { windowFrom: String(from) } : {}), ...(to !== undefined ? { windowTo: String(to) } : {}) }), ledger);
  // A range ending exactly where A1 starts, or starting exactly where it ends, still touches it.
  expect(await played(undefined, a1.startedAt)).toEqual(['A1']);
  expect(await played(a1.endedAt, a1.endedAt)).toEqual(['A1']);
  expect(await played(undefined, a1.startedAt - 1)).toEqual([]);
  expect(await played(a1.endedAt + 1, a2.startedAt - 1)).toEqual([]);
  // A range inside A1's span, between its two Hands, admits it though no Hand completed in the range.
  expect(await played(a1.startedAt + minute, a1.startedAt + 2 * minute)).toEqual(['A1']);
  // A range that starts inside A1 and runs on reaches the Sessions after it.
  expect(await played(a1.endedAt - minute, a2.startedAt)).toEqual(['A1', 'A2']);
  expect(await played(a2.endedAt)).toEqual(['A2', 'B1', 'B2']);
});

test('Won admits the Sessions with a net above zero, Lost those below it, and a Session that broke even is in neither', async () => {
  const ledger = await filteredLedger();
  const { ann } = ledger;
  expect(ledger.session('B2').net).toBe(0);
  expect(keysOf(await sessions(ann, 'practice', {}, { result: 'won' }), ledger)).toEqual(['A1', 'B1']);
  expect(keysOf(await sessions(ann, 'practice', {}, { result: 'lost' }), ledger)).toEqual(['A2']);
  expect(keysOf(await sessions(ann, 'practice'), ledger)).toEqual(['A1', 'A2', 'B1', 'B2']);
  // The filters combine: Won at table B only.
  expect(keysOf(await sessions(ann, 'practice', {}, { result: 'won', tables: ledger.b.id }), ledger)).toEqual(['B1']);
  // Paging applies after filtering.
  const paged = await sessions(ann, 'practice', { limit: 1, offset: 1 }, { result: 'won' });
  expect(paged).toMatchObject({ total: 2, offset: 1, hands: 3 });
  expect(paged.sessions).toHaveLength(1);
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

test('completing a Hand at a Practice Table tells the User on their user channel, and the next read shows it in its Session with the count, span and net result', async () => {
  const t = await practice(await guest('Ann'), 3);
  const tab = await listen(t.owner);
  await threeBet(t);
  await expect.poll(() => tab.completed()).toEqual([{ type: 'hand-completed', tableId: t.id, mode: 'practice' }]);
  const first = (await tableHistory(t.id, t.owner)).hands[0]!.completedAt;
  expect((await sessions(t.owner, 'practice')).sessions).toEqual([expect.objectContaining({ tableId: t.id, number: 1, startedAt: first, endedAt: first, handCount: 1, net: 190, latest: true })]);

  await walk(t, clock.now() + 20 * minute);
  await expect.poll(() => tab.completed()).toHaveLength(2);
  const second = (await tableHistory(t.id, t.owner)).hands[1]!.completedAt;
  expect((await sessions(t.owner, 'practice')).sessions).toEqual([expect.objectContaining({ number: 1, startedAt: first, endedAt: second, handCount: 2, net: 200 })]);
  // Under a hand filter the row counts the Hands that match: the walk has no decision.
  expect((await sessions(t.owner, 'practice', {}, { street: 'preflop' })).sessions).toEqual([expect.objectContaining({ handCount: 2, matchingHandCount: 1 })]);
  // Dealing, and each decision short of the Hand's end, tells the user channel nothing.
  await deal(t);
  await turn(t, 1, { type: 'fold' });
  await new Promise(resolve => setTimeout(resolve, 60));
  expect(tab.completed()).toHaveLength(2);
});

test('a Hand completing 30 minutes or more after the last one is told the same way and reads as a new Session', async () => {
  const t = await practice(await guest('Ann'), 3);
  const tab = await listen(t.owner);
  await threeBet(t);
  await walk(t, clock.now() + 30 * minute);
  await expect.poll(() => tab.completed()).toHaveLength(2);
  const [first, second] = (await tableHistory(t.id, t.owner)).hands.map(hand => hand.completedAt);
  expect((await sessions(t.owner, 'practice')).sessions.map(({ number, startedAt, endedAt, handCount, net, latest }) => ({ number, startedAt, endedAt, handCount, net, latest }))).toEqual([
    { number: 2, startedAt: second, endedAt: second, handCount: 1, net: 10, latest: true },
    { number: 1, startedAt: first, endedAt: first, handCount: 1, net: 190, latest: false },
  ]);
});

test('at an Online Table every User dealt into a completed Hand is told of it, and a User who left before it was dealt is not', async () => {
  const t = await online(await guest('Ann'));
  const [ann, ben, cy] = t.live as [LiveConnection, LiveConnection, LiveConnection];
  const notice = { type: 'hand-completed', tableId: t.id, mode: 'online' };
  await t.playHand('hand-1');
  for (const connection of [ann, ben, cy]) await expect.poll(() => completedNotices(connection)).toEqual([notice]);
  expect((await t.as(t.ben.cookie, 'leave-table', { participantId: t.ben.participantId })).status).toBe(200);
  await t.playHand('hand-2');
  for (const connection of [ann, cy]) await expect.poll(() => completedNotices(connection)).toEqual([notice, notice]);
  expect(completedNotices(ben)).toEqual([notice]);
  expect((await sessions(t.cy.cookie, 'online')).sessions).toEqual([expect.objectContaining({ tableId: t.id, handCount: 2 })]);
});
