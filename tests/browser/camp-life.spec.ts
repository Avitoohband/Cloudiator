import { expect, test, type Page } from './fixtures';
import { emptyWorld, routeLiveReads } from './live-routes';
import { campReady, openMenu, quietArrivals } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const morning = Date.UTC(2026, 11, 5, 8);
const evening = Date.UTC(2026, 11, 5, 10, 40);
const gameDay = 4 * 60 * 60 * 1_000;
const animals = {
  cat: { name: 'Pet cat', line: 'The cat purrs.', x: 24.5, y: 32.5 },
  dog: { name: 'Pet dog', line: 'The dog wags its tail.', x: 29.5, y: 31.5 },
  rabbit: { name: 'Pet rabbit', line: 'The rabbit twitches its nose.', x: 11.5, y: 26.5 },
  bird: { name: 'Pet bird', line: 'The bird chirps.', x: 33.5, y: 27.5 },
} as const;
type Animal = keyof typeof animals;

const scene = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const life = async (page: Page) => (await scene(page)).campLife;
const control = (page: Page, animal: Animal) => page.getByRole('button', { name: animals[animal].name, exact: true });
const bubble = (page: Page) => page.getByTestId('camp-animal-bubble');
const firstFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const freeze = (page: Page, ms: number) => page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);
const application = (page: Page) => page.getByRole('application');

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

async function centerAnimal(page: Page, animal: Animal) {
  const { x, y } = animals[animal];
  await camera(page, x, y, 2);
  await expect(control(page, animal)).toHaveCount(1);
}

async function pointAt(page: Page, animal: Animal) {
  const sprite = (await life(page)).animals.find(candidate => candidate.id === animal && candidate.interactive);
  expect(sprite, `${animal} is drawn and can be petted`).toBeDefined();
  const box = (await page.locator('canvas').boundingBox())!;
  return { x: box.x + sprite!.screen.x, y: box.y + sprite!.screen.y };
}

async function expectReaction(page: Page, animal: Animal) {
  await expect(bubble(page)).toHaveText(animals[animal].line);
  const live = page.getByTestId('camp-animal-talk-live');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText(animals[animal].line);
  expect((await life(page)).animals.filter(actor => actor.reacting).map(actor => actor.id)).toEqual([animal]);
}

