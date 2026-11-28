import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import GamesHeader from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import ConnectionsBoard from './ConnectionsBoard';
import { fetchGameByCode, fromServerGame } from './api';
import { loadPlayed } from './storage';
import { useConnectionsStats } from './useConnectionsStats';

const TIER_ACCENTS = ['var(--accent-gold)', 'var(--accent-moss)', 'var(--accent-sky)', 'var(--accent-berry)'];

export default function ConnectionsPlay() {
  const { code } = useParams();
  const { theme } = useGamesSettings();
  const { recordAndSync } = useConnectionsStats();

  const [status, setStatus] = useState('loading'); // loading | ready | notfound
  const [game, setGame] = useState(null);
  const [result, setResult] = useState(() => loadPlayed()[code?.toUpperCase()] || null);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetchGameByCode(code)
      .then((row) => {
        if (cancelled) return;
        setGame(fromServerGame(row));
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('notfound');
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  function handleFinish({ won, mistakes }) {
    const updated = recordAndSync(code.toUpperCase(), { won, mistakes, gameId: game?.id, title: game?.title });
    setResult(loadPlayed()[code.toUpperCase()]);
    void updated;
  }

  return (
    <div className="jk-games jk-game-shell flex flex-col overflow-y-auto overscroll-none" data-theme={theme}>
      <div className="shrink-0">
        <GamesHeader backTo="/games/connections" backLabel="← Connections" crumb={code?.toUpperCase()} />
      </div>

      <div className="flex-1 px-6 py-8">
        {status === 'loading' && (
          <p className="text-center" style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--text-tertiary)' }}>
            Loading puzzle…
          </p>
        )}

        {status === 'notfound' && (
          <div className="max-w-md mx-auto text-center">
            <p style={{ fontFamily: 'var(--font-display)', fontSize: 22, textTransform: 'uppercase', color: 'var(--text-primary)' }}>
              Game not found
            </p>
            <p className="mt-2" style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>
              This puzzle doesn't exist, or it's been deleted by its creator.
            </p>
            <Link to="/games/connections" className="mt-6 inline-block" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
              ← Back to gallery
            </Link>
          </div>
        )}

        {status === 'ready' && game && (
          <div className="max-w-md mx-auto">
            {game.title && (
              <p className="text-center mb-4" style={{ fontFamily: 'var(--font-display)', fontSize: 24, textTransform: 'uppercase', letterSpacing: '-0.01em', color: 'var(--text-primary)' }}>
                {game.title}
              </p>
            )}

            {result ? (
              <ResultRecap game={game} result={result} />
            ) : (
              <ConnectionsBoard categories={game.categories} onFinish={handleFinish} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ResultRecap({ game, result }) {
  return (
    <div>
      <p className="text-center mb-5" style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 20, textTransform: 'uppercase', color: 'var(--text-primary)' }}>
        {result.won ? `You solved it in ${result.mistakes} mistake${result.mistakes === 1 ? '' : 's'}` : 'You already played this one'}
      </p>
      <div className="flex flex-col gap-2">
        {game.categories.map((cat, tier) => (
          <div
            key={tier}
            className="text-center py-3 px-2"
            style={{ background: TIER_ACCENTS[tier % TIER_ACCENTS.length], borderRadius: 'var(--radius-md)' }}
          >
            <p style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, letterSpacing: '0.02em', color: '#fff', textTransform: 'uppercase' }}>
              {cat.title}
            </p>
            <p style={{ fontFamily: 'var(--font-body)', fontSize: 12, marginTop: 2, color: 'rgba(255,255,255,0.9)', letterSpacing: '0.02em' }}>
              {cat.words.map((w) => w.toUpperCase()).join(', ')}
            </p>
          </div>
        ))}
      </div>
      <Link
        to="/games/connections"
        className="mt-6 block text-center"
        style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}
      >
        ← Back to gallery
      </Link>
    </div>
  );
}
