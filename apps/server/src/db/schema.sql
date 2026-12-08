CREATE TABLE IF NOT EXISTS local_users (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE
);
-- Check first: even a no-op ALTER takes an exclusive lock that would block startup behind in-flight transactions.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'local_users' AND column_name = 'display_name') THEN
    ALTER TABLE local_users ADD COLUMN display_name text;
  END IF;
END $$;
-- When the Guest last made a request, by the server's clock (epoch ms), written at most once a day (ADR-0037). Guests
-- from before it count as seen at the upgrade, so none is purged as idle at once. Check first, as for display_name.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'local_users' AND column_name = 'last_seen_at') THEN
    ALTER TABLE local_users ADD COLUMN last_seen_at bigint NOT NULL DEFAULT (extract(epoch FROM now()) * 1000)::bigint;
    ALTER TABLE local_users ALTER COLUMN last_seen_at SET DEFAULT 0;
  END IF;
END $$;
-- The User's Trainer Configuration (ADR-0041), null until they first change it: the default. Configurations kept per
-- Participant before it are discarded, so every existing User starts from the default. Check first, as for display_name.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'local_users' AND column_name = 'trainer_configuration') THEN
    ALTER TABLE local_users ADD COLUMN trainer_configuration jsonb;
  END IF;
END $$;
-- User-scoped changes already applied, by request ID. They go with their User when an idle Guest is purged.
-- The table was named guest_requests before; it keeps its rows under the new name. Guarded by the catalog alone, so
-- that later startups take no lock.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class AS r JOIN pg_namespace AS n ON n.oid = r.relnamespace WHERE n.nspname = current_schema() AND r.relname = 'guest_requests' AND r.relkind = 'r')
    AND NOT EXISTS (SELECT 1 FROM pg_class AS r JOIN pg_namespace AS n ON n.oid = r.relnamespace WHERE n.nspname = current_schema() AND r.relname = 'user_requests') THEN
    ALTER TABLE guest_requests RENAME TO user_requests;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS user_requests (
  user_id uuid NOT NULL REFERENCES local_users(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  outcome jsonb NOT NULL,
  PRIMARY KEY(user_id, request_id)
);
-- A table was called a Table Session before. Its rows keep everything under the new names: the outcomes remembered for
-- repeated requests have their keys renamed here, and each aggregate as its table is read (`upgradeTable`). Stored
-- analyses are derived (ADR-0006) and keyed by a hash of the old names, so they are dropped and computed again when
-- asked for. Guarded by the catalog alone, so that later startups take no lock.
DO $$
DECLARE renamed text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class AS r JOIN pg_namespace AS n ON n.oid = r.relnamespace WHERE n.nspname = current_schema() AND r.relname = 'table_sessions' AND r.relkind = 'r')
    AND NOT EXISTS (SELECT 1 FROM pg_class AS r JOIN pg_namespace AS n ON n.oid = r.relnamespace WHERE n.nspname = current_schema() AND r.relname = 'tables') THEN
    ALTER TABLE table_sessions RENAME TO tables;
    ALTER INDEX IF EXISTS table_sessions_open_online RENAME TO tables_open_online;
    ALTER INDEX IF EXISTS table_sessions_load_at_startup RENAME TO tables_load_at_startup;
    FOR renamed IN SELECT r.relname FROM pg_attribute AS a JOIN pg_class AS r ON r.oid = a.attrelid JOIN pg_namespace AS n ON n.oid = r.relnamespace
      WHERE n.nspname = current_schema() AND r.relkind = 'r' AND a.attname = 'table_session_id' AND NOT a.attisdropped LOOP
      EXECUTE format('ALTER TABLE %I RENAME COLUMN table_session_id TO table_id', renamed);
    END LOOP;
    FOREACH renamed IN ARRAY ARRAY['creation_requests', 'processed_requests'] LOOP
      IF to_regclass(quote_ident(current_schema()) || '.' || renamed) IS NOT NULL THEN
        EXECUTE format('UPDATE %I SET outcome = outcome - ''tableSessionId'' - ''sessionRevision''
          || jsonb_strip_nulls(jsonb_build_object(''tableId'', outcome->''tableSessionId'', ''tableRevision'', outcome->''sessionRevision''))
          WHERE outcome ? ''tableSessionId''', renamed);
      END IF;
    END LOOP;
    FOREACH renamed IN ARRAY ARRAY['analysis_evaluations', 'analysis_scores'] LOOP
      IF to_regclass(quote_ident(current_schema()) || '.' || renamed) IS NOT NULL THEN EXECUTE format('DELETE FROM %I', renamed); END IF;
    END LOOP;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS tables (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES local_users(id),
  aggregate jsonb NOT NULL,
  -- True exactly while the table has scheduled work, written in the same commit that creates or ends it.
  load_at_startup boolean NOT NULL DEFAULT false,
  -- Server time (epoch ms) of the last committed change; an Online Table closes 24 hours after it.
  last_committed_at bigint NOT NULL DEFAULT 0,
  -- A Closed Table, mirroring the aggregate's `closed`, written in the commit that closes it.
  closed boolean NOT NULL DEFAULT false
);
-- Tables written before table loading and closing gain these columns. Each table counts as changed at the upgrade, so
-- no Online Table is closed as idle at once, and none loads at startup until a commit says it has scheduled work. The
-- guard reads the catalog alone: parallel schemas may be dropped meanwhile.
DO $$
DECLARE present text[];
BEGIN
  SELECT coalesce(array_agg(a.attname::text), '{}') INTO present FROM pg_attribute AS a JOIN pg_class AS r ON r.oid = a.attrelid JOIN pg_namespace AS n ON n.oid = r.relnamespace
  WHERE n.nspname = current_schema() AND r.relname = 'tables' AND a.attname IN ('load_at_startup', 'last_committed_at', 'closed') AND NOT a.attisdropped;
  IF NOT 'load_at_startup' = ANY(present) THEN
    ALTER TABLE tables ADD COLUMN load_at_startup boolean NOT NULL DEFAULT false;
  END IF;
  IF NOT 'last_committed_at' = ANY(present) THEN
    ALTER TABLE tables ADD COLUMN last_committed_at bigint NOT NULL DEFAULT (extract(epoch FROM now()) * 1000)::bigint;
    ALTER TABLE tables ALTER COLUMN last_committed_at SET DEFAULT 0;
  END IF;
  IF NOT 'closed' = ANY(present) THEN
    ALTER TABLE tables ADD COLUMN closed boolean NOT NULL DEFAULT false;
  END IF;
END $$;
-- The idle-table sweep reads only the open Online Tables, oldest change first.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'tables' AND indexname = 'tables_open_online') THEN
    CREATE INDEX tables_open_online ON tables (last_committed_at) WHERE NOT closed AND aggregate->>'mode' = 'online';
  END IF;
END $$;
-- Startup loads only the tables with scheduled work. Guarded: even a no-op CREATE INDEX IF NOT EXISTS takes a SHARE lock.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'tables' AND indexname = 'tables_load_at_startup') THEN
    CREATE INDEX tables_load_at_startup ON tables (id) WHERE load_at_startup;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS creation_requests (
  user_id uuid NOT NULL REFERENCES local_users(id),
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  outcome jsonb NOT NULL,
  PRIMARY KEY(user_id, request_id)
);
CREATE TABLE IF NOT EXISTS processed_requests (
  table_id uuid NOT NULL REFERENCES tables(id),
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  outcome jsonb NOT NULL,
  PRIMARY KEY(table_id, request_id)
);
-- Deliberately no FK to a target's still-uncommitted tables row.
CREATE TABLE IF NOT EXISTS acceptance_attempts (
  scope_kind text NOT NULL,
  scope_id text NOT NULL,
  request_id text NOT NULL,
  fingerprint text NOT NULL,
  transaction_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'noncommit')),
  table_id uuid,
  PRIMARY KEY(scope_kind, scope_id, request_id)
);
-- Mirrors each player binding of a table's aggregate, written in the same transaction as every commit.
-- The primary key serves a User's lookups; the unique key serves a Participant's.
CREATE TABLE IF NOT EXISTS table_memberships (
  user_id uuid NOT NULL REFERENCES local_users(id),
  table_id uuid NOT NULL REFERENCES tables(id),
  participant_id text NOT NULL,
  status text NOT NULL CONSTRAINT table_memberships_status CHECK (status IN ('joined', 'left')),
  PRIMARY KEY(user_id, table_id),
  UNIQUE(table_id, participant_id)
);
-- Removal used to be its own membership status, under the unnamed check; it is now a Leave Table. Guarded by the named
-- check, read from the catalog alone, so that later startups take no lock.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint AS c JOIN pg_class AS r ON r.oid = c.conrelid JOIN pg_namespace AS n ON n.oid = r.relnamespace
    WHERE n.nspname = current_schema() AND r.relname = 'table_memberships' AND c.conname = 'table_memberships_status') THEN
    UPDATE table_memberships SET status = 'left' WHERE status = 'removed';
    ALTER TABLE table_memberships DROP CONSTRAINT IF EXISTS table_memberships_status_check,
      ADD CONSTRAINT table_memberships_status CHECK (status IN ('joined', 'left'));
  END IF;
END $$;
-- When the User last opened the table, by the server's clock (epoch ms); null until they have. The membership mirror
-- never writes it. Check first, as for display_name.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'table_memberships' AND column_name = 'opened_at') THEN
    ALTER TABLE table_memberships ADD COLUMN opened_at bigint;
  END IF;
END $$;
-- Version-1 aggregates predate the index. They are Practice Tables whose one player is joined.
INSERT INTO table_memberships (user_id, table_id, participant_id, status)
SELECT (binding->>'userId')::uuid, stored.id, binding->>'participantId', 'joined'
FROM tables AS stored, jsonb_array_elements(stored.aggregate->'bindings') AS binding
WHERE stored.aggregate->>'schemaVersion' = '1' AND binding->'controller'->>'kind' = 'human' AND binding ? 'userId'
ON CONFLICT DO NOTHING;
-- Analysis Results and scores belong to the Participant, authorized through the player's User.
CREATE TABLE IF NOT EXISTS analysis_evaluations (
  fingerprint text PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  table_id uuid NOT NULL REFERENCES tables(id),
  participant_id text NOT NULL,
  result jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS analysis_scores (
  fingerprint text PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  table_id uuid NOT NULL REFERENCES tables(id),
  participant_id text NOT NULL,
  result jsonb NOT NULL
);
-- Before M4 these were keyed to the Table Owner. Guarded so that later startups take no lock.
DO $$
DECLARE analysis_table text;
BEGIN
  FOREACH analysis_table IN ARRAY ARRAY['analysis_evaluations', 'analysis_scores'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = analysis_table AND column_name = 'owner_user_id') THEN
      EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS participant_id text', analysis_table);
      EXECUTE format('UPDATE %I SET participant_id = result->>''participantId''', analysis_table);
      EXECUTE format('ALTER TABLE %I ALTER COLUMN participant_id SET NOT NULL, DROP COLUMN owner_user_id', analysis_table);
    END IF;
  END LOOP;
END $$;
