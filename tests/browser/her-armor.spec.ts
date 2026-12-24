// 2.0.8 her armor (plan Task 5, Review Focus 2 and 5): her sheet loads only where a woman in armor is drawn. The fixture preview's camp
// (Camilla in the level 30 set, Junia in the early heavy set, and the crowd's women in early armor) fetches it once, and her sprites then
// draw her frames. A camp without women in armor never asks for it; a woman who arrives wears the shared cut until it is in, and keeps
// it when it fails (ruling R5). Her profile card and the fitting room ("Try this look") draw from it. Every case needs the development
// server (the fixture preview, the camp harness or routed reads), so the production run skips them all. Review shots for Avi go to
// test-results/her-armor/<name>-<project>.png.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page, type TestInfo } from './fixtures';
import type { Sku } from '../../supabase/functions/_shared/contracts/payments';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { WEAPON_SKINS, type WeaponSkinId } from '../../supabase/functions/_shared/domain/weapon-skins';
import { itemFixture, ownerFixture, worldFixture } from '../fixtures/domain';
import { HER_ARMOR_ACTORS, HER_SET_30 } from '../fixtures/her-armor';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, pageTo, quietArrivals } from './shell-helpers';
import { openSection } from './section-helpers';
import { showChoice } from './show-choice';
import { openShopTab, supporterFlow } from './supporter-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const SKIP = 'The fixture preview, the camp harness and routed reads need the development server (the production build refuses them).';
const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as {
  actors: { gladiator: { her: { atlas: string } } }; atlases: Record<string, { image: string; data: string }> };
const HER = manifest.actors.gladiator.her.atlas;
const HER_IMAGE = `/assets/${manifest.atlases[HER].image}`;
const HER_FRAMES = (JSON.parse(readFileSync(`public/assets/${manifest.atlases[HER].data}`, 'utf8')) as { frames: Record<string, unknown> }).frames;
/** A request for her sheet's image, whatever its hash (a later redraw changes it). */
const isHerSheet = (url: string) => /^\/assets\/actors\/her\.[0-9a-f]+\.png$/.test(new URL(url).pathname);
const [CAMILLA, JUNIA] = HER_ARMOR_ACTORS;
const FEMALE = { body: 'female', hair: 'long', skin: 1, hairColor: 2, cloth: 3 } as const;
const MALE = { body: 'male', hair: 'short', skin: 2, hairColor: 0, cloth: 4 } as const;
/** The early heavy set as catalog items (the fitting room reads the worn items). */
const KIT = ['sword:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'heavy-armor:1:common', 'heavy-boots:1:common'];

/** Saves the review shot in the test's output folder, then copies it to test-results/her-armor/<name>-<project>.png for Avi. */
async function shot(target: { screenshot(options: { path: string }): Promise<unknown> }, name: string, info: TestInfo) {
  const file = `${name}-${info.project.name}.png`;
  await target.screenshot({ path: info.outputPath(file) });
  mkdirSync('test-results/her-armor', { recursive: true });
  copyFileSync(info.outputPath(file), `test-results/her-armor/${file}`);
}

test.beforeEach(async ({ page }, info) => {
  // Desktop keeps the project's 1280 x 720; the phone project is a 360 px wide screen.
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
});

/** Counts the requests for her sheet, and collects page errors and Phaser's warnings about a missing texture or frame. */
function watch(page: Page) {
  const sheets: string[] = [], problems: string[] = [];
  page.on('request', request => { if (isHerSheet(request.url())) sheets.push(request.url()); });
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'warning' && /missing|not found/i.test(message.text())) problems.push(`console warning: ${message.text()}`);
  });
  return { sheets, problems };
}

const layersOf = (page: Page, id: string) => page.evaluate(i => window.__cloudiatorCamp!.actorLayers(i), id);
const drawnOf = (page: Page, id: string) => page.evaluate(i => window.__cloudiatorCamp!.state()!.actors.find(a => a.id === i) ?? null, id);
/** The ids of a camp gladiator's sprites drawn from her sheet. */
const herSprites = async (page: Page, id: string) => ((await layersOf(page, id)) ?? []).filter(l => l.texture === HER).map(l => l.id);

async function centreOn(page: Page, id: string) {
  const at = (await drawnOf(page, id))!;
  await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 4), { x: at.x, y: at.y });
  await page.waitForTimeout(400);
}

