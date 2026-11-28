import React, { useCallback, useEffect, useRef, useState } from 'react';
import { areAdjacent, indexToRowCol } from './logic';

const FLASH_DURATION = 380;

// Renders the letter grid and owns the drag-to-spell interaction: pointerdown
// on a tile starts a path, pointermove (tracked at the document level via
// elementFromPoint, since a dragged pointer only fires move events on the
// element it started on) extends it across adjacent tiles, and dragging back
// over the second-to-last tile backtracks one step. Pointer events cover
// mouse and touch uniformly so no separate touch handlers are needed.
export default function Board({ letters, size, onSubmit, onPathChange, disabled }) {
  const containerRef = useRef(null);
  const draggingRef = useRef(false);
  // pathRef mirrors `path` state so extend/end handlers can read the latest
  // value synchronously and call onPathChange/onSubmit as plain top-level
  // calls, rather than from inside a setState updater (which React warns
  // about when that callback turns around and updates a different
  // component, as onPathChange does in the parent).
  const pathRef = useRef([]);
  const [path, setPath] = useState([]);
  const [flash, setFlash] = useState(null);
  const flashTimerRef = useRef(null);

  const cellFromPoint = useCallback((x, y) => {
    const el = document.elementFromPoint(x, y);
    const cell = el?.closest('[data-cell-index]');
    if (!cell || !containerRef.current?.contains(cell)) return null;
    return Number(cell.dataset.cellIndex);
  }, []);

  const extendPath = useCallback(
    (index) => {
      if (index == null) return;
      const prev = pathRef.current;
      if (prev.length === 0) return;
      const last = prev[prev.length - 1];
      if (index === last) return;

      let next;
      if (prev.length >= 2 && index === prev[prev.length - 2]) {
        next = prev.slice(0, -1);
      } else if (prev.includes(index)) {
        return;
      } else if (!areAdjacent(last, index, size)) {
        return;
      } else {
        next = [...prev, index];
      }

      pathRef.current = next;
      setPath(next);
      onPathChange?.(next);
    },
    [size, onPathChange]
  );

  const startDrag = useCallback(
    (index) => {
      if (disabled) return;
      draggingRef.current = true;
      pathRef.current = [index];
      setFlash(null);
      setPath([index]);
      onPathChange?.([index]);
    },
    [disabled, onPathChange]
  );

  const endDrag = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const finalPath = pathRef.current;
    if (finalPath.length > 0) {
      const status = onSubmit?.(finalPath);
      setFlash({ path: finalPath, status });
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setFlash(null), FLASH_DURATION);
    }
    pathRef.current = [];
    setPath([]);
    onPathChange?.([]);
  }, [onSubmit, onPathChange]);

  useEffect(() => {
    const onMove = (e) => {
      if (!draggingRef.current) return;
      const index = cellFromPoint(e.clientX, e.clientY);
      if (index != null) extendPath(index);
    };
    const onUp = () => endDrag();
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
    };
  }, [cellFromPoint, extendPath, endDrag]);

  useEffect(() => () => clearTimeout(flashTimerRef.current), []);

  const activePoints = path.map((i) => {
    const [row, col] = indexToRowCol(i, size);
    return { x: ((col + 0.5) / size) * 100, y: ((row + 0.5) / size) * 100 };
  });

  const flashColor =
    flash?.status === 'valid' ? 'var(--state-success)' : flash?.status ? 'var(--state-danger)' : null;

  return (
    <div
      ref={containerRef}
      className="jk-wordhunt-grid"
      style={{ touchAction: 'none', position: 'relative', width: '100%', height: '100%', userSelect: 'none' }}
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
      >
        {activePoints.length > 1 && (
          <polyline
            points={activePoints.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        )}
        {activePoints.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="1.6" fill="var(--accent-primary)" opacity="0.85" />
        ))}
      </svg>

      <div
        className="jk-wordhunt-cells"
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${size}, 1fr)`,
          gridTemplateRows: `repeat(${size}, 1fr)`,
          width: '100%',
          height: '100%',
          gap: '2%',
        }}
      >
        {letters.map((letter, i) => {
          const isActive = path.includes(i);
          const isFlashing = flash?.path.includes(i);
          return (
            <div
              key={i}
              data-cell-index={i}
              onPointerDown={() => startDrag(i)}
              className="jk-wordhunt-cell"
              style={{
                background: isActive
                  ? 'var(--accent-primary)'
                  : isFlashing
                    ? flashColor
                    : 'var(--surface-card)',
                color: isActive || isFlashing ? 'var(--text-on-strong)' : 'var(--text-primary)',
                borderColor: isActive || isFlashing ? 'transparent' : 'var(--border-subtle)',
              }}
            >
              <span>{letter.toUpperCase()}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
