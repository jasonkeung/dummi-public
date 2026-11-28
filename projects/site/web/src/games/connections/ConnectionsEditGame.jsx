import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import GamesHeader from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import ConnectionsGameForm from './ConnectionsGameForm';
import { fetchGameByCode, fromServerGame, updateGame } from './api';

export default function ConnectionsEditGame() {
  const { code } = useParams();
  const navigate = useNavigate();
  const { theme } = useGamesSettings();

  const [status, setStatus] = useState('loading'); // loading | ready | notfound
  const [game, setGame] = useState(null);

  useEffect(() => {
    let cancelled = false;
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

  async function handleSubmit(payload) {
    await updateGame(game.id, payload);
    navigate('/games/profile');
  }

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader backTo="/games/profile" backLabel="← Profile" crumb="Edit puzzle" />

      <div className="max-w-md mx-auto px-6 py-10">
        {status === 'loading' && (
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--text-tertiary)' }}>Loading puzzle…</p>
        )}
        {status === 'notfound' && (
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--state-danger)' }}>
            Couldn't load that puzzle.
          </p>
        )}
        {status === 'ready' && game && (
          <ConnectionsGameForm
            initialTitle={game.title || ''}
            initialCategories={game.categories}
            initialVisibility={game.visibility}
            submitLabel="Save changes"
            submittingLabel="Saving…"
            onSubmit={handleSubmit}
          />
        )}
      </div>
    </div>
  );
}
