import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { expect, it } from 'vitest';
import { FakeHarnessAdapter } from './boat.js';
import { RunService } from './runs.js';
import { FileStore, localOwner, PostgresStore, type Store } from './store.js';
import { Workspace } from './workspace.js';

async function targets(store: Store) {
  return store.read(state => Object.fromEntries(state.targets.map(target => [target.id, target])));
}

it('refreshes default FileStore target configuration from the current environment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pa-store-test-'));
  try {
    const ids = { 'main-personal-agent': 'box1' };
    const unconfigured = await FileStore.open(directory, 'boat', ids, {});
    expect(await targets(unconfigured)).toMatchObject({
      'fake-local': { adapter: 'fake', enabled: true },
      'main-personal-agent': { adapter: 'boat', sandboxId: 'box1', enabled: false },
      'main-dev': { adapter: 'boat', enabled: false },
    });
    const boat = await FileStore.open(directory, 'boat', ids, {
      BOAT_API_KEY: 'test-key', BOAT_PERSONAL_HARNESS: 'claude', BOAT_DEV_HARNESS: 'pi',
      BOAT_DEFAULT_MODEL: 'test-model', BOAT_DEFAULT_REASONING_EFFORT: 'high',
    });
    expect(await targets(boat)).toMatchObject({
      'main-personal-agent': { harness: 'claude', enabled: true, config: { model: 'test-model', reasoningEffort: 'high' } },
      'main-dev': { harness: 'pi', enabled: false },
    });
    const local = await FileStore.open(directory, 'fake', ids, {});
    const configured = await targets(local);
    expect(configured['main-personal-agent']).toMatchObject({ adapter: 'fake', harness: 'codex', enabled: true });
    expect(configured['main-personal-agent'].config).toEqual({});
    expect(configured['main-personal-agent'].sandboxId).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const databaseUrl = process.env.PERSONAL_AGENT_TEST_DATABASE_URL ?? process.env.DATABASE_URL;

it.skipIf(!databaseUrl)('auto-migrates PostgreSQL and preserves workspace CRUD, runs, and serialized writes across pools', async () => {
  const admin = new pg.Pool({ connectionString: databaseUrl });
  const schema = 'pa_test_' + randomUUID().replaceAll('-', '');
  const isolated = new URL(databaseUrl!);
  isolated.searchParams.set('options', `-c search_path=${schema}`);
  const stores = new Set<PostgresStore>();
  const open = async (harness: 'fake' | 'boat' = 'fake', sandboxIds = {}, env = {}) => {
    const store = await PostgresStore.open(isolated.href, harness, sandboxIds, env);
    stores.add(store);
    return store;
  };

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const first = await open();
    const workspace = new Workspace(first);
    expect((await workspace.channels(localOwner)).map(channel => channel.slug)).toEqual(['inbox', 'research']);
    const channel = await workspace.createChannel(localOwner, 'test', {
      name: 'Test', description: '', instructions: 'Be brief.', surfaceType: 'doc', surfaceState: { text: '' },
    });
    await workspace.updateChannel(localOwner, channel.id, { surfaceState: { text: 'Updated document' } });
    const note = await workspace.createNote(localOwner, { channelId: channel.id, title: 'Reference', body: 'Saved' });
    const other = await open();
    const increment = (store: Store) => store.transact(state => { state.notes.find(item => item.id === note.id)!.version++; });
    await Promise.all(Array.from({ length: 20 }, (_, index) => increment(index % 2 ? first : other)));
    expect((await workspace.notes(localOwner, channel.id))[0].version).toBe(21);
    await expect(first.transact(state => {
      state.notes.splice(0, 1);
      throw new Error('transaction rejected');
    })).rejects.toThrow('transaction rejected');
    const invalidNote = { ...note, channelId: 'missing' };
    await expect(first.transact(state => {
      state.channels.find(item => item.id === channel.id)!.name = 'Rolled back';
      state.notes.push({ ...invalidNote, id: randomUUID() });
    })).rejects.toThrow('foreign key constraint');
    expect((await workspace.channels(localOwner)).find(item => item.id === channel.id)?.name).toBe('Test');

    const fake = new FakeHarnessAdapter(0);
    const runs = new RunService(first, { fake, boat: fake });
    const run = await runs.submitRun(localOwner, { channelId: channel.id, input: 'Persist a run', newConversation: true });
    await runs.processRun(run);
    await runs.processRun(run);
    await first.close();
    stores.delete(first);

    const restarted = await open('boat', { 'main-personal-agent': 'configured-box' }, {
      BOAT_API_KEY: 'test-key', BOAT_PERSONAL_HARNESS: 'claude', BOAT_DEFAULT_MODEL: 'model',
    });
    const reopened = new Workspace(restarted);
    expect(await reopened.channels(localOwner)).toHaveLength(3);
    expect((await reopened.channels(localOwner)).find(item => item.id === channel.id)?.surfaceState).toEqual({ text: 'Updated document' });
    expect(await targets(restarted)).toMatchObject({
      'fake-local': { adapter: 'fake', enabled: true },
      'main-personal-agent': { adapter: 'boat', enabled: true, sandboxId: 'configured-box', harness: 'claude', config: { model: 'model' } },
      'main-dev': { adapter: 'boat', enabled: false },
    });
    expect((await reopened.messages(localOwner, channel.id)).map(message => message.authorType)).toEqual(['user', 'agent']);
    const saved = await new RunService(restarted, { fake, boat: fake }).events(localOwner, run.id);
    expect(saved.run).toMatchObject({ status: 'completed', newConversation: true });
    expect(saved.events.map(event => event.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    await restarted.transact(state => { state.notes = state.notes.filter(item => item.id !== note.id); });
    expect(await new Workspace(other).notes(localOwner, channel.id)).toEqual([]);
  } finally {
    try {
      await Promise.all([...stores].map(store => store.close()));
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
});

