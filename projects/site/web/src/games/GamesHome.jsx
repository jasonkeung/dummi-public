import React from 'react';
import { Link } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { GAMES } from './gameRegistry';
import GamesHeader, { iconButtonStyle } from './GamesHeader';
import { useGamesSettings } from './GamesSettingsContext';

const ACCENTS = {
  gold: '227, 174, 63',
  moss: '79, 121, 66',
  sky: '92, 130, 176',
  clay: '176, 81, 46',
  blossom: '227, 28, 121', // jaycee mode's hot pink (--accent-moss under data-theme="jaycee")
};

function GameCard({ emoji, name, desc, accent, ready }) {
  const rgb = ACCENTS[accent] || ACCENTS.moss;
  return (
    <div
      className={`jk-game-card flex h-full flex-col gap-4 p-6${ready ? '' : ' jk-game-card--soon'}`}
      style={{
        '--jk-accent-rgb': rgb,
        background: 'var(--surface-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-xl)',
        minWidth: 0,
      }}
    >
      <div
        className="w-14 h-14 flex-shrink-0 flex items-center justify-center text-2xl"
        style={{ background: `rgba(${rgb}, 0.14)`, borderRadius: 'var(--radius-lg)' }}
      >
        {emoji}
      </div>
      <div>
        <p
          style={{
            fontFamily: 'var(--font-display)',
            textTransform: 'uppercase',
            fontWeight: 600,
            fontSize: '22px',
            letterSpacing: '-0.01em',
            color: 'var(--text-primary)',
            overflowWrap: 'break-word',
          }}
        >
          {name}
        </p>
        <p
          className="mt-1.5"
          style={{ fontFamily: 'var(--font-body)', fontSize: '14px', lineHeight: 1.5, color: 'var(--text-secondary)' }}
        >
          {desc}
        </p>
        {!ready && (
          <p className="jk-label mt-2">// coming soon</p>
        )}
      </div>
    </div>
  );
}

export default function GamesHome() {
  const { theme } = useGamesSettings();

  return (
    <div className="jk-games min-h-screen" data-theme={theme}>
      <GamesHeader
        crumb="Games"
        right={
          <Link to="/games/profile" aria-label="Profile settings" style={iconButtonStyle}>
            <Settings size={20} />
          </Link>
        }
      />
      <div className="max-w-3xl mx-auto px-6 py-10">
        <p className="jk-label mb-4">// 01 — GAMES</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {GAMES.map((game) => {
            const accent = theme === 'jaycee' ? 'blossom' : game.accent;
            const emoji = theme === 'jaycee' && game.jayceeEmoji ? game.jayceeEmoji : game.emoji;
            return game.ready ? (
              <Link key={game.id} to={game.to} className="group block h-full min-w-0">
                <GameCard {...game} accent={accent} emoji={emoji} />
              </Link>
            ) : (
              <div key={game.id} className="block h-full min-w-0">
                <GameCard {...game} accent={accent} emoji={emoji} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
