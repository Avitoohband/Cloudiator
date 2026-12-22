// The camp's moving water (2.0.6): the open sea as one repeated picture whose eight steps are made once, the sparkle on it, the
// foam along the shore and round the dock's posts, two boats on their loops and a fish that jumps now and then. Everything lies
// under the island's ground (depth below src/game/map-layer.ts's -10,000,000), so the island, its props and every name plate
// draw over it, and the light's overlay (src/game/lighting.ts) tints it like the rest of the camp.
//
// What moves is a pure function of the display clock (`waterPlan`): every viewer sees the same water at the same moment, a paused
// scene coming back after minutes needs no catching up, and reduced motion is a still picture of the same plan. How each frame is
// placed and how fast it goes follows the owner's approved page (logs/codex-water-20261221/water-dock-review.html).
import type * as PhaserNS from 'phaser';
import type { AssetManifest, MapData, WaterScene } from './assets';
import { mapScreenBounds, worldToScreen } from './iso';

export type { WaterScene };
type Phaser = typeof PhaserNS;

/** What is drawn at one moment; positions are screen pixels of the camp's own space (before rounding to whole pixels). */
export type WaterPicture = {
  /** Which of the eight steps of the open water shows. */
  wave: number;
  /** The foam frame of each foam piece of the scene, in the scene's order. */
  foam: string[];
  /** The sparkles lit now. */
  shine: { frame: string; x: number; y: number }[];
  /** Each boat, in the scene's order: `flip` when it is drawn mirrored (the art faces right for the sailboat, left for the rowboat). */
  boats: { frame: string; x: number; y: number; flip: boolean }[];
  /** The fish in the air, or null. */
  fish: { frame: string; x: number; y: number } | null;
};

const WAVE_STEPS = 8;
const WAVES_PER_SECOND = 2.4;
const FOAM_PER_SECOND = 1.9;
const FOAM_LAG = 1.53;
const OAR_PER_SECOND = 2.5;
/** A fish jumps once in every block, 6 to 14 s after the last: the block's start plus up to FISH_SPREAD s. */
const FISH_BLOCK = 10;
const FISH_SPREAD = 4;
const FISH_JUMP = 1.35;
/** The sparkle's six frames play in a second (6 a second), once every 4 to 9 s at each spot. */
const SHINE_FRAMES = 6;

/** The same small linear generator as the approved page, so a place of the page is a place here. */
function seeded(n: number): () => number {
  let state = n;
  return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
}

/** Where the 64 x 32 wave pieces lie in one 512 x 256 repeat, and which of the 8 each starts on; the piece shown at step `i` is `(base + i) % 8`. */
export const WAVE_PERIOD = { width: 512, height: 256 };
export const waveTiles: { x: number; y: number; base: number }[] = [];
for (let y = -1; y < 17; y += 1) {
  for (let x = -1; x < 9; x += 1) {
    waveTiles.push({ x: 64 * x + 32 * (y & 1), y: y * 16, base: Math.floor(seeded(251 + 79391 * ((y + 16) % 16) + 132323 * ((x + 8) % 8))() * 8) });
  }
}

type Star = { x: number; y: number; period: number; lag: number };
/** Sparkle spots over the open water, wider than the camera ever shows; none over the island's diamond. */
const STARS: Star[] = (() => {
  const random = seeded(251);
  const out: Star[] = [];
  for (let x = -2048; x < 2048; x += 180) {
    for (let y = -256; y < 1792; y += 102) {
      const a = x + random() * 180;
      const b = y + random() * 102;
      if (Math.abs(a) * 0.5 + Math.abs(b - 760) > 790) out.push({ x: a, y: b, period: 4 + random() * 5, lag: random() * 11 });
    }
  }
  return out;
})();

const SHINE_NAMES = Array.from({ length: SHINE_FRAMES }, (_, i) => `shine-${i}`);
const FISH_NAMES = Array.from({ length: 8 }, (_, i) => `fish-${i}`);
const ROW_NAMES = Array.from({ length: 4 }, (_, i) => `rowboat-${i}`);
const foamNames = new Map<string, string[]>();
function foamName(edge: string, step: number): string {
  let names = foamNames.get(edge);
  if (!names) { names = [0, 1, 2, 3].map(n => `foam-${edge}-${n}`); foamNames.set(edge, names); }
  return names[step];
}

