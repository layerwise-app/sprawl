import { Link } from '@tanstack/react-router';
import { Page } from './Page';

export function NotFound() {
  return (
    <Page>
      <main className='form-page'>
        <div className='form'>
          <h1>Nothing is written here</h1>
          <p>This page doesn’t exist, or it was wiped off.</p>
          <Link to='/'>Go to the first board</Link>
        </div>
      </main>
    </Page>
  );
}
