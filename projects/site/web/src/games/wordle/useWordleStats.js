import { useCallback, useEffect, useState } from 'react';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { loadStats, saveStats, recordResult } from './storage';
import { getRemoteWordleStats, putRemoteWordleStats, toServerStats, fromServerStats } from './api';

// Wordle stats live in localStorage first (so the game works signed out) and
// sync to the backend when a user is logged in. On login, whichever side has
// played more games is treated as authoritative and pushed to the other,
// rather than blindly overwriting - avoids clobbering progress made on a
// different device before the two had ever synced.
export function useWordleStats() {
  const { isAuthenticated } = useSimpleAuth();
  const [stats, setStats] = useState(() => loadStats());

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    (async () => {
      try {
        const remote = await getRemoteWordleStats();
        if (cancelled || !remote) return;
        const remoteStats = fromServerStats(remote);
        const local = loadStats();
        const authoritative = remoteStats.played >= local.played ? remoteStats : local;

        saveStats(authoritative);
        setStats(authoritative);

        if (authoritative !== remoteStats) {
          await putRemoteWordleStats(toServerStats(authoritative));
        }
      } catch (error) {
        console.error('Failed to sync wordle stats with server.', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const recordAndSync = useCallback(
    (gameId, result) => {
      const updated = recordResult(gameId, result);
      setStats(updated);
      if (isAuthenticated) {
        putRemoteWordleStats(toServerStats(updated)).catch((error) => {
          console.error('Failed to sync wordle stats to server.', error);
        });
      }
      return updated;
    },
    [isAuthenticated]
  );

  return { stats, recordAndSync };
}
