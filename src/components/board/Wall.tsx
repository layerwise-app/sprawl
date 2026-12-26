import { Link } from '@tanstack/react-router';
import { samples } from '~/board/content';
import { config } from '~/config';
import { PoweredBy } from './Supplies';

/** The strip of wall below the board on public pages. */
export function Wall({ current }: { current?: string }) {
  return (
    <footer className='wall'>
      <nav aria-label='Sample boards'>
        {config.parts.samples && (
          <>
            <span className='long'>Look at a full board:</span>
            {samples
              .filter((s) => s.slug !== current)
              .map((s) => (
                <Link key={s.slug} to='/samples/$slug' params={{ slug: s.slug }}>
                  {s.title}
                </Link>
              ))}
          </>
        )}
        <Link to='/boards'>Your boards</Link>
      </nav>
      <PoweredBy />
    </footer>
  );
}
