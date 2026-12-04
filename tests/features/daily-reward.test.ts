import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { DailyRewardValue } from '@contracts/commands';
import type { DailyRewardState } from '@contracts/reads';
import { DailyRewardButton, DailyRewardCard, type GiftSeason } from '../../src/features/daily-reward/DailyRewardButton';
import { claimedNote, claimedWords, claimRefusalText, dailyButtonName, PREVIEW_TEXT, readyNote, rewardWords, shownClaim, tileOf, untilText } from '../../src/features/daily-reward/daily-reward-text';
import { createDisplayClock } from '../../src/game/display-clock';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';

const nextDayAtMs = Date.UTC(2026, 10, 17), nowMs = nextDayAtMs - 462 * 60_000;
// Patch 2.0.2: gold grows with the gladiator's level; the fixtures' gladiator is level 1 (ownerFixture), so Day 3 pays 17.
const LEVEL = 1;
const ready: DailyRewardState = { day: 3, missed: false, nextDayAtMs, claimed: null };
const claim: DailyRewardValue = { day: 3, gold: 17, salvage: 0, renown: 0, salvageSoldFor: 0, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 0, nextDayAtMs };
const chest: DailyRewardValue = { ...claim, day: 7, gold: 0, salvage: 3, renown: 10, staminaPotions: 2, healthPotions: 1 };
function card(state = ready, shown: DailyRewardValue | null = state.claimed, message: string | null = null, level = LEVEL) {
  return renderToStaticMarkup(createElement(DailyRewardCard, { state, shown, busy: false, message, nowMs, clock: '12',
    timeZone: 'Asia/Jerusalem', titleId: 'daily-title', panelId: 'daily-panel', level, onClaim() {}, onClose() {} }));
}
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

it('keeps the requested Season pass tab reachable from Daily reward after the initial read fails', () => {
  const season: GiftSeason = { view: { pass: null, failed: true, refresh: async () => null },
    scope: 'player', gladiatorId: 'gladiator', gateway: createFixtureGateway(), request: { id: 1, from: 'link' }, onShop() {}, onLooks() {} };
  const renderDaily = (season: GiftSeason) => renderToStaticMarkup(createElement(DailyRewardButton, {
    season, reward: ready, level: LEVEL, actions: { claim: async () => ({ ok: false, code: 'unavailable' } as const), refresh: async () => {}, preview: false },
    displayClock: createDisplayClock(), open: true, panelId: 'daily-panel', onToggle() {}, onClose() {},
  }));

  const daily = renderDaily(season);
  expect(daily).toMatch(/role="tab" aria-selected="false"[^>]*>Season pass<\/button>/);
  expect(daily).toContain('Day 3 of 7');
  expect(renderDaily({ ...season, request: null })).not.toContain('role="tab"');
  const emptyPass = { phase: 'empty', utcDay: '2026-11-16', remainingDays: 0, checkoutOpen: false, season: null, progress: null } as const;
  expect(renderDaily({ ...season, view: { ...season.view, pass: emptyPass, failed: false } })).not.toContain('role="tab"');
});

