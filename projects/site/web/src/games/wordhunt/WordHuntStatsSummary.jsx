import React from 'react';

function StatBlock({ value, label }) {
  return (
    <div className="flex flex-col items-center" style={{ minWidth: 56 }}>
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 700, color: 'var(--text-primary)' }}>{value}</p>
      <p style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-tertiary)', textAlign: 'center' }}>
        {label}
      </p>
    </div>
  );
}

export default function WordHuntStatsSummary({ stats }) {
  return (
    <div>
      <div className="flex justify-center gap-6 mb-6">
        <StatBlock value={stats.gamesPlayed} label="Played" />
        <StatBlock value={stats.bestScore} label="Best score" />
      </div>

      {stats.bestWord && (
        <div className="text-center">
          <p className="jk-label mb-2">// best word</p>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, letterSpacing: '0.02em', color: 'var(--text-primary)', textTransform: 'uppercase' }}>
            {stats.bestWord}
          </p>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-tertiary)' }}>
            {stats.bestWordScore} pt{stats.bestWordScore === 1 ? '' : 's'}
          </p>
        </div>
      )}
    </div>
  );
}
