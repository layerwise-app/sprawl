import { Link, useHydrated } from '@tanstack/react-router';
import { config } from '~/config';
import { PoweredBy } from './board/Supplies';

export function Logo({ size = 28 }: { size?: number }) {
  return <img src='/logo.svg' width={size} height={size} alt='' />;
}

export function Page({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className='page'>
      <header className='page-top'>
        <Link to='/' className='brand'>
          <Logo />
          {config.name}
        </Link>
        <div className='actions'>{right}</div>
      </header>
      {children}
      <footer className='foot'>
        <Link to='/'>The first board</Link>
        <Link to='/boards'>Your boards</Link>
        <PoweredBy />
      </footer>
    </div>
  );
}

export function FormPage({ title, children }: { title: string; children: React.ReactNode }) {
  // A form sent before the page's code has loaded would only reload the page and lose what was typed.
  const isReady = useHydrated();
  return (
    <Page>
      <main className='form-page'>
        <div className='form'>
          <h1>{title}</h1>
          <fieldset disabled={!isReady}>{children}</fieldset>
        </div>
      </main>
    </Page>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: React.ReactNode } & React.ComponentProps<'input'>) {
  return (
    <div className='field'>
      <label htmlFor={input.id}>
        <span>{label}</span>
        {hint}
      </label>
      <input {...input} className={`input ${input.className ?? ''}`} />
    </div>
  );
}
