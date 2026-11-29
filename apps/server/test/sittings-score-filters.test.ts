import { afterAll, beforeAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import WebSocket from 'ws';
import { baselinePlayingStrategy, defaultTrainerConfiguration, highestProbabilityPlayingStrategy, historyFilterParams, type ConcreteAction, type FoundHands, type HistoryFilter, type ObservableGameView, type ObservableTableSession, type HistoryAnalysisUpdate, type ProgressUpdate, type ServerLiveMessage, type SittingHands, type Sittings, type SittingsScoreAnalysis, type StrategyDescriptor } from '@poker/contracts';
import { HighestProbabilitySelector, type PolicyResult } from '@poker/strategies';
import { createServer } from '../src/server.js';
import type { TableSessionControllerCommands } from '../src/mutations.js';
import { InstantClock } from './fixtures/clock.js';
import { nameGuest } from './fixtures/guest.js';

// Score range filters on the Sittings reads (ADR-0042, keeping ADR-0041's rule): the ledger of Sittings and a
// Sitting's Hands apply the recorded-fact filters at once, and a Decision Score or Action Rank Score range only once
// every analysis of the set the other filters admit has succeeded. Time stands still except at play timers; a test
// moves it on to start a new Sitting.
const clock = new InstantClock();
const hour = 3_600_000;
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a real PostgreSQL test database.');
const administration = new Pool({ connectionString: databaseUrl });
const fixtures: { close(): Promise<void> }[] = [];
const sockets: WebSocket[] = [];
afterAll(async () => { for (const socket of sockets) socket.terminate(); await Promise.all(fixtures.map(fixture => fixture.close())); await administration.end(); });

/** One Reference Strategy Evaluation the fake Strategy was asked for. */
interface Evaluation { readonly descriptor: StrategyDescriptor; readonly view: ObservableGameView; readonly result: ReturnType<typeof Promise.withResolvers<PolicyResult>>; answered: boolean }
/**
 * The fake Strategy puts all its probability on the passive action, checking or calling. A User who checks or calls
 * therefore scores 1 on both scores, and one who folds scores 0 on both.
 */
const settle = (view: ObservableGameView): PolicyResult => {
  const action = view.state.legalActions.find(legal => legal.type === 'check' || legal.type === 'call') ?? view.state.legalActions[0]!;
  return { choices: [{ action: { type: action.type } as ConcreteAction, probability: 1 }] };
};

/** A server whose fake Strategy answers at once, until `hold` makes it wait; `fail` makes the next evaluations fail. */
async function fixture() {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  await administration.query('CREATE SCHEMA "' + schema + '"');
  const evaluations: Evaluation[] = [];
  let holding = false, failing = 0;
  let controller!: TableSessionControllerCommands;
  const answer = (evaluation: Evaluation) => { evaluation.answered = true; evaluation.result.resolve(settle(evaluation.view)); };
  const server = await createServer({ journalConnectionTimeoutMs: 10_000, clock, databaseUrl: databaseUrl!, schema, automaticBots: false, jobRunnerOptions: { concurrency: 16, maximumQueued: 16 },
    onControllerCommandsReady: commands => { controller = commands; },
    strategyFactory: descriptor => ({ policy: { checkCompatibility: () => ({ compatible: true }), evaluate: view => {
      const evaluation: Evaluation = { descriptor, view, result: Promise.withResolvers<PolicyResult>(), answered: false };
      evaluations.push(evaluation);
      if (failing > 0) { failing--; evaluation.answered = true; evaluation.result.reject(new Error('Controlled Strategy failure.')); }
      else if (!holding) answer(evaluation);
      return evaluation.result.promise;
    } }, actionSelector: new HighestProbabilitySelector() }) });
  const base = await server.listen({ host: '127.0.0.1', port: 0 });
  const get = (path: string, cookie?: string) => fetch(base + '/api' + path, { headers: cookie ? { cookie } : {} });
  const post = (path: string, cookie: string | undefined, body: unknown) => fetch(base + '/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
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
  /** A Hand checked down: the User calls preflop and checks the flop, turn and river, four decisions each scoring 1. */
  async function checkDown(t: Table) {
    await command(t, 'start-hand');
    for (let state = (await read(t)).view.state; state.status === 'active-hand'; state = (await read(t)).view.state) {
      if (state.actorId === t.player) { await playerAct(t, { type: state.legalActions.some(action => action.type === 'check') ? 'check' : 'call' }); continue; }
      const bot = state.participants.find(participant => participant.participantId === t.bot)!, player = state.participants.find(participant => participant.participantId === t.player)!;
      await botAct(t, { type: (bot.wager ?? 0) < (player.wager ?? 0) ? 'call' : 'check' });
    }
  }
  /** A Hand the User folds preflop: one decision, scoring 0. In the big blind the Bot raises to 60 first. */
  async function foldPreflop(t: Table) {
    await command(t, 'start-hand');
    if ((await read(t)).view.state.actorId === t.bot) await botAct(t, { type: 'raise', raiseTo: 60 });
    expect((await read(t)).view.state.actorId).toBe(t.player);
    await playerAct(t, { type: 'fold' });
  }
  const configure = async (cookie: string, referenceStrategy: StrategyDescriptor) => expect((await fetch(base + '/api/trainer-configuration', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: randomUUID(), trainerConfiguration: { ...defaultTrainerConfiguration, referenceStrategy } }) })).status).toBe(200);
  /** The User's Practice Sittings, as the ledger reads them under `filter`. */
  async function sittings(cookie: string, filter: HistoryFilter = {}): Promise<Sittings> {
    const response = await get('/sittings?' + new URLSearchParams({ mode: 'practice', ...historyFilterParams(filter) }), cookie);
    expect(response.status).toBe(200);
    return response.json();
  }
  /** One Sitting's Hands, as its sheet reads them under `filter`. */
  async function sittingHands(cookie: string, tableSessionId: string, number: number, filter: HistoryFilter = {}): Promise<SittingHands> {
    const response = await get(`/table-sessions/${tableSessionId}/sittings/${number}/hands?` + new URLSearchParams(historyFilterParams(filter)), cookie);
    expect(response.status).toBe(200);
    return response.json();
  }
  /** Find hands over the User's Practice Sittings, under `filter`. */
  async function foundHands(cookie: string, filter: HistoryFilter = {}): Promise<FoundHands> {
    const response = await get('/sittings/hands?' + new URLSearchParams({ mode: 'practice', ...historyFilterParams(filter) }), cookie);
    expect(response.status).toBe(200);
    return response.json();
  }
  const retry = (cookie: string | undefined, requestId: string, body: unknown = {}) => post('/sittings/score-analyses/' + requestId + '/retry', cookie, body);
  /** Every evaluation asked for so far has answered. */
  const idle = () => expect.poll(() => evaluations.every(evaluation => evaluation.answered)).toBe(true);
  const under = (descriptor: StrategyDescriptor) => evaluations.filter(evaluation => evaluation.descriptor.policy.id === descriptor.policy.id && evaluation.descriptor.selector.id === descriptor.selector.id);
  const waiting = () => under(highestProbabilityPlayingStrategy).filter(evaluation => !evaluation.answered);
  /** Answers one held evaluation, once one is waiting. */
  async function answerOne() {
    await expect.poll(() => waiting().length).toBeGreaterThan(0);
    answer(waiting()[0]!);
  }
  return { base, get, guest, practice, checkDown, foldPreflop, configure, sittings, sittingHands, foundHands, retry, idle, under, answerOne,
    hold() { holding = true; },
    release() { holding = false; for (const evaluation of evaluations) if (!evaluation.answered) answer(evaluation); },
    fail(count: number) { failing = count; },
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
async function threeSittings() {
  const cookie = await f.guest();
  const first = await f.practice(cookie);
  await f.checkDown(first);
  clock.advance(2 * hour);
  await f.foldPreflop(first);
  const second = await f.practice(cookie);
  await f.foldPreflop(second);
  await f.idle();
  await f.configure(cookie, highestProbabilityPlayingStrategy);
  return { cookie, first, second };
}
/** Each listed Sitting's matching and total Hands, by its table and number. */
const counts = (sittings: Sittings) => Object.fromEntries(sittings.sittings.map(sitting => [sitting.tableSessionId + ':' + sitting.number, [sitting.matchingHandCount, sitting.handCount]]));
/** Each listed Hand's number, with which of its decisions matched. */
const matched = (hands: SittingHands) => hands.hands.map(hand => [hand.handNumber, hand.decisions.map(decision => decision.matches)]);
const status = (analysis: SittingsScoreAnalysis | undefined) => analysis?.status;
/** The ledger once its score analysis has finished. */
async function ledgerAnalysed(cookie: string, filter: HistoryFilter): Promise<Sittings> {
  await expect.poll(async () => status((await f.sittings(cookie, filter)).scoreAnalysis)).toBe('complete');
  return f.sittings(cookie, filter);
}
/** A Sitting's Hands once their score analysis has finished. */
async function handsAnalysed(cookie: string, tableSessionId: string, number: number, filter: HistoryFilter): Promise<SittingHands> {
  await expect.poll(async () => status((await f.sittingHands(cookie, tableSessionId, number, filter)).scoreAnalysis)).toBe('complete');
  return f.sittingHands(cookie, tableSessionId, number, filter);
}

test('with every analysis complete, a score range narrows the ledger of Sittings and a Sitting’s Hands, alongside the other filters', async () => {
  const { cookie, first, second } = await threeSittings();
  const at = (table: { id: string }, number: number) => table.id + ':' + number;
  // The four check and call decisions score 1; the folds score 0.
  const high = await ledgerAnalysed(cookie, { decisionScore: { min: 0.5 } });
  expect(high.scoreAnalysis).toMatchObject({ status: 'complete', progress: { succeeded: 6, total: 6 }, referenceStrategy: highestProbabilityPlayingStrategy });
  expect(counts(high)).toEqual({ [at(first, 1)]: [1, 1], [at(first, 2)]: [0, 1], [at(second, 1)]: [0, 1] });
  expect([high.total, high.hands, high.matchingHands]).toEqual([3, 3, 1]);
  const low = await ledgerAnalysed(cookie, { actionRankScore: { max: 0.5 } });
  expect(counts(low)).toEqual({ [at(first, 1)]: [0, 1], [at(first, 2)]: [1, 1], [at(second, 1)]: [1, 1] });
  // With Street: only the flop decision is analysed and ranged.
  const flopHigh = await ledgerAnalysed(cookie, { street: ['flop'], decisionScore: { min: 0.5 } });
  expect(flopHigh.scoreAnalysis?.progress).toEqual({ succeeded: 1, total: 1 });
  expect(flopHigh.matchingHands).toBe(1);
  // The Sitting filters still choose the Sittings, and only theirs are analysed.
  const only = await ledgerAnalysed(cookie, { tables: [second.id], actionRankScore: { max: 0.5 } });
  expect([only.total, only.matchingHands, only.scoreAnalysis?.progress.total]).toEqual([1, 1, 1]);

  // A Sitting's Hands: a Hand is listed when one decision passes every filter, the score ranges included.
  const sheet = await handsAnalysed(cookie, first.id, 1, { decisionScore: { min: 0.5 } });
  expect(sheet.scoreAnalysis).toMatchObject({ status: 'complete', progress: { succeeded: 4, total: 4 } });
  expect([matched(sheet), sheet.total, sheet.sitting.matchingHandCount]).toEqual([[[1, [true, true, true, true]]], 1, 1]);
  expect(matched(await handsAnalysed(cookie, first.id, 1, { street: ['flop', 'turn'], actionRankScore: { min: 1 } }))).toEqual([[1, [false, true, true, false]]]);
  const none = await handsAnalysed(cookie, first.id, 1, { actionRankScore: { max: 0.5 } });
  expect([none.total, none.hands, none.sitting.matchingHandCount]).toEqual([0, [], 0]);
  expect(matched(await handsAnalysed(cookie, first.id, 2, { actionRankScore: { max: 0.5 } }))).toEqual([[2, [true]]]);
  // With no score range, no analysis is reported.
  expect(await f.sittings(cookie, { street: ['flop'] })).not.toHaveProperty('scoreAnalysis');
  expect(await f.sittingHands(cookie, first.id, 1)).not.toHaveProperty('scoreAnalysis');
});

test('while any analysis is pending, both reads report Analyzing with progress and the other filters still apply', async () => {
  const { cookie, first, second } = await threeSittings();
  const at = (table: { id: string }, number: number) => table.id + ':' + number;
  const filter: HistoryFilter = { street: ['preflop'], decisionScore: { min: 0.5 } };
  f.hold();
  let asked: SittingsScoreAnalysis;
  try {
    const pending = await f.sittings(cookie, filter);
    asked = pending.scoreAnalysis!;
    expect(asked).toMatchObject({ status: 'pending', progress: { succeeded: 0, total: 3 }, referenceStrategy: highestProbabilityPlayingStrategy });
    // Street applies at once, the score range not yet: every Sitting has a preflop decision.
    expect(counts(pending)).toEqual({ [at(first, 1)]: [1, 1], [at(first, 2)]: [1, 1], [at(second, 1)]: [1, 1] });
    expect(pending.matchingHands).toBe(3);
    const sheet = await f.sittingHands(cookie, first.id, 1, filter);
    expect(sheet.scoreAnalysis).toMatchObject({ status: 'pending', progress: { succeeded: 0, total: 1 } });
    expect([matched(sheet), sheet.sitting.matchingHandCount]).toEqual([[[1, [true, false, false, false]]], 1]);
    // One analysis finishes: the count moves, and reading the same set again follows the same request.
    await f.answerOne();
    await expect.poll(async () => (await f.sittings(cookie, filter)).scoreAnalysis?.progress).toEqual({ succeeded: 1, total: 3 });
    const partway = await f.sittings(cookie, filter);
    expect(partway.scoreAnalysis).toMatchObject({ status: 'pending', requestId: asked.requestId });
    expect(partway.matchingHands).toBe(3);
  } finally { f.release(); }
  // Once every analysis has succeeded, the range narrows the same read.
  const done = await ledgerAnalysed(cookie, filter);
  expect(done.scoreAnalysis).toMatchObject({ requestId: asked.requestId, progress: { succeeded: 3, total: 3 } });
  expect(counts(done)).toEqual({ [at(first, 1)]: [1, 1], [at(first, 2)]: [0, 1], [at(second, 1)]: [0, 1] });
  expect(done.matchingHands).toBe(1);
  expect((await handsAnalysed(cookie, first.id, 2, filter)).hands).toEqual([]);
});

test('a failed analysis reports Error, the other filters still applying, until Retry moves it on', async () => {
  const { cookie, first } = await threeSittings();
  const filter: HistoryFilter = { decisionScore: { min: 0.5 } };
  f.fail(1);
  await expect.poll(async () => status((await f.sittings(cookie, filter)).scoreAnalysis)).toBe('error');
  await f.idle();
  await expect.poll(async () => (await f.sittings(cookie, filter)).scoreAnalysis?.progress).toEqual({ succeeded: 5, total: 6 });
  const failed = await f.sittings(cookie, filter);
  expect(failed.scoreAnalysis).toMatchObject({ status: 'error', error: { code: expect.any(String), message: expect.any(String) } });
  // The range has not applied: every Sitting counts all its Hands.
  expect([failed.hands, failed.matchingHands]).toEqual([3, 3]);
  // Reading again keeps the Error, and runs nothing again.
  const evaluated = f.under(highestProbabilityPlayingStrategy).length;
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(status((await f.sittings(cookie, filter)).scoreAnalysis)).toBe('error');
  expect(f.under(highestProbabilityPlayingStrategy).length).toBe(evaluated);
  // Only the User who asked may retry it, and only with an empty request.
  const requestId = failed.scoreAnalysis!.requestId;
  expect((await f.retry(await f.guest('Zed'), requestId)).status).toBe(404);
  expect((await f.retry(undefined, requestId)).status).toBe(401);
  expect((await f.retry(cookie, randomUUID())).status).toBe(404);
  expect((await f.retry(cookie, requestId, { filter: {} })).status).toBe(400);
  const retried = await f.retry(cookie, requestId);
  expect(retried.status).toBe(200);
  const answer: SittingsScoreAnalysis = await retried.json();
  expect(answer.requestId).toBe(requestId);
  expect(answer.attemptId).not.toBe(failed.scoreAnalysis!.attemptId);
  expect(answer.status).not.toBe('error');
  const done = await ledgerAnalysed(cookie, filter);
  expect([done.scoreAnalysis?.requestId, done.matchingHands]).toEqual([requestId, 1]);
  // Only the failed analysis ran again; the sheet's read of the same decisions is decided from them.
  expect(f.under(highestProbabilityPlayingStrategy).length).toBe(evaluated + 1);
  expect((await handsAnalysed(cookie, first.id, 1, filter)).total).toBe(1);
});

test('the analysis a score range waits on travels on the user channel: its count while pending, then its completion notice', async () => {
  const { cookie } = await threeSittings();
  const socket = new WebSocket(f.base.replace('http:', 'ws:') + '/api/live', { headers: { cookie } });
  sockets.push(socket);
  const messages: ServerLiveMessage[] = [];
  socket.on('error', () => {});
  socket.on('message', data => messages.push(JSON.parse(data.toString())));
  await expect.poll(() => messages[0]).toEqual({ type: 'user-channel-ready' });
  const filter: HistoryFilter = { actionRankScore: { max: 0.5 } };
  f.hold();
  let requestId: string;
  try {
    requestId = (await f.sittings(cookie, filter)).scoreAnalysis!.requestId;
    await f.answerOne();
    const counted = () => messages.flatMap(message => message.type === 'progress' ? (message as ProgressUpdate).progress.filter(entry => entry.requestId === requestId) : []);
    await expect.poll(() => counted().at(-1)).toEqual({ resource: 'sittings-scored', requestId, succeeded: 1, total: 6 });
  } finally { f.release(); }
  const notices = () => messages.filter((message): message is HistoryAnalysisUpdate => message.type === 'history-analysis-update' && message.requestId === requestId);
  await expect.poll(() => notices().map(notice => [notice.resource, notice.status])).toEqual([['sittings-scored', 'complete']]);
  expect(status((await f.sittings(cookie, filter)).scoreAnalysis)).toBe('complete');
});

test('Find hands waits for the analysis too: Analyzing while pending under the other filters, then narrowed by the range', async () => {
  const { cookie, first, second } = await threeSittings();
  const filter: HistoryFilter = { street: ['preflop'], decisionScore: { min: 0.5 } };
  const handsOf = (found: FoundHands) => found.groups.map(group => [group.sitting.tableSessionId + ':' + group.sitting.number, group.hands.map(hand => hand.handNumber)]);
  f.hold();
  try {
    const pending = await f.foundHands(cookie, filter);
    expect(pending.scoreAnalysis).toMatchObject({ status: 'pending', progress: { succeeded: 0, total: 3 }, referenceStrategy: highestProbabilityPlayingStrategy });
    // Street applies at once, the range not yet: every Sitting has a preflop decision.
    expect([pending.listedSittings, pending.total, pending.sittings]).toEqual([3, 3, 3]);
  } finally { f.release(); }
  await expect.poll(async () => status((await f.foundHands(cookie, filter)).scoreAnalysis)).toBe('complete');
  const done = await f.foundHands(cookie, filter);
  expect(done.scoreAnalysis).toMatchObject({ progress: { succeeded: 3, total: 3 } });
  // Only the checked-down Hand's preflop call scores 1.
  expect([done.listedSittings, done.total, done.sittings]).toEqual([3, 1, 1]);
  expect(handsOf(done)).toEqual([[first.id + ':1', [1]]]);
  expect(second.id).not.toBe(first.id);
  // With no score range, no analysis is reported.
  expect(await f.foundHands(cookie, { street: ['preflop'] })).not.toHaveProperty('scoreAnalysis');
});
