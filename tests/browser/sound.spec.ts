import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { itemFixture } from '../fixtures/domain';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { AUDIO_PREFS_KEY } from '../../src/features/audio/preferences';
import { SLOT_MS } from './live-routes';
import { inventoryFlow } from './inventory-flow';
import { closeItemCard, selectItem } from './items-flow';
import { openItemCard, openMenuSection, openSection } from './section-helpers';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { SOUND_MANIFEST } from '../../src/features/audio/sound-manifest';
import { campReady, closeMenu, cornerChip, openMenu, quietArrivals } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const speaker = (root: Locator) => root.getByTestId('sound-speaker');
const settings = (page: Page) => openMenu(page, 'Settings');
const sound = (panel: Locator) => panel.getByRole('region', { name: 'Sound', exact: true });

async function visibleTarget(control: Locator, viewportWidth: number) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(43.95);
  expect(box.height).toBeGreaterThanOrEqual(43.95);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewportWidth + 0.5);
  return box;
}

test.describe('sound on this device', () => {
  test.skip(production, 'These sound checks use the fixture camp and scenes.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
  });

  test('defaults to off, adjusts each channel, and restores the mix on reload', async ({ page }, info) => {
    const audioPaths: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (request.resourceType() === 'media' || /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(path)) audioPaths.push(path);
    });
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    const width = page.viewportSize()!.width;
    const chip = cornerChip(page);
    await Promise.all([
      expect(chip.locator('[data-daily-reward-button]')).toBeVisible(),
      expect(chip.locator('[data-messages-button]')).toBeVisible(),
      expect(chip.locator('[data-account-button]')).toBeVisible(),
      expect(chip.getByRole('button', { name: /^Game Info/ })).toBeVisible(),
    ]);
    const quick = speaker(chip);
    await visibleTarget(quick, width);
    const collided = await chip.evaluate(element => {
      const speaker = element.querySelector('[data-testid="sound-speaker"]')!;
      const target = speaker.getBoundingClientRect();
      return [...element.querySelectorAll('button')].some(button => {
        if (button === speaker) return false;
        const rect = button.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.left < target.right - 0.5
          && rect.right > target.left + 0.5 && rect.top < target.bottom - 0.5 && rect.bottom > target.top + 0.5;
      });
    });
    expect(collided).toBe(false);
    await expect(quick).toHaveAccessibleName('Turn sound on');

    const panel = await settings(page);
    await expect(panel.getByRole('heading', { level: 3 })).toHaveText(['Menu', 'Sound', 'Names and titles', 'Seasonal decorations']);
    const section = sound(panel);
    const music = section.getByRole('slider', { name: 'Music volume' });
    const effects = section.getByRole('slider', { name: 'Sound effects volume' });
    const mute = section.getByRole('button', { name: 'Mute music', exact: true });
    const enable = section.getByRole('button', { name: 'Turn sound on' });
    await expect(section.getByText('Sound is off', { exact: true })).toBeVisible();
    await expect(music).toHaveAttribute('aria-valuetext', '30%');
    await expect(effects).toHaveAttribute('aria-valuetext', '60%');
    const menuSize = panel.getByRole('radiogroup', { name: 'Menu size', exact: true });
    for (const size of ['Medium', 'Small']) {
      await menuSize.getByRole('radio', { name: size, exact: true }).check();
      await expect(panel).toHaveAttribute('data-menu-size', size.toLowerCase());
      for (const target of info.project.name === 'mobile' ? [enable, mute, music, effects] : [enable, mute]) {
        await target.scrollIntoViewIfNeeded();
        await visibleTarget(target, width);
      }
    }
    await mute.press('Enter');
    const unmute = section.getByRole('button', { name: 'Unmute music' });
    await expect(unmute).toBeFocused();
    await music.press('ArrowRight');
    await expect(music).toHaveValue('31');
    await expect(unmute).toBeVisible();
    if (info.project.name === 'mobile') {
      const range = await visibleTarget(effects, width);
      await effects.tap({ position: { x: 12, y: range.height / 2 } });
      await expect(effects).not.toHaveValue('60');
    }
    await effects.press('Home');
    await expect(effects).toHaveAttribute('aria-valuetext', '0%');
    await expect(section.getByRole('button', { name: 'Mute sound effects', exact: true })).toBeVisible();

    await enable.press('Enter');
    await expect(section.getByRole('button', { name: 'Turn sound off' })).toBeFocused();
    await expect(section.getByText('Sound is on', { exact: true })).toBeVisible();
    await closeMenu(page);
    await expect(quick).toHaveAccessibleName('Turn sound off');
    await expect(quick).toHaveAttribute('data-sounding', 'false');

    await page.reload();
    await campReady(page);
    const restored = sound(await settings(page));
    await expect(restored.getByText('Sound is on', { exact: true })).toBeVisible();
    await expect(restored.getByRole('slider', { name: 'Music volume' })).toHaveAttribute('aria-valuetext', '31%');
    await expect(restored.getByRole('slider', { name: 'Sound effects volume' })).toHaveAttribute('aria-valuetext', '0%');
    expect(audioPaths).toEqual([]);
    await restored.getByRole('button', { name: 'Unmute music' }).click();
    await expect(restored.getByRole('slider', { name: 'Music volume' })).toHaveAttribute('aria-valuetext', '31%');
    await closeMenu(page);
    await expect(quick).toHaveAccessibleName('Turn sound off');
    await expect.poll(() => audioPaths).toEqual([SOUND_MANIFEST['camp-music'].file]);
  });

  test('shares the Arena header speaker with camp and leaves Back and the replay counter clear', async ({ page }, info) => {
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    const campSpeaker = speaker(cornerChip(page));
    if (info.project.name === 'mobile') await campSpeaker.tap(); else await campSpeaker.click();
    await expect(campSpeaker).toHaveAccessibleName('Turn sound off');
    const results = await openMenu(page, 'Results');
    await expect(results.getByRole('tab', { name: /^My bouts/ })).toHaveAttribute('aria-selected', 'true', { timeout: 45_000 });
    await results.getByRole('button', { name: /^Watch: vs Varro, / }).click();
    const scene = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(scene.getByRole('heading', { name: 'Aster vs Varro' })).toBeVisible({ timeout: 45_000 });
    const top = scene.getByTestId('scene-top');
    const quick = speaker(top);
    const back = top.getByRole('button', { name: 'Back to My bouts' });
    const box = await visibleTarget(quick, page.viewportSize()!.width);
    const backBox = (await back.boundingBox())!;
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(box.x);
    if (info.project.name === 'mobile') {
      const counter = top.locator('[data-bout-counter]');
      await expect(counter).toBeVisible();
      const countBox = (await counter.boundingBox())!;
      expect(backBox.x + backBox.width).toBeLessThanOrEqual(countBox.x);
      expect(countBox.x + countBox.width).toBeLessThanOrEqual(box.x);
    }
    await expect(quick).toHaveAccessibleName('Turn sound off');
    await quick.press('Enter');
    await expect(quick).toBeFocused();
    await expect(quick).toHaveAccessibleName('Turn sound on');
    await back.click();
    await expect(sound(await settings(page)).getByText('Sound is off', { exact: true })).toBeVisible();
  });

  test('shares the speaker between camp, the dungeon run and a room replay', async ({ page }) => {
    const { activityId } = DUNGEON_FIXTURES['full-victory'];
    await page.goto(`/game/?mode=fixture&view=dungeon&activity=${activityId}`);
    const scene = page.getByRole('dialog', { name: 'Dungeon', exact: true });
    await expect(scene.getByRole('heading', { name: 'Wolf Den', exact: true })).toBeVisible({ timeout: 45_000 });
    const top = scene.getByTestId('scene-top');
    const quick = speaker(top);
    await visibleTarget(quick, page.viewportSize()!.width);
    await expect(quick).toHaveAccessibleName('Turn sound on');
    await quick.click();
    await expect(quick).toHaveAccessibleName('Turn sound off');
    await scene.getByRole('link', { name: 'Watch Room 1', exact: true }).click();
    const fight = page.getByRole('dialog', { name: 'Dungeon fight replay', exact: true });
    const fightSpeaker = speaker(fight);
    await visibleTarget(fightSpeaker, page.viewportSize()!.width);
    await expect(fightSpeaker).toHaveAccessibleName('Turn sound off');
    await fightSpeaker.click();
    await fight.getByRole('button', { name: 'Back to run' }).click();
    await expect(quick).toHaveAccessibleName('Turn sound on');
    await top.getByRole('button', { name: 'Back to Camp' }).click();
    await expect(speaker(cornerChip(page))).toHaveAccessibleName('Turn sound on');
  });

  test('recovers from browser blocking in Settings and from the scene speaker', async ({ page, context }) => {
    await context.addInitScript(() => {
      const attempts = new WeakMap<AudioContext, number>();
      const NativeAudioContext = window.AudioContext;
      window.AudioContext = class extends NativeAudioContext {
        get state(): AudioContextState {
          if ((attempts.get(this) ?? 0) < 2) return 'suspended';
          return Reflect.get(NativeAudioContext.prototype, 'state', this) as AudioContextState;
        }
        resume() {
          const attempt = (attempts.get(this) ?? 0) + 1;
          attempts.set(this, attempt);
          if (attempt === 1) return Promise.reject(new DOMException('User activation needed', 'NotAllowedError'));
          return super.resume();
        }
      };
    });
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    const section = sound(await settings(page));
    await section.getByRole('button', { name: 'Turn sound on' }).click();
    await expect(section.getByRole('status')).toHaveText('Sound paused by your browser.');
    await section.getByRole('button', { name: 'Start sound' }).press('Enter');
    await expect(section.getByText('Sound paused by your browser.')).toBeHidden();
    await expect(section.getByRole('button', { name: 'Turn sound off' })).toBeFocused();

    await page.goto(`/game/?mode=fixture&view=replay&activity=${REPLAY_FIXTURES.pvp.activityId}`);
    const scene = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(scene.getByRole('heading', { name: 'Aster vs Varro' })).toBeVisible({ timeout: 45_000 });
    const quick = speaker(scene.getByTestId('scene-top'));
    // The first deliberate game activation on a saved-on load hits the policy block again.
    await scene.getByRole('group', { name: 'Replay controls', exact: true }).getByRole('button', { name: /^(Play|Pause)$/ }).click();
    await expect(quick).toHaveAccessibleName('Start sound');
    await quick.press('Enter');
    await expect(quick).toHaveAccessibleName('Turn sound off');
    await expect(quick).toBeFocused();
  });
});

