// The followable expedition scene. Phaser is injected (loaded lazily in the browser) so this module
// stays importable during the static build. Every frame it reads the stage state for the display clock
// (src/game/expedition-stage.ts) and only draws it: the gladiator walks the map route, searches, waits,
// fights a revealed encounter (its battle log, seeked with the replay controller and staged by
// battle-stage) or rests at the safe point; once the expedition is back at camp it leaves the scene.
// Each encounter's creature waits idling at its spot, named like the gladiator, until its fight
// (src/game/expedition-creatures.ts): a creature the gladiator beat fades after the fight, one that won stays
// idling at its spot.
// It never reveals a stage, simulates a fight or settles anything. The map and the camera are the shared map layer
// (src/game/map-layer.ts, Patch A Task 10): baked ground, depth-sliced props (src/game/depth.ts) and buildings that fade while
// their opaque pixels hide the gladiator. A hidden tab draws nothing; on return the scene shows the current display time
// directly. In the whole-trip replay the same Phaser game also holds the camp's scene (src/game/trip-camp-scene.ts): this scene
// sleeps while the camp's bookends play, and its bridge zoom and pan wait until it wakes.
// 2.0.7 (plan Task 11): the pet that came along (`pet`, as its trip started) walks a step behind the gladiator on the trail
// (src/game/pet-trail.ts), waits at the side of a fight and hops after a win; its bubble opens as in the camp (src/game/trip-pets.ts).
import type * as PhaserNS from 'phaser';
import type { AnimationDef, AssetManifest, DeepArtDepth, Direction, MapData, MapId } from './assets';
import type { SceneBridge } from './bridge';
import type { ExpeditionSceneState, RouteProgress } from './expedition-stage';
import { REPLAY_OUTRO_MS, createReplayController, type ReplayController } from './replay';
import { frameIndex, planStage, stageAt, type LabelPose, type StageLayout, type StagePlan } from './battle-stage';
import { gladiatorPose, journeyMap, type GladiatorPose } from './expedition-path';
import type { DyeId } from '@domain/dyes';
import { visibleLayers } from './actors';
import { dyeDetailsNow, keepDyeDetails, type DyeDetails } from './dye-swap';
import { drawsDye, dyesDrawn, heroSprites, heroTextures, loadLookArt, lookArtReady, lookAtlasKeys, releaseHero, sameLook, type HeroLayer } from './look-art';
import { clearOfLabel, creatureMode, fightCreatureAlpha, type LabelBox } from './expedition-creatures';
import { ZOOM_STEP } from './camera';
import { worldToScreen, type Rect } from './iso';
import { mapBackdrop } from './map-backdrops';
import { NAME_LABEL_DEPTH, NAME_LABEL_STYLE, createMapCamera, createMapLayer, type MapCamera, type MapLayer, type MapPropDebug } from './map-layer';
import { fightSide, petGround, PET_LAG_MS, routePoses, trailPet, type TrailFight } from './pet-trail';
import { createTripPetLayer, type PlacedPet, type TripPetDebug, type TripPetHooks, type TripPetLayer, type TripPetLook } from './trip-pets';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;
type Container = PhaserNS.GameObjects.Container;
type Text = PhaserNS.GameObjects.Text;

export type ExpeditionEnvironment = Exclude<MapId, 'camp'>;
/**
 * How the gladiator is drawn outside fights: gladiator layers in draw order, the player's tints and (2.0.4) the running dyes by atlas
 * layer (`lookFor` with `activeExtras` at the host's dye clock: the host hands a new look when a dye ends).
 */
export type GladiatorLook = { key: string; name: string; layers: string[]; sleepLayers: string[]; tint: { skin: number; cloth: number; hair: number };
  dyes?: Readonly<Record<string, DyeId>> };

/** 2.0.7: the pet that came along on this trip, and where the view says the gladiator is at any display time (for its trail). */
export type ExpeditionPet = TripPetLook & { routeAt(displayMs: number): RouteProgress | null };