async function openFixtureCamp(page: Page) {
  await quietArrivals(page.context());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
}

/** An idle camp gladiator of the routed world. */
const actorOf = (name: string, gear: readonly string[], appearance: PublicActor['appearance']): PublicActor => ({ ...structuredClone(worldFixture.actors[0]),
  gladiatorId: randomUUID(), name, classId: 'duelist', league: 'silver', level: 30, location: 'camp', activityId: null, activityStatus: 'idle',
  startsAtMs: null, endsAtMs: null, visibleStage: null, appearance, equipmentSilhouettes: [...gear] as PublicActor['equipmentSilhouettes'] });

/** A routed (live-read) camp of the owner and `crowd`, with no fixture crowd around them. */
async function openRoutedCamp(page: Page, context: BrowserContext, crowd: PublicActor[]) {
  await seedSession(context);
  await quietArrivals(context);
  await routeLiveReads(context, { owner: structuredClone(ownerFixture), world: { ...structuredClone(worldFixture), actors: [structuredClone(worldFixture.actors[0]), ...crowd] } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
}

test.describe('the camp loads her sheet once, only for a woman in armor', () => {
  test.skip(production, SKIP);

  test('the fixture camp fetches her sheet once and her sprites draw her frames', async ({ page }, info) => {
    const { sheets, problems } = watch(page);
    await openFixtureCamp(page);
    const cases = [
      // Her fill under each weapon and shield she carries (Task 15) goes first, under her body.
      { who: CAMILLA, hers: ['her-fill-gear-summit-shield', 'her-fill-gear-sunbreak-blade', 'her-body', 'her-gear-crest-boots', 'her-gear-summit-plate',
        'her-helm-hair-ponytail', 'her-gear-sunbreak-helm'] },
      { who: JUNIA, hers: ['her-fill-weapon-sword', 'her-fill-offhand-shield', 'her-body', 'her-armor-heavy', 'her-skirt', 'her-helm-hair-long',
        'her-head-helmet', 'her-head-helmet-crest'] },
    ];
    for (const { who, hers } of cases) {
      await expect.poll(() => herSprites(page, who.gladiatorId), { timeout: 20_000, message: who.name }).toEqual(hers);
      const ids = ((await layersOf(page, who.gladiatorId)) ?? []).map(l => l.id);
      // Her cut, not the shared one: no shared body, armor or helmet stands in for hers (her sleep layers are the shared base).
      expect(ids.filter(id => /^(armor-|head-|gear-(summit-plate|sunbreak-helm|crest-boots))/.test(id)), who.name).toEqual([]);
      // What shows now: her layers at the frame drawn, each a frame of her sheet.
      const drawn = (await drawnOf(page, who.gladiatorId))!;
      const shown = drawn.layers.filter(id => id.startsWith('her-'));
      expect(shown.length, `${who.name} shows ${drawn.layers.join(', ')}`).toBeGreaterThan(0);
      for (const id of shown) expect(HER_FRAMES[`${id}/${drawn.frame}`], `${id}/${drawn.frame}`).toBeDefined();
      await centreOn(page, who.gladiatorId);
      await shot(page, `camp-${who.name.toLowerCase()}`, info);
    }
    // Two women of her own and the crowd's women in early armor: one request for the sheet.
    await page.waitForTimeout(1_000);
    expect(sheets).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  test('a camp without women in armor never asks for it; one who comes wears the shared cut until it is in', async ({ page, context }, info) => {
    const { sheets, problems } = watch(page);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => isHerSheet(url.href), async route => { await held; await route.continue(); });
    const man = actorOf('Atticus', HER_SET_30, MALE), plain = actorOf('Cassia', ['weapon-sword'], FEMALE);
    await openRoutedCamp(page, context, [man, plain]);
    await expect.poll(async () => ((await layersOf(page, man.gladiatorId)) ?? []).some(l => l.id === 'gear-summit-plate'), { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => ((await layersOf(page, plain.gladiatorId)) ?? []).some(l => l.id === 'body-female'), { timeout: 20_000 }).toBe(true);
    await page.waitForTimeout(1_500);
    expect(sheets, 'no woman in armor: her sheet is not asked for').toEqual([]);

    // A woman in the level 30 set comes: the sheet is asked for once, and until it is in she wears the shared cut.
    const woman = actorOf('Camilla', HER_SET_30, FEMALE);
    await page.evaluate(w => { const hook = window.__cloudiatorCamp!, world = hook.world()!; hook.setWorld({ ...world, actors: [...world.actors, w] }); }, woman);
    await expect.poll(() => sheets.length, { timeout: 20_000 }).toBe(1);
    await expect.poll(async () => ((await layersOf(page, woman.gladiatorId)) ?? []).map(l => l.id), { timeout: 20_000 })
      .toEqual(expect.arrayContaining(['body-female', 'gear-summit-plate', 'gear-sunbreak-helm']));
    expect(await herSprites(page, woman.gladiatorId)).toEqual([]);
    const manBefore = await layersOf(page, man.gladiatorId), plainBefore = await layersOf(page, plain.gladiatorId);
    await centreOn(page, woman.gladiatorId);
    await shot(page, 'camp-shared-cut-while-loading', info);

    // The sheet arrives: she is redrawn in her cut; the others keep their sprites as they were.
    release();
    await expect.poll(() => herSprites(page, woman.gladiatorId), { timeout: 20_000 }).toContain('her-body');
    expect(((await layersOf(page, woman.gladiatorId)) ?? []).map(l => l.id)).not.toContain('gear-summit-plate');
    expect(await layersOf(page, man.gladiatorId)).toEqual(manBefore);
    expect(await layersOf(page, plain.gladiatorId)).toEqual(plainBefore);
    await page.waitForTimeout(400);
    await shot(page, 'camp-her-cut-after-loading', info);
    expect(sheets).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  test('a sheet that fails to load keeps her in the shared cut for the visit', async ({ page, context }) => {
    const { sheets, problems } = watch(page);
    await page.route(url => isHerSheet(url.href), route => route.abort());
    const woman = actorOf('Camilla', HER_SET_30, FEMALE);
    await openRoutedCamp(page, context, [woman]);
    await expect.poll(() => sheets.length, { timeout: 20_000 }).toBe(1);
    await expect.poll(async () => ((await layersOf(page, woman.gladiatorId)) ?? []).map(l => l.id), { timeout: 20_000 })
      .toEqual(expect.arrayContaining(['body-female', 'gear-summit-plate', 'gear-sunbreak-helm']));
    await page.waitForTimeout(1_500);
    // Never invisible, never asked again, and the camp goes on (a missing look is not a broken camp).
    expect(await herSprites(page, woman.gladiatorId)).toEqual([]);
    expect(((await layersOf(page, woman.gladiatorId)) ?? []).map(l => l.id)).toContain('body-female');
    expect((await page.evaluate(() => window.__cloudiatorCamp!.state()!)).failed).toBe(false);
    await page.evaluate(() => { const hook = window.__cloudiatorCamp!, world = hook.world()!; hook.setWorld({ ...world, revision: `${world.revision}-again` }); });
    await page.waitForTimeout(800);
    expect(await herSprites(page, woman.gladiatorId)).toEqual([]);
    expect(sheets).toHaveLength(1);
    expect(problems).toEqual([]);
  });
});

test.describe('her profile card and the fitting room draw from her sheet', () => {
  test.skip(production, SKIP);

  test('her profile card draws her cut from her sheet', async ({ page, context }, info) => {
    await showChoice(context, { standings: 50 });
    await openFixtureCamp(page);
    const roster = await openMenu(page, 'Gladiators');
    const row = roster.getByRole('button', { name: `Profile: ${CAMILLA.name}`, exact: true }).first();
    await pageTo(roster, row);
    await row.scrollIntoViewIfNeeded();
    await row.click();
    const card = page.getByRole('dialog', { name: `Profile: ${CAMILLA.name}`, exact: true });
    await expect(card).toBeVisible();
    const look = card.getByTestId('profile-look');
    await expect(look.locator('[data-layer="her-body"]')).toBeAttached({ timeout: 20_000 });
    for (const id of ['her-gear-summit-plate', 'her-gear-sunbreak-helm', 'her-gear-crest-boots', 'gear-sunbreak-blade']) await expect(look.locator(`[data-layer="${id}"]`), id).toBeAttached();
    await expect(look.locator('[data-layer="body-female"], [data-layer="gear-summit-plate"]')).toHaveCount(0);
    // Each of her layers is a frame of her sheet's image.
    const images = await look.locator('[data-layer^="her-"]').evaluateAll(spans => spans.map(span => (span as HTMLElement).style.backgroundImage));
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toContain(HER_IMAGE);
    await shot(card, 'profile-card', info);
  });

  // Fix round 1: her table alone is not enough for a DOM sprite, whose layers are CSS backgrounds of her image. Until the image is
  // fetched and decoded the card keeps the whole shared cut (body, armor, helm), and when it fails it keeps it for the visit.
  for (const outcome of ['arrives late', 'fails'] as const) {
    test(`her profile card keeps the shared cut while her image ${outcome === 'fails' ? 'fails' : 'loads'}`, async ({ page, context }) => {
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route(url => isHerSheet(url.href), async route => { await held; if (outcome === 'fails') await route.abort(); else await route.continue(); });
      await showChoice(context, { standings: 50 });
      await openFixtureCamp(page);
      const roster = await openMenu(page, 'Gladiators');
      const row = roster.getByRole('button', { name: `Profile: ${CAMILLA.name}`, exact: true }).first();
      await pageTo(roster, row);
      await row.scrollIntoViewIfNeeded();
      await row.click();
      const look = page.getByRole('dialog', { name: `Profile: ${CAMILLA.name}`, exact: true }).getByTestId('profile-look');
      const ids = () => look.locator('[data-layer]').evaluateAll(spans => spans.map(span => span.getAttribute('data-layer')));
      // Her frame table has had time to come; her image has not: the shared cut, whole.
      await expect.poll(ids, { timeout: 20_000 }).toEqual(expect.arrayContaining(['body-female', 'gear-summit-plate', 'gear-sunbreak-helm', 'gear-crest-boots']));
      await page.waitForTimeout(1_500);
      expect((await ids()).filter(id => id?.startsWith('her-'))).toEqual([]);
      release();
      if (outcome === 'arrives late') {
        await expect(look.locator('[data-layer="her-body"]')).toBeAttached({ timeout: 20_000 });
        await expect(look.locator('[data-layer="body-female"], [data-layer="gear-summit-plate"]')).toHaveCount(0);
      }
      else {
        await page.waitForTimeout(1_500);
        expect(await ids()).toEqual(expect.arrayContaining(['body-female', 'gear-summit-plate', 'gear-sunbreak-helm']));
        expect((await ids()).filter(id => id?.startsWith('her-'))).toEqual([]);
      }
    });
  }

  test('the fitting room draws her in her cut from her sheet', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { skins: true, now: Date.now() });
    const { owner, world } = flow;
    flow.payments().catalog.push(...(Object.keys(WEAPON_SKINS) as WeaponSkinId[]).map(id => (
      { sku: `weapon-skin:${id}` as Sku, amountMinor: 249, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })));
    owner.looks!.dyes = { unused: {}, running: {} };
    owner.appearance = { ...FEMALE };
    for (const catalogId of KIT) {
      const item = itemFixture(CATALOG_V1.items[catalogId]);
      owner.inventory.push(item);
      owner.currentBuild.equipment[CATALOG_V1.items[catalogId].slot as 'weapon'] = item.id;
    }
    world.actors[0].appearance = { ...FEMALE };
    world.actors[0].equipmentSilhouettes = [...KIT] as PublicActor['equipmentSilhouettes'];
    flow.publish();
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await openShopTab(menu, 'Weapon skins');
    await menu.getByRole('button', { name: 'Try this look: Sunflare sword skin', exact: true }).click();
    const room = page.getByRole('dialog', { name: 'Try this look', exact: true });
    await expect(room).toBeVisible();
    await expect(room.locator('[data-layer="her-body"]')).toBeAttached({ timeout: 20_000 });
    for (const id of ['her-armor-heavy', 'her-skirt', 'her-head-helmet', 'skin-firebird-sword']) await expect(room.locator(`[data-layer="${id}"]`), id).toBeAttached();
    await expect(room.locator('[data-layer="body-female"], [data-layer="armor-heavy"], [data-layer="head-helmet"]')).toHaveCount(0);
    const images = await room.locator('[data-layer^="her-"]').evaluateAll(spans => spans.map(span => (span as HTMLElement).style.backgroundImage));
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toContain(HER_IMAGE);
    await shot(room, 'fitting-room', info);
  });
});
