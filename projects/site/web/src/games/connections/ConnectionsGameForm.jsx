import React, { useState } from 'react';

const EMPTY_GROUP = () => ({ title: '', words: ['', '', '', ''] });

const inputStyle = {
  width: '100%',
  fontFamily: 'var(--font-body)',
  fontSize: 13,
  padding: '8px 10px',
  borderRadius: 'var(--radius-sm)',
  border: '1.5px solid var(--border-default)',
  background: 'var(--surface-card)',
  color: 'var(--text-primary)',
};

const cardStyle = {
  background: 'var(--surface-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow-sm)',
};

function toGroups(categories) {
  if (!categories) return Array.from({ length: 4 }, EMPTY_GROUP);
  return categories.map((c) => ({ title: c.title, words: [...c.words] }));
}

// Shared 4-groups-of-4-words form, used by both ConnectionsCreate (POST) and
// ConnectionsEditGame (PUT) - only the initial values, submit label, and
// submit handler differ between the two.
export default function ConnectionsGameForm({
  initialTitle = '',
  initialCategories = null,
  initialVisibility = 'public',
  submitLabel = 'Create puzzle',
  submittingLabel = 'Saving…',
  onSubmit,
}) {
  const [title, setTitle] = useState(initialTitle);
  const [groups, setGroups] = useState(() => toGroups(initialCategories));
  const [visibility, setVisibility] = useState(initialVisibility);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  function updateGroupTitle(i, value) {
    setGroups((prev) => prev.map((g, gi) => (gi === i ? { ...g, title: value } : g)));
  }

  function updateWord(i, wi, value) {
    setGroups((prev) =>
      prev.map((g, gi) => (gi === i ? { ...g, words: g.words.map((w, wwi) => (wwi === wi ? value : w)) } : g))
    );
  }

  function validate() {
    for (const group of groups) {
      if (!group.title.trim()) return 'Every group needs a title.';
      if (group.words.some((w) => !w.trim())) return 'Every group needs 4 words.';
    }
    return null;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        title: title.trim() || null,
        visibility,
        categories: groups.map((g) => ({ title: g.title.trim(), words: g.words.map((w) => w.trim()) })),
      });
    } catch (err) {
      console.error(err);
      setError('Something went wrong saving your puzzle. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <p className="jk-label mb-2">// puzzle title (optional)</p>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="e.g. Friday puzzle"
        maxLength={80}
        style={{ ...inputStyle, marginBottom: 20 }}
      />

      <p className="jk-label mb-2">// four groups of four</p>
      <div className="flex flex-col gap-4 mb-5">
        {groups.map((group, i) => (
          <div key={i} className="p-4" style={cardStyle}>
            <input
              type="text"
              value={group.title}
              onChange={(e) => updateGroupTitle(i, e.target.value)}
              placeholder="Group title"
              maxLength={60}
              style={{ ...inputStyle, fontWeight: 600, marginBottom: 10 }}
            />
            <div className="grid grid-cols-2 gap-2">
              {group.words.map((word, wi) => (
                <input
                  key={wi}
                  type="text"
                  value={word}
                  onChange={(e) => updateWord(i, wi, e.target.value)}
                  placeholder={`Word ${wi + 1}`}
                  maxLength={30}
                  style={inputStyle}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <p className="jk-label mb-2">// visibility</p>
      <div
        className="flex items-center gap-1 p-1 mb-6"
        style={{ background: 'var(--surface-sunken)', borderRadius: 'var(--radius-md)', maxWidth: 260 }}
      >
        {['public', 'private'].map((value) => {
          const active = visibility === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setVisibility(value)}
              className="flex-1"
              style={{
                padding: '8px 0',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                background: active ? 'var(--surface-strong)' : 'transparent',
                color: active ? 'var(--text-on-strong)' : 'var(--text-secondary)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                cursor: 'pointer',
              }}
            >
              {value}
            </button>
          );
        })}
      </div>
      <p className="mb-6" style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--text-tertiary)' }}>
        {visibility === 'public'
          ? 'Public puzzles show up in the gallery for anyone to play.'
          : 'Private puzzles are only playable with the direct link.'}
      </p>

      {error && (
        <p className="mb-4" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--state-danger)' }}>
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        style={{
          width: '100%',
          fontFamily: 'var(--font-body)',
          fontWeight: 700,
          fontSize: 14,
          padding: '12px 0',
          borderRadius: 'var(--radius-pill)',
          border: '1.5px solid var(--surface-strong)',
          background: 'var(--surface-strong)',
          color: 'var(--text-on-strong)',
          cursor: submitting ? 'default' : 'pointer',
          opacity: submitting ? 0.6 : 1,
        }}
      >
        {submitting ? submittingLabel : submitLabel}
      </button>
    </form>
  );
}
