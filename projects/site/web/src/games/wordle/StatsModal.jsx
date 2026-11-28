import React, { useState } from 'react';
import Modal from './Modal';
import WordleStatsSummary from './WordleStatsSummary';
import { buildShareText } from './logic';

export default function StatsModal({ onClose, stats, gameState, onPlayAgain }) {
  const [copied, setCopied] = useState(false);
  const isFinished = gameState?.status === 'won' || gameState?.status === 'lost';
  const highlightRow = isFinished && gameState.status === 'won' ? gameState.guesses.length - 1 : null;

  const handleShare = async () => {
    if (!isFinished) return;
    const text = buildShareText({
      gameNumber: gameState.gameNumber,
      evaluations: gameState.evaluations,
      won: gameState.status === 'won',
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — silently ignore, share button just won't confirm
    }
  };

  return (
    <Modal title="Statistics" onClose={onClose}>
      <div className="mb-6">
        <WordleStatsSummary stats={stats} highlightRow={highlightRow} />
      </div>

      {isFinished && gameState.status === 'lost' && (
        <p className="mb-4" style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>
          The word was <strong style={{ textTransform: 'uppercase' }}>{gameState.answer}</strong>.
        </p>
      )}

      <div className="flex items-center gap-3 pt-4" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        <button
          type="button"
          onClick={onPlayAgain}
          className="flex-1"
          style={{
            fontFamily: 'var(--font-body)',
            fontWeight: 600,
            fontSize: 14,
            padding: '11px 22px',
            borderRadius: 'var(--radius-md)',
            border: '1.5px solid var(--surface-strong)',
            background: 'var(--surface-strong)',
            color: 'var(--text-on-strong)',
            cursor: 'pointer',
          }}
        >
          Play again
        </button>
        {isFinished && (
          <button
            type="button"
            onClick={handleShare}
            className="flex-1"
            style={{
              fontFamily: 'var(--font-body)',
              fontWeight: 600,
              fontSize: 14,
              padding: '11px 22px',
              borderRadius: 'var(--radius-md)',
              border: '1.5px solid var(--border-default)',
              background: 'transparent',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            {copied ? 'Copied!' : 'Share'}
          </button>
        )}
      </div>
    </Modal>
  );
}