test.describe('wildlife and the evening crowd in camp', () => {
  test.skip(production, 'The camera, game-day controls and rendered positions use the development camp harness.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
    test.setTimeout(60_000);
  });

  test('pets every species with mouse or touch and uses the still reaction in reduced motion', async ({ page }, info) => {
    await openQuietCamp(page);
    for (const animal of Object.keys(animals) as Animal[]) {
      await centerAnimal(page, animal);
      const idle = (await life(page)).animals.find(actor => actor.id === animal)!;
      const point = await pointAt(page, animal);
      if (info.project.name === 'mobile') {
        const hit = (await control(page, animal).boundingBox())!;
        expect(hit.width).toBeGreaterThanOrEqual(44);
        expect(hit.height).toBeGreaterThanOrEqual(44);
        await page.touchscreen.tap(point.x, point.y);
      } else {
        await page.mouse.move(point.x, point.y);
        await expect.poll(async () => (await life(page)).ring).toBe(animal);
        await page.mouse.click(point.x, point.y);
      }
      await expectReaction(page, animal);
      const reacting = () => life(page).then(value => value.animals.find(actor => actor.id === animal)!);
      const pose = await reacting();
      expect(pose).toMatchObject({ x: idle.x, y: idle.y });
      expect(pose.frame).not.toBe(idle.frame);
      await firstFrames(page);
      expect(await reacting()).toMatchObject({ x: pose.x, y: pose.y, frame: pose.frame });
      const bounds = (await bubble(page).boundingBox())!;
      const viewport = page.viewportSize()!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(await page.evaluate(({ x, y, width, height }) => document.elementFromPoint(x + width / 2, y + height / 2) instanceof HTMLCanvasElement, bounds)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(bubble(page)).toHaveCount(0);
    }
  });

  test('keyboard focus holds a moving animal and returns to camp when it leaves view', async ({ page }) => {
    await openQuietCamp(page, { motion: 'no-preference' });
    await centerAnimal(page, 'cat');
    const catPosition = async () => {
      const cat = (await life(page)).animals.find(actor => actor.id === 'cat')!;
      return [cat.x, cat.y];
    };
    const first = await catPosition();
    await expect.poll(catPosition).not.toEqual(first);
    const cat = control(page, 'cat');
    await cat.focus();
    await expect(cat).toBeFocused();
    await expect.poll(async () => (await life(page)).ring).toBe('cat');
    const held = await catPosition();
    await firstFrames(page);
    expect(await catPosition()).toEqual(held);
    await cat.press('Enter');
    await expectReaction(page, 'cat');
    await page.keyboard.press('Escape');
    await expect(bubble(page)).toHaveCount(0);
    await expect(cat).toBeFocused();
    await cat.press('Space');
    await expectReaction(page, 'cat');
    await camera(page, 4, 4, 3);
    await expect(cat).toHaveCount(0);
    await expect(bubble(page)).toHaveCount(0);
    await expect(application(page)).toBeFocused();
  });

  test('moves the sole reaction to the next animal and dismisses it when Settings covers camp', async ({ page }) => {
    await openQuietCamp(page);
    await camera(page, 27, 31, 1);
    await control(page, 'cat').press('Enter');
    await expect(bubble(page)).toHaveText(animals.cat.line);
    await control(page, 'dog').press('Space');
    await expectReaction(page, 'dog');
    await expect(bubble(page)).toHaveCount(1);
    await openMenu(page, 'Settings');
    await expect(bubble(page)).toHaveCount(0);
  });

  test('lets a live visitor pet an animal without sending a game command', async ({ page, context }) => {
    const commands: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/functions/v1/game-command')) {
        commands.push(request.url());
      }
    });
    await routeLiveReads(context, { world: emptyWorld(morning), serverNowMs: () => morning });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/');
    await campReady(page);
    await centerAnimal(page, 'cat');
    await control(page, 'cat').press('Enter');
    await expectReaction(page, 'cat');
    await expect(bubble(page)).toHaveCount(0);
    expect(commands).toEqual([]);
  });

  test('pans through an animal or pinches around it without petting it', async ({ page }, info) => {
    await openQuietCamp(page);
    await centerAnimal(page, 'cat');
    const { x, y } = await pointAt(page, 'cat');
    const before = (await scene(page)).camera;
    if (info.project.name === 'mobile') {
      const cdp = await page.context().newCDPSession(page);
      const fingers = (spread: number) => [{ x: x + 30 - spread, y, id: 1 }, { x: x + 30 + spread, y, id: 2 }];
      try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) });
        for (let spread = 35; spread <= 60; spread += 5) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(spread) });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally { await cdp.detach(); }
      await expect.poll(async () => (await scene(page)).camera.zoom).toBeGreaterThan(before.zoom);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 70, y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await scene(page)).camera.centerX).not.toBe(before.centerX);
    }
    expect((await life(page)).animals.filter(actor => actor.reacting)).toEqual([]);
    await expect(bubble(page)).toHaveCount(0);
  });

  test('renders a stable rear crowd each quiet evening within the device limits', async ({ page }, info) => {
    await openQuietCamp(page);
    const cap = info.project.name === 'mobile' ? 2 : 4;
    await camera(page, 25, 24, 0.5);
    const day = await life(page);
    expect(day.crowd).toEqual([]);
    expect(day.animals.length).toBeGreaterThan(0);
    expect(day.animals.length).toBeLessThanOrEqual(cap);
    expect((await scene(page)).players).toBe(0);

    await freeze(page, evening);
    const crowd = () => life(page).then(value => value.crowd.map(({ id, x, y, npcId }) => ({ id, x, y, npcId })));
    await expect.poll(async () => (await crowd()).length).toBe(cap);
    const first = await crowd();
    expect(new Set(first.map(({ x, y }) => `${x},${y}`)).size).toBe(cap);
    expect((await life(page)).animals.length).toBeLessThanOrEqual(cap);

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
