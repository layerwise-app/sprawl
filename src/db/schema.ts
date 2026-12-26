import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core';

// Better Auth tables. After adding an auth plugin, run
// `pnpm run auth:generate --yes`, copy only its new tables and columns from the
// generated `auth-schema.ts` into this section, then delete that file.

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .notNull()
    .default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  role: text('role'),
  banned: integer('banned', { mode: 'boolean' }).default(false),
  banReason: text('ban_reason'),
  banExpires: integer('ban_expires', { mode: 'timestamp' })
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  impersonatedBy: text('impersonated_by')
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', {
    mode: 'timestamp'
  }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', {
    mode: 'timestamp'
  }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull()
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(
    () => new Date()
  ),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(
    () => new Date()
  )
});

// Board tables. src/server/boards.server.ts is the only code that reads or
// writes them, and it checks the board and the link on every request.

export const board = sqliteTable(
  'board',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** The number of the board's last change. */
    seq: integer('seq').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('board_owner_idx').on(t.ownerId, t.updatedAt)]
);

/** Each thing as it is now, with when and by whom each part last changed. */
export const item = sqliteTable(
  'item',
  {
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    data: text('data').notNull(),
    versions: text('versions').notNull(),
    seq: integer('seq').notNull()
  },
  (t) => [primaryKey({ columns: [t.boardId, t.id] })]
);

/** What changed, in order, so browsers can ask for changes since a number. */
export const change = sqliteTable(
  'change',
  {
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** Made by the browser, so a repeated request counts once. */
    batch: text('batch').notNull(),
    visitorId: text('visitor_id').notNull(),
    patches: text('patches').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    // 2 requests at once can't both take the same number.
    primaryKey({ columns: [t.boardId, t.seq] }),
    uniqueIndex('change_batch_idx').on(t.boardId, t.batch)
  ]
);

export const link = sqliteTable(
  'link',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    role: text('role').$type<'look' | 'edit'>().notNull(),
    /** 128 random bits, in hex. */
    token: text('token').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    /** Set when the link was turned off or replaced. */
    offAt: integer('off_at', { mode: 'timestamp_ms' })
  },
  (t) => [
    uniqueIndex('link_token_idx').on(t.token),
    index('link_board_idx').on(t.boardId)
  ]
);

/** Someone's browser on a board, with or without an account. */
export const visitor = sqliteTable(
  'visitor',
  {
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    /** Hash of a secret that only that browser has. */
    secret: text('secret').notNull(),
    linkId: text('link_id').references(() => link.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    ink: text('ink').notNull(),
    trail: text('trail').notNull().default('[]'),
    seenAt: integer('seen_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.boardId, t.id] }),
    index('visitor_seen_idx').on(t.boardId, t.seenAt)
  ]
);

export const photo = sqliteTable(
  'photo',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Key in Layerwise Storage. */
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('photo_board_idx').on(t.boardId)]
);

/** Invitations sent by email, 1 row for each. */
export const invitation = sqliteTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    linkId: text('link_id')
      .notNull()
      .references(() => link.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    day: text('day').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('invitation_board_idx').on(t.boardId, t.day)]
);

/** How many emails the app sent on each day (UTC). */
export const emailDay = sqliteTable('email_day', {
  day: text('day').primaryKey(),
  sent: integer('sent').notNull()
});
