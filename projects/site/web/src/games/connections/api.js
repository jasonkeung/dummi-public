import { api } from '../../api';
import { getClient as getSharedSupabaseClient } from '../../supabase';

// Reads the access token from the shared Supabase client (rather than parsing
// localStorage directly) so an expired-but-refreshable token triggers a
// refresh via the client's own auto-refresh instead of being treated as
// signed out.
async function getAccessToken() {
  try {
    const supabase = getSharedSupabaseClient();
    if (!supabase) return null;
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) {
      console.error('Failed to read Supabase session for connections API calls.', error);
      return null;
    }
    return session?.access_token || null;
  } catch (error) {
    console.error('Failed to read Supabase session for connections API calls.', error);
    return null;
  }
}

async function authedRequest(method, endpoint, data) {
  const token = await getAccessToken();
  if (!token) return null;
  return api.request(method, endpoint, data, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
}

export async function fetchGameByCode(code) {
  return api.get(`/connections/games/${encodeURIComponent(code)}`);
}

export async function fetchPublicGames(limit = 60) {
  const token = await getAccessToken();
  return api.get(`/connections/games?limit=${encodeURIComponent(limit)}`, token || null);
}

export async function fetchMyGames() {
  return authedRequest('GET', '/connections/games/mine');
}

export async function createGame(payload) {
  return authedRequest('POST', '/connections/games', payload);
}

export async function updateGame(gameId, payload) {
  return authedRequest('PUT', `/connections/games/${encodeURIComponent(gameId)}`, payload);
}

export async function deleteGame(gameId) {
  return authedRequest('DELETE', `/connections/games/${encodeURIComponent(gameId)}`);
}

export async function getRemoteStats() {
  return authedRequest('GET', '/connections/stats');
}

export async function putRemoteStats(stats) {
  return authedRequest('PUT', '/connections/stats', stats);
}

export async function getRemotePlays(limit = 200) {
  return authedRequest('GET', `/connections/plays?limit=${encodeURIComponent(limit)}`);
}

export async function postRemotePlay(play) {
  return authedRequest('POST', '/connections/plays', play);
}

// Backend stores stats/plays with snake_case keys; the frontend uses
// camelCase. These convert at the API boundary.
export function toServerStats(stats) {
  return {
    played: stats.played,
    wins: stats.wins,
    current_streak: stats.currentStreak,
    max_streak: stats.maxStreak,
    mistake_distribution: stats.mistakeDistribution,
  };
}

export function fromServerStats(serverStats) {
  return {
    played: serverStats.played ?? 0,
    wins: serverStats.wins ?? 0,
    currentStreak: serverStats.current_streak ?? 0,
    maxStreak: serverStats.max_streak ?? 0,
    mistakeDistribution: serverStats.mistake_distribution ?? [0, 0, 0, 0, 0],
  };
}

export function toServerPlay({ gameId, code, title, won, mistakes, playedAt }) {
  return {
    game_id: gameId,
    code,
    title: title || null,
    won,
    mistakes,
    played_at: playedAt,
  };
}

export function fromServerGame(row) {
  return {
    id: row.id,
    code: row.code,
    creatorId: row.creator_id,
    title: row.title,
    categories: row.categories,
    visibility: row.visibility,
    createdAt: row.created_at,
  };
}

export function fromServerGameSummary(row) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    visibility: row.visibility,
    createdAt: row.created_at,
    played: Boolean(row.played),
  };
}
