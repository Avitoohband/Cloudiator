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
import { phaseBlend } from './lighting';

export type { WaterScene };
type Phaser = typeof PhaserNS;

/** What is drawn at one moment; positions are screen pixels of the camp's own space (before rounding to whole pixels). */
export type WaterPicture = {
  /** Which of the eight steps of the open water shows. */
  wave: number;
  /** The foam frame of each foam piece of the scene, in the scene's order. */
  foam: string[];
  /** The sparkles lit now. */
  shine: { frame: string; x: number; y: number; id: number }[];
  /**
   * Each boat, in the scene's order: `flip` when it is drawn mirrored (the art faces right for the sailboat, left for the rowboat);
   * its evening lantern (where it hangs, mirrored with `flip`) and the sideways offsets of the nine strokes of its reflection.
   */
  boats: { frame: string; x: number; y: number; flip: boolean; lantern: { x: number; y: number; shimmer: number[] } }[];
  /** The fish in the air, or null. */
  fish: { frame: string; x: number; y: number } | null;
  /** How much of the morning's and the evening's light shows (0 to 1): the camp's own phase blend (src/game/lighting.ts), by the same clock. */
  light: WaterLight;
};
export type WaterLight = { morning: number; evening: number };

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

const SHIMMER_J = [0, 1, 2, 3, 4, 5, 6, 7, 8];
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

/** The morning's and the evening's weight at `nowMs`, the camp's own blend (the last three minutes of a slot); written into `out` when given. */
export function lightWeights(nowMs: number, out: WaterLight = { morning: 0, evening: 0 }): WaterLight {
  const { phase, next, t } = phaseBlend(nowMs);
  out.morning = (phase === 'morning' ? 1 - t : 0) + (next === 'morning' ? t : 0);
  out.evening = (phase === 'evening' ? 1 - t : 0) + (next === 'evening' ? t : 0);
  return out;
}

// The sea's light and dark patches: the approved page's low-frequency noise (four bilinear grids, seed 251), 512 x 256 and
// joining itself, drawn in 2 x 2 px steps. Baked into the wave textures with the afternoon's colors for every phase.
let mottleBands: ((x: number, y: number) => number)[] | null = null;
function bands() {
  if (mottleBands) return mottleBands;
  const random = seeded(251);
  const noise = (nx: number, ny: number) => {
    const v = Array.from({ length: ny }, () => Array.from({ length: nx }, random));
    return (x: number, y: number) => {
      const u = (x * nx) / WAVE_PERIOD.width, w = (y * ny) / WAVE_PERIOD.height;
      const i = Math.floor(u), j = Math.floor(w), f = u - i, tt = w - j;
      const a = v[j % ny], b = v[(j + 1) % ny], k = (i + 1) % nx;
      return (a[i % nx] * (1 - f) + a[k] * f) * (1 - tt) + (b[i % nx] * (1 - f) + b[k] * f) * tt;
    };
  };
  mottleBands = [noise(6, 10), noise(14, 26), noise(32, 52), noise(62, 90)];
  return mottleBands;
}
/** The noise at a point of the repeat (0 to 1); the same at x = 512 as at 0 and at y = 256 as at 0. */
export function mottleValue(x: number, y: number): number {
  const [a, b, c, d] = bands();
  return a(x, y) * 0.46 + b(x, y) * 0.27 + c(x, y) * 0.19 + d(x, y) * 0.08;
}
let mottle: { x: number; y: number; level: number }[] | null = null;
/** The 2 x 2 cells of the repeat that are lighter (level above 0) or darker (below 0) than the water. */
export function mottleCells(): { x: number; y: number; level: number }[] {
  if (mottle) return mottle;
  mottle = [];
  for (let y = 0; y < WAVE_PERIOD.height; y += 2) {
    for (let x = 0; x < WAVE_PERIOD.width; x += 2) {
      const level = Math.round((mottleValue(x, y) - 0.5) * 9);
      if (level) mottle.push({ x, y, level });
    }
  }
  return mottle;
}
const MOTTLE_DARK = '#104361';
const MOTTLE_LIGHT = '#a6efe1';
const mottleAlpha = (level: number) => Math.abs(level) * (level > 0 ? 0.037 : 0.064);

