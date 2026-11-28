import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import GamesHeader from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import { useSimpleAuth } from '../../contexts/SimpleAuthContext';
import ConnectionsGameForm from './ConnectionsGameForm';
import { createGame } from './api';

const cardStyle = {
  background: 'var(--surface-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow-sm)',
};

export default function ConnectionsCreate() {
  const { theme } = useGamesSettings();
  const { isAuthenticated, isConfigured, signIn } = useSimpleAuth();
  const [created, setCreated] = useState(null);

  const shareUrl = created ? `jasonkeung.com/games/connections/${created.code}` : '';

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader backTo="/games/connections" backLabel="← Connections" crumb="Create" />

      <div className="max-w-md mx-auto px-6 py-10">
        {!isAuthenticated ? (
          <div className="p-5 text-center" style={cardStyle}>
            <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--text-secondary)', marginBottom: 16 }}>
              {isConfigured ? 'Sign in to create a Connections puzzle and share it with a link.' : 'Connect Supabase to create and share puzzles.'}
            </p>
            <button
              type="button"
              onClick={signIn}
              disabled={!isConfigured}
              style={{
                fontFamily: 'var(--font-body)',
                fontWeight: 600,
                fontSize: 13,
                padding: '8px 20px',
                borderRadius: 'var(--radius-md)',
                border: '1.5px solid var(--surface-strong)',
                background: 'var(--surface-strong)',
                color: 'var(--text-on-strong)',
                cursor: 'pointer',
              }}
            >
              Sign in
            </button>
          </div>
        ) : created ? (
          <div className="p-5" style={cardStyle}>
            <p className="jk-label mb-3">// puzzle created</p>
            <p style={{ fontFamily: 'var(--font-display)', fontSize: 20, textTransform: 'uppercase', color: 'var(--text-primary)', marginBottom: 12 }}>
              Share this link
            </p>
            <div
              className="flex items-center justify-between gap-3 p-3 mb-4"
              style={{ background: 'var(--surface-sunken)', borderRadius: 'var(--radius-md)' }}
            >
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {shareUrl}
              </span>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(shareUrl)}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  textTransform: 'uppercase',
                  color: 'var(--text-secondary)',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                Copy
              </button>
            </div>
            <div className="flex items-center gap-4">
              <Link to={`/games/connections/${created.code}`} style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
                Play it →
              </Link>
              <Link to="/games/connections" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
                Back to gallery →
              </Link>
            </div>
          </div>
        ) : (
          <ConnectionsGameForm submitLabel="Create puzzle" submittingLabel="Creating…" onSubmit={async (payload) => setCreated(await createGame(payload))} />
        )}
      </div>
    </div>
  );
}
