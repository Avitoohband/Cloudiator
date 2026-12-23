import { expect, test, type BrowserContext, type Page } from './fixtures';
import type { FindFoxValue, GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import { ownerFixture } from '../fixtures/domain';
import { SUPABASE_URL, emptyWorld, isPresence, routeLiveReads, seedSession } from './live-routes';
import { campReady, quietArrivals } from './shell-helpers';
import { captureTaskShot } from './task-shots';
import { foxDay, foxPeekAt } from '../../src/game/fox';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const morning = Date.UTC(2026, 11, 5, 8);
const evening = Date.UTC(2026, 11, 5, 10, 40);
const gameDay = 4 * 60 * 60 * 1_000;
const scene = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const life = async (page: Page) => (await scene(page)).campLife;
const firstFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const freeze = (page: Page, ms: number) => page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);

async function camera(page: Page, x: number, y: number, zoom = 1) {
  await page.evaluate(at => window.__cloudiatorCamp!.centerOn(...at), [x, y, zoom] as const);
  await firstFrames(page);
}

async function openQuietCamp(page: Page, { date = morning, motion = 'reduce' }: { date?: number; motion?: 'reduce' | 'no-preference' } = {}) {
  await page.emulateMedia({ reducedMotion: motion });
  await page.goto('/game/?mode=fixture&as=visitor');
  await campReady(page);
  await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true && !!window.__cloudiatorCamp?.world());
  await page.evaluate(at => {
    const camp = window.__cloudiatorCamp!;
    const world = camp.world()!;
    camp.setWorld({ ...world, actors: [] });
    camp.freezeClock(at);
  }, date);
}

// 2.0.7: the camp's own cat, dog, rabbit and bird left (Avi: "the only pets are those players owns"; tests/browser/pets.spec.ts has the
// players' pets in camp). The evening crowd stays as it was.
test.describe('the evening crowd in camp', () => {
  test.skip(production, 'The camera, game-day controls and rendered positions use the development camp harness.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
    test.setTimeout(60_000);
  });

  test('renders a stable rear crowd each quiet evening within the device limits', async ({ page }, info) => {
    await openQuietCamp(page);
    const cap = info.project.name === 'mobile' ? 2 : 4;
    await camera(page, 25, 24, 0.5);
    const day = await life(page);
    expect(day.crowd).toEqual([]);
    // No animal of its own: in a camp with nobody in it, nothing to pet.
    expect((await scene(page)).pets).toEqual([]);
    expect(day.controls).toEqual([]);
    await expect(page.getByTestId('pet-control')).toHaveCount(0);
    expect((await scene(page)).players).toBe(0);

    await freeze(page, evening);
    const crowd = () => life(page).then(value => value.crowd.map(({ id, x, y, npcId }) => ({ id, x, y, npcId })));
    await expect.poll(async () => (await crowd()).length).toBe(cap);
    const first = await crowd();
    expect(new Set(first.map(({ x, y }) => `${x},${y}`)).size).toBe(cap);

    await page.reload();
    await campReady(page);
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true && !!window.__cloudiatorCamp?.world());
    await page.evaluate(at => {
      const camp = window.__cloudiatorCamp!;
      camp.setWorld({ ...camp.world()!, actors: [] });
      camp.freezeClock(at);
    }, evening + 30_000);
    await camera(page, 25, 24, 0.5);
    await expect.poll(crowd).toEqual(first);
    await freeze(page, morning + gameDay);
    await expect.poll(crowd).toEqual([]);
    await freeze(page, evening + gameDay);
    await expect.poll(async () => (await crowd()).length).toBe(cap);
    expect(await crowd()).not.toEqual(first);
  });

  for (const frozen of [false, true]) {
    const clockMode = frozen ? 'with the film clock frozen at startup' : 'after ordinary clock sync';
    test(`shows townsfolk on a quiet Tuesday game evening ${clockMode}`, async ({ page, context }, info) => {
      const quietEvening = Date.UTC(2026, 11, 1, 18, 50);
      await routeLiveReads(context, { world: emptyWorld(quietEvening), rulesVersion: 'v4', serverNowMs: () => quietEvening });
      if (frozen) await page.addInitScript(at => {
        let shell: typeof window.__cloudiatorShell;
        Object.defineProperty(window, '__cloudiatorShell', {
          configurable: true,
          get: () => shell,
          set(next: typeof shell) {
            shell = next;
            shell?.clock.freeze(at);
          },
        });
      }, quietEvening);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/game/');
      await campReady(page);
      await camera(page, 25, 24, 0.5);

      const cap = info.project.name === 'mobile' ? 2 : 4;
      await expect.poll(async () => (await life(page)).crowd.length).toBe(cap);
      if (frozen) expect(await page.evaluate(() => window.__cloudiatorShell!.clock.frozen())).toBe(quietEvening);
      const camp = await scene(page);
      expect(camp.tournament.spectators).toEqual([]);
      expect(camp.players).toBe(0);
    });
  }
});

