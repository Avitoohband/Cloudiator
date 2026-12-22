// 2.0.6 final wave, item 5: where the raid's damage numbers stand.
import { describe, expect, it } from 'vitest';
import { keepNumber, NUMBER_RISE, placeNumber, type Box, type NumberSpot } from '@/game/hit-numbers';

const size = { width: 24, height: 19 };
const tag = (x: number, bottom: number, width = 60): Box => ({ left: x - width / 2, right: x + width / 2, top: bottom - 19, bottom });
const at = (spot: NumberSpot, rise: number): Box => ({ left: spot.x - spot.width / 2, right: spot.x + spot.width / 2, top: spot.bottom - spot.height - rise, bottom: spot.bottom - rise });
const over = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const rises = Array.from({ length: NUMBER_RISE + 1 }, (_, i) => i);

describe('the damage numbers of a raid', () => {
  it('stands a lone number just over its target’s name', () => {
    const own = tag(100, 60);
    expect(placeNumber(size, { x: 100, bottom: own.top - 4 }, [own], [])).toEqual({ x: 100, bottom: 37, ...size, rise: 0 });
  });

  it('stands clear of a neighbour’s name it would lie on or rise into, near its target', () => {
    const own = tag(100, 60), wide = tag(110, 38, 90), above = tag(150, 10);
    const spot = placeNumber(size, { x: 100, bottom: own.top - 4 }, [own, wide, above], []);
    for (const rise of rises) for (const box of [own, wide, above]) expect(over(at(spot, rise), box)).toBe(false);
    expect(Math.abs(spot.x - 100)).toBeLessThanOrEqual(44);
    expect(spot.bottom).toBe(wide.top - 4);
  });

  it('stands two hits of one moment side by side over their target', () => {
    const own = tag(100, 60), over100 = { x: 100, bottom: 37 };
    const first = placeNumber(size, over100, [own], []), second = placeNumber(size, over100, [own], [first]);
    expect(second).toEqual({ x: 128, bottom: 37, ...size, rise: 0 });
  });

  it('keeps a crowd’s numbers apart from every name and from each other while they rise', () => {
    const tags = [tag(100, 60), tag(126, 38), tag(152, 16)];
    let spots: (NumberSpot & { bornAt: number })[] = [];
    // A hit every 5 px of rise, on the three in turn; a number is gone at the top of its way.
    for (let i = 0; i < 60; i++) {
      spots = spots.map(spot => ({ ...spot, rise: 5 * i - spot.bornAt })).filter(spot => spot.rise <= NUMBER_RISE);
      const target = i % 3;
      spots.push({ ...placeNumber({ width: 18 + i % 20, height: 19 }, { x: 100 + 26 * target, bottom: tags[target].top - 4 }, tags, spots), bornAt: 5 * i });
      for (const [k, a] of spots.entries()) {
        for (const name of tags) expect(over(at(a, a.rise), name), `hit ${i}: number ${k} and a name`).toBe(false);
        for (const b of spots.slice(k + 1)) expect(over(at(a, a.rise), at(b, b.rise)), `hit ${i}: number ${k}`).toBe(false);
      }
    }
  });

  it('stands aside rather than above the view, while there is room beside', () => {
    const own = tag(100, 60), busy = { x: 100, bottom: 37, width: 60, height: 19, rise: 0 };
    const free = placeNumber({ width: 40, height: 19 }, { x: 100, bottom: 37 }, [own], [busy]);
    expect(free).toMatchObject({ x: 100, bottom: 14 });
    const inside = placeNumber({ width: 20, height: 19 }, { x: 100, bottom: 37 }, [own], [busy], -4);
    expect(inside.bottom - inside.height - NUMBER_RISE).toBeGreaterThanOrEqual(-4);
    expect(inside.x).not.toBe(100);
  });

  it('places the numbers met part-way up (after a seek) where they are now, so none of them moves again', () => {
    const own = tag(100, 60);
    const spots: NumberSpot[] = [];
    for (const rise of [18, 11, 4]) spots.push(placeNumber({ ...size, rise }, { x: 100, bottom: 37 }, [own], spots, -4));
    expect(spots.map(spot => spot.rise)).toEqual([18, 11, 4]);
    for (const [k, spot] of spots.entries()) {
      expect(keepNumber(spot, [own], spots.filter((_, i) => i !== k))).toEqual(spot);
      expect(spot.bottom - spot.height - NUMBER_RISE).toBeGreaterThanOrEqual(-4);
    }
  });

  it('keeps a number where it is, and lifts it only when a name comes under it', () => {
    const spot = { x: 100, bottom: 37, ...size, rise: 5 };
    expect(keepNumber(spot, [tag(100, 60)], [])).toEqual(spot);
    // The neighbour lunges 8 px: a placed number already stands that far clear.
    const placed = placeNumber(size, { x: 100, bottom: 37 }, [tag(150, 37)], []);
    expect(keepNumber(placed, [tag(142, 37)], [])).toEqual(placed);
    expect(keepNumber(spot, [tag(110, 30)], [])).toEqual({ ...spot, bottom: 30 - 19 - 4 });
  });
});
