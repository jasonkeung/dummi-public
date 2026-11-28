import React, { useEffect, useMemo, useRef, useState } from 'react';

const MAX_MISTAKES = 4;
const TIER_ACCENTS = ['var(--accent-gold)', 'var(--accent-moss)', 'var(--accent-sky)', 'var(--accent-berry)'];
const SOLVE_MESSAGES = ['NICE!', 'GREAT JOB!', 'ALMOST THERE!', 'GENIUS!'];

function shuffleArray(items) {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

// A from-scratch React port of Our Connections' game logic (tile
// selection, one-away/mistake feedback, mistakes-remaining dots, shuffle /
// deselect / submit controls) restyled with the repo's design-system tokens
// instead of the original's bespoke CSS, since this board plays
// user-created puzzles rather than one hardcoded one.
export default function ConnectionsBoard({ categories, onFinish, disabled = false }) {
  const words = useMemo(() => categories.flatMap((c) => c.words.map((w) => w.toUpperCase())), [categories]);
  const wordToTier = useMemo(() => {
    const map = new Map();
    categories.forEach((cat, tier) => {
      cat.words.forEach((w) => map.set(w.toUpperCase(), tier));
    });
    return map;
  }, [categories]);

  const [tiles, setTiles] = useState(() => shuffleArray(words));
  const [selected, setSelected] = useState([]);
  const [solvedTiers, setSolvedTiers] = useState([]);
  const [mistakesUsed, setMistakesUsed] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [message, setMessage] = useState('');
  const [shaking, setShaking] = useState(false);
  const finishedRef = useRef(false);
  const messageTimerRef = useRef(null);

  useEffect(() => () => clearTimeout(messageTimerRef.current), []);

  function showMessage(text, ms = 2200) {
    setMessage(text);
    clearTimeout(messageTimerRef.current);
    if (ms) messageTimerRef.current = setTimeout(() => setMessage(''), ms);
  }

  function toggleTile(word) {
    if (disabled || gameOver) return;
    setSelected((prev) => {
      if (prev.includes(word)) return prev.filter((w) => w !== word);
      if (prev.length >= 4) return prev;
      return [...prev, word];
    });
  }

  function shuffle() {
    if (gameOver) return;
    setTiles((prev) => shuffleArray(prev));
  }

  function deselectAll() {
    setSelected([]);
  }

  function finish(won) {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setGameOver(true);
    if (!won) {
      const remainingTiers = categories.map((_, i) => i).filter((i) => !solvedTiers.includes(i));
      setSolvedTiers((prev) => [...prev, ...remainingTiers]);
      setTiles([]);
    }
    onFinish?.({ won, mistakes: mistakesUsed });
  }

  function submit() {
    if (disabled || gameOver || selected.length !== 4) return;

    const tiers = selected.map((w) => wordToTier.get(w));
    const allSame = tiers.every((t) => t === tiers[0]);

    if (allSame) {
      const tier = tiers[0];
      const nextSolved = [...solvedTiers, tier];
      setSolvedTiers(nextSolved);
      setTiles((prev) => prev.filter((w) => !selected.includes(w)));
      setSelected([]);
      showMessage(SOLVE_MESSAGES[nextSolved.length - 1] || 'SOLVED!');
      if (nextSolved.length === categories.length) {
        finish(true);
      }
      return;
    }

    const counts = new Map();
    tiers.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    const oneAway = [...counts.values()].some((n) => n === 3);

    const nextMistakes = mistakesUsed + 1;
    setMistakesUsed(nextMistakes);
    setShaking(true);
    setTimeout(() => setShaking(false), 400);
    showMessage(oneAway ? 'ONE AWAY...' : 'NOT QUITE!');

    if (nextMistakes >= MAX_MISTAKES) {
      finish(false);
    }
  }

  const canSubmit = !disabled && !gameOver && selected.length === 4;

  return (
    <div className="w-full max-w-md mx-auto">
      {solvedTiers.length > 0 && (
        <div className="flex flex-col gap-2 mb-3">
          {solvedTiers.map((tier) => {
            const cat = categories[tier];
            return (
              <div
                key={tier}
                className="text-center py-3 px-2"
                style={{ background: TIER_ACCENTS[tier % TIER_ACCENTS.length], borderRadius: 'var(--radius-md)' }}
              >
                <p style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, letterSpacing: '0.02em', color: '#fff', textTransform: 'uppercase' }}>
                  {cat.title}
                </p>
                <p style={{ fontFamily: 'var(--font-body)', fontSize: 12, marginTop: 2, color: 'rgba(255,255,255,0.9)', letterSpacing: '0.02em' }}>
                  {cat.words.map((w) => w.toUpperCase()).join(', ')}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-4 gap-2 mb-4">
        {tiles.map((word) => {
          const isSelected = selected.includes(word);
          return (
            <button
              key={word}
              type="button"
              disabled={disabled || gameOver}
              onClick={() => toggleTile(word)}
              className={shaking && isSelected ? 'jk-connections-shake' : ''}
              style={{
                aspectRatio: '1 / 1',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                boxShadow: isSelected ? 'none' : 'inset 0 0 0 1.5px var(--border-default)',
                background: isSelected ? 'var(--surface-strong)' : 'var(--surface-card)',
                color: isSelected ? 'var(--text-on-strong)' : 'var(--text-primary)',
                fontFamily: 'var(--font-body)',
                fontWeight: 700,
                fontSize: 13,
                letterSpacing: '0.02em',
                textTransform: 'uppercase',
                cursor: disabled || gameOver ? 'default' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: 4,
                transition: 'transform 120ms ease, background 150ms ease, color 150ms ease',
                transform: isSelected ? 'scale(0.97)' : 'none',
              }}
            >
              {word}
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-center gap-2 mb-3">
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-tertiary)' }}>
          Mistakes remaining
        </span>
        <span className="flex gap-1.5">
          {Array.from({ length: MAX_MISTAKES }).map((_, i) => (
            <span
              key={i}
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: 'var(--surface-strong)',
                opacity: i < mistakesUsed ? 0.15 : 1,
              }}
            />
          ))}
        </span>
      </div>

      <div style={{ minHeight: 24, textAlign: 'center', marginBottom: 8 }}>
        {message && (
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--accent-secondary)', textTransform: 'uppercase' }}>
            {message}
          </span>
        )}
      </div>

      <div className="flex items-center justify-center gap-2">
        <button type="button" onClick={shuffle} disabled={disabled || gameOver} style={ctrlStyle(false, disabled || gameOver)}>
          Shuffle
        </button>
        <button
          type="button"
          onClick={deselectAll}
          disabled={disabled || gameOver || selected.length === 0}
          style={ctrlStyle(false, disabled || gameOver || selected.length === 0)}
        >
          Deselect all
        </button>
        <button type="button" onClick={submit} disabled={!canSubmit} style={ctrlStyle(true, !canSubmit)}>
          Submit
        </button>
      </div>

      <style>{`
        @keyframes jk-connections-shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-6px); }
          40% { transform: translateX(6px); }
          60% { transform: translateX(-4px); }
          80% { transform: translateX(4px); }
        }
        .jk-connections-shake { animation: jk-connections-shake 0.4s ease; }
      `}</style>
    </div>
  );
}

function ctrlStyle(primary = false, disabled = false) {
  return {
    fontFamily: 'var(--font-body)',
    fontWeight: 600,
    fontSize: 13,
    padding: '9px 16px',
    borderRadius: 'var(--radius-pill)',
    border: primary ? '1.5px solid var(--surface-strong)' : '1.5px solid var(--border-strong)',
    background: primary ? 'var(--surface-strong)' : 'transparent',
    color: primary ? 'var(--text-on-strong)' : 'var(--text-primary)',
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.4 : 1,
  };
}