it('shows Day 3 ready: head, seven tiles, Claim 17 gold at level 1 and the note (daily reward)', () => {
  const html = card();
  expect(html).toContain('role="dialog"');
  expect(html).toContain('aria-labelledby="daily-title"');
  expect(text(html)).toContain('Daily rewardDay 3 of 7A reward each day you visit. Day 7 is the big one.');
  expect(html).toContain('<ol');
  expect(html).toContain('aria-label="Seven days"');
  expect(html.match(/<li /g)).toHaveLength(7);
  const names = ['Day 1: 11 gold, claimed', 'Day 2: 11 gold, claimed', 'Day 3: 17 gold, today',
    'Day 4: 17 gold', 'Day 5: 22 gold', 'Day 6: 22 gold', 'Day 7: 2 stamina potions, 1 health potion, 3 salvage and 10 renown'];
  for (const name of names) expect(html).toContain(`aria-label="${name}"`);
  expect(Array.from({ length: 7 }, (_, index) => tileOf(index + 1, 3, false, LEVEL).label)).toEqual(['Day 1', 'Day 2', 'Today', 'Day 4', 'Day 5', 'Day 6', 'Day 7']);
  expect(html).toContain('aria-label="Claim 17 gold"');
  expect(text(html)).toContain('Claim once a day. Miss a day and the streak starts again at Day 1.');
  // The approved mockup draws the tiles' icons at 20 px (the Claim button's at 18 px): six gold coins, then Day 7's four. The atlas
  // icons (coin, cog, laurel) set width:20px; a potion's icon is its 20 px SVG (ItemIcon draws a potion with PotionArt).
  const tiles = html.slice(html.indexOf('<ol'), html.indexOf('</ol>'));
  expect(tiles.match(/width:20px|<svg[^>]* width="20"/g)).toHaveLength(10);
  const seventh = tiles.slice(tiles.lastIndexOf('<li '));
  expect(seventh.match(/width:20px|<svg[^>]* width="20"/g)).toHaveLength(4);
  expect(seventh.match(/data-item-icon="[a-z-]+"/g)).toEqual(['data-item-icon="stamina-potion"', 'data-item-icon="health-potion"']);
  // Stamina, health, salvage, renown: each icon with its amount.
  expect([...seventh.matchAll(/>(\d+)</g)].map(match => match[1])).toEqual(['2', '1', '3', '10']);
  // At level 30 the same tiles pay 40 to 80 gold.
  expect(card(ready, null, null, 30)).toContain('aria-label="Day 5: 80 gold"');
});

it('shows today’s claim and when the next day starts (daily reward)', () => {
  const html = card({ ...ready, claimed: claim });
  expect(text(html)).toContain('✓');
  expect(text(html)).toContain('Claimed today: +17 gold');
  expect(text(html)).toContain('Next: Day 4, 17 gold, at 2:00 AM (in 7 h 42 min).');
  expect(html).toContain('<b>Day 4, 17 gold</b>');
  expect(tileOf(4, 3, true, LEVEL)).toMatchObject({ label: 'Next', next: true, done: false });
  // As drawn (daily-desktop-claimed.png): today's tile keeps "Today" and its gold frame, dimmed with the ✓; only the amount is bold.
  expect(tileOf(3, 3, true, LEVEL)).toEqual({ label: 'Today', done: true, today: true, next: false, name: 'Day 3: 17 gold, claimed' });
  expect(html).toContain('Claimed today: <b>+17 gold</b>');
  expect(html).not.toContain('aria-label="Claim ');
  expect(claimedNote(claim, LEVEL, nowMs, '24', 'Asia/Jerusalem').when).toBe('at 02:00 (in 7 h 42 min).');
  // The next day's gold is at the gladiator's level: level 30's Day 4 pays 60.
  expect(claimedNote(claim, 30, nowMs, '24', 'Asia/Jerusalem').next).toBe('Day 4, 60 gold');
});

