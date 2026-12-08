import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FoundHands } from '@poker/contracts';
import { createServer } from '../src/server.js';
import type { TableControllerCommands } from '../src/mutations.js';
import { ManualClock } from './fixtures/clock.js';
import { practiceScripts } from './fixtures/practice-scripts.js';

// Find hands (ADR-0042): the Hands of every listed Session, read through the server's HTTP API, against a real
// PostgreSQL test database. Time stands still until a test moves it, so each script says when its Hand completes.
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


const { guest, get, practice, threeBet, walk, smallBlindFold, steal } = practiceScripts({ base: () => base, clock, controller: () => controller });
const minute = 60_000;

const foundResponse = (cookie: string, query: Record<string, string> = {}, mode = 'practice') => get('/api/sessions/hands?' + new URLSearchParams({ mode, ...query }), cookie);
async function foundOk(cookie: string, query: Record<string, string> = {}): Promise<FoundHands> {
  const response = await foundResponse(cookie, query);
  expect(response.status).toBe(200);
  return response.json();
}
/** Each group as "<table>#<Session number>: <Hand numbers>", where `names` gives each table its letter. */
const outline = (found: FoundHands, names: Record<string, string>) => found.groups.map(group => `${names[group.session.tableId]}#${group.session.number}: ${group.hands.map(hand => hand.handNumber).join(',')}`);

/**
 * Ann's practice tables, three Sessions in all: A's Session 1 (a three-bet pot, Hand 1, and a walk, Hand 2), then B's
 * only Session (a three-bet pot), then A's Session 2, 31 minutes later (a small blind fold, Hand 3, and a steal, Hand 4).
 */
