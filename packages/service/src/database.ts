import type { Pool, PoolClient } from 'pg';

const schema = `
CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY,
  owner_key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  dapp_url text,
  archived boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  active_version integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_owner_idx ON projects(owner_key, created_at DESC, id);

CREATE TABLE IF NOT EXISTS policies (
  project_id uuid NOT NULL REFERENCES projects(id),
  version integer NOT NULL,
  policy jsonb NOT NULL,
  activation_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id, version)
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  digest text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('operator', 'demo')),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS demo_project_id uuid REFERENCES projects(id);

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  name text NOT NULL,
  digest text NOT NULL UNIQUE,
  prefix text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_project_idx ON api_keys(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sponsorship_requests (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  chain_project_id uuid NOT NULL REFERENCES projects(id),
  version integer,
  idempotency_key text NOT NULL,
  intent jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('preparing', 'prepared', 'submission_pending', 'submitted', 'confirmed', 'reverted', 'rejected', 'failed')),
  code text,
  message text,
  native_transaction jsonb,
  sender_digest text,
  reservation_hash text,
  raw text,
  hash text UNIQUE,
  receipt jsonb,
  fee_payer text,
  fee_wei numeric(78, 0),
  settlement jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  confirmed_at timestamptz,
  checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS requests_project_date_idx ON sponsorship_requests(project_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS requests_chain_project_idx ON sponsorship_requests(chain_project_id);
CREATE INDEX IF NOT EXISTS requests_pending_idx ON sponsorship_requests(project_id, checked_at NULLS FIRST) WHERE status IN ('submission_pending', 'submitted');
CREATE INDEX IF NOT EXISTS requests_reconcile_idx ON sponsorship_requests(checked_at NULLS FIRST, created_at)
  WHERE hash IS NOT NULL AND (status IN ('submission_pending', 'submitted') OR (receipt IS NOT NULL AND fee_wei IS NULL));
CREATE INDEX IF NOT EXISTS requests_wallet_idx ON sponsorship_requests(project_id, (intent->>'sender'));
CREATE INDEX IF NOT EXISTS requests_contract_idx ON sponsorship_requests(project_id, (intent->>'to'));

CREATE TABLE IF NOT EXISTS simulations (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS simulations_project_idx ON simulations(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid REFERENCES projects(id),
  actor text NOT NULL,
  action text NOT NULL,
  info jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_project_idx ON audit_events(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_windows (
  scope text NOT NULL,
  bucket bigint NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY(scope, bucket)
);
CREATE INDEX IF NOT EXISTS rate_bucket_idx ON rate_windows(bucket);
`;

export type Database = Pick<Pool, 'query'>;

export async function inTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await run(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function initializeDatabase(pool: Pool) {
  await inTransaction(pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(1663415159)');
    await db.query(schema);
  });
}

export function audit(db: Database, actor: string, action: string, projectId: string | null, info: Record<string, unknown> = {}) {
  return db.query('INSERT INTO audit_events(actor, action, project_id, info) VALUES ($1,$2,$3,$4)', [actor, action, projectId, info]);
}
