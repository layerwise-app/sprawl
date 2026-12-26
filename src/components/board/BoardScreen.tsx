import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { DropdownMenu } from 'radix-ui';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { App, type AppState, type Tool } from '~/board/app';
import { readFile } from '~/board/file';
import { adopt, docFrom, isOn, letGo, makeBoard, makeFromFile, newsOfMove, onMoved, placeOfBoard, snapshot, store } from '~/board/library';
import { cleanPhoto, keepLocally, photoBlob } from '~/board/photos';
import type { BoardRecord } from '~/board/shelf';
import { Closed, Sync, type Status } from '~/board/sync';
import { META_ID, type Size, type TidyKind } from '~/board/types';
import { config, type Ink } from '~/config';
import { useSession } from '~/lib/auth-client';
import type { ShareSearch } from '~/lib/back-to-share';
import type { Person } from '~/server/boards.server';
import { Outline, useRevision } from './Outline';
import { saveAs, type Format } from './save';
import { NamePrompt, Share, Shortcuts } from './Share';
import { Eraser, Magnets, Marker, Spray } from './Supplies';

const INKS = ['black', 'blue', 'red', 'green'] as const satisfies Ink[];

type Props = {
  /** Finds the board. Runs in the browser. */
  open: (userId: string | null) => Promise<BoardRecord>;
  /** Changes when another board should open. */
  name: string;
  /** The heading for search engines and screen readers. */
  heading: string;
  /** Shown below the board on public pages. */
  wall?: React.ReactNode;
  /** Puts a sample or the first board back the way it came. */
  startOver?: () => BoardRecord;
};

/** A message on the board, with a way on where there is one. */
type Notice = string | { text: string; to: string; go: string };

type Ready = { app: App; record: BoardRecord; sync: Sync | null };

export function BoardScreen({ open, name, heading, wall, startOver }: Props) {
  const session = useSession();
  const viewer = session.data?.user ?? null;
  const userId = viewer?.id ?? null;
  const { share: wanted } = useSearch({ strict: false }) as ShareSearch;
  const [record, setRecord] = useState<BoardRecord | null>(null);
  const [news, setNews] = useState<Notice>('');
  const [problem, setProblem] = useState<{ text: string; closed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (session.isPending) return;
    let current = true;
    setRecord(null);
    setProblem(null);
    const isPublic = Boolean(startOver);
    void (async () => {
      const found = await open(userId);
      const moved = isPublic && !wanted ? await newsOfMove(name, userId) : null;
      if (!current) return;
      setNews(
        !moved
          ? ''
          : moved.signedIn
            ? { text: 'This board is in your account now.', to: `/b/${moved.to}`, go: 'Open it at its own address' }
            : { text: 'The board you drew here is in your account.', to: '/sign-in', go: 'Sign in to open it' }
      );
      setRecord(found);
    })().catch(
      (error: unknown) =>
        current &&
        setProblem({
          text: error instanceof Error ? error.message : 'The board couldn’t be opened.',
          closed: error instanceof Closed
        })
    );
    return () => {
      current = false;
    };
    // `name` stands for `open`, which is a new function on every render.
  }, [name, userId, session.isPending, attempt]);

  if (record)
    return (
      <Board
        key={`${record.id}-${attempt}-${record.home}`}
        record={record}
        viewer={viewer}
        wall={wall}
        heading={heading}
        onRecord={(next) => {
          setRecord(next);
          setAttempt((n) => n + 1);
        }}
        onReopen={() => setAttempt((n) => n + 1)}
        startOver={
          startOver &&
          (() => {
            void letGo(name);
            return startOver();
          })
        }
        onClosed={() => void letGo(name)}
        news={news}
        wanted={wanted}
      />
    );
  return (
    <div className='board-page'>
      <main className='enamel'>
        {problem ? (
          <div className='board-note' role='alert'>
            <h1>{problem.closed ? 'This board can’t be opened' : 'The board didn’t load'}</h1>
            <p>{problem.text}</p>
            <div>
              {!problem.closed && (
                <button type='button' className='word solid' onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              )}
              {problem.closed && !viewer && (
                <Link to='/sign-in' className='word solid'>
                  Sign in
                </Link>
              )}
              <Link to='/boards' className='word lined'>
                Your boards
              </Link>
            </div>
          </div>
        ) : (
          <>
            <h1 className='sr-only'>{heading}</h1>
            <p className='board-note quiet'>Getting the board ready</p>
          </>
        )}
      </main>
      <div className='rail' />
      {wall}
    </div>
  );
}

