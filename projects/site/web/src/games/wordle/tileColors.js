// Single source of truth for tile/key coloring, shared by Board, Keyboard,
// and HowToPlayModal. Colors themselves live as CSS custom properties in
// ../games-theme.css (--wordle-correct/present/absent) so Jaycee mode can
// swap the palette in one place.
export const STATUS_STYLE = {
  correct: { background: 'var(--wordle-correct)', border: 'var(--wordle-correct)', color: 'var(--wordle-correct-text)' },
  present: { background: 'var(--wordle-present)', border: 'var(--wordle-present)', color: 'var(--wordle-present-text)' },
  absent: { background: 'var(--wordle-absent)', border: 'var(--wordle-absent)', color: 'var(--wordle-absent-text)' },
};
