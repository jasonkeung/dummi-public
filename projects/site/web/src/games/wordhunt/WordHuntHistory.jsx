import React from 'react';
import GamesHeader from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import { useWordHuntHistory } from './useWordHuntHistory';
import '../games-theme.css';
import './wordhunt.css';

function GameRow({ game }) {
  const played = new Date(game.playedAt);
  const playedLabel = Number.isNaN(played.getTime())
    ? ''
    : played.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const topWords = [...game.foundWords].sort((a, b) => b.score - a.score).slice(0, 3);

  return (
    <div
      className="flex items-center justify-between gap-4 py-4"
      style={{ borderBottom: '1px solid var(--border-subtle)' }}
    >
      <div className="min-w-0">
        <p style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 14, color: 'var(--text-primary)' }}>
          {game.score.toLocaleString()} pts · {game.foundWords.length} word{game.foundWords.length === 1 ? '' : 's'}
        </p>
        <p style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-tertiary)' }}>{playedLabel}</p>
      </div>
      <div className="flex gap-1.5 flex-shrink-0">
        {topWords.map((w) => (
          <span
            key={w.word}
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              padding: '3px 8px',
              borderRadius: 'var(--radius-pill)',
              background: 'var(--surface-sunken)',
              color: 'var(--text-secondary)',
              textTransform: 'uppercase',
            }}
          >
            {w.word}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function WordHuntHistory() {
  const { theme } = useGamesSettings();
  const { history, loading } = useWordHuntHistory();

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader backTo="/games/wordhunt" backLabel="← Word Hunt" crumb="History" />
      <div className="max-w-md mx-auto px-6 py-10">
        <p className="jk-label mb-4">// past rounds</p>
        {loading && history.length === 0 && (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>Loading…</p>
        )}
        {!loading && history.length === 0 && (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>
            No rounds played yet.
          </p>
        )}
        {history.map((game) => (
          <GameRow key={game.gameId} game={game} />
        ))}
      </div>
    </div>
  );
}