export type ExpeditionSceneDeps = {
  manifest: AssetManifest;
  atlasData: Record<string, unknown>;
  assetBase: string;
  environment: ExpeditionEnvironment;
  deepDepth?: DeepArtDepth;
  /** The stage state at the display clock, read every frame. */
  state: () => ExpeditionSceneState | null;
  look: GladiatorLook;
  bridge: SceneBridge;
  reducedMotion?: boolean;
  /**
   * Read every frame: whether a search steps around its spot (default true). The whole-trip replay passes false: at its speed
   * the steps would strobe, so the search holds on the spot, turning only (Patch A Task 9).
   */
  wander?: () => boolean;
  onReady: () => void;
  onError: (reason: 'assets' | 'error', message: string) => void;
  /** Called with true when the expedition is back at camp and the gladiator leaves the scene, and with false if a later state undoes that. */
  onReturned?: (returned: boolean) => void;
  /** 2.0.7: read every frame: the pet that came along (null: none came, or its trip row is not read). */
  pet?: () => ExpeditionPet | null;
  /** 2.0.7: the pet's keyboard button and bubble on the page (as the camp's). */
  petHooks?: TripPetHooks;
};

export type ExpeditionDebugState = {
  ready: boolean;
  disposed: boolean;
  failed: boolean;
  reducedMotion: boolean;
  environment: ExpeditionEnvironment;
  displayNowMs: number | null;
  phase: string | null;
  following: boolean;
  /** The expedition is back at camp and the gladiator leaves (or has left) the scene. */
  returned: boolean;
  camera: { centerX: number; centerY: number; zoom: number; worldView: Rect; bounds: Rect };
  gladiator: { x: number; y: number; action: string; animation: string; frames: string[]; layers: string[];
    /** Every sprite the hero has (shown or not), and how many times it was built: armor hides and shows without a rebuild. */
    sprites: string[]; builds: number; tint: GladiatorLook['tint']; facing: Direction;
    /** 2.0.4: the dye colors drawn now by atlas layer, and the texture each sprite draws from. */
    dyes: Record<string, DyeId>; textures: string[];
    depth: number; screenX: number; screenY: number; scaleX: number; visible: boolean; alpha: number; labelVisible: boolean; walking: boolean;
    /** The name over the gladiator: `x` its centre, `y` its bottom edge. */
    labelBox: LabelBox } | null;
  creature: { id: string; creatureId: string; x: number; y: number; frame: string; depth: number; alpha: number; scaleX: number; visible: boolean } | null;
  /** The idle sprites of the encounters' creatures waiting (or staying) at their spots, one per encounter, in order. */
  waiting: { encounter: number; creatureId: string; x: number; y: number; frame: string; visible: boolean; depth: number; scaleX: number;
    /** The creature's name over its head, shown and hidden with its idle sprite. */
    label: { text: string; x: number; y: number; visible: boolean; width: number; height: number } }[];
  battle: { battleId: string; positionMs: number } | null;
  effects: { effect: string; frameName: string; target: 0 | 1; x: number; y: number; visible: boolean }[];
  labels: { text: string; x: number; y: number }[];
  faded: string[];
  /** 2.0.7: the pets drawn (the one that came along), with the trail's place in map tiles; the atlases that failed to load. */
  pets: (TripPetDebug & { tileX: number; tileY: number })[];
  petAtlasesFailed: string[];
  petLife: ReturnType<TripPetLayer['debug']>['life'];
};
export type ExpeditionPropDebug = MapPropDebug;

export type ExpeditionSceneHandle = {
  setReducedMotion(reduced: boolean): void;
  setLook(look: GladiatorLook): void;
  /** Removes the scene's bridge listeners. Idempotent; also runs when the game destroys the scene. */
  dispose(): void;
  debug(): ExpeditionDebugState;
  /** 2.0.7: the pet's keyboard button, its bubble's Pet and hold, and the scene asleep (no pet buttons then). */
  pets: Pick<TripPetLayer, 'focus' | 'tap' | 'pet' | 'hold' | 'dismiss' | 'setBlocked'>;
  props(): ExpeditionPropDebug[];
};

