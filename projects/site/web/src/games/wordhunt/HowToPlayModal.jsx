import React from 'react';
import Modal from '../wordle/Modal';

const SCORE_ROWS = [
  ['3 letters', '100'],
  ['4 letters', '400'],
  ['5 letters', '800'],
  ['6 letters', '1,400'],
  ['7 letters', '1,800'],
  ['8+ letters', '2,200+'],
];

export default function HowToPlayModal({ onClose }) {
  return (
    <Modal title="How to play" onClose={onClose}>
      <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
        Drag across letters to spell words. Letters can connect in any direction, including diagonally, but each
        tile can only be used once per word. Find as many words as you can — 3 letters minimum — before time runs
        out.
      </p>
      <div
        className="mt-4 flex items-center justify-between"
        style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}
      >
        <span>Word length</span>
        <span>Points</span>
      </div>
      <div className="mt-1" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        {SCORE_ROWS.map(([label, points]) => (
          <div
            key={label}
            className="flex items-center justify-between py-2"
            style={{ borderBottom: '1px solid var(--border-subtle)', fontFamily: 'var(--font-body)', fontSize: 14 }}
          >
            <span style={{ color: 'var(--text-primary)' }}>{label}</span>
            <span style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>{points}</span>
          </div>
        ))}
      </div>
      <p className="jk-label mt-4">// 80 seconds on the clock, new board every round</p>
    </Modal>
  );
}
