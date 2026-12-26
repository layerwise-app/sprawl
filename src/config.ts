/**
 * Everything a new owner is likely to change, in one typed file: the name, the
 * colors, the fonts, the limits, the starting boards, and which parts are on.
 * README.md explains each group.
 */
export const config = {
  name: 'Sprawl',
  tagline: 'A whiteboard that starts as a mess and can tidy itself.',
  description:
    'Draw at once, without an account. Notes, arrows, and scribbles go anywhere. When it gets big, 1 button tidies the mess into a map, and another puts the mess back.',

  /** Ink and surface colors. Ink must stay readable on `enamel`. */
  colors: {
    enamel: '#F4F8FA',
    gloss: '#FBFDFE',
    ink: {
      black: '#17191C',
      blue: '#0B3FA6',
      red: '#BE0F19',
      green: '#00642D'
    },
    aluminum: '#D5DADD',
    aluminumLight: '#EEF1F2',
    aluminumDark: '#8E979D',
    text: '#17191C',
    quiet: '#4F5A62',
    line: '#C3CBD0'
  },

  /** The interface font. Board lettering is drawn in src/board/lettering.ts. */
  fonts: {
    interface: "'Archivo Variable', 'Helvetica Neue', Arial, sans-serif"
  },

  /** Turn a whole part off by setting it to false. */
  parts: {
    tidy: true,
    outline: true,
    walkThrough: true,
    photos: true,
    samples: true,
    startingBoards: true,
    accounts: true,
    sharing: true,
    invitations: true
  },

  limits: {
    itemsPerBoard: 5000,
    pointsPerStroke: 4000,
    charactersPerNote: 4000,
    boardsPerAccount: 200,
    photoMegabytes: 10,
    /** Longest side of a stored photo, in pixels. */
    photoPixels: 1600,
    /** Magnets a walk through needs, and the most it uses. */
    walkStopsMin: 3,
    walkStopsMax: 12,
    /** All emails the app sends in 1 day (UTC), counted in the database. */
    emailsPerDay: 60,
    invitationsPerBoardPerDay: 10
  },

  /** Seconds, unless the name says otherwise. */
  timing: {
    pollTogether: 2,
    pollAlone: 15,
    /** How long an erased mark stays as a smudge. */
    smudgeMinutes: 20,
    /** Hold a smudge this long to bring the ink back. */
    smudgeHoldMs: 550,
    /** Rest the pen this long at the end of a stroke to straighten it. */
    straightenHoldMs: 420,
    tidyGlideMs: 1100
  },

  /**
   * Sample boards and starting boards, in the order they are listed. Each name
   * is a file in src/content/boards/ or src/content/starters/.
   */
  samples: ['duluth', 'flood', 'bridge', 'bakery'],
  starters: ['week', 'whybroke', 'decide', 'kickoff', 'lesson', 'trip']
} as const;

export type Ink = keyof typeof config.colors.ink;
