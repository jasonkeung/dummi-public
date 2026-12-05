import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Channel, Data, Message, Note, Run, RunEvent, Scope, Target } from '../shared/domain.js';
export type { Channel, Message, Note, Run, RunEvent, Target } from '../shared/domain.js';

export interface State {
  channels: Channel[];
  messages: Message[];
  targets: Target[];
  runs: Run[];
  events: RunEvent[];
  notes: Note[];
}

export interface Store {
  readonly kind: string;
  read<T>(select: (state: Readonly<State>) => T): Promise<T>;
  transact<T>(change: (state: State) => T): Promise<T>;
}

export const localOwner: Scope = { workspaceId: 'local', ownerId: 'owner' };
export const now = () => new Date().toISOString();
export const owns = (scope: Scope, item: Scope) =>
  item.ownerId === scope.ownerId && item.workspaceId === scope.workspaceId;

export function appendEvent(state: State, run: Run, kind: string, payload: Data = {}) {
  const previous = state.events.findLast(event => event.runId === run.id);
  state.events.push({
    id: randomUUID(), runId: run.id, seq: (previous?.seq ?? 0) + 1,
    kind, payload, createdAt: now(),
  });
}

function seed(harness: 'fake' | 'boat', sandboxIds: Record<string, string | undefined>): State {
  const createdAt = now();
  const timestamps = { createdAt, updatedAt: createdAt };
  return {
    channels: [
      { id: 'inbox', slug: 'inbox', name: 'Inbox', description: 'A place to start anything.' },
      { id: 'research', slug: 'research', name: 'Research', description: 'Collect questions, sources, and findings.' },
    ].map(channel => ({
      ...localOwner, ...timestamps, ...channel, instructions: '', surfaceType: 'doc', surfaceState: { text: '' },
    })),
    targets: [
      { id: 'fake-local', name: 'Fake local', description: 'Deterministic local harness', harness: 'fake', adapter: 'fake' },
      { id: 'main-personal-agent', name: 'Personal agent', description: 'Personal Boat sandbox', harness: 'codex', adapter: harness },
      { id: 'main-dev', name: 'Development', description: 'Development Boat sandbox', harness: 'codex', adapter: harness },
    ].map((target): Target => ({
      ...timestamps, ...target, adapter: target.adapter === 'boat' ? 'boat' : 'fake',
      workspaceId: localOwner.workspaceId, maxDepth: 2, enabled: true, config: {},
      sandboxId: sandboxIds[target.id],
    })),
    messages: [], runs: [], events: [], notes: [],
  };
}

export class FileStore implements Store {
  readonly kind = 'file';
  private pending: Promise<unknown> = Promise.resolve();

  private constructor(private readonly file: string, private state: State) {}

  static async open(dir: string, harness: 'fake' | 'boat' = 'fake', sandboxIds: Record<string, string | undefined> = {}) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, 'state.json');
    let state: State;
    try {
      state = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const store = new FileStore(file, seed(harness, sandboxIds));
      await store.persist(store.state);
      return store;
    }
    const defaults = seed(harness, sandboxIds);
    for (const target of state.targets) {
      const configured = defaults.targets.find(item => item.id === target.id);
      if (configured) {
        target.adapter = configured.adapter;
        target.sandboxId = configured.sandboxId;
      }
    }
    return new FileStore(file, state);
  }

  async read<T>(select: (state: Readonly<State>) => T): Promise<T> {
    await this.pending;
    return select(structuredClone(this.state));
  }

  transact<T>(change: (state: State) => T): Promise<T> {
    const operation = this.pending.then(async () => {
      const next = structuredClone(this.state);
      const result = structuredClone(change(next));
      await this.persist(next);
      this.state = next;
      return result;
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  private async persist(state: State) {
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
      await rename(temporary, this.file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
}

export function createStore(env: NodeJS.ProcessEnv = process.env) {
  if (env.DATABASE_URL) {
    throw new Error('PostgreSQL runtime storage is not implemented in Milestone 1. Unset DATABASE_URL to use the file store.');
  }
  return FileStore.open(env.PERSONAL_AGENT_DATA_DIR ?? '.data', env.PERSONAL_AGENT_HARNESS === 'boat' ? 'boat' : 'fake', {
    'main-personal-agent': env.BOAT_PERSONAL_SANDBOX_ID,
    'main-dev': env.BOAT_DEV_SANDBOX_ID,
  });
}
