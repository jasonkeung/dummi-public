import { useCallback, useEffect, useState } from 'react';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { loadHistory, saveHistory, appendGameToHistory } from './storage';
import { getRemoteWordleGames, postRemoteWordleGame, toServerGame, fromServerGame } from './api';

// Past games live in localStorage first (offline-friendly) and sync to the
// backend when logged in. On login, the local and remote lists are merged by
// gameId (union, deduped) rather than one replacing the other, and whichever
// games are missing on either side get backfilled - so playing on a second
// device, or offline before ever signing in, doesn't lose history.
export function useWordleHistory() {
  const { isAuthenticated } = useSimpleAuth();
  const [history, setHistory] = useState(() => loadHistory());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        const remoteRows = await getRemoteWordleGames();
        if (cancelled || !remoteRows) return;
        const remoteGames = remoteRows.map(fromServerGame);
        const local = loadHistory();

        const byId = new Map();
        [...remoteGames, ...local].forEach((game) => {
          if (!byId.has(game.gameId)) byId.set(game.gameId, game);
        });
        const merged = saveHistory(Array.from(byId.values()));
        setHistory(merged);

        const remoteIds = new Set(remoteGames.map((game) => game.gameId));
        const missingRemotely = local.filter((game) => !remoteIds.has(game.gameId));
        await Promise.all(
          missingRemotely.map((game) =>
            postRemoteWordleGame(toServerGame(game)).catch((error) => {
              console.error('Failed to back-fill a local wordle game to the server.', error);
            })
          )
        );
      } catch (error) {
        console.error('Failed to sync wordle game history with server.', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const recordGame = useCallback(
    (game) => {
      const updated = appendGameToHistory(game);
      setHistory(updated);
      if (isAuthenticated) {
        postRemoteWordleGame(toServerGame(game)).catch((error) => {
          console.error('Failed to sync wordle game to server.', error);
        });
      }
      return updated;
    },
    [isAuthenticated]
  );

  return { history, loading, recordGame };
}
