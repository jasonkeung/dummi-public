import React from 'react';
import Modal from './Modal';
import { STATUS_STYLE } from './tileColors';

const EXAMPLES = [
  { word: 'C R A N E', statuses: ['correct', 'absent', 'absent', 'absent', 'absent'], note: 'C is in the word and in the correct spot.' },
  { word: 'P I L O T', statuses: ['absent', 'present', 'absent', 'absent', 'absent'], note: 'I is in the word but in the wrong spot.' },
  { word: 'V A G U E', statuses: ['absent', 'absent', 'absent', 'absent', 'absent'], note: 'None of these letters are in the word.' },
];

function MiniRow({ word, statuses }) {
  const letters = word.split(' ');
  return (
    <div className="flex gap-1 mb-2">
      {letters.map((letter, i) => {
        const s = STATUS_STYLE[statuses[i]];
        return (
          <div
            key={i}
            style={{
              width: 34,
              height: 34,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              fontSize: 17,
              borderRadius: 'var(--radius-sm)',
              border: `2px solid ${s ? s.border : 'var(--border-default)'}`,
              background: s ? s.background : 'transparent',
              color: s ? s.color : 'var(--text-primary)',
            }}
          >
            {letter}
          </div>
        );
      })}
    </div>
  );
}

export default function HowToPlayModal({ onClose }) {
  return (
    <Modal title="How to play" onClose={onClose}>
      <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
        Guess the word in 6 tries. Each guess must be a valid 5-letter word. After each guess, the color of
        the tiles changes to show how close your guess was.
      </p>
      <div className="mt-4">
        {EXAMPLES.map((ex) => (
          <div key={ex.word} className="mb-3">
            <MiniRow word={ex.word} statuses={ex.statuses} />
            <p style={{ fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--text-secondary)' }}>{ex.note}</p>
          </div>
        ))}
      </div>
      <p className="jk-label mt-4">// play as many words as you want</p>
    </Modal>
  );
}
