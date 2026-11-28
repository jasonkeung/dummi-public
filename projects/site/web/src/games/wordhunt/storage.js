const STATS_KEY = 'jk-games:wordhunt:stats';
const HISTORY_KEY = 'jk-games:wordhunt:history';
const MAX_HISTORY = 50;

const DEFAULT_STATS = {
  gamesPlayed: 0,
  bestScore: 0,
  bestWord: '',
  bestWordScore: 0,
};

function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function loadStats() {
  return { ...DEFAULT_STATS, ...safeParse(window.localStorage.getItem(STATS_KEY), {}) };
}

export function saveStats(stats) {
  window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  return stats;
}

// Folds a finished round's score and found words into all-time local stats.
export function recordRoundStats({ score, foundWords }) {
  const stats = loadStats();
  const next = { ...stats, gamesPlayed: stats.gamesPlayed + 1, bestScore: Math.max(stats.bestScore, score) };

  for (const { word, score: wordScore } of foundWords) {
    if (wordScore > next.bestWordScore || (wordScore === next.bestWordScore && word.length > next.bestWord.length)) {
      next.bestWord = word;
      next.bestWordScore = wordScore;
    }
  }

  return saveStats(next);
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

// Records a finished round's board and results exactly once per gameId.
export function appendGameToHistory(game) {
  const history = loadHistory();
  if (history.some((entry) => entry.gameId === game.gameId)) return history;
  return saveHistory([game, ...history]);
}
