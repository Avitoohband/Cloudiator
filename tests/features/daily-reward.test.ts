import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { DailyRewardValue } from '@contracts/commands';
import type { DailyRewardState } from '@contracts/reads';
import { DailyRewardButton, DailyRewardCard, type GiftSeason } from '../../src/features/daily-reward/DailyRewardButton';
import { claimedNote, claimRefusalText, dailyButtonName, PREVIEW_TEXT, shownClaim, tileOf, untilText } from '../../src/features/daily-reward/daily-reward-text';
import { createDisplayClock } from '../../src/game/display-clock';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';

const nextDayAtMs = Date.UTC(2026, 10, 17), nowMs = nextDayAtMs - 462 * 60_000;
const ready: DailyRewardState = { day: 3, missed: false, nextDayAtMs, claimed: null };
const claim: DailyRewardValue = { day: 3, gold: 15, salvage: 0, renown: 0, salvageSoldFor: 0, nextDayAtMs };
function card(state = ready, shown: DailyRewardValue | null = state.claimed, message: string | null = null) {
  return renderToStaticMarkup(createElement(DailyRewardCard, { state, shown, busy: false, message, nowMs, clock: '12',
    timeZone: 'Asia/Jerusalem', titleId: 'daily-title', panelId: 'daily-panel', onClaim() {}, onClose() {} }));
}
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

it('keeps the requested Season pass tab reachable from Daily reward after the initial read fails', () => {
  const season: GiftSeason = { view: { pass: null, failed: true, refresh: async () => null },
    scope: 'player', gladiatorId: 'gladiator', gateway: createFixtureGateway(), request: { id: 1, from: 'link' }, onShop() {}, onLooks() {} };
  const renderDaily = (season: GiftSeason) => renderToStaticMarkup(createElement(DailyRewardButton, {
    season, reward: ready, actions: { claim: async () => ({ ok: false, code: 'unavailable' } as const), refresh: async () => {}, preview: false },
    displayClock: createDisplayClock(), open: true, panelId: 'daily-panel', onToggle() {}, onClose() {},
  }));

  const daily = renderDaily(season);
  expect(daily).toMatch(/role="tab" aria-selected="false"[^>]*>Season pass<\/button>/);
  expect(daily).toContain('Day 3 of 7');
  expect(renderDaily({ ...season, request: null })).not.toContain('role="tab"');
  const emptyPass = { phase: 'empty', utcDay: '2026-11-16', remainingDays: 0, checkoutOpen: false, season: null, progress: null } as const;
  expect(renderDaily({ ...season, view: { ...season.view, pass: emptyPass, failed: false } })).not.toContain('role="tab"');
});

it('shows Day 3 ready: head, seven tiles, Claim 15 gold and the note (daily reward)', () => {
  const html = card();
  expect(html).toContain('role="dialog"');
  expect(html).toContain('aria-labelledby="daily-title"');
  expect(text(html)).toContain('Daily rewardDay 3 of 7A reward each day you visit. Day 7 is the big one.');
  expect(html).toContain('<ol');
  expect(html).toContain('aria-label="Seven days"');
  expect(html.match(/<li /g)).toHaveLength(7);
  const names = ['Day 1: 10 gold, claimed', 'Day 2: 10 gold, claimed', 'Day 3: 15 gold, today',
    'Day 4: 15 gold', 'Day 5: 20 gold', 'Day 6: 20 gold', 'Day 7: 1 salvage and 2 renown'];
  for (const name of names) expect(html).toContain(`aria-label="${name}"`);
  expect(Array.from({ length: 7 }, (_, index) => tileOf(index + 1, 3, false).label)).toEqual(['Day 1', 'Day 2', 'Today', 'Day 4', 'Day 5', 'Day 6', 'Day 7']);
  expect(html).toContain('aria-label="Claim 15 gold"');
  expect(text(html)).toContain('Claim once a day. Miss a day and the streak starts again at Day 1.');
  // The approved mockup draws the tiles' coin, cog and laurel at 20 px (the Claim button's at 18 px).
  expect(html.slice(html.indexOf('<ol'), html.indexOf('</ol>')).match(/width:20px/g)).toHaveLength(8);
});

