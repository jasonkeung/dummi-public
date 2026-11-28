import { useCallback, useEffect, useState } from 'react';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { loadHistory, saveHistory, appendGameToHistory } from './storage';
import { getRemoteWordHuntGames, postRemoteWordHuntGame, toServerGame, fromServerGame } from './api';

// Past rounds live in localStorage first (offline-friendly) and sync to the
// backend when logged in. On login, the local and remote lists are merged by
// gameId (union, deduped) rather than one replacing the other, and whichever
// rounds are missing on either side get backfilled - so playing on a second
// device, or offline before ever signing in, doesn't lose history.
export function useWordHuntHistory() {
  const { isAuthenticated } = useSimpleAuth();
  const [history, setHistory] = useState(() => loadHistory());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        const remoteRows = await getRemoteWordHuntGames();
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
            postRemoteWordHuntGame(toServerGame(game)).catch((error) => {
              console.error('Failed to back-fill a local word hunt round to the server.', error);
            })
          )
        );
      } catch (error) {
        console.error('Failed to sync word hunt history with server.', error);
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
        postRemoteWordHuntGame(toServerGame(game)).catch((error) => {
          console.error('Failed to sync word hunt round to server.', error);
        });
      }
      return updated;
    },
    [isAuthenticated]
  );

  return { history, loading, recordGame };
}
