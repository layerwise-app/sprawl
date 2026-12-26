import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Field, FormPage } from '~/components/Page';
import { config } from '~/config';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/sign-in')({
  head: () => seo({ title: `Sign in to ${config.name}`, noindex: true }),
  component: SignIn
});

function SignIn() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signIn = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signIn.email({ email, password });
      if (error)
        throw new Error(
          error.status === 401
            ? 'That email and password don’t match. Check them, or reset your password.'
            : (error.message ?? 'Signing in didn’t work. Try again.')
        );
    },
    onSuccess: () => {
      track('login_completed', { method: 'password' });
      return navigate({ to: '/boards' });
    }
  });
  return (
    <FormPage title='Sign in'>
      <p>Boards you made in this browser move to your account.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          signIn.mutate();
        }}
      >
        <Field label='Email' id='email' type='email' autoComplete='email' required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          label='Password'
          id='password'
          type='password'
          autoComplete='current-password'
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {signIn.error && (
          <p className='wrong' role='alert'>
            {signIn.error.message}
          </p>
        )}
        <button type='submit' className='word solid' disabled={signIn.isPending}>
          {signIn.isPending ? 'Signing in' : 'Sign in'}
        </button>
      </form>
      <p className='after'>
        <Link to='/forgot-password'>Forgot your password?</Link>
        <br />
        New here? <Link to='/sign-up'>Create an account</Link>
      </p>
    </FormPage>
  );
}
