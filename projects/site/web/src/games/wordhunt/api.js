import { api } from '../../api';
import { getClient as getSharedSupabaseClient } from '../../supabase';

// Reads the access token from the shared Supabase client (rather than parsing
// localStorage directly) so an expired-but-refreshable token triggers a
// refresh via the client's own auto-refresh instead of being treated as
// signed out.
async function getWordHuntAccessToken() {
  try {
    const supabase = getSharedSupabaseClient();
    if (!supabase) return null;
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) {
      console.error('Failed to read Supabase session for word hunt API calls.', error);
      return null;
    }
    return session?.access_token || null;
  } catch (error) {
    console.error('Failed to read Supabase session for word hunt API calls.', error);
    return null;
  }
}

export async function getRemoteWordHuntStats() {
  const token = await getWordHuntAccessToken();
  if (!token) return null;
  return api.get('/wordhunt/stats', token);
}

export async function putRemoteWordHuntStats(stats) {
  const token = await getWordHuntAccessToken();
  if (!token) return null;
  return api.request('PUT', '/wordhunt/stats', stats, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
}

// Backend stores stats with snake_case keys; the frontend stats object (and
// localStorage) uses camelCase. These convert at the API boundary.
export function toServerStats(stats) {
  return {
    games_played: stats.gamesPlayed,
    best_score: stats.bestScore,
    best_word: stats.bestWord,
    best_word_score: stats.bestWordScore,
  };
}

export function fromServerStats(serverStats) {
  return {
    gamesPlayed: serverStats.games_played ?? 0,
    bestScore: serverStats.best_score ?? 0,
    bestWord: serverStats.best_word ?? '',
    bestWordScore: serverStats.best_word_score ?? 0,
  };
}

export async function getRemoteWordHuntGames(limit = 50) {
  const token = await getWordHuntAccessToken();
  if (!token) return null;
  return api.get(`/wordhunt/games?limit=${encodeURIComponent(limit)}`, token);
}

export async function postRemoteWordHuntGame(game) {
  const token = await getWordHuntAccessToken();
  if (!token) return null;
  return api.request('POST', '/wordhunt/games', game, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
}

export function toServerGame(game) {
  return {
    game_id: game.gameId,
    letters: game.letters,
    grid_size: game.gridSize,
    score: game.score,
    found_words: game.foundWords,
    played_at: game.playedAt,
  };
}

export function fromServerGame(row) {
  return {
    gameId: row.game_id,
    letters: row.letters ?? [],
    gridSize: row.grid_size ?? 5,
    score: row.score ?? 0,
    foundWords: row.found_words ?? [],
    playedAt: row.played_at,
  };
}
