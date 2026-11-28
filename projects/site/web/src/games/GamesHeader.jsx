import React from 'react';
import { Link } from 'react-router-dom';

export const iconButtonStyle = {
  width: 36,
  height: 36,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-md)',
  border: 'none',
  background: 'transparent',
  color: 'var(--text-primary)',
  cursor: 'pointer',
};

export default function GamesHeader({ crumb, backTo, backLabel = '← Jason Keung', right }) {
  return (
    <nav
      className="w-full px-4 py-3 flex items-center justify-between"
      style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--surface-page)' }}
    >
      <div className="flex items-center gap-3">
        {backTo && (
          <Link to={backTo} style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--text-secondary)' }}>
            {backLabel}
          </Link>
        )}
        {crumb && (
          <>
            {backTo && <span style={{ color: 'var(--border-default)' }}>/</span>}
            <span
              style={{
                fontFamily: 'var(--font-display)',
                textTransform: 'uppercase',
                letterSpacing: '-0.01em',
                fontWeight: 600,
                fontSize: 20,
                color: 'var(--text-primary)',
              }}
            >
              {crumb}
            </span>
          </>
        )}
      </div>
      {right && <div className="flex items-center gap-1">{right}</div>}
    </nav>
  );
}
