import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Field, FormPage } from '~/components/Page';
import { config } from '~/config';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { backSearch } from '~/lib/back-to-share';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/forgot-password')({
  validateSearch: backSearch,
  head: () => seo({ title: `Reset your ${config.name} password`, noindex: true }),
  component: Forgot
});

function Forgot() {
  const { board } = Route.useSearch();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const send = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.requestPasswordReset({ email });
      if (error) throw new Error('The code couldn’t be sent. Try again tomorrow, or in a few minutes.');
    }
  });
  const reset = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.resetPassword({ email, otp: code.trim(), password });
      if (error)
        throw new Error(
          error.code === 'PASSWORD_TOO_SHORT'
            ? 'Use 8 or more characters.'
            : 'That code didn’t work. Codes last 5 minutes; ask for a new one if yours is older.'
        );
    },
    onSuccess: () => track('password_reset_completed')
  });
  if (reset.isSuccess)
    return (
      <FormPage title='Your password is changed'>
        <p>Use the new one from now on.</p>
        <Link to='/sign-in' search={{ board }}>Sign in</Link>
      </FormPage>
    );
  return (
    <FormPage title='Reset your password'>
      {send.isSuccess ? (
        <>
          <p>If {email} has an account, a 6-digit code is on its way. It lasts 5 minutes.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reset.mutate();
            }}
          >
            <Field label='Code' id='code' className='code' inputMode='numeric' autoComplete='one-time-code' pattern='\s*\d{6}\s*' maxLength={8} required value={code} onChange={(e) => setCode(e.target.value)} />
            <Field label='New password, 8 or more characters' id='password' type='password' autoComplete='new-password' minLength={8} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            {reset.error && (
              <p className='wrong' role='alert'>
                {reset.error.message}
              </p>
            )}
            <button type='submit' className='word solid' disabled={reset.isPending}>
              Change password
            </button>
          </form>
          <p className='after'>
            <button type='button' className='word lined' disabled={send.isPending} onClick={() => send.mutate()}>
              Send a new code
            </button>
          </p>
        </>
      ) : (
        <>
          <p>We’ll send a 6-digit code to your address.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send.mutate();
            }}
          >
            <Field label='Email' id='email' type='email' autoComplete='email' required value={email} onChange={(e) => setEmail(e.target.value)} />
            {send.error && (
              <p className='wrong' role='alert'>
                {send.error.message}
              </p>
            )}
            <button type='submit' className='word solid' disabled={send.isPending}>
              Send the code
            </button>
          </form>
          <p className='after'>
            <Link to='/sign-in' search={{ board }}>Back to sign in</Link>
          </p>
        </>
      )}
    </FormPage>
  );
}
