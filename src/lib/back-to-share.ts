/** The way back to a board after signing up, for someone who pressed Share. */

/** `open` opens the share panel; `moved` also says that the board just moved. */
export type ShareSearch = { share?: 'open' | 'moved' };
export const shareSearch = (search: Record<string, unknown>): ShareSearch =>
  search.share === 'open' || search.share === 'moved' ? { share: search.share } : {};

export type BackSearch = { board?: string };
/** Only addresses of boards here, so that a link can't send people elsewhere. */
export const backSearch = (search: Record<string, unknown>): BackSearch =>
  typeof search.board === 'string' && /^\/(b\/[\w-]{1,64}|samples\/[a-z0-9-]{1,64})?$/.test(search.board)
    ? { board: search.board }
    : {};