export type LightPath = {
  /** The glow: centre, radius (px, camp space) and its color with alpha as `#rrggbbaa`. */
  halo: { x: number; y: number; r: number; color: string };
  /** The streak color and the streaks (camp space), each with its own alpha. */
  color: string;
  streaks: { x: number; y: number; w: number; h: number; alpha: number }[];
};
const paths = new Map<string, LightPath>();
/** The path of light on the water, the approved page's halo and its 740 streaks (seed 904): warm upper left in the morning, moonlit upper right in the evening. */
export function lightPath(phase: 'morning' | 'afternoon' | 'evening'): LightPath | null {
  if (phase === 'afternoon') return null;
  const cached = paths.get(phase);
  if (cached) return cached;
  const morning = phase === 'morning';
  const mx = morning ? -1165 : 1030;
  const rand = seeded(904);
  const streaks: LightPath['streaks'] = [];
  for (let i = 0; i < 740; i += 1) {
    const f = rand();
    const y = f * 780 - 230;
    const sd = 34 + f * 226;
    const x = mx + (rand() + rand() + rand() - 1.5) * sd * 1.45 + 50 * Math.sin(y * 0.013);
    const alpha = (1 - f) ** 1.45 * (morning ? 0.66 : 0.48) * rand();
    streaks.push({ x: Math.round(x), y: Math.round(y), w: Math.round(5 + 61 * rand()), h: Math.round(1 + rand() * 2), alpha });
    if (i % 3 === 0) streaks.push({ x: Math.round(x) + 8, y: Math.round(y) + 3, w: Math.round(2 + rand() * 10), h: 1, alpha });
  }
  const path: LightPath = { halo: { x: mx, y: 52, r: 650, color: morning ? '#ffe8a16b' : '#6fb6ea55' }, color: morning ? '#fff6bc' : '#a7d9ff', streaks };
  paths.set(phase, path);
  return path;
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
    // The lantern hangs at the boat's stern (the page's offsets), mirrored with the boat; its reflection shimmers.
    const side = (sail ? -11 : 16) * (flip ? -1 : 1);
    const shimmer = SHIMMER_J.map(j => Math.round(Math.sin((reduced ? 0 : t * 1.75) + j * 7) * 6) + 0);
    return { frame, x: at.x, y: at.y, flip, lantern: { x: at.x + side, y: at.y - (sail ? 29 : 20), shimmer } };
  });
  const light = lightWeights(nowMs);
  if (reduced) return { wave: 0, foam, shine: [], boats, fish: null, light };

  const shine: WaterPicture['shine'] = [];
  for (let id = 0; id < STARS.length; id += 1) {
    const star = STARS[id];
    const i = Math.floor(((t + star.lag) % star.period) * SHINE_FRAMES);
    if (i < SHINE_FRAMES) shine.push({ frame: SHINE_NAMES[i], x: star.x, y: star.y, id });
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

  return { wave: Math.floor(t * WAVES_PER_SECOND) % WAVE_STEPS, foam, shine, boats, fish, light };
}

