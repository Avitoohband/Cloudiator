// Patch 2.0.7, Task 13: the fox (src/game/fox.ts). Its trees, its timing and its words, checked against the camp's own map, art,
// camera and actor boxes (never hand-typed screen numbers).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CommandResult, FindFoxCommand, FindFoxValue } from '@contracts/commands';
import { DAY_MS } from '@domain/daily-reward';
import { foxGold } from '@domain/pets';
import { createFixtureGateway } from '@/lib/api/fixture-gateway';
import { ARENA_OWNER } from '../fixtures/arena';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { loadAssetManifest, type MapProp, type TilePoint } from '@/game/assets';
import { clampView, ZOOM_LIMITS } from '@/game/camera';
import { ACTOR_BOXES } from '@/game/camp-scene';
import { drawSlices } from '@/game/depth';
import {
  FOX_AREA_CSS, FOX_AWAY_MS, FOX_PEEK_MS, createFoxFinder, foxBackAt, foxDay, foxFrame, foxPeekAt, foxSpot, foxTapArea, foxTree, foxWords,
  outsideFence, type FoxSpot,
} from '@/game/fox';
import { cameraBounds, tileCentre, worldToScreen, type Point, type Rect } from '@/game/iso';
import { spectatorSpots } from '@/game/tournament-camp';

const assets = loadAssetManifest();
const camp = assets.maps.find(map => map.id === 'camp')!;
const trees = assets.campLife.foxTrees;
const sheets = new Map<string, { width: number; rgba: Uint8Array }>();
const sheetOf = (atlas: string) => {
  let sheet = sheets.get(atlas);
  if (!sheet) sheets.set(atlas, sheet = decodePng(readFileSync(join(__dirname, '..', '..', 'public', 'assets', assets.atlases[atlas].image))));
  return sheet;
};
/** A frame's alpha at image-local pixel (x, y), read from the shipped atlas image. */
const alphaOf = (atlas: string, name: string) => {
  const f = assets.atlases[atlas].frames[name], sheet = sheetOf(atlas);
  return (x: number, y: number) => (x < 0 || y < 0 || x >= f.w || y >= f.h ? 0 : sheet.rgba[((f.y + y) * sheet.width + f.x + x) * 4 + 3]);
};
const propsFrames = assets.atlases[camp.propsAtlas].frames;
const TAIL_FRAMES = [0, 1, 2, 3, 4].flatMap(i => [`fox-tail/${i}`, `fox-tail-evening/${i}`]);
const spotOf = (prop: MapProp): FoxSpot => foxSpot(camp, prop, propsFrames[prop.frame], propsFrames['fox-tail/2'], alphaOf(camp.propsAtlas, prop.frame));
const treeProp = (id: string) => camp.props.find(p => p.id === id);
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

