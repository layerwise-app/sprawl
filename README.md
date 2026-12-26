# Sprawl

<a href="https://layerwise.app"><img src="https://layerwise.app/powered-by.png" alt="Powered by Layerwise" width="174" height="28" /></a>

Sprawl is an online whiteboard that starts as a mess and can tidy itself. You
draw at once, without an account. When a board gets big, 1 button turns it into
a map, columns, or a timeline, and another puts the mess back exactly as it was.

## Commands

```bash
pnpm check-types   # TypeScript
pnpm lint          # oxlint
pnpm test          # the rules: tidying, the outline, sharing, files
pnpm test:browser  # sharing and saving in Chrome; needs SPRAWL_URL
pnpm build
pnpm db:generate --name <what_changed>
pnpm db:migrate
```

`pnpm test:browser` needs Google Chrome and a preview that is already up, such as
`SPRAWL_URL=http://127.0.0.1:5173 pnpm test:browser`. Each run signs up 6 test
accounts (`share-test-…@example.com`) in the preview's database; delete them
when you're done.

## Change the app: `src/config.ts`

Everything a new owner is likely to change is in this 1 typed file.

| Group | What it sets |
| --- | --- |
| `name`, `tagline`, `description` | The name and the words search engines show |
| `colors` | Ink, enamel, and aluminum. Keep ink readable on `enamel`; a test checks it |
| `fonts` | The interface font. Board lettering is drawn in `src/board/lettering.ts` |
| `parts` | Turns whole parts off: tidying, the outline, walk through, photos, sharing, and so on |
| `limits` | Things per board, photo size, emails per day, magnets in a walk through |
| `timing` | How often shared boards ask for changes, how long smudges last |
| `samples`, `starters` | Which boards are listed, in order |

Sizes, corners, and shadows are in `src/styles/design-system.css`. The logo is
`public/logo.svg`; the icons in `public/` are made from it.

## Sample boards and starting boards

Every board that comes with the app is a JSON file you can edit by hand:

- `src/content/boards/`: the 4 sample boards
- `src/content/starters/`: the 6 starting boards
- `src/content/welcome/`: the first board, and `phone.json`, the same board
  stacked for a tall screen

### Replace a sample board

1. Add `src/content/boards/<name>.json`. Use lowercase letters, numbers, and
   hyphens in `<name>`; it becomes the address `/samples/<name>`.
2. In `src/config.ts`, put `<name>` in `samples` in place of the old one.
3. Delete the old file, and its photos if no other board uses them.

The new board then shows up at its address, in the links below every public
board, on the "Your boards" page, and in `/sitemap.xml`. If a name, a photo, or
an arrow's end is wrong, the page stops with a message that says which.

### What a board file looks like

```json
{
  "title": "Paint the kitchen",
  "about": "1 or 2 sentences for lists and search engines.",
  "drawings": { "roller": "0,0 60,0* 60,16* 0,16* 0,0 | 30,16 30,50" },
  "things": [
    { "id": "title", "text": "Paint the kitchen", "at": [300, 0], "size": "xl" },
    { "text": "not beige", "at": [310, 90], "ink": "red", "tilt": -2 },
    { "text": "beige", "at": [310, 130], "struck": true },
    { "id": "pick", "text": "green!", "at": [560, 200], "around": "box", "ink": "green" },
    { "arrow": ["title", "pick"], "ink": "green", "bend": 0.15 },
    { "draw": "roller", "at": [60, 40], "shows": "A paint roller" },
    { "photo": "flour-bowl", "at": [800, 0], "width": 200, "tilt": 3 },
    { "frame": "Buy", "at": [0, 300], "to": [300, 500] },
    { "magnet": 1, "at": [270, 10], "ink": "red" }
  ]
}
```

Places are `[x, y]` from the top left. A line of normal lettering is about 40
tall, so leave that much between lines.

| Thing | Fields |
| --- | --- |
| `text` | `at`; `size` is `s`, `m`, `l`, or `xl`; `around` is `box` or `oval`; `struck` crosses it out; `tilt` in degrees; `wrap` is the width where lines break; `under` makes it a branch of another thing |
| `arrow` | 2 ends, each an `id` or a place; `bend` curves it; `head: false` leaves off the point |
| `draw` | The name of a drawing in `drawings`; `shows` says what it is for screen readers; `scale` |
| `scribble` | Strokes given in place: a list of lists of `[x, y]` |
| `photo` | A name from `src/content/photos.json`, `at`, `width`, `tilt` |
| `frame` | Its name, and 2 corners: `at` and `to` |
| `magnet` | Its number in the walk through. Use 3 to 12 |

