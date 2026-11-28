import { api } from '../../api';
import { getClient as getSharedSupabaseClient } from '../../supabase';

// Reads the access token from the shared Supabase client (rather than parsing
// localStorage directly) so an expired-but-refreshable token triggers a
// refresh via the client's own auto-refresh instead of being treated as
// signed out.
async function getWordleAccessToken() {
  try {
    const supabase = getSharedSupabaseClient();
    if (!supabase) return null;
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) {
      console.error('Failed to read Supabase session for wordle API calls.', error);
      return null;
    }
    return session?.access_token || null;
  } catch (error) {
    console.error('Failed to read Supabase session for wordle API calls.', error);
    return null;
  }
}

export async function getRemoteWordleStats() {
  const token = await getWordleAccessToken();
  if (!token) return null;
  return api.get('/wordle/stats', token);
}

export async function putRemoteWordleStats(stats) {
  const token = await getWordleAccessToken();
  if (!token) return null;
  return api.request('PUT', '/wordle/stats', stats, {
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
    played: stats.played,
    wins: stats.wins,
    current_streak: stats.currentStreak,
    max_streak: stats.maxStreak,
    distribution: stats.distribution,
    last_recorded_game_id: stats.lastRecordedGameId,
  };
}

export function fromServerStats(serverStats) {
  return {
    played: serverStats.played ?? 0,
    wins: serverStats.wins ?? 0,
    currentStreak: serverStats.current_streak ?? 0,
    maxStreak: serverStats.max_streak ?? 0,
    distribution: serverStats.distribution ?? [0, 0, 0, 0, 0, 0],
    lastRecordedGameId: serverStats.last_recorded_game_id ?? null,
  };
}

export async function getRemoteWordleGames(limit = 50) {
  const token = await getWordleAccessToken();
  if (!token) return null;
  return api.get(`/wordle/games?limit=${encodeURIComponent(limit)}`, token);
}

export async function postRemoteWordleGame(game) {
  const token = await getWordleAccessToken();
  if (!token) return null;
  return api.request('POST', '/wordle/games', game, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
}

export function toServerGame(game) {
  return {
    game_id: game.gameId,
    answer: game.answer,
    guesses: game.guesses,
    evaluations: game.evaluations,
    won: game.won,
    guess_count: game.guessCount,
    played_at: game.playedAt,
  };
}

export function fromServerGame(row) {
  return {
    gameId: row.game_id,
    answer: row.answer,
    guesses: row.guesses ?? [],
    evaluations: row.evaluations ?? [],
    won: Boolean(row.won),
    guessCount: row.guess_count ?? 0,
    playedAt: row.played_at,
  };
}
