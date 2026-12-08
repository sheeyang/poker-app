import { afterAll, beforeAll, expect, test } from 'vitest';
import { nameGuest } from './fixtures/guest.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { baselinePlayingStrategy, defaultConfiguration, defaultTrainerConfiguration, highestProbabilityPlayingStrategy, simpleHeuristicPlayingStrategy, type ObservableTable } from '@poker/contracts';
import { CashGame } from '@poker/engine';
import { createServer } from '../src/server.js';
import { InstantClock } from './fixtures/clock.js';
import { aggregateAsVersion, withLegacyTableNames } from './fixtures/stored-versions.js';

// Not a timing test: every Presentation Phase ends at once (see fixtures/clock.ts).
const clock = new InstantClock();

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a real PostgreSQL test database.');
const schema = 'test_' + randomUUID().replaceAll('-', '');
const administration = new Pool({ connectionString: databaseUrl });
let server: Awaited<ReturnType<typeof createServer>> | undefined;
let base: string;
async function start() {
  server = await createServer({ journalConnectionTimeoutMs: 10_000, clock, automaticBots: false, databaseUrl: databaseUrl!, schema });
  base = await server.listen({ host: '127.0.0.1', port: 0 });
}
async function stop() { await server?.close(); server = undefined; }
beforeAll(async () => { await administration.query('CREATE SCHEMA "' + schema + '"'); await start(); await stop(); });
afterAll(async () => { await stop(); await administration.query('DROP SCHEMA "' + schema + '" CASCADE'); await administration.end(); });

