// Level 15-30 gear looks (docs/superpowers/specs/2026-12-15-gear-progression-design.md): each worn piece draws its own layer from the
// `looks` atlas, in camp, on the profile and Showoff portraits, at home and in a battle replay. Review screenshots for Avi go to
// test-results/gear-looks/<name>-<project>.png.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page, type TestInfo } from './fixtures';
import type { ProfileRead } from '../../src/lib/api/reads';
import type { BattleLog, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { POTION_REPLAY } from '../fixtures/potion-replay';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const SKIP = 'Fixture and routed cases need the development server (the production build refuses the fixture preview).';

/** The full level 30 set by template id, as the camp's projection carries it. */
const SET_30 = ['sunbreak-helm', 'summit-plate', 'crest-boots', 'sunbreak-blade', 'summit-shield'];
const gearTexture = 'looks';

/** Saves the review shot in the test's output folder, then copies it to test-results/gear-looks/<name>-<project>.png for Avi. */
async function shot(target: { screenshot(options: { path: string }): Promise<unknown> }, name: string, info: TestInfo) {
  const file = `${name}-${info.project.name}.png`;
  await target.screenshot({ path: info.outputPath(file) });
  mkdirSync('test-results/gear-looks', { recursive: true });
  copyFileSync(info.outputPath(file), `test-results/gear-looks/${file}`);
}
test.beforeEach(async ({ page }, info) => {
  // Desktop keeps the project's 1280 x 720; the phone project is a 360 px wide screen.
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
});

async function openCamp(page: Page) {
  await quietArrivals(page.context());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
}

test.describe('camp draws level 30 gear on its own layers', () => {
  test.skip(production, SKIP);

  test('the full set draws from the looks atlas and a boots swap changes only the feet layer', async ({ page }, info) => {
    await openCamp(page);
    const state = () => page.evaluate(() => window.__cloudiatorCamp!.state()!);
    const players = (await state()).actors.filter(a => a.kind === 'player');
    const subject = players[Math.floor(players.length / 2)];
    const wear = (gear: string[]) => page.evaluate(({ id, gear }) => {
      const hook = window.__cloudiatorCamp!, world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, equipmentSilhouettes: gear, appearance: null } as typeof a : a)) });
    }, { id: subject.id, gear });
    const layersOf = (id: string) => page.evaluate(i => window.__cloudiatorCamp!.actorLayers(i), id);

    await wear(SET_30);
    await expect.poll(async () => (await layersOf(subject.id))?.some(l => l.id === 'gear-summit-plate') ?? false, { timeout: 20_000 }).toBe(true);
    const before = (await layersOf(subject.id))!;
    const textureOf = (layers: typeof before, id: string) => layers.find(l => l.id === id)?.texture;
    expect(textureOf(before, 'gear-summit-plate')).toBe(gearTexture);
    expect(textureOf(before, 'body')).toBe('gladiators');
    for (const id of ['gear-sunbreak-helm', 'gear-crest-boots', 'gear-sunbreak-blade', 'gear-summit-shield']) expect(textureOf(before, id), id).toBe(gearTexture);
    // The set covers the head: no hair layer awake, and no generic armor, helmet or shield layer stands in for a piece.
    expect(before.map(l => l.id).filter(id => /^(armor-|head-|offhand-|weapon-)/.test(id))).toEqual([]);

    // The camera on the gladiator for Avi's review.
    const at = (await state()).actors.find(a => a.id === subject.id)!;
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 4), { x: at.x, y: at.y });
    await page.waitForTimeout(400);
    await shot(page, 'camp-level30-set', info);

    // Reedwalk boots (level 15) for the crest boots: only the feet layer's id changes; every other layer, its place and texture stay.
    await wear(['sunbreak-helm', 'summit-plate', 'reedwalk-boots', 'sunbreak-blade', 'summit-shield']);
    await expect.poll(async () => (await layersOf(subject.id))?.some(l => l.id === 'gear-reedwalk-boots') ?? false, { timeout: 20_000 }).toBe(true);
    const after = (await layersOf(subject.id))!;
    expect(after.some(l => l.id === 'gear-crest-boots')).toBe(false);
    expect(after).toEqual(before.map(l => (l.id === 'gear-crest-boots' ? { ...l, id: 'gear-reedwalk-boots' } : l)));
    await page.waitForTimeout(400);
    await shot(page, 'camp-reedwalk-boots', info);
  });
});

