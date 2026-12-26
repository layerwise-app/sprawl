import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { build, samples, starters, type BoardContent } from '~/board/content';
import { FileProblem, readFile } from '~/board/file';
import { allBoards, makeBoard, makeFromFile, moveIn, moveOut, placeOfBoard, type ListedBoard } from '~/board/library';
import { dropBoard } from '~/board/shelf';
import { ask } from '~/board/sync';
import { DialogFrame } from '~/components/board/Share';
import { Preview } from '~/components/board/Preview';
import { Page } from '~/components/Page';
import { config } from '~/config';
import { signOut, useSession } from '~/lib/auth-client';
import { deleteBoard } from '~/lib/boards.functions';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/boards')({
  head: () =>
    seo({
      title: `Boards on ${config.name}`,
      description: `Start with an empty board, 1 of ${starters.length} starting boards, or look at ${samples.length} full sample boards.`,
      path: '/boards'
    }),
  component: Boards
});

const day = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;

function Boards() {
  const session = useSession();
  const user = session.data?.user ?? null;
  const navigate = useNavigate();
  const [boards, setBoards] = useState<{ list: ListedBoard[]; offline: boolean } | null>(null);
  const [problem, setProblem] = useState('');
  const [moving, setMoving] = useState('');
  const [doomed, setDoomed] = useState<ListedBoard | null>(null);
  const opener = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => setBoards(await allBoards(user?.id ?? null)), [user?.id]);
  useEffect(() => {
    if (session.isPending) return;
    let current = true;
    void (async () => {
      await load();
      if (!user) return;
      // Boards made before signing in, or before a lost connection.
      const { moved, left } = await moveIn(user.id);
      if (!current) return;
      if (moved) setMoving(`${count(moved, 'board')} from this browser ${moved === 1 ? 'is' : 'are'} now in your account.`);
      if (left) setProblem(`${count(left, 'board')} couldn’t be moved to your account yet. ${left === 1 ? 'It is' : 'They are'} safe in this browser, and this page tries again next time.`);
      if (moved || left) await load();
    })().catch(() => current && setProblem('Your boards couldn’t be listed. Reload the page to try again.'));
    return () => {
      current = false;
    };
  }, [session.isPending, user?.id, load]);

  const start = async (work: () => Promise<{ id: string; token?: string }>) => {
    setProblem('');
    try {
      const made = await work();
      await navigate({ to: placeOfBoard(made) });
    } catch (error) {
      setProblem(
        error instanceof FileProblem || error instanceof Error ? error.message : 'The board couldn’t be made. Try again.'
      );
    }
  };
  const fromStarter = (content: BoardContent) => start(() => makeBoard(content.title, build(content), user?.id));

  return (
    <Page
      right={
        user ? null : (
          <>
            <Link to='/sign-in' className='word'>
              Sign in
            </Link>
            <Link to='/sign-up' className='word lined'>
              Create an account
            </Link>
          </>
        )
      }
    >
      <main className='page-main'>
        <div className='page-head'>
          <div>
            <h1>Your boards</h1>
            <p>
              {user
                ? 'Kept in your account, and in this browser for when there’s no connection.'
                : 'Kept in this browser. An account adds your other devices and sharing.'}
            </p>
          </div>
          <div className='actions'>
            <button type='button' className='word lined' onClick={() => opener.current?.click()}>
              Open a file
            </button>
            <button type='button' className='word solid' onClick={() => void start(() => makeBoard('Untitled board', [], user?.id))}>
              New board
            </button>
          </div>
        </div>
        <div role='status'>
          {problem && <p className='message bad'>{problem}</p>}
          {moving && <p className='message good'>{moving}</p>}
          {boards?.offline && <p className='message'>There’s no connection. These are the boards in this browser.</p>}
        </div>
        {!boards ? (
          <p style={{ marginTop: 26, color: 'var(--quiet)' }}>Looking for your boards</p>
        ) : boards.list.length ? (
          <ul className='board-list'>
            {boards.list.map((board) => (
              <li key={board.id}>
                <Link to={placeOfBoard(board)}>{board.title}</Link>
                <span>
                  {board.waiting
                    ? `${count(board.waiting, 'change')} still to save`
                    : board.where === 'here'
                      ? 'In this browser'
                      : board.where === 'link'
                        ? board.role === 'look'
                          ? 'Shared with you to look'
                          : 'Shared with you to edit'
                        : board.shared
                          ? 'In your account, shared'
                          : 'In your account'}
                  <br />
                  {day.format(board.updatedAt)}
                </span>
                <span>{count(board.things, 'thing')}</span>
                <button type='button' className='word red' aria-label={`${board.where === 'link' ? 'Forget' : 'Delete'} ${board.title}`} onClick={() => setDoomed(board)}>
                  {board.where === 'link' ? 'Forget' : 'Delete'}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className='empty'>
            <p>You haven’t made a board yet. The first board is waiting with a marker, or start from 1 of the boards below.</p>
            <Link to='/' className='word lined'>
              Go to the first board
            </Link>
          </div>
        )}

        {config.parts.startingBoards && (
          <section>
            <h2>Starting boards</h2>
            <p>Each one is filled in as an example. Clear the example with 1 button, and the structure stays.</p>
            <ul className='shelf small'>
              {starters.map((s) => (
                <li key={s.slug}>
                  <button type='button' onClick={() => void fromStarter(s)}>
                    <Preview content={s} />
                    <strong>{s.title}</strong>
                    <span>{s.about}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {config.parts.samples && (
          <section>
            <h2>Sample boards</h2>
            <p>Full boards by made-up people. Tidy them, erase them, or walk through them. They reset when you start them over.</p>
            <ul className='shelf'>
              {samples.map((s) => (
                <li key={s.slug}>
                  <Link to='/samples/$slug' params={{ slug: s.slug }}>
                    <Preview content={s} />
                    <strong>{s.title}</strong>
                    <span>{s.about}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {user && (
          <section id='account'>
            <h2>Account</h2>
            <p>
              {user.name}, {user.email}.{' '}
              {user.emailVerified ? 'Your address is confirmed.' : 'Your address isn’t confirmed yet. Confirm it to invite people by email.'}
            </p>
            <div className='actions'>
              {!user.emailVerified && (
                <Link to='/confirm-email' className='word solid'>
                  Confirm your address
                </Link>
              )}
              <button
                type='button'
                className='word lined'
                onClick={async () => {
                  const waiting = await moveOut();
                  if (waiting) {
                    setProblem(`${count(waiting, 'board')} still ${waiting === 1 ? 'has' : 'have'} changes to save. Connect to the internet, then sign out.`);
                    return;
                  }
                  await signOut();
                  setMoving('');
                }}
              >
                Sign out
              </button>
            </div>
          </section>
        )}
      </main>
      <input
        ref={opener}
        type='file'
        accept='.json,application/json'
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void start(async () => makeFromFile(readFile(await file.text()), user?.id));
        }}
      />
      {doomed && (
        <DialogFrame title={`${doomed.where === 'link' ? 'Forget' : 'Delete'} “${doomed.title}”?`} onClose={() => setDoomed(null)}>
          <p>
            {doomed.where === 'link'
              ? 'The board leaves this list. It stays with its owner, and the link still works.'
              : `This deletes ${count(doomed.things, 'thing')} for good${doomed.shared ? ', and its links stop working' : ''}. Export it first if you might want it back.`}
          </p>
          <div className='actions'>
            <button
              type='button'
              className='word solid'
              style={{ background: 'var(--ink-red)' }}
              onClick={async () => {
                const board = doomed;
                setDoomed(null);
                try {
                  if (board.where === 'account') await ask(deleteBoard({ data: { board: board.id } }));
                  await dropBoard(board.id);
                  await load();
                } catch (error) {
                  setProblem(error instanceof Error ? error.message : 'The board couldn’t be deleted.');
                }
              }}
            >
              {doomed.where === 'link' ? 'Forget it' : 'Delete it'}
            </button>
            <button type='button' className='word lined' onClick={() => setDoomed(null)}>
              Keep it
            </button>
          </div>
        </DialogFrame>
      )}
    </Page>
  );
}