/** An integer from `k`, the same everywhere (the fish's schedule). */
function hash(k: number): number {
  let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The water at display time `nowMs` (server time, ms). `reduced`: still water and foam, boats standing at the start of their
 * loops, no fish and no sparkle.
 */
export function waterPlan(scene: WaterScene, nowMs: number, reduced: boolean): WaterPicture {
  const t = nowMs / 1000;
  const foam = scene.foam.map((f, j) => foamName(f.edge, reduced ? 0 : Math.floor(FOAM_PER_SECOND * t + FOAM_LAG * j) % 4));
  const boats = scene.boats.map(boat => {
    const sail = boat.frame === 'sailboat';
    const segments = boat.loop.length - 1;
    const s = reduced ? 0 : ((t % boat.seconds) / boat.seconds) * segments;
    const i = Math.min(segments - 1, Math.floor(s));
    const f = s - i;
    const a = boat.loop[i];
    const b = boat.loop[i + 1];
    const at = worldToScreen(a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]));
    // The way it moves along the screen: the sailboat's art faces right, the rowboat's left.
    const across = (b[0] - a[0]) - (b[1] - a[1]);
    const flip = reduced ? false : sail ? across < 0 : across > 0;
    const frame = sail ? 'sailboat' : ROW_NAMES[reduced ? 0 : Math.floor(t * OAR_PER_SECOND) % 4];
    return { frame, x: at.x, y: at.y, flip };
  });
  if (reduced) return { wave: 0, foam, shine: [], boats, fish: null };

  const shine: WaterPicture['shine'] = [];
  for (const star of STARS) {
    const i = Math.floor(((t + star.lag) % star.period) * SHINE_FRAMES);
    if (i < SHINE_FRAMES) shine.push({ frame: SHINE_NAMES[i], x: star.x, y: star.y });
  }

  // A fish in every block: it jumps FISH_JUMP s long somewhere 0 to FISH_SPREAD s into its block. The spots are split by the
  // block's parity, so two jumps in a row are never at one place.
  let fish: WaterPicture['fish'] = null;
  const block = Math.floor(t / FISH_BLOCK);
  const age = t - (block * FISH_BLOCK + (hash(block * 2) / 4294967296) * FISH_SPREAD);
  if (age >= 0 && age < FISH_JUMP && scene.fish.length > 1) {
    const parity = block & 1;
    const choices = Math.ceil((scene.fish.length - parity) / 2);
    const spot = scene.fish[2 * (hash(block * 2 + 1) % choices) + parity];
    const at = worldToScreen(spot[0], spot[1]);
    const frame = age < 0.84 ? Math.floor(age / 0.14) : age < 1.06 ? 6 : 7;
    fish = { frame: FISH_NAMES[frame], x: at.x, y: at.y };
  }

  return { wave: Math.floor(t * WAVES_PER_SECOND) % WAVE_STEPS, foam, shine, boats, fish };
}

export type WaterLayerDebug = {
  textures: string[];
  wave: number;
  foam: string[];
  shines: number;
  boats: { frame: string; x: number; y: number; flip: boolean; depth: number }[];
  fish: { frame: string; x: number; y: number } | null;
  /** The depth of the water's layers, from the open water up to the boats. */
  depths: { water: number; shine: number; foam: number; fish: number; boats: number };
  /** The open water's rectangle, in the camp's screen space. */
  area: { x: number; y: number; width: number; height: number };
};

export type WaterLayer = {
  /** Draws the water for display time `nowMs` (ms). It does nothing while the picture is the one already drawn. */
  update(nowMs: number, reduced: boolean): void;
  /** Frees what the layer made (its pictures and textures). Idempotent; also runs when the scene shuts down or is destroyed. */
  destroy(): void;
  debug(): WaterLayerDebug;
};