describe('the fox\'s tree', () => {
  it('365 days use every listed tree and never repeat the day before', () => {
    const first = foxDay(Date.UTC(2026, 11, 24));
    for (const list of [trees, ['a', 'b'], ['a', 'b', 'c'], Array.from({ length: 17 }, (_, i) => `t${i}`)]) {
      const used = new Set<string>();
      let before = foxTree(list, first - 1);
      for (let day = first; day < first + 365; day += 1) {
        const tree = foxTree(list, day);
        expect(list).toContain(tree);
        expect(tree, `day ${day}`).not.toBe(before);
        used.add(tree);
        before = tree;
      }
      expect([...used].sort()).toEqual([...list].sort());
    }
    expect(foxTree(['only'], first)).toBe('only');
  });

  it('lists at least 12 broad trees of the camp map, each once', () => {
    expect(trees.length).toBeGreaterThanOrEqual(12);
    expect(new Set(trees).size).toBe(trees.length);
    for (const id of trees) {
      // A broad tree: the tail goes beside its bare trunk (a cypress's crown reaches the ground).
      expect(treeProp(id)?.frame, id).toMatch(/^meadow-tree\//);
    }
  });

  it('each listed tree is outside the fence, on screen at the farthest zoom out, and not covered by a building', () => {
    const outside = outsideFence(camp);
    const bounds = cameraBounds(camp.width, camp.height);
    const viewports = [{ width: 1280, height: 720 }, { width: 360, height: 740 }];
    // Everything the camp draws over the ground: its props, the home's entrance and the Christmas decorations, as the scene slices them.
    const drawn = [...camp.props.map(prop => ({ prop, atlas: camp.propsAtlas })), assets.homes.entrance,
      ...assets.campSeasonal.christmas.props.map(prop => ({ prop, atlas: assets.campSeasonal.christmas.atlas }))];
    for (const id of trees) {
      const prop = treeProp(id)!;
      expect(outside(prop.x, prop.y), id).toBe(true);
      const spot = spotOf(prop);
      // Beside the trunk: its base touches the tree's art.
      const art = alphaOf(camp.propsAtlas, prop.frame), north = worldToScreen(prop.x, prop.y), f = propsFrames[prop.frame];
      const trunk = spot.side > 0 ? spot.x - 1 : spot.x;
      expect([0, 1, 2].some(k => art(trunk - (north.x - f.anchorX), spot.y - k - (north.y - f.anchorY)) > 0), `${id} trunk`).toBe(true);
      expect(inside(spot.rect, bounds), `${id} in the camera's bounds`).toBe(true);
      for (const { width, height } of viewports) {
        const view = clampView({ centerX: spot.rect.x + spot.rect.width / 2, centerY: spot.rect.y + spot.rect.height / 2, zoom: ZOOM_LIMITS.min, viewWidth: width, viewHeight: height }, bounds);
        const seen = { x: view.centerX - width / 2 / view.zoom, y: view.centerY - height / 2 / view.zoom, width: width / view.zoom, height: height / view.zoom };
        expect(view.zoom).toBe(ZOOM_LIMITS.min);
        expect(inside(spot.rect, seen), `${id} on a ${width} px screen`).toBe(true);
      }
      // No opaque pixel of anything drawn after the tail lies on any opaque pixel of any tail frame.
      const covered: string[] = [];
      for (const name of TAIL_FRAMES) {
        const tail = alphaOf(camp.propsAtlas, name), t = propsFrames[name];
        for (let row = 0; row < t.h; row += 1) for (let col = 0; col < t.w; col += 1) {
          if (!tail(col, row)) continue;
          const sx = spot.flip ? spot.rect.x + t.w - 1 - col : spot.rect.x + col, sy = spot.rect.y + row;
          for (const { prop: other, atlas } of drawn) {
            if (other.id === prop.id || covered.includes(other.id)) continue;
            const o = assets.atlases[atlas].frames[other.frame], at = worldToScreen(other.x, other.y);
            for (const slice of drawSlices(other, { w: o.w, anchorX: o.anchorX })) {
              if (at.y + slice.depthOffset <= spot.depth) continue;
              if (sx < at.x + slice.left || sx >= at.x + slice.left + slice.width) continue;
              if (alphaOf(atlas, other.frame)(sx - (at.x - o.anchorX), sy - (at.y - o.anchorY)) > 0) covered.push(other.id);
            }
          }
        }
      }
      expect(covered, `${id} covered by`).toEqual([]);
    }
  });

  it('the tail\'s tap area is 44 CSS px and never covers a gladiator or a camp person', () => {
    const walkable = (x: number, y: number) => x >= 0 && y >= 0 && x < camp.width && y < camp.height && camp.walkable[y][x] === '1';
    // Where people stand and walk: every walkable tile and every step between two (diagonal steps as paths take them), the stations
    // (a sleeper lies along its bed), the evening crowd's posts and the Arena's spectator seats.
    const stands: Point[] = [], steps: [Point, Point][] = [], sleeps: Point[] = [];
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) {
      if (!walkable(x, y)) continue;
      stands.push(tileCentre(x, y));
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        if (!walkable(x + dx, y + dy) || (dx && dy && (!walkable(x + dx, y) || !walkable(x, y + dy)))) continue;
        steps.push([tileCentre(x, y), tileCentre(x + dx, y + dy)]);
      }
    }
    const stations = camp.zones.flatMap(zone => zone.stations);
    for (const s of stations) (s.kind === 'sleep' ? sleeps : stands).push(tileCentre(s.x, s.y));
    for (const t of [...assets.campLife.crowdPosts, ...spectatorSpots(camp)] as TilePoint[]) stands.push(tileCentre(t.x, t.y));
    for (const s of camp.zones.find(zone => zone.id === 'rest')?.stations ?? []) sleeps.push(tileCentre(s.x, s.y));
    const meets = (area: Rect, box: Rect, a: Point, b: Point) => {
      // The box swept from a to b overlaps the area: the segment meets the area grown by the box (open edges).
      const r = { x0: area.x - (box.x + box.width), x1: area.x + area.width - box.x, y0: area.y - (box.y + box.height), y1: area.y + area.height - box.y };
      let t0 = 0, t1 = 1;
      const dx = b.x - a.x, dy = b.y - a.y;
      for (const [p, q] of [[-dx, a.x - r.x0], [dx, r.x1 - a.x], [-dy, a.y - r.y0], [dy, r.y1 - a.y]]) {
        if (p === 0) { if (q <= 0) return false; continue; }
        const t = q / p;
        if (p < 0) { if (t >= t1) return false; t0 = Math.max(t0, t); } else { if (t <= t0) return false; t1 = Math.min(t1, t); }
      }
      return t0 < t1 || (dx === 0 && dy === 0);
    };
    for (const id of trees) {
      const spot = spotOf(treeProp(id)!);
      for (const zoom of [ZOOM_LIMITS.min, 0.8, 1, 2, ZOOM_LIMITS.max]) {
        const area = foxTapArea(spot, zoom);
        expect(area.width * zoom).toBeCloseTo(Math.max(FOX_AREA_CSS, spot.rect.width * zoom, spot.rect.height * zoom), 6);
        expect(area.height).toBe(area.width);
        expect(inside(spot.rect, area), `${id} at ${zoom}`).toBe(true);
        const hits = [
          ...stands.filter(p => meets(area, ACTOR_BOXES.stand, p, p)),
          ...steps.filter(([a, b]) => meets(area, ACTOR_BOXES.stand, a, b)).map(([a]) => a),
          ...sleeps.filter(p => ACTOR_BOXES.sleep.some(box => meets(area, box, p, p))),
        ];
        expect(hits, `${id} at zoom ${zoom}`).toEqual([]);
      }
    }
  });
});

