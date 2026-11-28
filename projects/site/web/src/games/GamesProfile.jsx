import React from 'react';
import { Link } from 'react-router-dom';
import { Sun, Moon, Star } from 'lucide-react';
import GamesHeader from './GamesHeader';
import { useGamesSettings } from './GamesSettingsContext';
import { useSimpleAuth } from '../contexts/SimpleAuthContext';
import { useWordleStats } from './wordle/useWordleStats';
import WordleStatsSummary from './wordle/WordleStatsSummary';
import { useConnectionsStats } from './connections/useConnectionsStats';
import ConnectionsStatsSummary from './connections/ConnectionsStatsSummary';
import ConnectionsMyGames from './connections/ConnectionsMyGames';
import { useWordHuntStats } from './wordhunt/useWordHuntStats';
import WordHuntStatsSummary from './wordhunt/WordHuntStatsSummary';

const cardStyle = {
  background: 'var(--surface-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow-sm)',
};

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'jaycee', label: 'Jaycee', icon: Star },
];

function ThemeSwitcher({ theme, onChange }) {
  return (
    <div
      className="flex items-center gap-1 p-1"
      style={{ background: 'var(--surface-sunken)', borderRadius: 'var(--radius-md)' }}
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={label}
            onClick={() => onChange(value)}
            className="flex-1 flex items-center justify-center gap-1.5"
            style={{
              padding: '8px 0',
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              background: active ? 'var(--surface-strong)' : 'transparent',
              color: active ? 'var(--text-on-strong)' : 'var(--text-secondary)',
              cursor: 'pointer',
              transition: 'background var(--duration-fast) var(--ease-standard), color var(--duration-fast) var(--ease-standard)',
            }}
          >
            <Icon size={15} />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default function GamesProfile() {
  const { theme, setTheme } = useGamesSettings();
  const { user, isAuthenticated, isConfigured, signIn, signOut } = useSimpleAuth();
  const { stats } = useWordleStats();
  const { stats: connectionsStats } = useConnectionsStats();
  const { stats: wordHuntStats } = useWordHuntStats();

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader backTo="/games" backLabel="← Games" crumb="Profile" />
      <div className="max-w-md mx-auto px-6 py-10">
        <p className="jk-label mb-4">// theme</p>

        <div className="p-5" style={cardStyle}>
          <ThemeSwitcher theme={theme} onChange={setTheme} />
        </div>

        <p className="jk-label mb-4 mt-8">// wordle stats</p>
        <div className="p-5" style={cardStyle}>
          <p className="mb-5" style={{ fontFamily: 'var(--font-body)', fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
            {isAuthenticated ? `Synced to ${user?.email || 'your account'}` : 'Sign in below to back up your stats and sync them across devices.'}
          </p>
          <WordleStatsSummary stats={stats} />
          <Link
            to="/games/wordle/history"
            className="mt-5 block text-center"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}
          >
            View past games →
          </Link>
        </div>

        <p className="jk-label mb-4 mt-8">// connections stats</p>
        <div className="p-5" style={cardStyle}>
          <ConnectionsStatsSummary stats={connectionsStats} />
        </div>

        <p className="jk-label mb-4 mt-8">// word hunt stats</p>
        <div className="p-5" style={cardStyle}>
          <WordHuntStatsSummary stats={wordHuntStats} />
          <Link
            to="/games/wordhunt/history"
            className="mt-5 block text-center"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}
          >
            View past games →
          </Link>
        </div>

        {isAuthenticated && (
          <>
            <p className="jk-label mb-4 mt-8">// my connections puzzles</p>
            <div className="p-5" style={cardStyle}>
              <ConnectionsMyGames />
            </div>
          </>
        )}

        <p className="jk-label mb-4 mt-8">// account</p>
        <div className="p-5" style={cardStyle}>
          {isAuthenticated ? (
            <div className="flex items-center justify-between gap-4">
              <p style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--text-secondary)' }}>
                Signed in as {user?.email || 'your account'}
              </p>
              <button
                type="button"
                onClick={signOut}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  color: 'var(--text-tertiary)',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  whiteSpace: 'nowrap',
                }}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-4">
              <p style={{ fontFamily: 'var(--font-body)', fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                {isConfigured ? 'Sign in to save your stats and create puzzles.' : 'Connect Supabase to enable sign-in and sync.'}
              </p>
              <button
                type="button"
                onClick={signIn}
                disabled={!isConfigured}
                style={{
                  fontFamily: 'var(--font-body)',
                  fontWeight: 600,
                  fontSize: 13,
                  padding: '8px 16px',
                  borderRadius: 'var(--radius-md)',
                  border: '1.5px solid var(--surface-strong)',
                  background: 'var(--surface-strong)',
                  color: 'var(--text-on-strong)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Sign in
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
