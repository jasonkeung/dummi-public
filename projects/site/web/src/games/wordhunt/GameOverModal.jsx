import React, { useState } from 'react';
import Modal from '../wordle/Modal';

const MISSED_PREVIEW_COUNT = 18;

function WordChip({ word, score, tone }) {
  const isMuted = tone === 'muted';
  return (
    <span
      className="inline-flex items-center gap-1.5"
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: 12,
        padding: '4px 9px',
        borderRadius: 'var(--radius-pill)',
        background: isMuted ? 'var(--surface-sunken)' : 'rgba(79, 121, 66, 0.14)',
        color: isMuted ? 'var(--text-secondary)' : 'var(--accent-primary-hover)',
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
      }}
    >
      {word}
      {score != null && <b style={{ opacity: 0.7, fontWeight: 600 }}>{score}</b>}
    </span>
  );
}

export default function GameOverModal({ score, foundWords, missedWords, isNewBest, bestScore, onPlayAgain, onClose }) {
  const [showMissed, setShowMissed] = useState(false);
  const sortedFound = [...foundWords].sort((a, b) => b.score - a.score || a.word.localeCompare(b.word));
  const sortedMissed = [...missedWords].sort((a, b) => b.length - a.length || a.localeCompare(b));

  return (
    <Modal title="Time's up!" onClose={onClose}>
      <div className="text-center mb-4">
        <p
          style={{
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: 44,
            letterSpacing: '-0.02em',
            color: 'var(--accent-primary)',
            lineHeight: 1,
          }}
        >
          {score.toLocaleString()}
        </p>
        <p className="jk-label mt-1">
          {isNewBest ? '// new best score!' : `// best: ${bestScore.toLocaleString()}`}
        </p>
      </div>

      <div className="flex items-center justify-between mb-2">
        <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
          Words found ({foundWords.length})
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5 mb-4" style={{ maxHeight: 140, overflowY: 'auto' }}>
        {sortedFound.length > 0 ? (
          sortedFound.map((w) => <WordChip key={w.word} word={w.word} score={w.score} />)
        ) : (
          <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-tertiary)' }}>
            No words found this round — give it another go.
          </p>
        )}
      </div>

      {missedWords.length > 0 && (
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setShowMissed((v) => !v)}
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              color: 'var(--text-secondary)',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            {showMissed ? '▾' : '▸'} {missedWords.length} words you missed
          </button>
          {showMissed && (
            <div className="flex flex-wrap gap-1.5 mt-2" style={{ maxHeight: 140, overflowY: 'auto' }}>
              {sortedMissed.slice(0, MISSED_PREVIEW_COUNT).map((word) => (
                <WordChip key={word} word={word} tone="muted" />
              ))}
              {sortedMissed.length > MISSED_PREVIEW_COUNT && (
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-tertiary)', alignSelf: 'center' }}>
                  +{sortedMissed.length - MISSED_PREVIEW_COUNT} more
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={onPlayAgain}
        className="w-full"
        style={{
          fontFamily: 'var(--font-display)',
          textTransform: 'uppercase',
          fontWeight: 600,
          letterSpacing: '0.02em',
          fontSize: 15,
          padding: '12px',
          borderRadius: 'var(--radius-md)',
          border: 'none',
          background: 'var(--accent-primary)',
          color: 'var(--text-on-strong)',
          cursor: 'pointer',
        }}
      >
        Play again
      </button>
    </Modal>
  );
}