describe('the fox\'s tail', () => {
  const day = foxDay(Date.UTC(2026, 11, 24));
  it('is out for about 1.5 s every 20 to 40 s, and still (frame 2) under reduced motion', () => {
    const start = day * DAY_MS - 5 * 60_000;
    const peeks: number[] = [];
    for (let at = start; at < day * DAY_MS + 3 * 60 * 60_000; at += 30_000) peeks.push(foxPeekAt(at, foxDay(at)));
    expect(FOX_PEEK_MS).toBe(1_500);
    for (let i = 1; i < peeks.length; i += 1) {
      expect(peeks[i] - peeks[i - 1]).toBeGreaterThanOrEqual(20_000);
      expect(peeks[i] - peeks[i - 1]).toBeLessThanOrEqual(40_000);
    }
    for (const peek of peeks.slice(0, 40)) {
      const d = foxDay(peek);
      expect(foxFrame(peek - 1, d, false)).toBeNull();
      expect(foxFrame(peek, d, false)).toBe(0);
      expect(foxFrame(peek + FOX_PEEK_MS - 1, d, false)).toBe(0);
      expect(foxFrame(peek + FOX_PEEK_MS, d, false)).toBeNull();
      const frames = new Set<number | null>();
      for (let t = peek; t < peek + FOX_PEEK_MS; t += 10) frames.add(foxFrame(t, d, false));
      expect([...frames].sort()).toEqual([0, 1, 2, 3, 4]);
      for (let t = peek - 20_000; t < peek + 20_000; t += 997) expect(foxFrame(t, d, true)).toBe(2);
    }
  });

  it('comes back from a dart at its first peek at least 20 s later', () => {
    for (let tap = day * DAY_MS; tap < day * DAY_MS + 10 * 60_000; tap += 7_919) {
      const back = foxBackAt(tap, day);
      expect(back).toBeGreaterThanOrEqual(tap + FOX_AWAY_MS);
      expect(back - (tap + FOX_AWAY_MS)).toBeLessThanOrEqual(40_000);
      expect(foxFrame(back, day, false)).toBe(0);
    }
  });
});

