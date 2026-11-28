import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2, Pencil } from 'lucide-react';
import { fetchMyGames, deleteGame, fromServerGameSummary } from './api';

export default function ConnectionsMyGames() {
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [games, setGames] = useState([]);
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetchMyGames()
      .then((rows) => {
        if (cancelled) return;
        setGames((rows || []).map(fromServerGameSummary));
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDelete(game) {
    if (!window.confirm(`Delete "${game.title || game.code}"? Anyone with the link will no longer be able to play it.`)) {
      return;
    }
    setDeletingId(game.id);
    try {
      await deleteGame(game.id);
      setGames((prev) => prev.filter((g) => g.id !== game.id));
    } catch (error) {
      console.error('Failed to delete Connections game.', error);
    } finally {
      setDeletingId(null);
    }
  }

  if (status === 'loading') {
    return <p style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-tertiary)' }}>Loading your puzzles…</p>;
  }

  if (status === 'error') {
    return <p style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--state-danger)' }}>Couldn't load your puzzles.</p>;
  }

  if (games.length === 0) {
    return (
      <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>
        You haven't made any puzzles yet.{' '}
        <Link to="/games/connections/create" style={{ color: 'var(--text-primary)', textDecoration: 'underline' }}>
          Make one →
        </Link>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {games.map((game) => (
        <div
          key={game.id}
          className="flex items-center justify-between gap-3 p-3"
          style={{ background: 'var(--surface-sunken)', borderRadius: 'var(--radius-md)' }}
        >
          <Link to={`/games/connections/${game.code}`} className="min-w-0">
            <p
              style={{
                fontFamily: 'var(--font-body)',
                fontWeight: 600,
                fontSize: 13,
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {game.title || `Puzzle ${game.code}`}
            </p>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-tertiary)' }}>
              {game.code} · {game.visibility}
            </p>
          </Link>
          <div className="flex items-center gap-3 flex-shrink-0">
            <Link
              to={`/games/connections/edit/${game.code}`}
              aria-label={`Edit ${game.title || game.code}`}
              style={{ color: 'var(--text-secondary)', display: 'flex' }}
            >
              <Pencil size={16} />
            </Link>
            <button
              type="button"
              onClick={() => handleDelete(game)}
              disabled={deletingId === game.id}
              aria-label={`Delete ${game.title || game.code}`}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--state-danger)',
                cursor: deletingId === game.id ? 'default' : 'pointer',
                opacity: deletingId === game.id ? 0.5 : 1,
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
