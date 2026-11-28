import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import Site from './App';

afterEach(cleanup);

it('opens Harvest Defense through Games without a configured backend', async () => {
  const user = userEvent.setup();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  window.history.replaceState(null, '', '/');

  try {
    render(<Site />);
    await user.click(screen.getByRole('link', { name: /Games/ }));
    await user.click(await screen.findByRole('link', { name: /Harvest Defense/ }));
    expect(await screen.findByRole('button', { name: /Start Wave 1/ })).toBeVisible();
  } finally {
    cleanup();
    getContext.mockRestore();
  }
});

it('lists all six original games and their routes', async () => {
  window.history.replaceState(null, '', '/games');
  const { container } = render(<Site />);

  for (const [name, route] of [
    ['Wordle', 'wordle'],
    ['Connections', 'connections'],
    ['Our Connections', 'ourconnections'],
    ['Our Connections V2', 'ourconnections-v2'],
    ['Word Hunt', 'wordhunt'],
    ['Harvest Defense', 'towerdefense'],
  ]) {
    expect(await screen.findByText(name, { exact: true })).toBeVisible();
    expect(container.querySelector(`a[href="/games/${route}"]`)).toBeInTheDocument();
  }
});

it.each([
  ['wordle', 'Wordle'],
  ['wordhunt', 'Word Hunt'],
  ['connections', 'Connections'],
  ['ourconnections', 'Our Connections'],
  ['ourconnections-v2', 'Our Connections V2'],
])('opens %s directly as a guest', async (route, name) => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => [] });
  vi.stubGlobal('fetch', fetch);
  window.history.replaceState(null, '', `/games/${route}`);

  try {
    render(<Site />);
    await screen.findByRole('link', { name: /Games/ });
    if (route.startsWith('ourconnections')) {
      expect(screen.getByTitle(name)).toBeInTheDocument();
    } else {
      expect(screen.getByText(name, { exact: true })).toBeVisible();
    }
    if (route === 'connections') {
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/connections/games'), expect.anything());
    }
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});