it('shows the broken streak and Day 7, claimed with the supplies placed or sold (daily reward)', () => {
  const broken = text(card({ ...ready, day: 1, missed: true }));
  expect(broken).toContain('You missed a day, so the streak starts again at Day 1.');
  expect(broken).toContain('Claim 11 gold');
  expect(broken).toContain('Claim once a day to keep the streak.');
  const seventh = { ...ready, day: 7 };
  expect(card(seventh)).toContain('aria-label="Claim 2 stamina potions, 1 health potion, 3 salvage and 10 renown"');
  expect(readyNote(seventh)).toBe('The supplies go to your inventory. After Day 7 the streak starts again at Day 1.');
  expect(text(card(seventh))).toContain('The supplies go to your inventory. After Day 7 the streak starts again at Day 1.');
  // The Claim button shows each supply's icon and amount; its name says them in words.
  const button = card(seventh).match(/<button[^>]*data-daily-claim[^>]*>[^]*?<\/button>/)![0];
  expect(text(button)).toMatch(/^Claim/);
  expect(button.match(/data-item-icon="[a-z-]+"/g)).toEqual(['data-item-icon="stamina-potion"', 'data-item-icon="health-potion"']);
  expect([...button.matchAll(/>(\d+)</g)].map(match => match[1])).toEqual(['2', '1', '3', '10']);
  const sold = { ...chest, salvage: 0, salvageSoldFor: 12, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 22 };
  expect(text(card(seventh, chest))).toContain('Claimed today: +2 stamina potions, +1 health potion, +3 salvage, +10 renown');
  expect(text(card(seventh, chest))).toContain('The supplies are in your inventory. Next: Day 1 of a new streak, 11 gold, at 2:00 AM (in 7 h 42 min).');
  expect(text(card(seventh, sold))).toContain('Claimed today: +34 gold, +10 renown');
  expect(text(card(seventh, sold))).toContain('Bag full: supplies that did not fit were sold for 34 gold. Next: Day 1 of a new streak, 11 gold, at 2:00 AM (in 7 h 42 min).');
  // Only the salvage sold: still a sale.
  expect(claimedNote({ ...chest, salvage: 0, salvageSoldFor: 12 }, LEVEL, nowMs, '12').lead).toBe('Bag full: supplies that did not fit were sold for 12 gold. ');
  for (let n = 1; n <= 7; n++) expect(tileOf(n, 7, true, LEVEL)).toMatchObject({ done: true, next: false });
});

it('day_7_words: Day 7 names the supply chest in words, the other days their gold at the level (daily reward)', () => {
  expect(rewardWords(7, 30)).toBe('2 stamina potions, 1 health potion, 3 salvage and 10 renown');
  expect(rewardWords(7, 1)).toBe('2 stamina potions, 1 health potion, 3 salvage and 10 renown');
  expect([1, 2, 3, 4, 5, 6].map(day => rewardWords(day, 30))).toEqual(['40 gold', '40 gold', '60 gold', '60 gold', '80 gold', '80 gold']);
  expect(rewardWords(3, 7)).toBe('26 gold');
  expect(tileOf(7, 3, false, 30).name).toBe('Day 7: 2 stamina potions, 1 health potion, 3 salvage and 10 renown');
});

it('claimed_words_list_supplies: gold with what was sold, then each supply placed, leaving out zeros (daily reward)', () => {
  // The stamina potions joined a stack; the health potion did not fit and was sold for 6.
  expect(claimedWords({ ...chest, healthPotions: 0, potionsSoldFor: 6 })).toBe('+6 gold, +2 stamina potions, +3 salvage, +10 renown');
  expect(claimedWords(chest)).toBe('+2 stamina potions, +1 health potion, +3 salvage, +10 renown');
  expect(claimedWords({ ...chest, staminaPotions: 1, potionsSoldFor: 8 })).toBe('+8 gold, +1 stamina potion, +1 health potion, +3 salvage, +10 renown');
  expect(claimedWords({ ...chest, salvage: 1, salvageSoldFor: 8 })).toBe('+8 gold, +2 stamina potions, +1 health potion, +1 salvage, +10 renown');
  expect(claimedWords(claim)).toBe('+17 gold');
  // A receipt from before 2.0.2 has no potion keys: they read as 0.
  const old: DailyRewardValue = { day: 7, gold: 0, salvage: 1, renown: 2, salvageSoldFor: 0, nextDayAtMs };
  expect(claimedWords(old)).toBe('+1 salvage, +2 renown');
  expect(claimedWords({ ...old, salvage: 0, salvageSoldFor: 4 })).toBe('+4 gold, +2 renown');
  expect(claimedNote(old, LEVEL, nowMs, '12').lead).toBe('The supplies are in your inventory. ');
  expect(claimedNote({ ...old, salvage: 0, salvageSoldFor: 4 }, LEVEL, nowMs, '12').lead).toBe('Bag full: supplies that did not fit were sold for 4 gold. ');
  expect(text(card({ ...ready, day: 7, claimed: old }))).toContain('Claimed today: +1 salvage, +2 renown');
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
