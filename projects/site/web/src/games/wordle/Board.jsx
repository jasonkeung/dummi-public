import React, { useEffect, useState } from 'react';
import { MAX_GUESSES, WORD_LENGTH } from './logic';
import { STATUS_STYLE } from './tileColors';

function Tile({ letter, status, animate, delay, shake }) {
  const [revealed, setRevealed] = useState(!animate);

  useEffect(() => {
    if (!animate) return;
    const timer = setTimeout(() => setRevealed(true), delay + 175);
    return () => clearTimeout(timer);
  }, [animate, delay]);

  const colorStyle = status && revealed ? STATUS_STYLE[status] : null;

  return (
    <div
      className={`jk-tile${animate ? ' jk-tile-flip' : ''}${shake ? ' jk-tile-shake' : ''}${letter && !status ? ' jk-tile-pop' : ''}`}
      style={{
        width: 'var(--tile-unit, 56px)',
        height: 'var(--tile-unit, 56px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'var(--font-display)',
        fontWeight: 700,
        fontSize: 'calc(var(--tile-unit, 56px) * 0.5)',
        textTransform: 'uppercase',
        borderRadius: 'var(--radius-sm)',
        border: `2px solid ${colorStyle ? colorStyle.border : letter ? 'var(--border-strong)' : 'var(--border-default)'}`,
        background: colorStyle ? colorStyle.background : 'transparent',
        color: colorStyle ? colorStyle.color : 'var(--text-primary)',
        animationDelay: animate ? `${delay}ms` : undefined,
      }}
    >
      {letter}
    </div>
  );
}

export default function Board({ guesses, evaluations, currentGuess, animatingRow, shakeRow }) {
  const rows = [];
  for (let r = 0; r < MAX_GUESSES; r++) {
    const isSubmitted = r < guesses.length;
    const isCurrent = r === guesses.length;
    const word = isSubmitted ? guesses[r] : isCurrent ? currentGuess : '';
    const evaluation = isSubmitted ? evaluations[r] : null;
    const isAnimating = r === animatingRow;

    rows.push(
      <div key={r} className="flex" style={{ justifyContent: 'center', gap: 'calc(var(--tile-unit, 56px) * 0.1)' }}>
        {Array.from({ length: WORD_LENGTH }).map((_, c) => (
          <Tile
            // Submitted rows get their own key namespace so the moment a row
            // goes from "typing" to "submitted" every tile in it remounts —
            // otherwise a tile that already has a stable key from typing
            // (i.e. not the last letter typed) reuses its old `revealed`
            // state and skips straight to its final color instead of
            // flipping through it.
            key={isSubmitted ? `${r}-${c}-sub` : isCurrent && c === word.length - 1 ? `${r}-${c}-pop` : `${r}-${c}`}
            letter={word[c] || ''}
            status={evaluation ? evaluation[c] : null}
            animate={isAnimating}
            delay={c * 250}
            shake={isCurrent && r === shakeRow}
          />
        ))}
      </div>
    );
  }

  return <div className="flex flex-col" style={{ gap: 'calc(var(--tile-unit, 56px) * 0.1)' }}>{rows}</div>;
}