export type WaterLayerDebug = {
  textures: string[];
  wave: number;
  foam: string[];
  shines: number;
  boats: { frame: string; x: number; y: number; flip: boolean; depth: number }[];
  fish: { frame: string; x: number; y: number } | null;
  /** The depth of the water's layers, from the open water up to the boats. */
  depths: { water: number; shine: number; foam: number; path: number; fish: number; boats: number; lanterns: number };
  /** The weights of the light now, the path of light each phase has made so far (alpha 0 when hidden), and the lanterns. */
  light: WaterLight;
  paths: Record<string, { alpha: number; visible: boolean; textures: string[] }>;
  lanterns: { visible: boolean; alpha: number; count: number };
  /** Bytes of the textures the layer holds (waves, paths, lantern glow), at 4 bytes a pixel. */
  textureBytes: number;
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
const DEPTH = { water: -10_000_050, shine: -10_000_040, foam: -10_000_030, path: -10_000_025, fish: -10_000_020, boats: -10_000_010, lanterns: -10_000_005 };
/** The water moves in steps of this many ms (about 15 a second): smooth enough for 2.4 steps a second and a boat a pixel at a time. */
const STEP_MS = 1000 / 15;
/** Pieces this far (px) outside the camera's view are not drawn: more than any frame's half size, and room for a pan between two steps. */
const VIEW_MARGIN = 220;
/** A view wider than this (camp px) is zoomed far out. */
const THIN_VIEW = 1800;
/**
 * The camp's light overlay lies over the water (evening: a dark blue at 32%, morning: a warm tint at 12%) and dims what the approved
 * page drew on bare water, so the path of light and the lanterns are drawn this much stronger to look as they do on its pictures.
 */
const PATH_GAIN = { morning: 1.15, evening: 1.6 };
const LANTERN_GAIN = 1.5;
/** The open water covers the map's bounds and this much more, in whole repeats of the water picture, for a view wider than the map. */
const MARGIN = { x: 640, y: 512 };

/** Builds the water into `scene` (call it from the scene's create(), for the camp's map only): under the ground, above the camera's water colour. */
export function createWaterLayer(P: Phaser, scene: PhaserNS.Scene, manifest: AssetManifest, map: MapData): WaterLayer {
  const atlasKey = manifest.campWater.atlas;
  const data = manifest.campWater.places;
  const frames = manifest.atlases[atlasKey].frames;
  const textureKeys = Array.from({ length: WAVE_STEPS }, (_, i) => `${atlasKey}:waves:${i}`);

  let mottled: HTMLCanvasElement | null = null;
  const mottleCanvas = () => {
    if (mottled) return mottled;
    mottled = document.createElement('canvas');
    mottled.width = WAVE_PERIOD.width; mottled.height = WAVE_PERIOD.height;
    const m = mottled.getContext('2d')!;
    for (const cell of mottleCells()) {
      m.globalAlpha = mottleAlpha(cell.level);
      m.fillStyle = cell.level < 0 ? MOTTLE_DARK : MOTTLE_LIGHT;
      m.fillRect(cell.x, cell.y, 2, 2);
    }
    return mottled;
  };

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
    // The sea's light and dark patches, drawn over the waves (the same repeat, so it joins itself).
    g.drawImage(mottleCanvas(), 0, 0);
    scene.textures.addCanvas(textureKeys[i], canvas);
  }
  const extraKeys: string[] = [];
  const pixels = (key: string) => { const t = scene.textures.get(key).getSourceImage() as { width: number; height: number }; return t.width * t.height * 4; };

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

  // The path of light (morning, evening): one still picture per phase, made when the phase first shows, over the water and foam.
  const rgba = (hex: string, alpha = Number.parseInt(hex.slice(7, 9) || 'ff', 16) / 255) => `rgba(${Number.parseInt(hex.slice(1, 3), 16)},${Number.parseInt(hex.slice(3, 5), 16)},${Number.parseInt(hex.slice(5, 7), 16)},${alpha})`;
  const pathImages = new Map<string, { halo: PhaserNS.GameObjects.Image; streaks: PhaserNS.GameObjects.Image; keys: string[] }>();
  function makePath(phase: 'morning' | 'evening') {
    const path = lightPath(phase)!;
    const gain = PATH_GAIN[phase];
    const haloKey = `${atlasKey}:path:${phase}:halo`;
    const streakKey = `${atlasKey}:path:${phase}:streaks`;
    for (const key of [haloKey, streakKey]) if (scene.textures.exists(key)) scene.textures.remove(key);
    const HALO = 512;
    const halo = document.createElement('canvas');
    halo.width = HALO; halo.height = HALO;
    const hg = halo.getContext('2d')!;
    const glow = hg.createRadialGradient(HALO / 2, HALO / 2, 0, HALO / 2, HALO / 2, HALO / 2);
    glow.addColorStop(0, rgba(path.halo.color, Math.min(1, (Number.parseInt(path.halo.color.slice(7, 9), 16) / 255) * gain))); glow.addColorStop(1, rgba(path.halo.color, 0));
    hg.fillStyle = glow; hg.fillRect(0, 0, HALO, HALO);
    // The streaks span about 1,280 x 840 px around the halo's centre.
    const left = path.halo.x - 640, top = -260;
    const streaks = document.createElement('canvas');
    streaks.width = 1280; streaks.height = 840;
    const sg = streaks.getContext('2d')!;
    sg.fillStyle = path.color;
    for (const r of path.streaks) { sg.globalAlpha = Math.min(1, r.alpha * gain); sg.fillRect(r.x - left, r.y - top, r.w, r.h); }
    scene.textures.addCanvas(haloKey, halo);
    scene.textures.addCanvas(streakKey, streaks);
    extraKeys.push(haloKey, streakKey);
    const k = (path.halo.r * 2) / HALO;
    const haloImage = scene.add.image(path.halo.x, path.halo.y, haloKey).setScale(k).setDepth(DEPTH.path).setVisible(false);
    const streakImage = scene.add.image(left, top, streakKey).setOrigin(0, 0).setDepth(DEPTH.path + 1).setVisible(false);
    const made = { halo: haloImage, streaks: streakImage, keys: [haloKey, streakKey] };
    pathImages.set(phase, made);
    return made;
  }

  // The boats' lanterns (evening): a glow image and a small drawing of the lamp and its reflection, per boat.
  const lanternKey = `${atlasKey}:lantern`;
  if (scene.textures.exists(lanternKey)) scene.textures.remove(lanternKey);
  const lanternCanvas = document.createElement('canvas');
  lanternCanvas.width = 52; lanternCanvas.height = 52;
  const lg = lanternCanvas.getContext('2d')!;
  const lanternGlow = lg.createRadialGradient(26, 26, 0, 26, 26, 26);
  lanternGlow.addColorStop(0, `rgba(255,162,48,${Math.min(1, 0.68 * LANTERN_GAIN)})`); lanternGlow.addColorStop(1, 'rgba(255,162,48,0)');
  lg.fillStyle = lanternGlow; lg.fillRect(0, 0, 52, 52);
  scene.textures.addCanvas(lanternKey, lanternCanvas);
  extraKeys.push(lanternKey);
  const lanternGlows = data.boats.map(() => scene.add.image(0, 0, lanternKey).setDepth(DEPTH.lanterns).setVisible(false));
  const lanternDrawings = data.boats.map(() => scene.add.graphics().setDepth(DEPTH.lanterns + 1).setVisible(false));
  const light: WaterLight = { morning: 0, evening: 0 };
  const applied: WaterLight = { morning: -1, evening: -1 };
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
      // The lantern and its reflection follow the boat, while the evening's light shows.
      const lit = light.evening > 0 && inView;
      const glow = lanternGlows[i];
      const drawing = lanternDrawings[i];
      if (glow.visible !== lit) { glow.setVisible(lit); drawing.setVisible(lit); }
      if (lit) {
        const u = Math.round(b.lantern.x), v = Math.round(b.lantern.y);
        glow.setPosition(u, v);
        drawing.clear().fillStyle(0xffe68a, 1).fillRect(u - 1, v - 2, 3, 5).fillStyle(0xffdf88, Math.min(1, 0.627 * LANTERN_GAIN));
        for (let j = 0; j < 9; j += 1) drawing.fillRect(u + b.lantern.shimmer[j] - 2, Math.round(b.y) + 11 + j * 2, 5 + (j % 4), 1);
      }
    }
    // The sparkles in view come from a pool that only ever grows to the most lit in view at once.
    let shown = 0;
    // Zoomed far out the sparkles are a few pixels each: half of them (by spot) are enough and cost half.
    const thin = view.width > THIN_VIEW;
    for (const s of p.shine) {
      if ((thin && (s.id & 1)) || !near(view, s.x, s.y)) continue;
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

  function applyLight() {
    applied.morning = light.morning; applied.evening = light.evening;
    for (const phase of ['morning', 'evening'] as const) {
      const weight = light[phase];
      const made = pathImages.get(phase) ?? (weight > 0 ? makePath(phase) : null);
      if (!made) continue;
      const on = weight > 0;
      made.halo.setVisible(on).setAlpha(weight);
      made.streaks.setVisible(on).setAlpha(weight);
    }
    for (let i = 0; i < lanternGlows.length; i += 1) { lanternGlows[i].setAlpha(light.evening); lanternDrawings[i].setAlpha(light.evening); }
  }

  function update(nowMs: number, reduced: boolean) {
    if (destroyed) return;
    // Still water is planned once; moving water at 15 steps a second. The same step is never planned twice, and the same picture
    // is drawn again only when the view moved.
    const step = reduced ? -1 : Math.floor(nowMs / STEP_MS);
    // The light follows the clock, moving or not; its pictures are made when a phase first shows and only fade after that.
    lightWeights(nowMs, light);
    const lightChanged = light.morning !== applied.morning || light.evening !== applied.evening;
    if (lightChanged) applyLight();
    const view = scene.cameras.main.worldView;
    const moved = view.x !== seen.x || view.y !== seen.y || view.width !== seen.width || view.height !== seen.height;
    const planned = step !== lastStep || reduced !== lastReduced || !picture;
    if (!planned && !moved && !lightChanged) return;
    if (planned) { lastStep = step; lastReduced = reduced; picture = waterPlan(data, nowMs, reduced); }
    seen.x = view.x; seen.y = view.y; seen.width = view.width; seen.height = view.height;
    draw(picture!, view);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    water.destroy();
    for (const img of [...foamImages, ...boatImages, ...shineImages, ...lanternGlows, fishImage]) img.destroy();
    for (const made of pathImages.values()) { made.halo.destroy(); made.streaks.destroy(); }
    for (const drawing of lanternDrawings) drawing.destroy();
    for (const key of [...textureKeys, ...extraKeys]) if (scene.textures.exists(key)) scene.textures.remove(key);
  }
  scene.events.once(P.Scenes.Events.SHUTDOWN, destroy);
  scene.events.once(P.Scenes.Events.DESTROY, destroy);

  return {
    update,
    destroy,
    debug: () => ({
      textures: textureKeys.filter(k => scene.textures.exists(k)),
      light: { ...light },
      paths: Object.fromEntries([...pathImages].map(([phase, m]) => [phase, { alpha: m.halo.alpha, visible: m.halo.visible, textures: m.keys }])),
      lanterns: { visible: lanternGlows.some(g => g.visible), alpha: lanternGlows[0]?.alpha ?? 0, count: lanternGlows.length },
      textureBytes: [...textureKeys, ...extraKeys].filter(k => scene.textures.exists(k)).reduce((sum, k) => sum + pixels(k), 0),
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