it('shows today’s claim and when the next day starts (daily reward)', () => {
  const html = card({ ...ready, claimed: claim });
  expect(text(html)).toContain('✓');
  expect(text(html)).toContain('Claimed today: +15 gold');
  expect(text(html)).toContain('Next: Day 4, 15 gold, at 2:00 AM (in 7 h 42 min).');
  expect(html).toContain('<b>Day 4, 15 gold</b>');
  expect(tileOf(4, 3, true)).toMatchObject({ label: 'Next', next: true, done: false });
  // As drawn (daily-desktop-claimed.png): today's tile keeps "Today" and its gold frame, dimmed with the ✓; only the amount is bold.
  expect(tileOf(3, 3, true)).toEqual({ label: 'Today', done: true, today: true, next: false, name: 'Day 3: 15 gold, claimed' });
  expect(html).toContain('Claimed today: <b>+15 gold</b>');
  expect(html).not.toContain('aria-label="Claim ');
  expect(claimedNote(claim, nowMs, '24', 'Asia/Jerusalem').when).toBe('at 02:00 (in 7 h 42 min).');
});

it('shows the broken streak and Day 7, claimed with the salvage placed or sold (daily reward)', () => {
  const broken = text(card({ ...ready, day: 1, missed: true }));
  expect(broken).toContain('You missed a day, so the streak starts again at Day 1.');
  expect(broken).toContain('Claim 10 gold');
  expect(broken).toContain('Claim once a day to keep the streak.');
  const seventh = { ...ready, day: 7 };
  expect(card(seventh)).toContain('aria-label="Claim 1 salvage and 2 renown"');
  expect(text(card(seventh))).toContain('The salvage goes to your inventory. After Day 7 the streak starts again at Day 1.');
  const placed = { ...claim, day: 7, gold: 0, salvage: 1, renown: 2 };
  const sold = { ...placed, salvage: 0, salvageSoldFor: 4 };
  expect(text(card(seventh, placed))).toContain('Claimed today: +1 salvage, +2 renown');
  expect(text(card(seventh, placed))).toContain('The salvage is in your inventory. Next: Day 1 of a new streak, 10 gold, at 2:00 AM (in 7 h 42 min).');
  expect(text(card(seventh, sold))).toContain('Claimed today: +4 gold, +2 renown');
  expect(text(card(seventh, sold))).toContain('Bag full: the salvage was sold for 4 gold. Next: Day 1 of a new streak, 10 gold, at 2:00 AM (in 7 h 42 min).');
  for (let n = 1; n <= 7; n++) expect(tileOf(n, 7, true)).toMatchObject({ done: true, next: false });
});

it('names the button by the dot and words each refusal (daily reward)', () => {
  expect(dailyButtonName(ready)).toBe('Daily reward, ready to claim');
  expect(dailyButtonName({ ...ready, claimed: claim })).toBe('Daily reward');
  expect(claimRefusalText('processing')).toBe('The world is processing the latest results. Retry shortly.');
  for (const code of ['unavailable', 'rate-limited']) expect(claimRefusalText(code)).toBe('The claim could not be confirmed. Retry to confirm the same claim.');
  expect(claimRefusalText('unauthenticated')).toBe('Sign in again to claim your reward.');
  expect(claimRefusalText('daily-limit')).toBeNull();
  for (const code of ['invalid', 'conflict', 'not-found']) expect(claimRefusalText(code)).toBe(`Claim rejected: ${code}.`);
  expect(PREVIEW_TEXT).toBe('Claiming is unavailable in this preview.');
  expect(text(card(ready, null, PREVIEW_TEXT))).toContain(PREVIEW_TEXT);
  expect(card(ready, null, PREVIEW_TEXT)).toContain('role="alert"');
  expect(untilText(59_999)).toBe('0 min');
  expect(untilText(3_600_000)).toBe('1 h 0 min');
});

it('drops a refusal line once the card shows today’s claim, and lets the claimed line take the focus (daily reward)', () => {
  // A lost answer whose claim landed: the next owner read shows it, and "Retry to confirm the same claim" has nothing left to retry.
  const lost = 'The claim could not be confirmed. Retry to confirm the same claim.';
  expect(card(ready, null, lost)).toContain('role="alert"');
  const claimed = card({ ...ready, claimed: claim }, claim, lost);
  expect(claimed).not.toContain('role="alert"');
  expect(text(claimed)).not.toContain(lost);
  // When Claim leaves under the focus, the shell's focus rescue gives the focus to this marked line.
  expect(claimed).toMatch(/<p[^>]*role="status"[^>]*>/);
  expect(claimed.match(/<p[^>]*role="status"[^>]*>/)![0]).toMatch(/tabindex="-1".*data-focus-target=""|data-focus-target="".*tabindex="-1"/);
});

it('drops a claim answer of an earlier day once the owner read names a new day (daily reward)', () => {
  expect(shownClaim(ready, { ...claim, nextDayAtMs: nextDayAtMs - 86_400_000 })).toBeNull();
  expect(shownClaim(ready, claim)).toBe(claim);
  const ownerClaim = { ...claim, day: 4 };
  expect(shownClaim({ ...ready, day: 4, claimed: ownerClaim }, claim)).toBe(ownerClaim);
});
