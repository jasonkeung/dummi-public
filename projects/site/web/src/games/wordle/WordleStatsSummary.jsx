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

export default function WordleStatsSummary({ stats, highlightRow = null }) {
  const winPct = stats.played > 0 ? Math.round((stats.wins / stats.played) * 100) : 0;
  const maxCount = Math.max(1, ...stats.distribution);

  return (
    <div>
      <div className="flex justify-center gap-6 mb-6">
        <StatBlock value={stats.played} label="Played" />
        <StatBlock value={winPct} label="Win %" />
        <StatBlock value={stats.currentStreak} label="Streak" />
        <StatBlock value={stats.maxStreak} label="Max streak" />
      </div>

      <p className="jk-label mb-2">// guess distribution</p>
      <div className="flex flex-col gap-1">
        {stats.distribution.map((count, i) => {
          const widthPct = Math.max((count / maxCount) * 100, count > 0 ? 8 : 4);
          return (
            <div key={i} className="flex items-center gap-2">
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-tertiary)', width: 10 }}>{i + 1}</span>
              <div style={{ flex: 1, background: 'var(--surface-sunken)', borderRadius: 'var(--radius-sm)' }}>
                <div
                  style={{
                    width: `${widthPct}%`,
                    minWidth: count > 0 ? 22 : 0,
                    background: highlightRow === i ? 'var(--wordle-correct)' : 'var(--neutral-400)',
                    color: '#fff',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    textAlign: 'right',
                    padding: '2px 6px',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  {count}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