type Viewer = NonNullable<ReturnType<typeof useSession>['data']>['user'] | null;

function Board({
  record,
  viewer,
  wall,
  heading,
  onRecord,
  onReopen,
  onClosed,
  startOver,
  news,
  wanted
}: {
  record: BoardRecord;
  viewer: Viewer;
  wall?: React.ReactNode;
  heading: string;
  onRecord: (next: BoardRecord) => void;
  /** Something else changed where this board is kept. */
  onReopen: () => void;
  onClosed: () => void;
  news: Notice;
  /** Someone pressed Share before the board got here. */
  wanted: ShareSearch['share'];
  startOver?: () => BoardRecord;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [status, setStatus] = useState<Status>('saved');
  const [closed, setClosed] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [notice, setNotice] = useState<Notice>(news);
  const [justMoved, setJustMoved] = useState(false);
  const sharing = useRef(false);
  const navigate = useNavigate();
  const [role, setRole] = useState(record.role);
  const [outline, setOutline] = useState(false);
  const [dialog, setDialog] = useState<'share' | 'keys' | null>(null);
  const [named, setNamed] = useState(
    record.home !== 'link' || record.role === 'look' || Boolean(record.me.name)
  );

  useEffect(() => {
    const doc = docFrom(record);
    if (record.home === 'link' && !record.me.name) doc.canEdit = false;
    const app = new App(canvas.current!, doc);
    app.field = field.current;
    app.problem = setNotice;
    // People who sign in are called by their account's name.
    if (viewer && record.home === 'account') record.me.name = viewer.name;
    const sync = record.home === 'here' ? null : new Sync(doc, record, {
      status: (next, message) => {
        setStatus(next);
        if (next !== 'closed') return;
        setClosed(message ?? '');
        onClosed();
      },
      people: (list) => {
        setPeople(list);
        app.setPeers(list);
      },
      role: (next) => {
        doc.canEdit = next !== 'look';
        setRole(next);
      },
      problem: setNotice,
      trail: () => app.trail
    });
    app.view.photoAddress = async (src) => {
      if (src.startsWith('/'))
        return window.innerWidth * window.devicePixelRatio < 900 ? src.replace('.webp', '-480.webp') : src;
      const blob = await photoBlob(src, () => sync?.headers() ?? {});
      return blob ? URL.createObjectURL(blob) : null;
    };
    app.keepPhoto = async (file) => {
      if (record.home === 'link' && !viewer) throw new Error('Sign in to pin photos to a shared board.');
      const { blob, w, h } = await cleanPhoto(file);
      return { src: await keepLocally(blob), w, h };
    };
    const all = app.view.contentBounds();
    if (all) {
      const small = app.view.width < 600;
      app.view.setCamera(
        app.view.fit(all, small ? 12 : 44, 1.15, { top: small ? 52 : 44, bottom: doc.live().some((i) => i.ex) ? 118 : 56 })
      );
      // On a phone, start close enough to read.
      if (small && app.view.camera.z < 0.42)
        app.view.setCamera({ z: 0.42, x: all.x - 14, y: all.y - 64 / 0.42 });
    }
    app.remember();
    app.setTool(doc.canEdit ? 'pen' : 'select');

    let timer = 0;
    let saving = false;
    let again = false;
    const save = async () => {
      clearTimeout(timer);
      timer = 0;
      if (saving) {
        again = true;
        return;
      }
      saving = true;
      try {
        await store(doc, record);
      } catch {
        if (record.home === 'here') setNotice('This browser isn’t keeping your changes. Export the board to save it.');
      }
      saving = false;
      if (again) {
        again = false;
        void save();
      }
    };
    const stop = doc.subscribe((ids, mine) => {
      if (mine) {
        record.touched = true;
        app.rememberOwn(ids);
      }
      if (!record.touched) return;
      // Writing and other people's changes come in a stream; everything else is kept at once.
      if (mine && !app.state.editing) void save();
      else if (!timer) timer = window.setTimeout(save, 400);
    });
    const leave = () => {
      if (!timer && !again) return;
      clearTimeout(timer);
      timer = 0;
      again = false;
      // Not after a save that is still running: there may be no later.
      void store(doc, record).catch(() => {});
    };
    const stopHearing = onMoved(record, () => {
      if (!sharing.current) onReopen();
    });
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', leave);
    if (sync) {
      sync.signedIn = Boolean(viewer);
      if (record.home !== 'link' || record.role === 'look' || record.me.name) sync.start();
      void store(doc, record).catch(() => {});
    }
    setReady({ app, record, sync });
    return () => {
      stop();
      stopHearing();
      leave();
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', leave);
      sync?.stop();
      app.destroy();
      setReady(null);
    };
    // The parent remounts this component for another board.
  }, []);

  const app = ready?.app;
  const share = useCallback(async () => {
    if (!app || sharing.current) return;
    if (record.home !== 'here') {
      setDialog('share');
      return;
    }
    if (!viewer) {
      try {
        if (record.touched) await store(app.doc, record);
      } catch {
        // Signing up would leave the board behind.
        setNotice('This browser isn’t keeping your changes, so the board can’t be shared from here. Save it as a board file first.');
        return;
      }
      await navigate({ to: '/sign-up', search: { board: placeOfBoard(record) } });
      return;
    }
    // Links need a board in the account: move it, and open the panel there.
    sharing.current = true;
    app.say('Getting the board ready to share');
    try {
      const moved = await adopt(record, viewer.id, () => {
        snapshot(app.doc, record);
        app.doc.canEdit = false;
      });
      await navigate({ to: '/b/$id', params: { id: moved.id }, search: { share: 'moved' }, replace: Boolean(wanted) });
      if (moved.id === record.id) onRecord(moved);
    } catch (error) {
      app.doc.canEdit = true;
      setNotice(`This board can’t be shared yet. ${error instanceof Error ? error.message : 'It couldn’t be saved to your account.'}`);
      if (wanted) await navigate({ to: '.', search: {}, replace: true });
    } finally {
      sharing.current = false;
    }
  }, [app, viewer, record, onRecord, navigate, wanted]);

  // Back from signing up, or at the board's new address: finish what Share began.
  useEffect(() => {
    if (!app || !wanted) return;
    if (viewer && record.home === 'here') {
      void share();
      return;
    }
    if (viewer) {
      setJustMoved(wanted === 'moved');
      setDialog('share');
    }
    void navigate({ to: '.', search: {}, replace: true });
  }, [app, wanted]);

  // Copy, cut, paste, undo, and files dropped on the board.
  useEffect(() => {
    if (!app) return;
    const inField = (e: Event) => {
      const t = e.target as HTMLElement;
      return t !== field.current && (t.closest('input, textarea, select, [role="dialog"]') !== null);
    };
    const copy = (e: ClipboardEvent) => {
      if (inField(e) || app.state.editing || !app.state.selection.size || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('application/x-sprawl', JSON.stringify(app.copied()));
      e.clipboardData.setData('text/plain', app.copyText());
      app.say('Copied');
      if (e.type === 'cut') app.remove();
    };
    const paste = (e: ClipboardEvent) => {
      if (inField(e) || !e.clipboardData) return;
      if (app.state.editing && !e.clipboardData.files.length) return;
      if (app.pasteFrom(e.clipboardData)) e.preventDefault();
    };
    const key = (e: KeyboardEvent) => {
      const command = e.metaKey || e.ctrlKey;
      if (app.state.walk) {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key) && !(e.target as HTMLElement).closest('button')) app.goTo(app.state.walk.at + 1);
        else if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)) app.goTo(app.state.walk.at + 1);
        else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) app.goTo(app.state.walk.at - 1);
        else if (e.key === 'Escape') app.endWalk();
        else return;
        e.preventDefault();
        return;
      }
      if (command && e.key.toLowerCase() === 'z') {
        const t = e.target as HTMLElement;
        if (t.closest('[role="dialog"], .board-title')) return;
        e.preventDefault();
        if (e.shiftKey) app.redo();
        else app.undo();
        return;
      }
      if (command && e.key.toLowerCase() === 'y' && !inField(e)) {
        e.preventDefault();
        app.redo();
        return;
      }
      if (inField(e) || app.state.editing || command) return;
      if (e.shiftKey && e.key === 'T' && isOn('tidy')) {
        e.preventDefault();
        if ((app.doc.meta?.tidy?.t ?? 0) > 0) app.untidy();
        else app.tidy('map');
      } else if (e.shiftKey && e.key === 'O' && isOn('outline')) {
        e.preventDefault();
        setOutline((on) => !on);
      } else if (e.key === '?') {
        e.preventDefault();
        setDialog('keys');
      } else if (/^[a-z0-9+=-]$/.test(e.key) && !(e.target as HTMLElement).closest('[role="menu"]')) {
        // Tool keys work wherever the focus was left, such as on a button.
        app.key(e);
      }
    };
    // The board shows its focus ring only to people who use the keyboard.
    const ring = (e: Event) => {
      if (e.type === 'pointerdown') app.canvas.classList.remove('by-key');
      else if ((e as KeyboardEvent).key === 'Tab') app.canvas.classList.add('by-key');
    };
    document.addEventListener('copy', copy);
    document.addEventListener('cut', copy);
    document.addEventListener('paste', paste);
    window.addEventListener('keydown', key);
    window.addEventListener('keydown', ring, true);
    window.addEventListener('pointerdown', ring, true);
    return () => {
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', copy);
      document.removeEventListener('paste', paste);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keydown', ring, true);
      window.removeEventListener('pointerdown', ring, true);
    };
  }, [app]);

  useEffect(() => {
    // A message with a link stays until it's used or closed.
    if (!notice || typeof notice !== 'string') return;
    const timer = window.setTimeout(() => setNotice(''), 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  return (
    <div className='board-page' data-outline={outline || undefined}>
      {app && <Walking app={app} />}
      <main
        className='enamel'
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files') || !app?.doc.canEdit) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
        }}
        onDrop={(e) => {
          setDropping(false);
          if (!app || !e.dataTransfer.files.length) return;
          e.preventDefault();
          const r = canvas.current!.getBoundingClientRect();
          void app.pin([...e.dataTransfer.files], app.view.toBoard({ x: e.clientX - r.left, y: e.clientY - r.top }));
        }}
      >
        <h1 className='sr-only'>{heading}</h1>
        <canvas
          ref={canvas}
          tabIndex={0}
          role='application'
          aria-label={`Board: ${record.title}. Press Tab to go through everything on it, or Shift O for the outline.`}
        />
        <textarea
          ref={field}
          className='board-field'
          aria-label='Write on the board'
          tabIndex={-1}
          autoCapitalize='sentences'
          onInput={(e) => app?.typed(e.currentTarget.value)}
          onKeyDown={(e) => app?.fieldKey(e)}
          onSelect={() => app?.view.paint()}
          onBlur={() => app?.state.editing && setTimeout(() => {
            if (document.activeElement !== field.current && app.state.editing) app.stopEditing();
          }, 0)}
        />
        {app && (
          <>
            <Top
              app={app}
              record={record}
              status={status}
              people={people}
              role={role}
              viewer={viewer}
              outline={outline}
              setOutline={setOutline}
              onShare={share}
              onKeys={() => setDialog('keys')}
              setNotice={setNotice}
              onStartOver={startOver && (() => onRecord(startOver()))}
              headers={() => ready.sync?.headers() ?? {}}
            />
            <Docked app={app} openOutline={() => setOutline(true)} />
            {outline && <Outline app={app} onClose={() => { setOutline(false); canvas.current?.focus(); }} />}
            <EmptyHint app={app} />
            <Announcer app={app} />
          </>
        )}
        {notice && (
          <div className='notice' role='alert'>
            {typeof notice === 'string' ? (
              notice
            ) : (
              <span>
                {notice.text}{' '}
                <Link to={notice.to} className='go'>
                  {notice.go}
                </Link>
              </span>
            )}
            <button type='button' className='word' onClick={() => setNotice('')}>
              Close
            </button>
          </div>
        )}
        {dropping && <div className='drop-here'>Drop photos on the board</div>}
        {closed && (
          <div className='board-note' role='alert' style={{ zIndex: 8 }}>
            <h1>This board is closed to you now</h1>
            <p>{closed}</p>
            <div>
              <Link to='/boards' className='word solid'>
                Your boards
              </Link>
            </div>
          </div>
        )}
      </main>
      {app && !closed ? <Rail app={app} pickPhoto={() => picker.current?.click()} /> : <div className='rail' />}
      {wall}
      <input
        ref={picker}
        type='file'
        accept='image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic'
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void app?.pin([...e.target.files]);
          e.target.value = '';
        }}
      />
      {dialog === 'share' && (
        <Share
          boardId={record.id}
          viewer={viewer}
          isOwner={record.home === 'account'}
          movedTitle={justMoved ? record.title : undefined}
          onClose={() => {
            setDialog(null);
            setJustMoved(false);
          }}
        />
      )}
      {dialog === 'keys' && <Shortcuts onClose={() => setDialog(null)} />}
      {!named && ready && (
        <NamePrompt
          title={record.title}
          onDone={(given) => {
            record.me.name = given;
            ready.app.doc.canEdit = record.role !== 'look';
            ready.app.setTool('pen');
            ready.sync?.start();
            setNamed(true);
            void store(ready.app.doc, record).catch(() => {});
          }}
        />
      )}
    </div>
  );
}

