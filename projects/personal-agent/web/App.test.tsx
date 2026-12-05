// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App.js';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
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
  fireEvent.change(composer, { target: { value: 'Compare the sources' } });
  fireEvent.click(button);
  await waitFor(() => expect(sent).toMatchObject({
    channelId: 'research', targetId: 'main-personal-agent', input: 'Compare the sources',
    idempotencyKey: expect.any(String),
  }));
  expect(await screen.findByText('Local run complete')).toBeVisible();
  expect(screen.getByText('Prompt received')).toBeVisible();
});