// The profile and Showoff cards through routed reads, as showoff.spec does.
async function cardsFlow(context: BrowserContext) {
  const user = await seedSession(context);
  const gear = (catalogId: string) => {
    const entry = CATALOG_V1.items[catalogId];
    return { catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) };
  };
  const actorOf = (name: string, equipmentSilhouettes: string[]): PublicActor => ({ ...worldFixture.actors[0], gladiatorId: randomUUID(), name, classId: 'duelist', league: 'silver',
    level: 30, title: 'pathfinder', location: 'camp', activityId: null, activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null, visibleStage: null,
    equipmentSilhouettes: equipmentSilhouettes as PublicActor['equipmentSilhouettes'] });
  // Catalog ids as a level 30 inventory writes them (template:level:rarity), so the cards resolve both id shapes.
  const knight = actorOf('Atticus', ['sunbreak-blade:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare', 'summit-plate:30:rare', 'crest-boots:30:rare']);
  const archer = actorOf('Brutus', ['horizon-bow:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare']);
  const profileOf = (actor: PublicActor): ProfileRead => ({ actor, rating: 1001, combatStrength: null, prestige: [], banner: false, titlesEarned: 6, joinedAtMs: null, arenaRecord: null,
    titles: ['wanderer', 'pathfinder'], achievements: { arenaWins: 31, bestTournament: 2, dungeonClears: 2, expeditionsWon: 58 },
    build: { stance: 'balanced', allocations: structuredClone(ownerFixture.currentBuild.allocations),
      equipment: { weapon: gear('sword:1:common'), offHand: gear('round-shield:1:common'), head: gear('iron-helmet:1:common'), body: gear('heavy-armor:1:common'), feet: null } } });
  await routeLiveReads(context, { world: { ...structuredClone(worldFixture), actors: [...worldFixture.actors, knight, archer] }, owner: structuredClone(ownerFixture), ownerAccountId: user.id,
    profiles: { [knight.gladiatorId]: profileOf(knight), [archer.gladiatorId]: profileOf(archer) } });
}
async function openProfile(page: Page, name: string) {
  const roster = await openMenu(page, 'Gladiators');
  await roster.getByRole('button', { name: `Profile: ${name}`, exact: true }).first().click();
  const card = page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
  await expect(card).toBeVisible();
  return card;
}

test.describe('profile and Showoff portraits draw the gear', () => {
  test.skip(production, SKIP);

  test('the profile and Showoff portraits show the Sunbreak helm; a bow leaves out the shield', async ({ page, context }, info) => {
    await cardsFlow(context);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/');
    await expectOwnerShown(page, ownerFixture.name);

    const profile = await openProfile(page, 'Atticus');
    const look = profile.getByTestId('profile-look');
    // The gear layers appear once the looks atlas's frame table has loaded.
    await expect(look.locator('[data-layer="gear-sunbreak-helm"]')).toBeAttached({ timeout: 20_000 });
    for (const id of ['gear-summit-plate', 'gear-crest-boots', 'gear-sunbreak-blade', 'gear-summit-shield']) await expect(look.locator(`[data-layer="${id}"]`), id).toBeAttached();
    await expect(look.locator('[data-layer="body"]')).toBeAttached();
    await shot(page, 'profile-card', info);

    const showoff = profile.getByRole('button', { name: '✦ Showoff card', exact: true });
    await expect(profile.getByText('Titles', { exact: false }).first()).toBeVisible();
    await showoff.click();
    const card = page.getByRole('dialog', { name: 'Atticus, showoff card', exact: true });
    await expect(card).toBeVisible();
    await expect(card.locator('[data-layer="gear-sunbreak-helm"]')).toBeAttached({ timeout: 20_000 });
    await expect(card.locator('[data-layer="gear-summit-plate"]')).toBeAttached();
    await shot(page, 'showoff-card', info);
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await profile.getByRole('button', { name: 'Close profile', exact: true }).click();

    // A bow is two-handed: the helm shows, the shield layer does not.
    const bowman = await openProfile(page, 'Brutus');
    const bowLook = bowman.getByTestId('profile-look');
    await expect(bowLook.locator('[data-layer="gear-sunbreak-helm"]')).toBeAttached({ timeout: 20_000 });
    await expect(bowLook.locator('[data-layer="gear-horizon-bow"]')).toBeAttached();
    await expect(bowLook.locator('[data-layer="gear-summit-shield"]')).toHaveCount(0);
    await shot(page, 'profile-card-bow', info);
  });
});