const useApp = (app: App): AppState => useSyncExternalStore(app.subscribe, app.snapshot, app.snapshot);

function Walking({ app }: { app: App }) {
  const { walk } = useApp(app);
  useEffect(() => {
    const page = document.querySelector('.board-page');
    page?.classList.toggle('is-walking', Boolean(walk));
  }, [Boolean(walk)]);
  return null;
}

function Announcer({ app }: { app: App }) {
  const { say } = useApp(app);
  return (
    <div className='sr-only' role='status' aria-live='polite'>
      {say}
    </div>
  );
}

function EmptyHint({ app }: { app: App }) {
  useRevision(app);
  const state = useApp(app);
  const empty = !app.doc.live().length;
  if (!empty || state.editing) return null;
  return (
    <p className='board-note quiet'>
      {app.doc.canEdit ? 'Draw anywhere, or press Enter to write.' : 'Nothing is on this board yet.'}
    </p>
  );
}

function Top({
  app,
  record,
  status,
  people,
  role,
  viewer,
  outline,
  setOutline,
  onShare,
  onKeys,
  setNotice,
  onStartOver,
  headers
}: {
  app: App;
  record: BoardRecord;
  status: Status;
  people: Person[];
  role: BoardRecord['role'];
  viewer: Viewer;
  outline: boolean;
  setOutline: (on: boolean) => void;
  onShare: () => void;
  onKeys: () => void;
  setNotice: (text: string) => void;
  onStartOver?: () => void;
  headers: () => Record<string, string>;
}) {
  useRevision(app);
  const state = useApp(app);
  const navigate = useNavigate();
  const opener = useRef<HTMLInputElement>(null);
  const { doc } = app;
  const tidied = (doc.meta?.tidy?.t ?? 0) > 0;
  const canEdit = doc.canEdit;
  const saved =
    record.home === 'here'
      ? record.touched
        ? 'Saved in this browser'
        : 'Draw on it. It’s yours.'
      : status === 'offline'
        ? 'No connection. Your work is safe here.'
        : status === 'saving'
          ? 'Saving'
          : role === 'look'
            ? 'You can look, not change'
            : record.home === 'account'
              ? 'Saved in your account'
              : 'Saved';
  const save = (format: Format) => {
    saveAs(app, format, headers).then(
      (text) => app.say(text),
      (error: unknown) => setNotice(error instanceof Error ? error.message : 'The file couldn’t be made.')
    );
  };
  const go = async (work: Promise<BoardRecord>) => {
    try {
      const made = await work;
      await navigate({ to: placeOfBoard(made) });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The board couldn’t be made.');
    }
  };
  return (
    <>
      <div className='corner left'>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className='word brand-word' aria-label={`${config.name} menu`}>
            <img src='/logo.svg' width={22} height={22} alt='' />
            {config.name}
            <svg width='9' height='6' viewBox='0 0 9 6' aria-hidden='true'>
              <path d='M1 1 L4.5 4.6 L8 1' fill='none' stroke='currentColor' strokeWidth='1.7' />
            </svg>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className='menu' align='start' sideOffset={4} collisionPadding={8}>
              <DropdownMenu.Item asChild>
                <Link to='/boards'>Your boards</Link>
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => void go(makeBoard('Untitled board', [], viewer?.id))}>New board</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => opener.current?.click()}>Open a board file</DropdownMenu.Item>
              {onStartOver && record.touched && <DropdownMenu.Item onSelect={onStartOver}>Start this board over</DropdownMenu.Item>}
              <hr />
              <div className='narrow-only'>
                {isOn('outline') && <DropdownMenu.Item onSelect={() => setOutline(true)}>Outline</DropdownMenu.Item>}
                {isOn('walkThrough') && <DropdownMenu.Item onSelect={() => app.startWalk()}>Walk through</DropdownMenu.Item>}
                {isOn('sharing') && <DropdownMenu.Item onSelect={onShare}>Share</DropdownMenu.Item>}
                <DropdownMenu.Item disabled={!state.canRedo} onSelect={() => app.redo()}>
                  Redo
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => app.fitAll()}>See everything</DropdownMenu.Item>
                <hr />
              </div>
              <div className='label'>{state.selection.size > 1 ? 'Save the selection as' : 'Save a copy as'}</div>
              <DropdownMenu.Item onSelect={() => save('png')}>PNG picture</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => save('svg')}>SVG drawing</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => save('pdf')}>PDF</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => save('outline')}>Outline text</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => save('file')}>Board file, to open again</DropdownMenu.Item>
              <hr />
              {canEdit && (
                <DropdownMenu.Item
                  onSelect={() => {
                    const n = app.cleanSmudges();
                    app.say(n ? `${n} smudges cleared` : 'The board has no smudges');
                  }}
                >
                  Spray the whole board clean
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item onSelect={onKeys}>
                Keyboard shortcuts <span>?</span>
              </DropdownMenu.Item>
              {isOn('accounts') &&
                (viewer ? (
                  <DropdownMenu.Item asChild>
                    <Link to='/boards' hash='account'>
                      Account
                    </Link>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item asChild>
                    <Link to='/sign-in'>Sign in</Link>
                  </DropdownMenu.Item>
                ))}
              <hr />
              <DropdownMenu.Item asChild>
                <a href='https://layerwise.app' target='_blank' rel='noopener noreferrer'>
                  Powered by Layerwise
                </a>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <input
          className='board-title'
          aria-label='Board name'
          maxLength={80}
          readOnly={!canEdit}
          defaultValue={doc.title}
          key={doc.title}
          onBlur={(e) => {
            const text = e.target.value.trim();
            if (text && text !== doc.title) doc.set(META_ID, { text });
            else e.target.value = doc.title;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              if (e.key === 'Escape') e.currentTarget.value = doc.title;
              app.canvas.focus();
            }
          }}
        />
        <span className='board-status' role='status'>
          {saved}
        </span>
      </div>
      <div className='corner right'>
        {people.length > 0 && (
          <div className='people' title={people.map((p) => p.name).join(', ')}>
            {people.slice(0, 3).map((p) => (
              <span key={p.id} style={{ '--who': `var(--ink-${p.ink})` } as React.CSSProperties}>
                {p.name}
              </span>
            ))}
            {people.length > 3 && `and ${people.length - 3} more`}
          </div>
        )}
        {isOn('outline') && (
          <button type='button' className='word roomy' aria-pressed={outline} onClick={() => setOutline(!outline)}>
            Outline
          </button>
        )}
        {isOn('walkThrough') && (
          <button type='button' className='word roomy' onClick={() => app.startWalk()}>
            Walk through
          </button>
        )}
        {isOn('sharing') && (
          <button type='button' className='word roomy' onClick={onShare}>
            Share
          </button>
        )}
        {canEdit && (
          <button type='button' className='word narrow-only' disabled={!state.canUndo} onClick={() => app.undo()}>
            Undo
          </button>
        )}
        {isOn('tidy') && canEdit && (
          <button
            type='button'
            className='word solid'
            style={{ marginLeft: 6 }}
            disabled={state.tidying}
            onClick={() => (tidied && state.selection.size < 2 ? app.untidy() : app.tidy(doc.meta?.tidy?.kind ?? 'map'))}
          >
            {tidied && state.selection.size < 2 ? (
              <>
                <span className='roomy'>Put the mess back</span>
                <span className='narrow-only'>Mess</span>
              </>
            ) : state.selection.size > 1 ? (
              <>
                Tidy<span className='wide-only' style={{ marginLeft: -2 }}>these {state.selection.size}</span>
              </>
            ) : (
              'Tidy'
            )}
          </button>
        )}
      </div>
      <input
        ref={opener}
        type='file'
        accept='.json,application/json'
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          void go(file.text().then((text) => makeFromFile(readFile(text), viewer?.id)));
        }}
      />
    </>
  );
}

