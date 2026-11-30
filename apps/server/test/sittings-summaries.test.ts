import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, defaultTrainerConfiguration, highestProbabilityPlayingStrategy, historyFilterParams, type ConcreteAction, type HistoryFilter, type ObservableGameView, type ObservableTableSession, type SittingBreakdown, type SittingHands, type Sittings, type SittingsSummary, type StrategyDescriptor, type TableMode } from '@poker/contracts';
import { HighestProbabilitySelector, type PolicyResult } from '@poker/strategies';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { InstantClock } from './fixtures/clock.js';
import { nameGuest } from './fixtures/guest.js';

// Score Summaries over Sittings (ADR-0042): Summarize all over the Sittings the ledger lists, and Summarize this Sitting.
// Time stands still except at play timers; a test moves it on to start a new Sitting.
const clock = new InstantClock();
const hour = 3_600_000;
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a real PostgreSQL test database.');
const administration = new Pool({ connectionString: databaseUrl });
const fixtures: { close(): Promise<void> }[] = [];
afterAll(async () => { await Promise.all(fixtures.map(fixture => fixture.close())); await administration.end(); });

/** One Reference Strategy Evaluation the fake Strategy was asked for. */
interface Evaluation { readonly decisionId: string; readonly descriptor: StrategyDescriptor; readonly view: ObservableGameView; readonly result: ReturnType<typeof Promise.withResolvers<PolicyResult>>; answered: boolean }
/**
 * The fake Strategy puts all its probability on the passive action, checking or calling. A User who checks or calls
 * therefore scores 1 on both scores, and one who folds scores 0 on both: fold has none of the probability, and ranks
 * last of the two distinct probabilities.
 */
const settle = (view: ObservableGameView): PolicyResult => {
  const action = view.state.legalActions.find(legal => legal.type === 'check' || legal.type === 'call') ?? view.state.legalActions[0]!;
  return { choices: [{ action: { type: action.type } as ConcreteAction, probability: 1 }] };
};

