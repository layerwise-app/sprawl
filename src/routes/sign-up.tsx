import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Field, FormPage } from '~/components/Page';
import { config } from '~/config';
import { track } from '~/lib/analytics';
import { authClient, useSession } from '~/lib/auth-client';
import { backSearch } from '~/lib/back-to-share';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/sign-up')({
  validateSearch: backSearch,
  head: () => seo({ title: `Create a ${config.name} account`, noindex: true }),
  component: SignUp
});

function SignUp() {
  const { board } = Route.useSearch();
  const session = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signUp = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signUp.email({ name, email, password });
      if (error)
        throw new Error(
          error.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' || error.code === 'USER_ALREADY_EXISTS'
            ? 'There’s already an account with this email. Sign in instead.'
            : (error.message ?? 'The account couldn’t be made. Try again.')
        );
      // Someone on the way to share goes straight back; the panel offers to confirm later.
      if (board) return session.refetch();
      // The account works right away; the code only confirms the address.
      await authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' }).catch(() => {});
    },
    onSuccess: () => {
      track('signup_completed', { method: 'password' });
      if (board) return navigate({ to: board, search: { share: 'open' } });
      return navigate({ to: '/confirm-email', search: { sent: true } });
    }
  });
  return (
    <FormPage title='Create an account'>
      {board ? (
        <p>Sharing needs an account, so that you can turn links off again. Next, you’re back on your board with its links. People you share with don’t need an account.</p>
      ) : (
        <p>It adds your other devices and shared boards. Every board in this browser comes along.</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          signUp.mutate();
        }}
      >
        <Field label='Name' id='name' autoComplete='name' required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label='Email' id='email' type='email' autoComplete='email' required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          label='Password, 8 or more characters'
          id='password'
          type='password'
          autoComplete='new-password'
          minLength={8}
          maxLength={128}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {signUp.error && (
          <p className='wrong' role='alert'>
            {signUp.error.message}
          </p>
        )}
        <button type='submit' className='word solid' disabled={signUp.isPending}>
          {signUp.isPending ? 'Creating your account' : 'Create account'}
        </button>
      </form>
      <p className='after'>
        Already have one?{' '}
        <Link to='/sign-in' search={{ board }}>
          Sign in
        </Link>
        {board && (
          <>
            <br />
            <Link to={board}>Back to the board</Link>
          </>
        )}
      </p>
    </FormPage>
  );
}
