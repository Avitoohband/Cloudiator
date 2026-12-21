// The camp's occluding props as the scene draws them (2.0.3 camp crowd fix), read from the shipped art: each object-layer or
// foreground prop that can hide someone, with its placed image, drawn slices, its frame's alpha and its layer. A foreground
// prop is drawn over everyone; the Meadow gate arch (2.0.4) is one, and its two columns hide a whole body, so the scene's
// blocked tiles (`blockedCrowdTiles`) count it, as this fixture does.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { drawSlices } from '../../src/game/depth';
import { worldToScreen } from '../../src/game/iso';
import type { Occluder } from '../../src/game/crowd';

type Frame = { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } };
type Prop = { id: string; frame: string; x: number; y: number; w: number; d: number; sortY: number; layer: 'floor' | 'object' | 'foreground'; occludes: boolean; slices?: { left: number; width: number; depthOffset: number }[] };

// Run from the repository root, as the unit and browser runners are.
const root = join(process.cwd(), 'public', 'assets');
const readJson = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'));

export function campOccluders(): (Occluder & { id: string })[] {
  const map: { props: Prop[] } = readJson('camp/map.json');
  const frames: Record<string, Frame> = readJson('camp/props.json').frames;
  const manifest = readJson('manifest.json');
  const image: { width: number; rgba: Uint8Array } = decodePng(readFileSync(join(root, manifest.atlases['camp-props'].image)));
  return map.props.filter(p => p.occludes && (p.layer === 'object' || p.layer === 'foreground')).map(p => {
    const f = frames[p.frame];
    const a = worldToScreen(p.x, p.y);
    const slices = drawSlices(p, { w: f.frame.w, anchorX: f.anchorPx.x }).map(s => ({ x0: a.x + s.left, x1: a.x + s.left + s.width, depth: a.y + s.depthOffset }));
    return {
      id: p.id,
      layer: p.layer === 'foreground' ? 'foreground' as const : 'object' as const,
      image: { left: a.x - f.anchorPx.x, top: a.y - f.anchorPx.y, width: f.frame.w, height: f.frame.h, slices },
      alphaAt: (x: number, y: number) => image.rgba[((f.frame.y + y) * image.width + f.frame.x + x) * 4 + 3],
    };
  });
}
