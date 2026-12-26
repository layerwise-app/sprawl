import { createFileRoute } from '@tanstack/react-router';
import { env } from 'cloudflare:workers';
import { db } from '~/db';
import { auth } from '~/lib/auth';
import { findPhoto, Refusal } from '~/server/boards.server';

/**
 * A photo on a board. The board or link comes in a header, so it never ends up
 * in an address, a log, or browser history.
 */
export const Route = createFileRoute('/api/photos/$id')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const gone = () =>
          new Response('Not found', {
            status: 404,
            headers: { 'cache-control': 'no-store' }
          });
        try {
          const session = await auth.api.getSession({ headers: request.headers });
          const row = await findPhoto(
            db,
            {
              board: request.headers.get('x-board') ?? undefined,
              token: request.headers.get('x-link') ?? undefined
            },
            params.id,
            session?.user.id ?? null
          );
          const file = await env.STORAGE.get(row.storageKey);
          if (!file) return gone();
          return new Response(file.body, {
            headers: {
              'content-type': row.contentType,
              'cache-control': 'private, no-store',
              'x-content-type-options': 'nosniff'
            }
          });
        } catch (error) {
          if (!(error instanceof Refusal)) console.error('[photos]', error);
          return gone();
        }
      }
    }
  }
});