// ---- 2.0.6 Task 18: wearing, selling, salvaging and discarding have sounds --------------------------------------------------------------
// The page's audio is watched from inside: every decoded effect file (by its byte length) and every buffer source started, so a test reads which
// of the seven item-card sounds were really asked to play, and how many times. Sound is on (effects 60%), the music is at 0.
const CUES = ['wear-metal', 'wear-wood', 'wear-plate', 'take-off', 'sell', 'salvage', 'discard'] as const;
type Cue = typeof CUES[number];
const cueBytes = Object.fromEntries(CUES.map(id => [id, readFileSync(join('public', SOUND_MANIFEST[id].file!)).length])) as Record<Cue, number>;

async function listenForCues(context: BrowserContext) {
  await context.addInitScript(key => {
    localStorage.setItem(key, JSON.stringify({ soundOn: true, musicVolume: 0, musicMuted: false, effectsVolume: 60, effectsMuted: false }));
    const spy = window as unknown as { __heard: number[]; __decoded: number[]; __playing: number };
    spy.__heard = []; spy.__decoded = []; spy.__playing = 0;
    const lengths = new WeakMap<AudioBuffer, number>();
    const decode = AudioContext.prototype.decodeAudioData as (this: AudioContext, bytes: ArrayBuffer, ...rest: unknown[]) => Promise<AudioBuffer>;
    AudioContext.prototype.decodeAudioData = function (this: AudioContext, bytes: ArrayBuffer, ...rest: unknown[]) {
      const length = bytes.byteLength;
      return decode.call(this, bytes, ...rest).then(buffer => { lengths.set(buffer, length); spy.__decoded.push(length); return buffer; });
    } as typeof AudioContext.prototype.decodeAudioData;
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function (this: AudioContext) {
      const source = create.call(this);
      const start = source.start.bind(source);
      source.start = (...args: Parameters<AudioBufferSourceNode['start']>) => {
        spy.__heard.push((source.buffer && lengths.get(source.buffer)) ?? 0);
        start(...args);
        spy.__playing += 1;
        source.addEventListener('ended', () => { spy.__playing -= 1; }, { once: true });
      };
      return source;
    };
  }, AUDIO_PREFS_KEY);
}
/**
 * The item-card sounds started so far, in order (other effects, such as a click, are left out), read once the last of them has ended: the
 * engine plays at most four effects at a time and drops the next, a limit that a test's presses reach within a second and a player's do not.
 */
