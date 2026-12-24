// 2.0.4 weapon skins and dyes (docs/superpowers/specs/2026-12-17-skins-and-dyes-build-design.md): the Supporter shop's Weapon skins and
// Dyes pages, the dye stock and Use in Cosmetics, the fitting room ("Try this look"), and the looks drawn in camp, on the profile and
// Showoff cards, in battle replays, expeditions, the trip camp and dungeons. A dye stops drawing at its end without a reload, and the
// generated dyed textures are freed when nobody draws them. Every case needs the development server (routed reads or the fixture
// preview's camp harness), so the production run skips them all. Review screenshots also go to AVI_SHOTS when it names a folder.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page, type TestInfo } from './fixtures';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import type { BattleLog, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { DyeStock, PublicActor, WorldSnapshot, WornExtras } from '../../supabase/functions/_shared/contracts/reads';
import type { Sku } from '../../supabase/functions/_shared/contracts/payments';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { DYE_IDS, DYE_MS, DYE_NAMES, DYE_PACKS, DYE_PACK_IDS } from '../../supabase/functions/_shared/domain/dyes';
import { WEAPON_KINDS, WEAPON_SKINS, WEAPON_SKIN_THEMES, type WeaponSkinId } from '../../supabase/functions/_shared/domain/weapon-skins';
import { itemFixture, worldFixture } from '../fixtures/domain';
import { POTION_REPLAY } from '../fixtures/potion-replay';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { SUPABASE_URL, dungeonLiveData, emptyWorld, isPresence, routeLiveReads } from './live-routes';
import { openMenu, quietArrivals } from './shell-helpers';
import { openCosmetics, openSection } from './section-helpers';
import { openShopTab, supporterFlow } from './supporter-helpers';
import { noHorizontalScroll } from './a11y-helpers';
import { DYED_TEXTURE_CAP } from '../../src/game/dye-textures';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const ROUTED = 'Routed owner, payment and projection reads need the development server.';
const HARNESS = 'The camp harness runs on the fixture preview only.';
const MIN = 60_000, DAY = 86_400_000;
const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as { atlases: Record<string, { image: string }> };
/** The pets atlas image (3584 x 3584): weapon skins and dye boots draw from it. */
const PETS_IMAGE = `/assets/${manifest.atlases.pets.image}`;
const DYE_DETAILS = '/assets/ui/dye-details.json';
const KIT_10 = ['sword:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'heavy-armor:1:common', 'heavy-boots:1:common'];
/** A sword and heavy armor, as catalog ids (a fresh array each time). */
const SWORD_AND_ARMOR = () => ['sword:1:common', 'heavy-armor:1:common'] as string[] as PublicActor['equipmentSilhouettes'];
const SHOP_ROWS = [
  ...(Object.keys(WEAPON_SKINS) as WeaponSkinId[]).map(id => ({ sku: `weapon-skin:${id}` as Sku, amountMinor: 249, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
  ...DYE_IDS.map(id => ({ sku: `dye:${id}` as Sku, amountMinor: 99, currency: 'USD' as const, renownPrice: 200, maxPerAccount: 1 })),
  ...DYE_PACK_IDS.map(id => ({ sku: `dye-pack:${id}` as Sku, amountMinor: 199, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
];
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Saves a review screenshot in the test's output folder, and a copy in AVI_SHOTS when that is set. */
async function shot(target: { screenshot(options: { path: string }): Promise<unknown> }, name: string, info: TestInfo) {
  const file = `${name}-${info.project.name}.png`;
  await target.screenshot({ path: info.outputPath(file) });
  const folder = process.env.AVI_SHOTS;
  if (folder) { mkdirSync(folder, { recursive: true }); copyFileSync(info.outputPath(file), `${folder}/${file}`); }
}

test.beforeEach(async ({ page }, info) => {
  // Desktop keeps the project's 1280 x 720; the phone project is a 360 px wide screen.
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
});

type DyeFlowOptions = { renown?: number; owned?: Sku[]; stock?: DyeStock; extras?: WornExtras; gear?: string[] };
/**
 * The Supporter shop flow (supporter-helpers) with the 2.0.4 catalog rows, an owner who wears `gear` (catalog ids) and `extras`, a dye
 * stock, and routed `buy-dye`/`use-dye` commands that change the stock as SQL70 does (200 renown a dye; Use extends a running color
 * by 30 days from its end, else 30 days from now).
 */
async function dyeFlow(context: BrowserContext, options: DyeFlowOptions = {}) {
  // The routed server's time is the test's now: the dyes' ends below are built from Date.now(), and dyes are judged by the server's clock.
  const flow = await supporterFlow(context, { skins: true, renown: options.renown ?? 25, owned: options.owned, now: Date.now() });
  const { owner, world, live } = flow;
  flow.payments().catalog.push(...structuredClone(SHOP_ROWS));
  owner.looks!.dyes = structuredClone(options.stock ?? { unused: {}, running: {} });
  Object.assign(owner.looks!, structuredClone(options.extras ?? {}));
  for (const catalogId of options.gear ?? []) {
    const item = itemFixture(CATALOG_V1.items[catalogId]);
    owner.inventory.push(item);
    const slot = ({ weapon: 'weapon', offHand: 'offHand', head: 'head', body: 'body', feet: 'feet' } as const)[CATALOG_V1.items[catalogId].slot as 'weapon'];
    owner.currentBuild.equipment[slot] = item.id;
  }
  world.actors[0].equipmentSilhouettes = [...(options.gear ?? [])] as PublicActor['equipmentSilhouettes'];
  /** Publishes the owner and the world, the world actor wearing the owner's extras too. */
  const publish = () => {
    flow.publish();
    const { weaponSkin, armorDye, weaponDye, showWeapon, showShield } = owner.looks!;
    world.actors[0].looks = { ...world.actors[0].looks!, ...structuredClone({ weaponSkin, armorDye, weaponDye, showWeapon, showShield }) };
    live.setWorld(structuredClone(world));
  };
  publish();
  const sent: GameCommand[] = [], receipts = new Map<string, unknown>();
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    const request = route.request();
    if (request.method() !== 'POST' || isPresence(request)) return route.fallback();
    const command = request.postDataJSON() as GameCommand;
    if (command.kind !== 'buy-dye' && command.kind !== 'use-dye') return route.fallback();
    sent.push(command);
    const answer = (value: unknown, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(value) });
    if (receipts.has(command.operationId)) return answer(receipts.get(command.operationId));
    const stock = owner.looks!.dyes!, color = command.color, unused = stock.unused[color] ?? 0;
    let value: unknown;
    if (command.kind === 'buy-dye') {
      if (owner.wallets.renown - owner.reservedFees.renown < 200) return answer({ ok: false, code: 'insufficient-funds' }, 409);
      owner.wallets.renown -= 200; stock.unused[color] = unused + 1;
      value = { color, unused: unused + 1 };
    } else {
      if (unused < 1) return answer({ ok: false, code: 'not-found' }, 409);
      const running = stock.running[color], now = world.serverNowMs; // the routed server's time (the display clock runs on from it)
      const endsAtMs = (running !== undefined && running > now ? running : now) + DYE_MS;
      stock.unused[color] = unused - 1; stock.running[color] = endsAtMs;
      value = { color, endsAtMs, unused: unused - 1 };
    }
    publish();
    const result = { ok: true, receiptId: command.operationId, value };
    receipts.set(command.operationId, result);
    return answer(result);
  });
  return { ...flow, publish, sent };
}

/** Every game-command the page sends that is neither a read nor a presence. */
async function commandSpy(context: BrowserContext) {
  const kinds: string[] = [];
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, route => {
    const request = route.request();
    if (request.method() === 'POST' && !isPresence(request)) {
      const kind = String((request.postDataJSON() as { kind?: unknown } | null)?.kind);
      if (!kind.startsWith('read-')) kinds.push(kind);
    }
    return route.fallback();
  });
  return kinds;
}

async function openProfile(page: Page, name: string) {
  const roster = await openMenu(page, 'Gladiators');
  await roster.getByRole('button', { name: `Profile: ${name}`, exact: true }).first().click();
  const card = page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
  await expect(card).toBeVisible();
  return card;
}

test.describe('the Supporter shop sells weapon skins and dyes, and Cosmetics uses them', () => {
  test.skip(production, ROUTED);

  test('the shop shows Weapon skins and Dyes with their icons, prices and pack colors', async ({ page, context }, info) => {
    await dyeFlow(context, { renown: 500 });
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    const shop = menu.getByRole('region', { name: 'Supporter shop', exact: true });
    await openShopTab(menu, 'Weapon skins');
    const skins = shop.getByRole('tabpanel');
    await expect(skins).toContainText('Weapon skins change how your weapon looks. Looks only, no combat bonus. You keep each one.');
    for (const theme of WEAPON_SKIN_THEMES) {
      const row = skins.getByRole('region', { name: cap(theme), exact: true });
      await expect(row.locator('[data-sku]')).toHaveCount(4);
      for (const kind of WEAPON_KINDS) {
        const id = `${theme}-${kind}` as WeaponSkinId, title = `${WEAPON_SKINS[id].name} ${kind} skin`;
        const card = row.locator(`[data-sku="weapon-skin:${id}"]`);
        await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(card).toContainText('$2.49');
        const icon = card.locator(`[data-weapon-skin-icon="${id}"]`);
        await expect(icon).toBeVisible();
        expect(await icon.evaluate(element => getComputedStyle(element).backgroundImage)).toContain('url(');
        await expect(card.getByRole('button', { name: `Buy ${title} for $2.49`, exact: true })).toBeEnabled();
        await expect(card.getByRole('button', { name: `Try this look: ${title}`, exact: true })).toBeVisible();
      }
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'shop-weapon-skins', info);

    await openShopTab(menu, 'Dyes');
    const dyes = shop.getByRole('tabpanel');
    await expect(dyes).toContainText('A dye colors your armor or weapon for 30 days from the day you press Use in My gladiator › Cosmetics.');
    const chart = dyes.getByRole('region', { name: 'Dye chart', exact: true });
    await expect(chart.locator('[data-sku]')).toHaveCount(11);
    for (const id of DYE_IDS) {
      const card = chart.locator(`[data-sku="dye:${id}"]`), title = `${DYE_NAMES[id]} dye`;
      await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(card).toContainText('$0.99 or 200 renown');
      await expect(card.locator(`[data-dye-icon="${id}"]`)).toBeVisible();
      await expect(card.getByRole('button', { name: `Buy ${title} for $0.99`, exact: true })).toBeEnabled();
      await expect(card.getByRole('button', { name: `Buy ${title} for 200 renown`, exact: true })).toBeEnabled();
      await expect(card.getByRole('button', { name: `Try this look: ${title}`, exact: true })).toBeVisible();
    }
    const packs = dyes.getByRole('region', { name: 'Dye packs', exact: true });
    await expect(packs.locator('[data-sku]')).toHaveCount(4);
    for (const id of DYE_PACK_IDS) {
      const card = packs.locator(`[data-sku="dye-pack:${id}"]`), title = `${DYE_PACKS[id].name} dye pack`;
      await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(card).toContainText('$1.99');
      await expect(card.locator(`[data-dye-pack-icon="${id}"]`)).toBeVisible();
      await expect(card.getByRole('listitem')).toHaveText(DYE_PACKS[id].dyes.map(dye => DYE_NAMES[dye]));
      await expect(card.getByRole('button', { name: `Buy ${title} for $1.99`, exact: true })).toBeEnabled();
      // A pack names three colors, so it has no Try this look of its own.
      await expect(card.getByRole('button', { name: /^Try this look/ })).toHaveCount(0);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'shop-dyes', info);
  });

  test('a renown dye goes to the stock and Use shows 30 days left in Cosmetics', async ({ page, context }, info) => {
    const flow = await dyeFlow(context, { renown: 500 });
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await openShopTab(menu, 'Dyes');
    const card = menu.locator('[data-sku="dye:crimson"]');
    // One press and its confirmation buy one dye: the stock gains one and the card never turns to Owned.
    await card.getByRole('button', { name: 'Buy Crimson dye for 200 renown', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Buy Crimson dye', exact: true });
    await expect(confirm).toContainText('200 renown from your available renown (500). Crimson dye goes to your dye stock; press Use in My gladiator › Cosmetics.');
    await confirm.getByRole('button', { name: 'Buy for 200 renown', exact: true }).click();
    await expect(card.getByRole('status')).toHaveText('Added to your dye stock: Crimson.');
    expect(flow.sent).toEqual([{ kind: 'buy-dye', operationId: expect.any(String), color: 'crimson' }]);
    expect(flow.owner.looks!.dyes!.unused).toEqual({ crimson: 1 });
    expect(flow.owner.wallets.renown).toBe(300);
    await expect(card.getByRole('button', { name: /Owned/ })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Buy Crimson dye for $0.99', exact: true })).toBeEnabled();
    await expect(card.getByRole('button', { name: 'Buy Crimson dye for 200 renown', exact: true })).toBeEnabled();

    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    const stock = looks.getByRole('region', { name: 'Dye stock', exact: true });
    const row = stock.locator('[data-dye="crimson"]');
    await expect(row).toContainText('Crimson');
    await expect(row).toContainText('1 unused');
    // Nothing runs yet: no color can be worn.
    await expect(looks.getByRole('combobox', { name: 'Armor dye', exact: true }).locator('option')).toHaveText(['None']);
    await row.getByRole('button', { name: 'Use, Crimson', exact: true }).click();
    await expect(row).toContainText('0 unused · 30 days left');
    expect(flow.sent.filter(command => command.kind === 'use-dye')).toEqual([{ kind: 'use-dye', operationId: expect.any(String), color: 'crimson' }]);
    await expect(row.getByRole('button', { name: 'Use, Crimson', exact: true })).toHaveCount(0);
    await expect(looks.getByRole('combobox', { name: 'Armor dye', exact: true }).locator('option')).toHaveText(['None', 'Crimson']);
    await expect(looks.getByRole('combobox', { name: 'Weapon dye', exact: true }).locator('option')).toHaveText(['None', 'Crimson']);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'cosmetics-after-use', info);
  });

  test('a dye that ends while Cosmetics is open drops from the weapon and armor selects; a weapon skin of another kind says when it shows', async ({ page, context }, info) => {
    await page.clock.install();
    const now = Date.now();
    const crimsonEnd = now + 3 * MIN, goldEnd = now + 10 * DAY;
    await dyeFlow(context, { owned: ['weapon-skin:firebird-axe', 'weapon-skin:frostglass-sword'], gear: ['sword:1:common', 'heavy-armor:1:common'],
      stock: { unused: { gold: 2, silver: 1 }, running: { crimson: crimsonEnd, gold: goldEnd } },
      extras: { weaponSkin: 'firebird-axe', armorDye: { color: 'crimson', endsAtMs: crimsonEnd }, weaponDye: { color: 'gold', endsAtMs: goldEnd } } });
    await page.goto('/game/');
    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    const armor = looks.getByRole('combobox', { name: 'Armor dye', exact: true }), weapon = looks.getByRole('combobox', { name: 'Weapon dye', exact: true });
    await expect(armor.locator('option')).toHaveText(['None', 'Gold', 'Crimson']);
    await expect(armor).toHaveValue('crimson');
    await expect(weapon.locator('option')).toHaveText(['None', 'Gold', 'Crimson']);
    await expect(weapon).toHaveValue('gold');
    // The axe skin is worn while a sword is held: the line says it shows with an axe.
    const skin = looks.getByRole('combobox', { name: 'Weapon skin', exact: true });
    await expect(skin).toHaveValue('firebird-axe');
    await expect(skin.locator('option')).toHaveText(['None', 'Firewing (axe)', 'Ice Shard (sword)']);
    await expect(looks.getByText('Shows when you hold an axe.', { exact: true })).toBeVisible();
    const stock = looks.getByRole('region', { name: 'Dye stock', exact: true });
    await expect(stock.locator('[data-dye="gold"]')).toContainText('2 unused · 10 days left');
    await expect(stock.locator('[data-dye="silver"]')).toContainText('1 unused');
    await expect(stock.locator('[data-dye="crimson"]')).toContainText('0 unused · 1 hour left');
    await looks.getByRole('region', { name: 'Weapon, armor and shield', exact: true }).scrollIntoViewIfNeeded();
    await shot(page, 'cosmetics-dye-stock', info);

    // Crimson's run ends while the tab is open: it leaves both selects and the stock, and the armor shows no dye.
    await page.clock.fastForward(crimsonEnd - now + 20_000);
    await expect(armor.locator('option')).toHaveText(['None', 'Gold']);
    await expect(armor).toHaveValue('');
    await expect(weapon.locator('option')).toHaveText(['None', 'Gold']);
    await expect(weapon).toHaveValue('gold');
    await expect(stock.locator('[data-dye="crimson"]')).toHaveCount(0);
    await expect(stock.locator('[data-dye="gold"]')).toContainText('2 unused · 10 days left');
  });

  test('trying a look in the fitting room posts no command', async ({ page, context }, info) => {
    const now = Date.now();
    await dyeFlow(context, { owned: ['weapon-skin:frostglass-sword'], gear: ['sword:1:common', 'heavy-armor:1:common'],
      stock: { unused: {}, running: { crimson: now + 10 * DAY } },
      extras: { weaponSkin: 'frostglass-sword', armorDye: { color: 'crimson', endsAtMs: now + 10 * DAY } } });
    const spy = await commandSpy(context);
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await openShopTab(menu, 'Weapon skins');
    const opener = menu.getByRole('button', { name: 'Try this look: Sunflare sword skin', exact: true });
    await opener.click();
    const room = page.getByRole('dialog', { name: 'Try this look', exact: true });
    await expect(room).toBeVisible();
    await expect(room).toContainText('Nothing is worn or bought. This only shows how it would look.');
    const drawn = () => room.locator('[data-layer]').evaluateAll(elements => elements.map(element => ({ id: element.getAttribute('data-layer')!, dye: element.getAttribute('data-dye') })));
    const has = async (id: string, dye?: string) => (await drawn()).some(layer => layer.id === id && (dye === undefined || layer.dye === dye));
    const dyedWith = async (color: string) => (await drawn()).filter(layer => layer.dye === color).map(layer => layer.id);
    // The tried skin over the player's real worn look: the running crimson stays on the armor.
    await expect.poll(() => has('skin-firebird-sword'), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => has('armor-heavy', 'crimson'), { timeout: 20_000 }).toBe(true);
    expect(await has('skin-frostglass-sword')).toBe(false);
    const scene = room.getByRole('group', { name: 'Scene', exact: true });
    for (const [label, frame] of [['Hall', 'fitting-hall'], ['Camp', 'fitting-camp'], ['Expedition', 'slatewater-ford']] as const) {
      await scene.getByRole('button', { name: label, exact: true }).click();
      await expect(scene.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(room.locator('[data-backdrop]')).toHaveAttribute('data-backdrop', frame);
      await shot(room, `fitting-room-${label.toLowerCase()}`, info);
    }
    // Try other things: a gold armor and an axe.
    await room.getByRole('button', { name: 'Armor dye: Gold', exact: true }).click();
    await expect.poll(() => has('armor-heavy', 'gold'), { timeout: 20_000 }).toBe(true);
    await room.getByRole('button', { name: 'Axe', exact: true }).click();
    await room.getByRole('button', { name: 'Firewing', exact: true }).click();
    await expect.poll(() => has('skin-firebird-axe'), { timeout: 20_000 }).toBe(true);
    // Show original is the real worn look: the worn Ice Shard and the running crimson.
    const original = room.getByRole('button', { name: 'Show original', exact: true });
    await original.click();
    await expect(original).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => has('skin-frostglass-sword'), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => has('armor-heavy', 'crimson'), { timeout: 20_000 }).toBe(true);
    expect(await has('skin-firebird-axe')).toBe(false);
    await shot(room, 'fitting-room-original', info);
    // The buttons show what is drawn: the worn sword, Ice Shard and crimson, not the tried axe, Firewing and gold.
    const pressed = (name: string) => room.getByRole('button', { name, exact: true });
    await expect(pressed('Sword')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Axe')).toHaveAttribute('aria-pressed', 'false');
    await expect(pressed('Ice Shard')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Armor dye: Crimson')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Armor dye: Gold')).toHaveAttribute('aria-pressed', 'false');
    // Choosing anything turns Show original off and applies that one choice to the tried look (the axe stays).
    await pressed('Armor dye: Gold').click();
    await expect(original).toHaveAttribute('aria-pressed', 'false');
    await expect(pressed('Armor dye: Gold')).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed('Axe')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => has('skin-firebird-axe'), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => has('armor-heavy', 'gold'), { timeout: 20_000 }).toBe(true);
    // Reset goes back to the start: the tried Sunflare over the worn look (crimson armor).
    await room.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(room.getByRole('button', { name: 'Sword', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(room.getByRole('button', { name: 'Sunflare', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => has('skin-firebird-sword'), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => dyedWith('crimson'), { timeout: 20_000 }).toContain('armor-heavy');
    expect(await dyedWith('gold')).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);
    // Close hands the focus back to the button that opened the room.
    await room.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(room).toBeHidden();
    await expect(opener).toBeFocused();

    // A dye's Try this look starts from the worn Ice Shard, both dyes in the tried color; Escape closes it the same way.
    await openShopTab(menu, 'Dyes');
    const dyeOpener = menu.getByRole('button', { name: 'Try this look: Gold dye', exact: true });
    await dyeOpener.click();
    await expect(room).toBeVisible();
    await expect.poll(() => has('skin-frostglass-sword'), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => has('armor-heavy', 'gold'), { timeout: 20_000 }).toBe(true);
    await page.keyboard.press('Escape');
    await expect(room).toBeHidden();
    await expect(dyeOpener).toBeFocused();
    expect(spy).toEqual([]);
  });
});

test.describe('a worn weapon skin and dye draw everywhere the gladiator is drawn', () => {
  test.skip(production, ROUTED);

  /** A public actor in camp with a sword, heavy armor, the Sunflare skin and a crimson armor dye ending at `armorEnd`. */
  function skinnedActor(armorEnd: number, extras: WornExtras = {}): PublicActor {
    return { ...structuredClone(worldFixture.actors[0]), gladiatorId: randomUUID(), name: 'Livia', location: 'camp', activityId: null, activityStatus: 'idle',
      startsAtMs: null, endsAtMs: null, equipmentSilhouettes: SWORD_AND_ARMOR(),
      looks: { banner: null, pet: null, weaponSkin: 'firebird-sword', armorDye: { color: 'crimson', endsAtMs: armorEnd }, ...extras } };
  }
  /** A one-bout Arena replay whose first fighter is `actor` (its looks come from the public projection). */
  function boutOf(actor: PublicActor, at: number) {
    const activityId = REPLAY_FIXTURES.pvp.activityId;
    const log: BattleLog = { ...POTION_REPLAY, participants: [{ ...POTION_REPLAY.participants[0], gladiatorId: actor.gladiatorId,
      equipmentSilhouettes: [...actor.equipmentSilhouettes] }, POTION_REPLAY.participants[1]] };
    const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [{
      id: 'dye-stage', kind: 'bout', label: 'Arena bout', revealedAtMs: at - 60_000, startedAtMs: at - 60_000, endsAtMs: at - 60_000 + log.durationMs, battleLog: log,
    }] };
    return { activityId, timeline };
  }
  const fighter = (page: Page) => page.evaluate(() => window.__cloudiatorBattle!.debug()!.fighters[0].layers);
  async function openReplay(page: Page, activityId: string) {
    await page.goto(`/replay/?activity=${activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorReplay);
    await page.waitForFunction(() => window.__cloudiatorBattle?.debug()?.ready === true, null, { timeout: 45_000 });
  }

  test('a weapon skin and a running color show in camp, on the profile, the Showoff card and a replay', async ({ page, context }, info) => {
    await quietArrivals(context);
    const now = Date.now(), actor = skinnedActor(now + 10 * DAY), id = actor.gladiatorId;
    const world: WorldSnapshot = { ...emptyWorld(now), actors: [actor] };
    const { activityId, timeline } = boutOf(actor, now);
    await routeLiveReads(context, { world, serverNowMs: () => now, timelines: { [activityId]: timeline },
      profiles: { [id]: { actor, rating: 1000, combatStrength: null, prestige: [] } } });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    const camp = () => page.evaluate(i => window.__cloudiatorCamp!.actorLayers(i) ?? [], id);
    const textureOf = async (layer: string) => (await camp()).find(l => l.id === layer)?.texture ?? null;
    await expect.poll(() => textureOf('skin-firebird-sword'), { timeout: 20_000 }).toBe('pets');
    await expect.poll(() => textureOf('armor-heavy'), { timeout: 20_000 }).toBe('dye:armor-heavy:crimson');
    expect((await camp()).some(l => l.id === 'weapon-sword'), 'the skin replaces the sword').toBe(false);
    const drawnDyes = await page.evaluate(i => window.__cloudiatorCamp!.state()!.actors.find(a => a.id === i)!.dyes, id);
    expect(drawnDyes).toMatchObject({ 'armor-heavy': 'crimson' });
    const at = await page.evaluate(i => window.__cloudiatorCamp!.state()!.actors.find(a => a.id === i)!, id);
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 4), { x: at.x, y: at.y });
    await page.waitForTimeout(400);
    await shot(page, 'camp-weapon-skin-and-dye', info);

    const card = await openProfile(page, 'Livia');
    const look = card.getByTestId('profile-look');
    await expect(look.locator('[data-layer="skin-firebird-sword"]')).toBeAttached({ timeout: 20_000 });
    await expect(look.locator('[data-layer="armor-heavy"][data-dye="crimson"]')).toBeAttached({ timeout: 20_000 });
    await expect(look.locator('[data-layer="weapon-sword"]')).toHaveCount(0);
    await shot(card, 'profile-weapon-skin-and-dye', info);
    await card.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const showoff = page.getByRole('dialog', { name: 'Livia, showoff card', exact: true });
    await expect(showoff.locator('[data-layer="skin-firebird-sword"]')).toBeAttached({ timeout: 20_000 });
    await expect(showoff.locator('[data-layer="armor-heavy"][data-dye="crimson"]')).toBeAttached({ timeout: 20_000 });
    await shot(showoff, 'showoff-weapon-skin-and-dye', info);

    await openReplay(page, activityId);
    await expect.poll(async () => (await fighter(page)).find(l => l.id === 'skin-firebird-sword')?.texture ?? null, { timeout: 20_000 }).toBe('pets');
    await expect.poll(async () => (await fighter(page)).find(l => l.id === 'armor-heavy')?.texture ?? null, { timeout: 20_000 }).toBe('dye:armor-heavy:crimson');
    expect((await fighter(page)).find(l => l.id === 'armor-heavy')?.dye).toBe('crimson');
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    await page.evaluate(() => window.__cloudiatorReplay!.seek(6_500));
    await shot(page, 'replay-weapon-skin-and-dye', info);
  });

  test('a dye that ends during a battle replay stops drawing without a reload', async ({ page, context }) => {
    await quietArrivals(context);
    await page.clock.install();
    const now = Date.now(), end = now + 10 * MIN, actor = skinnedActor(end);
    const { activityId, timeline } = boutOf(actor, now);
    await routeLiveReads(context, { world: { ...emptyWorld(now), actors: [actor] }, serverNowMs: () => now, timelines: { [activityId]: timeline } });
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    await openReplay(page, activityId);
    const armor = async () => (await fighter(page)).find(l => l.id === 'armor-heavy') ?? null;
    await expect.poll(async () => (await armor())?.texture, { timeout: 20_000 }).toBe('dye:armor-heavy:crimson');
    const navigations = await page.evaluate(() => performance.getEntriesByType('navigation').length);
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    // The run ends while the replay is open: the next frame plans the fighters again and the armor draws from its atlas, undyed.
    await page.clock.fastForward(end - now + 30_000);
    await expect.poll(async () => (await armor())?.texture, { timeout: 20_000 }).toBe('gladiators');
    expect((await armor())?.dye).toBeUndefined();
    expect((await fighter(page)).find(l => l.id === 'skin-firebird-sword')?.texture, 'the weapon skin stays').toBe('pets');
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(navigations);
    expect(problems).toEqual([]);
  });
});

test.describe('expeditions, the trip camp and dungeons load the pets atlas only for a look that draws from it', () => {
  test.skip(production, ROUTED);
  const woodland = JSON.parse(readFileSync('tests/fixtures/expeditions/woodland.json', 'utf8')) as RevealedTimeline;
  /** The Woodland Path, departed 45 minutes ago, walked by `looks`'s gladiator (a public actor on the activity). */
  function expedition(now: number, looks: PublicActor['looks']) {
    const delta = now - 45 * MIN - woodland.stages[0].startedAtMs;
    const timeline: RevealedTimeline = { activityId: woodland.activityId, serverNowMs: now, visibleThroughMs: now,
      stages: woodland.stages.map(s => ({ ...s, revealedAtMs: s.revealedAtMs + delta, startedAtMs: s.startedAtMs + delta, endsAtMs: s.endsAtMs + delta })) };
    const actor: PublicActor = { gladiatorId: '3f1e8c52-7d4b-4a96-b0c1-5e2d9a7f4c38', name: 'Livia', classId: 'duelist',
      equipmentSilhouettes: SWORD_AND_ARMOR(), appearance: null,
      league: 'bronze', level: 1, phase: 'morning', location: 'expedition:woodland', activityId: timeline.activityId, activityStatus: 'active',
      startsAtMs: timeline.stages[0].startedAtMs, endsAtMs: timeline.stages[0].startedAtMs + 80 * MIN, visibleStage: null, resting: false, looks };
    return { timeline, world: { ...emptyWorld(now), revision: 'trip-1', actors: [actor] } };
  }
  const SKINNED = (now: number): PublicActor['looks'] => ({ banner: null, pet: null, weaponSkin: 'firebird-sword', armorDye: { color: 'crimson', endsAtMs: now + 10 * DAY } });
  const PLAIN: PublicActor['looks'] = { banner: null, pet: null };
  /** Counts the page's requests for the pets atlas image and the dye details (routing is on, so the HTTP cache is off). */
  function watchArt(page: Page) {
    const seen = { pets: 0, details: 0 };
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === PETS_IMAGE) seen.pets += 1;
      if (path === DYE_DETAILS) seen.details += 1;
    });
    return seen;
  }
  const hero = (page: Page) => page.evaluate(() => window.__cloudiatorExpeditionScene!.debug()!.gladiator!);
  const tripCamp = (page: Page) => page.evaluate(() => window.__cloudiatorExpeditionScene!.camp()?.gladiator ?? null);
  async function openExpedition(page: Page, id: string) {
    await page.goto(`/expedition/?activity=${id}`);
    await page.waitForFunction(() => window.__cloudiatorExpeditionScene?.debug()?.gladiator?.layers.includes('body') === true, null, { timeout: 45_000 });
  }
  async function openTripCamp(page: Page, id: string) {
    await page.goto(`/expedition/?activity=${id}&play=trip`);
    await page.waitForFunction(() => window.__cloudiatorExpeditionScene?.map() === 'camp' && !!window.__cloudiatorExpeditionScene.camp()?.gladiator, null, { timeout: 45_000 });
  }
  function dungeonData(looks: PublicActor['looks']) {
    const key = 'full-victory' as const, data = dungeonLiveData(key, { nowMs: DUNGEON_FIXTURES[key].startsAtMs + 33 * MIN });
    data.world = { ...data.world!, actors: data.world!.actors.map(actor => ({ ...actor, equipmentSilhouettes: SWORD_AND_ARMOR(), looks })) };
    return { data, url: `/dungeon/?activity=${DUNGEON_FIXTURES[key].activityId}`, gladiatorId: DUNGEON_FIXTURES[key].gladiatorId };
  }
  async function openDungeon(page: Page, url: string) {
    await page.goto(url);
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.party.length ?? 0), { timeout: 45_000 }).toBe(3);
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.ready ?? false), { timeout: 45_000 }).toBe(true);
  }

  test('the expedition and its trip camp load the pets atlas only once a look draws a weapon skin, and then draw it and the dye', async ({ page, context }, info) => {
    await quietArrivals(context);
    const now = Date.now(), plain = expedition(now, PLAIN), skinned = expedition(now, SKINNED(now)), id = plain.timeline.activityId;
    const live = await routeLiveReads(context, { world: plain.world, timelines: { [id]: plain.timeline } });
    const seen = watchArt(page);
    // A plain look: neither scene asks for the pets atlas or the dye details.
    await openExpedition(page, id);
    await page.waitForTimeout(1_500);
    expect((await hero(page)).textures).not.toContain('pets');
    await openTripCamp(page, id);
    await page.waitForTimeout(1_500);
    expect((await tripCamp(page))!.textures).not.toContain('pets');
    expect(seen).toEqual({ pets: 0, details: 0 });
    // The same trip in the Sunflare skin and a crimson armor: both scenes load the art and draw them.
    live.setWorld({ ...skinned.world, revision: 'trip-2' });
    await openExpedition(page, id);
    await expect.poll(async () => (await hero(page)).layers, { timeout: 20_000 }).toContain('skin-firebird-sword');
    await expect.poll(async () => (await hero(page)).textures, { timeout: 20_000 }).toContain('dye:armor-heavy:crimson');
    expect((await hero(page)).textures).toContain('pets');
    expect((await hero(page)).dyes).toMatchObject({ 'armor-heavy': 'crimson' });
    expect(seen.pets).toBeGreaterThan(0);
    expect(seen.details).toBeGreaterThan(0);
    await shot(page, 'expedition-weapon-skin-and-dye', info);
    await openTripCamp(page, id);
    await expect.poll(async () => (await tripCamp(page))!.layers, { timeout: 20_000 }).toContain('skin-firebird-sword');
    await expect.poll(async () => (await tripCamp(page))!.textures, { timeout: 20_000 }).toContain('dye:armor-heavy:crimson');
    expect((await tripCamp(page))!.textures).toContain('pets');
    await shot(page, 'trip-camp-weapon-skin-and-dye', info);
  });

  test('a dungeon loads the pets atlas only once a party member wears a weapon skin, and then draws it and the dye', async ({ page, context }, info) => {
    await quietArrivals(context);
    const now = Date.now(), plain = dungeonData(PLAIN), skinned = dungeonData(SKINNED(now));
    const live = await routeLiveReads(context, plain.data);
    const seen = watchArt(page);
    await openDungeon(page, plain.url);
    await page.waitForTimeout(1_500);
    expect(seen).toEqual({ pets: 0, details: 0 });
    live.setWorld({ ...skinned.data.world!, revision: 'dungeon-2' });
    await openDungeon(page, skinned.url);
    await expect.poll(() => seen.pets, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect.poll(() => seen.details, { timeout: 20_000 }).toBeGreaterThan(0);
    const unit = await page.evaluate(id => window.__cloudiatorDungeonScene!.debug()!.party.find(u => u.gladiatorId === id) ?? null, skinned.gladiatorId);
    expect(unit?.extras).toMatchObject({ weaponSkin: 'firebird-sword', armorDye: { color: 'crimson' } });
    await shot(page, 'dungeon-weapon-skin-and-dye', info);
  });
});

test.describe('the camp draws dyes, frees their textures and shows the eyes (camp harness)', () => {
  test.skip(production, HARNESS);

  async function openCamp(page: Page, reduced = true) {
    await quietArrivals(page.context());
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  }
  const players = async (page: Page) => (await page.evaluate(() => window.__cloudiatorCamp!.state()!)).actors.filter(a => a.kind === 'player');
  /**
   * The first awake player drawn in the male body from the middle of the list on: the layers these checks name (the costume's and its
   * eyes, the armor's) are his, and a sleeper shows no eyes. 2.0.8 added two women to the fixture camp, which moved a woman (her
   * costume, her cut of the armor) into the middle of the list.
   */
  const maleSubject = async (page: Page) => {
    const all = await players(page);
    const women = await page.evaluate(ids => {
      const world = window.__cloudiatorCamp!.world()!;
      return ids.filter(id => world.actors.find(a => a.gladiatorId === id)?.appearance?.body === 'female');
    }, all.map(a => a.id));
    const from = Math.floor(all.length / 2);
    return [...all.slice(from), ...all.slice(0, from)].find(a => a.action !== 'sleep' && !women.includes(a.id))!.id;
  };
  type Look = { equipmentSilhouettes?: string[]; looks?: Record<string, unknown>; location?: string };
  /** Pushes a world in which each named gladiator wears the given look (null: leaves the world). */
  const dress = (page: Page, changes: Record<string, Look | null>) => page.evaluate(changes => {
    const hook = window.__cloudiatorCamp!, world = hook.world()!;
    hook.setWorld({ ...world, revision: `${world.revision}+`, actors: world.actors.filter(a => changes[a.gladiatorId] !== null).map(a => {
      const change = changes[a.gladiatorId];
      return change ? { ...a, ...change, looks: change.looks ? { banner: null, pet: null, ...change.looks } : a.looks } as typeof a : a;
    }) });
  }, changes);
  const layersOf = (page: Page, id: string) => page.evaluate(i => window.__cloudiatorCamp!.actorLayers(i) ?? [], id);
  const stateOf = (page: Page, id: string) => page.evaluate(i => window.__cloudiatorCamp!.state()!.actors.find(a => a.id === i) ?? null, id);
  const textures = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.dyeTextureCount());
  const campNow = (page: Page) => page.evaluate(() => window.__cloudiatorShell?.clock.now() ?? window.__cloudiatorCamp!.world()!.serverNowMs);
  async function closeUp(page: Page, id: string, zoom = 4) {
    const at = (await stateOf(page, id))!;
    await page.evaluate(({ x, y, zoom }) => window.__cloudiatorCamp!.centerOn(x, y, zoom), { x: at.x, y: at.y, zoom });
    await page.waitForTimeout(400);
  }

  test('a dye that ends while the camp is open stops drawing without a reload', async ({ page }) => {
    await openCamp(page);
    const subject = await maleSubject(page);
    const now = await campNow(page);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now);
    expect(await textures(page)).toBe(0);
    await dress(page, { [subject]: { equipmentSilhouettes: ['weapon-sword', 'offhand-shield', 'head-helmet', 'armor-heavy'],
      looks: { armorDye: { color: 'crimson', endsAtMs: now + MIN }, weaponDye: { color: 'gold', endsAtMs: now + 2 * MIN } } } });
    const textureOf = async (layer: string) => (await layersOf(page, subject)).find(l => l.id === layer)?.texture ?? null;
    await expect.poll(() => textureOf('armor-heavy'), { timeout: 20_000 }).toBe('dye:armor-heavy:crimson');
    await expect.poll(() => textureOf('weapon-sword'), { timeout: 20_000 }).toBe('dye:weapon-sword:gold');
    const both = await textures(page);
    expect(both).toBeGreaterThanOrEqual(2);
    const canvases = await page.evaluate(() => window.__cloudiatorCamp!.canvases());
    // The armor's run ends: the next frame draws the armor undyed and frees its textures; the weapon keeps its gold.
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now + MIN + 1_000);
    await expect.poll(() => textureOf('armor-heavy'), { timeout: 20_000 }).toBe('gladiators');
    expect(await textureOf('weapon-sword')).toBe('dye:weapon-sword:gold');
    expect((await stateOf(page, subject))!.dyes).toEqual({ 'weapon-sword': 'gold' });
    expect(await textures(page)).toBe(1);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now + 2 * MIN + 1_000);
    await expect.poll(() => textureOf('weapon-sword'), { timeout: 20_000 }).toBe('gladiators');
    expect((await stateOf(page, subject))!.dyes).toEqual({});
    expect(await textures(page)).toBe(0);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.canvases())).toBe(canvases);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
  });

  test('a dyed actor that leaves the camp frees its generated textures', async ({ page }) => {
    await openCamp(page);
    const all = await players(page), [walker, gone] = [all[1].id, all[2].id];
    const now = await campNow(page);
    const kit = { equipmentSilhouettes: KIT_10, looks: { armorDye: { color: 'jade', endsAtMs: now + DAY }, weaponDye: { color: 'violet', endsAtMs: now + DAY } } };
    await dress(page, { [walker]: kit, [gone]: { ...kit, looks: { armorDye: { color: 'blue', endsAtMs: now + DAY } } } });
    await expect.poll(async () => (await stateOf(page, gone))?.dyes ?? {}, { timeout: 20_000 }).toMatchObject({ 'armor-heavy': 'blue' });
    await expect.poll(async () => (await stateOf(page, walker))?.dyes ?? {}, { timeout: 20_000 }).toMatchObject({ 'armor-heavy': 'jade', 'weapon-sword': 'violet' });
    const held = await textures(page);
    const own = Object.keys((await stateOf(page, gone))!.dyes).length;
    expect(held).toBe(own + Object.keys((await stateOf(page, walker))!.dyes).length);
    // One leaves the world: its textures go at once. The other walks out to an expedition: its textures go when it has left.
    await dress(page, { [gone]: null });
    await expect.poll(() => textures(page), { timeout: 20_000 }).toBe(held - own);
    await dress(page, { [walker]: { location: 'expedition:woodland', activityStatus: 'active' } as Look });
    await expect.poll(() => textures(page), { timeout: 60_000 }).toBe(0);
    expect(await layersOf(page, walker)).toEqual([]);
  });

  test('eyes show the weapon and shield over a full-body skin and two hands hide the shield', async ({ page }, info) => {
    await openCamp(page);
    const subject = await maleSubject(page);
    const sprites = async () => (await layersOf(page, subject)).map(l => l.id);
    const shown = async () => (await stateOf(page, subject))!.layers;
    const named = (ids: string[], layer: string) => ids.filter(id => id.replace(/^(back|front):/, '') === layer);
    // A full-body skin with both eyes on: the sword and the shield are drawn over the costume (their costume fits), one side per frame.
    await dress(page, { [subject]: { equipmentSilhouettes: ['weapon-sword', 'offhand-shield'], looks: { skin: 'ashroad-ronin', showWeapon: true, showShield: true } } });
    await expect.poll(async () => named(await sprites(), 'skin-ashroad-ronin').length, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect.poll(async () => named(await sprites(), 'costume-weapon-sword').length, { timeout: 20_000 }).toBeGreaterThan(0);
    expect(named(await sprites(), 'costume-offhand-shield').length).toBeGreaterThan(0);
    await expect.poll(async () => named(await shown(), 'costume-weapon-sword').length, { timeout: 20_000 }).toBe(1);
    await expect.poll(async () => named(await shown(), 'costume-offhand-shield').length, { timeout: 20_000 }).toBe(1);
    await closeUp(page, subject);
    await shot(page, 'camp-full-body-skin-eyes', info);
    // Eyes off: the costume alone.
    await dress(page, { [subject]: { equipmentSilhouettes: ['weapon-sword', 'offhand-shield'], looks: { skin: 'ashroad-ronin', showWeapon: false, showShield: false } } });
    await expect.poll(async () => named(await shown(), 'costume-weapon-sword').length, { timeout: 20_000 }).toBe(0);
    expect(named(await shown(), 'costume-offhand-shield')).toEqual([]);
    // A weapon skin with the weapon eye shows over the costume too.
    await dress(page, { [subject]: { equipmentSilhouettes: ['weapon-sword', 'offhand-shield'], looks: { skin: 'ashroad-ronin', weaponSkin: 'firebird-sword', showWeapon: true, showShield: true } } });
    await expect.poll(async () => named(await shown(), 'skin-firebird-sword').length, { timeout: 20_000 }).toBe(1);
    expect(named(await sprites(), 'costume-weapon-sword')).toEqual([]);
    await closeUp(page, subject);
    await shot(page, 'camp-full-body-skin-eyes-weapon-skin', info);
    // A spear takes two hands: with both eyes on, the spear shows and no shield is drawn.
    await dress(page, { [subject]: { equipmentSilhouettes: ['weapon-spear', 'offhand-shield'], looks: { skin: 'ashroad-ronin', showWeapon: true, showShield: true } } });
    await expect.poll(async () => named(await shown(), 'costume-weapon-spear').length, { timeout: 20_000 }).toBe(1);
    expect(named(await sprites(), 'costume-offhand-shield')).toEqual([]);
  });

  test('a busy camp with many dyed gladiators: the generated texture count for the phone memory check', async ({ page }, info) => {
    await openCamp(page);
    const all = await players(page), now = await campNow(page);
    const kits = [KIT_10, ['spear:1:common', 'leather-hood:1:common', 'light-armor:1:common', 'light-boots:1:common'],
      ['axe:1:common', 'round-shield:1:common', 'heavy-armor:1:common'], ['bow:1:common', 'iron-helmet:1:common', 'light-armor:1:common', 'heavy-boots:1:common']];
    const dyed = all.slice(0, 16);
    await dress(page, Object.fromEntries(dyed.map((a, i) => [a.id, { equipmentSilhouettes: kits[i % kits.length],
      looks: { armorDye: { color: DYE_IDS[i % DYE_IDS.length], endsAtMs: now + DAY }, weaponDye: { color: DYE_IDS[(i + 5) % DYE_IDS.length], endsAtMs: now + DAY } } }])));
    await expect.poll(async () => {
      const state = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
      return dyed.every(d => Object.keys(state.actors.find(a => a.id === d.id)?.dyes ?? {}).length > 0);
    }, { timeout: 30_000 }).toBe(true);
    const state = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
    const pairs = new Set(dyed.flatMap(d => Object.entries(state.actors.find(a => a.id === d.id)!.dyes).map(([layer, color]) => `${layer}:${color}`)));
    const count = await textures(page);
    // One texture per distinct layer and color drawn now (shared by every gladiator that draws the same pair), at most 24 a game
    // (final review F2): this camp asks for more, so it holds exactly the cap and the layers past it draw undyed, from their atlas.
    expect(pairs.size).toBeGreaterThan(DYED_TEXTURE_CAP);
    expect(count).toBe(DYED_TEXTURE_CAP);
    const drawn = (await Promise.all(dyed.map(async d => ({ dyes: state.actors.find(a => a.id === d.id)!.dyes, layers: await layersOf(page, d.id) }))))
      .flatMap(({ dyes, layers }) => layers.filter(l => Object.hasOwn(dyes, l.id.replace(/^(back|front):/, ''))));
    expect(new Set(drawn.map(l => l.texture).filter(t => t.startsWith('dye:'))).size).toBe(DYED_TEXTURE_CAP);
    expect(drawn.some(l => !l.texture.startsWith('dye:'))).toBe(true);
    const record = { players: all.length, dyedGladiators: dyed.length, dyeTextureCount: count, layerColorPairs: pairs.size, cap: DYED_TEXTURE_CAP, project: info.project.name };
    info.annotations.push({ type: 'dyeTextureCount', description: JSON.stringify(record) });
    const file = info.outputPath(`dye-texture-count-${info.project.name}.json`);
    writeFileSync(file, JSON.stringify(record, null, 2));
    await info.attach('dye-texture-count.json', { path: file, contentType: 'application/json' });
    if (process.env.AVI_SHOTS) { mkdirSync(process.env.AVI_SHOTS, { recursive: true }); copyFileSync(file, `${process.env.AVI_SHOTS}/dye-texture-count-${info.project.name}.json`); }
  });
});