test.describe('a battle replay draws the gear', () => {
  test.skip(production, SKIP);

  test('opens and plays a level 30 fighter without console errors', async ({ page, context }, info) => {
    const at = Date.now(), activityId = REPLAY_FIXTURES.pvp.activityId;
    const worn = ['sunbreak-blade:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare', 'summit-plate:30:rare', 'crest-boots:30:rare'];
    const log: BattleLog = { ...POTION_REPLAY, participants: [{ ...POTION_REPLAY.participants[0], equipmentSilhouettes: worn }, POTION_REPLAY.participants[1]] };
    const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [{
      id: 'gear-stage', kind: 'bout', label: 'Arena bout', revealedAtMs: at - 60_000, startedAtMs: at - 60_000, endsAtMs: at - 60_000 + log.durationMs, battleLog: log,
    }] };
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(`console: ${message.text()}`); });
    await routeLiveReads(context, { world: emptyWorld(at), timelines: { [activityId]: timeline }, serverNowMs: () => at });
    await page.goto(`/replay/?activity=${activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorReplay);
    await page.waitForFunction(() => window.__cloudiatorBattle?.debug()?.ready === true, null, { timeout: 45_000 });
    const fighters = () => page.evaluate(() => window.__cloudiatorBattle!.debug()!.fighters);
    await expect.poll(async () => (await fighters())[0].layers.some(l => l.id === 'gear-summit-plate'), { timeout: 20_000 }).toBe(true);
    const layers = (await fighters())[0].layers;
    expect(layers.find(l => l.id === 'gear-summit-plate')?.atlas).toBe(gearTexture);
    expect(layers.find(l => l.id === 'body')?.atlas).toBe('gladiators');
    for (const id of ['gear-sunbreak-helm', 'gear-crest-boots', 'gear-sunbreak-blade', 'gear-summit-shield']) expect(layers.some(l => l.id === id), id).toBe(true);
    // Plays on: a seek mid-fight and the end keep the same look and raise no error.
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    await page.evaluate(() => window.__cloudiatorReplay!.seek(6_500));
    await shot(page, 'replay-mid-fight', info);
    expect((await fighters())[0].layers.map(l => l.id)).toEqual(layers.map(l => l.id));
    await page.evaluate(end => window.__cloudiatorReplay!.seek(end), log.durationMs - 1);
    expect((await fighters())[0].layers.map(l => l.id)).toEqual(layers.map(l => l.id));
    expect(problems).toEqual([]);
  });
});

test.describe('the home room draws the sleeper without head, body and feet gear', () => {
  test.skip(production, SKIP);

  test('a sleeper in the full level 30 set shows hair and no helm, plate or boots', async ({ page, context }, info) => {
    // The room is a canvas with no layer hook, so the test records what it draws: every sprite-sheet rectangle drawn from an image,
    // matched afterwards to the frame table of the atlas whose image that was.
    await page.addInitScript(() => {
      const drawn: { src: string; x: number; y: number; w: number; h: number }[] = [];
      (window as unknown as { __drawn: typeof drawn }).__drawn = drawn;
      const original = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        const image = args[0];
        if (image instanceof HTMLImageElement && args.length === 9) drawn.push({ src: image.src, x: args[1] as number, y: args[2] as number, w: args[3] as number, h: args[4] as number });
        return (original as (...a: unknown[]) => void).apply(this, args);
      } as typeof original;
    });
    await seedSession(context);
    await quietArrivals(context);
    const owned = { ...structuredClone(worldFixture.actors[0]), equipmentSilhouettes: SET_30 as PublicActor['equipmentSilhouettes'], appearance: null };
    await routeLiveReads(context, { owner: ownerFixture, world: { ...structuredClone(worldFixture), actors: [owned] }, rulesVersion: 'v3' });
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.kind !== 'read-homes' || body.pane !== 'owner') return route.fallback();
      return route.fulfill({ headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json: { ok: true, value: {
        tier: 1, gold: 0, revision: 1, invitationsEnabled: false, nextUpgrade: null, earnedTrophyIds: [], placements: [], openInvites: [] } } });
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/');
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    await openMenu(page, 'Home');
    // The camp tells the shell which gladiators sleep at home when its beds run out; say it is this one.
    await page.evaluate(id => {
      const hook = window.__cloudiatorCamp!;
      hook.emit('home-rest-overflow', { slotIndex: hook.world()!.slotIndex, actorIds: [id] });
    }, ownerFixture.gladiatorId);
    const art = page.getByTestId('home-room-art');
    await expect(art).toHaveAttribute('data-actor', 'sleep', { timeout: 20_000 });

    const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as { atlases: Record<string, { image: string; data: string }> };
    const frames = (atlas: string) => (JSON.parse(readFileSync(`public/assets/${manifest.atlases[atlas].data}`, 'utf8')) as {
      frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }> }).frames;
    const table = { gladiators: frames('gladiators'), looks: frames('looks') };
    const drawnLayers = async () => {
      const calls = await page.evaluate(() => (window as unknown as { __drawn: { src: string; x: number; y: number; w: number; h: number }[] }).__drawn);
      const names = new Set<string>();
      for (const key of ['gladiators', 'looks'] as const) {
        const sheet = calls.filter(c => c.src.endsWith(`/assets/${manifest.atlases[key].image}`));
        for (const [name, f] of Object.entries(table[key])) {
          if (name.endsWith('/sleep/se/0') && sheet.some(c => c.x === f.frame.x && c.y === f.frame.y && c.w === f.frame.w && c.h === f.frame.h)) names.add(name.replace('/sleep/se/0', ''));
        }
      }
      return names;
    };
    // The sleeper's body (base atlas) and its weapon and shield (looks atlas, which stay in bed) are drawn, so both sheets loaded.
    await expect.poll(async () => { const d = await drawnLayers(); return d.has('body') && d.has('gear-sunbreak-blade') && d.has('gear-summit-shield'); }, { timeout: 20_000 }).toBe(true);
    const drawn = [...(await drawnLayers())];
    expect(drawn.some(id => /^hair/.test(id)), `hair in ${drawn.join(', ')}`).toBe(true);
    for (const id of ['gear-sunbreak-helm', 'gear-summit-plate', 'gear-crest-boots']) expect(drawn, id).not.toContain(id);
    await art.scrollIntoViewIfNeeded();
    await shot(art, 'home-sleeper', info);
    await shot(page, 'home-sleeper-page', info);
  });
});
