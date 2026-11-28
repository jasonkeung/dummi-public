const STATS_KEY = 'jk-games:connections:stats';
const PLAYED_KEY = 'jk-games:connections:played';

const DEFAULT_STATS = {
  played: 0,
  wins: 0,
  currentStreak: 0,
  maxStreak: 0,
  mistakeDistribution: [0, 0, 0, 0, 0], // index i = won having used exactly i mistakes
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
}

// Map of code -> { won, mistakes, title, playedAt }. Doubles as both the
// "have I played this" guard (for the gallery's played indicator) and the
// dedup guard for recordResult, since - unlike Wordle's single daily puzzle -
// any number of distinct Connections codes can be played over time.
export function loadPlayed() {
  return safeParse(window.localStorage.getItem(PLAYED_KEY), {});
}

export function savePlayed(played) {
  window.localStorage.setItem(PLAYED_KEY, JSON.stringify(played));
}

export function recordResult(code, { won, mistakes, title }) {
  const played = loadPlayed();
  if (played[code]) return { stats: loadStats(), played };

  const stats = loadStats();
  const next = { ...stats, played: stats.played + 1 };
  if (won) {
    next.wins = stats.wins + 1;
    next.currentStreak = stats.currentStreak + 1;
    next.maxStreak = Math.max(stats.maxStreak, next.currentStreak);
    next.mistakeDistribution = stats.mistakeDistribution.map((count, i) => (i === mistakes ? count + 1 : count));
  } else {
    next.currentStreak = 0;
  }

  saveStats(next);
  const nextPlayed = { ...played, [code]: { won, mistakes, title: title || null, playedAt: new Date().toISOString() } };
  savePlayed(nextPlayed);
  return { stats: next, played: nextPlayed };
}
