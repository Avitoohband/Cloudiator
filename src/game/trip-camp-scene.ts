// The camp's own map in the whole-trip replay's camp chapters (Patch A Task 10, spec "Item 3 + Task 10", "Camp bookends"):
// "Leaving camp" and "Back in camp" at the gate, and "Resting" on a bed of the rest zone. It draws only the map and the one
// gladiator, where src/game/trip-vignette.ts puts it at the chapter's elapsed time (`vignette()`, read every frame): no other
// actor, no clock of its own. It lives in the expedition viewport's Phaser game beside the expedition scene (src/game/
// ExpeditionViewport.tsx), which adds it when the replay starts (its atlases load then) and runs one of the two at a time, so the
// replay never opens a second WebGL context. The map and the camera are the expedition's (src/game/map-layer.ts): the light of the
// chapter's time of day (the vignette's `displayMs`), props that fade while they hide the gladiator, the viewport's zoom, pan and
// Follow controls. A following camera keeps the gladiator in the middle; with Follow off, each chapter still opens in view (the gate
// and the beds are about 29 tiles apart): the camera is placed once on the middle of the chapter's walk.
// With reduced motion there is no fade at the gate and the props and torches hold still; the walks are still shown.
// 2.0.7 (plan Task 11): in "Leaving camp" and "Back in camp" the pet that came along on the trip walks a step behind the gladiator
// (src/game/pet-trail.ts) and fades with it at the gate; "Resting" draws none.
import type * as PhaserNS from 'phaser';
import type { AssetManifest, MapData } from './assets';
import type { SceneBridge } from './bridge';
import type { GladiatorLook } from './expedition-scene';
import type { TripVignette } from './trip-replay';
import { frameIndex } from './battle-stage';
import { visibleLayers } from './actors';
import { dyeDetailsNow, keepDyeDetails, type DyeDetails } from './dye-swap';
import { drawsDye, heroSprites, heroTextures, loadLookArt, lookArtReady, lookAtlasKeys, releaseHero, sameLook, type HeroLayer } from './look-art';
import { ZOOM_STEP } from './camera';
import { worldToScreen } from './iso';
import { NAME_LABEL_DEPTH, NAME_LABEL_STYLE, WATER_BG, createMapCamera, createMapLayer, type MapCamera, type MapLayer } from './map-layer';
import { vignettePose, type VignettePose } from './trip-vignette';
import { SLEEP_NAME_LIFT, createZzz, destroyZzz, drawZzz, ensureZzzTexture, zzzDebug, type ZzzSprites } from './sleep-zzz';
import type { GladiatorPose } from './expedition-path';
import { gridFromMap } from './paths';
import { PET_LAG_MS, trailPet } from './pet-trail';
import { createTripPetLayer, type PlacedPet, type TripPetDebug, type TripPetHooks, type TripPetLayer, type TripPetLook } from './trip-pets';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;
type Container = PhaserNS.GameObjects.Container;
type Text = PhaserNS.GameObjects.Text;

/** The camp scene's key in the viewport's game. */
export const TRIP_CAMP_SCENE = 'trip-camp';
/** The loader key of the dye details (2.0.4). */
const DYE_DETAILS = 'dye-details';

