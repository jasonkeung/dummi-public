import { useEffect, useId, useRef, useState } from 'react';
import { Camera, KeyRound, LogOut } from 'lucide-react';
import { Checkbox } from '@jasonkeung/design-system/checkbox';
import { Field, FieldLabel } from '@jasonkeung/design-system/field';
import { Switch } from '@jasonkeung/design-system/switch';
import { toast } from '@jasonkeung/design-system/toast';
import { Card } from '@jasonkeung/design-system/card';
import { Button } from '@jasonkeung/design-system/button';
import { Input } from '@jasonkeung/design-system/input';
import { mediaRequest } from './api';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@jasonkeung/design-system/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from '@jasonkeung/design-system/alert-dialog';

const card = 'gap-0 p-5';
const scopes = [
  ['ingest:write', 'Back up from a Mac'],
  ['catalog:read', 'Read the library'],
  ['media:presign', 'Open and download media'],
];

function CameraSettings({ token, device, updateDevice }) {
  const [pending, setPending] = useState(null);
  const nameId = useId();
  const settingId = useId();

  async function change(checked) {
    setPending(checked);
    try {
      const updated = await mediaRequest(token, `/devices/${encodeURIComponent(device.id)}`, {
        method: 'PATCH', body: { auto_clear_verified: checked },
      });
      updateDevice(updated);
    } catch {
      toast.error(`Could not save settings for ${device.name}.`);
    } finally {
      setPending(null);
    }
  }

  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <label className="flex flex-1 cursor-pointer flex-wrap items-start gap-x-4 gap-y-2">
        <span className="min-w-0 flex-1">
          <span id={nameId} className="block font-semibold">{device.name}</span>
          <span id={settingId} className="block text-sm text-muted-foreground">Automatically free space on camera after items are safely backed up</span>
        </span>
        <Switch checked={pending ?? device.auto_clear_verified} disabled={pending !== null} onCheckedChange={change}
          aria-labelledby={`${settingId} ${nameId}`} className="mt-1" />
      </label>
    </li>
  );
}

