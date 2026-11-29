import { expect, test, type Locator, type Page } from './fixtures';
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
