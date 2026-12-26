import { createServerFn } from '@tanstack/react-start';
import { getRequestHeaders, getRequestUrl } from '@tanstack/react-start/server';
import { env } from 'cloudflare:workers';
import { db } from '~/db';
import { config } from '~/config';
import { auth } from '~/lib/auth';
import { getStorageErrorCode } from '~/lib/storage';
import { invitationEmail } from '~/server/invitation-email.server';
import * as boards from '~/server/boards.server';

type Failure = { ok: false; code: string; message: string };
export type Answer<T> = { ok: true; value: T } | Failure;

const viewer = async () =>
  (await auth.api.getSession({ headers: getRequestHeaders() }))?.user ?? null;

/** Answers with a message people can use, and keeps other errors private. */
async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof boards.Refusal)
      return { ok: false, code: error.code, message: error.message };
    console.error('[boards]', error);
    return {
      ok: false,
      code: 'failed',
      message: 'Something went wrong on our side. Try again in a moment.'
    };
  }
}

type NewsInput = Parameters<typeof boards.news>[1];
type SaveInput = Omit<Parameters<typeof boards.save>[1], 'ops'> & {
  /** Changes as JSON; the server checks every field. */
  ops: string;
};

const readOps = (text: unknown): unknown => {
  if (typeof text !== 'string' || text.length > 4_000_000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const getNews = createServerFn({ method: 'POST' })
  .validator((input: NewsInput) => input)
  .handler(({ data }) =>
    answer(async () =>
      JSON.stringify(await boards.news(db, data, (await viewer())?.id ?? null))
    )
  );

export const saveChanges = createServerFn({ method: 'POST' })
  .validator((input: SaveInput) => input)
  .handler(({ data }) =>
    answer(async () =>
      JSON.stringify(
        await boards.save(
          db,
          { ...data, ops: readOps(data.ops) },
          (await viewer())?.id ?? null
        )
      )
    )
  );

export const claimBoard = createServerFn({ method: 'POST' })
  .validator((input: { id: string; title: string }) => input)
  .handler(({ data }) =>
    answer(async () => boards.claim(db, data, (await viewer())?.id ?? null))
  );

export const listBoards = createServerFn({ method: 'POST' }).handler(() =>
  answer(async () => boards.boardsOf(db, (await viewer())?.id ?? null))
);

export const deleteBoard = createServerFn({ method: 'POST' })
  .validator((input: { board: string }) => input)
  .handler(({ data }) =>
    answer(async () => {
      const keys = await boards.removeBoard(
        db,
        data.board,
        (await viewer())?.id ?? null
      );
      if (keys.length)
        await env.STORAGE.delete(keys).catch((error: unknown) =>
          console.warn('[boards] photos of a deleted board', error)
        );
      return true;
    })
  );

export const getLinks = createServerFn({ method: 'POST' })
  .validator((input: { board: string }) => input)
  .handler(({ data }) =>
    answer(async () => boards.linksOf(db, data.board, (await viewer())?.id ?? null))
  );

export const changeLink = createServerFn({ method: 'POST' })
  .validator(
    (input: { board: string; role: 'look' | 'edit'; to: 'on' | 'off' | 'new' }) =>
      input
  )
  .handler(({ data }) =>
    answer(async () => boards.setLink(db, data, (await viewer())?.id ?? null))
  );

export const sendInvitation = createServerFn({ method: 'POST' })
  .validator(
    (input: { board: string; email: string; role: 'look' | 'edit' }) => input
  )
  .handler(({ data }) =>
    answer(async () => {
      if (!config.parts.invitations)
        throw new boards.Refusal('invalid', 'Invitations are turned off.');
      const user = await viewer();
      const saved = await boards.invite(db, data, user);
      const { error } = await env.EMAIL.send(
        invitationEmail({
          to: saved.email,
          from: user!.name,
          title: saved.title,
          role: saved.role,
          address: new URL(`/s/${saved.token}`, getRequestUrl()).toString()
        })
      );
      if (error) {
        console.warn(`[email] invitation: ${error.code} ${error.message}`);
        throw new boards.Refusal(
          'limit',
          error.code === 'unsubscribed' || error.code === 'suppressed'
            ? 'This address doesn’t accept email from here. Copy the link and send it yourself.'
            : 'The invitation couldn’t be sent. Copy the link and send it yourself.'
        );
      }
      return { email: saved.email };
    })
  );

/** Stores a photo that the browser already resized and cleaned. */
export const uploadPhoto = createServerFn({ method: 'POST' })
  .validator((data: FormData) => {
    const file = data.get('photo');
    if (!(file instanceof File)) throw new Error('Choose a photo.');
    return {
      file,
      door: {
        board: String(data.get('board') ?? '') || undefined,
        token: String(data.get('token') ?? '') || undefined
      }
    };
  })
  .handler(({ data }) =>
    answer(async () => {
      const user = await viewer();
      // Check the board before reading the file.
      await boards.open(db, data.door, user?.id ?? null, 'edit');
      if (data.file.size > config.limits.photoMegabytes * 1024 * 1024)
        throw new boards.Refusal(
          'limit',
          `Photos can be up to ${config.limits.photoMegabytes} MB.`
        );
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      const row = await boards.admitPhoto(db, data.door, bytes, user?.id ?? null);
      try {
        await env.STORAGE.put(row.storageKey, bytes, {
          contentType: row.contentType
        });
      } catch (error) {
        const code = getStorageErrorCode(error);
        throw code === 'StorageQuotaExceeded'
          ? new boards.Refusal('limit', 'Photo storage is full. Delete some photos first.')
          : code === 'FileTooLarge'
            ? new boards.Refusal('limit', 'This photo is too large.')
            : error;
      }
      await boards.recordPhoto(db, { ...row, bytes: bytes.length }, user!.id);
      return { id: row.id };
    })
  );