function TokenSettings({ token }) {
  const [tokens, setTokens] = useState(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState(['ingest:write']);
  const [secret, setSecret] = useState(null);
  const [revoke, setRevoke] = useState(null);
  const [revokeError, setRevokeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameInputRef = useRef(null);
  const revokeButtonsRef = useRef(new Map());
  const pendingFocusIdRef = useRef(undefined);

  useEffect(() => {
    if (pendingFocusIdRef.current === undefined) return;
    const targetId = pendingFocusIdRef.current;
    pendingFocusIdRef.current = undefined;
    const target = targetId ? revokeButtonsRef.current.get(targetId) : nameInputRef.current;
    target?.focus();
  }, [tokens]);

  useEffect(() => {
    const controller = new AbortController();
    mediaRequest(token, '/tokens', { signal: controller.signal })
      .then(({ tokens: current }) => {
        if (!controller.signal.aborted) { setTokens(current); setError(false); }
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [token, retry]);

  function choose(scope) {
    setSelected((previous) => previous.includes(scope) ? previous.filter((value) => value !== scope) : [...previous, scope]);
  }

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { token: newSecret, ...entry } = await mediaRequest(token, '/tokens', {
        method: 'POST', body: { name: name.trim(), scopes: selected },
      });
      setTokens((previous) => [...previous, entry]);
      setSecret(newSecret);
      setName('');
    } catch {
      toast.error('Could not create a token. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setRevokeError(false);
    setBusy(true);
    try {
      await mediaRequest(token, `/tokens/${encodeURIComponent(revoke.id)}`, { method: 'DELETE' });
      const index = tokens.findIndex(({ id }) => id === revoke.id);
      const remaining = tokens.filter(({ id }) => id !== revoke.id);
      pendingFocusIdRef.current = remaining[Math.min(index, remaining.length - 1)]?.id ?? null;
      setTokens(remaining);
      setRevoke(null);
    } catch {
      setRevokeError(true);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success('Token copied.');
    } catch {
      toast.error('Could not copy. Select and copy the token instead.');
    }
  }

  return (
    <Card className={card} role="region" aria-labelledby="media-tokens-title">
      <h2 id="media-tokens-title" className="flex items-center gap-2 text-xl font-semibold"><KeyRound aria-hidden="true" className="size-5" /> Connection tokens</h2>
      <p className="mt-2 text-sm text-muted-foreground">Connect a Mac or another app without giving it your Google password.</p>
      {error ? <div className="mt-4" role="alert">
        <p>Could not load connection tokens.</p>
        <Button variant="outline" className="mt-2" onClick={() => setRetry((value) => value + 1)}>Try again</Button>
      </div> : !tokens ? <p className="mt-4 text-sm" role="status">Loading connections…</p> : (
        <>
          {tokens.length ? <ul className="mt-3 divide-y divide-border">
            {tokens.map((entry) => <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words font-medium">{entry.name}</p>
                <p className="text-sm text-muted-foreground">{entry.scopes.map((value) => scopes.find(([scope]) => scope === value)?.[1]).filter(Boolean).join(' · ')}</p>
              </div>
              <Button
                ref={(node) => {
                  if (node) revokeButtonsRef.current.set(entry.id, node);
                  else revokeButtonsRef.current.delete(entry.id);
                }}
                variant="ghost"
                size="sm"
                aria-label={`Revoke ${entry.name}`}
                onClick={() => { setRevokeError(false); setRevoke(entry); }}
              >Revoke</Button>
            </li>)}
          </ul> : <p className="mt-4 text-sm text-muted-foreground">No connections yet.</p>}
          <form onSubmit={create} className="mt-4 grid gap-3 border-t border-border pt-4">
            <Field name="connectionName" className="grid gap-1">
              <FieldLabel className="text-sm font-medium">Connection name</FieldLabel>
              <Input ref={nameInputRef} required value={name} maxLength={100} onValueChange={setName} placeholder="My Mac" />
            </Field>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <legend className="mb-1 font-medium">Allow this connection to</legend>
              {scopes.map(([scope, label]) => <label key={scope} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5">
                <Checkbox checked={selected.includes(scope)} onCheckedChange={() => choose(scope)} />
                {label}
              </label>)}
            </fieldset>
            <Button type="submit" className="justify-self-start" disabled={busy || !name.trim() || !selected.length}>Create token</Button>
          </form>
        </>
      )}
      {secret && (
        <Dialog defaultOpen container={document.getElementById('media-app')} closeOnOutsidePress={false} onOpenChange={(open) => { if (!open) setSecret(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogTitle>Your new connection token</DialogTitle>
            <DialogDescription>Copy it now and store it somewhere safe. It will not be shown again.</DialogDescription>
            <Input aria-label="New token" readOnly value={secret} autoComplete="off" spellCheck={false} />
            <DialogFooter>
              <DialogClose>Done</DialogClose>
              <Button onClick={copy}>Copy token</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {revoke && (
        <AlertDialog defaultOpen container={document.getElementById('media-app')} dismissible={!busy} onOpenChange={(open) => { if (!open) setRevoke(null); }}>
          <AlertDialogContent initialFocus="#media-cancel-revoke">
            <AlertDialogTitle>Revoke {revoke.name}?</AlertDialogTitle>
            <AlertDialogDescription>This connection will lose access to Media.</AlertDialogDescription>
            {revokeError && <p role="alert" className="text-sm text-destructive">Could not revoke the token. Try again.</p>}
            <AlertDialogFooter>
              <AlertDialogCancel id="media-cancel-revoke" disabled={busy}>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={busy} onClick={remove}>Revoke token</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Card>
  );
}

export default function MediaSettings({ token, bridge, devices, updateDevice, signOut }) {
  return (
    <div className="max-w-2xl space-y-5 pt-8 sm:pt-12">
      <div>
        <h1 className="font-(family-name:--font-display) text-5xl font-semibold tracking-tight uppercase sm:text-6xl">Settings</h1>
      </div>
      <Card className={card} role="region" aria-labelledby="media-devices-title">
        <h2 id="media-devices-title" className="flex items-center gap-2 text-xl font-semibold"><Camera aria-hidden="true" className="size-5" /> Your cameras</h2>
        {devices.length ? <ul className="mt-2 divide-y divide-border">
          {devices.map((device) => <CameraSettings key={device.id} token={token} device={device} updateDevice={updateDevice} />)}
        </ul> : <p className="mt-2 text-sm text-muted-foreground">No cameras have been added yet.</p>}
      </Card>
      <TokenSettings token={token} />
      <details className="rounded-xl border border-border bg-card p-5 text-card-foreground shadow-sm">
        <summary className="cursor-pointer font-semibold">Diagnostics</summary>
        <dl className="mt-3 space-y-2 text-sm text-muted-foreground">
          <div><dt className="inline font-medium">Mac bridge:</dt> <dd className="inline">{typeof bridge?.getStatus === 'function' ? 'Available' : 'Not detected'}</dd></div>
          {devices.map((device) => <div key={device.id} className="break-all"><dt className="inline font-medium">{device.name} ID:</dt> <dd className="inline">{device.id}</dd></div>)}
        </dl>
      </details>
      <Button variant="ghost" onClick={signOut}><LogOut aria-hidden="true" /> Sign out</Button>
    </div>
  );
}