/** A server whose fake Strategy answers at once, until `hold` makes it wait; `fail` makes the next evaluations fail. */
async function fixture(concurrency = 2) {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  await administration.query('CREATE SCHEMA "' + schema + '"');
  const evaluations: Evaluation[] = [];
  let holding = false, failing = 0, failingUnder: StrategyDescriptor | undefined, holdingUnder: StrategyDescriptor | undefined;
  const is = (a: StrategyDescriptor | undefined, b: StrategyDescriptor) => !!a && a.policy.id === b.policy.id && a.selector.id === b.selector.id;
  let controller!: TableSessionControllerCommands;
  const answer = (evaluation: Evaluation) => { evaluation.answered = true; evaluation.result.resolve(settle(evaluation.view)); };
  const server = await createServer({ journalConnectionTimeoutMs: 10_000, clock, databaseUrl: databaseUrl!, schema, automaticBots: false, jobRunnerOptions: { concurrency, maximumQueued: 16 },
    onControllerCommandsReady: commands => { controller = commands; },
    strategyFactory: descriptor => ({ policy: { checkCompatibility: () => ({ compatible: true }), evaluate: view => {
      const evaluation: Evaluation = { decisionId: view.state.decisionId!, descriptor, view, result: Promise.withResolvers<PolicyResult>(), answered: false };
      evaluations.push(evaluation);
      if (is(failingUnder, descriptor)) { evaluation.answered = true; evaluation.result.reject(new Error('Controlled Strategy failure.')); }
      else if (failing > 0) { failing--; evaluation.answered = true; evaluation.result.reject(new Error('Controlled Strategy failure.')); }
      else if (!holding && !is(holdingUnder, descriptor)) answer(evaluation);
      return evaluation.result.promise;
    } }, actionSelector: new HighestProbabilitySelector() }) });
  const base = await server.listen({ host: '127.0.0.1', port: 0 });
  const get = (path: string, cookie: string) => fetch(base + '/api' + path, { headers: { cookie } });
  const post = (path: string, cookie: string, body: unknown) => fetch(base + '/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  async function guest(name = 'Ann') {
    const cookie = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
    await nameGuest(base, cookie, name);
    return cookie;
  }
  /** A heads-up Practice Table of the User's, the User on the button (BTN/SB) and the Bot in the big blind. */
  async function practice(cookie: string) {
    const created = await (await post('/table-sessions', cookie, { requestId: randomUUID(), bots: [{ name: 'Rex', playingStrategy: baselinePlayingStrategy }] })).json();
    const t = { id: created.tableSessionId as string, cookie, player: created.bindings[0].participantId as string, bot: created.bindings[1].participantId as string };
    await command(t, 'seat-participant', { participantId: t.player, seat: 1 });
    await command(t, 'seat-participant', { participantId: t.bot, seat: 4 });
    return t;
  }
  type Table = Awaited<ReturnType<typeof practice>>;
  const read = async (t: Table): Promise<ObservableTableSession> => (await get('/table-sessions/' + t.id, t.cookie)).json();
  async function command(t: Table, kind: string, contents: object = {}) {
    const response = await post('/table-sessions/' + t.id + '/' + kind, t.cookie, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, ...contents });
    expect(response.status).toBe(200);
  }
  const playerAct = (t: Table, action: ConcreteAction) => command(t, 'act', { participantId: t.player, action });
  const botAct = async (t: Table, action: ConcreteAction) => expect(await controller.submitAction(t.id, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, participantId: t.bot, action })).toMatchObject({ ok: true });
  /**
   * A Hand checked down to showdown. On the button the User calls preflop and checks the flop, turn and river: four
   * decisions, each scoring 1.
   */
  async function checkDown(t: Table) {
    await command(t, 'start-hand');
    for (let state = (await read(t)).view.state; state.status === 'active-hand'; state = (await read(t)).view.state) {
      if (state.actorId === t.player) { await playerAct(t, { type: state.legalActions.some(action => action.type === 'check') ? 'check' : 'call' }); continue; }
      const bot = state.participants.find(participant => participant.participantId === t.bot)!, player = state.participants.find(participant => participant.participantId === t.player)!;
      await botAct(t, { type: (bot.wager ?? 0) < (player.wager ?? 0) ? 'call' : 'check' });
    }
  }
  /**
   * A Hand the User folds preflop: one decision, scoring 0. On the button they fold at once; in the big blind (the
   * button moves each Hand) the Bot raises to 60 first, at the default blinds of 10/20.
   */
  async function foldPreflop(t: Table) {
    await command(t, 'start-hand');
    if ((await read(t)).view.state.actorId === t.bot) await botAct(t, { type: 'raise', raiseTo: 60 });
    expect((await read(t)).view.state.actorId).toBe(t.player);
    await playerAct(t, { type: 'fold' });
  }
  const configure = async (cookie: string, referenceStrategy: StrategyDescriptor) => expect((await fetch(base + '/api/trainer-configuration', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: randomUUID(), trainerConfiguration: { ...defaultTrainerConfiguration, referenceStrategy } }) })).status).toBe(200);
  /** Asks for a Score Summary over the decisions of the Sittings of `mode` that `filter` declares, broken down by `breakdown` when it is given. */
  const request = (cookie: string, filter: HistoryFilter = {}, breakdown?: string, strategy?: unknown, mode: TableMode = 'practice') => post('/sittings/summaries', cookie, { mode, filter: historyFilterParams(filter), ...(breakdown ? { breakdown } : {}), ...(strategy !== undefined ? { strategy } : {}) });
  async function summarize(cookie: string, filter: HistoryFilter = {}, breakdown?: SittingBreakdown, strategy?: StrategyDescriptor, mode: TableMode = 'practice'): Promise<SittingsSummary> {
    const response = await request(cookie, filter, breakdown, strategy, mode);
    expect(response.status).toBe(200);
    return response.json();
  }
  const readSummary = (cookie: string, requestId: string) => get('/sittings/summaries/' + requestId, cookie);
  const current = async (cookie: string, requestId: string): Promise<SittingsSummary> => { const response = await readSummary(cookie, requestId); expect(response.status).toBe(200); return response.json(); };
  const retry = (cookie: string, requestId: string) => post('/sittings/summaries/' + requestId + '/retry', cookie, {});
  /** The User's Sittings of `mode`, as the ledger lists them under `filter`. */
  const sittings = async (cookie: string, filter: HistoryFilter = {}, mode: TableMode = 'practice'): Promise<Sittings> => (await get('/sittings?' + new URLSearchParams({ mode, ...historyFilterParams(filter) }), cookie)).json();
  const sittingHands = async (cookie: string, tableSessionId: string, number: number): Promise<SittingHands> => (await get(`/table-sessions/${tableSessionId}/sittings/${number}/hands`, cookie)).json();
  /** Every evaluation asked for so far has answered. */
  const idle = () => expect.poll(() => evaluations.every(evaluation => evaluation.answered)).toBe(true);
  /** The evaluations asked for under `descriptor`, and those of them still waiting for an answer. */
  const under = (descriptor: StrategyDescriptor) => evaluations.filter(evaluation => evaluation.descriptor.policy.id === descriptor.policy.id && evaluation.descriptor.selector.id === descriptor.selector.id);
  const waiting = (descriptor: StrategyDescriptor) => under(descriptor).filter(evaluation => !evaluation.answered);
  return { base, evaluations, guest, practice, read, checkDown, foldPreflop, configure, request, summarize, readSummary, current, retry, sittings, sittingHands, idle, under, waiting, answer,
    hold() { holding = true; },
    release() { holding = false; holdingUnder = undefined; for (const evaluation of evaluations) if (!evaluation.answered) answer(evaluation); },
    fail(count: number) { failing = count; },
    failUnder(descriptor: StrategyDescriptor | undefined) { failingUnder = descriptor; },
    holdUnder(descriptor: StrategyDescriptor | undefined) { holdingUnder = descriptor; },
    async close() { holding = false; await server.close(); await administration.query('DROP SCHEMA "' + schema + '" CASCADE'); },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
let f: Fixture;
beforeAll(async () => { f = await fixture(); fixtures.push(f); });

/**
 * A User with three Practice Sittings. At the first table a Hand checked down (a preflop call, then checks on the flop,
 * turn and river, all scoring 1) is its Sitting 1; two hours later a preflop fold (scoring 0) is its Sitting 2. At the
 * second table a preflop fold (0) is its Sitting 1. Their Reference Strategy is then one no post-action analysis ran
 * under, so every decision needs a new analysis.
 */
async function threeSittings(fixture: Fixture = f) {
  const cookie = await fixture.guest();
  const first = await fixture.practice(cookie);
  await fixture.checkDown(first);
  clock.advance(2 * hour);
  await fixture.foldPreflop(first);
  const second = await fixture.practice(cookie);
  await fixture.foldPreflop(second);
  await fixture.idle();
  await fixture.configure(cookie, highestProbabilityPlayingStrategy);
  const listed = (await fixture.sittings(cookie)).sittings;
  const sitting = (table: { id: string }, number: number) => listed.find(each => each.tableSessionId === table.id && each.number === number)!;
  return { cookie, first, second, sitting };
}
/** What Summarize this Sitting asks for: the Sitting's table, and its span as the window. */
const thisSitting = (sitting: { tableSessionId: string; startedAt: number; endedAt: number }, hand: HistoryFilter = {}): HistoryFilter => ({ ...hand, tables: [sitting.tableSessionId], window: { min: sitting.startedAt, max: sitting.endedAt } });
/** The summary once its whole set's summary and every bucket's have finished. */
async function finished(cookie: string, asked: SittingsSummary, fixture: Fixture = f): Promise<SittingsSummary> {
  await expect.poll(async () => { const now = await fixture.current(cookie, asked.requestId); return [now.summary, ...(now.buckets ?? []).map(bucket => bucket.summary)].every(each => each.status !== 'pending'); }).toBe(true);
  return fixture.current(cookie, asked.requestId);
}
/** How many decisions the whole set's summary covers, and its two means once complete (its status otherwise). */
const scores = (summary: SittingsSummary) => summary.summary.status === 'complete' ? [summary.summary.decisionCount, summary.summary.averages.decisionScore, summary.summary.averages.actionRankScore] : [summary.summary.decisionCount, summary.summary.status];

test('Summarize all covers every decision in the Sittings the ledger lists, and the hand filters narrow it', async () => {
  const { cookie, first, sitting } = await threeSittings();
  // Six decisions: four scoring 1 and two scoring 0.
  const all = await finished(cookie, await f.summarize(cookie));
  expect(all).toMatchObject({ mode: 'practice', referenceStrategy: highestProbabilityPlayingStrategy });
  expect(scores(all)).toEqual([6, 4 / 6, 4 / 6]);
  // The Table filter lists the first table's two Sittings only.
  expect(scores(await finished(cookie, await f.summarize(cookie, { tables: [first.id] })))).toEqual([5, 0.8, 0.8]);
  // Played lists the Sittings with any part from the first table's Sitting 2 on: the two folds.
  expect(scores(await finished(cookie, await f.summarize(cookie, { window: { min: sitting(first, 2).startedAt } })))).toEqual([2, 0, 0]);
  // Hand filters narrow the decisions of the listed Sittings.
  expect(scores(await finished(cookie, await f.summarize(cookie, { action: ['fold'] })))).toEqual([2, 0, 0]);
  expect(scores(await finished(cookie, await f.summarize(cookie, { street: ['preflop'], tables: [first.id] })))).toEqual([2, 0.5, 0.5]);
  expect(scores(await finished(cookie, await f.summarize(cookie, { street: ['flop'] })))).toEqual([1, 1, 1]);
  // Each page is one mode's: this User has no Online Sittings.
  expect((await f.summarize(cookie, {}, undefined, undefined, 'online')).summary).toEqual({ status: 'empty', decisionCount: 0, progress: { succeeded: 0, total: 0 } });
});

test("Summarize this Sitting covers that one Sitting's decisions, with the hand filters applied", async () => {
  const { cookie, first, second, sitting } = await threeSittings();
  expect(scores(await finished(cookie, await f.summarize(cookie, thisSitting(sitting(first, 1)))))).toEqual([4, 1, 1]);
  expect(scores(await finished(cookie, await f.summarize(cookie, thisSitting(sitting(first, 2)))))).toEqual([1, 0, 0]);
  expect(scores(await finished(cookie, await f.summarize(cookie, thisSitting(sitting(second, 1)))))).toEqual([1, 0, 0]);
  expect(scores(await finished(cookie, await f.summarize(cookie, thisSitting(sitting(first, 1), { street: ['turn', 'river'] }))))).toEqual([2, 1, 1]);
  expect((await f.summarize(cookie, thisSitting(sitting(first, 1), { action: ['fold'] }))).summary).toMatchObject({ status: 'empty', decisionCount: 0 });
});

test('a finished summary lists each decision it covers with its scores, so the sheet can show each Decision Score', async () => {
  const { cookie, first, sitting } = await threeSittings();
  f.hold();
  try {
    const asked = await f.summarize(cookie, thisSitting(sitting(first, 1)));
    expect(asked.summary.status).toBe('pending');
    expect(asked).not.toHaveProperty('decisions');
  } finally { f.release(); }
  const done = await finished(cookie, await f.summarize(cookie, thisSitting(sitting(first, 1))));
  const decisionIds = (await f.sittingHands(cookie, first.id, 1)).hands.flatMap(hand => hand.decisions.map(decision => decision.decisionId));
  expect(decisionIds).toHaveLength(4);
  expect([...done.decisions!].sort((a, b) => a.decisionId.localeCompare(b.decisionId))).toEqual(decisionIds.sort().map(decisionId => ({ tableSessionId: first.id, decisionId, decisionScore: 1, actionRankScore: 1 })));
  // A score range covers only the decisions it admits, and lists only those.
  const folds = await finished(cookie, await f.summarize(cookie, { decisionScore: { max: 0.5 } }));
  expect(folds.summary).toMatchObject({ status: 'complete', decisionCount: 2 });
  expect(folds.decisions!.map(decision => decision.decisionScore)).toEqual([0, 0]);
});

/** A bucket's value, how many decisions it has, and its Decision Score mean, once complete. */
const buckets = (summary: SittingsSummary) => summary.buckets!.map(bucket => [bucket.value, bucket.summary.decisionCount, bucket.summary.status === 'complete' ? bucket.summary.averages.decisionScore : bucket.summary.status] as const);

test('the Table breakdown gives one bucket per table, in the ledger order; Street, Position and Action are offered too, and Mode is not', async () => {
  const { cookie, first, second, sitting } = await threeSittings();
  // The second table's Sitting is the newest, so its bucket comes first.
  expect(buckets(await finished(cookie, await f.summarize(cookie, {}, 'table')))).toEqual([[second.id, 1, 0], [first.id, 5, 0.8]]);
  expect(buckets(await finished(cookie, await f.summarize(cookie, { street: ['preflop'] }, 'table')))).toEqual([[second.id, 1, 0], [first.id, 2, 0.5]]);
  expect(buckets(await finished(cookie, await f.summarize(cookie, {}, 'street')))).toEqual([['preflop', 3, 1 / 3], ['flop', 1, 1], ['turn', 1, 1], ['river', 1, 1]]);
  expect(buckets(await finished(cookie, await f.summarize(cookie, thisSitting(sitting(first, 1)), 'action')))).toEqual([['check', 3, 1], ['call', 1, 1]]);
  // The User was in the big blind at the first table's second Hand, and on the button (BTN/SB) otherwise.
  expect(buckets(await finished(cookie, await f.summarize(cookie, {}, 'position')))).toEqual([['BB', 1, 0], ['BTN/SB', 5, 0.8]]);
  expect((await f.request(cookie, {}, 'mode')).status).toBe(400);
});

test('Compare with: a summary under another Strategy gives its means beside the Reference Strategy, which stays unchanged', async () => {
  const { cookie } = await threeSittings();
  const reference = await finished(cookie, await f.summarize(cookie, {}, 'table'));
  const compared = await finished(cookie, await f.summarize(cookie, {}, 'table', baselinePlayingStrategy));
  expect(reference.referenceStrategy).toEqual(highestProbabilityPlayingStrategy);
  expect(compared.referenceStrategy).toEqual(baselinePlayingStrategy);
  expect(scores(compared)).toEqual([6, 4 / 6, 4 / 6]);
  expect(compared.buckets).toHaveLength(2);
  // The User's own Reference Strategy is still the one a summary uses by default.
  expect((await f.summarize(cookie)).referenceStrategy).toEqual(highestProbabilityPlayingStrategy);
  expect((await f.request(cookie, {}, undefined, { policy: { id: 'nonexistent', version: '1' }, selector: { id: 'nonexistent', version: '1' } })).status).toBe(400);
});

test('a failed analysis makes the summary an Error until a Retry succeeds, and its progress reports the whole set', async () => {
  const { cookie } = await threeSittings();
  f.fail(1);
  const asked = await f.summarize(cookie);
  expect(asked.summary).toMatchObject({ status: 'pending', progress: { succeeded: 0, total: 6 } });
  await expect.poll(async () => (await f.current(cookie, asked.requestId)).summary.status).toBe('error');
  await f.idle();
  await expect.poll(async () => (await f.current(cookie, asked.requestId)).summary.progress).toEqual({ succeeded: 5, total: 6 });
  const retried = await f.retry(cookie, asked.requestId);
  expect(retried.status).toBe(200);
  expect((await retried.json()).attemptId).not.toBe(asked.attemptId);
  expect(scores(await finished(cookie, asked))).toEqual([6, 4 / 6, 4 / 6]);
});

test("a Sittings summary is only its User's, and a request names a mode, a filter, a breakdown and a Strategy only", async () => {
  const { cookie } = await threeSittings();
  const asked = await f.summarize(cookie);
  const other = await f.guest('Zed');
  expect((await f.readSummary(other, asked.requestId)).status).toBe(404);
  expect((await f.retry(other, asked.requestId)).status).toBe(404);
  expect((await fetch(f.base + '/api/sittings/summaries/' + asked.requestId)).status).toBe(401);
  for (const body of [{}, { mode: 'all' }, { mode: 'practice', breakdown: 'hand' }, { mode: 'practice', filter: 'street=flop' }, { mode: 'practice', other: 1 }])
    expect((await fetch(f.base + '/api/sittings/summaries', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) })).status).toBe(400);
  await finished(cookie, asked);
});

