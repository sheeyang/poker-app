import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { baselinePlayingStrategy, type ConcreteAction, type ObservableTableSession } from '@poker/contracts';
import type { TableSessionControllerCommands } from '../../src/mutations.js';
import type { ManualClock } from './clock.js';
import { nameGuest } from './guest.js';

/** A Practice Table played by script: the table, its owner (the cookie of the User), the User's Participant and the Bots'. */
export type ScriptedTable = { id: string; owner: string; player: string; bots: string[] };

/**
 * Practice Tables played by script, over the server's HTTP API (the Sittings tests): Guests, a three-handed table at blinds
 * 10/20 with the User in seat 1, and the scripted Hands the Sittings tests are made of. Time stands still until a test
 * moves `clock`, so each script says when its Hand completes. `base` and `controller` are read when a helper runs,
 * as the test's server is up only then.
 */
export function practiceScripts({ base, clock, controller }: { base: () => string; clock: ManualClock; controller: () => TableSessionControllerCommands }) {
  /** Each cookie is a separate Guest. */
  async function guest(name: string) {
    const cookie = (await fetch(base() + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
    await nameGuest(base(), cookie, name);
    return cookie;
  }
  const get = (path: string, cookie: string) => fetch(base() + path, { headers: { cookie } });
  const post = (path: string, cookie: string, body: unknown) => fetch(base() + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

  /** A Practice Table at blinds 10/20, the User in seat 1 and the Bots after them; the button starts at seat 1 and moves one seat a Hand. */
  async function practice(owner: string, seatCount = 3): Promise<ScriptedTable> {
    const response = await post('/api/table-sessions', owner, { requestId: randomUUID(), configuration: { seatCount, smallBlind: 10, bigBlind: 20 }, bots: Array.from({ length: seatCount - 1 }, (_, index) => ({ name: 'Bot' + (index + 1), playingStrategy: baselinePlayingStrategy })) });
    expect(response.status).toBe(201);
    const created = await response.json();
    const t: ScriptedTable = { id: created.tableSessionId, owner, player: created.bindings[0].participantId, bots: created.bindings.slice(1).map((binding: { participantId: string }) => binding.participantId) };
    for (const [index, participantId] of [t.player, ...t.bots].entries()) await command(t, 'seat-participant', { participantId, seat: index + 1 });
    return t;
  }
  const read = async (t: ScriptedTable): Promise<ObservableTableSession> => (await get('/api/table-sessions/' + t.id, t.owner)).json();
  async function command(t: ScriptedTable, kind: string, contents: object = {}) {
    const response = await post('/api/table-sessions/' + t.id + '/' + kind, t.owner, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, ...contents });
    expect(response.status).toBe(200);
  }
  /** The next decision is `who`'s (a Bot's index, or `'player'`) and they take `action`, at server time `at` when given. */
  async function turn(t: ScriptedTable, who: 'player' | number, action: ConcreteAction, at?: number) {
    clock.settle();
    if (at !== undefined) clock.advanceTo(at);
    const participantId = who === 'player' ? t.player : t.bots[who]!;
    expect((await read(t)).view.state.actorId).toBe(participantId);
    if (who === 'player') await command(t, 'act', { participantId, action });
    else expect(await controller().submitAction(t.id, { requestId: randomUUID(), expectedPokerRevision: (await read(t)).pokerRevision, participantId, action })).toMatchObject({ ok: true });
  }
  const deal = async (t: ScriptedTable) => { clock.settle(); await command(t, 'start-hand'); clock.settle(); };

  /*
   * Three-handed, blinds 10/20. The button starts at seat 1, the User's, so the User is the button in Hands 1, 4, 7…, the
   * big blind in Hands 2, 5…, and the small blind in Hands 3, 6…. Each script ends the Hand with its last action at `at`.
   */
  /** The User is the button: they raise to 60, Bot2 re-raises to 180 and they call; they bet 100 on the flop and Bot2 folds. They win 190. */
  async function threeBet(t: ScriptedTable, at?: number) {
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
  async function walk(t: ScriptedTable, at?: number) {
    await deal(t);
    await turn(t, 0, { type: 'fold' });
    await turn(t, 1, { type: 'fold' }, at);
  }
  /** The User is the small blind, the button folds and so does the User. They lose the small blind, 10. */
  async function smallBlindFold(t: ScriptedTable, at?: number) {
    await deal(t);
    await turn(t, 1, { type: 'fold' });
    await turn(t, 'player', { type: 'fold' }, at);
  }
  /** The User, on the button again, raises to 60 and both blinds fold. They win the blinds, 30. */
  async function steal(t: ScriptedTable, at?: number) {
    await deal(t);
    await turn(t, 'player', { type: 'raise', raiseTo: 60 });
    await turn(t, 0, { type: 'fold' });
    await turn(t, 1, { type: 'fold' }, at);
  }
  return { guest, get, post, practice, read, command, turn, deal, threeBet, walk, smallBlindFold, steal };
}