/** The loader key of the dye details (2.0.4). */
const DYE_DETAILS = 'dye-details';
/** Opening and reset zoom: one actor fills more of the view than in the busy camp. */
const DEFAULT_ZOOM = ZOOM_STEP ** 2;
/** A waiting creature's depth offset: the fight draws its right-hand fighter at rest at `y + (10 + 1) / 100` (battle-stage). */
const WAITING_DEPTH = 0.11;
/** Waiting creatures breathe out of step: each encounter's idle loop is offset by this much per encounter. */
const WAITING_STAGGER_MS = 370;
/** A creature's name sits this far above the top of its art. */
const NAME_LABEL_GAP = 2;
/** Back at camp, the gladiator fades out of the scene over this long (at once with reduced motion). */
const HERO_LEAVE_MS = 1500;
const LABEL_COLORS: Record<LabelPose['kind'], string> = { damage: '#ffffff', critical: '#ffe48f', guard: '#8edcf4', miss: '#d4d4d8', heal: '#7dffa8' };
/** Damage labels rise from just above the gladiator's name label (46 px over the feet), never over it. */
const LABEL_LIFT = 14;

type BattleView = { battleId: string; plan: StagePlan; controller: ReplayController };
/** An encounter's creature idling at its spot; one sprite per encounter, built once and only shown or hidden. */
type Waiter = { encounter: number; creatureId: string; sprite: Sprite; anim: AnimationDef; index: number;
  /** Its name, and where that sits over the creature's head (a fitted height, not the gladiator's 46 px). */
  label: Text; labelY: number };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Fills `box` from a name label, with `y` as its bottom edge. */
const boxOf = (box: LabelBox, label: Text, y: number) => { box.x = label.x; box.y = y; box.width = label.width; box.height = label.height; };
/** True when a pixel in the row of RGBA bytes starting at `from` is not fully transparent. */
const rowOpaque = (rgba: Uint8ClampedArray, from: number, width: number) => {
  for (let x = 0; x < width; x += 1) if (rgba[from + x * 4 + 3] > 0) return true;
  return false;
};

