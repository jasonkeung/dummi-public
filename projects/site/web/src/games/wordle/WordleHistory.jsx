import React from 'react';
import GamesHeader from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import { useWordleHistory } from './useWordleHistory';
import { MAX_GUESSES } from './logic';
import { STATUS_STYLE } from './tileColors';
import '../games-theme.css';
import './wordle.css';

function GameRow({ game }) {
  const played = new Date(game.playedAt);
  const playedLabel = Number.isNaN(played.getTime())
    ? ''
    : played.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <div
      className="flex items-center justify-between gap-4 py-4"
      style={{ borderBottom: '1px solid var(--border-subtle)' }}
    >
      <div className="min-w-0">
        <p style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 14, color: 'var(--text-primary)' }}>
          {game.won ? `Won in ${game.guessCount}/${MAX_GUESSES}` : 'Lost'}
          {' · '}
          <span style={{ fontFamily: 'var(--font-mono)' }}>{game.answer.toUpperCase()}</span>
        </p>
        <p style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-tertiary)' }}>{playedLabel}</p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${game.evaluations[0]?.length || 5}, 8px)`, gap: 2, flexShrink: 0 }}>
        {game.evaluations.flat().map((status, i) => (
          <span
            key={i}
            style={{
              width: 8,
              height: 8,
              borderRadius: 2,
              background: STATUS_STYLE[status]?.background || 'var(--wordle-absent)',
            }}
          />
        ))}
      </div>
    </div>
  );
}

export default function WordleHistory() {
  const { theme } = useGamesSettings();
  const { history, loading } = useWordleHistory();

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader backTo="/games/wordle" backLabel="← Wordle" crumb="History" />
      <div className="max-w-md mx-auto px-6 py-10">
        <p className="jk-label mb-4">// past games</p>
        {loading && history.length === 0 && (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>Loading…</p>
        )}
        {!loading && history.length === 0 && (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>
            No games played yet.
          </p>
        )}
        {history.map((game) => (
          <GameRow key={game.gameId} game={game} />
        ))}
      </div>
    </div>
  );
}
