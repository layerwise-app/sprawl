import { useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { Page } from './Page';

export function DefaultCatchBoundary({ error }: ErrorComponentProps) {
  const router = useRouter();
  console.error(error);
  return (
    <Page>
      <main className='form-page'>
        <div className='form' role='alert'>
          <h1>Something went wrong</h1>
          <p>Your boards are safe. Load the page again to go on.</p>
          <button
            type='button'
            className='word solid'
            onClick={() => {
              void router.invalidate();
              window.location.reload();
            }}
          >
            Load again
          </button>
        </div>
      </main>
    </Page>
  );
}
