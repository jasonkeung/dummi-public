import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import DesignApp from './App';

it('exposes named gallery controls, protects personal values, and removes WebMCP tools on unmount', async () => {
  const user = userEvent.setup();
  const tools = new Map();
  const original = Object.getOwnPropertyDescriptor(document, 'modelContext');
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: vi.fn(async (tool, { signal } = {}) => {
        tools.set(tool.name, tool);
        signal?.addEventListener('abort', () => tools.delete(tool.name), { once: true });
      }),
    },
  });

  vi.stubGlobal('CSS', { ...globalThis.CSS, supports: () => false });
  const popoverStyles = document.createElement('style');
  popoverStyles.textContent = '[popover][data-open] { display: block; }';
  document.head.append(popoverStyles);
  const { unmount } = render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <DesignApp />
    </MemoryRouter>,
  );

  try {
    await waitFor(() => {
      expect([...tools.keys()].sort()).toEqual(['act', 'list_design_components', 'query', 'snapshot']);
    });

    const snapshot = await tools.get('snapshot').execute({});
    expect(snapshot.every(({ component, label, offPage }) => component === 'closed' || offPage || label)).toBe(true);
    expect(snapshot.map(({ label }) => label)).toEqual(expect.arrayContaining([
      'Gallery theme', 'Component categories', 'Bookmark draft', 'Search notes',
    ]));

    let change;
    await act(async () => {
      change = tools.get('act').execute({ steps: [{ ref: 'Gallery theme', action: 'setValue', args: ['dark'] }] });
    });
    expect((await change).ok).toBe(true);
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();

    await act(async () => {
      change = tools.get('act').execute({ steps: [{ ref: 'Component categories', action: 'setValue', args: ['forms'] }] });
    });
    const tabChange = await change;
    expect(tabChange.ok, tabChange.error?.message).toBe(true);
    const formSnapshot = JSON.stringify(await tools.get('snapshot').execute({}));
    expect(formSnapshot).toContain('Email address');
    expect(formSnapshot).not.toContain('sam@');
    const choices = await tools.get('query').execute({ within: 'Digest frequency' });
    expect(JSON.stringify(choices)).toContain('Weekly');
    const catalog = await tools.get('list_design_components').execute({});
    expect(JSON.parse(catalog.content[0].text).categories).toContainEqual({ label: 'Feedback', components: ['AlertDialog', 'Toast'] });

    const displayName = screen.getByRole('textbox', { name: 'Display name' });
    const email = screen.getByRole('textbox', { name: 'Email address' });
    await user.clear(displayName);
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    expect(displayName).toHaveFocus();
    await user.type(displayName, 'Sam');
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    expect(email).toHaveFocus();

    const search = screen.getByRole('searchbox', { name: 'Search notes' });
    await user.type(search, 'no matching notes');
    expect(screen.getByText('0 notes')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveFocus();
    expect(screen.getByText('3 notes')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Feedback' }));
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this draft?' });
    const confirm = within(dialog).getByRole('button', { name: 'Move to trash' });
    await act(async () => {
      change = tools.get('act').execute({ steps: [{ ref: 'Move to trash', action: 'press' }] });
    });
    expect(await change).toMatchObject({ ok: false, error: { message: expect.stringContaining('Move the demo draft to the trash.') } });
    expect(confirm).toBeVisible();

    await user.click(confirm);
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(screen.getByText('In the trash')).toBeVisible();
    await user.click(undo);
    expect(screen.getByText('Unpublished draft')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Show a toast' }));
    const notifications = await screen.findByRole('region', { name: 'Gallery notifications' });
    await user.click(within(notifications).getByRole('button', { name: 'Dismiss notification' }));
    await waitFor(() => expect(screen.queryByText('Sample notification delivered')).not.toBeInTheDocument());
  } finally {
    unmount();
    popoverStyles.remove();
    vi.unstubAllGlobals();
    window.localStorage.removeItem('jk-design-theme');
    if (original) Object.defineProperty(document, 'modelContext', original);
    else delete document.modelContext;
  }

  expect(tools.size).toBe(0);
});
