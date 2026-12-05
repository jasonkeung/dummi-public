// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { App } from './App.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('loads channels and submits a prompt through the named controls', async () => {
  const timestamps = { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const fields = { ...timestamps, instructions: '', surfaceType: 'doc', surfaceState: {} };
  const channels = [
    { ...fields, id: 'inbox', name: 'Inbox', slug: 'inbox', description: 'A place to start anything.' },
    { ...fields, id: 'research', name: 'Research', slug: 'research', description: 'Collect findings.' },
  ];
  let sent: Record<string, unknown> | undefined;
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === '/api/channels') return Response.json(channels);
    if (path === '/api/targets') return Response.json([
      { id: 'main-personal-agent', name: 'Personal agent', enabled: true, harness: 'codex', adapter: 'fake' },
    ]);
    if (path === '/api/runs' && options?.method === 'POST') {
      sent = JSON.parse(String(options.body));
      return Response.json({ id: 'run' }, { status: 202 });
    }
    if (path === '/api/channels/research/messages' && sent) {
      return Response.json([
        { ...timestamps, id: 'prompt', runId: 'run', authorType: 'user', authorName: 'You', content: sent.input, uiBlocks: [] },
        { ...timestamps, id: 'answer', runId: 'run', authorType: 'agent', authorName: 'Personal agent', content: '**Local run complete**',
          uiBlocks: [{ type: 'checklist', title: 'Run summary', items: [{ label: 'Prompt received', done: true }] }] },
      ]);
    }
    return Response.json([]);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  const navigation = await screen.findByRole('navigation', { name: 'Workspace navigation' });
  expect(within(navigation).getByRole('button', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(within(navigation).getByRole('button', { name: 'Research' }));
  const composer = await screen.findByRole('textbox', { name: 'Message Research' });
  const button = screen.getByRole('button', { name: 'Send prompt' });
  expect(button).toBeDisabled();
  const fresh = screen.getByRole('button', { name: 'New conversation' });
  expect(fresh).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(fresh);
  expect(fresh).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(composer, { target: { value: 'Compare the sources' } });
  fireEvent.click(button);
  await waitFor(() => expect(sent).toMatchObject({
    channelId: 'research', targetId: 'main-personal-agent', input: 'Compare the sources',
    idempotencyKey: expect.any(String), newConversation: true,
  }));
  expect(await screen.findByText('Local run complete')).toBeVisible();
  expect(screen.getByText('Prompt received')).toBeVisible();
  expect(fresh).toHaveAttribute('aria-pressed', 'false');
});

it('signs in using the hash, persists across remounts, and signs out', async () => {
  const secret = 'phone+token/with=encoding';
  const channel = { id: 'inbox', name: 'Inbox', slug: 'inbox', surfaceType: 'none', surfaceState: {} };
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (new Headers(options?.headers).get('authorization') !== `Bearer ${secret}`) return Response.json({}, { status: 401 });
    return Response.json(path === '/api/channels' ? [channel] : []);
  });
  vi.stubGlobal('fetch', fetcher);
  history.replaceState(null, '', `/?source=pwa#token=${encodeURIComponent(secret)}`);

  const first = render(<StrictMode><App /></StrictMode>);
  expect(window.location.hash).toBe('');
  expect(window.location.search).toBe('?source=pwa');
  expect(localStorage.getItem('personal-agent-token')).toBe(secret);
  await screen.findByRole('heading', { name: 'Inbox', level: 1 });
  expect(fetcher.mock.calls.every(([, options]) => new Headers(options?.headers).has('Authorization'))).toBe(true);
  first.unmount();

  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  expect(screen.getByRole('heading', { name: 'Unlock your workspace' })).toBeVisible();
  expect(localStorage.getItem('personal-agent-token')).toBeNull();

  fireEvent.change(screen.getByLabelText('Workspace token'), { target: { value: secret } });
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  await screen.findByRole('button', { name: 'Sign out' });
  expect(localStorage.getItem('personal-agent-token')).toBe(secret);
});
