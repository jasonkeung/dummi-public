CREATE TABLE channels (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  owner_id text NOT NULL,
  slug text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  surface_type text NOT NULL DEFAULT 'none' CHECK (surface_type IN ('none', 'doc', 'whiteboard')),
  surface_state jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, owner_id, slug)
);

CREATE TABLE targets (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  adapter text NOT NULL CHECK (adapter IN ('fake', 'boat')),
  harness text NOT NULL,
  sandbox_id text,
  credential_profile text,
  max_depth integer NOT NULL DEFAULT 0 CHECK (max_depth >= 0),
  enabled boolean NOT NULL DEFAULT true,
  config jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);

CREATE TABLE runs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  owner_id text NOT NULL,
  channel_id text NOT NULL REFERENCES channels (id),
  parent_run_id text REFERENCES runs (id),
  depth integer NOT NULL DEFAULT 0 CHECK (depth >= 0),
  idempotency_key text,
  correlation_token text NOT NULL UNIQUE,
  target_id text NOT NULL REFERENCES targets (id),
  adapter text NOT NULL CHECK (adapter IN ('fake', 'boat')),
  harness text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'dispatching', 'running', 'completed', 'failed', 'cancelled', 'indeterminate')),
  input text NOT NULL,
  output text,
  error text,
  remote_run jsonb,
  remote_cursor integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE UNIQUE INDEX runs_owner_idempotency ON runs (owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX runs_channel ON runs (channel_id, created_at);
CREATE INDEX runs_in_flight ON runs (status, created_at)
  WHERE status IN ('queued', 'dispatching', 'running');
CREATE INDEX runs_parent ON runs (parent_run_id);

CREATE TABLE messages (
  id text PRIMARY KEY,
  channel_id text NOT NULL REFERENCES channels (id),
  run_id text REFERENCES runs (id),
  author_type text NOT NULL CHECK (author_type IN ('user', 'agent', 'system')),
  author_name text NOT NULL,
  content text NOT NULL,
  ui_blocks jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX messages_channel ON messages (channel_id, created_at);

CREATE TABLE run_events (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs (id),
  seq integer NOT NULL CHECK (seq > 0),
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, seq)
);

CREATE TABLE notes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  owner_id text NOT NULL,
  channel_id text REFERENCES channels (id),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notes_scope ON notes (workspace_id, owner_id, channel_id);