describe('finding the fox', () => {
  const gold: FindFoxValue = { prize: 'gold', gold: 22, soldFor: 0 };
  it('says the gold or the potion, and what a full bag sold it for', () => {
    expect(foxWords(gold)).toBe('A red fox! It dropped 22 gold and ran.');
    expect(foxWords({ prize: 'stamina-potion', gold: 0, soldFor: 0 })).toBe('A red fox! It dropped a stamina potion and ran.');
    expect(foxWords({ prize: 'health-potion', gold: 0, soldFor: 0 })).toBe('A red fox! It dropped a health potion and ran.');
    expect(foxWords({ prize: 'stamina-potion', gold: 0, soldFor: 30 })).toBe('A red fox! It dropped a stamina potion and ran. Your bag was full, so you got 30 gold.');
  });
  it('says nothing for a prize this client does not know: the fox only darts (final review)', () => {
    // A later server may add a prize kind; this client must never say "It dropped undefined".
    expect(foxWords({ prize: 'mystery-egg', gold: 0, soldFor: 0 } as unknown as FindFoxValue)).toBeNull();
    expect(foxWords({ prize: 'gold', soldFor: 0 } as unknown as FindFoxValue)).toBeNull();
    expect(foxWords({ prize: 'health-potion', gold: 0 } as unknown as FindFoxValue)).toBeNull();
    expect(foxWords(null as unknown as FindFoxValue)).toBeNull();
  });

  type Answer = CommandResult<FindFoxValue>;
  function finder(signedIn: boolean) {
    const sent: FindFoxCommand[] = [];
    const answers: ((answer: Answer) => void)[] = [];
    const fails: ((error: unknown) => void)[] = [];
    const hold = vi.fn(), dart = vi.fn();
    let n = 0;
    const fox = createFoxFinder({
      send: command => (signedIn ? (sent.push(command), new Promise<Answer>((resolve, reject) => { answers.push(resolve); fails.push(reject); })) : null),
      hold, dart, newOperationId: () => `op-${++n}`,
    });
    return { fox, sent, answers, fails, hold, dart };
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('first tap sends find-fox; a second tap on its way sends nothing; the words come with the dart', async () => {
    const { fox, sent, answers, hold, dart } = finder(true);
    fox.tap(100);
    fox.tap(100);
    expect(sent).toEqual([{ kind: 'find-fox', operationId: 'op-1' }]);
    expect(hold).toHaveBeenLastCalledWith(true);
    expect(dart).not.toHaveBeenCalled();
    answers[0]({ ok: true, receiptId: 'r', value: gold });
    await settle();
    expect(hold).toHaveBeenLastCalledWith(false);
    expect(dart).toHaveBeenCalledWith('A red fox! It dropped 22 gold and ran.');
    // Found today: a tap only darts it; tomorrow it sends again.
    fox.tap(100);
    expect(dart).toHaveBeenLastCalledWith(null);
    expect(sent).toHaveLength(1);
    fox.tap(101);
    expect(sent).toHaveLength(2);
  });

  it('a find whose prize this client does not know counts for the day and only darts it, with no words', async () => {
    const { fox, sent, answers, dart } = finder(true);
    fox.tap(9);
    answers[0]({ ok: true, receiptId: 'r', value: { prize: 'mystery-egg', gold: 0, soldFor: 0 } as unknown as FindFoxValue });
    await settle();
    expect(dart).toHaveBeenLastCalledWith(null);
    fox.tap(9);
    expect(sent).toHaveLength(1);
  });

  it('already-found, a visitor or a failure only darts it', async () => {
    const found = finder(true);
    found.fox.tap(7);
    found.answers[0]({ ok: false, code: 'already-found' });
    await settle();
    expect(found.dart).toHaveBeenLastCalledWith(null);
    found.fox.tap(7);
    expect(found.sent).toHaveLength(1);

    const visitor = finder(false);
    visitor.fox.tap(7);
    expect(visitor.sent).toEqual([]);
    expect(visitor.hold).not.toHaveBeenCalled();
    expect(visitor.dart).toHaveBeenCalledWith(null);

    const failed = finder(true);
    failed.fox.tap(7);
    failed.answers[0]({ ok: false, code: 'unavailable' });
    await settle();
    expect(failed.dart).toHaveBeenLastCalledWith(null);
    failed.fox.tap(7);
    failed.fails[1](new Error('offline'));
    await settle();
    expect(failed.dart).toHaveBeenCalledTimes(2);
    expect(failed.dart).toHaveBeenLastCalledWith(null);
    // The day's next try reuses the failed find's operation, so a find the server did record answers with its receipt.
    failed.fox.tap(7);
    expect(failed.sent.map(c => c.operationId)).toEqual(['op-1', 'op-1', 'op-1']);
    failed.fox.tap(7);
    expect(failed.sent).toHaveLength(3);
  });

  it('the fixture preview finds it once a day, then answers already-found', async () => {
    const fixture = createFixtureGateway();
    expect(await fixture.command<FindFoxValue>({ kind: 'find-fox', operationId: 'op-a' }))
      .toEqual({ ok: true, receiptId: expect.any(String), value: { prize: 'gold', gold: foxGold(ARENA_OWNER.progression.level), soldFor: 0 } });
    expect(await fixture.command<FindFoxValue>({ kind: 'find-fox', operationId: 'op-b' })).toEqual({ ok: false, code: 'already-found' });
  });
});
