import { expect, test, type Page } from './fixtures';
import { emptyWorld, routeLiveReads } from './live-routes';
import { campReady, quietArrivals } from './shell-helpers';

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
