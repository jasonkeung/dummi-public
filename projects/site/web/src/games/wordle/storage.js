const CURRENT_GAME_KEY = 'jk-games:wordle:current-game';
const STATS_KEY = 'jk-games:wordle:stats';
const HISTORY_KEY = 'jk-games:wordle:history';
const MAX_HISTORY = 50;

const DEFAULT_STATS = {
  played: 0,
  wins: 0,
  currentStreak: 0,
  maxStreak: 0,
  distribution: [0, 0, 0, 0, 0, 0], // index 0 = won in 1 guess ... 5 = won in 6
  lastRecordedGameId: null,
};

function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function loadGameState() {
  return safeParse(window.localStorage.getItem(CURRENT_GAME_KEY), null);
}

export function saveGameState(state) {
  window.localStorage.setItem(CURRENT_GAME_KEY, JSON.stringify(state));
}

export function loadStats() {
  return { ...DEFAULT_STATS, ...safeParse(window.localStorage.getItem(STATS_KEY), {}) };
}

export function saveStats(stats) {
  window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
}

// Records the result of a finished game exactly once per gameId (guarded by
// lastRecordedGameId) so reloading a completed game never double-counts stats.
export function recordResult(gameId, { won, guessCount }) {
  const stats = loadStats();
  if (stats.lastRecordedGameId === gameId) return stats;

  const next = { ...stats, played: stats.played + 1, lastRecordedGameId: gameId };
  if (won) {
    next.wins = stats.wins + 1;
    next.currentStreak = stats.currentStreak + 1;
    next.maxStreak = Math.max(stats.maxStreak, next.currentStreak);
    next.distribution = stats.distribution.map((count, i) => (i === guessCount - 1 ? count + 1 : count));
  } else {
    next.currentStreak = 0;
  }

  saveStats(next);
  return next;
}

export function loadHistory() {
  return safeParse(window.localStorage.getItem(HISTORY_KEY), []);
}

export function saveHistory(history) {
  const trimmed = [...history]
    .sort((a, b) => new Date(b.playedAt) - new Date(a.playedAt))
    .slice(0, MAX_HISTORY);
  window.localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
  return trimmed;
}

// Records a finished game's full board (word, guesses, evaluations) exactly
// once per gameId, mirroring recordResult's dedup guard.
export function appendGameToHistory(game) {
  const history = loadHistory();
  if (history.some((entry) => entry.gameId === game.gameId)) return history;
  return saveHistory([game, ...history]);
}