// 2.0.7 Task 10 fix round 1: the development art gallery (public/assets/gallery.html, refused in the export) still plays every section
// after the camp's own animals left the manifest: no script error, and no section left empty.
test.describe('the development art gallery', () => {
  test.skip(production, 'The art gallery is development-only: the export refuses it (scripts/verify-static.mjs).');
  test('renders every section and the camp map with no error', async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    // A missing file is named by its address (Chrome's console line does not say which).
    page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`); });
    page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()}: ${new URL(response.url()).pathname}`); });
    await page.goto('/assets/gallery.html');
    await expect(page.locator('#status')).toContainText('atlases', { timeout: 60_000 });
    // The script runs to its last grid (the icons) or stops at an error.
    await expect.poll(async () => errors.length > 0 || (await page.locator('#icon-grid .card').count()) > 0, { timeout: 30_000 }).toBe(true);
    expect(errors).toEqual([]);
    const empty = await page.locator('section .row').evaluateAll(rows => rows.filter(row => row.childElementCount === 0)
      .map(row => row.closest('section')?.querySelector('h2')?.textContent ?? row.id));
    expect(empty, 'sections with nothing in them').toEqual([]);
    for (const grid of ['#npc-grid', '#seasonal-grid', '#creature-grid', '#effect-grid', '#icon-grid']) {
      expect(await page.locator(`${grid} .card`).count(), grid).toBeGreaterThan(0);
    }
    await page.locator('#map-select').selectOption('camp');
    await expect(page.locator('#map-life')).toBeChecked();
    await page.evaluate(() => new Promise(resolve => { let n = 0; const tick = () => (++n < 10 ? requestAnimationFrame(tick) : resolve(n)); requestAnimationFrame(tick); }));
    expect(await page.locator('#map-canvas').evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

// 2.0.7 Task 13: something red behind a tree outside the fence (src/game/fox.ts). A signed-in player's first tap of a game day sends
// `find-fox` and shows the prize's words; already-found, a visitor or a failure only makes the tail dart away. Its hidden button
// (a real control, there only while the tail is out) does what a tap does.
test.describe('the fox behind a tree', () => {
  test.skip(production, 'The frozen game-day clock, the camera and the fox state use the development camp harness.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
    test.setTimeout(90_000);
  });
  const hint = 'Something red moves behind a tree';
  const day0 = Date.UTC(2026, 11, 5, 8);
  /** A time on the day of `at` (at or after it) when the tail rests out: 0.3 s into a peek, in its rest pose. */
  const tailOut = (at: number) => {
    const peek = foxPeekAt(at, foxDay(at));
    return (peek >= at ? peek : foxPeekAt(at + 30_000, foxDay(at))) + 300;
  };
  const fox = async (page: Page) => (await scene(page)).fox!;
  const bubble = (page: Page) => page.locator('[data-testid="npc-bubble"][data-npc="fox"]');

  /** The find-fox server: answers in order (a held one waits for `release`), recording every find sent. */
  async function foxServer(context: BrowserContext, answers: { status: number; body: unknown }[]) {
    const sent: GameCommand[] = [];
    let release: () => void = () => {};
    const held = { on: false, gate: Promise.resolve() };
    await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
      const request = route.request();
      if (request.method() !== 'POST' || isPresence(request)) return route.fallback();
      const command = request.postDataJSON() as GameCommand;
      if (command.kind !== 'find-fox') return route.fallback();
      sent.push(command);
      const answer = answers.shift() ?? { status: 503, body: { ok: false, code: 'unavailable' } };
      if (held.on) await held.gate;
      return route.fulfill({ status: answer.status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(answer.body) });
    });
    return {
      sent,
      hold() { held.on = true; held.gate = new Promise<void>(resolve => { release = resolve; }); },
      release() { held.on = false; release(); },
    };
  }
  const found = (value: FindFoxValue, id = 'receipt') => ({ status: 200, body: { ok: true, receiptId: id, value } });

  async function openFoxCamp(page: Page, context: BrowserContext, { signedIn, motion, at, answers = [] }:
    { signedIn: boolean; motion: 'reduce' | 'no-preference'; at: number; answers?: { status: number; body: unknown }[] }) {
    if (signedIn) await seedSession(context);
    const owner = signedIn ? { ...structuredClone(ownerFixture) } : undefined;
    await routeLiveReads(context, { world: emptyWorld(at), serverNowMs: () => at, ...(owner ? { owner } : {}) });
    // After the live reads' route, so it answers first (and hands every other command back).
    const server = await foxServer(context, answers);
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('/game/');
    await campReady(page);
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true && !!window.__cloudiatorCamp?.state()?.fox);
    await moveTo(page, at);
    return server;
  }
  /** Freezes the game clock at `at` and puts the camera on that day's tree. */
  async function moveTo(page: Page, at: number, zoom = 1) {
    await freeze(page, at);
    await expect.poll(async () => (await fox(page)).tree).toBeTruthy();
    await firstFrames(page);
    const [x, y] = (await fox(page)).tree.split('@')[1].split(',').map(Number);
    await camera(page, x, y, zoom);
  }
  /** A tap (a phone's touch, else a click) on the middle of the drawn tail. */
  async function tapTail(page: Page, phone: boolean) {
    const { tail } = await fox(page);
    const { camera: cam } = await scene(page);
    const canvas = (await page.locator('canvas').boundingBox())!;
    const at = { x: canvas.x + (tail.x + tail.width / 2 - cam.worldView.x) * cam.zoom, y: canvas.y + (tail.y + tail.height / 2 - cam.worldView.y) * cam.zoom };
    if (phone) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
  }

  test('a player\'s first tap finds it: the prize\'s words once, and a tap on its way sends nothing', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const at = tailOut(day0);
    const server = await openFoxCamp(page, context, { signedIn: true, motion: 'no-preference', at,
      answers: [found({ prize: 'gold', gold: 22, soldFor: 0 }, 'r1'), found({ prize: 'stamina-potion', gold: 0, soldFor: 8 }, 'r2')] });
    await expect.poll(async () => (await fox(page)).frame).toBe('fox-tail/2');
    expect((await fox(page)).shown).toBe(true);
    await expect(page.getByRole('button', { name: hint })).toBeAttached();
    await captureTaskShot(page, `task13-${info.project.name}-tail-day.png`);

    server.hold();
    await tapTail(page, phone);
    await expect.poll(() => server.sent.length).toBe(1);
    await expect.poll(async () => (await fox(page)).held).toBe(true);
    await tapTail(page, phone);
    await page.getByRole('button', { name: hint }).dispatchEvent('click');
    await page.waitForTimeout(300);
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toEqual({ kind: 'find-fox', operationId: expect.any(String) });
    server.release();
    await expect(bubble(page)).toContainText('A red fox! It dropped 22 gold and ran.');
    await expect(page.getByTestId('npc-talk-live')).toHaveText('A red fox! It dropped 22 gold and ran.');
    await expect.poll(async () => (await fox(page)).darting).toBe(true);
    await expect(page.getByRole('button', { name: hint })).toHaveCount(0);
    // The dart: the tail pulls back (frames 1, 0) and is gone.
    await expect.poll(async () => (await fox(page)).frame).toBeNull();
    await captureTaskShot(page, `task13-${info.project.name}-found-words.png`);

    // The next game day: another tree, another find (a potion that did not fit, sold).
    const firstTree = (await fox(page)).tree;
    await moveTo(page, tailOut(day0 + 86_400_000));
    expect((await fox(page)).tree).not.toBe(firstTree);
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await tapTail(page, phone);
    await expect(bubble(page)).toContainText('A red fox! It dropped a stamina potion and ran. Your bag was full, so you got 8 gold.');
    expect(server.sent).toHaveLength(2);
  });

  test('already found, or a failed find, only makes it dart away', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const server = await openFoxCamp(page, context, { signedIn: true, motion: 'no-preference', at: tailOut(day0),
      answers: [{ status: 409, body: { ok: false, code: 'already-found' } }, { status: 503, body: { ok: false, code: 'unavailable' } }, found({ prize: 'health-potion', gold: 0, soldFor: 0 }, 'r3')] });
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await tapTail(page, phone);
    await expect.poll(() => server.sent.length).toBe(1);
    await expect.poll(async () => (await fox(page)).darting).toBe(true);
    await page.waitForTimeout(300);
    await expect(bubble(page)).toHaveCount(0);
    await expect(page.getByTestId('npc-talk-live')).toHaveText('');
    // Later that day the tail is back; a tap darts it again and sends nothing (found today).
    await moveTo(page, tailOut(day0 + 120_000));
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await tapTail(page, phone);
    await expect.poll(async () => (await fox(page)).darting).toBe(true);
    expect(server.sent).toHaveLength(1);

    // The next day the find fails (503): a dart and no words; the day's next tap tries again with the same operation.
    await moveTo(page, tailOut(day0 + 86_400_000));
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await tapTail(page, phone);
    await expect.poll(() => server.sent.length).toBe(2);
    await expect.poll(async () => (await fox(page)).darting).toBe(true);
    await page.waitForTimeout(300);
    await expect(bubble(page)).toHaveCount(0);
    await moveTo(page, tailOut(day0 + 86_400_000 + 120_000));
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await tapTail(page, phone);
    await expect(bubble(page)).toContainText('A red fox! It dropped a health potion and ran.');
    const operations = server.sent.map(command => (command as { operationId: string }).operationId);
    expect(operations).toHaveLength(3);
    expect(operations[2]).toBe(operations[1]);
    expect(operations[1]).not.toBe(operations[0]);
  });

  test('a visitor\'s tap only makes it dart away, and sends nothing', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const server = await openFoxCamp(page, context, { signedIn: false, motion: 'no-preference', at: tailOut(day0) });
    await expect.poll(async () => (await fox(page)).shown).toBe(true);
    await expect(page.getByRole('button', { name: hint })).toBeAttached();
    await tapTail(page, phone);
    await expect.poll(async () => (await fox(page)).darting).toBe(true);
    await expect(page.getByRole('button', { name: hint })).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(server.sent).toEqual([]);
    await expect(bubble(page)).toHaveCount(0);
  });

  test('reduced motion: the tail rests still, in evening art at night, and its hidden button does what a tap does', async ({ page, context }, info) => {
    const between = foxPeekAt(day0, foxDay(day0)) - 5_000;
    const server = await openFoxCamp(page, context, { signedIn: true, motion: 'reduce', at: between, answers: [found({ prize: 'gold', gold: 22, soldFor: 0 }, 'r4')] });
    for (const at of [between, between + 2_000, between + 7_000, between + 11_000]) {
      await freeze(page, at);
      await firstFrames(page);
      expect((await fox(page)).frame).toBe('fox-tail/2');
    }
    const evening = Date.UTC(2026, 11, 5, 10, 40);
    await moveTo(page, evening, 2);
    await expect.poll(async () => (await fox(page)).frame).toBe('fox-tail-evening/2');
    await captureTaskShot(page, `task13-${info.project.name}-tail-evening.png`);

    const button = page.getByRole('button', { name: hint });
    await button.focus();
    await expect.poll(async () => (await fox(page)).focused).toBe(true);
    await page.keyboard.press('Enter');
    await expect(bubble(page)).toContainText('A red fox! It dropped 22 gold and ran.');
    expect(server.sent).toHaveLength(1);
    await expect.poll(async () => (await fox(page)).frame).toBeNull();
    await expect(button).toHaveCount(0);
    await expect(page.locator('[role="application"]')).toBeFocused();
  });
});