async function heard(page: Page): Promise<Cue[]> {
  await page.waitForFunction(() => (window as unknown as { __playing: number }).__playing === 0, undefined, { timeout: 20_000 });
  const lengths = await page.evaluate(() => (window as unknown as { __heard: number[] }).__heard);
  return lengths.flatMap(length => CUES.filter(id => cueBytes[id] === length));
}
/** Waits until the cues' files are decoded (an unloaded cue is dropped, never queued): the card's own preload brings them. */
async function loaded(page: Page, ...cues: Cue[]) {
  await page.waitForFunction(lengths => lengths.every(length => (window as unknown as { __decoded: number[] }).__decoded.includes(length)), cues.map(id => cueBytes[id]), { timeout: 20_000 });
}

test.describe('the item card’s sounds', () => {
  test.skip(production, 'These checks use the routed live owner (development transport only).');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
    await listenForCues(context);
  });
  const pieces = (...ids: string[]) => ids.map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  const wornRegion = (menu: Locator) => menu.getByRole('region', { name: 'Worn equipment', exact: true });
  const nobodyWears = (state: OwnerState) => {
    state.processedSlotIndex = Math.floor(Date.now() / SLOT_MS);
    state.currentBuild.equipment = { weapon: null, offHand: null, head: null, body: null, feet: null };
  };
  /** Wears `piece` from the Inventory's card: waits for its sound to load, presses Wear, and waits for the accepted line. */
  async function wearHere(page: Page, menu: Locator, piece: ItemInstance, cue: Cue) {
    const card = await selectItem(menu, piece.id);
    await loaded(page, cue);
    await card.getByRole('button', { name: /^Wear / }).click();
    await expect(card.getByRole('status')).toContainText('will be worn from the next slot');
  }

  test('wearing a piece plays its sound once, only when it is accepted, from the Inventory and from My gladiator', async ({ page, context, hasTouch }) => {
    const flow = await inventoryFlow(context);
    const [sword, axe, helmet, helmet2, sword2] = pieces('sword:1:common', 'axe:1:common', 'iron-helmet:1:common', 'iron-helmet:1:uncommon', 'sword:1:uncommon');
    flow.state.inventory = [sword, axe, helmet, helmet2, sword2];
    nobodyWears(flow.state);
    expect(new Set(Object.values(cueBytes)).size, 'each cue file has its own length').toBe(CUES.length);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await wearHere(page, menu, sword, 'wear-metal');
    expect(await heard(page)).toEqual(['wear-metal']);
    await wearHere(page, menu, axe, 'wear-wood');
    expect(await heard(page)).toEqual(['wear-metal', 'wear-wood']);
    await wearHere(page, menu, helmet, 'wear-plate');
    expect(await heard(page)).toEqual(['wear-metal', 'wear-wood', 'wear-plate']);
    expect(flow.commands.map(command => command.kind)).toEqual(['queue-build', 'queue-build', 'queue-build']);

    // A refusal stays silent: the line says why, and nothing more is heard.
    flow.reject('invalid');
    const card = await selectItem(menu, helmet2.id);
    await card.getByRole('button', { name: /^Wear / }).click();
    await expect(menu.getByRole('alert').first()).toBeVisible();
    expect(flow.commands).toHaveLength(4);
    expect(await heard(page)).toEqual(['wear-metal', 'wear-wood', 'wear-plate']);
    flow.reject('');

    // The same piece's sound from My gladiator's picker.
    const gear = await openMenuSection(page, 'My gladiator', 'Worn equipment');
    await wornRegion(gear).getByRole('button', { name: /^Weapon:/ }).click();
    const picker = gear.getByRole('dialog', { name: 'Change Weapon', exact: true });
    if (hasTouch) await picker.getByTestId(`pick-${sword2.id}`).tap(); else await picker.getByTestId(`pick-${sword2.id}`).click();
    await loaded(page, 'wear-metal');
    await picker.getByRole('button', { name: /^Wear / }).click();
    await expect(wornRegion(gear).getByRole('status')).toContainText('will be worn from the next slot');
    expect(await heard(page)).toEqual(['wear-metal', 'wear-wood', 'wear-plate', 'wear-metal']);
  });

  test('undo, Remove and Cancel changes rustle as taking off, from both places', async ({ page, context, hasTouch }) => {
    const flow = await inventoryFlow(context);
    const [worn, spare, helmet] = pieces('sword:1:common', 'sword:1:uncommon', 'iron-helmet:1:common');
    flow.state.inventory = [worn, spare, helmet];
    nobodyWears(flow.state);
    flow.state.currentBuild.equipment.weapon = worn.id;
    worn.reservation = { kind: 'equipment', referenceId: flow.state.gladiatorId };
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await wearHere(page, menu, spare, 'wear-metal');
    const card = await selectItem(menu, spare.id);
    await loaded(page, 'take-off');
    await card.getByRole('button', { name: /^Undo wearing / }).click();
    await expect(card.getByRole('status')).toContainText('Swap undone.');
    expect(await heard(page)).toEqual(['wear-metal', 'take-off']);
    // Cancel changes in the Inventory's gear view.
    await wearHere(page, menu, helmet, 'wear-plate');
    await closeItemCard(menu); // on a phone the open card lies over the gear view
    await page.getByRole('button', { name: 'Cancel changes', exact: true }).click();
    await expect(menu.getByRole('status').filter({ hasText: 'Gear changes canceled.' }).first()).toBeVisible();
    expect(await heard(page)).toEqual(['wear-metal', 'take-off', 'wear-plate', 'take-off']);

    // From My gladiator: Remove, then Cancel changes in the box at the next slot.
    const gear = await openMenuSection(page, 'My gladiator', 'Worn equipment');
    await wornRegion(gear).getByRole('button', { name: /^Weapon:/ }).click();
    const picker = gear.getByRole('dialog', { name: 'Change Weapon', exact: true });
    if (hasTouch) await picker.getByRole('button', { name: 'Remove Sword and leave Weapon empty', exact: true }).tap();
    else await picker.getByRole('button', { name: 'Remove Sword and leave Weapon empty', exact: true }).click();
    await picker.getByRole('button', { name: 'Remove Sword', exact: true }).click();
    await expect(wornRegion(gear).getByRole('status')).toHaveText('Weapon will be emptied from the next slot.');
    expect(await heard(page)).toEqual(['wear-metal', 'take-off', 'wear-plate', 'take-off', 'take-off']);
    await wornRegion(gear).getByRole('region', { name: 'At the next slot', exact: true }).getByRole('button', { name: 'Cancel changes', exact: true }).click();
    await expect(wornRegion(gear).getByRole('status')).toHaveText('Gear changes canceled.');
    expect(await heard(page)).toEqual(['wear-metal', 'take-off', 'wear-plate', 'take-off', 'take-off', 'take-off']);
  });

  test('the first Cancel changes of a visit is heard with no piece of gear chosen', async ({ page, context }) => {
    const flow = await inventoryFlow(context);
    const [helmet] = pieces('iron-helmet:1:common');
    // The first item, whose card shows, is salvage: no card brings the sound of taking gear off.
    const salvage = { ...helmet, id: randomUUID(), catalogId: CATALOG_V1.salvage.id, rarity: 'common' as const, quantity: 3,
      stats: structuredClone(CATALOG_V1.salvage.stats) } as ItemInstance;
    flow.state.inventory = [salvage, helmet];
    nobodyWears(flow.state);
    helmet.reservation = { kind: 'equipment', referenceId: flow.state.gladiatorId };
    flow.state.pendingBuild = { build: { ...structuredClone(flow.state.currentBuild), version: flow.state.buildVersion,
      equipment: { ...flow.state.currentBuild.equipment, head: helmet.id } }, effectiveSlotIndex: flow.state.processedSlotIndex + 1,
      reservedMoney: 0, reservedItemIds: [helmet.id], operationId: randomUUID() };
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    const cancel = menu.getByRole('button', { name: 'Cancel changes', exact: true });
    await expect(cancel).toBeVisible();
    await expect(menu.locator('[data-section="inventory"] [data-page-row][aria-pressed="true"]')).toHaveAttribute('aria-label', /^Salvage/);
    await loaded(page, 'take-off');
    await cancel.click();
    await expect(menu.getByRole('status').filter({ hasText: 'Gear changes canceled.' }).first()).toBeVisible();
    expect(await heard(page)).toEqual(['take-off']);
  });

  test('Sell, Salvage and Discard play their sounds once, for one piece, a stack of three and Select mode’s picks; a refusal and Buy back are silent', async ({ page, context }) => {
    const flow = await inventoryFlow(context);
    const [sword, axe, helmet, kept, spear, helmet2, armor, hood1, hood2, hood3] = pieces('sword:1:common', 'axe:1:common', 'iron-helmet:1:common', 'sword:1:uncommon',
      'spear:1:common', 'iron-helmet:1:uncommon', 'light-armor:1:uncommon', 'leather-hood:1:common', 'leather-hood:1:common', 'leather-hood:1:common');
    const boots = pieces('light-boots:1:common', 'light-boots:1:common', 'light-boots:1:common'), heavy = pieces('heavy-boots:1:common', 'heavy-boots:1:common', 'heavy-boots:1:common');
    const bought = pieces('axe:1:uncommon')[0];
    nobodyWears(flow.state);
    flow.state.inventory = [sword, axe, helmet, kept, spear, helmet2, armor, ...boots, ...heavy, hood1, hood2, hood3];
    const nextDay = (Math.floor(Date.now() / 14_400_000) + 1) * 14_400_000;
    flow.state.buyBack = [{ saleId: 7, item: bought, price: 20, soldAtMs: Date.now() - 60_000, expiresAtMs: nextDay }];
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops'), inv = menu.locator('.inventory-panel');
    const sales = () => flow.commands.filter(command => command.kind === 'sell-item').length;
    const outcome = (text: string | RegExp) => menu.getByRole('status').filter({ hasText: text }).first();

    // One piece: Sell sells at once.
    let card = await selectItem(menu, sword.id);
    await loaded(page, 'sell', 'salvage', 'discard');
    await card.getByRole('button', { name: /^Sell Sword/ }).click();
    await expect(outcome('buy it back')).toBeVisible();
    expect(await heard(page)).toEqual(['sell']);

    // A stack of three: three sales, one sound.
    card = await selectItem(menu, boots[0].id);
    await card.getByRole('button', { name: 'Max', exact: true }).click();
    await card.getByRole('button', { name: /^Sell 3 × Light boots/ }).click();
    await expect(outcome(/Sold 3 × Light boots/)).toBeVisible();
    expect(sales()).toBe(4);
    expect(await heard(page)).toEqual(['sell', 'sell']);

    // Salvage one piece, then a stack of three: one sound each.
    card = await selectItem(menu, axe.id);
    await card.getByRole('button', { name: /^Salvage for/ }).click();
    await page.locator('dialog[open]').getByRole('button', { name: /^Salvage for/ }).click();
    await expect(outcome('Salvaged the Axe')).toBeVisible();
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage']);
    card = await selectItem(menu, heavy[0].id);
    await card.getByRole('button', { name: 'Max', exact: true }).click();
    await card.getByRole('button', { name: /^Salvage 3 × Heavy boots/ }).click();
    await page.locator('dialog[open]').getByRole('button', { name: /^Salvage for/ }).click();
    await expect.poll(() => flow.commands.filter(command => command.kind === 'salvage-item').length).toBe(4);
    await expect(inv.getByTestId(`tile-${heavy[0].id}`)).toHaveCount(0);
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage', 'salvage']);

    // Discard asks first, then plays once.
    card = await selectItem(menu, helmet.id);
    await card.getByRole('button', { name: 'Discard', exact: true }).click();
    await page.getByRole('dialog', { name: 'Confirm discard' }).getByRole('button', { name: 'Confirm discard' }).click();
    await expect(outcome('Item discarded.')).toBeVisible();
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage', 'salvage', 'discard']);

    // Select mode's picks: three sales, one sound.
    await inv.getByRole('button', { name: 'Select', exact: true }).click();
    for (const name of ['Spear, level 1 common', 'Iron helmet, level 1 uncommon', 'Light armor, level 1 uncommon']) await inv.getByTestId('inventory-grid').getByRole('checkbox', { name: `Select ${name}`, exact: true }).click();
    await inv.getByRole('group', { name: 'Picked items', exact: true }).getByRole('button', { name: /^Sell · \d+ gold$/ }).click();
    await page.getByRole('dialog', { name: /^Sell 3 items for/ }).getByRole('button', { name: 'Sell 3 items', exact: true }).click();
    await expect(outcome(/Sold 3 items/)).toBeVisible();
    expect(sales()).toBe(7);
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage', 'salvage', 'discard', 'sell']);

    // A refusal is silent: a single sale, then a run whose first piece is refused.
    flow.reject('conflict');
    card = await selectItem(menu, kept.id);
    await card.getByRole('button', { name: /^Sell Sword/ }).click();
    await expect(menu.getByRole('alert').first()).toBeVisible();
    flow.reject('');
    flow.refuseSale(1, 'conflict');
    card = await selectItem(menu, hood1.id);
    await card.getByRole('button', { name: 'Max', exact: true }).click();
    await card.getByRole('button', { name: /^Sell 3 × Leather hood/ }).click();
    await expect(menu.getByRole('alert').first()).toBeVisible();
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage', 'salvage', 'discard', 'sell']);

    // Buy back stays silent.
    const shops = (await openSection(menu, 'Shops')).getByRole('region', { name: 'Shops', exact: true });
    await shops.getByRole('group', { name: 'Shop filters', exact: true }).getByRole('button', { name: /^Buy back/ }).click();
    await openItemCard(menu);
    await shops.getByRole('region', { name: 'Offer details', exact: true }).getByRole('button', { name: 'Buy back for 20 gold' }).click();
    await expect(outcome(/Bought back/)).toBeVisible();
    expect(flow.commands.filter(command => command.kind === 'buy-back')).toHaveLength(1);
    expect(await heard(page)).toEqual(['sell', 'sell', 'salvage', 'salvage', 'discard', 'sell']);
  });
});