/** Returns the database to the shape written before M4: no membership index, analysis owned by the Table Owner. */
async function revertToPreM4Schema() {
  await administration.query(`SET search_path = "${schema}"`);
  await administration.query('DROP TABLE IF EXISTS table_memberships');
  for (const table of ['analysis_evaluations', 'analysis_scores']) {
    await administration.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES local_users(id)`);
    await administration.query(`UPDATE ${table} AS analysis SET owner_user_id = tables.owner_user_id FROM tables WHERE tables.id = analysis.table_id`);
    await administration.query(`ALTER TABLE ${table} ALTER COLUMN owner_user_id SET NOT NULL`);
    await administration.query(`ALTER TABLE ${table} DROP COLUMN IF EXISTS participant_id`);
  }
  await administration.query('RESET search_path');
}
/** A Practice Table exactly as version 1 stored it: one player, its owner, and a table-level Trainer configuration. */
async function legacyTable({ trainerConfiguration = true } = {}) {
  const token = randomBytes(32).toString('base64url');
  const userId = randomUUID(), tableId = randomUUID(), player = randomUUID(), bot = randomUUID();
  const created = CashGame.create({ ...defaultConfiguration, seed: 'legacy-'.padEnd(64, '0') });
  if (!created.ok) throw new Error('Legacy fixture configuration is invalid.');
  const game = created.game;
  for (const result of [game.seatParticipant(player, 1), game.seatParticipant(bot, 2), game.startHand(), game.act(player, { type: 'fold' })]) if (!result.ok) throw new Error(result.rejection.code);
  const aggregate = {
    schemaVersion: 1, tableSessionId: tableId, ownerUserId: userId,
    pokerRecord: { ...game.toRecord(), schemaVersion: 1 },
    bindings: [
      { participantId: player, name: 'You', controller: { kind: 'human' }, userId },
      { participantId: bot, name: 'Bot', controller: { kind: 'bot', playingStrategy: baselinePlayingStrategy }, assignmentId: randomUUID() },
    ],
    ...(trainerConfiguration ? { trainerConfiguration: { referenceStrategy: highestProbabilityPlayingStrategy, liveAnalysis: true } } : {}),
    pokerRevision: 4, sessionRevision: 5, adminMode: true, botProvenance: [],
  };
  await administration.query(`INSERT INTO "${schema}".local_users (id, token_hash) VALUES ($1, $2)`, [userId, createHash('sha256').update(token).digest('hex')]);
  await administration.query(`INSERT INTO "${schema}".tables (id, owner_user_id, aggregate) VALUES ($1, $2, $3)`, [tableId, userId, aggregate]);
  return { id: tableId, cookie: 'poker_local=' + token, player, bot };
}
type Table = Awaited<ReturnType<typeof legacyTable>>;
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie } });
const post = (path: string, cookie: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
const read = async (t: Table): Promise<ObservableTable> => (await get('/api/tables/' + t.id, t.cookie)).json();

test('a version-1 table loads as a Practice Table whose player keeps their analysis, and whose table-level Trainer configuration gives way to their User\'s', async () => {
  await revertToPreM4Schema();
  const t = await legacyTable();
  await start();
  const upgraded = await read(t);
  expect(upgraded).toMatchObject({
    tableId: t.id, mode: 'practice', options: { actionTimeLimitSeconds: null, allowLiveAnalysis: true }, pokerRevision: 4, tableRevision: 5,
    trainerConfiguration: defaultTrainerConfiguration,
    bindings: [{ participantId: t.player, name: 'You', controller: { kind: 'player' } }, { participantId: t.bot, name: 'Bot', controller: { kind: 'bot', playingStrategy: baselinePlayingStrategy } }],
    view: { state: { status: 'completed-hand', handId: 'hand-1', participants: [{ participantId: t.player, stack: 990 }, { participantId: t.bot, stack: 1010 }] } },
  });
  expect(upgraded).not.toHaveProperty('joinToken');
  expect(upgraded.view.history[0]!.decisions[0]!.state.participants[0]!.holeCards).toHaveLength(2);
  expect(upgraded.view.history[0]!.decisions[0]!.state.participants[1]).not.toHaveProperty('holeCards');
  expect(await (await get('/api/tables', t.cookie)).json()).toMatchObject({ tables: [{ tableId: t.id, mode: 'practice' }] });
  const stranger = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
  await nameGuest(base, stranger, 'Stranger');
  expect((await get('/api/tables/' + t.id, stranger)).status).toBe(404);

  const requested = await (await post('/api/tables/' + t.id + '/analysis', t.cookie, { decisionId: 'hand-1/decision-1' })).json();
  expect(requested).toMatchObject({ ok: true, participantId: t.player, referenceStrategy: defaultTrainerConfiguration.referenceStrategy });
  const analysis = () => get('/api/tables/' + t.id + '/analysis/' + requested.requestId, t.cookie);
  await expect.poll(async () => (await (await analysis()).json()).status, { timeout: 10000 }).toBe('complete');
  const completed = await (await analysis()).json();

  // A database still written in the pre-M4 shape, holding results stored for the owner, also upgrades.
  await stop();
  await revertToPreM4Schema();
  await start();
  expect(await read(t)).toEqual(upgraded);
  expect(await (await analysis()).json()).toEqual(completed);
  expect((await get('/api/tables/' + t.id + '/analysis/' + requested.requestId, stranger)).status).toBe(404);

  const trainerConfiguration = { referenceStrategy: simpleHeuristicPlayingStrategy, liveAnalysis: false };
  expect((await fetch(base + '/api/trainer-configuration', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: t.cookie }, body: JSON.stringify({ requestId: randomUUID(), trainerConfiguration }) })).status).toBe(200);
  expect((await post('/api/tables/' + t.id + '/start-hand', t.cookie, { requestId: randomUUID(), expectedPokerRevision: 4 })).status).toBe(200);
  const resumed = await read(t);
  expect(resumed).toMatchObject({ mode: 'practice', pokerRevision: 5, tableRevision: 6, trainerConfiguration, view: { state: { status: 'active-hand', handId: 'hand-2' } } });
  await stop();
  await start();
  expect(await read(t)).toEqual(resumed);
  expect(await (await get('/api/tables', t.cookie)).json()).toMatchObject({ tables: [{ tableId: t.id, mode: 'practice' }] });
  // Version 5 names one format: a version-5 row without a part of it is not guessed at, but fails restoration.
  const intact = (await administration.query(`SELECT aggregate FROM "${schema}".tables WHERE id = $1`, [t.id])).rows[0].aggregate;
  expect(intact.schemaVersion).toBe(5);
  expect(JSON.stringify(intact)).not.toContain('trainerConfiguration');
  for (const part of ['options', 'schedule', 'pendingChanges', 'mode', 'handCompletedAt', 'tableId']) {
    await stop();
    await administration.query(`UPDATE "${schema}".tables SET aggregate = aggregate - $2::text WHERE id = $1`, [t.id, part]);
    await start();
    const response = await get('/api/tables/' + t.id, t.cookie);
    expect({ part, status: response.status, code: (await response.json()).rejection?.code }).toEqual({ part, status: 503, code: 'record-restoration-failed' });
    await stop();
    await administration.query(`UPDATE "${schema}".tables SET aggregate = $2 WHERE id = $1`, [t.id, intact]);
    await start();
  }
  expect(await read(t)).toEqual(resumed);
  // It starts the server twelve times, each start migrating the schema: far longer than one request on a loaded machine.
}, 60_000);

test('a version-1 table without its Trainer configuration still loads: the User\'s configuration applies either way', async () => {
  await stop();
  const t = await legacyTable({ trainerConfiguration: false });
  await start();
  expect(await read(t)).toMatchObject({ tableId: t.id, trainerConfiguration: defaultTrainerConfiguration });
  const stranger = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
  expect((await get('/api/tables/' + t.id, stranger)).status).toBe(404);
});

/** Returns the database to the shape written before table loading and closing: no such columns, and Removal still a membership status. */
async function revertToPreAddressesSchema() {
  await administration.query(`SET search_path = "${schema}"`);
  // Dropping the columns drops the partial indexes on them.
  await administration.query('ALTER TABLE tables DROP COLUMN load_at_startup, DROP COLUMN last_committed_at, DROP COLUMN closed');
  await administration.query(`ALTER TABLE table_memberships DROP CONSTRAINT table_memberships_status, ADD CONSTRAINT table_memberships_status_check CHECK (status IN ('joined', 'left', 'removed'))`);
  await administration.query('RESET search_path');
}

test('a database written before table loading and closing upgrades in place, without a reset', async () => {
  await start();
  const guest = async (name: string) => { const cookie = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!; await nameGuest(base, cookie, name); return cookie; };
  const ann = await guest('Ann'), ben = await guest('Ben');
  const id = (await (await post('/api/tables', ann, { requestId: randomUUID(), mode: 'online' })).json()).tableId as string;
  const benId = (await (await post('/api/tables/' + id + '/join-table', ben, { requestId: randomUUID() })).json()).participantId as string;
  const revision = (await (await get('/api/tables/' + id, ben)).json()).pokerRevision;
  expect((await post('/api/tables/' + id + '/leave-table', ben, { requestId: randomUUID(), expectedPokerRevision: revision, participantId: benId })).status).toBe(200);
  await stop();
  await revertToPreAddressesSchema();
  // Removal used to be recorded as its own membership status.
  await administration.query(`UPDATE "${schema}".table_memberships SET status = 'removed' WHERE table_id = $1 AND participant_id = $2`, [id, benId]);
  const upgradedAt = Date.now();
  await start();

  const columns = await administration.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'tables' ORDER BY column_name`, [schema]);
  expect(columns.rows.map(row => row.column_name)).toEqual(expect.arrayContaining(['closed', 'last_committed_at', 'load_at_startup']));
  const indexes = await administration.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'tables'`, [schema]);
  expect(indexes.rows.map(row => row.indexname)).toEqual(expect.arrayContaining(['tables_open_online', 'tables_load_at_startup']));
  // An existing table is open, and counts as changed when the database was upgraded: it is not closed as idle at once.
  const [row] = (await administration.query(`SELECT closed, last_committed_at, load_at_startup FROM "${schema}".tables WHERE id = $1`, [id])).rows;
  expect(row).toMatchObject({ closed: false, load_at_startup: false });
  expect(Number(row.last_committed_at)).toBeGreaterThanOrEqual(upgradedAt);
  // A Removal is now a Leave Table, and the status is gone.
  expect((await administration.query(`SELECT status FROM "${schema}".table_memberships WHERE table_id = $1 AND participant_id = $2`, [id, benId])).rows).toEqual([{ status: 'left' }]);
  await expect(administration.query(`UPDATE "${schema}".table_memberships SET status = 'removed' WHERE table_id = $1`, [id])).rejects.toThrow(/table_memberships_status/);
  expect((await (await get('/api/tables', ben)).json()).tables).toMatchObject([{ tableId: id, mode: 'online', left: true }]);
  expect((await get('/api/tables/' + id, ann)).status).toBe(200);

  // Later startups find nothing to upgrade.
  await stop();
  await start();
  expect((await administration.query(`SELECT last_committed_at FROM "${schema}".tables WHERE id = $1`, [id])).rows[0].last_committed_at).toBe(row.last_committed_at);
});

/** The aggregate of a table as stored, and the same row rewritten as version 3 stored it: a player's controller kind was `'human'`. */
const storedAggregate = async (id: string) => (await administration.query(`SELECT aggregate FROM "${schema}".tables WHERE id = $1`, [id])).rows[0].aggregate;
const controllerKinds = (aggregate: { bindings: { controller: { kind: string } }[] }) => aggregate.bindings.map(binding => binding.controller.kind);

test('a fresh table is stored as version 5 with a player kind, and a table stored as version 3 with a human kind loads as version 5 with a player kind', async () => {
  await stop();
  await start();
  const guest = async (name: string) => { const cookie = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!; await nameGuest(base, cookie, name); return cookie; };
  const ann = await guest('Ann'), ben = await guest('Ben');
  const id = (await (await post('/api/tables', ann, { requestId: randomUUID(), mode: 'online' })).json()).tableId as string;
  const fresh = await storedAggregate(id);
  expect(fresh.schemaVersion).toBe(5);
  expect(controllerKinds(fresh)).toEqual(['player']);

  await stop();
  const asVersion3 = { ...withLegacyTableNames(fresh), schemaVersion: 3, bindings: fresh.bindings.map((binding: { controller: { kind: string } }) => ({ ...binding, controller: { kind: 'human' } })) };
  await administration.query(`UPDATE "${schema}".tables SET aggregate = $2 WHERE id = $1`, [id, asVersion3]);
  await start();
  const loaded = await read({ id, cookie: ann } as Table);
  expect(loaded.bindings).toEqual([{ participantId: fresh.bindings[0].participantId, name: 'Ann', controller: { kind: 'player' } }]);
  // The row is rewritten in the current version at the table's next commit.
  expect((await post('/api/tables/' + id + '/join-table', ben, { requestId: randomUUID() })).status).toBe(200);
  const rewritten = await storedAggregate(id);
  expect(rewritten.schemaVersion).toBe(5);
  expect(controllerKinds(rewritten)).toEqual(['player', 'player']);
});

/** Returns the database to the names written when a table was called a Table Session, with every aggregate as version 4. */
async function revertToTableSessionNames() {
  await administration.query(`SET search_path = "${schema}"`);
  await administration.query(`UPDATE tables SET aggregate = ${aggregateAsVersion(4)}`);
  await administration.query('ALTER TABLE tables RENAME TO table_sessions');
  await administration.query('ALTER INDEX tables_open_online RENAME TO table_sessions_open_online');
  await administration.query('ALTER INDEX tables_load_at_startup RENAME TO table_sessions_load_at_startup');
  for (const table of ['processed_requests', 'acceptance_attempts', 'table_memberships', 'analysis_evaluations', 'analysis_scores']) await administration.query(`ALTER TABLE ${table} RENAME COLUMN table_id TO table_session_id`);
  for (const table of ['creation_requests', 'processed_requests']) await administration.query(`UPDATE ${table} SET outcome = outcome - 'tableId' - 'tableRevision'
    || jsonb_strip_nulls(jsonb_build_object('tableSessionId', outcome->'tableId', 'sessionRevision', outcome->'tableRevision')) WHERE outcome ? 'tableId'`);
  await administration.query('RESET search_path');
}

test('a database written when a table was called a Table Session keeps its tables and remembered requests under the new names', async () => {
  await stop();
  // Only this test's table: the rows earlier tests left behind are in other versions.
  await administration.query(`TRUNCATE "${schema}".tables CASCADE`);
  await start();
  const ann = (await fetch(base + '/api/identity')).headers.get('set-cookie')!.split(';')[0]!;
  await nameGuest(base, ann, 'Ann');
  const creation = { requestId: randomUUID(), mode: 'practice', bots: [{ name: 'Rex', playingStrategy: baselinePlayingStrategy }] };
  const created = await (await post('/api/tables', ann, creation)).json();
  const id = created.tableId as string, player = created.bindings[0].participantId as string;
  const seating = { requestId: randomUUID(), expectedPokerRevision: 0, participantId: player, seat: 1, buyIn: 1000 };
  const seated = await (await post('/api/tables/' + id + '/seat-participant', ann, seating)).json();
  expect(seated).toMatchObject({ ok: true, tableId: id });
  const before = await read({ id, cookie: ann } as Table);
  await stop();
  await revertToTableSessionNames();
  await start();

  expect(await read({ id, cookie: ann } as Table)).toEqual({ ...before, serverTime: expect.any(Number) });
  expect((await (await get('/api/tables', ann)).json()).tables).toMatchObject([{ tableId: id, mode: 'practice' }]);
  // A repeated request still answers with its first outcome.
  expect(await (await post('/api/tables', ann, creation)).json()).toEqual(created);
  expect(await (await post('/api/tables/' + id + '/seat-participant', ann, seating)).json()).toEqual(seated);
  const old = await administration.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = $1 AND (table_name = 'table_sessions' OR column_name = 'table_session_id')`, [schema]);
  expect(old.rows).toEqual([]);
  const indexes = await administration.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'tables'`, [schema]);
  expect(indexes.rows.map(row => row.indexname).filter(name => /open_online|load_at_startup/.test(name)).sort()).toEqual(['tables_load_at_startup', 'tables_open_online']);

  // The row is rewritten in the current version at the table's next commit.
  expect((await post('/api/tables/' + id + '/set-sitting-out', ann, { requestId: randomUUID(), expectedPokerRevision: seated.pokerRevision, participantId: player, sittingOut: true })).status).toBe(200);
  const rewritten = await storedAggregate(id);
  expect(rewritten).toMatchObject({ schemaVersion: 5, tableId: id, tableRevision: before.tableRevision + 1 });
  expect(Object.keys(rewritten)).not.toEqual(expect.arrayContaining(['tableSessionId']));
  expect(Object.keys(rewritten)).not.toEqual(expect.arrayContaining(['sessionRevision']));
});
