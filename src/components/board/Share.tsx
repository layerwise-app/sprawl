import { Dialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ask } from '~/board/sync';
import { config } from '~/config';
import { changeLink, getLinks, sendInvitation } from '~/lib/boards.functions';

type Links = Record<'look' | 'edit', string | null>;
type Viewer = { id: string; name: string; email: string; emailVerified: boolean } | null;

export function DialogFrame({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className='veil' />
        <Dialog.Content className='dialog' aria-describedby={undefined}>
          <Dialog.Title asChild>
            <h2>{title}</h2>
          </Dialog.Title>
          {children}
          <Dialog.Close className='word close'>Close</Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Share({ boardId, viewer, isOwner, onClose }: { boardId: string; viewer: Viewer; isOwner: boolean; onClose: () => void }) {
  if (!viewer)
    return (
      <DialogFrame title='Share this board' onClose={onClose}>
        <p>
          Sharing needs an account, so that you can turn links off again. Your boards in this browser come along. People you share with don’t need
          one.
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link to='/sign-up' className='word solid'>
            Create an account
          </Link>
          <Link to='/sign-in' className='word lined'>
            Sign in
          </Link>
        </div>
      </DialogFrame>
    );
  if (!isOwner)
    return (
      <DialogFrame title='Share this board' onClose={onClose}>
        <p>Only the board’s owner can make and turn off links. You can send the link you came in with.</p>
      </DialogFrame>
    );
  return <OwnerShare boardId={boardId} viewer={viewer} onClose={onClose} />;
}

function OwnerShare({ boardId, viewer, onClose }: { boardId: string; viewer: NonNullable<Viewer>; onClose: () => void }) {
  const [links, setLinks] = useState<Links | null>(null);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'look' | 'edit'>('edit');

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem('');
    setDone('');
    try {
      await work();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void run(async () => setLinks(await ask(getLinks({ data: { board: boardId } }))));
  }, [boardId]);

  const change = (which: 'look' | 'edit', to: 'on' | 'off' | 'new') =>
    run(async () => {
      setLinks(await ask(changeLink({ data: { board: boardId, role: which, to } })));
      setDone(to === 'off' ? 'The link is off. It no longer opens the board.' : to === 'new' ? 'The old link stopped working. Here’s a new one.' : '');
    });

  const row = (which: 'look' | 'edit', name: string, about: string) => {
    const token = links?.[which];
    const address = token ? `${window.location.origin}/s/${token}` : '';
    return (
      <div className='link-row'>
        <div>
          <h3>{name}</h3>
          {token ? (
            <span>
              <button type='button' className='word' disabled={busy} onClick={() => change(which, 'new')}>
                Replace
              </button>
              <button type='button' className='word red' disabled={busy} onClick={() => change(which, 'off')}>
                Turn off
              </button>
            </span>
          ) : (
            <button type='button' className='word lined' disabled={busy || !links} onClick={() => change(which, 'on')}>
              Turn on
            </button>
          )}
        </div>
        <p>{about}</p>
        {token && (
          <div>
            <input className='input address' readOnly value={address} aria-label={name} onFocus={(e) => e.target.select()} />
            <button
              type='button'
              className='word solid'
              onClick={() =>
                void navigator.clipboard.writeText(address).then(
                  () => setDone('Link copied.'),
                  () => setProblem('The link couldn’t be copied. Select it and copy it by hand.')
                )
              }
            >
              Copy
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <DialogFrame title='Share this board' onClose={onClose}>
      <p>Anyone with a link can open the board without an account.</p>
      {row('edit', 'Link to edit', 'People draw, write, and move things. They give a name first.')}
      {row('look', 'Link to look', 'People see the board and can walk through it. They can’t change anything.')}
      {config.parts.invitations && (
        <div className='link-row'>
          <h3>Invite by email</h3>
          {viewer.emailVerified ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const sent = await ask(sendInvitation({ data: { board: boardId, email, role } }));
                  setDone(`Invitation sent to ${sent.email}.`);
                  setEmail('');
                  setLinks(await ask(getLinks({ data: { board: boardId } })));
                });
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                <input className='input address' type='email' required placeholder='name@example.com' aria-label='Email address' value={email} onChange={(e) => setEmail(e.target.value)} />
                <select className='input' style={{ width: 118 }} aria-label='What they can do' value={role} onChange={(e) => setRole(e.target.value as 'look' | 'edit')}>
                  <option value='edit'>Can edit</option>
                  <option value='look'>Can look</option>
                </select>
                <button type='submit' className='word solid' style={{ minHeight: 44 }} disabled={busy}>
                  Send
                </button>
              </div>
            </form>
          ) : (
            <p style={{ marginTop: 6 }}>
              <Link to='/confirm-email' className='word lined' style={{ marginTop: 8 }}>
                Confirm your email address
              </Link>
            </p>
          )}
        </div>
      )}
      <div role='status'>
        {problem && <p className='wrong'>{problem}</p>}
        {done && <p style={{ margin: 0, color: 'var(--ink-green)' }}>{done}</p>}
        {!links && !problem && <p style={{ margin: 0 }}>Loading links</p>}
      </div>
    </DialogFrame>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Pick a marker', '1 2 3 4'],
  ['Select, pen, eraser, spray', 'V P E S'],
  ['Text, box, arrow, frame, magnet', 'T B A F M'],
  ['Go through everything', 'Tab'],
  ['Write on a thing', 'Enter'],
  ['Add a branch, while writing', 'Tab'],
  ['Add the next branch, while writing', 'Enter'],
  ['Move a thing', 'Arrow keys'],
  ['Join 2 things', 'J, Tab, Enter'],
  ['Cross out', 'X'],
  ['Erase', 'Delete'],
  ['Undo, redo', 'Ctrl Z, Ctrl Shift Z'],
  ['Zoom, 100%, everything', '+ −, 0, 9'],
  ['Move the view', 'Space and drag'],
  ['Tidy, or put the mess back', 'Shift T'],
  ['Open the outline', 'Shift O']
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <DialogFrame title='Keyboard shortcuts' onClose={onClose}>
      <p>On a Mac, use Command instead of Ctrl.</p>
      <dl className='shortcuts'>
        {SHORTCUTS.map(([what, keys]) => (
          <div key={what} style={{ display: 'contents' }}>
            <dt>{what}</dt>
            <dd>{keys}</dd>
          </div>
        ))}
      </dl>
    </DialogFrame>
  );
}

export function NamePrompt({ title, onDone }: { title: string; onDone: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Overlay className='veil' />
        <Dialog.Content className='dialog' aria-describedby={undefined} onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
          <Dialog.Title asChild>
            <h2>You’re invited to “{title}”</h2>
          </Dialog.Title>
          <p>Others on the board see this name next to your marker.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) onDone(name.trim().slice(0, 40));
            }}
            style={{ display: 'grid', gap: 14 }}
          >
            <label className='field'>
              <span>Your name</span>
              <input className='input' autoComplete='given-name' required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type='submit' className='word solid' style={{ minHeight: 44 }}>
              Start drawing
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
