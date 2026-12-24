// Her rig (2.0.8): the female skeleton every armor of hers is cut on. Narrower shoulders and slimmer limbs, but her
// hands and feet stay where his are, so weapons, shields and every pose are shared.
import { describe, expect, it } from 'vitest';
import { PAINTERS } from '../../assets/source/generators/gladiator.mjs';
import { herMasks, herSkeleton, renderHer } from '../../assets/source/generators/her-rig.mjs';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import { skeleton } from '../../assets/source/generators/rig.mjs';

type View = 'front' | 'back';
type Points = Record<string, [number, number]>;
const FRAMES = Object.entries(GLADIATOR_ACTIONS).flatMap(([action, def]) => def.views.flatMap(view =>
  def.frames.map((pose, i) => ({ name: `${action}/${view}/${i}`, pose: pose as { rotate?: number }, view: view as View }))));
const points = (rig: unknown) => (rig as { p: Points }).p;

describe('her rig', () => {
  it('her hands and feet sit where his are in every pose', () => {
    expect(FRAMES).toHaveLength(71);
    for (const { name, pose, view } of FRAMES) {
      const hers = points(herSkeleton(pose, view));
      const his = points(skeleton(pose, view));
      for (const key of ['nearHand', 'farHand', 'nearAnkle', 'farAnkle']) expect(hers[key], `${name} ${key}`).toEqual(his[key]);
    }
  });

  it('her shoulders move 1.1 px in and her elbows 0.5 px in when standing, and not when lying', () => {
    expect(FRAMES.some(f => f.pose.rotate)).toBe(true);
    for (const { name, pose, view } of FRAMES) {
      const hers = points(herSkeleton(pose, view));
      const his = points(skeleton(pose, view));
      // His near (right-hand) side is screen left in the front view and screen right in the back view.
      const inward = pose.rotate ? 0 : view === 'front' ? 1 : -1;
      const moved = { nearShoulder: 1.1, farShoulder: -1.1, nearElbow: 0.5, farElbow: -0.5 };
      for (const [key, by] of Object.entries(moved)) {
        expect(hers[key][0] - his[key][0], `${name} ${key}`).toBeCloseTo(inward * by, 10);
        expect(hers[key][1], `${name} ${key}`).toBe(his[key][1]);
      }
    }
  });

  it('her body stays inside her masks', () => {
    const outside: string[] = [];
    for (const { name, pose, view } of FRAMES) {
      const drawn = renderHer(pose, view, PAINTERS['body-female'], true);
      expect(drawn.isBlank(), name).toBe(false);
      // Each shape is stamped with its own 1 px outline, so a mask reaches one pixel past its shape, as renderHer's occluders
      // do. The face's nose tip sits one pixel diagonally off the head, so the head alone takes the diagonal step too.
      const masks = herMasks(pose, view);
      const allowed = masks.head.dilate(true);
      for (const mask of Object.values(masks) as (typeof masks.head)[]) allowed.union(mask.dilate());
      let extra = 0;
      drawn.opaqueMask().forEach((x: number, y: number) => { if (!allowed.has(x, y)) extra += 1; });
      if (extra) outside.push(`${name}: ${extra} px`);
    }
    expect(outside).toEqual([]);
  });
});