const KINDS: [TidyKind, string][] = [
  ['map', 'Map'],
  ['columns', 'Columns'],
  ['timeline', 'Timeline']
];

function Docked({ app, openOutline }: { app: App; openOutline: () => void }) {
  useRevision(app);
  const state = useApp(app);
  const { doc } = app;
  const tidy = doc.meta?.tidy;
  const slider = useRef<HTMLInputElement>(null);
  const settle = useRef(0);
  useEffect(() => {
    // React's onChange follows every step; this is the moment of letting go.
    const input = slider.current;
    if (!input) return;
    // Arrow keys let go after every step, so wait for the last one.
    const done = () => {
      clearTimeout(settle.current);
      settle.current = window.setTimeout(() => app.slideEnd(), 160);
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  });
  const examples = doc.live().filter((i) => i.ex);
  if (!doc.canEdit) return null;
  const chosen = [...state.selection].map((id) => doc.get(id)).filter((i) => i !== undefined);
  const notes = chosen.filter((i) => i.kind === 'note');
  const showSelection = chosen.length > 0 && !state.tidying && state.tidyT === null;
  const one = chosen.length === 1 ? chosen[0]! : null;
  return (
    <div className='dock'>
      {showSelection && (
        <div className='strip' role='toolbar' aria-label='What’s selected'>
          {(notes.length > 0 || chosen.some((i) => i.kind === 'ink')) && (
            <>
              {(['s', 'm', 'l', 'xl'] as Size[]).map((size) => (
                <button
                  key={size}
                  type='button'
                  className='word'
                  aria-label={`Size ${size.toUpperCase()}`}
                  aria-pressed={chosen.every((i) => i.size === size)}
                  onClick={() => app.setSize(size)}
                >
                  {size.toUpperCase()}
                </button>
              ))}
              <span className='bar' />
            </>
          )}
          {notes.length > 0 && (
            <>
              {(
                [
                  ['none', 'Plain'],
                  ['box', 'Box'],
                  ['oval', 'Circle']
                ] as const
              ).map(([shape, label]) => (
                <button
                  key={shape}
                  type='button'
                  className='word'
                  aria-pressed={notes.every((i) => (i.shape ?? 'none') === shape)}
                  onClick={() => app.setShape(shape)}
                >
                  {label}
                </button>
              ))}
              <span className='bar' />
              <button type='button' className='word' aria-pressed={notes.every((i) => i.struck)} onClick={() => app.crossOut()}>
                Cross out
              </button>
            </>
          )}
          {one && one.kind !== 'arrow' && one.kind !== 'magnet' && (
            <button type='button' className='word' onClick={() => app.edit(one.id)}>
              {one.kind === 'photo' || one.kind === 'ink' ? 'Describe' : 'Write'}
            </button>
          )}
          <button type='button' className='word red' onClick={() => app.remove()}>
            Erase
          </button>
        </div>
      )}
      {tidy && !showSelection && (
        <div className='strip' role='group' aria-label='Tidy'>
          <p>Sorted by rules, not AI. Close and joined things stay together.</p>
          <label className='slider'>
            Mess
            <input
              ref={slider}
              type='range'
              min={0}
              max={1}
              step={0.01}
              aria-label='From the mess to the tidy board'
              aria-valuetext={`${Math.round((state.tidyT ?? tidy.t) * 100)}% tidy`}
              value={state.tidyT ?? tidy.t}
              disabled={state.tidying}
              onChange={(e) => app.slide(Number(e.target.value))}
            />
            Tidy
          </label>
          <span className='bar roomy' />
          {KINDS.map(([kind, label]) => (
            <button key={kind} type='button' className='word' aria-pressed={tidy.kind === kind} disabled={state.tidying} onClick={() => app.tidy(kind)}>
              {label}
            </button>
          ))}
          {isOn('outline') && (
            <button type='button' className='word' onClick={openOutline}>
              Outline
            </button>
          )}
          <span className='bar roomy' />
          <button type='button' className='word' disabled={state.tidying} onClick={() => app.keep()}>
            Done
          </button>
        </div>
      )}
      {examples.length > 0 && !tidy && !showSelection && (
        <div className='strip'>
          <span style={{ padding: '0 6px', fontSize: 14 }}>This board is filled in as an example.</span>
          <button
            type='button'
            className='word solid'
            onClick={() => {
              doc.change(() => {
                for (const item of examples) doc.set(item.id, { gone: { at: Date.now(), clear: true } });
              });
              app.say('The example is cleared');
            }}
          >
            Clear the example
          </button>
          <button
            type='button'
            className='word'
            onClick={() =>
              doc.change(() => {
                for (const item of examples) doc.set(item.id, { ex: false });
              })
            }
          >
            Keep it
          </button>
        </div>
      )}
    </div>
  );
}

const TOOLS: [Tool, string, string][] = [
  ['select', 'Select', 'V'],
  ['text', 'Text', 'T'],
  ['box', 'Box', 'B'],
  ['arrow', 'Arrow', 'A'],
  ['frame', 'Frame', 'F']
];
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function Rail({ app, pickPhoto }: { app: App; pickPhoto: () => void }) {
  const state = useApp(app);
  const [short, setShort] = useState(() => window.innerWidth <= 760);
  useEffect(() => {
    const watch = () => setShort(window.innerWidth <= 760);
    window.addEventListener('resize', watch);
    return () => window.removeEventListener('resize', watch);
  }, []);
  const { walk } = state;
  if (walk)
    return (
      <div className='rail'>
        <div className='walk' role='group' aria-label='Walk through'>
          <button type='button' className='word' disabled={walk.at === 0} onClick={() => app.goTo(walk.at - 1)}>
            Back
          </button>
          <span>
            {walk.at + 1} of {walk.stops.length}
          </span>
          <button type='button' className='word solid' onClick={() => app.goTo(walk.at + 1)}>
            {walk.at === walk.stops.length - 1 ? 'Finish' : 'Next'}
          </button>
          <button type='button' className='word' onClick={() => app.endWalk()}>
            Stop
          </button>
        </div>
      </div>
    );
  const { canEdit } = app.doc;
  const pressed = (tool: Tool) => state.tool === tool;
  return (
    <div className='rail' role='toolbar' aria-label='Markers and tools'>
      {canEdit && (
        <div className='tray'>
          {INKS.map((ink, i) => (
            <button key={ink} type='button' aria-label={`${capital(ink)} marker`} title={`${capital(ink)} marker, ${i + 1}`} aria-pressed={pressed('pen') && state.ink === ink} onClick={() => app.pickInk(ink)}>
              <Marker ink={ink} short={short} />
            </button>
          ))}
          <button type='button' aria-label='Eraser' title='Eraser, E. Hold a smudge to bring the ink back.' aria-pressed={pressed('eraser')} onClick={() => app.setTool('eraser')}>
            <Eraser short={short} />
          </button>
          {!short && (
            <button type='button' aria-label='Magnets' title='Magnets for a walk through, M' aria-pressed={pressed('magnet')} onClick={() => app.setTool('magnet')}>
              <Magnets />
            </button>
          )}
          <button type='button' aria-label='Spray bottle' title='Spray bottle, S. Clears smudges for good.' aria-pressed={pressed('spray')} onClick={() => app.setTool('spray')}>
            <Spray />
          </button>
        </div>
      )}
      <div className='rail-words'>
        {canEdit ? (
          <>
            {TOOLS.map(([tool, label, key]) => (
              <button key={tool} type='button' className='word' title={`${label}, ${key}`} aria-pressed={pressed(tool)} onClick={() => app.setTool(tool)}>
                {label}
              </button>
            ))}
            {short && (
              <button type='button' className='word' aria-pressed={pressed('magnet')} onClick={() => app.setTool('magnet')}>
                Magnet
              </button>
            )}
            {isOn('photos') && (
              <button type='button' className='word' onClick={pickPhoto}>
                Photo
              </button>
            )}
          </>
        ) : (
          <span style={{ padding: '0 10px', fontSize: 14 }}>Drag to move around. Scroll or pinch to zoom.</span>
        )}
      </div>
      <div className='rail-words roomy'>
        {canEdit && (
          <>
            <button type='button' className='word' disabled={!state.canUndo} onClick={() => app.undo()}>
              Undo
            </button>
            <button type='button' className='word' disabled={!state.canRedo} onClick={() => app.redo()}>
              Redo
            </button>
          </>
        )}
        <button type='button' className='word' aria-label='Zoom out' onClick={() => app.zoomBy(0.8)}>
          −
        </button>
        <button type='button' className='word zoom' aria-label={`Zoom is ${Math.round(state.zoom * 100)}%. Go to 100%.`} onClick={() => app.zoomTo(1)}>
          {Math.round(state.zoom * 100)}%
        </button>
        <button type='button' className='word' aria-label='Zoom in' onClick={() => app.zoomBy(1.25)}>
          +
        </button>
        <button type='button' className='word' onClick={() => app.fitAll()}>
          See all
        </button>
      </div>
    </div>
  );
}

