import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import DesignApp from './App';

it('exposes named gallery controls, protects personal values, and removes WebMCP tools on unmount', async () => {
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
    expect(snapshot.every(({ label, offPage }) => offPage || label)).toBe(true);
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
  } finally {
    unmount();
    window.localStorage.removeItem('jk-design-theme');
    if (original) Object.defineProperty(document, 'modelContext', original);
    else delete document.modelContext;
  }

  expect(tools.size).toBe(0);
});
