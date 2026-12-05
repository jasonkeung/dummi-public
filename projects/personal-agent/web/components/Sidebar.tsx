import { useState, type FormEvent } from 'react';
import { Button } from '@jasonkeung/design-system/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@jasonkeung/design-system/dialog';
import { Input } from '@jasonkeung/design-system/input';
import { Box, Hash, LogOut, Menu, Plus } from 'lucide-react';
import type { Channel, Target } from '../../shared/domain.js';
import { errorMessage } from '../api.js';

interface NavigationProps {
  channels: Channel[];
  current: string;
  onChannel: (id: string) => void;
  targets: Target[];
  targetId: string;
  onTarget: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
  onSignOut?: () => void;
}

function Navigation({ channels, current, onChannel, targets, targetId, onTarget, onCreate, onSignOut }: NavigationProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onCreate(name.trim());
      setName('');
      setCreating(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <nav className="navigation" aria-label="Workspace navigation">
      <div className="navigation-heading">
        <h2>Channels</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="New channel" aria-expanded={creating} onClick={() => setCreating(!creating)}><Plus /></Button>
      </div>
      {creating && (
        <form className="editor-form" onSubmit={submit}>
          <Input className="w-full" aria-label="Channel name" value={name} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)} maxLength={100} />
          <Button type="submit" disabled={busy || !name.trim()}>Create channel</Button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      <ul>
        {channels.map(channel => (
          <li key={channel.id}>
            <Button className="navigation-item" variant="ghost" aria-current={current === channel.id ? 'page' : undefined} onClick={() => onChannel(channel.id)}>
              <Hash aria-hidden="true" /><span>{channel.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      <div className="navigation-heading target-heading"><h2>Targets</h2></div>
      <ul>
        {targets.map(target => (
          <li key={target.id}>
            <Button className="navigation-item target-item" variant="ghost" aria-pressed={targetId === target.id} disabled={!target.enabled} onClick={() => onTarget(target.id)}>
              <Box aria-hidden="true" />
              <span>{target.name}<small>{target.harness} · {target.adapter}</small></span>
            </Button>
          </li>
        ))}
      </ul>
      {onSignOut && (
        <Button type="button" className="navigation-item sign-out" variant="ghost" onClick={onSignOut}>
          <LogOut aria-hidden="true" /> Sign out
        </Button>
      )}
    </nav>
  );
}

export function Sidebar(props: NavigationProps) {
  return <aside className="sidebar"><Navigation {...props} /></aside>;
}

export function ChannelDrawer(props: NavigationProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog presentation="sheet" open={open} onOpenChange={setOpen}>
      <DialogTrigger className="mobile-menu" aria-label="Browse channels">
        <Menu size={20} aria-hidden="true" />
      </DialogTrigger>
      <DialogContent className="workspace-drawer">
        <DialogTitle>Personal Agent</DialogTitle>
        <Navigation
          {...props}
          onChannel={id => { props.onChannel(id); setOpen(false); }}
          onTarget={id => { props.onTarget(id); setOpen(false); }}
          onCreate={async name => { await props.onCreate(name); setOpen(false); }}
        />
      </DialogContent>
    </Dialog>
  );
}
