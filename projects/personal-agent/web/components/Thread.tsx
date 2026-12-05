import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@jasonkeung/design-system/button';
import { Card } from '@jasonkeung/design-system/card';
import { Input } from '@jasonkeung/design-system/input';
import { Toggle } from '@jasonkeung/design-system/toggle';
import { Textarea } from '@jasonkeung/design-system/textarea';
import { ArrowUp, Check, Circle, CornerDownRight, FileText, Hash, Sparkles } from 'lucide-react';
import Markdown from 'react-markdown';
import { isActive, type Channel, type Message, type Run, type RunEvent, type Target, type UiBlock } from '../../shared/domain.js';
import { errorMessage, type Client } from '../api.js';
import { Choice } from './Choice.js';

function Block({ block }: { block: UiBlock }) {
  return (
    <Card className="response-card">
      <strong>{block.type === 'artifact_preview' && <FileText size={16} aria-hidden="true" />} {block.title}</strong>
      {block.type === 'status_card' && <p>{block.detail}</p>}
      {block.type === 'artifact_preview' && <pre>{block.text}</pre>}
      {block.type === 'checklist' && (
        <ul>{block.items.map(item => (
          <li key={item.label}>{item.done ? <Check size={16} aria-label="Done" /> : <Circle size={16} aria-label="Pending" />}{item.label}</li>
        ))}</ul>
      )}
    </Card>
  );
}

function RunActivity({ run, client, refresh }: { run: Run; client: Client; refresh: () => void }) {
  const [event, setEvent] = useState<RunEvent>();
  const [steering, setSteering] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = isActive(run);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let cursor = 0;
    async function watch() {
      while (!controller.signal.aborted) {
        try {
          await client.stream(run.id, cursor, controller.signal, next => {
            cursor = next.seq;
            if (next.kind === 'progress') setEvent(next);
          });
          if (!controller.signal.aborted) refresh();
        } catch {
          if (!controller.signal.aborted) refresh();
        }
        if (!controller.signal.aborted) await new Promise(resolve => setTimeout(resolve, 750));
      }
    }
    void watch();
    return () => controller.abort();
  }, [active, client, refresh, run.id]);

  async function act(action: 'steer' | 'cancel') {
    setBusy(true);
    setError('');
    try {
      await client.request(`/runs/${run.id}/${action}`, 'POST', action === 'steer' ? { message } : undefined);
      setSteering(false);
      setMessage('');
      refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (run.status === 'completed') return null;
  return (
    <div className="run-activity">
      <div className="run-status" role="status">
        <span className="run-dot" data-active={active} />
        <strong>{run.status}</strong>
        {active && typeof event?.payload.message === 'string' && <span>{event.payload.message}</span>}
      </div>
      {(error || run.error) && <p role="alert">{error || run.error}</p>}
      {active && (
        <div className="run-actions">
          <Button type="button" className="compact-button" variant="ghost" disabled={busy || run.status !== 'running'} aria-expanded={steering} onClick={() => setSteering(!steering)}>Steer</Button>
          <Button type="button" className="compact-button" variant="ghost" disabled={busy || run.status === 'dispatching'} onClick={() => void act('cancel')}>Cancel run</Button>
        </div>
      )}
      {active && steering && (
        <form className="inline-form" onSubmit={submit => { submit.preventDefault(); void act('steer'); }}>
          <Input className="w-full" aria-label="Steering message" value={message} onChange={(change: React.ChangeEvent<HTMLInputElement>) => setMessage(change.target.value)} />
          <Button type="submit" disabled={busy || !message.trim()}>Send steering</Button>
        </form>
      )}
    </div>
  );
}

export function Thread({ channel, messages, runs, targets, targetId, onTarget, client, refresh }: {
  channel: Channel; messages: Message[]; runs: Run[]; targets: Target[]; targetId: string;
  onTarget: (id: string) => void; client: Client; refresh: () => void;
}) {
  const [input, setInput] = useState('');
  const [newConversation, setNewConversation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<{ input: string; target: string; newConversation: boolean; key: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const runsById = new Map(runs.map(run => [run.id, run]));
  const options = targets.filter(target => target.enabled).map(target => ({
    value: target.id, label: `${target.name} · ${target.harness}`,
  }));

  useLayoutEffect(() => {
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages.length]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const prompt = input.trim();
    if (!prompt || !targetId || busy) return;
    if (retry.current?.input !== prompt || retry.current?.target !== targetId || retry.current?.newConversation !== newConversation) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
      retry.current = { input: prompt, target: targetId, newConversation, key };
    }
    setBusy(true);
    setError('');
    try {
      await client.request('/runs', 'POST', {
        channelId: channel.id, targetId, input: prompt, idempotencyKey: retry.current.key,
        ...(newConversation ? { newConversation: true } : {}),
      });
      setInput('');
      setNewConversation(false);
      retry.current = null;
      follow.current = true;
      refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="thread" aria-label="Channel thread">
      <div className="message-scroll" ref={list} onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        follow.current = scrollHeight - scrollTop - clientHeight < 120;
      }}>
        <div className="message-list">
          {!messages.length && (
            <div className="channel-intro">
              <div className="intro-icon"><Hash size={27} aria-hidden="true" /></div>
              <h2>{channel.name}</h2>
              {channel.description && <p>{channel.description}</p>}
            </div>
          )}
          {messages.map(message => {
            const run = message.authorType === 'user' ? runsById.get(message.runId) : undefined;
            return (
              <article className="message" key={message.id}>
                <span className="avatar" data-author={message.authorType} aria-hidden="true">
                  {message.authorType === 'agent' ? <Sparkles size={16} /> : message.authorName.slice(0, 1)}
                </span>
                <div className="message-body">
                  <div className="message-meta">
                    <strong>{message.authorName}</strong>
                    <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
                  </div>
                  <div className="markdown"><Markdown skipHtml>{message.content}</Markdown></div>
                  {message.uiBlocks.map((block, index) => <Block key={`${message.id}-${block.type}-${block.title}-${index}`} block={block} />)}
                  {run && <RunActivity run={run} client={client} refresh={refresh} />}
                </div>
              </article>
            );
          })}
        </div>
      </div>
      <div className="composer-wrap">
        <form className="composer" onSubmit={submit}>
          <Textarea className="composer-input" aria-label={`Message ${channel.name}`} placeholder={`Message #${channel.slug}`} rows={2}
            value={input} disabled={busy} onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setInput(event.target.value)} />
          <div className="composer-bar">
            <Choice label="Run target and harness" value={targetId || null} options={options} onChange={onTarget} disabled={busy || !options.length} />
            <Toggle className="new-conversation" variant="default" size="sm" pressed={newConversation} onPressedChange={setNewConversation} disabled={busy}>
              New conversation
            </Toggle>
            <Button className="send-button" type="submit" size="icon" aria-label="Send prompt" disabled={busy || !targetId || !input.trim()}>
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
        </form>
        {error && <p className="composer-error" role="alert"><CornerDownRight size={16} aria-hidden="true" />{error}</p>}
      </div>
    </section>
  );
}
