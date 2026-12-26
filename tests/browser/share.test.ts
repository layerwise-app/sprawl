/**
 * Sharing and saving in real browsers, against a preview that is already up:
 *
 *   SPRAWL_URL=http://127.0.0.1:<port> pnpm test:browser
 *
 * Uses the installed Chrome without a window. Each run signs up 6 test
 * accounts, share-test-…@example.com, in the preview's own database.
 * Set SPRAWL_SHOTS to a folder to keep pictures of each step.
 */
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const base = process.env.SPRAWL_URL?.replace(/\/$/, '');
if (!base) throw new Error('Set SPRAWL_URL to the address of a running preview.');
const shots = process.env.SPRAWL_SHOTS;
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
type View = typeof WIDE;

let chrome: Browser;
beforeAll(async () => {
  chrome = await chromium.launch({ headless: true, channel: 'chrome' });
});
afterAll(() => chrome?.close());

const errors: string[] = [];
async function visit(path: string, view: View): Promise<Page> {
  const context = await chrome.newContext({ viewport: view, hasTouch: view === PHONE, isMobile: view === PHONE });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(path.startsWith('http') ? path : base + path);
  return page;
}
const ready = (page: Page) => page.locator('.enamel .corner.left').waitFor();
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${page.viewportSize()!.width}.png` });
};
async function stroke(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y - 40, { steps: 5 });
  await page.mouse.move(x + 60, y + 10, { steps: 5 });
  await page.mouse.up();
}
/** What this browser keeps, straight from IndexedDB. */
type Kept = { id: string; home?: string; movedTo?: string; recs?: { item: { kind: string; ex?: boolean; gone?: unknown } }[] };
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Kept[]>((done) => {
        const open = indexedDB.open('sprawl');
        open.onsuccess = () => {
          const all = open.result.transaction('boards').objectStore('boards').getAll();
          all.onsuccess = () => {
            open.result.close();
            done(all.result as Kept[]);
          };
        };
      })
  );
const inkOn = async (page: Page, id: string) =>
  (await kept(page)).find((b) => b.id === id)?.recs?.filter((r) => r.item.kind === 'ink' && !r.item.gone).length ?? 0;
const idOf = (page: Page) => new URL(page.url()).pathname.split('/')[2]!;

async function pressShare(page: Page) {
  if (page.viewportSize()!.width < 760) {
    await page.getByRole('button', { name: /menu$/ }).click();
    await page.getByRole('menuitem', { name: 'Share' }).click();
  } else await page.getByRole('button', { name: 'Share', exact: true }).click();
}
const panel = (page: Page) => page.getByRole('dialog', { name: 'Share this board' });
let n = 0;
async function signUp(page: Page) {
  await page.fill('#name', 'Share Test');
  await page.fill('#email', `share-test-${Date.now()}-${n++}@example.com`);
  await page.fill('#password', 'share-test-password');
  await page.getByRole('button', { name: 'Create account' }).click();
}

describe.concurrent.each([
  ['1440', WIDE],
  ['390', PHONE]
])('at %s px', (_name, view) => {
  it('keeps a stroke when the page is left right away', async ({ expect }) => {
    for (const how of ['address', 'link', 'close'] as const) {
      const page = await visit('/', view);
      await ready(page);
      await page.waitForTimeout(300);
      const before = await inkOn(page, 'first');
      expect(before).toBe(0);
      await stroke(page, 200, 420);
      await stroke(page, 100, 500);
      let next = page;
      if (how === 'address') await page.goto(`${base}/boards`);
      else if (how === 'link') await page.locator('.wall a[href="/boards"], a[href="/boards"]').last().click();
      else {
        await page.close();
        next = await page.context().newPage();
        next.setDefaultTimeout(15_000);
        await next.goto(`${base}/boards`);
      }
      await next.locator('.board-list').waitFor();
      expect(await next.locator('.board-list').innerText(), how).toContain('The first board');
      // The board's own drawings, and the 2 new strokes.
      const drawings = (await kept(next)).find((b) => b.id === 'first')!.recs!.filter((r) => r.item.kind === 'ink' && !r.item.gone);
      const plain = await inkOnFresh(view);
      expect(drawings.length - plain, how).toBe(2);
      await page.context().close();
    }
  });

  it('goes from drawing to a shared board that a guest draws on', async ({ expect }) => {
    const owner = await visit('/', view);
    await ready(owner);
    await stroke(owner, 200, 420);
    await expect.poll(() => inkOn(owner, 'first')).toBeGreaterThan(0);
    const drawn = await inkOn(owner, 'first');
    await pressShare(owner);
    await owner.getByText('Sharing needs an account').waitFor();
    await shot(owner, 'sign-up');
    await signUp(owner);

    await panel(owner).waitFor();
    await owner.getByText('is now in your account').waitFor();
    expect(new URL(owner.url()).pathname).toMatch(/^\/b\//);
    const id = idOf(owner);
    expect(await inkOn(owner, id)).toBe(drawn);
    for (const _ of [0, 1]) await panel(owner).getByRole('button', { name: 'Turn on' }).first().click().then(() => owner.waitForTimeout(700));
    const address = (name: string) => panel(owner).getByRole('textbox', { name }).inputValue();
    const [edit, look] = [await address('Link to edit'), await address('Link to look')];
    await shot(owner, 'panel');
    await panel(owner).getByRole('button', { name: 'Close' }).click();
    expect(owner.url()).not.toContain('share=');

    const [looker, guest] = await Promise.all([visit(look, PHONE), visit(edit, PHONE)]);
    await ready(looker);
    expect(await looker.getByRole('button', { name: 'Black marker' }).count()).toBe(0);
    await guest.getByLabel('Your name').fill('Omar');
    await guest.getByRole('button', { name: 'Start drawing' }).click();
    await guest.getByRole('button', { name: 'Green marker' }).click();
    await stroke(guest, 250, 300);
    await shot(guest, 'guest');
    // The owner is alone at first, so asks only every 15 seconds.
    await expect.poll(() => inkOn(owner, id), { timeout: 25_000, interval: 300 }).toBe(drawn + 1);
    await expect.poll(() => inkOn(looker, `link-${look.split('/s/')[1]}`), { timeout: 20_000, interval: 300 }).toBe(drawn + 1);
    await owner.waitForTimeout(600);
    await Promise.all([shot(owner, 'owner-after'), shot(looker, 'look')]);

    // The front page still has the work, says where it is, and shares it.
    await owner.goto(`${base}/`);
    await owner.getByText('This board is in your account now.').waitFor();
    await shot(owner, 'front-after');
    expect(await owner.getByRole('link', { name: 'Open it at its own address' }).getAttribute('href')).toBe(`/b/${id}`);
    await pressShare(owner);
    await panel(owner).getByRole('textbox', { name: 'Link to edit' }).waitFor();
    expect(await panel(owner).getByRole('textbox', { name: 'Link to edit' }).inputValue()).toBe(edit);
    await Promise.all([owner, looker, guest].map((p) => p.context().close()));
  });

  it('answers every press of Share, also on boards nobody changed', async ({ expect }) => {
    const page = await visit('/', view);
    await ready(page);
    // Signed out, on the untouched first board: there and back.
    await pressShare(page);
    await page.getByText('Sharing needs an account').waitFor();
    await page.getByRole('link', { name: 'Back to the board' }).click();
    await ready(page);
    await pressShare(page);
    await page.getByText('Sharing needs an account').waitFor();
    await signUp(page);
    await panel(page).waitFor();
    // Signed in, on an untouched sample.
    await page.goto(`${base}/samples/duluth`);
    await ready(page);
    await pressShare(page);
    await panel(page).waitFor();
    expect(new URL(page.url()).pathname).toMatch(/^\/b\//);
    await page.getByText('“Tucson to Duluth” is now in your account').waitFor();
    await shot(page, 'sample');
    // Without a connection there is a message instead.
    await page.goto(`${base}/samples/bridge`);
    await ready(page);
    await page.context().setOffline(true);
    await pressShare(page);
    await page.getByText('This board can’t be shared yet.').waitFor();
    await shot(page, 'offline');
    await page.context().close();
  });

  it('says that a board moved after signing up without sharing', async ({ expect }) => {
    const page = await visit('/', view);
    await ready(page);
    await stroke(page, 200, 420);
    const drawn = await inkOn(page, 'first');
    await page.goto(`${base}/sign-up`);
    await signUp(page);
    await page.getByText('Now in your account:').waitFor();
    await shot(page, 'arrived');
    await page.getByRole('link', { name: 'The first board' }).first().waitFor();
    await page.goto(`${base}/`);
    await page.getByText('This board is in your account now.').waitFor();
    await page.getByRole('link', { name: 'Open it at its own address' }).click();
    await page.waitForURL(/\/b\//);
    await ready(page);
    expect(await inkOn(page, idOf(page))).toBe(drawn);
    await page.context().close();
  });
});

/** How many drawings the first board comes with, counted once per layout. */
const fresh = new Map<View, Promise<number>>();
function inkOnFresh(view: View) {
  if (!fresh.has(view))
    fresh.set(
      view,
      (async () => {
        const page = await visit('/', view);
        await ready(page);
        // Naming the board keeps it without drawing on it.
        const name = page.getByRole('textbox', { name: 'Board name' });
        await name.fill('Counted');
        await name.press('Enter');
        await page.waitForTimeout(600);
        const count = await inkOn(page, 'first');
        await page.context().close();
        return count;
      })()
    );
  return fresh.get(view)!;
}

it('had no errors on any page', () => expect(errors).toEqual([]));