test("a large summary never has more than 8 history-analysis jobs outstanding for its User, while another User's summary proceeds, and both complete", async () => {
  // Enough running slots that every submitted job runs at once, so the jobs waiting on the fake Strategy are all the outstanding ones.
  const g = await fixture(32);
  fixtures.push(g);
  const heavy = await g.guest('Ann'), light = await g.guest('Ben');
  // The smallest sets past the cap: two checked-down Hands (4 decisions each) and a preflop fold make 9 decisions.
  const tables = [await g.practice(heavy), await g.practice(heavy)];
  const other = await g.practice(light);
  await Promise.all([
    (async () => { await g.checkDown(tables[0]!); await g.checkDown(tables[0]!); })(),
    g.foldPreflop(tables[1]!),
    (async () => { await g.checkDown(other); await g.checkDown(other); await g.foldPreflop(other); })(),
  ]);
  await g.idle();
  await g.configure(heavy, highestProbabilityPlayingStrategy);
  await g.configure(light, highestProbabilityPlayingStrategy);
  g.hold();
  const large = await g.summarize(heavy);
  expect(large.summary).toMatchObject({ status: 'pending', decisionCount: 9, progress: { succeeded: 0, total: 9 } });
  const small = await g.summarize(light);
  expect(small.summary).toMatchObject({ status: 'pending', decisionCount: 9 });
  const of = (userTables: { player: string }[]) => () => g.waiting(highestProbabilityPlayingStrategy).filter(evaluation => userTables.some(t => t.player === evaluation.view.state.actorId)).length;
  await expect.poll(of(tables)).toBe(8);
  await expect.poll(of([other])).toBe(8);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(of(tables)()).toBe(8);
  // As jobs finish, the rest of the set goes in, never past the bound.
  for (let round = 0; round < 3; round++) {
    g.answer(g.waiting(highestProbabilityPlayingStrategy).find(evaluation => tables.some(t => t.player === evaluation.view.state.actorId))!);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(of(tables)()).toBeLessThanOrEqual(8);
    // The ninth job goes in as the first one finishes, back to exactly 8 outstanding.
    if (round === 0) await expect.poll(of(tables)).toBe(8);
  }
  g.release();
  await finished(heavy, large, g);
  await finished(light, small, g);
  // Eight decisions scoring 1 and the fold scoring 0.
  expect((await g.current(heavy, large.requestId)).summary).toMatchObject({ progress: { succeeded: 9, total: 9 }, averages: { decisionScore: expect.closeTo(8 / 9, 12), actionRankScore: expect.closeTo(8 / 9, 12) } });
});
