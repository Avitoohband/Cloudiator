import { expect, test, type Page } from './fixtures';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { contrastIssues } from './a11y-helpers';
import { reviewShot } from './review-shots';
import { routeLiveReads, seedSession, type LiveData } from './live-routes';
import { chipToggle, cornerChip, expectOwnerShown, quietArrivals } from './shell-helpers';

// Patch 2.0.3 (SQL66, idea 145; Avi, 2026-12-04: "I want the player to feel involved with the bugs and fixes"): the newest live bug or fix
// notice the 30-second revision read carries shows in the camp's notice column, "Known bug:" or "Fixed:" in bold, then the text, and ×
// ("Dismiss notice") that hides it on this device for good; the next live one then shows. Visitors see it too. Never over a scene or a
// modal dialog (the new-patch notice's rule), and its text is always plain text. Live mode uses the development-only intercepted transport.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const HOUR_MS = 3_600_000;
/** A time on the live transport's clock, which starts at the fixture world's server time. */
const later = (hours: number) => worldFixture.serverNowMs + hours * HOUR_MS;
const BUG = { id: '33333333-3333-4333-8333-333333333333', kind: 'bug', text: 'A Deep trip is holding changes.', endsAtMs: later(6) };
const FIXED = { id: '44444444-4444-4444-8444-444444444444', kind: 'fixed', text: 'Aerie parties start on Party challenge.', endsAtMs: later(4) };

const notice = (page: Page) => page.locator('[data-bug-notice]');
const dismiss = (page: Page) => notice(page).getByRole('button', { name: 'Dismiss notice', exact: true });

async function player(page: Page, data: Partial<LiveData> = {}) {
  const context = page.context();
  await seedSession(context);
  await quietArrivals(context);
  const owner: OwnerState = structuredClone(ownerFixture);
  await routeLiveReads(context, { world: { ...worldFixture, revision: 'notices-1' }, owner, notices: [BUG, FIXED], ...data });
  await page.goto('/game/');
  await expectOwnerShown(page, 'Aster');
}

test.describe('bug and fix notices in live mode', () => {
  test.skip(production, 'Live mode uses the development-only intercepted Supabase transport.');

  test('shows the newest live notice; × hides it for good on this device and the next one shows', async ({ page }, testInfo) => {
    await player(page);
    await expect(notice(page)).toHaveAttribute('role', 'status');
    await expect(notice(page)).toContainText('Known bug: A Deep trip is holding changes.');
    await expect(notice(page).locator('b')).toHaveText('Known bug:');
    await expect(dismiss(page)).toBeVisible();
    // It never takes the focus.
    await chipToggle(page).focus();
    await expect(chipToggle(page)).toBeFocused();
    expect(await contrastIssues(notice(page)), 'the notice').toEqual([]);
    const box = (await notice(page).boundingBox())!;
    const chip = (await cornerChip(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(chip.y + chip.height);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await reviewShot(page, testInfo, 'notice-bug');
    await dismiss(page).click();
    await expect(notice(page)).toContainText('Fixed: Aerie parties start on Party challenge.');
    await expect(notice(page).locator('b')).toHaveText('Fixed:');
    await reviewShot(page, testInfo, 'notice-fixed');
    // A reload keeps the first one dismissed.
    await page.reload();
    await expectOwnerShown(page, 'Aster');
    await expect(notice(page)).toContainText('Fixed: Aerie parties start on Party challenge.');
    await dismiss(page).click();
    await expect(dismiss(page)).toHaveCount(0);
    await expect(notice(page)).toHaveText('');
  });

  test('a visitor (no session) sees the notice and can dismiss it', async ({ page }) => {
    const context = page.context();
    await quietArrivals(context);
    await routeLiveReads(context, { world: { ...worldFixture, revision: 'notices-1' }, notices: [BUG] });
    await page.goto('/game/');
    await expect(cornerChip(page).getByRole('button', { name: /^Sign in (with Google )?to join$/ })).toBeVisible();
    await expect(notice(page)).toContainText('Known bug: A Deep trip is holding changes.');
    await dismiss(page).click();
    await expect(dismiss(page)).toHaveCount(0);
  });

  test('shows markup and quotes in the text literally', async ({ page }) => {
    await player(page, { notices: [{ ...FIXED, text: '<b>x</b> & "quotes" <img src=x onerror=alert(1)>' }] });
    await expect(notice(page)).toContainText('Fixed: <b>x</b> & "quotes" <img src=x onerror=alert(1)>');
    await expect(notice(page).locator('b')).toHaveCount(1);
    await expect(notice(page).locator('img')).toHaveCount(0);
  });

  test('drops a malformed or ended notice and keeps the camp working', async ({ page }) => {
    await player(page, { notices: [{ ...BUG, kind: 'info' }, { ...BUG, id: 7 }, { ...FIXED, endsAtMs: later(-1) }, 'notice', null] });
    await expect(dismiss(page)).toHaveCount(0);
    await expect(notice(page)).toHaveText('');
  });

  test('is never drawn over a modal dialog, and comes back when it closes', async ({ page }) => {
    await player(page);
    await expect(notice(page)).toContainText('Known bug:');
    await page.evaluate(() => {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('data-test-modal', '');
      dialog.textContent = 'A modal dialog';
      document.body.append(dialog);
      dialog.showModal();
    });
    await expect(dismiss(page)).toHaveCount(0);
    await page.evaluate(() => { const dialog = document.querySelector<HTMLDialogElement>('[data-test-modal]')!; dialog.close(); dialog.remove(); });
    await expect(notice(page)).toContainText('Known bug: A Deep trip is holding changes.');
  });
});
