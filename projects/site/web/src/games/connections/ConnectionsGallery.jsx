import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings, Check } from 'lucide-react';
import GamesHeader, { iconButtonStyle } from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import { fetchPublicGames, fromServerGameSummary } from './api';
import { loadPlayed } from './storage';

const cardStyle = {
  background: 'var(--surface-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow-sm)',
};

export default function ConnectionsGallery() {
  const { theme } = useGamesSettings();
  const { isAuthenticated } = useSimpleAuth();
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [games, setGames] = useState([]);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetchPublicGames()
      .then((rows) => {
        if (cancelled) return;
        const localPlayed = loadPlayed();
        setGames(
          (rows || []).map((row) => {
            const summary = fromServerGameSummary(row);
            return isAuthenticated ? summary : { ...summary, played: Boolean(localPlayed[summary.code]) };
          })
        );
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader
        backTo="/games"
        backLabel="← Games"
        crumb="Connections"
        right={
          <Link to="/games/profile" aria-label="Profile settings" style={iconButtonStyle}>
            <Settings size={20} />
          </Link>
        }
      />

      <div className="max-w-2xl mx-auto px-6 py-10">
        <div className="flex items-center justify-between mb-4">
          <p className="jk-label">// gallery</p>
          <Link
            to="/games/connections/create"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              color: 'var(--text-secondary)',
            }}
          >
            + Make a puzzle
          </Link>
        </div>

        {status === 'loading' && (
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--text-tertiary)' }}>Loading games…</p>
        )}

        {status === 'error' && (
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--state-danger)' }}>
            Couldn't load the gallery. Try refreshing.
          </p>
        )}

        {status === 'ready' && games.length === 0 && (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--text-secondary)' }}>
            No public puzzles yet — be the first to make one!
          </p>
        )}

        <div className="flex flex-col gap-3">
          {games.map((game) => (
            <Link
              key={game.id}
              to={`/games/connections/${game.code}`}
              className="flex items-center justify-between gap-4 p-4"
              style={cardStyle}
            >
              <div className="min-w-0">
                <p
                  style={{
                    fontFamily: 'var(--font-display)',
                    textTransform: 'uppercase',
                    fontWeight: 600,
                    fontSize: 18,
                    letterSpacing: '-0.01em',
                    color: 'var(--text-primary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {game.title || `Puzzle ${game.code}`}
                </p>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-tertiary)', marginTop: 2 }}>
                  {game.code}
                </p>
              </div>
              {game.played && (
                <span
                  className="flex items-center gap-1 flex-shrink-0"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent-moss)' }}
                >
                  <Check size={14} />
                  Played
                </span>
              )}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
