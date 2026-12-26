import { Link } from '@tanstack/react-router';
import { Fragment } from 'react';

/** Says which boards from this browser became part of the account. */
export function MovedIn({ boards }: { boards: { id: string; title: string }[] }) {
  if (!boards.length) return null;
  const shown = boards.slice(0, 5);
  return (
    <p className='message good'>
      {boards.length === 1 ? 'Now in your account: ' : `${boards.length} boards are now in your account: `}
      {shown.map((board, i) => (
        <Fragment key={board.id}>
          {i > 0 && ', '}
          <Link to='/b/$id' params={{ id: board.id }}>
            {board.title}
          </Link>
        </Fragment>
      ))}
      {boards.length > shown.length && `, and ${boards.length - shown.length} more`}.
    </p>
  );
}
