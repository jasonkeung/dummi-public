import { useEffect, useState } from 'react';
import { Camera, CircleCheck } from 'lucide-react';
import { Button } from '@jasonkeung/design-system/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from '@jasonkeung/design-system/alert-dialog';

const states = new Set(['connected', 'backing-up', 'preparing', 'ready']);
const bytesFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function bytes(value) {
  if (value >= 1e9) return `${bytesFormat.format(value / 1e9)} GB`;
  if (value >= 1e6) return `${bytesFormat.format(value / 1e6)} MB`;
  if (value >= 1e3) return `${bytesFormat.format(value / 1e3)} KB`;
  return `${value} B`;
}

function progress(camera) {
  return [
    camera.totalItems > 0 && `${camera.completedItems ?? 0} of ${camera.totalItems} items`,
    camera.totalBytes > 0 && `${bytes(camera.completedBytes ?? 0)} of ${bytes(camera.totalBytes)}`,
    Number.isFinite(camera.etaSeconds) && camera.etaSeconds > 0 && `~${Math.ceil(camera.etaSeconds / 60)} min left`,
  ].filter(Boolean).join(' · ');
}

function useCamera(bridge) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, refresh] = useState(0);

  useEffect(() => {
    let active = true;
    let timer;
    async function read() {
      try {
        const status = await bridge.getStatus();
        if (active) setSnapshot({ revision, camera: status &&
          typeof status.connectionId === 'string' && status.connectionId &&
          typeof status.name === 'string' && status.name && states.has(status.state) ? status : null });
      } catch {
        if (active) setSnapshot({ revision, camera: null });
      } finally {
        if (active) timer = setTimeout(read, 1500);
      }
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [bridge, revision]);

  return [snapshot?.camera, snapshot?.revision !== revision, () => refresh((value) => value + 1)];
}

export default function CameraBanner({ bridge }) {
  const [camera, refreshing, refresh] = useCamera(bridge);
  const [confirm, setConfirm] = useState(null);
  const [operation, setOperation] = useState(null);
  const [error, setError] = useState(null);
  const connectionId = camera?.connectionId;
  const ready = camera?.state === 'ready';
  const preparing = camera?.state === 'preparing';
  const canClear = camera && !ready && !preparing && Number.isFinite(camera.verifiedBytes) && camera.verifiedBytes > 0 &&
    typeof bridge.clearVerified === 'function';
  const confirmationOpen = canClear && confirm === connectionId;

  useEffect(() => {
    setConfirm(null);
  }, [connectionId]);

  async function act(action) {
    const id = connectionId;
    setConfirm(null);
    setError(null);
    setOperation({ id, action });
    try {
      await bridge[action](id);
    } catch {
      setError({ id, action });
    } finally {
      setOperation(null);
      refresh();
    }
  }

  if (!camera) return null;
  const busy = refreshing || Boolean(operation);
  const stage = ready ? `${camera.name} is ready to unplug`
    : preparing || (operation?.id === connectionId && operation.action === 'prepareToUnplug') ? `Preparing ${camera.name} to unplug…`
      : camera.state === 'backing-up' ? `Backing up ${camera.name}` : `${camera.name} is connected`;
  const Icon = ready ? CircleCheck : Camera;

  return (
    <>
      <section aria-label="Connected camera" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-card-foreground">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-(--accent-primary-hover)"><Icon aria-hidden="true" className="size-5" /></span>
          <div>
            <p role="status" className="font-semibold">{stage}</p>
            {camera.state === 'backing-up' && <p className="text-sm text-muted-foreground">{progress(camera)}</p>}
            {error?.id === connectionId && <p role="alert" className="text-sm text-destructive">
              {error.action === 'clearVerified' ? 'Could not free camera space. Try again.' : 'Keep the camera connected and try again.'}
            </p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!ready && !preparing && typeof bridge.prepareToUnplug === 'function' && (
            <Button variant="outline" onClick={() => act('prepareToUnplug')} disabled={busy}>Prepare to unplug</Button>
          )}
          {canClear && <Button variant="ghost" disabled={busy} onClick={() => setConfirm(connectionId)}>
            Free up {bytes(camera.verifiedBytes)} on camera
          </Button>}
        </div>
      </section>
      {confirmationOpen && (
        <AlertDialog defaultOpen container={document.getElementById('media-app')} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
          <AlertDialogContent initialFocus="#media-cancel-clear">
            <AlertDialogTitle>Free up space on {camera.name}?</AlertDialogTitle>
            <AlertDialogDescription>Only items that are safely backed up will be removed from this camera. They will stay in your library.</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel id="media-cancel-clear">Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => act('clearVerified')}>Free up space</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