async function threeSessions() {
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

test("with no hand filter, every Hand of every listed Session comes newest first, grouped under its Session with the Session's facts", async () => {
  const { ann, names } = await threeSessions();
  const found = await foundOk(ann);
  expect(outline(found, names)).toEqual(['A#2: 4,3', 'B#1: 1', 'A#1: 2,1']);
  expect([found.mode, found.listedSessions, found.total, found.sessions, found.offset]).toEqual(['practice', 3, 5, 3, 0]);
  expect(found.groups.map(group => [group.session.number, group.session.handCount, group.session.matchingHandCount, group.session.latest])).toEqual([[2, 2, 2, true], [1, 1, 1, true], [1, 2, 2, false]]);
  // A Hand is the Hand a Session's own sheet lists: its Position, cards, decisions and net result.
  expect(found.groups[0]!.hands.map(hand => [hand.position, hand.net, hand.holeCards.length, hand.decisions.length])).toEqual([['BTN', 30, 2, 1], ['SB', -10, 2, 1]]);
  expect(found.groups[2]!.hands.map(hand => [hand.position, hand.net, hand.decisions.length])).toEqual([['BB', 10, 0], ['BTN', 190, 3]]);
});

test("the Session filters choose which Sessions Find hands covers, as they choose the ledger's rows", async () => {
  const { ann, a, b, names } = await threeSessions();
  expect(outline(await foundOk(ann, { tables: b.id }), names)).toEqual(['B#1: 1']);
  expect(outline(await foundOk(ann, { tables: a.id }), names)).toEqual(['A#2: 4,3', 'A#1: 2,1']);
  const ledger = await (await get('/api/sessions?mode=practice&tables=' + a.id, ann)).json();
  expect((await foundOk(ann, { tables: a.id })).listedSessions).toBe(ledger.total);
  // Played: the window takes any Session partly inside it. Session A1 ended before B1 began.
  const b1 = (await foundOk(ann, { tables: b.id })).groups[0]!.session;
  expect(outline(await foundOk(ann, { windowFrom: String(b1.startedAt) }), names)).toEqual(['A#2: 4,3', 'B#1: 1']);
  // Result: every Session here was won, so Lost lists none; Won lists all.
  expect(await foundOk(ann, { result: 'lost' })).toMatchObject({ listedSessions: 0, total: 0, sessions: 0, groups: [] });
  expect((await foundOk(ann, { result: 'won' })).listedSessions).toBe(3);
});

test("the hand filters narrow the Hands across Sessions, counting Hands and the Sessions that have them, and each decision says whether it matched", async () => {
  const { ann, a, names } = await threeSessions();
  const fold = await foundOk(ann, { action: 'fold' });
  expect(outline(fold, names)).toEqual(['A#2: 3']);
  expect([fold.listedSessions, fold.total, fold.sessions]).toEqual([3, 1, 1]);
  // The Session header still says "n of m hands": the Hands matching, of all it has.
  expect([fold.groups[0]!.session.matchingHandCount, fold.groups[0]!.session.handCount]).toEqual([1, 2]);

  const raise = await foundOk(ann, { action: 'raise' });
  expect(outline(raise, names)).toEqual(['A#2: 4', 'B#1: 1', 'A#1: 1']);
  expect([raise.total, raise.sessions]).toEqual([3, 3]);
  // Hand 1 had a raise, a call and a bet; only the raise matched.
  expect(raise.groups[1]!.hands[0]!.decisions.map(decision => decision.matches)).toEqual([true, false, false]);

  // Position drops the Hands from others; a decision filter drops a Hand with no decision (the walk).
  expect(outline(await foundOk(ann, { position: 'BTN' }), names)).toEqual(['A#2: 4', 'B#1: 1', 'A#1: 1']);
  expect(outline(await foundOk(ann, { street: 'flop' }), names)).toEqual(['B#1: 1', 'A#1: 1']);
  expect(await foundOk(ann, { street: 'river' })).toMatchObject({ listedSessions: 3, total: 0, sessions: 0, groups: [] });
  // Session and hand filters together.
  expect(outline(await foundOk(ann, { action: 'raise', tables: a.id }), names)).toEqual(['A#2: 4', 'A#1: 1']);
});

test("Find hands lists fifty Hands a page, across Sessions, and a Session split by the page break is in both pages", async () => {
  const ann = await guest('Ann');
  const t = await practice(ann);
  const scripts = [steal, walk, smallBlindFold];
  for (let index = 0; index < 51; index++) await scripts[index % 3]!(t, clock.now() + minute);
  clock.advance(31 * minute);
  await steal(t);
  const names = { [t.id]: 'T' };
  const first = await foundOk(ann);
  expect([first.total, first.sessions, first.listedSessions, first.offset]).toEqual([52, 2, 2, 0]);
  expect(outline(first, names)).toEqual(['T#2: 52', 'T#1: ' + Array.from({ length: 49 }, (_, index) => 51 - index).join(',')]);
  const second = await foundOk(ann, { offset: '50' });
  expect([second.total, second.offset]).toEqual([52, 50]);
  expect(outline(second, names)).toEqual(['T#1: 2,1']);
  // The Session's totals are the whole Session's, whichever page it appears on.
  expect(second.groups[0]!.session).toMatchObject({ number: 1, handCount: 51, matchingHandCount: 51 });
  expect(outline(await foundOk(ann, { limit: '3', offset: '1' }), names)).toEqual(['T#1: 51,50,49']);
}, 240_000);

test("Find hands covers one mode's Sessions, only the User's, and only when signed in", async () => {
  const { ann, names } = await threeSessions();
  expect(outline(await foundOk(ann), names)).toHaveLength(3);
  expect(await (await foundResponse(ann, {}, 'online')).json()).toMatchObject({ mode: 'online', listedSessions: 0, total: 0, groups: [] });
  expect(await foundOk(await guest('Ben'))).toMatchObject({ listedSessions: 0, total: 0, sessions: 0, groups: [] });
  for (const query of ['', '?mode=', '?mode=all', '?mode=practice,online']) {
    const response = await get('/api/sessions/hands' + query, ann);
    expect(response.status).toBe(400);
    expect((await response.json()).rejection.code).toBe('invalid-mode');
  }
  expect((await fetch(base + '/api/sessions/hands?mode=practice')).status).toBe(401);
});
