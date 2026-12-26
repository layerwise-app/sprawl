import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { moveIn } from '~/board/library';
import { MovedIn } from '~/components/MovedIn';
import { Field, FormPage } from '~/components/Page';
import { config } from '~/config';
import { authClient, useSession } from '~/lib/auth-client';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/confirm-email')({
  validateSearch: (search: Record<string, unknown>): { sent?: boolean } =>
    search.sent ? { sent: true } : {},
  head: () => seo({ title: `Confirm your email on ${config.name}`, noindex: true }),
  component: Confirm
});

function Confirm() {
  const { sent } = Route.useSearch();
  const session = useSession();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [arrived, setArrived] = useState<{ id: string; title: string }[]>([]);
  const userId = session.data?.user.id;
  // Right after signing up, the boards in this browser come along.
  useEffect(() => {
    if (userId) void moveIn(userId).then(({ moved }) => moved.length && setArrived(moved), () => {});
  }, [userId]);
  const email = session.data?.user.email ?? '';
  const send = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' });
      if (error) throw new Error('The code couldn’t be sent. Try again tomorrow, or in a few minutes.');
    }
  });
  const confirm = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.verifyEmail({ email, otp: code.trim() });
      if (error) throw new Error('That code didn’t work. Codes last 5 minutes; ask for a new one if yours is older.');
      await session.refetch();
    },
    onSuccess: () => navigate({ to: '/boards' })
  });
  if (session.isPending) return <FormPage title='Confirm your address'>{null}</FormPage>;
  if (!session.data)
    return (
      <FormPage title='Confirm your address'>
        <p>Sign in first, then confirm your address.</p>
        <Link to='/sign-in' className='word solid' style={{ color: '#fff', textDecoration: 'none' }}>
          Sign in
        </Link>
      </FormPage>
    );
  if (session.data.user.emailVerified)
    return (
      <FormPage title='Your address is confirmed'>
        <p>You can invite people to your boards by email.</p>
        <Link to='/boards'>Go to your boards</Link>
      </FormPage>
    );
  const waiting = sent || send.isSuccess;
  return (
    <FormPage title='Confirm your address'>
      <div role='status' className='arrived'>
        <MovedIn boards={arrived} />
      </div>
      <p>
        {waiting ? `We sent a 6-digit code to ${email}. It lasts 5 minutes.` : `We’ll send a 6-digit code to ${email}.`} You need this only to invite people by email.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (waiting) confirm.mutate();
          else send.mutate();
        }}
      >
        {waiting && (
          <Field label='Code' id='code' className='code' inputMode='numeric' autoComplete='one-time-code' pattern='\s*\d{6}\s*' maxLength={8} required value={code} onChange={(e) => setCode(e.target.value)} />
        )}
        {(confirm.error ?? send.error) && (
          <p className='wrong' role='alert'>
            {(confirm.error ?? send.error)!.message}
          </p>
        )}
        <button type='submit' className='word solid' disabled={confirm.isPending || send.isPending}>
          {waiting ? 'Confirm' : 'Send the code'}
        </button>
      </form>
      <p className='after pair'>
        {waiting && (
          <>
            <button type='button' className='word lined' disabled={send.isPending} onClick={() => send.mutate()}>
              Send a new code
            </button>
          </>
        )}
        <Link to='/boards'>Do this later</Link>
      </p>
    </FormPage>
  );
}
