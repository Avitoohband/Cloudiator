import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HOME_TROPHY_IDS } from '../../supabase/functions/_shared/domain/homes';
import { HomeTrophyArt } from '../../src/features/homes/HomeRoomArt';
import { HOME_TROPHY_TEXT } from '../../src/features/homes/home-text';
import { closeUpList, positionLine, stepIndex, trophyDate } from '../../src/features/homes/trophy-closeup';

const victor = (over: object = {}) => [{ id: 'victor', earnedAtMs: Date.UTC(2026, 9, 9, 23, 20), activityId: null, source: 'result' as const, detail: null, ...over }];

it('every_trophy_says_what_it_was_won_for', () => {
  expect(HOME_TROPHY_IDS.map(id => HOME_TROPHY_TEXT[id].won)).toEqual([
    'Won 10 expeditions.', 'Won an Arena evening.', 'Defeated the Alpha of the Den.', 'Defeated the Raider Warlord.',
    'Defeated the Troll King.', 'Reached a tournament final.', 'Won a tournament.', 'Saved Prince Tavin.',
  ]);
});

it('room_and_guest_lists_step_through_placed_trophies_in_spot_order', () => {
  const home = { placements: [{ spot: 3, trophyId: 'victor' as const }, { spot: 1, trophyId: 'wanderer' as const }] };
  const want = [{ trophyId: 'wanderer', spot: 1 }, { trophyId: 'victor', spot: 3 }];
  expect(closeUpList('room', home)).toEqual(want);
  expect(closeUpList('guest', home)).toEqual(want);
});

it('the_trophies_tab_steps_through_every_earned_trophy_in_id_order', () => {
  const home = { placements: [{ spot: 2, trophyId: 'wanderer' as const }], earnedTrophyIds: ['victor', 'wanderer', 'bloodied'] as const };
  expect(closeUpList('trophies', home)).toEqual([
    { trophyId: 'wanderer', spot: 2 }, { trophyId: 'bloodied', spot: null }, { trophyId: 'victor', spot: null }]);
});

it('a_result_title_gives_the_utc_win_time', () => {
  expect(trophyDate('victor', victor())).toEqual(['Earned 9 Oct 2026 · 23:20 UTC']);
});

it('a_history_title_says_recorded_and_original_unavailable', () => {
  expect(trophyDate('victor', victor({ source: 'history', earnedAtMs: Date.UTC(2026, 9, 10, 8, 0) })))
    .toEqual(['Recorded from your history · 10 Oct 2026', 'Original win date unavailable.']);
});

it('other_sources_no_title_and_guests_show_no_date', () => {
  expect(trophyDate('victor', victor({ source: 'award' }))).toEqual([]);
  expect(trophyDate('victor', undefined)).toEqual([]);
  expect(trophyDate('wanderer', victor())).toEqual([]);
});

it('position_line_names_the_room_and_spot', () => {
  expect(positionLine({ trophyId: 'victor', spot: 1 }, 1)).toBe('Lodge · Spot 1');
  expect(positionLine({ trophyId: 'victor', spot: null }, 1)).toBe('In storage');
});

it('arrows_wrap', () => {
  expect(stepIndex(0, 3, -1)).toBe(2);
  expect(stepIndex(2, 3, 1)).toBe(0);
});

it('art_scales_crisply', () => {
  const html = renderToStaticMarkup(createElement(HomeTrophyArt, { trophy: 'victor', scale: 12 }));
  expect(html).toContain('width:288px');
  expect(html).toContain('height:288px');
  expect(html).toContain('image-rendering:pixelated');
  expect(html).toContain('background-size:18432px 18624px');
});