// ---- 2.0.8 Task 14: a sound for each kind of menu control -------------------------------------------------------------------------------
// Each file is known in the page by a sum over its bytes (open and close are the same length, so a length would not tell them apart).
const MENU_CUES = ['ui-click', 'ui-tab', 'ui-switch-on', 'ui-switch-off', 'ui-open', 'ui-close', 'ui-cancel', 'ui-step-up', 'ui-step-down', 'ui-refused', 'discard'] as const;
type MenuCue = typeof MENU_CUES[number];
const byteSum = (bytes: Uint8Array) => bytes.reduce((sum, byte, index) => (sum + byte * (index % 251 + 1)) % 2_147_483_647, bytes.length);
const menuSums = Object.fromEntries(MENU_CUES.map(id => [id, byteSum(readFileSync(join('public', SOUND_MANIFEST[id].file!)))])) as Record<MenuCue, number>;

test.describe('menu sounds', () => {
  test.skip(production, 'These checks use the routed live owner (development transport only).');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
    await context.addInitScript(key => {
      localStorage.setItem(key, JSON.stringify({ soundOn: true, musicVolume: 0, musicMuted: false, effectsVolume: 60, effectsMuted: false }));
      const spy = window as unknown as { __heard: number[]; __decoded: number[]; __playing: number };
      spy.__heard = []; spy.__decoded = []; spy.__playing = 0;
      const sums = new WeakMap<AudioBuffer, number>();
      const decode = AudioContext.prototype.decodeAudioData as (this: AudioContext, bytes: ArrayBuffer) => Promise<AudioBuffer>;
      AudioContext.prototype.decodeAudioData = function (this: AudioContext, bytes: ArrayBuffer) {
        const sum = new Uint8Array(bytes).reduce((total, byte, index) => (total + byte * (index % 251 + 1)) % 2_147_483_647, bytes.byteLength);
        return decode.call(this, bytes).then(buffer => { sums.set(buffer, sum); spy.__decoded.push(sum); return buffer; });
      } as typeof AudioContext.prototype.decodeAudioData;
      const create = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function (this: AudioContext) {
        const source = create.call(this);
        const start = source.start.bind(source);
        source.start = (...args: Parameters<AudioBufferSourceNode['start']>) => {
          spy.__heard.push((source.buffer && sums.get(source.buffer)) ?? 0);
          start(...args);
          spy.__playing += 1;
          source.addEventListener('ended', () => { spy.__playing -= 1; }, { once: true });
        };
        return source;
      };
    }, AUDIO_PREFS_KEY);
  });

  test('tabs, openers, switches, steppers and dialogs each make their own sound, and a control with its own sound only that', async ({ page, context }) => {
    const flow = await inventoryFlow(context);
    const boots = ['a', 'b', 'c'].map(() => ({ ...itemFixture(CATALOG_V1.items['light-boots:1:common']), id: randomUUID() }));
    flow.state.inventory = boots;
    flow.state.currentBuild.equipment = { weapon: null, offHand: null, head: null, body: null, feet: null };
    await page.goto('/game/');
    await campReady(page);

    /** One pass over the controls, back where it started. `expectCue` hears what each press played. */
    async function pass(expectCue: (act: () => Promise<unknown>, ...cues: MenuCue[]) => Promise<void>) {
      const account = cornerChip(page).locator('[data-account-button]');
      await expectCue(() => account.click(), 'ui-open');
      await expectCue(() => account.click(), 'ui-close');

      const settingsPanel = await openMenu(page, 'Settings');
      // A button switch still shows its old state at the press. The phone layout has no pin switch.
      const pin = settingsPanel.getByRole('switch', { name: 'Keep the menu open', exact: true });
      if (await pin.count()) {
        await expectCue(() => pin.click(), 'ui-switch-on');
        await expectCue(() => pin.click(), 'ui-switch-off');
      }
      await settingsPanel.getByRole('button', { name: /^Send feedback/ }).click();
      const feedback = page.locator('dialog[open]');
      // A press on the label: the box hears the browser's own click, already toggled.
      const label = feedback.getByText('Include game details', { exact: true });
      await expectCue(() => label.click(), 'ui-switch-off');
      await expectCue(() => label.click(), 'ui-switch-on');
      await expectCue(() => feedback.getByRole('button', { name: 'Cancel', exact: true }).click(), 'ui-cancel');
      await expectCue(() => closeMenu(page), 'ui-close');

      const menu = await openMenu(page, 'Inventory and shops');
      const sections = menu.getByRole('tablist', { name: 'Section tabs' });
      await expectCue(() => sections.getByRole('tab', { name: 'Shops' }).click(), 'ui-tab');
      // The tab already open says nothing.
      await expectCue(() => sections.getByRole('tab', { name: 'Shops' }).click());
      await expectCue(() => sections.getByRole('tab', { name: 'Inventory' }).click(), 'ui-tab');

      const card = await selectItem(menu, boots[0].id);
      const more = card.getByRole('button', { name: /^One more / }), fewer = card.getByRole('button', { name: /^One fewer / });
      await expectCue(() => fewer.click({ force: true }), 'ui-refused');
      await expectCue(() => more.click(), 'ui-step-up');
      await expectCue(() => fewer.click(), 'ui-step-down');
      await expectCue(() => card.getByRole('button', { name: 'Discard', exact: true }).click(), 'ui-click');
      await expectCue(() => page.locator('dialog[open]').getByRole('button', { name: 'Keep item', exact: true }).click(), 'ui-cancel');
      await closeItemCard(menu);
      await closeMenu(page);
      return menu;
    }

    // The first pass loads the sounds (an unloaded cue is dropped, never queued).
    await pass(async act => { await act(); });
    await page.waitForFunction(sums => sums.every(sum => (window as unknown as { __decoded: number[] }).__decoded.includes(sum)),
      MENU_CUES.filter(id => id !== 'discard').map(id => menuSums[id]), { timeout: 20_000 });
    const still = () => page.waitForFunction(() => (window as unknown as { __playing: number }).__playing === 0, undefined, { timeout: 20_000 });
    const played = async () => (await page.evaluate(() => (window as unknown as { __heard: number[] }).__heard.splice(0)))
      .map(sum => MENU_CUES.find(id => menuSums[id] === sum) ?? 'other');
    await pass(async (act, ...cues) => {
      await still();
      await played();
      await act();
      await still();
      expect(await played()).toEqual(cues);
    });

    // A press the server answers with a sound of its own plays only that one.
    const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, boots[0].id);
    await card.getByRole('button', { name: 'Discard', exact: true }).click();
    await page.waitForFunction(sum => (window as unknown as { __decoded: number[] }).__decoded.includes(sum), menuSums['ui-click']);
    await still();
    await played();
    // The discard cue loads at its first play; the press itself must add nothing.
    await page.locator('dialog[open]').getByRole('button', { name: 'Confirm discard', exact: true }).click();
    await expect.poll(() => flow.commands.filter(command => command.kind === 'discard-item').length).toBe(1);
    await still();
    expect((await played()).filter(cue => cue !== 'discard')).toEqual([]);
  });
});
