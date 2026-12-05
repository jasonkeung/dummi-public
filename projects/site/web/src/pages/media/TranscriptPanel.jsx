import { useEffect, useState } from 'react';
import { assetPath, mediaRequest } from './api';
import { formatTimestamp } from './format';
import { Button } from '@jasonkeung/design-system/button';

function SpeakerSelect({ token, utterance, speakers, onAssign, onCreated }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function createAndAssign() {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const speaker = await mediaRequest(token, '/speakers', {
        method: 'POST',
        body: { name: trimmed },
      });
      onCreated(speaker);
      await onAssign(utterance, speaker.id);
      setName('');
      setAdding(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-1">
      <select
        aria-label="Speaker"
        value={utterance.speaker_id ?? ''}
        onChange={(event) => onAssign(utterance, event.target.value || null)}
        className="min-h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <option value="">Unassigned</option>
        {speakers.map((speaker) => (
          <option key={speaker.id} value={speaker.id}>{speaker.name}</option>
        ))}
      </select>
      {adding ? (
        <>
          <input
            aria-label="New speaker name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Speaker name"
            className="min-h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
          <Button size="sm" onClick={createAndAssign} disabled={busy || !name.trim()}>Add</Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>+ New speaker</Button>
      )}
    </span>
  );
}

export default function TranscriptPanel({ token, asset, videoRef }) {
  const [open, setOpen] = useState(false);
  const [utterances, setUtterances] = useState(null);
  const [speakers, setSpeakers] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(null);
    Promise.all([
      mediaRequest(token, `${assetPath(asset.id)}/transcript?include_background=true`, { signal: controller.signal }),
      mediaRequest(token, '/speakers', { signal: controller.signal }),
    ])
      .then(([transcript, speakerList]) => {
        if (controller.signal.aborted) return;
        setUtterances(transcript.utterances);
        setSpeakers(speakerList.speakers);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError('Could not load the transcript.');
      });
    return () => controller.abort();
  }, [open, token, asset.id]);

  function seek(ms) {
    if (videoRef.current) videoRef.current.currentTime = ms / 1000;
  }

  async function assignSpeaker(utterance, speakerId) {
    const updated = await mediaRequest(token, `/utterances/${utterance.id}`, {
      method: 'PATCH',
      body: { speaker_id: speakerId },
    });
    setUtterances((current) => current.map((u) => (u.id === updated.id ? { ...u, ...updated } : u)));
  }

  async function toggleBackground(utterance) {
    const updated = await mediaRequest(token, `/utterances/${utterance.id}`, {
      method: 'PATCH',
      body: { is_background: !utterance.is_background },
    });
    setUtterances((current) => current.map((u) => (u.id === updated.id ? { ...u, ...updated } : u)));
  }

  return (
    <details className="mt-5 border-t border-border pt-3 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">Transcript</summary>
      {open && (
        <div className="mt-2">
          {error && <p role="alert" className="text-sm text-muted-foreground">{error}</p>}
          {!error && utterances === null && <p role="status" className="text-sm text-muted-foreground">Loading transcript…</p>}
          {utterances && (
            <ul className="space-y-3">
              {utterances.map((utterance) => (
                <li key={utterance.id} className={utterance.is_background ? 'opacity-50' : ''}>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => seek(utterance.start_ms)}
                      className="font-mono text-xs text-muted-foreground underline"
                    >
                      {formatTimestamp(utterance.start_ms)}
                    </button>
                    <SpeakerSelect
                      token={token}
                      utterance={utterance}
                      speakers={speakers}
                      onAssign={assignSpeaker}
                      onCreated={(speaker) => setSpeakers((current) => [...current, speaker])}
                    />
                    <button
                      type="button"
                      onClick={() => toggleBackground(utterance)}
                      className="text-xs"
                    >
                      {utterance.is_background ? 'Background' : 'Main voice'}
                    </button>
                  </div>
                  <p className="mt-1">{utterance.text}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </details>
  );
}