export type TripCampDebug = {
  /** Drawn and able to draw (its art loaded, never failed). */
  ready: boolean;
  /** It cannot draw (its art did not load, or it threw): never shown. Not ready and not failed: still loading. */
  failed: boolean;
  /** The camp chapter drawn last frame (null: none, the scene draws no gladiator). */
  kind: TripVignette['kind'] | null;
  /**
   * `nameLift`: how far the name's bottom edge sits over the gladiator's feet (screen px). `zzz`: the "ZzZ" letters drawn over
   * it asleep (Task 11b), as world-space boxes with their opacity; empty otherwise.
   */
  gladiator: {
    x: number; y: number; action: string; alpha: number; layers: string[]; /** Every sprite it has, shown or not. */ sprites: string[]; nameLift: number;
    /** 2.0.4: the texture each sprite draws from (a dyed layer's is `dye:<layer>:<color>`). */
    textures: string[];
    zzz: { glyph: string; x: number; y: number; width: number; height: number; alpha: number }[];
  } | null;
  /** The camera: whether it follows the gladiator (the viewport's Follow toggle), its zoom, and the world rectangle it shows. */
  following: boolean;
  zoom: number;
  worldView: { x: number; y: number; width: number; height: number };
  /** 2.0.7: the pet drawn behind the gladiator (leaving and back only), with its place in the camp's tiles. */
  pets: (TripPetDebug & { tileX: number; tileY: number })[];
};
export type TripCampHandle = {
  setLook(look: GladiatorLook): void;
  setReducedMotion(reduced: boolean): void;
  /** Removes the scene's bridge listeners. Idempotent; also runs when the game destroys the scene. */
  dispose(): void;
  /** Drawn and able to draw, as `debug().ready`, without building the debug state (the viewport asks every frame). */
  ready(): boolean;
  debug(): TripCampDebug;
  /** 2.0.7: the pet's keyboard button, its bubble's Pet and hold, and the scene asleep (no pet buttons then). */
  pets: Pick<TripPetLayer, 'focus' | 'tap' | 'pet' | 'hold' | 'dismiss' | 'setBlocked'>;
};
export type TripCampSceneDeps = {
  manifest: AssetManifest;
  atlasData: Record<string, unknown>;
  assetBase: string;
  /** The camp chapter at the replay clock, read every frame (null outside the camp chapters). */
  vignette: () => TripVignette | null;
  look: GladiatorLook;
  reducedMotion: boolean;
  /** The viewport's camera controls and Follow toggle; without it the camera only follows the gladiator. */
  bridge?: SceneBridge;
  /** Whether the camera starts following the gladiator: the viewport's Follow toggle when the scene is added (default true). */
  following?: boolean;
  /** 2.0.7: read every frame: the pet that came along on the trip (null: none). */
  pet?: () => TripPetLook | null;
  /** 2.0.7: the pet's keyboard button and bubble on the page (as the camp's). */
  petHooks?: TripPetHooks;
};

/** As the expedition scene: one actor fills more of the view than in the busy camp. */
const DEFAULT_ZOOM = ZOOM_STEP ** 2;
/**
 * The name sits this far over the gladiator's feet, as in the expedition scene. Asleep on its bed it sits SLEEP_NAME_LIFT over
 * them (src/game/sleep-zzz.ts), as in the camp: just over the "ZzZ" rising from the head (Task 11b), which replaced the lower
 * lift (20) that kept it just over the lying body, not over the bed behind.
 */