Every thing can have an `id` and an `ink` (`black`, `blue`, `red`, `green`). In
a starting board, `"example": true` marks what "Clear the example" removes.

A drawing is written as strokes separated by `|`. Each stroke is a list of
`x,y` points; the pen curves through them, and `*` marks a sharp corner.

To add a photo, put `<name>.webp` (960 pixels wide) and `<name>-480.webp` in
`public/photos/` and describe it in `src/content/photos.json`.

## How it works

- **Tidying uses rules, not AI.** `src/board/structure.ts` works out what
  belongs together: branches made by hand, then arrows, then frames, then
  things that are close, with the largest lettering as the heading.
  `src/board/tidy.ts` gives each thing a new place and keeps the old one next to
  it. The slider moves between the 2.
- **The outline is the board.** `src/board/outline.ts` reads the same structure
  as a list, so a map and its outline can't disagree. It is also the version
  for screen readers.
- **Erasing leaves a smudge** for 20 minutes. Hold it to bring the ink back.
  The spray bottle clears it for good.
- **Boards stay in the browser** (IndexedDB) and work offline. An account adds
  other devices and shared links. Signing up moves every board you made, and the
  address where you drew it keeps showing it. A stroke is kept the moment it
  ends.
- **Share** moves a board to the account first if it has to, then opens the
  links at the board's own address. Without an account it goes through sign-up
  and comes back.
- **Shared boards** send small batches of changes and ask for new ones every 2
  seconds while someone else is there, every 15 seconds when alone, and never
  in a hidden tab. Changes to different things never undo each other. For the
  same thing, the last change wins, except text, which keeps both versions.
- **Links** carry 128 random bits, to look or to edit. The owner can turn each
  one off or replace it. `src/server/boards.server.ts` checks the board and the
  link on every request.
- **Photos** are resized in the browser, which also removes the location. On
  account boards they are private files in Layerwise Storage.
- **Email**: address confirmation, password reset, and board invitations, at
  most 60 a day together, counted in the database.

## Originality and licenses

The design, the icons, the logo, the lettering, the drawings, and the sample
boards were made for this app. The people and places on the boards are made up.

**Font**: [Archivo](https://github.com/Omnibus-Type/Archivo) by Omnibus-Type,
SIL Open Font License 1.1, served by the app from
`@fontsource-variable/archivo`.

**Photos**, all in `public/photos/`, all released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) and found on
Wikimedia Commons:

| File | Photo | Author | License |
| --- | --- | --- | --- |
| `snow-house` | [Elegant house under snow (Unsplash)](https://commons.wikimedia.org/wiki/File:Elegant_house_under_snow_%28Unsplash%29.jpg) | Nathan Walker | CC0 1.0 |
| `snow-street` | [Snow covered road (Unsplash)](https://commons.wikimedia.org/wiki/File:Snow_covered_road_%28Unsplash%29.jpg) | Todd Torabi | CC0 1.0 |
| `cactus-sunset` | [Sunset over a cactus field (Unsplash)](https://commons.wikimedia.org/wiki/File:Sunset_over_a_cactus_field_%28Unsplash%29.jpg) | Demi DeHerrera | CC0 1.0 |
| `blue-water` | [Blue water ripples (Unsplash)](https://commons.wikimedia.org/wiki/File:Blue_water_ripples_%28Unsplash%29.jpg) | Jonas Verstuyft | CC0 1.0 |
| `theater-seats` | [Movie theater seats (Unsplash)](https://commons.wikimedia.org/wiki/File:Movie_theater_seats_%28Unsplash%29.jpg) | Elijah Flores | CC0 1.0 |
| `truss-road` | [Steel bridge on Alaska Highway (Unsplash)](https://commons.wikimedia.org/wiki/File:Steel_bridge_on_Alaska_Highway_%28Unsplash%29.jpg) | Greg Sellentin | CC0 1.0 |
| `trestle` | [Old steel bridge (Unsplash)](https://commons.wikimedia.org/wiki/File:Old_steel_bridge_%28Unsplash%29.jpg) | Ashley Knedler | CC0 1.0 |
| `bread-hands` | [Man holding bread (Unsplash)](https://commons.wikimedia.org/wiki/File:Man_holding_bread_%28Unsplash%29.jpg) | Kate Remmer | CC0 1.0 |
| `bread-racks` | [Loaves of Bread (Unsplash)](https://commons.wikimedia.org/wiki/File:Loaves_of_Bread_%28Unsplash%29.jpg) | Clark Young | CC0 1.0 |
| `flour-bowl` | [Making Bread (Unsplash)](https://commons.wikimedia.org/wiki/File:Making_Bread_%28Unsplash%29.jpg) | Gaelle Marcel | CC0 1.0 |
