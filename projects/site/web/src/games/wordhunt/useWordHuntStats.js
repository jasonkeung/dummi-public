import { useCallback, useEffect, useState } from 'react';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { loadStats, saveStats, recordRoundStats } from './storage';
import { getRemoteWordHuntStats, putRemoteWordHuntStats, toServerStats, fromServerStats } from './api';

// Word Hunt stats live in localStorage first (so the game works signed out)
// and sync to the backend when a user is logged in. On login, whichever side
// has played more games is treated as authoritative and pushed to the other,
// rather than blindly overwriting - avoids clobbering progress made on a
// different device before the two had ever synced.
export function useWordHuntStats() {
  const { isAuthenticated } = useSimpleAuth();
  const [stats, setStats] = useState(() => loadStats());

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    (async () => {
      try {
        const remote = await getRemoteWordHuntStats();
        if (cancelled || !remote) return;
        const remoteStats = fromServerStats(remote);
        const local = loadStats();
        const authoritative = remoteStats.gamesPlayed >= local.gamesPlayed ? remoteStats : local;

        saveStats(authoritative);
        setStats(authoritative);

        if (authoritative !== remoteStats) {
          await putRemoteWordHuntStats(toServerStats(authoritative));
        }
      } catch (error) {
        console.error('Failed to sync word hunt stats with server.', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const recordAndSync = useCallback(
    (round) => {
      const updated = recordRoundStats(round);
      setStats(updated);
      if (isAuthenticated) {
        putRemoteWordHuntStats(toServerStats(updated)).catch((error) => {
          console.error('Failed to sync word hunt stats to server.', error);
        });
      }
      return updated;
    },
    [isAuthenticated]
  );

  return { stats, recordAndSync };
}
