import { describe, expect, it } from 'vitest';
import { nearestTouchTarget, touchTalkTarget, TOUCH_REACH_CSS_PX } from '../../src/game/touch-target';
import { heldNpcTime, holdNpc, NO_HOLD, releaseNpc } from '../../src/game/npcs';

const healer = { id: 'npc:healer', x: 100, y: 50, width: 26, height: 46 };
describe('nearestTouchTarget', () => {
  it('touch_reach_is_22_css_px', () => expect(TOUCH_REACH_CSS_PX).toBe(22));
  it('picks_a_box_the_point_is_inside', () => expect(nearestTouchTarget({ x: 110, y: 60 }, [healer], 0)).toBe('npc:healer'));
  it('picks_a_box_within_reach_and_none_beyond', () => {
    expect(nearestTouchTarget({ x: 126 + 21, y: 70 }, [healer], 22)).toBe('npc:healer');
    expect(nearestTouchTarget({ x: 126 + 23, y: 70 }, [healer], 22)).toBeNull();
  });
  it('measures_reach_to_a_corner_diagonally', () => {
    expect(nearestTouchTarget({ x: 126 + 15, y: 96 + 15 }, [healer], 22)).toBe('npc:healer'); // 21.2
    expect(nearestTouchTarget({ x: 126 + 16, y: 96 + 16 }, [healer], 22)).toBeNull();          // 22.6
  });
  it('the_nearest_box_wins_and_a_tie_goes_to_the_box_in_front', () => {
    const back = { id: 'npc:cook', x: 140, y: 40, width: 26, height: 46 };   // bottom 86
    const front = { id: 'npc:smith', x: 140, y: 60, width: 26, height: 46 }; // bottom 106
    expect(nearestTouchTarget({ x: 133, y: 70 }, [healer, back], 22)).toBe('npc:healer'); // 7 vs 7: tie, healer's bottom 96 > 86
    expect(nearestTouchTarget({ x: 136, y: 70 }, [healer, back, front], 22)).toBe('npc:smith'); // 4 to both cook and smith: smith in front
  });
});
describe('touchTalkTarget', () => {
  it('a_tap_on_an_animal_near_a_person_pets_the_animal_and_talks_to_nobody', () => {
    const tap = { x: 126 + 10, y: 70 }; // beside the healer, within reach
    expect(touchTalkTarget(tap, [healer], 22, false)).toBe('npc:healer');
    expect(touchTalkTarget(tap, [healer], 22, true)).toBeNull();
  });
});
describe('merchant hold', () => {
  it('a_hold_freezes_the_round_and_release_resumes_it_later', () => {
    let hold = NO_HOLD;
    expect(heldNpcTime(hold, 1_000)).toBe(1_000);
    hold = holdNpc(hold, 1_000);
    expect(heldNpcTime(hold, 5_000)).toBe(1_000);
    hold = releaseNpc(hold, 5_000);
    expect(hold).toEqual({ heldMs: 4_000, fromMs: null });
    expect(heldNpcTime(hold, 6_000)).toBe(2_000);
    expect(holdNpc(holdNpc(hold, 7_000), 9_000).fromMs).toBe(7_000);
    expect(releaseNpc(NO_HOLD, 3_000)).toBe(NO_HOLD);
  });
});
