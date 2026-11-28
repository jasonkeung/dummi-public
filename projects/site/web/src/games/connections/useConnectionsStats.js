import { useCallback, useEffect, useState } from 'react';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { loadStats, saveStats, loadPlayed, recordResult } from './storage';
import {
  getRemoteStats,
  putRemoteStats,
  getRemotePlays,
  postRemotePlay,
  toServerStats,
  fromServerStats,
  toServerPlay,
} from './api';

// Connections stats live in localStorage first (so the game works signed
// out) and sync to the backend when a user is logged in. On login,
// whichever side has played more games is treated as authoritative for the
// aggregate stats (mirrors Wordle's reconciliation), and any locally-played
// codes the server doesn't know about yet (e.g. played as a guest before
// signing in) are uploaded so the gallery's "played" indicator stays
// consistent across devices.
export function useConnectionsStats() {
  const { isAuthenticated } = useSimpleAuth();
  const [stats, setStats] = useState(() => loadStats());

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    (async () => {
      try {
        const [remote, remotePlays] = await Promise.all([getRemoteStats(), getRemotePlays()]);
        if (cancelled) return;

        const localPlayed = loadPlayed();
        const remoteCodes = new Set((remotePlays || []).map((p) => p.code));
        const unsynced = Object.entries(localPlayed).filter(([code]) => !remoteCodes.has(code));
        await Promise.all(
          unsynced.map(([code, entry]) =>
            postRemotePlay(
              toServerPlay({
                gameId: entry.gameId || null,
                code,
                title: entry.title,
                won: entry.won,
                mistakes: entry.mistakes,
                playedAt: entry.playedAt,
              })
            ).catch((error) => console.error('Failed to sync local Connections play to server.', error))
          )
        );

        if (!remote) return;
        const remoteStats = fromServerStats(remote);
        const local = loadStats();
        const authoritative = remoteStats.played >= local.played ? remoteStats : local;

        saveStats(authoritative);
        setStats(authoritative);

        if (authoritative !== remoteStats) {
          await putRemoteStats(toServerStats(authoritative));
        }
      } catch (error) {
        console.error('Failed to sync connections stats with server.', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const recordAndSync = useCallback(
    (code, result) => {
      const { stats: updated } = recordResult(code, result);
      setStats(updated);
      if (isAuthenticated) {
        putRemoteStats(toServerStats(updated)).catch((error) => {
          console.error('Failed to sync connections stats to server.', error);
        });
        postRemotePlay(
          toServerPlay({
            gameId: result.gameId,
            code,
            title: result.title,
            won: result.won,
            mistakes: result.mistakes,
            playedAt: new Date().toISOString(),
          })
        ).catch((error) => console.error('Failed to sync connections play to server.', error));
      }
      return updated;
    },
    [isAuthenticated]
  );

  return { stats, recordAndSync };
}
