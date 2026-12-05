import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@jasonkeung/design-system/button';
import { Input } from '@jasonkeung/design-system/input';
import { Hash, PanelLeft, PanelRight, Sparkles } from 'lucide-react';
import type { Channel, Message, Note, Run, Target } from '../shared/domain.js';
import { ApiError, createClient, errorMessage } from './api.js';
import { Brain } from './components/Brain.js';
import { ChannelDrawer, Sidebar } from './components/Sidebar.js';
import { Thread } from './components/Thread.js';

function TokenForm({ onToken }: { onToken: (token: string) => void }) {
  const [draft, setDraft] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) onToken(draft.trim());
  }
  return (
    <main className="workspace-gate">
      <form className="editor-form" onSubmit={submit}>
        <Brand />
        <h1>Unlock your workspace</h1>
        <Input className="w-full" type="password" aria-label="Workspace token" placeholder="Workspace token"
          value={draft} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)} />
        <Button type="submit" disabled={!draft.trim()}>Connect</Button>
      </form>
    </main>
  );
}

function Brand() {
  return <div className="brand"><span><Sparkles size={17} aria-hidden="true" /></span>Personal Agent</div>;
}

interface WorkspaceData {
  channelId?: string;
  channels: Channel[];
  messages: Message[];
  targets: Target[];
  runs: Run[];
  notes: Note[];
}

const tokenKey = 'personal-agent-token';

function readToken() {
  const { hash, pathname, search } = window.location;
  if (hash.startsWith('#token=')) {
    window.history.replaceState(null, '', pathname + search);
    try {
      const token = decodeURIComponent(hash.slice('#token='.length));
      if (token) localStorage.setItem(tokenKey, token);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
  }
  return localStorage.getItem(tokenKey) ?? '';
}

const emptyWorkspace: WorkspaceData = { channels: [], messages: [], targets: [], runs: [], notes: [] };

export function App() {
  const [token, setToken] = useState<string>();
  useLayoutEffect(() => { setToken(readToken()); }, []);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(emptyWorkspace);
  const [requestedChannel, setRequestedChannel] = useState('');
  const [requestedTarget, setRequestedTarget] = useState('main-personal-agent');
  const [revision, setRevision] = useState(0);
  const [sidebar, setSidebar] = useState(true);
  const [brain, setBrain] = useState(true);
  const [mobileView, setMobileView] = useState<'thread' | 'brain'>('thread');
  const client = useMemo(() => createClient(token ?? ''), [token]);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  const signOut = useCallback(() => {
    localStorage.removeItem(tokenKey);
    setToken('');
    setData(emptyWorkspace);
    setError('');
    setLocked(true);
  }, []);

  useEffect(() => {
    if (locked || token === undefined) return;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      const signal = controller.signal;
      try {
        const [channels, targets, runs] = await Promise.all([
          client.request<Channel[]>('/channels', 'GET', undefined, signal),
          client.request<Target[]>('/targets', 'GET', undefined, signal),
          client.request<Run[]>('/runs', 'GET', undefined, signal),
        ]);
        const channelId = channels.find(channel => channel.id === requestedChannel)?.id ?? channels[0]?.id;
        const [messages, notes] = channelId ? await Promise.all([
          client.request<Message[]>(`/channels/${channelId}/messages`, 'GET', undefined, signal),
          client.request<Note[]>(`/notes?channelId=${encodeURIComponent(channelId)}`, 'GET', undefined, signal),
        ]) : [[], []];
        if (!signal.aborted) {
          setData({ channelId, channels, messages, targets, runs, notes });
          setError('');
        }
      } catch (failure) {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) {
          signOut();
        } else {
          setError(errorMessage(failure));
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [client, locked, requestedChannel, revision, signOut, token]);

  if (locked) return <TokenForm onToken={next => {
    localStorage.setItem(tokenKey, next);
    setToken(next);
    setLocked(false);
  }} />;

  const channel = data.channels.find(item => item.id === (requestedChannel || data.channelId));
  const open = channel?.id === data.channelId;
  const targetId = data.targets.find(item => item.id === requestedTarget && item.enabled)?.id
    ?? data.targets.find(item => item.enabled)?.id ?? '';
  const runs = data.runs.filter(run => run.channelId === channel?.id);
  const navigation = {
    channels: data.channels, current: channel?.id ?? '', targets: data.targets, targetId,
    onChannel: (id: string) => { setRequestedChannel(id); setMobileView('thread'); },
    onTarget: setRequestedTarget,
    onSignOut: token && data.channels.length > 0 ? signOut : undefined,
    onCreate: async (name: string) => {
      const created = await client.request<Channel>('/channels', 'POST', { name, surfaceType: 'doc' });
      setData(current => ({ ...current, channels: [...current.channels, created] }));
      setRequestedChannel(created.id);
      setMobileView('thread');
    },
  };

  return (
    <div className="workspace" data-sidebar={sidebar} data-brain={brain} data-mobile-view={mobileView}>
      <header className="workspace-bar">
        <div className="workspace-brand">
          <ChannelDrawer {...navigation} />
          <Button className="desktop-toggle" variant="ghost" size="icon" aria-label={sidebar ? 'Hide navigation' : 'Show navigation'} aria-expanded={sidebar}
            onClick={() => setSidebar(!sidebar)}><PanelLeft aria-hidden="true" /></Button>
          <Brand />
        </div>
        <div className="channel-title">
          <Hash size={20} aria-hidden="true" />
          <h1>{channel?.name ?? 'Workspace'}</h1>
        </div>
        <div className="workspace-actions">
          <Button className="desktop-toggle" variant="ghost" size="icon" aria-label={brain ? 'Close channel brain' : 'Open channel brain'} aria-expanded={brain}
            onClick={() => setBrain(!brain)}><PanelRight aria-hidden="true" /></Button>
        </div>
      </header>
      <div className="mobile-tabs" aria-label="Channel view">
        <Button variant="ghost" aria-pressed={mobileView === 'thread'} onClick={() => setMobileView('thread')}>Thread</Button>
        <Button variant="ghost" aria-pressed={mobileView === 'brain'} onClick={() => setMobileView('brain')}>Surface & brain</Button>
      </div>
      {error && <div className="workspace-error" role="alert">{error} <Button size="sm" variant="outline" onClick={refresh}>Retry</Button></div>}
      <div className="workspace-grid">
        <Sidebar {...navigation} />
        {channel && open ? (
          <>
            <Thread key={`thread-${channel.id}`} channel={channel} messages={data.messages} runs={runs} targets={data.targets} targetId={targetId}
              onTarget={setRequestedTarget} client={client} refresh={refresh} />
            <Brain key={`brain-${channel.id}`} channel={channel} notes={data.notes} runs={runs} lineage={data.runs} targets={data.targets} client={client} refresh={refresh}
              onClose={() => setBrain(false)}
              onChannelSaved={saved => setData(current => ({
                ...current, channels: current.channels.map(item => item.id === saved.id ? saved : item),
              }))}
              onNoteSaved={saved => setData(current => {
                if (current.channelId !== channel.id) return current;
                const notes = current.notes.some(note => note.id === saved.id)
                  ? current.notes.map(note => note.id === saved.id ? saved : note) : [...current.notes, saved];
                return { ...current, notes };
              })}
            />
          </>
        ) : <main className="workspace-placeholder" role="status">{error ? 'Workspace unavailable' : 'Opening workspace…'}</main>}
      </div>
    </div>
  );
}
