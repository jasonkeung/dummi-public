import React from 'react';
import { Delete } from 'lucide-react';
import { STATUS_STYLE } from './tileColors';

const ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['enter', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'backspace'],
];

function Key({ value, statuses, onPress }) {
  const isWide = value === 'enter' || value === 'backspace';
  const status = statuses[value];
  const colorStyle = status ? STATUS_STYLE[status] : null;

  return (
    <button
      type="button"
      onClick={() => onPress(value)}
      aria-label={value === 'backspace' ? 'Backspace' : value === 'enter' ? 'Enter' : value}
      className="jk-key"
      style={{
        flex: isWide ? '1.6 1 0' : '1 1 0',
        height: 'calc(var(--tile-unit, 56px) * 0.93)',
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 'var(--radius-sm)',
        border: 'none',
        cursor: 'pointer',
        fontFamily: 'var(--font-body)',
        fontWeight: 600,
        fontSize: `calc(var(--tile-unit, 56px) * ${isWide ? 0.196 : 0.268})`,
        textTransform: 'uppercase',
        background: colorStyle ? colorStyle.background : 'var(--surface-sunken)',
        color: colorStyle ? colorStyle.color : 'var(--text-primary)',
        transition: 'background var(--duration-fast) var(--ease-standard)',
      }}
    >
      {value === 'backspace' ? <Delete size={18} /> : value === 'enter' ? 'Enter' : value}
    </button>
  );
}

export default function Keyboard({ statuses, onKey }) {
  return (
    <div className="flex flex-col" style={{ width: '100%', maxWidth: 500, gap: 'calc(var(--tile-unit, 56px) * 0.1)' }}>
      {ROWS.map((row, i) => (
        <div key={i} className="flex" style={{ gap: 'calc(var(--tile-unit, 56px) * 0.1)' }}>
          {row.map((value) => (
            <Key key={value} value={value} statuses={statuses} onPress={onKey} />
          ))}
        </div>
      ))}
    </div>
  );
}