export function createExpeditionScene(P: Phaser, deps: ExpeditionSceneDeps): { scene: PhaserNS.Scene; handle: ExpeditionSceneHandle } {
  const { manifest } = deps;
  const found = manifest.maps.find(m => m.id === deps.environment);
  if (!found?.expedition) throw new Error(`No expedition map for ${deps.environment}`);
  const map: MapData = found;
  const journey = journeyMap(map);
  if (map.id === 'deep' && deps.deepDepth) {
    const creatures = manifest.actors.deepCreatures[deps.deepDepth];
    journey.encounters.forEach((encounter, index) => { encounter.creature = creatures[index] ?? encounter.creature; });
  }
  const gladiator = manifest.actors.gladiator;
  const speed = gladiator.walk.tilesPerSecond;

  let ready = false;
  let disposed = false;
  let failed = false;
  let reducedMotion = !!deps.reducedMotion;
  let look = deps.look;
  let layer: MapLayer | null = null;
  let hero: { container: Container; layers: HeroLayer[]; label: Text; shown: ReadonlySet<string> | null } | null = null;
  /** 2.0.4: the dye details, once loaded (a dyed layer is drawn undyed until then). */
  let details: DyeDetails | null = dyeDetailsNow(deps.assetBase);
  let builds = 0;
  let creature: { container: Container; sprite: Sprite; creatureId: string } | null = null;
  const waiters: Waiter[] = [];
  /** Two boxes reused every frame to compare a creature's name with the gladiator's. */
  const mine: LabelBox = { x: 0, y: 0, width: 0, height: 0 };
  const theirs: LabelBox = { x: 0, y: 0, width: 0, height: 0 };
  const effectPool: Sprite[] = [];
  const effectInfo: { effect: string; frameName: string; target: 0 | 1 }[] = [];
  const labelPool: Text[] = [];
  const labelInfo: { text: string }[] = [];
  let battleView: BattleView | null = null;
  let pets: TripPetLayer | null = null;
  const poses = routePoses(journey, speed);
  const ground = petGround(journey);
  const sides = journey.encounters.map(spot => fightSide(spot.gladiator, spot.enemy, ground));
  let trail: { x: number; y: number } | null = null;
  let lastDelta = 16;
  let last: { state: ExpeditionSceneState | null; pose: GladiatorPose | null; animation: string; frames: string[]; flip: boolean; creatureAlpha: number; positionMs: number | null; returned: boolean } =
    { state: null, pose: null, animation: '', frames: [], flip: false, creatureAlpha: 0, positionMs: null, returned: false };

  class ExpeditionScene extends P.Scene {
    constructor() { super({ key: 'expedition' }); }

    init() {
      // Game.destroy emits DESTROY (never SHUTDOWN); the host also calls dispose() directly.
      this.events.once(P.Scenes.Events.DESTROY, dispose);
      // Render textures come back empty after a WebGL context restore; repaint the baked ground.
      const repaint = () => layer?.paint();
      this.renderer.on(P.Renderer.Events.RESTORE_WEBGL, repaint);
      this.events.once(P.Scenes.Events.DESTROY, () => this.renderer.off(P.Renderer.Events.RESTORE_WEBGL, repaint));
    }

    preload() {
      // The pets atlas (weapon skins, eyes, dye boots) and the dye details only for a look that draws them (2.0.4).
      const keys = new Set([...lookAtlasKeys(manifest, [look]), 'creatures', 'effects', map.tilesAtlas, map.propsAtlas]);
      for (const key of keys) {
        const def = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${def.image}`, deps.atlasData[def.data] as object);
      }
      if (!details && drawsDye(look)) this.load.json(DYE_DETAILS, `${deps.assetBase}${gladiator.dyes.details}`);
      // Missing dye details leave the dyes undrawn; any other missing art fails the scene.
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (file.key !== DYE_DETAILS) this.fail('assets', `could not load ${file.key}`); });
    }

    create() {
      if (failed) return;
      try {
        this.cameras.main.setBackgroundColor(mapBackdrop(map.id));
        layer = createMapLayer(P, this, manifest, map);
        if (!details && this.cache.json.exists(DYE_DETAILS)) {
          details = this.cache.json.get(DYE_DETAILS) as DyeDetails;
          keepDyeDetails(deps.assetBase, details);
        }
        this.buildHero();
        this.buildWaiters();
        pets = createTripPetLayer(P, this, { manifest, atlasData: deps.atlasData, assetBase: deps.assetBase, live, hooks: deps.petHooks ?? null });
        camera.start(worldToScreen(journey.points.start.x + 0.5, journey.points.start.y + 0.5));
        ready = true;
        this.tick(true);
        deps.onReady();
      } catch (error) {
        this.fail('error', errorText(error));
      }
    }

    fail(reason: 'assets' | 'error', message: string) {
      if (failed) return;
      failed = true;
      deps.onError(reason, message);
    }

    buildHero() {
      // One sprite for every layer the gladiator wears awake or asleep (the hair sits under head gear); `showLayers` toggles them.
      // A dyed layer draws from its dyed texture; the old hero's textures are let go after the new one holds its own.
      const layers = heroSprites(this, manifest, look, details);
      const container = this.add.container(0, 0, layers.map(l => l.sprite));
      const label = this.nameLabel(look.name);
      if (hero) {
        const textures = heroTextures(hero.layers);
        hero.container.destroy(); hero.label.destroy();
        releaseHero(this, textures);
      }
      hero = { container, layers, label, shown: null };
      builds += 1;
      last = { ...last, animation: '', frames: [] };
    }

    /**
     * A new look: drawn at once when its art is here, else once its atlases (the pets atlas) and dye details have loaded, the old
     * look staying until then.
     */
    restyleHero() {
      const target = look;
      if (lookArtReady(this, manifest, target, details)) { this.buildHero(); return; }
      void loadLookArt(this, manifest, deps.atlasData, deps.assetBase, target).then(loaded => { details ??= loaded; }, () => { /* Draw what loaded. */ })
        .then(() => { if (live() && look === target) this.buildHero(); });
    }

    /**
     * Shows the sprites of the layers for `action` (the sleeping look while it sleeps) at the body frame `frame` (an eyes look shows
     * its weapon and shield behind or in front as the pose turns); the sprites are never rebuilt.
     */
    showLayers(action: string, frame: string) {
      if (!hero) return;
      const shown = visibleLayers(look, action, frame);
      if (shown === hero.shown) return;
      hero.shown = shown;
      for (const l of hero.layers) l.sprite.setVisible(shown.has(l.id));
    }

    nameLabel(text: string) {
      return this.add.text(0, 0, text, NAME_LABEL_STYLE).setOrigin(0.5, 1).setDepth(NAME_LABEL_DEPTH).setResolution(2);
    }

    /** How far above its feet the creature's idle art reaches (its highest opaque pixel over the loop), in art pixels. */
    creatureReach(atlas: string, anim: AnimationDef) {
      const frames = manifest.atlases[atlas].frames;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      let reach = 0;
      for (const name of anim.frames) {
        const frame = this.textures.getFrame(atlas, name);
        canvas.width = frame.cutWidth;
        canvas.height = frame.cutHeight;
        ctx.drawImage(frame.source.image as CanvasImageSource, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, frame.cutWidth, frame.cutHeight);
        const rgba = ctx.getImageData(0, 0, frame.cutWidth, frame.cutHeight).data;
        let top = 0;
        while (top < frame.cutHeight && !rowOpaque(rgba, top * frame.cutWidth * 4, frame.cutWidth)) top += 1;
        if (top < frame.cutHeight) reach = Math.max(reach, frames[name].anchorY - top);
      }
      return reach;
    }

    /** One idle sprite and name per encounter, at the spot where its fight puts the creature (the right-hand fighter, mirrored). */
    buildWaiters() {
      journey.encounters.forEach((spot, i) => {
        const art = manifest.actors.creatures.find(c => c.id === spot.creature);
        const key = art?.animations.idle?.se;
        const anim = key ? manifest.animations[key] : undefined;
        if (!art || !anim) return;
        const feet = worldToScreen(spot.enemy.x + 0.5, spot.enemy.y + 0.5);
        const left = spot.enemyFacing === 'sw' || spot.enemyFacing === 'nw';
        const sprite = this.add.sprite(feet.x, feet.y, art.atlas, anim.frames[0]).setScale(left ? -1 : 1, 1).setDepth(feet.y + WAITING_DEPTH).setVisible(false);
        const labelY = feet.y - this.creatureReach(art.atlas, anim) - NAME_LABEL_GAP;
        const label = this.nameLabel(art.name).setPosition(feet.x, labelY).setVisible(false);
        waiters.push({ encounter: i + 1, creatureId: art.id, sprite, anim, index: 0, label, labelY });
      });
    }

    /** Shows each creature that waits or stays at its spot, idling; the fight sprite draws every other one. */
    updateWaiters(state: ExpeditionSceneState | null, now: number) {
      for (const w of waiters) {
        const mode = state ? creatureMode(state, w.encounter) : 'gone';
        const show = mode === 'waiting' || mode === 'stays';
        if (w.sprite.visible !== show) { w.sprite.setVisible(show); w.label.setVisible(show); }
        if (!show) continue;
        const index = reducedMotion ? 0 : frameIndex(w.anim, now + w.encounter * WAITING_STAGGER_MS);
        if (index !== w.index) { w.index = index; w.sprite.setFrame(w.anim.frames[index]); }
      }
    }

    /**
     * Keeps each shown creature's name over its head, and clear of the gladiator's name: where the two would overlap
     * (a long name at a spot beside a tall creature) the creature's name moves up over the gladiator's.
     */
    placeWaiterLabels() {
      const own = hero?.label;
      for (const w of waiters) {
        if (!w.label.visible) continue;
        let y = w.labelY;
        if (own?.visible) {
          boxOf(mine, w.label, y);
          boxOf(theirs, own, own.y);
          y = clearOfLabel(mine, theirs);
        }
        if (w.label.y !== y) w.label.setY(y);
      }
    }

    update(_time: number, delta: number) {
      // A hidden tab draws nothing (Phaser keeps its loop running when only the visibility state says
      // hidden); the first frame back reads the current display time, so nothing catches up.
      if (!ready || failed || disposed || document.visibilityState === 'hidden') return;
      lastDelta = delta;
      try {
        this.tick(false);
      } catch (error) {
        this.fail('error', errorText(error));
      }
    }

    tick(snap: boolean) {
      const state = deps.state();
      last.state = state;
      const now = state?.displayNowMs ?? 0;
      layer?.update(now, reducedMotion);
      this.updateWaiters(state, now);
      const route = state?.route ?? null;
      // Reduced motion keeps a search on the spot: no steps for the camera to snap to; so does the whole-trip replay.
      const pose = route ? gladiatorPose(journey, route, speed, { wander: !reducedMotion && deps.wander?.() !== false }) : null;
      last.pose = pose;
      // Back at camp: the gladiator leaves the scene where it waited or rested, fading out.
      const returned = route?.then === 'leave';
      const presence = !route ? 0 : !returned ? 1 : reducedMotion ? 0 : Math.max(0, 1 - route.walkedMs / HERO_LEAVE_MS);
      if (returned !== last.returned) { last.returned = returned; deps.onReturned?.(returned); }
      if (!hero) return;
      hero.container.setVisible(!!pose && presence > 0).setAlpha(presence);
      hero.label.setVisible(!!pose && presence > 0).setAlpha(presence);
      const battle = state?.battle ?? null;
      const fighting = !!pose && pose.action === 'fight' && !!battle && route?.from === `encounter-${battle.encounter}`;
      const staged = battle ? this.stageBattle(battle, fighting) : this.clearBattle();
      if (pose) {
        const feet = worldToScreen(pose.x, pose.y);
        if (staged && fighting) {
          const f = staged.fighters[0];
          const name = manifest.animations[f.animation].frames[f.frame];
          this.showLayers('fight', name.replace(/^body\//, ''));
          this.setHeroFrames(f.animation, hero.layers.map(l => name.replace(/^body\//, `${l.prefix}/`)), f.flip);
          hero.container.setPosition(f.x + staged.shake.x, f.y + staged.shake.y).setDepth(f.y + f.depth / 100);
        } else {
          const action = pose.action === 'fight' ? 'idle' : pose.action;
          const dirs = gladiator.animations[action] ?? gladiator.animations.idle;
          const back = pose.facing === 'ne' || pose.facing === 'nw';
          const key = back && dirs.ne ? dirs.ne : dirs.se;
          const anim = manifest.animations[key];
          // The search cycle times its own crouch and look (expedition-path SEARCH_PATTERN); other loops run on the clock.
          const name = anim.frames[frameIndex(anim, pose.animMs ?? now)];
          this.showLayers(action, name.replace(/^body\//, ''));
          this.setHeroFrames(key, hero.layers.map(l => name.replace(/^body\//, `${l.prefix}/`)), pose.facing === 'sw' || pose.facing === 'nw');
          hero.container.setPosition(feet.x, feet.y).setDepth(feet.y);
        }
        hero.label.setText(look.name).setPosition(hero.container.x, feet.y - 46);
        // While searching, a following camera holds on the search spot instead of swaying with every step.
        if (camera.following()) camera.follow(pose.follow ? worldToScreen(pose.follow.x, pose.follow.y) : feet, snap);
      }
      this.placeWaiterLabels();
      this.drawPet(state, pose, presence, now);
      // Props fade only for a gladiator still in the scene.
      layer?.occlude(pose && presence > 0 ? worldToScreen(pose.x, pose.y) : null);
    }

    /**
     * 2.0.7: the pet that came along, a step behind on the trail (src/game/pet-trail.ts), at the side of a fight, fading with the
     * gladiator when it leaves the scene; none before the trip, once it has left, or without a pet.
     */
    drawPet(state: ExpeditionSceneState | null, pose: GladiatorPose | null, presence: number, now: number) {
      const pet = deps.pet?.() ?? null;
      const placed: PlacedPet[] = [];
      trail = null;
      if (pet && state && pose && presence > 0) {
        const poseAt = poses(pet.routeAt, !reducedMotion && deps.wander?.() !== false);
        const battle = state.battle;
        const side = battle ? sides[battle.encounter - 1] : null;
        const won = battle && battle.log.winnerId === battle.log.participants[0].id;
        const fight: TrailFight | null = battle && side ? { side, wonAtMs: won ? now - battle.elapsedMs + battle.log.durationMs : null } : null;
        const at = trailPet(poseAt, now, { lagMs: PET_LAG_MS, fight, walkable: ground, reduced: reducedMotion, tilesPerSecond: speed });
        trail = { x: at.x, y: at.y };
        const { routeAt: _route, ...look } = pet;
        placed.push({ ...look, feet: worldToScreen(at.x, at.y), facing: at.facing, action: at.action, hop: at.hop, alpha: presence });
      }
      pets?.update(placed, { reduced: reducedMotion, now, delta: lastDelta, camera: this.cameras.main });
    }

    setHeroFrames(animation: string, frames: string[], flip: boolean) {
      if (!hero) return;
      if (frames.join('|') !== last.frames.join('|')) hero.layers.forEach((l, i) => l.sprite.setFrame(frames[i]));
      if (flip !== last.flip || hero.container.scaleX !== (flip ? -1 : 1)) hero.container.setScale(flip ? -1 : 1, 1);
      last = { ...last, animation, frames, flip };
    }

    /** No battle is revealed (the display time went back before it): nothing of a fight stays drawn. */
    clearBattle() {
      if (!battleView) return null;
      battleView = null;
      creature?.container.destroy();
      creature = null;
      for (const sprite of effectPool) if (sprite.visible) sprite.setVisible(false);
      for (const text of labelPool) if (text.visible) text.setVisible(false);
      effectInfo.length = 0;
      labelInfo.length = 0;
      last.positionMs = null;
      last.creatureAlpha = 0;
      return null;
    }

    /** Stages the latest revealed battle at its encounter spot; after the result poses a beaten creature fades and a winner idles. */
    stageBattle(battle: NonNullable<ExpeditionSceneState['battle']>, fighting: boolean) {
      if (!battleView || battleView.battleId !== battle.log.battleId) {
        battleView = { battleId: battle.log.battleId, plan: planStage(battle.log, manifest), controller: createReplayController(battle.log) };
        creature?.container.destroy();
        creature = null;
      }
      const spot = journey.encounters[battle.encounter - 1];
      const { plan, controller } = battleView;
      controller.seek(battle.elapsedMs);
      last.positionMs = controller.positionMs;
      const feet = [worldToScreen(spot.gladiator.x + 0.5, spot.gladiator.y + 0.5), worldToScreen(spot.enemy.x + 0.5, spot.enemy.y + 0.5)];
      const layout: StageLayout = { width: 0, height: 0, scale: 1, backdropX: 0, backdropY: 0, feet: [feet[0], feet[1]] };
      const frame = stageAt(plan, controller.positionMs, layout, { reducedMotion });
      const shake = reducedMotion ? { x: 0, y: 0 } : frame.shake;
      // The creature: drawn while the fight and its result poses play. Then a beaten one fades out, and one that won
      // is handed to its idle sprite (updateWaiters), which stands where the fight sprite did.
      const after = battle.elapsedMs - battle.log.durationMs - REPLAY_OUTRO_MS;
      const alpha = fightCreatureAlpha(battle, reducedMotion);
      const look1 = plan.looks[1];
      if (!creature && look1.kind === 'creature') {
        const sprite = this.add.sprite(0, 0, look1.atlas, frame.fighters[1].frames[0]);
        creature = { container: this.add.container(0, 0, [sprite]), sprite, creatureId: look1.creatureId ?? '' };
      }
      if (creature) {
        const f = frame.fighters[1];
        if (creature.sprite.frame.name !== f.frames[0]) creature.sprite.setFrame(f.frames[0]);
        creature.container.setPosition(f.x + shake.x, f.y + shake.y).setScale(f.flip ? -1 : 1, 1).setDepth(f.y + f.depth / 100).setAlpha(alpha).setVisible(alpha > 0);
      }
      last.creatureAlpha = alpha;
      // Effects and damage labels only while the gladiator is at the fight.
      const effects = fighting && after <= 0 ? frame.effects : [];
      effects.forEach((e, k) => {
        const sprite = effectPool[k] ?? (effectPool[k] = this.add.sprite(0, 0, 'effects', e.frameName).setDepth(1_500_000));
        sprite.setFrame(e.frameName).setPosition(e.x + shake.x, e.y + shake.y).setFlipX(e.flip).setVisible(true);
        effectInfo[k] = { effect: e.effect, frameName: e.frameName, target: e.target };
      });
      for (let k = effects.length; k < effectPool.length; k += 1) if (effectPool[k].visible) effectPool[k].setVisible(false);
      effectInfo.length = effects.length;
      const labels = fighting ? frame.labels : [];
      labels.forEach((l, k) => {
        const text = labelPool[k] ?? (labelPool[k] = this.add.text(0, 0, '', { fontFamily: 'monospace', fontStyle: 'bold', fontSize: '10px', stroke: '#1a1423', strokeThickness: 3 })
          .setOrigin(0.5, 1).setResolution(2).setDepth(1_500_001));
        if (text.text !== l.text) text.setText(l.text);
        text.setColor(LABEL_COLORS[l.kind]).setPosition(l.x, l.y - LABEL_LIFT).setAlpha(l.alpha).setVisible(true);
        labelInfo[k] = { text: l.text };
      });
      for (let k = labels.length; k < labelPool.length; k += 1) if (labelPool[k].visible) labelPool[k].setVisible(false);
      labelInfo.length = labels.length;
      return { ...frame, shake };
    }
  }

  const scene = new ExpeditionScene();
  const live = () => ready && !disposed && !failed;
  // The camera's bridge listeners belong to this scene instance and are removed by dispose().
  const camera: MapCamera = createMapCamera(P, scene, { map, zoom: DEFAULT_ZOOM, bridge: deps.bridge, reducedMotion: () => reducedMotion, live });

  function dispose() {
    if (disposed) return;
    disposed = true;
    camera.dispose();
  }

  const handle: ExpeditionSceneHandle = {
    setReducedMotion(reduced) { reducedMotion = reduced; },
    setLook(next) {
      const changed = !sameLook({ ...next, key: '' }, { ...look, key: '' });
      look = next;
      if (changed && live()) scene.restyleHero();
    },
    dispose,
    debug() {
      const cam = live() ? scene.cameras.main : undefined;
      const pose = last.pose;
      return {
        ready, disposed, failed, reducedMotion, environment: deps.environment,
        displayNowMs: last.state?.displayNowMs ?? null,
        phase: last.state?.phase ?? null,
        following: camera.following(),
        returned: last.returned,
        camera: cam
          ? { centerX: cam.midPoint.x, centerY: cam.midPoint.y, zoom: cam.zoom, worldView: { x: cam.worldView.x, y: cam.worldView.y, width: cam.worldView.width, height: cam.worldView.height }, bounds: camera.bounds }
          : { centerX: 0, centerY: 0, zoom: 1, worldView: { x: 0, y: 0, width: 0, height: 0 }, bounds: camera.bounds },
        gladiator: hero && pose ? {
          x: pose.x, y: pose.y, action: pose.action, animation: last.animation, frames: last.frames.filter((_, i) => hero!.layers[i]?.sprite.visible), layers: hero.layers.filter(l => l.sprite.visible).map(l => l.id), sprites: hero.layers.map(l => l.id), builds, tint: { ...look.tint },
          dyes: { ...dyesDrawn(look, details) }, textures: heroTextures(hero.layers),
          facing: pose.facing, depth: hero.container.depth, screenX: hero.container.x, screenY: hero.container.y, scaleX: hero.container.scaleX,
          visible: hero.container.visible, alpha: hero.container.alpha, labelVisible: hero.label.visible, walking: pose.walking,
          labelBox: { x: hero.label.x, y: hero.label.y, width: hero.label.width, height: hero.label.height },
        } : null,
        creature: creature && battleView ? {
          id: battleView.plan.log.participants[1].id, creatureId: creature.creatureId,
          x: creature.container.x, y: creature.container.y, frame: String(creature.sprite.frame.name), depth: creature.container.depth,
          alpha: creature.container.alpha, scaleX: creature.container.scaleX, visible: creature.container.visible,
        } : null,
        waiting: waiters.map(w => ({ encounter: w.encounter, creatureId: w.creatureId, x: w.sprite.x, y: w.sprite.y, frame: String(w.sprite.frame.name), visible: w.sprite.visible, depth: w.sprite.depth, scaleX: w.sprite.scaleX,
          label: { text: w.label.text, x: w.label.x, y: w.label.y, visible: w.label.visible, width: w.label.width, height: w.label.height } })),
        battle: battleView && last.positionMs !== null ? { battleId: battleView.battleId, positionMs: last.positionMs } : null,
        effects: effectInfo.map((e, k) => ({ ...e, x: effectPool[k].x, y: effectPool[k].y, visible: effectPool[k].visible })),
        labels: labelInfo.map((l, k) => ({ ...l, x: labelPool[k].x, y: labelPool[k].y })),
        faded: layer?.faded() ?? [],
        pets: (pets?.debug().pets ?? []).map(pet => ({ ...pet, tileX: trail?.x ?? Number.NaN, tileY: trail?.y ?? Number.NaN })),
        petAtlasesFailed: pets?.debug().failed ?? [],
        petLife: pets?.debug().life ?? null,
      };
    },
    props: () => layer?.props() ?? [],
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