/** The depths: all under the ground's render textures (-10,000,000), in the order of the approved page. */
const DEPTH = { water: -10_000_050, shine: -10_000_040, foam: -10_000_030, fish: -10_000_020, boats: -10_000_010 };
/** The water moves in steps of this many ms (about 15 a second): smooth enough for 2.4 steps a second and a boat a pixel at a time. */
const STEP_MS = 1000 / 15;
/** Pieces this far (px) outside the camera's view are not drawn: more than any frame's half size, and room for a pan between two steps. */
const VIEW_MARGIN = 220;
/** The open water covers the map's bounds and this much more, in whole repeats of the water picture, for a view wider than the map. */
const MARGIN = { x: 640, y: 512 };

/** Builds the water into `scene` (call it from the scene's create(), for the camp's map only): under the ground, above the camera's water colour. */
export function createWaterLayer(P: Phaser, scene: PhaserNS.Scene, manifest: AssetManifest, map: MapData): WaterLayer {
  const atlasKey = manifest.campWater.atlas;
  const data = manifest.campWater.places;
  const frames = manifest.atlases[atlasKey].frames;
  const textureKeys = Array.from({ length: WAVE_STEPS }, (_, i) => `${atlasKey}:waves:${i}`);

  // The eight steps of the open water, made once: the wave pieces stamped into one 512 x 256 picture each, which joins itself.
  const atlasImage = scene.textures.get(atlasKey).getSourceImage() as CanvasImageSource;
  for (let i = 0; i < WAVE_STEPS; i += 1) {
    if (scene.textures.exists(textureKeys[i])) scene.textures.remove(textureKeys[i]);
    const canvas = document.createElement('canvas');
    canvas.width = WAVE_PERIOD.width; canvas.height = WAVE_PERIOD.height;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    for (const tile of waveTiles) {
      const f = frames[`wave-${(tile.base + i) % WAVE_STEPS}`];
      g.drawImage(atlasImage, f.x, f.y, f.w, f.h, tile.x - f.anchorX, tile.y - f.anchorY, f.w, f.h);
    }
    scene.textures.addCanvas(textureKeys[i], canvas);
  }

  const tileBounds = mapScreenBounds(map.width, map.height);
  const left = Math.floor((tileBounds.x - MARGIN.x) / WAVE_PERIOD.width) * WAVE_PERIOD.width;
  const right = Math.ceil((tileBounds.x + tileBounds.width + MARGIN.x) / WAVE_PERIOD.width) * WAVE_PERIOD.width;
  const top = Math.floor((tileBounds.y - 96 - MARGIN.y) / WAVE_PERIOD.height) * WAVE_PERIOD.height;
  const bottom = Math.ceil((tileBounds.y + tileBounds.height + MARGIN.y) / WAVE_PERIOD.height) * WAVE_PERIOD.height;
  const area = { x: left, y: top, width: right - left, height: bottom - top };
  const water = scene.add.tileSprite(area.x, area.y, area.width, area.height, textureKeys[0]).setOrigin(0, 0).setDepth(DEPTH.water);

  const image = (x: number, y: number, frame: string, depth: number, visible = true) =>
    scene.add.image(Math.round(x), Math.round(y), atlasKey, frame).setDepth(depth).setVisible(visible);
  const foamImages = data.foam.map(f => { const p = worldToScreen(f.x, f.y); return image(p.x, p.y, `foam-${f.edge}-0`, DEPTH.foam); });
  const foamNow = data.foam.map(f => `foam-${f.edge}-0`);
  const boatImages = data.boats.map(b => image(0, 0, b.frame === 'sailboat' ? 'sailboat' : 'rowboat-0', DEPTH.boats));
  const fishImage = image(0, 0, 'fish-0', DEPTH.fish, false);
  const shineImages: PhaserNS.GameObjects.Image[] = [];
  let shinesShown = 0;
  let wave = 0;
  let picture: WaterPicture | null = null;
  let lastStep = Number.NaN;
  let lastReduced: boolean | null = null;
  const seen = { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
  let destroyed = false;

  /** Whether something drawn around (x, y) can be in the camera's view (with room for the largest frame, 152 x 136 px). */
  const near = (view: PhaserNS.Geom.Rectangle, x: number, y: number) =>
    x > view.x - VIEW_MARGIN && x < view.right + VIEW_MARGIN && y > view.y - VIEW_MARGIN && y < view.bottom + VIEW_MARGIN;

  /** Puts a picture on the pieces. Pieces far outside the view are hidden, so the renderer never walks them (the sea is 3,000 px across). */
  function draw(p: WaterPicture, view: PhaserNS.Geom.Rectangle) {
    if (p.wave !== wave) { wave = p.wave; water.setTexture(textureKeys[wave]); }
    for (let i = 0; i < foamImages.length; i += 1) {
      const img = foamImages[i];
      if (foamNow[i] !== p.foam[i]) { foamNow[i] = p.foam[i]; img.setFrame(p.foam[i]); }
      const inView = near(view, img.x, img.y);
      if (img.visible !== inView) img.setVisible(inView);
    }
    for (let i = 0; i < boatImages.length; i += 1) {
      const b = p.boats[i];
      const img = boatImages[i];
      if (img.frame.name !== b.frame) img.setFrame(b.frame);
      img.setPosition(Math.round(b.x), Math.round(b.y));
      if (img.flipX !== b.flip) img.setFlipX(b.flip);
      const inView = near(view, img.x, img.y);
      if (img.visible !== inView) img.setVisible(inView);
    }
    // The sparkles in view come from a pool that only ever grows to the most lit in view at once.
    let shown = 0;
    for (const s of p.shine) {
      if (!near(view, s.x, s.y)) continue;
      if (shown === shineImages.length) shineImages.push(image(0, 0, SHINE_NAMES[0], DEPTH.shine, false));
      const img = shineImages[shown];
      shown += 1;
      if (img.frame.name !== s.frame) img.setFrame(s.frame);
      img.setPosition(Math.round(s.x), Math.round(s.y));
      if (!img.visible) img.setVisible(true);
    }
    for (let i = shown; i < shinesShown; i += 1) shineImages[i].setVisible(false);
    shinesShown = shown;
    if (p.fish && near(view, p.fish.x, p.fish.y)) {
      if (fishImage.frame.name !== p.fish.frame) fishImage.setFrame(p.fish.frame);
      fishImage.setPosition(Math.round(p.fish.x), Math.round(p.fish.y));
      if (!fishImage.visible) fishImage.setVisible(true);
    } else if (fishImage.visible) fishImage.setVisible(false);
  }

  function update(nowMs: number, reduced: boolean) {
    if (destroyed) return;
    // Still water is planned once; moving water at 15 steps a second. The same step is never planned twice, and the same picture
    // is drawn again only when the view moved.
    const step = reduced ? -1 : Math.floor(nowMs / STEP_MS);
    const view = scene.cameras.main.worldView;
    const moved = view.x !== seen.x || view.y !== seen.y || view.width !== seen.width || view.height !== seen.height;
    const planned = step !== lastStep || reduced !== lastReduced || !picture;
    if (!planned && !moved) return;
    if (planned) { lastStep = step; lastReduced = reduced; picture = waterPlan(data, nowMs, reduced); }
    seen.x = view.x; seen.y = view.y; seen.width = view.width; seen.height = view.height;
    draw(picture!, view);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    water.destroy();
    for (const img of [...foamImages, ...boatImages, ...shineImages, fishImage]) img.destroy();
    for (const key of textureKeys) if (scene.textures.exists(key)) scene.textures.remove(key);
  }
  scene.events.once(P.Scenes.Events.SHUTDOWN, destroy);
  scene.events.once(P.Scenes.Events.DESTROY, destroy);

  return {
    update,
    destroy,
    debug: () => ({
      textures: textureKeys.filter(k => scene.textures.exists(k)),
      wave,
      foam: [...foamNow],
      shines: shinesShown,
      boats: boatImages.map(img => ({ frame: img.frame.name, x: img.x, y: img.y, flip: img.flipX, depth: img.depth })),
      fish: fishImage.visible ? { frame: fishImage.frame.name, x: fishImage.x, y: fishImage.y } : null,
      depths: DEPTH,
      area,
    }),
  };
}
