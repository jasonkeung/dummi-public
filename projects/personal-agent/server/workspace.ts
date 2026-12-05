import { randomUUID } from 'node:crypto';
import type { Channel, Note, Scope } from '../shared/domain.js';
import { HttpError } from './runs.js';
import { now, owns, type State, type Store } from './store.js';

type ChannelFields = Pick<Channel, 'name' | 'description' | 'instructions' | 'surfaceType' | 'surfaceState'>;

function requireChannel(state: Readonly<State>, scope: Scope, id: string) {
  const channel = state.channels.find(item => item.id === id && owns(scope, item));
  if (!channel) throw new HttpError(404, 'Channel not found.');
  return channel;
}

export class Workspace {
  constructor(private readonly store: Store) {}

  channels(scope: Scope) {
    return this.store.read(state => state.channels.filter(channel => owns(scope, channel)));
  }

  createChannel(scope: Scope, slug: string, fields: ChannelFields) {
    return this.store.transact(state => {
      if (state.channels.some(channel => owns(scope, channel) && channel.slug === slug)) {
        throw new HttpError(409, 'Channel slug already exists.');
      }
      const timestamp = now();
      const channel: Channel = {
        ...scope, ...fields, id: randomUUID(), slug, createdAt: timestamp, updatedAt: timestamp,
      };
      state.channels.push(channel);
      return channel;
    });
  }

  updateChannel(scope: Scope, id: string, fields: Partial<ChannelFields>) {
    return this.store.transact(state =>
      Object.assign(requireChannel(state, scope, id), fields, { updatedAt: now() }));
  }

  messages(scope: Scope, id: string) {
    return this.store.read(state => {
      requireChannel(state, scope, id);
      return state.messages.filter(message => message.channelId === id);
    });
  }

  targets(scope: Scope) {
    return this.store.read(state => state.targets.filter(target => target.workspaceId === scope.workspaceId));
  }

  notes(scope: Scope, channelId?: string) {
    return this.store.read(state => {
      if (channelId) requireChannel(state, scope, channelId);
      return state.notes.filter(note => owns(scope, note) && (!channelId || !note.channelId || note.channelId === channelId));
    });
  }

  createNote(scope: Scope, fields: Pick<Note, 'channelId' | 'title' | 'body'>) {
    return this.store.transact(state => {
      if (fields.channelId) requireChannel(state, scope, fields.channelId);
      const note: Note = { ...scope, ...fields, id: randomUUID(), version: 1, updatedAt: now() };
      state.notes.push(note);
      return note;
    });
  }

  updateNote(scope: Scope, id: string, fields: Partial<Pick<Note, 'title' | 'body'>>, version?: number) {
    return this.store.transact(state => {
      const note = state.notes.find(item => item.id === id && owns(scope, item));
      if (!note) throw new HttpError(404, 'Note not found.');
      if (version !== undefined && note.version !== version) throw new HttpError(409, 'The note has changed. Reload before saving.');
      return Object.assign(note, fields, { version: note.version + 1, updatedAt: now() });
    });
  }
}