const NAME_LIFT = 46;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createTripCampScene(P: Phaser, deps: TripCampSceneDeps): { scene: PhaserNS.Scene; handle: TripCampHandle } {
  const { manifest } = deps;
  const found = manifest.maps.find(m => m.id === 'camp');
  if (!found) throw new Error('No camp map');
  const map: MapData = found;
  const gladiator = manifest.actors.gladiator;
  const speed = gladiator.walk.tilesPerSecond;
  const gate = map.zones.flatMap(z => z.stations).find(s => s.kind === 'gate') ?? map.spawn;

  let ready = false;
  let disposed = false;
  let failed = false;
  let reducedMotion = deps.reducedMotion;
  let look = deps.look;
  let layer: MapLayer | null = null;
  let hero: { container: Container; layers: HeroLayer[]; label: Text; zzz: ZzzSprites; shown: ReadonlySet<string> | null } | null = null;
  /** 2.0.4: the dye details, once loaded (a dyed layer is drawn undyed until then). */
  let details: DyeDetails | null = dyeDetailsNow(deps.assetBase);
  /**
   * What the last frame drew; `snap` puts the camera on the gladiator at once (a new chapter, or the scene woke); `lightMs` is the
   * time the map was last lit at (the chapter's display time, on by its elapsed time).
   */
  let pets: TripPetLayer | null = null;
  const ground = gridFromMap(map).walkable;
  /** The gladiator's pose through one chapter, by its elapsed time, kept while the chapter stays the same (for the pet's trail). */
  let chapterPoses: { key: string; poseAt(ms: number): GladiatorPose } | null = null;
  let trail: { x: number; y: number } | null = null;
  let lastDelta = 16;
  let last: { kind: TripVignette['kind'] | null; pose: VignettePose | null; frames: string; flip: boolean; snap: boolean; lightMs: number } =
    { kind: null, pose: null, frames: '', flip: false, snap: true, lightMs: Number.NaN };

  class TripCampScene extends P.Scene {
    constructor() { super({ key: TRIP_CAMP_SCENE }); }

    init() {
      // Game.destroy emits DESTROY (never SHUTDOWN); the host also calls dispose() directly.
      this.events.once(P.Scenes.Events.DESTROY, dispose);
      // Render textures come back empty after a WebGL context restore; repaint the baked ground.
      const repaint = () => layer?.paint();
      this.renderer.on(P.Renderer.Events.RESTORE_WEBGL, repaint);
      this.events.once(P.Scenes.Events.DESTROY, () => this.renderer.off(P.Renderer.Events.RESTORE_WEBGL, repaint));
      // Back from sleep (the expedition ran in between): the camera goes straight to the gladiator.
      this.events.on(P.Scenes.Events.WAKE, () => { last.snap = true; });
    }

    preload() {
      // The gladiators' atlas is the expedition scene's already (one texture manager per game); the camp's own load now.
      // 2.0.4: the pets atlas (weapon skins, eyes, dye boots) and the dye details only for a look that draws them.
      for (const key of new Set([...lookAtlasKeys(manifest, [look]), map.tilesAtlas, map.propsAtlas, ...(map.id === 'camp' ? [manifest.campWater.atlas] : [])])) {
        if (this.textures.exists(key)) continue;
        const def = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${def.image}`, deps.atlasData[def.data] as object);
      }
      if (!details && drawsDye(look) && !this.cache.json.exists(DYE_DETAILS)) this.load.json(DYE_DETAILS, `${deps.assetBase}${gladiator.dyes.details}`);
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (file.key !== DYE_DETAILS) this.fail(`could not load ${file.key}`); });
    }

    create() {
      if (failed) return;
      try {
        this.cameras.main.setBackgroundColor(WATER_BG);
        layer = createMapLayer(P, this, manifest, map);
        ensureZzzTexture(this, manifest.palette);
        if (!details && this.cache.json.exists(DYE_DETAILS)) {
          details = this.cache.json.get(DYE_DETAILS) as DyeDetails;
          keepDyeDetails(deps.assetBase, details);
        }
        this.buildHero();
        pets = createTripPetLayer(P, this, { manifest, atlasData: deps.atlasData, assetBase: deps.assetBase, live, hooks: deps.petHooks ?? null });
        camera.start(worldToScreen(gate.x + 0.5, gate.y + 0.5));
        ready = true;
        this.tick();
      } catch (error) {
        this.fail(errorText(error));
      }
    }

    /** A camp scene that cannot draw is never shown: the expedition scene keeps drawing the trail's start or end instead. */
    fail(message: string) {
      if (failed) return;
      failed = true;
      if (process.env.NODE_ENV !== 'production') console.warn(`trip camp scene: the camp's bookends are not drawn (${message})`);
    }

    buildHero() {
      // One sprite for every layer worn awake or asleep (the hair sits under head gear); the pose's action picks which show. A dyed
      // layer draws from its dyed texture; the old hero's textures are let go after the new one holds its own.
      const layers = heroSprites(this, manifest, look, details);
      const container = this.add.container(0, 0, layers.map(l => l.sprite)).setVisible(false);
      const label = this.add.text(0, 0, look.name, NAME_LABEL_STYLE).setOrigin(0.5, 1).setDepth(NAME_LABEL_DEPTH).setResolution(2).setVisible(false);
      // The ZzZ's loop phase is the gladiator's own, as in the camp.
      const zzz = createZzz(this, look.key);
      if (hero) {
        const textures = heroTextures(hero.layers);
        hero.container.destroy(); hero.label.destroy(); destroyZzz(hero.zzz);
        releaseHero(this, textures);
      }
      hero = { container, layers, label, zzz, shown: null };
      last = { ...last, frames: '', flip: false };
    }

    /** A new look: drawn at once when its art is here, else once it has loaded (the old look staying until then). */
    restyleHero() {
      const target = look;
      if (lookArtReady(this, manifest, target, details)) { this.buildHero(); return; }
      void loadLookArt(this, manifest, deps.atlasData, deps.assetBase, target).then(loaded => { details ??= loaded; }, () => { /* Draw what loaded. */ })
        .then(() => { if (live() && look === target) this.buildHero(); });
    }

    update(_time: number, delta: number) {
      // A hidden tab draws nothing; the first frame back reads the replay clock directly.
      if (!ready || failed || disposed || document.visibilityState === 'hidden') return;
      lastDelta = delta;
      try {
        this.tick();
      } catch (error) {
        this.fail(errorText(error));
      }
    }

    tick() {
      const vignette = deps.vignette();
      // The light of the chapter's time of day; the torches and the props' loops run on with the chapter (and hold when paused).
      if (vignette) last.lightMs = vignette.displayMs + vignette.elapsedMs;
      if (Number.isFinite(last.lightMs)) layer?.update(last.lightMs, reducedMotion);
      const snap = last.snap || vignette?.kind !== last.kind;
      last.kind = vignette?.kind ?? null;
      const pose = vignette ? vignettePose(map, vignette, look.key, speed, { fades: !reducedMotion }) : null;
      last.pose = pose;
      if (!hero) return;
      const shown = !!pose && pose.alpha > 0;
      hero.container.setVisible(shown).setAlpha(pose?.alpha ?? 0);
      hero.label.setVisible(shown).setAlpha(pose?.alpha ?? 0);
      if (vignette && pose) {
        const feet = worldToScreen(pose.x, pose.y);
        const dirs = gladiator.animations[pose.action] ?? gladiator.animations.idle;
        const back = pose.facing === 'ne' || pose.facing === 'nw';
        const anim = manifest.animations[back && dirs.ne ? dirs.ne : dirs.se];
        // The loops run on the chapter's own time, so a paused replay holds its frame.
        const name = anim.frames[frameIndex(anim, vignette.elapsedMs)];
        const frames = hero.layers.map(l => name.replace(/^body\//, `${l.prefix}/`));
        // Asleep on its bed the armor and helmet are off (a toggle of the existing sprites, no rebuild); an eyes look shows its
        // weapon and shield behind or in front as the pose turns.
        const shownNow = visibleLayers(look, pose.action, name.replace(/^body\//, ''));
        if (shownNow !== hero.shown) { hero.shown = shownNow; for (const l of hero.layers) l.sprite.setVisible(shownNow.has(l.id)); }
        const flip = pose.facing === 'sw' || pose.facing === 'nw';
        if (frames.join('|') !== last.frames) { hero.layers.forEach((l, i) => l.sprite.setFrame(frames[i])); last.frames = frames.join('|'); }
        if (flip !== last.flip || hero.container.scaleX !== (flip ? -1 : 1)) { hero.container.setScale(flip ? -1 : 1, 1); last.flip = flip; }
        hero.container.setPosition(feet.x, feet.y).setDepth(feet.y);
        const asleep = pose.action === 'sleep';
        hero.label.setText(look.name).setPosition(feet.x, feet.y - (asleep ? SLEEP_NAME_LIFT : NAME_LIFT));
        // Asleep on its bed: the ZzZ rises on the chapter's own time, so a paused replay holds it (Task 11b).
        drawZzz(hero.zzz, shown && asleep, feet, vignette.elapsedMs, flip, reducedMotion);
        // A following camera keeps the gladiator in the middle. A free one is placed once, when a chapter opens (or the scene
        // wakes), on the middle of the chapter's whole walk, so the walk stays in view from its start to its end.
        if (camera.following()) camera.follow(feet, snap);
        else if (snap) camera.follow(walkMiddle(vignette), true);
        last.snap = false;
      } else {
        drawZzz(hero.zzz, false, { x: 0, y: 0 }, 0, false, reducedMotion);
      }
      this.drawPet(vignette, pose);
      // Props fade only for a gladiator in view.
      layer?.occlude(pose && shown ? worldToScreen(pose.x, pose.y) : null);
    }

    /** 2.0.7: the pet that came along, a step behind on the gate road, fading with the gladiator; none while it rests. */
    drawPet(vignette: TripVignette | null, pose: VignettePose | null) {
      const pet = deps.pet?.() ?? null;
      const placed: PlacedPet[] = [];
      trail = null;
      if (pet && vignette && pose && pose.alpha > 0 && vignette.kind !== 'resting') {
        const key = `${vignette.kind}|${vignette.durationMs}|${look.key}`;
        if (chapterPoses?.key !== key) {
          const chapter = { kind: vignette.kind, durationMs: vignette.durationMs };
          // Before the chapter the gladiator stands where it starts, so its pet waits beside it there (not on its feet).
          chapterPoses = { key, poseAt: ms => {
            const at = vignettePose(map, { ...chapter, elapsedMs: Math.max(0, ms) }, look.key, speed);
            return ms < 0 ? { x: at.x, y: at.y, action: 'idle', facing: at.facing, walking: false }
              : { x: at.x, y: at.y, action: at.action, facing: at.facing, walking: at.action === 'walk' };
          } };
        }
        const at = trailPet(chapterPoses.poseAt, vignette.elapsedMs, { lagMs: PET_LAG_MS, fight: null, walkable: ground, reduced: reducedMotion, tilesPerSecond: speed });
        trail = { x: at.x, y: at.y };
        placed.push({ ...pet, feet: worldToScreen(at.x, at.y), facing: at.facing, action: at.action, hop: 0, alpha: pose.alpha });
      }
      pets?.update(placed, { reduced: reducedMotion, now: vignette?.elapsedMs ?? 0, delta: lastDelta, camera: this.cameras.main });
    }
  }

  const scene = new TripCampScene();
  const live = () => ready && !disposed && !failed;
  // The camera's bridge listeners belong to this scene instance and are removed by dispose().
  const camera: MapCamera = createMapCamera(P, scene, {
    map, zoom: DEFAULT_ZOOM, bridge: deps.bridge, following: deps.following, reducedMotion: () => reducedMotion, live,
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    camera.dispose();
  }
  /** The screen point halfway along the chapter's walk: between where the gladiator is at its start and at its end. */
  function walkMiddle(vignette: TripVignette) {
    const from = vignettePose(map, { ...vignette, elapsedMs: 0 }, look.key, speed);
    const to = vignettePose(map, { ...vignette, elapsedMs: vignette.durationMs }, look.key, speed);
    return worldToScreen((from.x + to.x) / 2, (from.y + to.y) / 2);
  }
  /** The world rectangle the camera shows (empty before the scene is drawn). */
  function worldView() {
    const view = live() ? scene.cameras.main.worldView : null;
    return view ? { x: view.x, y: view.y, width: view.width, height: view.height } : { x: 0, y: 0, width: 0, height: 0 };
  }

  const handle: TripCampHandle = {
    setReducedMotion(reduced) { reducedMotion = reduced; },
    setLook(next) {
      const changed = !sameLook(next, look);
      look = next;
      if (changed && live()) scene.restyleHero();
    },
    dispose,
    ready: live,
    debug() {
      const pose = last.pose;
      return {
        ready: live(),
        failed,
        kind: last.kind,
        gladiator: hero && pose
          ? {
            x: pose.x, y: pose.y, action: pose.action, alpha: hero.container.alpha, layers: hero.layers.filter(l => l.sprite.visible).map(l => l.id), sprites: hero.layers.map(l => l.id), nameLift: hero.container.y - hero.label.y,
            textures: heroTextures(hero.layers),
            zzz: zzzDebug(hero.zzz),
          }
          : null,
        following: camera.following(),
        zoom: camera.view().zoom,
        worldView: worldView(),
        pets: (pets?.debug().pets ?? []).map(pet => ({ ...pet, tileX: trail?.x ?? Number.NaN, tileY: trail?.y ?? Number.NaN })),
      };
    },
    pets: {
      focus: (id, open) => pets?.focus(id, open),
      tap: id => pets?.tap(id),
      pet: id => pets?.pet(id),
      hold: held => pets?.hold(held),
      dismiss: () => pets?.dismiss() ?? false,
      setBlocked: blocked => pets?.setBlocked(blocked),
    },
  };
  return { scene, handle };
}
