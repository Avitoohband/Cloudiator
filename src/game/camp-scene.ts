// The living isometric camp. Phaser is injected (loaded lazily in the browser) so this
// module stays importable during the static build. The scene only renders public world
// state; it never decides outcomes or rewards. Arena entrants warm up in staging; a revealed
// bout (from the entrants' timelines) jogs its pair into a sparring ring and plays the
// battle log there, seeked to the display time (src/game/arena-layout.ts, battle-stage.ts).
// Tournament entrants wait in staging, fight their revealed bouts in the same rings (scheduled from
// the fight summary, the log played once it has loaded) and, once eliminated, watch from spectator
// spots outside the arena wall (src/game/tournament-camp.ts).
// Patch 1.9, Task 11: camp NPCs talk (src/game/npc-talk.ts): a click on one shows its next line in a speech bubble the page
// draws over the camp (`onTalk`), and they show a pointer and a gold ring on hover; Brutus and Livia talk too, and their
// stalls open the shops. Names and titles follow the Settings choices, with Tidy overlaps (src/game/labels.ts).
// Patch 2.0.6: some idle gladiators stroll between the campfire, the dummies and the stalls (src/game/stroll.ts).
// Patch 2.0.7: every animal in camp is somebody's pet. A pet walks beside its owner in camp (src/game/pets.ts), or, when it stayed in
// camp while its owner is out, strolls by the campfire and the tents (src/game/pet-stay.ts); at most 40 are drawn, the viewer's own
// first. A hover or a tap opens its bubble and Pet shows hearts (src/game/camp-life-scene.ts); the owl's art loads when one is drawn.
import type * as PhaserNS from 'phaser';
import type { WorldSnapshot, PublicActor, TournamentView } from '@contracts/reads';
import type { BattleLog, RevealedTimeline } from '@contracts/events';
import { campCombatPriority, createReplaySoundCursor, type CombatCue } from '../features/audio/replay-sound';
import type { ActionId, AnimationDef, AssetManifest, Direction, MapData, TilePoint } from './assets';
import { campAtlasKeys } from './assets';
import type { DyeId } from '@domain/dyes';
import { dyeWait, nextDyeEndMs } from './dye-looks';
import { craterShown } from './crater-gate';
import { serverClockSynced, serverNowMs } from './server-clock';
import { dyeDetailsNow, keepDyeDetails, loadDyeDetails, type DyeDetails } from './dye-swap';
import { drawnLayer, dyedTextureCount, releaseTextures } from './dye-textures';
import { petPose, type PetPose } from './pets';
import { petLoop, type PetLoop } from './pet-art';
import { campPets, PET_LOOK_OUT_MS, petStayPose, petStays, petWalkBack, petWalkBackPose, petWalkToward, stayingSlot, type PetWalkBack, type PetWay } from './pet-stay';
import { titleById } from '@domain/titles';
import { atlasLayer, campActorTag, layersFor, layoutCamp, spriteLayers, visibleLayers, type Placement } from './actors';
import { campCut, campNeedsHer, campRoutine } from './camp-looks';
import { onDemandAtlases, type AtlasState } from './on-demand-atlases';
import { ARENA_REVEAL_MS } from './arena-stage';
import {
  ARENA_GATE, ARENA_JOG_PACE, arenaRings, campArenaFights, fightStatus, hasArenaTimeline, updateRingSchedule, type ArenaRing, type CampFight, type FightStatus, type RingSlot, type RingSpot,
} from './arena-layout';
import { assignSpectators, campTournamentFights, campTournamentRoles, freeSeats, mergeCampFights, spectatorSpots, type CampTournamentRole, type SpectatorSpot } from './tournament-camp';
import { blockedCrowdTiles } from './crowd';
import { LABEL_BASE, NPC_CLOTH, fighterLook, planStage, stageAt, type LabelPose, type StageFrame, type StageLayout, type StagePlan } from './battle-stage';
import { NPC_ROUTINES, facingFor, npcCarriesTorch, npcLookAt, npcPostTiles, npcWalkAt, planNpcPosition, stillNpc, heldNpcTime, holdNpc, releaseNpc, NO_HOLD, type NpcHold, type NpcRoutine } from './npcs';
import { touchTalkTarget, TOUCH_REACH_CSS_PX } from './touch-target';
import { CLICK_TRAVEL_PX, clampView, panBy, stepZoom, zoomAround, type ViewState } from './camera';
import { cameraBounds, mapScreenBounds, worldToScreen, type Point, type Rect } from './iso';
import { findPath, gridFromMap, pathFrom, pathLength, pointAlong, type Grid } from './paths';
import { STROLL_PACE, STROLL_TILES_PER_SECOND, strollJoin, strollRoutine } from './stroll';
import { SLOT_MS, lightingAt, phaseBlend } from './lighting';
import { decalStamps } from './ground-decals';
import { WATER_BG } from './map-layer';
import { createWaterLayer, type WaterLayer, type WaterLayerDebug } from './water-layer';
import { bleedJoins, joinedSides, sliceColumns } from './prop-joins';
import { drawSlices, hidesActor, type PlacedImage } from './depth';
import type { ArenaFightSummary, SceneBridge } from './bridge';
import { DEFAULT_LABEL_PREFS, FADED_LABEL_ALPHA, labelScale, labelsShown as namesShown, tidyLabels, type LabelPrefs, type TidyItem } from './labels';
import { NPC_LINES, TALK_FADE_MS, TalkLines, merchantOf, talkHoldMs, type Merchant } from './npc-talk';
import { SLEEP_BODY_CENTRE, SLEEP_NAME_LIFT, createZzz, destroyZzz, drawZzz, ensureZzzTexture, zzzDebug, type ZzzSprites } from './sleep-zzz';
import { CampLifeScene, type CampLifeDebug, type DrawnPet, type PetControl } from './camp-life-scene';
import { FOX_DART, FOX_DART_FRAME_MS, foxBackAt, foxDay, foxFrame, foxSpot, foxTapArea, foxTree, type FoxFrame, type FoxSpot } from './fox';
import type { PetId } from '@domain/pets';
import { createOptionalCampLayer } from './optional-camp-layer';
import { YOU_GOLD, YOU_RING, YOU_TAG_STYLE } from './you-mark';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;
type Image = PhaserNS.GameObjects.Image;
type Container = PhaserNS.GameObjects.Container;

export type CampSceneDeps = {
  manifest: AssetManifest;
  atlasData: Record<string, unknown>;
  assetBase: string;
  world: WorldSnapshot | null;
  bridge: SceneBridge;
  /** The newly presented cue of the visible Arena ring. */
  onCombatSound?(cue: CombatCue): void;
  /** Estimated server time in ms. */
  now: () => number;
  clockSynced?: () => boolean;
  compact?: boolean;
  ambientBlocked?: boolean;
  seasonalTheme?: string | null;
  /** Patch 2.0.7: the keyboard buttons of the pets on screen, every frame (the page draws them; src/game/GameViewport.tsx). */
  onPetControls?(controls: readonly PetControl[]): void;
  /** Patch 2.0.7: the open pet bubble's frame while it changes, then null once (a separate bubble from an NPC's: one shows at a time). */
  onPetTalk?: (frame: TalkFrame | null) => void;
  /** Patch 2.0.7 Task 13: a tap on the fox's tail (the page decides what it does: `createFoxFinder` in src/game/fox.ts). */
  onFoxTap?(): void;
  /** Its keyboard button's place every frame while the tail is out on screen (canvas CSS px, the tap area's centre and side), else null. */
  onFoxControl?(control: FoxControl | null): void;
  /** Gladiator to centre on when the first world arrives (the owner); the arena otherwise. */
  focusId?: () => string | null;
  reducedMotion?: boolean;
  /** When names and titles show (the Settings choices); When zoomed in for both when absent. */
  labels?: LabelPrefs;
  /** Hears the talking NPC's bubble each frame while one talks, then null once (Task 11; the page draws the bubble). */
  onTalk?: (frame: TalkFrame | null) => void;
  onReady: () => void;
  onError: (reason: 'assets' | 'error', message: string) => void;
};

/**
 * The line an NPC is saying, and where to draw it this frame (canvas-relative CSS px): its x, the top of its name (or its
 * head when no name shows) and its feet. `seq` counts the lines said, so a repeated line is still a new one.
 */
export type TalkFrame = {
  seq: number; npcId: string; name: string; line: string; index: number; count: number;
  /** Patch 2.0.2: the merchant this NPC is (its bubble gets a Shop button and stays until dismissed), else null. */
  merchant: Merchant | null;
  x: number; top: number; feet: number; visible: boolean; fading: boolean;
  /**
   * Patch 2.0.7: a player's pet in camp, not an NPC (its `npcId` is `pet:<owner id>`, its name and line empty: the page fills in the
   * pet's own words). `own` is the viewer's own pet (no Report), `petted` while its reaction runs.
   */
  pet?: { gladiatorId: string; pet: PetId; ownerName: string; own: boolean; petted: boolean };
};

/** Task 13: where the fox's keyboard button goes (canvas CSS px): the tap area's centre and its side. */
export type FoxControl = { x: number; y: number; size: number };
/** The speech bubble's talker id while the fox's words show (no NPC view has it). */
const FOX_TALK = 'fox';

export type CampSceneHandle = {
  setWorld(world: WorldSnapshot): void;
  /** Revealed timelines of Arena entrants by activity id; only stages revealed by the display time are used. */
  setTimelines(timelines: ReadonlyMap<string, RevealedTimeline>): void;
  /** Public tournament views by id, for the entrants' waiting, fighting and spectating roles. */
  setTournaments(views: ReadonlyMap<string, TournamentView>): void;
  /**
   * The ring windows of the fights the camp shows now, by battle id: the host loads a tournament bout's log only while
   * its window is current or about to start (Task 19 live-camp gate). Empty until the scene has run.
   */
  ringSchedule(): ReadonlyMap<string, RingSlot>;
  setReducedMotion(reduced: boolean): void;
  /** The Settings choices for names and titles, applied at once. */
  setLabelPrefs(prefs: LabelPrefs): void;
  setSeasonalTheme(theme: string | null): void;
  setCompact(compact: boolean): void;
  setAmbientBlocked(blocked: boolean): void;
  /** Patch 2.0.7: keyboard focus on a pet's button (its ring, and its bubble opens and stays unless `open` is false), null when it leaves. */
  focusPet(gladiatorId: string | null, open?: boolean): void;
  /** Pet: hearts and the pet's reaction for 2 s, only on this screen (nothing is sent). */
  petPet(gladiatorId: string): void;
  /** A click on a pet's button (Enter, Space): its bubble opens, or says its next line. */
  tapPet(gladiatorId: string): void;
  /** The pointer or the keyboard is on the open pet bubble: it stays open. */
  holdPet(held: boolean): void;
  /** Task 13: a find is on its way, so the fox's tail stays out (true) until its answer (false). */
  holdFox(held: boolean): void;
  /** The fox darts away (its tail pulls back and stays in at least 20 s), saying `words` in the speech bubble when it was found. */
  dartFox(words: string | null): void;
  /** Keyboard focus on the fox's button: its tail stays out with a ring under it. */
  focusFox(focused: boolean): void;
  /** Closes the speech bubble or a pet's (Escape); true when one was open. */
  endTalk(): boolean;
  /** Drop the combat sampling position when a scene covers camp. */
  resetCombatSound(): void;
  /** Removes the scene's bridge listeners. Idempotent; also runs when the game destroys the scene. */
  dispose(): void;
  debug(): CampDebugState;
  props(): PropDebug[];
  /** Centre the camera on a tile (fixture tests and evidence captures). */
  centerOn(x: number, y: number, zoom?: number): void;
  /** Canvas-relative CSS pixel position of an actor's body, or null when it is not placed. */
  screenOf(id: string): Point | null;
  /** The layers an actor is drawn with and the texture each one is on (fixture tests); null when it is not placed. */
  actorLayers(id: string): { id: string; texture: string }[] | null;
  /** 2.0.4: the generated dyed textures the game holds now (one per dyed layer and color; the phone memory check). */
  dyeTextureCount(): number;
};

export type CampDebugActor = {
  id: string; kind: 'player' | 'npc' | 'arena-npc'; name: string; x: number; y: number;
  zone: string | null; location: string | null; action: string; frame: string;
  /** The layers drawn now (visible sprites); `sprites` counts every sprite it has, shown or not. */
  layers: string[]; sprites: number; tint: { skin: number; cloth: number; hair: number } | null;
  /** 2.0.4: the dye colors drawn now, by atlas layer (empty before the dye details load, and for anyone undyed). */
  dyes: Record<string, DyeId>;
  visible: boolean; depth: number; walking: boolean;
  /** Mirrored to face south-west (or west in a ring). */
  flip: boolean;
  /** The always-visible tag over an NPC fallback opponent ("NPC"), a newcomer ("NEW") or a tournament champion ("Champion"), else null. */
  marker: string | null;
  /** World-space boxes of the nameplate and NPC tag drawn over the actor now. */
  plates: Rect[];
  /** The worn title over the name (patch 1.7): its words, whether it is drawn now and its world-space box; null for none. */
  title: { text: string; visible: boolean; box: Rect } | null;
  /** An ambient NPC's art now (the wall patrols wear the night watch's in the evening), else null. */
  look: string | null;
  /** The name over the head as drawn now: its opacity (Tidy fades names behind to 0.3) and scale; null while it is hidden. */
  nameplate: { alpha: number; scale: number } | null;
  /** A stroller's stops, the first where its slot's walk starts (2.0.6); null for everyone else. */
  stroll: readonly TilePoint[] | null;
  /** The light of the torch an NPC carries, where and how bright it is drawn now (patch 1.5.1's night watch), else null. */
  torch: { x: number; y: number; alpha: number } | null;
  /** Task 11b: the "ZzZ" letters drawn over a sleeper now, as world-space boxes with their opacity (empty when none). */
  zzz: { glyph: string; x: number; y: number; width: number; height: number; alpha: number }[];
  /** The world-space box a click or hover on the actor answers in (a sleeper's covers its whole lying body). */
  hit: Rect;
};
export type CampDebugState = {
  ready: boolean;
  disposed: boolean;
  failed: boolean;
  reducedMotion: boolean;
  players: number;
  ambientNpcs: number;
  away: number;
  camera: { centerX: number; centerY: number; zoom: number; worldView: Rect; bounds: Rect };
  actors: CampDebugActor[];
  /**
   * Cosmetic companions actually drawn, with no labels or authority (2.0.7: their buttons and bubble are camp life's), each with its owner,
   * kind, coat, art and whether it stays in camp while its owner is out.
   */
  pets: (PetPose & { ownerId: string; pet: PetId; coat: string | null; stays: boolean; atlas: string; frame: string; visible: boolean })[];
  campLife: CampLifeDebug;
  /**
   * Task 13: the fox's tail today: its tree, the frame drawn (null while in), its image box and tap area (world px), the tap area on the
   * canvas (CSS px), whether it answers a tap now, and the dart, hold and keyboard focus. Null before the scene builds it.
   */
  fox: { tree: string; frame: string | null; tail: Rect; area: Rect; screenArea: Rect; shown: boolean; darting: boolean; held: boolean; focused: boolean; depth: number } | null;
  seasonal: { theme: string | null; visible: string[] };
  /** The moving water under the island (2.0.6): what it draws now and at which depths. */
  water: WaterLayerDebug | null;
  selected: string | null;
  following: string | null;
  faded: string[];
  /** Each cot's blanket (Meadow, 2.0.4): shown over a sleeper's legs only, at the sleeper's depth + 0.5. */
  covers: { id: string; visible: boolean; depth: number }[];
  /** Tiles nobody stands on: where a stall roof, the Arena wall or a tree would hide a gladiator (2.0.3 camp crowd fix). */
  blocked: string[];
  /** What the scene actually applied this frame. */
  lighting: { overlayColor: number; overlayAlpha: number; torchAlpha: number };
  /** Revealed bouts the camp knows, with their ring window and what each shows now. */
  arena: {
    fights: CampDebugFight[];
    effects: { effect: string; battleId: string; target: 0 | 1 }[];
    /** Damage labels drawn now, with their world-space boxes. */
    labels: { text: string; battleId: string; target: 0 | 1; box: Rect }[];
    /** Battles whose stage plan the scene keeps. */
    plans: string[];
  };
  /** Tournament entrants' roles in camp, the champion and who stands at a spectator spot. */
  tournament: { roles: Record<string, CampTournamentRole['role']>; champion: string | null; spectators: string[] };
  /** The Settings choices for names and titles the scene applies. */
  labels: LabelPrefs;
  /** The NPC talking now: its line, which of its four, and whether the bubble is fading out. */
  talk: { npcId: string; index: number; line: string; fading: boolean } | null;
  /** The actor under the pointer (its name is drawn full and on top), and the NPC whose gold hover ring shows. */
  hover: string | null;
  hoverRing: string | null;
  /** The gold ring under the selected or followed actor while it shows: its centre in world space, else null. */
  ring: { x: number; y: number } | null;
  /** The "You" mark (2.0.6 Task 16) while it shows: whose, its ring's centre in world space, the tag's text and the alpha both are drawn at. */
  mark: { id: string; ring: { x: number; y: number }; text: string; alpha: number } | null;
};
export type CampDebugFight = {
  battleId: string; ring: number; status: FightStatus; positionMs: number; fighters: [string | null, string | null];
  boutStartMs: number; boutEndsAtMs: number; enterAtMs: number; fightStartMs: number; leaveAtMs: number; npc: string | null;
  /** Whether its battle log has loaded (a tournament bout is staged from its fight summary before that). */
  logged: boolean;
};
export type PropDebug = { id: string; frame: string; x: number; y: number; occludes: boolean; slices: { left: number; width: number; depth: number }[]; alpha: number };

const FADED_ALPHA = 0.45;
/** Names and titles draw over the evening tint and the torch glows; a faded name under a full one, a hovered one on top. */
const NAME_DEPTH = 2_000_002;
const NAME_DEPTH_FADED = 2_000_001.5;
const NAME_DEPTH_HOVER = 2_000_002.5;
/** Wheel delta (CSS px) per zoom step: one mouse notch, or a short trackpad swipe. */
const WHEEL_STEP = 100;
/** CSS px per wheel line (deltaMode 1), so a three-line notch makes one step. */
const WHEEL_LINE = 40;
/** A pause this long ends a wheel gesture; leftover delta does not carry into the next one. */
const WHEEL_IDLE_MS = 250;
/** Pointer travel (CSS px) before a press becomes a drag: the shell's camp-click travel too (13.7 review). */
const DRAG_THRESHOLD = CLICK_TRAVEL_PX;
const LABEL_COLORS: Record<LabelPose['kind'], string> = { damage: '#ffffff', critical: '#ffe48f', guard: '#8edcf4', miss: '#d4d4d8', heal: '#7dffa8' };
/**
 * Nameplates sit this far over the feet, and an NPC tag this far when its nameplate shows too (art px). A sleeper's name sits
 * SLEEP_NAME_LIFT over its feet instead, just over the "ZzZ" rising from its head (src/game/sleep-zzz.ts, Task 11b).
 */
const PLATE_LIFT = 46;
const TAG_LIFT = 58;
/** The "You" mark (2.0.6 Task 16): how long it shows (real time), and how much of that it fades over (nothing fades under reduced motion). */
const MARK_MS = 5000;
const MARK_FADE_MS = 700;
/**
 * An actor's click and hover box, in Phaser's container hit coordinates (its display origin, half the 26 x 46 size, is added):
 * standing, 13 px left and right of the feet and 46 px up; lying asleep along its bed (Task 11b), the whole body, head to feet,
 * from 14 px behind the feet to 33 px ahead and from 17 px over them to 10 px under (the sleep frames reach x -13 to 32 and
 * y -16 to 9 from the feet). A sw-facing actor is mirrored, and its hit test with it.
 */
const STAND_HIT = { x: 0, y: -23, width: 26, height: 46 };
const SLEEP_HIT = { x: -1, y: 6, width: 48, height: 27 };
const HIT_ORIGIN = { x: 13, y: 23 };
/** 2.0.7 Task 13: the same boxes relative to the feet (world px), lying either way, for what must keep clear of people (the fox's tail). */
export const ACTOR_BOXES: { stand: Rect; sleep: Rect[] } = {
  stand: { x: STAND_HIT.x - HIT_ORIGIN.x, y: STAND_HIT.y - HIT_ORIGIN.y, width: STAND_HIT.width, height: STAND_HIT.height },
  sleep: [1, -1].map(side => {
    const left = SLEEP_HIT.x - HIT_ORIGIN.x;
    return { x: side > 0 ? left : -(left + SLEEP_HIT.width), y: SLEEP_HIT.y - HIT_ORIGIN.y, width: SLEEP_HIT.width, height: SLEEP_HIT.height };
  }),
};
/** The title's own lettering: one size under the name (patch 1.7). */
const TITLE_STYLE = { fontFamily: 'monospace', fontSize: '9px', fontStyle: 'italic', color: '#f2c66b', stroke: '#1a1423', strokeThickness: 3 };
/** Fight damage labels keep this gap over their target's nameplate or NPC tag. */
const LABEL_GAP = 3;
/** Arena fights are re-derived this often (display ms), and whenever new data arrives. */
const ARENA_REFRESH_MS = 1000;
/**
 * A night-watch torch's light (patch 1.5.1): its radius in tiles, and where the flame is from the feet (art px; the torch is in
 * the near hand, screen-left of the body facing se or nw, screen-right facing sw or ne).
 */
const HAND_TORCH = { radius: 3, x: 4, y: 28 };
/** The torch glow texture's size (px); a light of radius r tiles is drawn r * 64 px wide and r * 32 px tall. */
const GLOW_PX = 128;

type Pose = { x: number; y: number; depth: number; flip: boolean; body: string };
type ActorView = {
  id: string;
  kind: 'player' | 'npc' | 'arena-npc';
  name: string;
  container: Container;
  /** Each layer's id, the atlas layer its frames are named by (an eyes copy draws its atlas layer's frames) and its sprite. */
  layers: { id: string; prefix: string; sprite: Sprite }[];
  look: string;
  /** The layers shown now (`visibleLayers`, the same set object while nothing changes), so the sprites are toggled once. */
  shown?: ReadonlySet<string> | null;
  label: PhaserNS.GameObjects.Text;
  /** The worn title (a known id's name) in gold over the name, or null; players only. */
  titleLabel?: PhaserNS.GameObjects.Text | null;
  x: number;
  y: number;
  action: string;
  facing: Direction;
  offsetMs: number;
  /** `pace` multiplies the manifest walk speed and the walk loop's frame rate (3 for a jog into an Arena ring). */
  walk: { path: TilePoint[]; startedAt: number; then: { action: ActionId; facing: Direction }; remove?: boolean; pace: number } | null;
  placement: Placement | null;
  location: string | null;
  /**
   * A stroller's walk (2.0.6): its placement's stops and the round built from them, once. It is on the walk from `joinAtMs` on,
   * once it has walked to it (`v.walk`); until then it waits at the stop where the two meet (`strollJoin`).
   */
  stroll?: { stops: readonly TilePoint[]; routine: NpcRoutine; joinAtMs: number } | null;
  npcRoutine?: NpcRoutine;
  /** A merchant stands still while its shop bubble is open (the round's time is held). */
  npcHold: NpcHold;
  npcAnimations?: AssetManifest['actors']['npcs'][number]['animations'];
  /** The NPC art it wears now (`npcLookAt`). */
  npcLook?: string;
  /** The light of the torch it carries in the evening (a night-watch patrol), hidden otherwise. */
  torch?: Image | null;
  /** Its torch's flicker phase, fixed per NPC so the two patrols' lights never flicker in step. */
  torchSeed?: number;
  frame: string;
  flip: boolean | null;
  depth: number;
  /** Public activity and slot start (arena entrants warm up until minute 60). */
  activityId?: string | null;
  startsAtMs?: number | null;
  /** The ring side and spot this view stands on while its revealed bout is on. */
  arena?: { key: string; battleId: string; spot: RingSpot } | null;
  /** A fight pose from the battle log, drawn instead of the routine frame. */
  pose?: Pose | null;
  /** NPC fallback opponents carry a small always-visible "NPC" tag; a tournament champion a "Champion" tag; a newcomer a "NEW" tag. */
  marker?: PhaserNS.GameObjects.Text;
  /** The spectator spot an eliminated tournament entrant stands at. */
  spectator?: SpectatorSpot | null;
  /** Lying asleep at its station (Task 11b): its name sits over the ZzZ, and its click box covers the lying body. */
  sleeping?: boolean;
  /** The "ZzZ" over it while it sleeps, made the first time it sleeps in view. */
  zzz?: ZzzSprites | null;
};

type PropGroup = Omit<PlacedImage, 'slices'> & {
  id: string;
  atlas: string;
  frame: string;
  x: number;
  y: number;
  occludes: boolean;
  /** The prop's layer: only an object-layer prop can stand in front of someone (a foreground one covers everyone). */
  layer: MapData['props'][number]['layer'];
  images: Image[];
  /** Absolute screen ranges and sort depths of the drawn slices, plus their anchor-relative ranges. */
  slices: { x0: number; x1: number; depth: number; left: number; width: number }[];
};

/** The frame of a pet's loop at `t` (ms), on its frames' own times (the owl blinks 900/140/700/900 ms). */
function loopFrame(loop: PetLoop, t: number): number {
  return frameIndex({ atlas: loop.atlas, frames: loop.frames, durationsMs: loop.durationsMs, loop: true }, t);
}

function frameIndex(anim: AnimationDef, t: number): number {
  const total = anim.durationsMs.reduce((s, d) => s + d, 0);
  let local = anim.loop ? ((t % total) + total) % total : Math.min(Math.max(0, t), total - 1);
  for (let i = 0; i < anim.durationsMs.length; i += 1) {
    if (local < anim.durationsMs[i]) return i;
    local -= anim.durationsMs[i];
  }
  return anim.frames.length - 1;
}

const NO_DYES: Readonly<Record<string, DyeId>> = Object.freeze({});
/** The loader key of the dye details (2.0.4). */
const DYE_DETAILS = 'dye-details';
/**
 * Everything that draws a player: layers (equipment, body, hair style), colours and (2.0.4) the dyes drawn, so a new chosen look,
 * a dye's end or the dye details' arrival restyles it (tested in camp.spec). `dyes` are the dyes drawn: none before the details load.
 */
const lookKey = (p: Placement, dyes: Readonly<Record<string, DyeId>>) => `${p.routine.layers.join('+')}|${p.routine.sleepLayers.join('+')}|${p.routine.tint.skin}|${p.routine.tint.cloth}|${p.routine.tint.hair}|${
  Object.entries(dyes).map(([layer, color]) => `${layer}:${color}`).sort().join('+')}`;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createCampScene(P: Phaser, deps: CampSceneDeps): { scene: PhaserNS.Scene; handle: CampSceneHandle } {
  const { manifest } = deps;
  const map = manifest.maps.find(m => m.id === 'camp') as MapData;
  const grid: Grid = gridFromMap(map);
  const tileBounds = mapScreenBounds(map.width, map.height);
  const bounds: Rect = cameraBounds(map.width, map.height);
  const gladiator = manifest.actors.gladiator;
  const walkTilesPerSecond = gladiator.walk.tilesPerSecond;
  const WALK_SPEED = walkTilesPerSecond / 1000; // tiles per ms
  /** 2.0.4: the dye details (the palette swap's per-pixel exceptions), once loaded; a dyed layer is drawn undyed until then. */
  let dyeDetails: DyeDetails | null = dyeDetailsNow(deps.assetBase);
  let dyeDetailsLoading = false;
  /** When the camp plans its looks again: the next end of a placed gladiator's dye (checked at least hourly); Infinity with none. */
  let relookAt = Infinity;
  /** The dyes a routine draws now: none before the details load. */
  const drawnDyes = (p: Placement) => (dyeDetails ? p.routine.dyes : NO_DYES);
  const lookKeyOf = (p: Placement) => lookKey(p, drawnDyes(p));
  /** The placed gladiators whose looks may carry a dye (a Ludus Nimbus bot wears no extras). */
  const dyeLooks = (actors: readonly PublicActor[]) => actors.filter(a => !a.resting && a.botTeam !== 'ludus-nimbus').map(a => a.looks);
  const stations = map.zones.flatMap(z => z.stations);
  const gateStation = stations.find(s => s.kind === 'gate');
  if (!gateStation) throw new Error('camp map has no gate station');
  const GATE: TilePoint = { x: gateStation.x, y: gateStation.y };
  const reserved = npcPostTiles();
  // 2.0.3 camp crowd fix: tiles where a stall roof, the Arena wall or a tree would hide a gladiator (set once the props are built).
  let blocked = new Set<string>();

  let ready = false;
  let disposed = false;
  const combatSound = deps.onCombatSound && createReplaySoundCursor(deps.onCombatSound);
  const resetCombatSound = () => { combatSound?.sample(null, 0); };
  let failed = false;
  let reducedMotion = !!deps.reducedMotion;
  let world = deps.world;
  let worldApplied = false;
  let awayCount = 0;
  let selected: string | null = null;
  let following: string | null = null;
  let placements = new Map<string, Placement>();
  const views = new Map<string, ActorView>();
  /**
   * The pets drawn, by owner id, each as last drawn (`stays`: it was left in camp, not beside its owner). 2.0.9: one that was beside its
   * owner and now stays walks back (`walk`, planned on `walk.routine`), and one that stayed and whose owner is back walks to it
   * (`catching`: when it was last stepped, and its way).
   */
  const pets = new Map<string, { sprite: Sprite; pose: PetPose; pet: PetId; coat: string | null; stays: boolean;
    walk: (PetWalkBack & { routine: NpcRoutine }) | null; catching: { atMs: number; way: PetWay } | null }>();
  /** The pets drawn this frame, handed to camp life for their buttons, bubble and hearts (reused, never reallocated). */
  const drawnPets: DrawnPet[] = [];
  /** The rounds of the pets staying in camp while their owners are out, by owner id, and the owners and slots they were planned for. */
  let stays = new Map<string, NpcRoutine>();
  let staysKey = '';
  /**
   * Atlases outside the bootstrap, each fetched once the first time something drawn needs it (`onDemandAtlasReady`): the owl's
   * (2.0.7, R3), whose pets are not drawn until it is in, and (2.0.8) her sheet, whose arrival redraws the women in armor, drawn in
   * the shared cut until then. One that failed stays failed for the visit (ruling R5: she keeps the shared cut).
   */
  const herAtlas = gladiator.her.atlas;
  const onDemand = onDemandAtlases({
    exists: key => scene.textures.exists(key),
    fetch: (key, settle) => {
      const atlas = manifest.atlases[key];
      if (!atlas) return false;
      const image = new window.Image();
      image.onload = () => {
        if (!live()) { settle(null); return; }
        settle(scene.textures.exists(key) || !!scene.textures.addAtlas(key, image, deps.atlasData[atlas.data] as object));
      };
      image.onerror = () => { settle(false); };
      image.src = `${deps.assetBase}${atlas.image}`;
      return true;
    },
    arrived: key => { if (key === herAtlas && live()) scene.relook(deps.now()); },
  });
  let campLife: CampLifeScene | null = null;
  /**
   * Task 13: the fox's tail behind today's tree (src/game/fox.ts): the day it was placed for, its spot, image and focus ring, the frame
   * drawn and in which light, the dart (begun at real time `dartAt`; in until display time `backAt`), and what holds it out.
   */
  const foxTrees = manifest.campLife.foxTrees ?? [];
  let fox: { day: number; spot: FoxSpot; image: Image; ring: PhaserNS.GameObjects.Ellipse; frame: string | null; dartAt: number | null; backAt: number;
    held: boolean; focused: boolean; shown: boolean } | null = null;
  const foxControl: FoxControl = { x: 0, y: 0, size: 0 };
  let compact = !!deps.compact;
  let ambientBlocked = !!deps.ambientBlocked;
  let seasonalTheme = deps.seasonalTheme ?? null;
  let shownTheme: string | null = null;
  let seasonalProps: { group: PropGroup; atlas: string }[] = [];
  const ambientOptions = { compact, reduced: reducedMotion, synced: false, blocked: ambientBlocked,
    pointer: null as Point | null, now: 0, elapsed: 0, delta: 0 };
  const actorBounds = { x: 0, y: 0, width: 0, height: 0 };
  const animatedProps: { image: Image; anim: AnimationDef; index: number }[] = [];
  const propsAtlas = manifest.atlases[map.propsAtlas];
  const joins = joinedSides(map.props, propsAtlas.frames);
  const propGroups: PropGroup[] = [];
  /**
   * The prop behind a clock (the crater, src/game/crater-gate.ts): built hidden, and among `propGroups` (and so drawn, clicked
   * and counted as scenery) only while the server's clock says it shows.
   */
  let gated: PropGroup | null = null;
  const faded = new Set<PropGroup>();
  const alphaMasks = new Map<string, { width: number; alpha: Uint8Array }>();
  const lights: { image: Image; seed: number }[] = [];
  let lastLight = { color: -1, alpha: -1, torch: -1 };
  let view: ViewState = { centerX: 0, centerY: tileBounds.height / 2, zoom: 1, viewWidth: 800, viewHeight: 600 };
  let overlay: PhaserNS.GameObjects.Rectangle | null = null;
  /** The moving water under the island (2.0.6), made in create(). */
  let water: WaterLayer | null = null;
  let ring: PhaserNS.GameObjects.Ellipse | null = null;
  let ringDepth = NaN;
  /** The "You" mark on the viewer's own gladiator: a gold ring at its feet and a "You" tag over its name plate, for MARK_MS of real time. */
  let mark: { id: string; startedAt: number } | null = null;
  let markRing: PhaserNS.GameObjects.Ellipse | null = null;
  let markTag: PhaserNS.GameObjects.Text | null = null;
  let markDepth = NaN;
  // Task 11: the Settings choices for names and titles, the actor under the pointer and the gold ring under a hovered NPC,
  // and the NPC talking now (its line, when it began on the display clock, and how long it holds).
  let labelPrefs: LabelPrefs = deps.labels ?? DEFAULT_LABEL_PREFS;
  /** The actor Phaser has the pointer over (its pointerover and pointerout), and whether the pointer is on the canvas at all. */
  let overId: string | null = null;
  let pointerInGame = true;
  /** Whether the pointer is hit-tested every frame (while it rests on an actor, who may walk away from under it). */
  let pollingHover = false;
  let hoverRing: PhaserNS.GameObjects.Ellipse | null = null;
  const talkLines = new TalkLines();
  let talk: { id: string; npcId: string; name: string; index: number; line: string; at: number; holdMs: number; seq: number } | null = null;
  let talkSeq = 0;
  /** A press this frame that an NPC answered, so the scene's own pointer-up leaves its bubble open. */
  let talkClicked = false;
  // Tidy's reused scratch (no per-frame allocation): the names shown this frame, their views, the answers and the order.
  const tidyPool: TidyItem[] = [];
  const tidyItems: TidyItem[] = [];
  const tidyViews: ActorView[] = [];
  const tidyFaded: boolean[] = [];
  const tidyOrder: number[] = [];
  let groundChunks: { rt: PhaserNS.GameObjects.RenderTexture; left: number; top: number; tiles: { frame: string; left: number; top: number }[]; decals: { frame: string; left: number; top: number }[] }[] = [];
  /** Each cot's blanket (Meadow, 2.0.4), by the cot's head tile `x,y`; one shows over a sleeper's legs while it lies on that tile. */
  const covers = new Map<string, { id: string; image: Image; sleeperDepth: number | null }>();
  // Arena: revealed bouts of the entrants in camp, their ring windows and what is drawn for them.
  const rings: ArenaRing[] = arenaRings(map);
  let timelines: ReadonlyMap<string, RevealedTimeline> = new Map();
  let arenaDirty = true;
  let arenaComputedAt = -Infinity;
  let fights: CampFight[] = [];
  let fightsKey = '';
  let schedule = new Map<string, RingSlot>();
  const plans = new Map<string, StagePlan>();
  const npcFighters = new Map<string, ActorView>();
  const effectPool: Sprite[] = [];
  const labelPool: PhaserNS.GameObjects.Text[] = [];
  // What the rings drew last frame, in reused arrays (no per-frame allocation), for debug() to report on demand.
  const drawnIds: string[] = [];
  const drawnFrames: StageFrame[] = [];
  let drawnCount = 0;
  const labelBattle: string[] = [];
  const labelTarget: (0 | 1)[] = [];
  let labelsShown = 0;
  // The Arena ring fights last told to the UI (never tournament bouts), and their statuses.
  let emittedIds: string[] = [];
  let emittedStatus: FightStatus[] = [];
  // Bouts whose ring window has ended, this frame.
  const finished = new Set<string>();
  // Fighters whose bout the rings have not finished playing (queued, jogging in or fighting), this frame.
  const unfinished = new Set<string>();
  // Tournaments: entrants' views, the bouts among the fights above, roles and spectator spots outside the wall.
  let tournaments: ReadonlyMap<string, TournamentView> = new Map();
  let tournamentBattles = new Set<string>();
  let tournamentRoles = new Map<string, CampTournamentRole>();
  let seats = new Map<string, SpectatorSpot>();
  let spots = spectatorSpots(map, reserved);

  class CampScene extends P.Scene {
    constructor() { super({ key: 'camp' }); }

    init() {
      // Game.destroy emits DESTROY (never SHUTDOWN); the host also calls dispose() directly.
      this.events.once(P.Scenes.Events.DESTROY, dispose);
      if (combatSound) {
        document.addEventListener('visibilitychange', resetCombatSound);
        window.addEventListener('blur', resetCombatSound);
      }
      // After a WebGL context restore render textures come back empty and atlases as loaded; repaint the baked ground and the props' joins.
      const repaint = () => { this.paintGround(); bleedJoins(this, propsAtlas, joins); seasonal.restore(); };
      this.renderer.on(P.Renderer.Events.RESTORE_WEBGL, repaint);
      this.events.once(P.Scenes.Events.DESTROY, () => this.renderer.off(P.Renderer.Events.RESTORE_WEBGL, repaint));
    }

    preload() {
      const keys = campAtlasKeys(manifest, map);
      for (const key of keys) {
        const def = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${def.image}`, deps.atlasData[def.data] as object);
      }
      // 2.0.4: the dye details only when someone in the camp wears a running dye (a later dye loads them then).
      if (!dyeDetails && world && nextDyeEndMs(dyeLooks(world.actors), deps.now()) !== null) this.load.json(DYE_DETAILS, `${deps.assetBase}${gladiator.dyes.details}`);
      // Missing dye details leave the dyes undrawn; any other missing art fails the camp.
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (file.key !== DYE_DETAILS) deps.onError('assets', `Could not load ${file.key}`); });
    }

    create() {
      try {
        // The water around the island (the Meadow, 2.0.4): what shows past the baked ground at every zoom.
        this.cameras.main.setBackgroundColor(WATER_BG);
        if (map.id === 'camp') water = createWaterLayer(P, this, manifest, map);
        this.buildGround();
        bleedJoins(this, propsAtlas, joins);
        this.buildProps();
        this.blockHiddenTiles();
        this.buildLights();
        ensureZzzTexture(this, manifest.palette);
        if (!dyeDetails && this.cache.json.exists(DYE_DETAILS)) {
          dyeDetails = this.cache.json.get(DYE_DETAILS) as DyeDetails;
          keepDyeDetails(deps.assetBase, dyeDetails);
        }
        // Large enough to cover the view at minimum zoom wherever the clamped camera sits.
        overlay = this.add.rectangle(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, bounds.width + 8000, bounds.height + 8000, 0xffffff, 0).setDepth(2_000_000);
        ring = this.add.ellipse(0, 0, 30, 14).setStrokeStyle(2, 0xffe48f).setVisible(false);
        hoverRing = this.add.ellipse(0, 0, 32, 12).setStrokeStyle(2, 0xf2c66b).setAlpha(0.95).setVisible(false);
        markRing = this.add.ellipse(0, 0, YOU_RING.width, YOU_RING.height).setStrokeStyle(YOU_RING.line, YOU_GOLD).setVisible(false);
        markTag = this.add.text(0, 0, 'You', YOU_TAG_STYLE)
          .setOrigin(0.5, 1).setDepth(2_000_003).setResolution(2).setVisible(false);
        this.buildNpcs();
        campLife = new CampLifeScene(this, manifest, {
          onControls: controls => deps.onPetControls?.(controls),
          onTalk: frame => deps.onPetTalk?.(frame),
          // One bubble at a time: a pet's closes an NPC's; a pet under the pointer does not open one while an NPC talks.
          onOpen: () => { endTalk(); },
          talking: () => talk !== null,
        });
        this.setupInput();
        this.scale.on(P.Scale.Events.RESIZE, () => this.syncCamera());
        const spawn = worldToScreen(map.arena!.centre[0], map.arena!.centre[1] + 4);
        view = { ...view, centerX: spawn.x, centerY: spawn.y };
        this.syncCamera();
        ready = true;
        if (world) this.applyWorld(world);
        deps.onReady();
        seasonal.select(seasonalTheme);
      } catch (error) {
        this.fail(error);
      }
    }

    fail(error: unknown) {
      if (failed) return;
      failed = true;
      deps.onError('error', errorText(error));
    }

    /** Ground tiles and decals never change, so they are baked into four render textures instead of 2,116 images (the chunks span every decal too). */
    buildGround() {
      const frames = manifest.atlases[map.tilesAtlas].frames;
      const tiles: { frame: string; left: number; top: number; w: number; h: number }[] = [];
      let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
      for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
        const frame = map.groundFrames[map.ground[y * map.width + x]];
        const f = frames[frame];
        const s = worldToScreen(x, y);
        const t = { frame, left: s.x - f.anchorX, top: s.y - f.anchorY, w: f.w, h: f.h };
        tiles.push(t);
        minX = Math.min(minX, t.left); minY = Math.min(minY, t.top);
        maxX = Math.max(maxX, t.left + t.w); maxY = Math.max(maxY, t.top + t.h);
      }
      const decals = decalStamps(map, manifest.atlases[map.propsAtlas].frames);
      for (const d of decals) {
        minX = Math.min(minX, d.left); minY = Math.min(minY, d.top);
        maxX = Math.max(maxX, d.left + d.w); maxY = Math.max(maxY, d.top + d.h);
      }
      const chunkW = Math.ceil((maxX - minX) / 2);
      const chunkH = Math.ceil((maxY - minY) / 2);
      groundChunks = [];
      for (let cy = 0; cy < 2; cy += 1) for (let cx = 0; cx < 2; cx += 1) {
        const left = minX + cx * chunkW;
        const top = minY + cy * chunkH;
        const rt = this.add.renderTexture(left, top, chunkW, chunkH).setOrigin(0, 0).setDepth(-10_000_000);
        const inside = tiles.filter(t => t.left < left + chunkW && t.left + t.w > left && t.top < top + chunkH && t.top + t.h > top);
        const overlaps = <T extends { left: number; top: number; w: number; h: number }>(t: T) => t.left < left + chunkW && t.left + t.w > left && t.top < top + chunkH && t.top + t.h > top;
        groundChunks.push({ rt, left, top, tiles: inside, decals: decals.filter(overlaps) });
      }
      this.paintGround();
    }

    paintGround() {
      for (const { rt, left, top, tiles, decals } of groundChunks) {
        rt.clear();
        for (const t of tiles) rt.stamp(map.tilesAtlas, t.frame, t.left - left, t.top - top, { originX: 0, originY: 0 });
        // The decals lie on the tiles, in list order, under every prop and actor.
        for (const d of decals) rt.stamp(map.propsAtlas, d.frame, d.left - left, d.top - top, { originX: 0, originY: 0 });
        rt.render();
      }
    }

    /** A blanket over each lying sleeper's legs, one tile-half above it in depth (never under reduced motion's stills either). */
    drawCovers() {
      for (const c of covers.values()) {
        const on = c.sleeperDepth !== null;
        if (c.image.visible !== on) c.image.setVisible(on);
        if (on && c.image.depth !== c.sleeperDepth! + 0.5) c.image.setDepth(c.sleeperDepth! + 0.5);
      }
    }

    makeProp(p: MapData['props'][number], atlas: string): PropGroup {
      const s = worldToScreen(p.x, p.y);
      const f = manifest.atlases[atlas].frames[p.frame];
      const slices = drawSlices(p, { w: f.w, anchorX: f.anchorX });
      const whole = slices.length === 1 && slices[0].left === -f.anchorX && slices[0].width === f.w;
      const group: PropGroup = {
        id: p.id, atlas, frame: p.frame, x: p.x, y: p.y, occludes: p.occludes, layer: p.layer, images: [],
        left: s.x - f.anchorX, top: s.y - f.anchorY, width: f.w, height: f.h, slices: [],
      };
      for (const slice of slices) {
        // Wide props draw as slices so actors in front of any face draw over it (src/game/depth.ts).
        const image = this.add.image(s.x, s.y, atlas, p.frame).setDepth(s.y + slice.depthOffset);
        const columns = sliceColumns(slice, f, atlas === map.propsAtlas ? joins.get(p.frame) : undefined);
        if (!whole || columns.width !== f.w) image.setCrop(columns.x, 0, columns.width, f.h);
        group.images.push(image);
        group.slices.push({ x0: s.x + slice.left, x1: s.x + slice.left + slice.width, depth: s.y + slice.depthOffset, left: slice.left, width: slice.width });
      }
      return group;
    }

    buildProps() {
      const entrance = manifest.homes.entrance;
      const props = [...map.props.map(prop => ({ prop, atlas: map.propsAtlas })), entrance];
      for (const { prop: p, atlas } of props) {
        const group = this.makeProp(p, atlas);
        const interaction = p.interact;
        // A hidden image is neither drawn nor hit-tested.
        if (interaction === 'crater') { gated = group; for (const image of group.images) image.setVisible(false); }
        else propGroups.push(group);
        if (p.cover) {
          const s = worldToScreen(p.x, p.y);
          covers.set(`${p.x},${p.y}`, { id: p.id, image: this.add.image(s.x, s.y, atlas, p.cover).setVisible(false), sleeperDepth: null });
        }
        if (p.animation) {
          const anim = manifest.animations[`prop-${map.propsAtlas}-${p.animation}`];
          if (anim) for (const image of group.images) animatedProps.push({ image, anim, index: -1 });
        }
        if (interaction === 'merchant-weapons' || interaction === 'merchant-armor' || interaction === 'home' || interaction === 'crater') {
          const f = manifest.atlases[atlas].frames[p.frame];
          group.images.forEach((image, i) => {
            // Each slice answers only on its own drawn pixels (its crop of the frame, where opaque), so a click on the merchant
            // standing in front of the stall reaches the merchant, who talks (Task 11); the stall itself opens the shop.
            const area = new P.Geom.Rectangle(group.slices[i].left + f.anchorX, 0, group.slices[i].width, f.h);
            image.setInteractive({
              hitArea: area, useHandCursor: true,
              hitAreaCallback: (rect: PhaserNS.Geom.Rectangle, x: number, y: number) => P.Geom.Rectangle.Contains(rect, x, y) && this.opaqueAt(p.frame, x, y, atlas),
            });
            image.on('pointerup', (pointer: PhaserNS.Input.Pointer) => {
              if (dragged(pointer)) return;
              if (interaction === 'home') deps.bridge.emit('open-home', {});
              else if (interaction === 'crater') deps.bridge.emit('open-crater', {});
              else deps.bridge.emit('open-merchant', { merchant: interaction === 'merchant-weapons' ? 'weapons' : 'armor' });
            });
          });
        }
      }
    }

    /**
     * Shows or hides the gated prop by the server's clock (never the device's), checked every frame, so it appears at its moment
     * without a reload, also after the page slept through it.
     */
    updateGate() {
      if (!gated) return;
      const shown = craterShown(serverNowMs(), serverClockSynced());
      if (shown === propGroups.includes(gated)) return;
      for (const image of gated.images) image.setVisible(shown);
      if (shown) propGroups.push(gated);
      else propGroups.splice(propGroups.indexOf(gated), 1);
    }

    buildLights() {
      const size = GLOW_PX;
      if (!this.textures.exists('glow')) {
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const g = canvas.getContext('2d')!;
        const grad = g.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
        grad.addColorStop(0, 'rgba(255,214,120,0.9)');
        grad.addColorStop(0.45, 'rgba(255,160,60,0.35)');
        grad.addColorStop(1, 'rgba(255,140,40,0)');
        g.fillStyle = grad; g.fillRect(0, 0, size, size);
        this.textures.addCanvas('glow', canvas);
      }
      map.lights.forEach((l, i) => {
        const s = worldToScreen(l.x, l.y);
        lights.push({ image: this.glow(s.x, s.y - 24, l.radius), seed: i * 1.7 });
      });
    }

    /** A torch glow of `radius` tiles over the evening tint (the glow texture from buildLights). */
    glow(x: number, y: number, radius: number) {
      const base = (radius * 32) / GLOW_PX;
      return this.add.image(x, y, 'glow').setBlendMode(P.BlendModes.ADD).setDepth(2_000_001).setScale(base * 2, base);
    }

    makeLabel(name: string) {
      return this.add.text(0, 0, name, { fontFamily: 'monospace', fontSize: '10px', color: '#f4e8cb', stroke: '#1a1423', strokeThickness: 3 })
        .setOrigin(0.5, 1).setDepth(2_000_002).setResolution(2).setVisible(false);
    }

    /** A worn title: the name's lettering one size smaller, gold, italic, sitting on the name's top edge. */
    makeTitle(text: string) {
      return this.add.text(0, 0, text, TITLE_STYLE).setOrigin(0.5, 1).setDepth(2_000_002).setResolution(2).setVisible(false);
    }

    /** Keeps the title over a player's name in step with the world: made, retexted or taken down. An unknown id shows none. */
    syncTitle(v: ActorView, id: string | null | undefined) {
      const text = titleById(id)?.name ?? null;
      if (text === null) {
        v.titleLabel?.destroy();
        v.titleLabel = null;
      } else if (!v.titleLabel) {
        v.titleLabel = this.makeTitle(text);
      } else if (v.titleLabel.text !== text) {
        v.titleLabel.setText(text);
      }
    }

    /** An actor's body: clickable over the drawn actor, with a pointer (`hand`) for the NPCs who talk. */
    makeContainer(sprites: Sprite[], id: string, hand = false) {
      const container = this.add.container(0, 0, sprites);
      container.setSize(26, 46);
      // Phaser offsets container hit tests by the display origin (half the size), so this covers the body from
      // 13 px left to 13 px right of the feet and 46 px up: the drawn actor, not a box above and left of it (STAND_HIT).
      const { x, y, width, height } = STAND_HIT;
      container.setInteractive({ hitArea: new P.Geom.Rectangle(x, y, width, height), hitAreaCallback: P.Geom.Rectangle.Contains, useHandCursor: hand });
      // The actor under the pointer: its name comes back at full strength, on top (Tidy), and an NPC shows its gold ring.
      container.on('pointerover', () => { overId = id; });
      container.on('pointerout', () => { if (overId === id) overId = null; });
      return container;
    }

    /** A click on an NPC: its next line in the bubble (one bubble at a time; the same NPC again says its next line). */
    talkTo(id: string) {
      campLife?.dismiss();
      const v = views.get(id);
      const npcId = v?.npcRoutine?.npcId;
      const lines = npcId ? NPC_LINES[npcId] : undefined;
      if (!v || !npcId || !lines) return;
      talkClicked = true;
      const index = talkLines.next(npcId);
      const line = lines[index];
      talkSeq += 1;
      const previous = talk && talk.id !== id ? views.get(talk.id) : undefined;
      if (previous) previous.npcHold = releaseNpc(previous.npcHold, deps.now());
      talk = { id, npcId, name: v.name, index, line, at: deps.now(), holdMs: talkHoldMs(line, npcId), seq: talkSeq };
      if (merchantOf(npcId)) v.npcHold = holdNpc(v.npcHold, deps.now());
    }

    /** One view per round (`npc:<npcId>`), in the round's art and name; several guards share the Gate Guard's art. */
    buildNpcs() {
      for (const [index, routine] of NPC_ROUTINES.entries()) {
        const look = routine.look ?? routine.npcId;
        const npc = manifest.actors.npcs.find(n => n.id === look);
        if (!npc) continue;
        const name = routine.name ?? npc.name;
        const sprite = this.add.sprite(0, 0, npc.atlas, manifest.animations[npc.animations.idle!.se].frames[0]);
        const id = `npc:${routine.npcId}`;
        const container = this.makeContainer([sprite], id, true);
        // A click talks, for players and visitors alike; the three merchants too: their bubble's Shop button opens the shop (2.0.2).
        container.on('pointerup', (pointer: PhaserNS.Input.Pointer) => {
          if (dragged(pointer)) return;
          this.talkTo(id);
        });
        views.set(id, {
          id, kind: 'npc', name, container, layers: [{ id: 'npc', prefix: 'npc', sprite }], look: '', label: this.makeLabel(name).setColor('#ffe48f'),
          x: 0, y: 0, action: 'idle', facing: 'se', offsetMs: 0, walk: null, placement: null, location: null,
          npcRoutine: routine, npcHold: NO_HOLD, npcAnimations: npc.animations, npcLook: look, frame: '', flip: null, depth: NaN,
          torch: routine.evening?.torch ? this.glow(0, 0, HAND_TORCH.radius).setVisible(false) : null, torchSeed: index * 2.3,
        });
      }
    }

    /** An NPC changes into another art (the wall patrols into the night watch at evening, and back in the morning). */
    wear(v: ActorView, look: string) {
      const npc = manifest.actors.npcs.find(n => n.id === look);
      v.npcLook = look;
      if (!npc) return;
      v.npcAnimations = npc.animations;
      v.frame = '';
    }

    /** A torch-bearer's light: in the evening only, at the flame in its near hand, as bright as the camp's own torches. */
    carryTorch(v: ActorView, now: number, feet: Point, viewRect: PhaserNS.Geom.Rectangle, torch: number) {
      const light = v.torch!;
      const reach = HAND_TORCH.radius * 64;
      const lit = !!v.npcRoutine && npcCarriesTorch(v.npcRoutine, now)
        && feet.x > viewRect.x - reach && feet.x < viewRect.right + reach && feet.y > viewRect.y - reach && feet.y < viewRect.bottom + reach;
      if (light.visible !== lit) light.setVisible(lit);
      if (!lit) return;
      const side = v.facing === 'se' || v.facing === 'nw' ? -1 : 1;
      light.setPosition(feet.x + side * HAND_TORCH.x, feet.y - HAND_TORCH.y);
      light.setAlpha(reducedMotion ? torch : torch * (0.88 + 0.12 * Math.sin(now / 170 + (v.torchSeed ?? 0))));
    }

    playerSprites(placement: Placement): { id: string; prefix: string; sprite: Sprite }[] {
      // One sprite per layer worn awake or asleep (hair sits under head gear); `syncLayers` shows the set for the action and frame.
      // A dyed layer draws from its generated dyed texture (held until the sprite goes) and takes no tint; past the game's cap
      // of dyed textures it draws undyed, with its usual tint (`drawnLayer`).
      const dyes = drawnDyes(placement);
      return spriteLayers(placement.routine).map(id => {
        const prefix = atlasLayer(id);
        const { texture, tint } = drawnLayer(this, manifest, id, dyes, dyeDetails);
        const sprite = this.add.sprite(0, 0, texture, `${prefix}/idle/se/0`);
        if (tint) sprite.setTint(placement.routine.tint[tint]);
        return { id, prefix, sprite };
      });
    }

    createPlayer(actor: PublicActor, placement: Placement): ActorView {
      const layers = this.playerSprites(placement);
      const container = this.makeContainer(layers.map(l => l.sprite), actor.gladiatorId);
      const v: ActorView = {
        id: actor.gladiatorId, kind: 'player', npcHold: NO_HOLD, name: actor.name, container, layers, look: lookKeyOf(placement),
        label: this.makeLabel(actor.name), x: placement.x + 0.5, y: placement.y + 0.5, action: placement.action, facing: placement.facing,
        offsetMs: placement.routine.offsetMs, walk: null, placement, location: actor.location, frame: '', flip: null, depth: NaN,
        activityId: hasArenaTimeline(actor) ? actor.activityId : null, startsAtMs: actor.startsAtMs, arena: null, pose: null,
      };
      container.on('pointerup', (pointer: PhaserNS.Input.Pointer) => {
        if (dragged(pointer)) return;
        selected = actor.gladiatorId;
        // Where the body is drawn, so the profile card opens beside it (Task 13.7).
        deps.bridge.emit('select-character', { gladiatorId: actor.gladiatorId, screen: screenOfView(v) });
        // An Arena entrant (warming up, fighting or done) opens its Arena card.
        if (v.location === 'arena' && v.activityId) deps.bridge.emit('open-arena', { activityId: v.activityId, gladiatorId: actor.gladiatorId });
      });
      return v;
    }

    /**
     * Public equipment, colours or dyes changed: swap the layer sprites in place. The new sprites take their textures before the
     * old ones let go, so a dyed texture both share is kept, not built again.
     */
    restyle(v: ActorView, placement: Placement) {
      const old = v.layers;
      const textures = old.map(l => l.sprite.texture.key);
      v.layers = this.playerSprites(placement);
      for (const l of old) l.sprite.destroy();
      releaseTextures(this, textures);
      v.container.add(v.layers.map(l => l.sprite));
      v.placement = placement;
      v.look = lookKeyOf(placement);
      v.frame = '';
      v.shown = null;
      this.syncLayers(v);
    }

    /**
     * Shows the layers for what the gladiator does now (armor and helmet off in bed) at the frame it is drawn with (`frame`, the
     * layer-relative suffix; by default the frame drawn now): an eyes look shows its weapon and shield behind or in front as the
     * pose turns. Sprites are toggled, never rebuilt.
     */
    syncLayers(v: ActorView, frame: string = v.pose ? v.pose.body.slice(v.pose.body.indexOf('/') + 1) : v.frame) {
      if (v.kind !== 'player' || !v.placement) return;
      const shown = visibleLayers(v.placement.routine, v.pose ? 'idle' : v.action, frame);
      if (shown === v.shown) return;
      v.shown = shown;
      for (const l of v.layers) l.sprite.setVisible(shown.has(l.id));
    }

    /**
     * 2.0.4: plans when the camp next looks again (a placed gladiator's next dye end, at least hourly), and loads the dye details
     * the first time someone placed draws a dye.
     */
    planDyes(now: number) {
      const wait = world ? dyeWait(nextDyeEndMs(dyeLooks(world.actors.filter(a => placements.has(a.gladiatorId))), now), now) : null;
      relookAt = wait === null ? Infinity : now + wait;
      if (dyeDetails || dyeDetailsLoading || ![...placements.values()].some(p => Object.keys(p.routine.dyes).length)) return;
      dyeDetailsLoading = true;
      void loadDyeDetails(deps.assetBase).then(details => {
        dyeDetails = details;
        dyeDetailsLoading = false;
        if (live()) this.relook(deps.now());
      }, () => { dyeDetailsLoading = false; /* No details: the dyes stay undrawn. */ });
    }

    /**
     * A dye ended, the dye details arrived or (2.0.8) her sheet came in: each placed gladiator's look is planned again at `now`, and a
     * changed one restyled (only the women in armor change when her sheet comes in; nobody else is rebuilt).
     */
    relook(now: number) {
      relookAt = Infinity;
      if (!world) return;
      const slotIndex = world.slotIndex;
      const actors = new Map(world.actors.map(a => [a.gladiatorId, a]));
      for (const [id, placement] of placements) {
        const actor = actors.get(id);
        if (!actor) continue;
        const next: Placement = { ...placement, routine: campRoutine(actor, slotIndex, manifest, now, onDemand.state(herAtlas)) };
        placements.set(id, next);
        const v = views.get(id);
        if (v?.kind !== 'player') continue;
        if (lookKeyOf(next) !== v.look) this.restyle(v, next);
        else v.placement = next;
      }
      this.planDyes(now);
    }

    applyWorld(next: WorldSnapshot) {
      world = next;
      // The first world shows everyone where they are; later ones walk arrivals in from the gate.
      const initial = !worldApplied;
      worldApplied = true;
      const now = deps.now();
      const cut = campCut(this.herSheet(next.actors, next.slotIndex, now));
      const layout = layoutCamp(next.actors, map, next.slotIndex, { reserved, blocked, previous: placements, manifest, nowMs: now, cut });
      placements = layout.placements;
      this.planStays(next);
      const seen = new Set<string>();
      for (const actor of next.actors) {
        const placement = placements.get(actor.gladiatorId);
        if (!placement) continue;
        seen.add(actor.gladiatorId);
        const existing = views.get(actor.gladiatorId);
        if (!existing) {
          const v = this.createPlayer(actor, placement);
          views.set(actor.gladiatorId, v);
          this.tagActor(v, campActorTag(actor));
          this.syncTitle(v, actor.title);
          this.syncStroll(v, placement);
          if (initial) this.stroll(v, now);
          else this.goToPlacement(v, placement, now, GATE);
          continue;
        }
        this.tagActor(existing, campActorTag(actor));
        this.syncTitle(existing, actor.title);
        if (lookKeyOf(placement) !== existing.look) this.restyle(existing, placement);
        existing.placement = placement;
        existing.location = actor.location;
        existing.offsetMs = placement.routine.offsetMs;
        existing.activityId = hasArenaTimeline(actor) ? actor.activityId : null;
        existing.startsAtMs = actor.startsAtMs;
        const strolled = !!existing.stroll;
        const anotherWalk = this.syncStroll(existing, placement);
        // A fighter in a ring stays there; it walks to its new staging spot when its bout is over. A spectator
        // stays at its spot while its tournament runs (updateArena moves it).
        if (existing.arena || existing.spectator) continue;
        // A stroller goes on with its walk while its stops are the same (one that is new to it is joined on foot, `goToPlacement`).
        if (existing.stroll) { if (anotherWalk) this.goToPlacement(existing, placement, now); continue; }
        const target = existing.walk ? existing.walk.path[existing.walk.path.length - 1] : { x: Math.floor(existing.x), y: Math.floor(existing.y) };
        if (strolled || target.x !== placement.x || target.y !== placement.y) this.goToPlacement(existing, placement, now);
        else if (existing.walk) existing.walk.then = { action: placement.action, facing: placement.facing };
        else { existing.action = placement.action; existing.facing = placement.facing; }
      }
      // Departures walk out through the gate; anyone else no longer placed (gone from the world, or resting at home, which
      // `layoutCamp` never places; Task 23.9) is no longer drawn.
      for (const [id, v] of views) {
        if (v.kind !== 'player' || seen.has(id)) continue;
        const leaving = layout.away.some(a => a.gladiatorId === id);
        v.stroll = null;
        if (leaving && !initial) this.walkTo(v, GATE, now, { action: 'idle', facing: 'se' }, { remove: true });
        else this.removeView(v);
      }
      awayCount = layout.away.length;
      arenaDirty = true;
      this.planDyes(now);
      const focusId = initial ? deps.focusId?.() : null;
      const owner = focusId ? views.get(focusId) : undefined;
      if (owner) this.centerOnActor(owner);
      deps.bridge.emit('home-rest-overflow', { slotIndex: next.slotIndex, actorIds: layout.sleepOverflow });
      deps.bridge.emit('roster', {
        inCamp: [...placements.keys()],
        away: layout.away.map(a => ({ gladiatorId: a.gladiatorId, name: a.name, location: a.location })),
      });
    }

    /** Keeps a stroller's walk in step with its placement: built once for its stops, never per frame. True when it is another walk. */
    syncStroll(v: ActorView, placement: Placement): boolean {
      const stops = placement.stroll;
      if (stops === v.stroll?.stops) return false;
      v.stroll = stops ? { stops, routine: strollRoutine(v.id, stops, placement.routine.slotIndex * SLOT_MS, map), joinAtMs: -Infinity } : null;
      return true;
    }

    /**
     * Sends a gladiator to its placement: it walks there from where it is (or `from` a tile). A stroller walks to the stop where
     * it can join its stroll, which has gone on by the clock meanwhile.
     */
    goToPlacement(v: ActorView, placement: Placement, now: number, from?: TilePoint) {
      if (!v.stroll || reducedMotion) {
        this.walkTo(v, { x: placement.x, y: placement.y }, now, { action: placement.action, facing: placement.facing }, { from });
        return;
      }
      const join = strollJoin(v.stroll.routine, map, from ?? { x: Math.floor(v.x), y: Math.floor(v.y) }, now, walkTilesPerSecond);
      v.stroll.joinAtMs = join.atMs;
      this.walkTo(v, { x: join.x, y: join.y }, now, { action: 'idle', facing: join.facing }, { from });
    }

    /** Puts a stroller where its walk has it at `now` (its first stop with reduced motion), unless it is still on its way to it. */
    stroll(v: ActorView, now: number) {
      if (!v.stroll || v.walk || v.arena || v.spectator || (!reducedMotion && now < v.stroll.joinAtMs)) return;
      const p = reducedMotion ? stillNpc(v.stroll.routine) : planNpcPosition(v.stroll.routine, map, now, STROLL_TILES_PER_SECOND);
      v.x = p.x; v.y = p.y; v.action = p.action; v.facing = p.facing;
    }

    walkTo(v: ActorView, to: TilePoint, now: number, then: { action: ActionId; facing: Direction }, options: { from?: TilePoint; remove?: boolean; pace?: number } = {}) {
      const { from, remove = false, pace = 1 } = options;
      const start = from ?? { x: Math.floor(v.x), y: Math.floor(v.y) };
      const path = reducedMotion ? null : findPath(grid, start, to);
      if (!path) {
        v.walk = null;
        if (remove) { this.removeView(v); return; }
        v.x = to.x + 0.5; v.y = to.y + 0.5; v.action = then.action; v.facing = then.facing;
        return;
      }
      if (from) { v.x = from.x + 0.5; v.y = from.y + 0.5; }
      // From the very point it stands on: a stroller, or anyone sent elsewhere mid-walk, is between two tiles (2.0.6).
      v.walk = { path: pathFrom(v, path), startedAt: now, then, remove, pace };
    }

    removeView(v: ActorView) {
      // Its pet is not dropped here: `updatePets` draws it this frame where it now belongs, from where it last stood, or destroys it.
      // A dyed texture nobody else draws goes with its last sprite.
      const textures = v.layers.map(l => l.sprite.texture.key);
      v.container.destroy();
      releaseTextures(this, textures);
      v.label.destroy();
      v.titleLabel?.destroy();
      v.marker?.destroy();
      v.torch?.destroy();
      destroyZzz(v.zzz);
      views.delete(v.id);
      for (const [battleId, npc] of npcFighters) if (npc === v) npcFighters.delete(battleId);
      if (selected === v.id) selected = null;
      if (following === v.id) stopFollowing();
      if (overId === v.id) overId = null;
    }

    setupInput() {
      this.input.addPointer(1);
      let pinch: { distance: number; zoom: number } | null = null;
      let wheel = 0;
      let lastWheelAt = -Infinity;
      let dragging = false;
      let multiTouch = false;
      this.input.on(P.Input.Events.POINTER_DOWN, () => {
        dragging = false;
        talkClicked = false;
        if (this.input.pointer1?.isDown && this.input.pointer2?.isDown) multiTouch = true;
      });
      // The pointer left the canvas for the page's own controls over it (the rail, a panel, the chip): nobody is hovered then,
      // so no ring or forced-full name stays behind; it counts again once the pointer is back on the canvas.
      this.input.on(P.Input.Events.GAME_OUT, () => { pointerInGame = false; });
      this.input.on(P.Input.Events.GAME_OVER, () => { pointerInGame = true; });
      this.input.on(P.Input.Events.POINTER_MOVE, (pointer: PhaserNS.Input.Pointer) => {
        const p1 = this.input.pointer1;
        const p2 = this.input.pointer2;
        if (p1?.isDown && p2?.isDown && !offCanvas(p1) && !offCanvas(p2)) {
          multiTouch = true;
          const distance = P.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
          if (!pinch || pinch.distance < 1) { pinch = { distance, zoom: view.zoom }; return; }
          const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
          view = zoomAround(view, (pinch.zoom * (distance / pinch.distance)) / view.zoom, mid, bounds);
          this.syncCamera();
          return;
        }
        pinch = null;
        if (!pointer.isDown || offCanvas(pointer)) return;
        // A press with a little jitter is a click, not a drag, and keeps a follow going.
        if (!dragging && P.Math.Distance.Between(pointer.downX, pointer.downY, pointer.x, pointer.y) <= DRAG_THRESHOLD) return;
        dragging = true;
        stopFollowing();
        view = panBy(view, pointer.x - pointer.prevPosition.x, pointer.y - pointer.prevPosition.y, bounds);
        this.syncCamera();
      });
      this.input.on(P.Input.Events.POINTER_UP, (pointer: PhaserNS.Input.Pointer, over: PhaserNS.GameObjects.GameObject[]) => {
        const clicked = !multiTouch && !dragging && !dragged(pointer);
        pinch = null;
        dragging = false;
        multiTouch = !!this.input.pointer1?.isDown || !!this.input.pointer2?.isDown;
        // A click anywhere else on the camp closes the speech bubble; a click on an NPC has just given it the next line.
        if (clicked) {
          if (!talkClicked && pointer.wasTouch && over.length === 0) {
            // A finger is wider than a 26 art px body: a tap just beside an NPC talks to the nearest one.
            const cam = this.cameras.main, world = cam.getWorldPoint(pointer.x, pointer.y);
            const boxes = [...views.values()].filter(v => v.kind === 'npc' && v.container.visible).map(v => ({ id: v.id, ...hitBox(v) }));
            const near = touchTalkTarget(world, boxes, TOUCH_REACH_CSS_PX / cam.zoom, campLife?.petAt(pointer, true) != null || this.foxAt(pointer));
            if (near) { this.talkTo(near); talkClicked = false; return; }
          }
          if (!talkClicked) endTalk();
          // 2.0.7: a gladiator's or camp person's own box comes first; otherwise the nearest pet whose area holds the press opens its
          // bubble (a tap keeps it until a tap elsewhere), or says its next line when it is open. A press anywhere else closes it.
          // Task 13: then the fox's tail, while it is out.
          const petId = over.length ? null : campLife?.petAt(pointer, pointer.wasTouch) ?? null;
          if (petId) campLife?.tap(petId, pointer.wasTouch);
          else {
            campLife?.dismiss();
            if (!over.length && this.foxAt(pointer)) deps.onFoxTap?.();
          }
        }
        talkClicked = false;
      });
      // A press released off the canvas is no click (nothing talked); nothing of it carries into the next press.
      this.input.on(P.Input.Events.POINTER_UP_OUTSIDE, () => {
        pinch = null; dragging = false; talkClicked = false;
        multiTouch = !!this.input.pointer1?.isDown || !!this.input.pointer2?.isDown;
      });
      this.input.on(P.Input.Events.POINTER_WHEEL, (pointer: PhaserNS.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
        if (!dy) return; // horizontal scroll never zooms
        const at = performance.now();
        // A reversal or a pause starts a fresh gesture.
        if (Math.sign(dy) !== Math.sign(wheel) || at - lastWheelAt > WHEEL_IDLE_MS) wheel = 0;
        lastWheelAt = at;
        const mode = (pointer.event as WheelEvent | undefined)?.deltaMode ?? 0;
        wheel += dy * (mode === 1 ? WHEEL_LINE : mode === 2 ? WHEEL_STEP * 3 : 1);
        const steps = Math.trunc(wheel / WHEEL_STEP);
        if (!steps) return;
        wheel -= steps * WHEEL_STEP;
        this.zoomTo(stepZoom(view.zoom, -Math.sign(steps) * Math.min(3, Math.abs(steps))), { x: pointer.x, y: pointer.y });
      });
    }

    zoomTo(zoom: number, anchor: Point) {
      view = zoomAround(view, zoom / view.zoom, anchor, bounds);
      this.syncCamera();
    }

    centerOnActor(v: ActorView) {
      const s = worldToScreen(v.x, v.y);
      view = clampView({ ...view, centerX: s.x, centerY: s.y - 24 }, bounds);
      this.syncCamera();
    }

    syncCamera() {
      const cam = this.cameras.main;
      view = clampView({ ...view, viewWidth: cam.width, viewHeight: cam.height }, bounds);
      cam.setZoom(view.zoom);
      cam.centerOn(view.centerX, view.centerY);
    }

    update(_time: number, delta: number) {
      if (!ready || failed || disposed) return;
      try {
        this.tick(deps.now(), delta);
      } catch (error) {
        this.fail(error);
      }
    }

    tick(now: number, delta: number) {
      // 2.0.4: a dye ended (or the hourly check is due): plan the looks again before drawing.
      if (now >= relookAt) this.relook(now);
      const cam = this.cameras.main;
      const light = lightingAt(now);
      if (overlay && (light.overlayColor !== lastLight.color || light.overlayAlpha !== lastLight.alpha)) overlay.setFillStyle(light.overlayColor, light.overlayAlpha);
      const torch = Math.min(1, 0.12 + 0.55 * light.torchIntensity);
      if (!reducedMotion || torch !== lastLight.torch) {
        for (const l of lights) l.image.setAlpha(reducedMotion ? torch : torch * (0.88 + 0.12 * Math.sin(now / 170 + l.seed)));
      }
      lastLight = { color: light.overlayColor, alpha: light.overlayAlpha, torch };
      water?.update(now, reducedMotion);
      this.updateGate();
      for (const a of animatedProps) {
        const index = reducedMotion ? 0 : frameIndex(a.anim, now);
        if (index !== a.index) { a.index = index; a.image.setFrame(a.anim.frames[index]); }
      }

      this.updateArena(now);

      const viewRect = cam.worldView;
      const margin = 80;
      const nameScale = labelScale(cam.zoom, labelPrefs);
      for (const c of covers.values()) c.sleeperDepth = null;
      for (const v of views.values()) {
        if (v.pose) {
          // A fighter in a ring: drawn from the battle log (updateArena), never walked.
        } else if (v.npcRoutine) {
          const p = reducedMotion ? stillNpc(v.npcRoutine) : planNpcPosition(v.npcRoutine, map, heldNpcTime(v.npcHold, now), walkTilesPerSecond);
          v.x = p.x; v.y = p.y; v.action = p.action; v.facing = p.facing;
          const look = npcLookAt(v.npcRoutine, now);
          if (look !== v.npcLook) this.wear(v, look);
        } else if (v.walk) {
          const walked = (now - v.walk.startedAt) * WALK_SPEED * v.walk.pace;
          const p = pointAlong(v.walk.path, walked);
          v.x = p.x; v.y = p.y;
          v.facing = facingFor(p.dx, p.dy, v.facing);
          v.action = 'walk';
          if (p.done || walked >= pathLength(v.walk.path)) {
            const { then, remove } = v.walk;
            v.walk = null;
            v.action = then.action;
            v.facing = then.facing;
            if (remove) { this.removeView(v); continue; }
          }
        }
        if (v.stroll && !v.pose) this.stroll(v, now);
        const pose = v.pose;
        const s = pose ?? worldToScreen(v.x, v.y);
        const depth = pose ? pose.depth : s.y;
        v.container.setPosition(s.x, s.y);
        if (v.depth !== depth) { v.depth = depth; v.container.setDepth(depth); }
        const visible = s.x > viewRect.x - margin && s.x < viewRect.right + margin && s.y > viewRect.y - margin && s.y < viewRect.bottom + margin * 1.5;
        if (v.container.visible !== visible) v.container.setVisible(visible);
        if (v.torch) this.carryTorch(v, now, s, viewRect, torch);
        // Task 11b: a gladiator lying asleep at its station has a "ZzZ" rising from its head, its name just over it, and a
        // click box over its whole lying body (src/game/sleep-zzz.ts).
        const sleeping = v.kind === 'player' && !pose && !v.walk && v.action === 'sleep';
        if (sleeping !== !!v.sleeping) {
          v.sleeping = sleeping;
          const hit = sleeping ? SLEEP_HIT : STAND_HIT;
          (v.container.input?.hitArea as PhaserNS.Geom.Rectangle | undefined)?.setTo(hit.x, hit.y, hit.width, hit.height);
        }
        if (sleeping) { const cover = covers.get(`${Math.floor(v.x)},${Math.floor(v.y)}`); if (cover) cover.sleeperDepth = depth; }
        if (sleeping && visible) drawZzz(v.zzz ??= createZzz(this, v.id), true, s, now, v.facing === 'sw' || v.facing === 'nw', reducedMotion);
        else if (v.zzz) drawZzz(v.zzz, false, s, now, false, reducedMotion);
        const lift = sleeping ? SLEEP_NAME_LIFT : PLATE_LIFT;
        // Names and titles by the Settings choices (src/game/labels.ts); When zoomed in is the camp before Patch 1.9.
        const title = v.titleLabel;
        const shown = namesShown({ npc: v.kind === 'npc', focused: selected === v.id || following === v.id, hasTitle: !!title }, cam.zoom, labelPrefs);
        const showLabel = visible && shown.name;
        if (v.label.visible !== showLabel) v.label.setVisible(showLabel);
        if (showLabel) {
          if (v.label.scaleX !== nameScale) v.label.setScale(nameScale);
          v.label.setPosition(s.x, s.y - lift);
        }
        // The title sits on the name's top edge when both show.
        const showTitle = !!title && showLabel && shown.title;
        if (title) {
          if (title.visible !== showTitle) title.setVisible(showTitle);
          if (showTitle) {
            if (title.scaleX !== nameScale) title.setScale(nameScale);
            title.setPosition(s.x, s.y - lift - v.label.displayHeight);
          }
        }
        // A tag never covers a title: with one showing, the tag stands on the title's top edge.
        const tagY = s.y - (showTitle ? lift + v.label.displayHeight + title!.displayHeight : showLabel ? tagLift(v.label, lift) : lift);
        if (v.marker) {
          if (v.marker.visible !== visible) v.marker.setVisible(visible);
          if (visible) v.marker.setPosition(s.x, tagY);
        }
        // The "You" mark takes the NEW tag's place while it shows, so the two never overlap (the other tags wait for it).
        if (mark?.id === v.id && markTag) {
          if (v.marker?.visible) v.marker.setVisible(false);
          if (markTag.visible !== visible) markTag.setVisible(visible);
          if (visible) markTag.setPosition(s.x, tagY);
        }
        if (visible) {
          if (pose) this.applyPose(v, pose);
          else this.updateFrames(v, now);
        }
        this.syncLayers(v);
      }
      this.drawCovers();
      this.updatePets(now);
      this.updateFox(now);
      this.pollHover();
      this.tidyNames(cam.zoom);
      this.updateHoverRing();
      this.updateTalk(now);
      const focus = following ?? selected;
      const fv = focus ? views.get(focus) : undefined;
      if (ring) {
        const show = !!fv && fv.container.visible;
        if (ring.visible !== show) ring.setVisible(show);
        if (fv && show) {
          const s = worldToScreen(fv.x, fv.y);
          // Under a sleeper's whole lying body, not its head tile (final review Minor 10); it still sorts just under the actor.
          const side = fv.facing === 'sw' || fv.facing === 'nw' ? -1 : 1;
          if (fv.sleeping) ring.setPosition(s.x + side * SLEEP_BODY_CENTRE.x, s.y + SLEEP_BODY_CENTRE.y);
          else ring.setPosition(s.x, s.y);
          if (ringDepth !== s.y - 0.5) { ringDepth = s.y - 0.5; ring.setDepth(ringDepth); }
        }
      }
      this.updateMark();
      if (following && fv) {
        const s = worldToScreen(fv.x, fv.y);
        const k = reducedMotion ? 1 : 0.12;
        const centerX = view.centerX + (s.x - view.centerX) * k;
        const centerY = view.centerY + (s.y - 24 - view.centerY) * k;
        if (Math.abs(centerX - view.centerX) > 0.01 || Math.abs(centerY - view.centerY) > 0.01) {
          view = clampView({ ...view, centerX, centerY }, bounds);
          this.syncCamera();
        }
      }
      this.updateOccluders(fv);
      const pointer = this.input.activePointer;
      ambientOptions.now = now;
      ambientOptions.elapsed = performance.now();
      ambientOptions.delta = document.hidden ? 0 : Math.min(50, delta);
      ambientOptions.compact = compact || cam.width <= 640;
      ambientOptions.reduced = reducedMotion;
      ambientOptions.synced = deps.clockSynced?.() ?? !!world;
      ambientOptions.blocked = ambientBlocked || document.hidden;
      ambientOptions.pointer = pointerInGame && pointer?.event?.target === this.game.canvas && !pointer.wasTouch && !pointer.isDown && !hovered() ? pointer : null;
      campLife?.update(cam, ambientOptions, sceneryOccupied, sceneryOccluded, drawnPets);
      updateSeasonalVisibility();
    }

    /**
     * Task 13: the fox's tail. Today's tree (a new one when the UTC day turns while the camp is open), the peek's frame (the rest pose,
     * still, under reduced motion; held out while a find is on its way or its button has the keyboard), the dart after a tap and the
     * evening art in the evening. It answers a tap, and its button shows, only while it is out on screen and not darting.
     */
    updateFox(now: number) {
      if (foxTrees.length === 0) return;
      const day = foxDay(now);
      if (!fox || fox.day !== day) this.placeFox(day);
      const f = fox;
      if (!f) return;
      let frame: FoxFrame | null;
      if (f.dartAt !== null) {
        const step = reducedMotion ? FOX_DART.length : Math.floor((performance.now() - f.dartAt) / FOX_DART_FRAME_MS);
        if (step < FOX_DART.length) frame = FOX_DART[step];
        else if (now >= f.backAt) { f.dartAt = null; frame = foxFrame(now, day, reducedMotion); }
        else frame = null;
      } else frame = f.held || f.focused ? 2 : foxFrame(now, day, reducedMotion);
      const name = frame === null ? null : `${phaseBlend(now).phase === 'evening' ? 'fox-tail-evening' : 'fox-tail'}/${frame}`;
      if (name !== f.frame) {
        f.frame = name;
        if (name) f.image.setFrame(name);
        f.image.setVisible(name !== null);
      }
      const cam = this.cameras.main, seen = cam.worldView, tail = f.spot.rect;
      const onScreen = tail.x < seen.right && tail.x + tail.width > seen.x && tail.y < seen.bottom && tail.y + tail.height > seen.y;
      f.shown = name !== null && f.dartAt === null && onScreen && !ambientBlocked && !document.hidden;
      if (!f.shown) f.focused = false;
      if (f.ring.visible !== (f.shown && f.focused)) f.ring.setVisible(f.shown && f.focused);
      if (!f.shown) { deps.onFoxControl?.(null); return; }
      const area = foxTapArea(f.spot, cam.zoom);
      foxControl.x = (area.x + area.width / 2 - seen.x) * cam.zoom;
      foxControl.y = (area.y + area.height / 2 - seen.y) * cam.zoom;
      foxControl.size = area.width * cam.zoom;
      deps.onFoxControl?.(foxControl);
    }

    /** The fox behind the day's tree: its tail on the trunk's edge, read from the tree's own art (src/game/fox.ts `foxSpot`). */
    placeFox(day: number) {
      const tree = map.props.find(p => p.id === foxTree(foxTrees, day));
      const frames = manifest.atlases[map.propsAtlas].frames;
      const tail = frames['fox-tail/2'];
      if (!tree || !tail) { fox?.image.setVisible(false); fox = null; return; }
      const mask = this.alphaMask(tree.frame);
      const spot = foxSpot(map, tree, frames[tree.frame], tail, (x, y) => mask.alpha[y * mask.width + x]);
      const image = fox?.image ?? this.add.image(0, 0, map.propsAtlas, 'fox-tail/2');
      image.setPosition(spot.x, spot.y).setFlipX(spot.flip).setDepth(spot.depth).setVisible(false)
        .setOrigin(spot.flip ? 1 - tail.anchorX / tail.w : tail.anchorX / tail.w, tail.anchorY / tail.h);
      const ring = fox?.ring ?? this.add.ellipse(0, 0, 1, 1).setStrokeStyle(2, 0xf2c66b).setAlpha(0.95);
      ring.setPosition(spot.rect.x + spot.rect.width / 2, spot.y + 4).setSize(spot.rect.width + 8, 10).setDepth(spot.depth - 0.005).setVisible(false);
      fox = { day, spot, image, ring, frame: null, dartAt: null, backAt: 0, held: false, focused: false, shown: false };
    }

    /** Whether a press at canvas point `pointer` falls in the fox's tap area while its tail is out. */
    foxAt(pointer: Point): boolean {
      if (!fox?.shown) return false;
      const cam = this.cameras.main, at = cam.getWorldPoint(pointer.x, pointer.y), area = foxTapArea(fox.spot, cam.zoom);
      return at.x >= area.x && at.x < area.x + area.width && at.y >= area.y && at.y < area.y + area.height;
    }

    /**
     * Draw the pets after all actor positions are current (2.0.7): at most 40 (`campPets`: the viewer's own always among them), in owner
     * id order, the same for every viewer. A pet whose owner is placed walks beside it (tile occupancy includes the pets before it); one
     * that stayed in camp while its owner is out strolls its round (`stays`, planned in `applyWorld`). 2.0.9: a pet seen switching between
     * the two walks there instead of jumping (`petWalkBack`, `petWalkToward`); not with reduced motion. Each in its coat, frame by frame
     * on the manifest's own times; frame 0 under reduced motion.
     */
    updatePets(now: number) {
      drawnPets.length = 0;
      const wanted = new Set<string>();
      const actors = world?.actors ?? [];
      if (!pets.size && !actors.some(actor => actor.looks?.pet)) return;
      const ownId = deps.focusId?.() ?? null;
      // An owner walking out to the gate is still in camp (2.0.8 Task 11): its view stays until the walk ends, with the placement it
      // last had, though the layout no longer places it.
      const placed = (id: string) => !!views.get(id)?.placement;
      const occupiedPets: TilePoint[] = [];
      const box = this.cameras.main.worldView;
      for (const drawn of campPets(actors, placed, ownId)) {
        const id = drawn.gladiatorId;
        let pet = pets.get(id);
        let pose: PetPose | null = null, offsetMs = 0, walk: (PetWalkBack & { routine: NpcRoutine }) | null = null, catching: { atMs: number; way: PetWay } | null = null;
        // The spot the pets after it keep off: its place on its round or beside its owner, the same for every viewer, walking there or not.
        let place: PetPose | null = null;
        if (drawn.stays) {
          const routine = stays.get(id);
          if (!routine) continue;
          // 2.0.9: one that was drawn beside its owner looks out and walks back; one never seen following is already on its round.
          walk = pet?.walk ?? null;
          // Other pets coming and going plan the rounds again: it goes on from where it is, looking out no longer than it had left.
          const startedAtMs = pet && !pet.stays ? now : walk && walk.routine !== routine ? Math.max(now, walk.lookUntilMs) - PET_LOOK_OUT_MS : null;
          if (pet && startedAtMs !== null) walk = { ...petWalkBack({ routine, map, from: pet.pose, facing: pet.pose.dir, startedAtMs }), routine };
          place = petStayPose(routine, map, now, reducedMotion);
          pose = walk && petWalkBackPose(walk, routine, map, now, reducedMotion);
          if (!pose) { walk = null; pose = place; }
          offsetMs = routine.periodMs;
        } else {
          const v = views.get(id)!, placement = v.placement!;
          // A stroller's pet trails it along the leg it walks, at its pace (2.0.6).
          const leg = !v.walk && v.stroll && v.action === 'walk' ? npcWalkAt(v.stroll.routine, map, now, STROLL_TILES_PER_SECOND) : null;
          const occupied = [...views.values()].filter(other => other.id !== v.id).map(other => ({ x: other.x, y: other.y })).concat(occupiedPets);
          pose = petPose({ ...placement, action: v.action === 'sleep' || v.action === 'sit' ? v.action : 'idle', facing: v.facing, position: { x: v.x, y: v.y }, occupied,
            walk: v.walk ? { path: v.walk.path, startedAt: v.walk.startedAt, tilesPerSecond: walkTilesPerSecond * v.walk.pace }
              : leg ? { ...leg, tilesPerSecond: STROLL_TILES_PER_SECOND } : null }, map, now);
          offsetMs = placement.routine.offsetMs;
          place = pose;
          // 2.0.9: one that was left in camp walks to its owner before it follows.
          if (pose && pet && !reducedMotion && (pet.stays || pet.catching)) {
            const way = pet.catching?.way ?? { via: [] };
            const on = petWalkToward(map, pet.pose, pose, (now - (pet.catching?.atMs ?? now)) * (STROLL_TILES_PER_SECOND / 1000), way);
            if (on) { pose = on; catching = { atMs: now, way }; }
          }
        }
        if (!pose || !place) continue;
        const loop = petLoop(manifest, drawn.pet, drawn.coat, pose.action, pose.dir);
        if (!loop || !this.onDemandAtlasReady(loop.atlas)) continue;
        occupiedPets.push(place); wanted.add(id);
        const frame = loop.frames[reducedMotion ? 0 : loopFrame(loop, now + offsetMs)];
        if (!pet) { pet = { sprite: this.add.sprite(0, 0, loop.atlas, frame), pose, pet: drawn.pet, coat: drawn.coat, stays: drawn.stays, walk, catching }; pets.set(id, pet); }
        else if (pet.sprite.texture.key !== loop.atlas) pet.sprite.setTexture(loop.atlas, frame);
        const anchor = manifest.atlases[loop.atlas].frames[frame], point = worldToScreen(pose.x, pose.y);
        const visible = point.x > box.x - 80 && point.x < box.right + 80 && point.y > box.y - 80 && point.y < box.bottom + 120;
        pet.pose = pose; pet.pet = drawn.pet; pet.coat = drawn.coat; pet.stays = drawn.stays; pet.walk = walk; pet.catching = catching;
        pet.sprite.setFrame(frame).setOrigin(anchor.anchorX / anchor.w, anchor.anchorY / anchor.h).setFlipX(loop.flipX)
          .setPosition(point.x, point.y).setDepth(point.y + 0.01).setVisible(visible);
        if (visible) drawnPets.push({ gladiatorId: id, pet: drawn.pet, ownerName: drawn.ownerName, own: id === ownId, x: point.x, y: point.y, sprite: pet.sprite });
      }
      for (const [id, pet] of pets) if (!wanted.has(id)) { pet.sprite.destroy(); pets.delete(id); }
    }

    /**
     * Whether an atlas outside the bootstrap is in; it is fetched the first time it is needed, once (the owl's, 2.0.7 R3; her sheet,
     * 2.0.8): loading, then in or failed, and failed stays failed for the visit.
     */
    onDemandAtlasReady(key: string): boolean {
      return onDemand.ready(key);
    }

    /**
     * 2.0.8: where her sheet stands for these actors. The first time someone the camp draws wears her cut it is asked for; until it
     * is in, the camp draws the shared cut (`campCut`).
     */
    herSheet(actors: readonly PublicActor[], slotIndex: number, now: number): AtlasState {
      if (onDemand.state(herAtlas) === 'absent' && campNeedsHer(actors, slotIndex, manifest, now)) this.onDemandAtlasReady(herAtlas);
      return onDemand.state(herAtlas);
    }

    /**
     * Plan the rounds of the pets staying in camp while their owners are out (2.0.7), when those owners or their trips change: each from
     * its owner's id and the trip's first slot, on tiles nobody may take (the NPC posts, the tiles a roof or a tree hides, the crowd's
     * posts), the same for every viewer.
     */
    planStays(next: WorldSnapshot) {
      const staying = campPets(next.actors, id => placements.has(id), null, Infinity).filter(pet => pet.stays);
      const wanted = staying.map(pet => {
        const actor = next.actors.find(candidate => candidate.gladiatorId === pet.gladiatorId)!;
        return { gladiatorId: pet.gladiatorId, slotIndex: stayingSlot(actor, next.slotIndex) };
      });
      const key = wanted.map(pet => `${pet.gladiatorId}/${pet.slotIndex}`).sort().join(' ') + `|${blocked.size}`;
      if (key === staysKey) return;
      staysKey = key;
      stays = petStays(map, wanted, new Set([...reserved, ...blocked, ...manifest.campLife.crowdPosts.map(post => `${post.x},${post.y}`)]));
    }

    /**
     * The "You" mark (2.0.6 Task 16): a gold ring at the own gladiator's feet and the "You" tag over its name plate (placed with the tags in `tick`),
     * following it wherever it walks, for MARK_MS and then gone: fading over the last part, or at once under reduced motion, which also
     * keeps the ring still (it breathes otherwise). It ends early when the gladiator leaves the camp.
     */
    updateMark() {
      if (!markRing || !markTag) return;
      const v = mark ? views.get(mark.id) : undefined;
      const age = mark ? performance.now() - mark.startedAt : 0;
      if (mark && (!v || age >= MARK_MS)) mark = null;
      if (!mark || !v) {
        if (markRing.visible) markRing.setVisible(false);
        if (markTag.visible) markTag.setVisible(false);
        return;
      }
      const alpha = reducedMotion ? 1 : Math.min(1, (MARK_MS - age) / MARK_FADE_MS);
      const show = v.container.visible;
      if (markRing.visible !== show) markRing.setVisible(show);
      if (!show) return;
      const s = worldToScreen(v.x, v.y);
      const side = v.facing === 'sw' || v.facing === 'nw' ? -1 : 1;
      if (v.sleeping) markRing.setPosition(s.x + side * SLEEP_BODY_CENTRE.x, s.y + SLEEP_BODY_CENTRE.y);
      else markRing.setPosition(s.x, s.y);
      const breath = reducedMotion ? 1 : 1 + 0.08 * Math.sin(age / 180);
      markRing.setScale(breath).setAlpha(alpha);
      markTag.setAlpha(alpha);
      if (markDepth !== s.y - 0.6) { markDepth = s.y - 0.6; markRing.setDepth(markDepth); }
    }

    /** Starts the mark on `id`: only ever the viewer's own gladiator (the shell's focus), and only while it is drawn. */
    showMark(id: string) {
      if (id !== deps.focusId?.() || !views.has(id)) return;
      mark = { id, startedAt: performance.now() };
    }

    /**
     * Tidy (Task 11): of the names shown this frame, the nearer wins and a name that would overlap one already drawn fades to
     * 30%, under the full ones. Your gladiator, a selected or followed one and the talking NPC never fade; the actor under
     * the pointer shows its name full and on top.
     */
    tidyNames(zoom: number) {
      const owner = deps.focusId?.() ?? null;
      let n = 0;
      for (const v of views.values()) {
        if (!v.label.visible) continue;
        const t = v.titleLabel?.visible ? v.titleLabel : null;
        const width = Math.max(v.label.displayWidth, t?.displayWidth ?? 0);
        const height = v.label.displayHeight + (t?.displayHeight ?? 0);
        const item = tidyPool[n] ?? (tidyPool[n] = { x: 0, y: 0, width: 0, height: 0, depth: 0, pinned: false });
        item.x = v.label.x - width / 2;
        item.y = v.label.y - height;
        item.width = width;
        item.height = height;
        item.depth = v.depth;
        item.pinned = v.id === owner || v.id === selected || v.id === following || v.id === talk?.id;
        tidyItems[n] = item;
        tidyViews[n] = v;
        n += 1;
      }
      tidyItems.length = n;
      tidyViews.length = n;
      // The touching allowance is one and two screen px, whatever the zoom.
      tidyTolerance.x = 1 / zoom;
      tidyTolerance.y = 2 / zoom;
      tidyLabels(tidyItems, tidyFaded, tidyTolerance, tidyOrder);
      const hover = hovered();
      for (let i = 0; i < n; i += 1) {
        const v = tidyViews[i];
        const hot = v.id === hover;
        const alpha = hot || !tidyFaded[i] ? 1 : FADED_LABEL_ALPHA;
        const depth = hot ? NAME_DEPTH_HOVER : tidyFaded[i] ? NAME_DEPTH_FADED : NAME_DEPTH;
        drawName(v.label, alpha, depth);
        if (v.titleLabel) drawName(v.titleLabel, alpha, depth);
      }
    }

    /**
     * While the pointer rests on an actor, Phaser hit-tests it every frame, so an actor who walks out from under a still pointer
     * is no longer hovered (its ring and full-strength name go with it); otherwise only a pointer move is tested.
     */
    pollHover() {
      const poll = hovered() !== null;
      if (poll === pollingHover) return;
      pollingHover = poll;
      if (poll) this.input.setPollAlways();
      else this.input.setPollOnMove();
    }

    /** The thin gold ring under the NPC the pointer is over, so players can tell NPCs talk. */
    updateHoverRing() {
      if (!hoverRing) return;
      const id = hovered();
      const v = id ? views.get(id) : undefined;
      const show = !!v && v.kind === 'npc' && v.container.visible;
      if (hoverRing.visible !== show) hoverRing.setVisible(show);
      if (!v || !show) return;
      const s = worldToScreen(v.x, v.y);
      hoverRing.setPosition(s.x, s.y);
      if (hoverRing.depth !== s.y - 0.4) hoverRing.setDepth(s.y - 0.4);
    }

    /**
     * The talking NPC's bubble: where it is drawn now, told to the page every frame (it follows the NPC as it walks). The
     * line holds for its time on the display clock, fades for 0.4 s, then closes.
     */
    updateTalk(now: number) {
      if (!talk) return;
      if (talk.id === FOX_TALK) { this.updateFoxTalk(now); return; }
      const v = views.get(talk.id);
      if (!v) { endTalk(); return; }
      // A clock that moved back (a resync) starts the line's time again rather than holding it longer.
      if (now < talk.at) talk.at = now;
      const elapsed = now - talk.at;
      if (elapsed >= talk.holdMs + TALK_FADE_MS) { endTalk(); return; }
      const cam = this.cameras.main;
      const s = worldToScreen(v.x, v.y);
      const top = v.label.visible ? v.label.y - v.label.displayHeight : s.y - PLATE_LIFT;
      deps.onTalk?.({
        seq: talk.seq, npcId: talk.npcId, name: talk.name, line: talk.line, index: talk.index, count: NPC_LINES[talk.npcId]?.length ?? 4, merchant: merchantOf(talk.npcId),
        x: (s.x - cam.worldView.x) * cam.zoom, top: (top - cam.worldView.y) * cam.zoom, feet: (s.y - cam.worldView.y) * cam.zoom,
        visible: v.container.visible, fading: elapsed >= talk.holdMs,
      });
    }

    /** Task 13: the fox's words, over the spot its tail was (no name, no line count); they hold and fade as an NPC's line does. */
    updateFoxTalk(now: number) {
      if (!talk || !fox) { endTalk(); return; }
      if (now < talk.at) talk.at = now;
      const elapsed = now - talk.at;
      if (elapsed >= talk.holdMs + TALK_FADE_MS) { endTalk(); return; }
      const cam = this.cameras.main, seen = cam.worldView, tail = fox.spot.rect;
      deps.onTalk?.({
        seq: talk.seq, npcId: talk.npcId, name: '', line: talk.line, index: 0, count: 0, merchant: null,
        x: (tail.x + tail.width / 2 - seen.x) * cam.zoom, top: (tail.y - seen.y) * cam.zoom, feet: (fox.spot.y - seen.y) * cam.zoom,
        visible: tail.x < seen.right && tail.x + tail.width > seen.x && tail.y < seen.bottom && tail.y + tail.height > seen.y,
        fading: elapsed >= talk.holdMs,
      });
    }

    /**
     * Arena: each revealed bout of two entrants in camp (or an entrant and its bot or NPC opponent) jogs into its ring,
     * plays the battle log at the bout's real time once both stand there (so it ends when the Arena card shows the
     * result), holds the result and walks back to staging. Everyone else in the arena warms up until minute 60,
     * then waits in staging.
     */
    updateArena(now: number) {
      if (arenaDirty || Math.abs(now - arenaComputedAt) >= ARENA_REFRESH_MS) {
        arenaDirty = false;
        arenaComputedAt = now;
        const inCamp = (world?.actors ?? []).filter(a => views.get(a.gladiatorId)?.kind === 'player');
        const tournamentFights = campTournamentFights(inCamp, tournaments, now);
        tournamentBattles = new Set(tournamentFights.map(f => f.battleId));
        tournamentRoles = campTournamentRoles(inCamp, tournaments, now);
        const spectating = [...tournamentRoles].filter(([, r]) => r.role === 'spectating');
        const seatable = freeSeats(spots, placements.values(), new Set(spectating.map(([gladiatorId]) => gladiatorId)));
        seats = assignSpectators(spectating.map(([gladiatorId, r]) => ({ gladiatorId, eliminatedInRound: r.eliminatedInRound })), seatable);
        const next = mergeCampFights(campArenaFights(inCamp, timelines, now), tournamentFights);
        const key = next.map(f => f.battleId).join('|');
        if (key !== fightsKey) {
          fightsKey = key;
          // The first bouts the camp learns show where their logged times put them; later ones never move a fight in
          // its ring. A tournament bout is a fight from its reveal, so its log loading never changes this (Task 19 R4).
          schedule = updateRingSchedule(schedule, next, rings.length, now);
          // A bout that left the camp (its fighters left, or their timelines were dropped) drops its stage plan too.
          for (const id of [...plans.keys()]) if (!schedule.has(id)) plans.delete(id);
        }
        // The same fights may carry logs that have loaded since.
        fights = next;
      }
      type Active = { fight: CampFight; slot: RingSlot; status: FightStatus; positionMs: number };
      const active: Active[] = [];
      const sides = new Map<string, Active & { side: 0 | 1 }>();
      finished.clear();
      unfinished.clear();
      for (const fight of fights) {
        const slot = schedule.get(fight.battleId);
        if (!slot) continue;
        const { status, positionMs } = statusOf(fight, slot, now);
        if (status === 'done') finished.add(fight.battleId);
        // The ring has not finished this bout until it shows the result (from the bout's end, once the pair stands there).
        if (status === 'queued' || status === 'entering' || status === 'fighting') for (const id of fight.fighters) if (id) unfinished.add(id);
        if (status === 'queued' || status === 'done') continue;
        const entry = { fight, slot, status, positionMs };
        active.push(entry);
        fight.fighters.forEach((id, side) => { if (id) sides.set(id, { ...entry, side: side as 0 | 1 }); });
      }

      for (const v of views.values()) {
        if (v.kind !== 'player') continue;
        v.pose = null;
        const mine = sides.get(v.id);
        if (mine) {
          const r = rings[mine.slot.ring];
          const spot = mine.side === 0 ? r.a : r.b;
          const key = `${mine.fight.battleId}:${mine.side}`;
          if (v.arena?.key !== key) {
            v.arena = { key, battleId: mine.fight.battleId, spot };
            if (mine.status === 'entering') this.walkTo(v, spot, now, { action: 'idle', facing: spot.facing }, { pace: ARENA_JOG_PACE });
            else this.standAt(v, spot, 'idle', spot.facing);
          }
        } else if (v.arena) {
          // The clock carried the bout past its end while this fighter was still jogging in (a hidden tab coming
          // back, a late read): it starts back from its ring spot, where the fight and result were due.
          if (v.walk && finished.has(v.arena.battleId)) this.standAt(v, v.arena.spot, 'idle', v.arena.spot.facing);
          v.arena = null;
          if (v.placement) this.goToPlacement(v, v.placement, now);
        }
        this.placeTournamentEntrant(v, now, unfinished.has(v.id));
        // Warm-up animation until the bout is revealed; it grants nothing.
        if (!v.arena && !v.walk && v.placement?.routine.kind === 'arena') {
          const warm = v.startsAtMs != null && now >= v.startsAtMs && now < v.startsAtMs + ARENA_REVEAL_MS;
          v.action = warm ? 'practice' : 'idle';
        }
      }

      // NPC fallback opponents walk in through the arena gate for their bout and out again after it.
      const npcSeen = new Set<string>();
      for (const { fight, slot, status } of active) {
        const side = fight.fighters[0] === null ? 0 : fight.fighters[1] === null ? 1 : -1;
        // Only an Arena bout has an NPC side, and its log always comes with the entrant's timeline.
        if (side === -1 || !fight.log) continue;
        npcSeen.add(fight.battleId);
        if (npcFighters.has(fight.battleId)) continue;
        const r = rings[slot.ring];
        const spot = side === 0 ? r.a : r.b;
        const npc = this.createArenaNpc(fight, fight.log, side, spot);
        if (status === 'entering') this.walkTo(npc, spot, now, { action: 'idle', facing: spot.facing }, { from: ARENA_GATE, pace: ARENA_JOG_PACE });
        else this.standAt(npc, spot, 'idle', spot.facing);
      }
      for (const [battleId, npc] of [...npcFighters]) {
        if (npcSeen.has(battleId)) continue;
        npcFighters.delete(battleId);
        npc.pose = null;
        if (npc.walk && npc.arena && finished.has(battleId)) this.standAt(npc, npc.arena.spot, 'idle', npc.arena.spot.facing);
        npc.arena = null;
        this.walkTo(npc, ARENA_GATE, now, { action: 'idle', facing: 'se' }, { remove: true });
      }

      // Fights: poses, effects and (for the focused fight only) damage labels, all from the logs at the bout's real
      // time. What was drawn is kept in reused arrays for debug(), which builds its report only when asked.
      const focus = following ?? selected;
      const audible = combatSound && document.visibilityState === 'visible' && document.hasFocus();
      const viewport = this.cameras.main.worldView;
      let soundPriority = Infinity;
      let soundFight: { log: BattleLog; elapsedMs: number; source: 'live' } | null = null;
      let effects = 0;
      let labels = 0;
      drawnCount = 0;
      for (const { fight, slot, status, positionMs } of active) {
        // A tournament bout whose log is still loading: its pair stands in the ring until the log arrives.
        if (status === 'entering' || !fight.log) continue;
        const r = rings[slot.ring];
        let plan = plans.get(fight.battleId);
        if (!plan) { plan = planStage(fight.log, manifest); plans.set(fight.battleId, plan); }
        const feet: StageLayout['feet'] = [worldToScreen(r.a.x + 0.5, r.a.y + 0.5), worldToScreen(r.b.x + 0.5, r.b.y + 0.5)];
        const frame = stageAt(plan, positionMs, { width: 0, height: 0, scale: 1, backdropX: 0, backdropY: 0, feet }, { reducedMotion });
        // Keep the final impact on the transition into Result, then let other rings be heard.
        if (audible && positionMs <= plan.log.durationMs + 100) {
          const priority = campCombatPriority(feet, viewport, focus !== null && fight.fighters.includes(focus));
          if (priority < soundPriority) {
            soundPriority = priority;
            soundFight = { log: plan.log, elapsedMs: positionMs, source: 'live' };
          }
        }
        drawnIds[drawnCount] = fight.battleId;
        drawnFrames[drawnCount] = frame;
        drawnCount += 1;
        const shake = reducedMotion ? { x: 0, y: 0 } : frame.shake;
        for (const side of [0, 1] as const) {
          const id = fight.fighters[side];
          const v = id ? views.get(id) : npcFighters.get(fight.battleId);
          if (!v) continue;
          const spot = side === 0 ? r.a : r.b;
          v.walk = null;
          v.x = spot.x + 0.5; v.y = spot.y + 0.5; v.facing = spot.facing;
          const f = frame.fighters[side];
          v.action = f.action;
          v.pose = { x: f.x + shake.x, y: f.y + shake.y, depth: f.y + f.depth / 100, flip: f.flip, body: manifest.animations[f.animation].frames[f.frame] };
        }
        for (const e of frame.effects) {
          const sprite = effectPool[effects] ?? (effectPool[effects] = this.add.sprite(0, 0, 'effects', e.frameName));
          sprite.setFrame(e.frameName).setPosition(e.x + shake.x, e.y + shake.y).setFlipX(e.flip).setDepth(feet[e.target].y + 0.5).setVisible(true);
          effects += 1;
        }
        if (!focus || !fight.fighters.includes(focus) || !frame.labels.length) continue;
        for (const l of frame.labels) {
          // Each label starts just above its own target's nameplate (and NPC tag), never over one, and rises as in the
          // replay only as far as the room under a nameplate or tag drawn above it (a fighter in the ring behind).
          const base = plateTop(fight, l.target, feet[l.target].y) - LABEL_GAP;
          const text = labelPool[labels] ?? (labelPool[labels] = this.add.text(0, 0, '', { fontFamily: 'monospace', fontStyle: 'bold', fontSize: '10px', stroke: '#1a1423', strokeThickness: 3 })
            .setOrigin(0.5, 1).setResolution(2).setDepth(2_000_003));
          if (text.text !== l.text) text.setText(l.text);
          const rise = Math.min(feet[l.target].y - LABEL_BASE - l.y, headroom(l.x, text.displayWidth, base - text.displayHeight));
          text.setColor(LABEL_COLORS[l.kind]).setPosition(l.x, base - rise).setAlpha(l.alpha).setVisible(true);
          labelBattle[labels] = fight.battleId;
          labelTarget[labels] = l.target;
          labels += 1;
        }
      }
      combatSound?.sample(soundFight, performance.now());
      for (let k = effects; k < effectPool.length; k += 1) if (effectPool[k].visible) effectPool[k].setVisible(false);
      for (let k = labels; k < labelPool.length; k += 1) if (labelPool[k].visible) labelPool[k].setVisible(false);
      labelsShown = labels;

      // Tell the UI which Arena bouts are in the rings, for keyboard selection; only when that changes. Tournament
      // bouts are followed in the Tournaments panel instead (they have no Arena card).
      let shown = 0;
      let changed = false;
      for (const { fight, status } of active) {
        if (tournamentBattles.has(fight.battleId)) continue;
        changed ||= emittedIds[shown] !== fight.battleId || emittedStatus[shown] !== status;
        shown += 1;
      }
      if (changed || shown !== emittedIds.length) {
        const arenaBouts = active.filter(({ fight }) => !tournamentBattles.has(fight.battleId));
        emittedIds = arenaBouts.map(a => a.fight.battleId);
        emittedStatus = arenaBouts.map(a => a.status);
        deps.bridge.emit('arena-fights', { fights: arenaBouts.map(({ fight, status }) => ({
          battleId: fight.battleId,
          status: status as ArenaFightSummary['status'],
          sides: ([0, 1] as const).map(side => {
            const id = fight.fighters[side];
            const participant = fight.log?.participants[side];
            const logged = participant?.name ?? '';
            return { gladiatorId: id, name: id ? views.get(id)?.name ?? logged : logged, activityId: fight.activities[side],
              npc: id === null, bot: participant?.botTeam === 'ludus-nimbus' };
          }) as ArenaFightSummary['sides'],
        })) });
      }
    }

    /**
     * A tournament entrant out of the rings: an eliminated one walks to its spectator spot and watches the arena; the
     * others wait at their staging spot; the champion carries a "Champion" tag once its ring has finished the final
     * (unless `inRing`: a bout of theirs is still queued, jogging in or fighting). A view that is no longer a tournament
     * entrant returns to its placement.
     */
    placeTournamentEntrant(v: ActorView, now: number, inRing: boolean) {
      const entrant = v.placement?.routine.kind === 'tournament';
      const seat = entrant && !v.arena ? seats.get(v.id) ?? null : null;
      if (seat && v.spectator !== seat) {
        v.spectator = seat;
        this.walkTo(v, seat, now, { action: 'idle', facing: seat.facing });
      } else if (!seat && v.spectator) {
        v.spectator = null;
        if (!v.arena && v.placement) this.goToPlacement(v, v.placement, now);
      }
      const champion = v.marker?.text !== 'BOT' && entrant && !inRing && tournamentRoles.get(v.id)?.role === 'champion';
      const crowned = v.marker?.text === 'Champion';
      if (champion && !crowned) {
        v.marker?.destroy();
        v.marker = this.add.text(0, 0, 'Champion', { fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color: '#1a1423', backgroundColor: '#f2c66b', padding: { x: 3, y: 1 } })
          .setOrigin(0.5, 1).setDepth(2_000_002).setResolution(2);
      } else if (!champion && crowned) {
        v.marker!.destroy();
        v.marker = undefined;
      }
    }

    /** The world supplies a registered bot's marker. Existing NPC and Champion tags have their own lifetime. */
    tagActor(v: ActorView, tag: ReturnType<typeof campActorTag>) {
      if (v.marker?.text === tag) return;
      if (v.marker?.text === 'NEW' || v.marker?.text === 'BOT') {
        v.marker.destroy();
        v.marker = undefined;
      }
      if (!tag || v.marker) return;
      const color = tag === 'BOT' ? '#142536' : '#2a1d05';
      const backgroundColor = tag === 'BOT' ? '#a9ddfa' : '#f2c66b';
      v.marker = this.add.text(0, 0, tag, { fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color, backgroundColor, padding: { x: 3, y: 1 } })
        .setOrigin(0.5, 1).setDepth(2_000_002).setResolution(2).setVisible(false);
    }

    standAt(v: ActorView, spot: TilePoint, action: ActionId, facing: Direction) {
      v.walk = null;
      v.x = spot.x + 0.5; v.y = spot.y + 0.5; v.action = action; v.facing = facing;
    }

    /** An NPC fallback opponent: the entrant's mirrored gear in the neutral NPC grey, with an "NPC" tag. */
    createArenaNpc(fight: CampFight, log: BattleLog, side: 0 | 1, spot: RingSpot): ActorView {
      const p = log.participants[side];
      const id = `arena-npc:${fight.battleId}`;
      const old = views.get(id);
      if (old) this.removeView(old);
      const look = fighterLook(p, manifest);
      const layers = look.layers.map(l => {
        const prefix = atlasLayer(l.id);
        const sprite = this.add.sprite(0, 0, l.atlas, `${prefix}/idle/se/0`);
        if (l.tint !== null) sprite.setTint(l.tint);
        return { id: l.id, prefix, sprite };
      });
      const container = this.makeContainer(layers.map(l => l.sprite), id);
      const entrant = fight.fighters[1 - side];
      container.on('pointerup', (pointer: PhaserNS.Input.Pointer) => {
        if (dragged(pointer)) return;
        if (entrant) selected = entrant;
        deps.bridge.emit('open-arena', { activityId: fight.activities[side], gladiatorId: entrant });
      });
      const marker = this.add.text(0, 0, 'NPC', { fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color: '#1a1423', backgroundColor: '#c9d3da', padding: { x: 3, y: 1 } })
        .setOrigin(0.5, 1).setDepth(2_000_002).setResolution(2);
      const v: ActorView = {
        id, kind: 'arena-npc', npcHold: NO_HOLD, name: p.name, container, layers, look: '', label: this.makeLabel(p.name).setColor('#c9d3da'),
        x: ARENA_GATE.x + 0.5, y: ARENA_GATE.y + 0.5, action: 'idle', facing: 'sw', offsetMs: 0, walk: null, placement: null, location: 'arena',
        frame: '', flip: null, depth: NaN, activityId: fight.activities[side], startsAtMs: null, arena: { key: `${fight.battleId}:${side}`, battleId: fight.battleId, spot }, pose: null, marker,
      };
      views.set(id, v);
      npcFighters.set(fight.battleId, v);
      return v;
    }

    /** Draws a fight pose: every layer shows the logged action's frame. */
    applyPose(v: ActorView, pose: Pose) {
      if (pose.body !== v.frame) {
        for (const l of v.layers) l.sprite.setFrame(pose.body.replace(/^body\//, `${l.prefix}/`));
        v.frame = pose.body;
      }
      if (pose.flip !== v.flip) { v.container.setScale(pose.flip ? -1 : 1, 1); v.flip = pose.flip; }
    }

    /**
     * Patch 2.0.3 (the camp crowd fix): nobody is placed, or seated as a spectator, where a prop would hide them
     * (`blockedCrowdTiles`): behind a stall roof, the Arena wall or a tree.
     */
    blockHiddenTiles() {
      const occluders = propGroups.filter(g => g.occludes && (g.layer === 'object' || g.layer === 'foreground')).map(g => {
        let mask: { width: number; alpha: Uint8Array } | null = null;
        return {
          image: g, layer: g.layer === 'foreground' ? 'foreground' as const : 'object' as const,
          alphaAt: (x: number, y: number) => { mask ??= this.alphaMask(g.frame, g.atlas); return mask.alpha[y * mask.width + x]; },
        };
      });
      blocked = blockedCrowdTiles(map, occluders);
      spots = spectatorSpots(map, [...reserved, ...blocked]);
    }

    /** Fade whole buildings whose pixels hide the focused character; only faded ones are restored. */
    updateOccluders(fv: ActorView | undefined) {
      const hiding = new Set<PropGroup>();
      if (fv) {
        const feet = worldToScreen(fv.x, fv.y);
        for (const g of propGroups) {
          if (!g.occludes || feet.x < g.left - 8 || feet.x >= g.left + g.width + 8 || feet.y - 40 >= g.top + g.height || feet.y <= g.top) continue;
          const mask = this.alphaMask(g.frame, g.atlas);
          if (hidesActor(g, (x, y) => mask.alpha[y * mask.width + x], feet)) hiding.add(g);
        }
      }
      for (const g of faded) if (!hiding.has(g)) { for (const image of g.images) image.setAlpha(1); faded.delete(g); }
      for (const g of hiding) if (!faded.has(g)) { for (const image of g.images) image.setAlpha(FADED_ALPHA); faded.add(g); }
    }

    /** Whether a prop frame's pixel at (x, y), frame-relative, is drawn (not transparent). */
    opaqueAt(frameName: string, x: number, y: number, atlas = map.propsAtlas): boolean {
      const mask = this.alphaMask(frameName, atlas);
      const col = Math.floor(x), row = Math.floor(y);
      return col >= 0 && row >= 0 && col < mask.width && row * mask.width + col < mask.alpha.length && mask.alpha[row * mask.width + col] > 0;
    }

    /** Alpha of a prop frame, read once from the atlas the first time it might hide someone (or is clicked). */
    alphaMask(frameName: string, atlas = map.propsAtlas) {
      const key = atlas === map.propsAtlas ? frameName : `${atlas}/${frameName}`;
      let mask = alphaMasks.get(key);
      if (mask) return mask;
      const frame = this.textures.getFrame(atlas, frameName);
      const canvas = document.createElement('canvas');
      canvas.width = frame.cutWidth;
      canvas.height = frame.cutHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(frame.source.image as CanvasImageSource, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, frame.cutWidth, frame.cutHeight);
      const rgba = ctx.getImageData(0, 0, frame.cutWidth, frame.cutHeight).data;
      const alpha = new Uint8Array(frame.cutWidth * frame.cutHeight);
      for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba[i * 4 + 3];
      mask = { width: frame.cutWidth, alpha };
      alphaMasks.set(key, mask);
      return mask;
    }

    updateFrames(v: ActorView, now: number) {
      const { frame, flip } = frameFor(v, now);
      if (frame !== v.frame) {
        if (v.kind === 'npc') v.layers[0].sprite.setFrame(frame);
        else for (const l of v.layers) l.sprite.setFrame(`${l.prefix}/${frame}`);
        v.frame = frame;
      }
      if (flip !== v.flip) { v.container.setScale(flip ? -1 : 1, 1); v.flip = flip; }
    }
  }

  /** The actor under the pointer: the one Phaser has it over, while the pointer is on the canvas. */
  function hovered(): string | null {
    return pointerInGame ? overId : null;
  }

  /** The touching allowance Tidy uses, in world px (reused each frame). */
  const tidyTolerance = { x: 1, y: 2 };

  /** A name's or title's opacity and depth, set only when they change. */
  function drawName(text: PhaserNS.GameObjects.Text, alpha: number, depth: number) {
    if (text.alpha !== alpha) text.setAlpha(alpha);
    if (text.depth !== depth) text.setDepth(depth);
  }

  /**
   * Where an NPC tag stands over a name drawn at its scale: today's lift at zoom-1 size, higher for a larger name; `lift` is
   * where the name sits (a sleeper's is lower, Task 11b).
   */
  function tagLift(label: PhaserNS.GameObjects.Text, lift = PLATE_LIFT): number {
    return lift + (TAG_LIFT - PLATE_LIFT) * label.scaleY;
  }

  /** Closes the speech bubble; true when one was open. */
  function endTalk(): boolean {
    if (!talk) return false;
    const talker = views.get(talk.id);
    if (talker?.npcRoutine) talker.npcHold = releaseNpc(talker.npcHold, deps.now());
    talk = null;
    deps.onTalk?.(null);
    return true;
  }

  /** Dragging or panning ends a follow; tell the UI so its Follow toggle stays truthful. */
  function stopFollowing() {
    if (!following) return;
    following = null;
    deps.bridge.emit('follow-character', { gladiatorId: null });
  }

  /**
   * A fight's status now: the jog-in ends early once both fighters stand on their ring spots. A tournament bout whose
   * log is still loading lasts its fight summary's duration, the time from its reveal to its decision.
   */
  function statusOf(fight: CampFight, slot: RingSlot, now: number) {
    return fightStatus(slot, fight.log?.durationMs ?? fight.endsAtMs - fight.startedAtMs, now, pairArrived(fight, slot));
  }

  function pairArrived(fight: CampFight, slot: RingSlot): boolean {
    const r = rings[slot.ring];
    for (let side = 0; side < 2; side += 1) {
      const id = fight.fighters[side];
      const v = id ? views.get(id) : npcFighters.get(fight.battleId);
      const spot = side === 0 ? r.a : r.b;
      if (!v || v.arena?.battleId !== fight.battleId || v.walk || Math.floor(v.x) !== spot.x || Math.floor(v.y) !== spot.y) return false;
    }
    return true;
  }

  /** The top of a ring fighter's nameplate (and NPC tag), assuming they show, in world px. */
  function plateTop(fight: CampFight, side: 0 | 1, feetY: number): number {
    const id = fight.fighters[side];
    const v = id ? views.get(id) : npcFighters.get(fight.battleId);
    if (!v) return feetY - PLATE_LIFT;
    const name = feetY - PLATE_LIFT - v.label.displayHeight;
    const title = v.titleLabel?.visible ? name - v.titleLabel.displayHeight : null;
    const plate = title ?? name;
    if (!v.marker) return plate;
    // The tag stands on the title's top edge when a title shows, else at its usual lift over the name.
    return Math.min(plate, (title ?? feetY - tagLift(v.label)) - v.marker.displayHeight);
  }

  /**
   * How far a damage label (centred at `x`, `width` wide, its top at `top`) can rise before it meets a nameplate or
   * NPC tag shown above it in its column, from where they were drawn last frame (bottom-centre origin).
   */
  function headroom(x: number, width: number, top: number): number {
    let room = Infinity;
    for (const v of views.values()) {
      room = Math.min(room, roomUnder(v.label, x, width, top));
      if (v.titleLabel) room = Math.min(room, roomUnder(v.titleLabel, x, width, top));
      if (v.marker) room = Math.min(room, roomUnder(v.marker, x, width, top));
    }
    return room;
  }

  function roomUnder(t: PhaserNS.GameObjects.Text, x: number, width: number, top: number): number {
    return t.visible && t.y <= top && Math.abs(t.x - x) < (t.displayWidth + width) / 2 ? top - t.y : Infinity;
  }

  /** Arena debug state, built only when a test asks: the ring windows and what the rings drew last frame. */
  function arenaDebugState(now: number): CampDebugState['arena'] {
    const box = (t: PhaserNS.GameObjects.Text) => { const b = t.getBounds(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
    const effects: CampDebugState['arena']['effects'] = [];
    for (let k = 0; k < drawnCount; k += 1) for (const e of drawnFrames[k].effects) effects.push({ effect: e.effect, battleId: drawnIds[k], target: e.target });
    const labels: CampDebugState['arena']['labels'] = [];
    for (let k = 0; k < labelsShown; k += 1) labels.push({ text: labelPool[k].text, battleId: labelBattle[k], target: labelTarget[k], box: box(labelPool[k]) });
    return {
      fights: fights.flatMap(fight => {
        const slot = schedule.get(fight.battleId);
        if (!slot) return [];
        const { status, positionMs } = statusOf(fight, slot, now);
        const npc = fight.fighters.includes(null) ? `arena-npc:${fight.battleId}` : null;
        return [{ battleId: fight.battleId, ring: slot.ring, status, positionMs, fighters: [fight.fighters[0], fight.fighters[1]] as [string | null, string | null],
          boutStartMs: slot.boutStartMs, boutEndsAtMs: slot.boutEndsAtMs, enterAtMs: slot.enterAtMs, fightStartMs: slot.fightStartMs, leaveAtMs: slot.leaveAtMs, npc,
          logged: fight.log !== null }];
      }),
      effects,
      labels,
      plans: [...plans.keys()],
    };
  }

  /** Frame (layer-relative suffix for players, full name for NPCs) and mirroring for an actor at `now`. */
  function frameFor(v: ActorView, now: number): { frame: string; flip: boolean } {
    const flip = v.facing === 'sw' || v.facing === 'nw';
    const back = v.facing === 'ne' || v.facing === 'nw';
    if (v.npcAnimations) {
      const dirs = v.npcAnimations[v.action as 'idle'] ?? v.npcAnimations.idle!;
      const anim = manifest.animations[back && dirs.ne ? dirs.ne : dirs.se];
      return { frame: anim.frames[frameIndex(anim, now)], flip };
    }
    const dirs = gladiator.animations[v.action as ActionId] ?? gladiator.animations.idle;
    const anim = manifest.animations[back && dirs.ne ? dirs.ne : dirs.se];
    // A jog steps through the walk loop as much faster as it moves, a stroll as much slower.
    const at = v.walk && v.walk.pace !== 1 ? v.walk.startedAt + (now - v.walk.startedAt) * v.walk.pace
      : !v.walk && v.stroll && v.action === 'walk' ? now * STROLL_PACE : now;
    const frame = anim.frames[frameIndex(anim, at + v.offsetMs)];
    return { frame: frame.slice(frame.indexOf('/') + 1), flip };
  }

  /**
   * Whether a press is no click on a camp object: it moved further than the drag threshold, or it began or ended off the
   * game canvas, on the page's own controls over the camp (its menus, rail and chip), which Phaser also hears through
   * its window listeners.
   */
  function dragged(pointer: PhaserNS.Input.Pointer): boolean {
    if (offCanvas(pointer) || pointer.upElement !== scene.game.canvas) return true;
    return P.Math.Distance.Between(pointer.downX, pointer.downY, pointer.upX, pointer.upY) > DRAG_THRESHOLD;
  }
  /** A press that began on the page's controls over the camp, never on the canvas: it neither pans nor pinches. */
  function offCanvas(pointer: PhaserNS.Input.Pointer): boolean {
    return pointer.downElement !== scene.game.canvas;
  }

  const scene = new CampScene();
  const live = () => ready && !disposed && !failed;

  const seasonal = createOptionalCampLayer(async theme => {
    const definition = manifest.campSeasonal[theme];
    const atlas = definition && manifest.atlases[definition.atlas];
    if (!atlas || definition.props.some(prop => !atlas.frames[prop.frame])) throw new Error('Camp theme unavailable');
    if (scene.textures.exists(atlas.key)) return definition;
    const image = new window.Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = `${deps.assetBase}${atlas.image}`;
    });
    if (!live() || !scene.textures.addAtlas(atlas.key, image, deps.atlasData[atlas.data] as object)) throw new Error('Camp theme unavailable');
    return definition;
  }, (theme, definition) => {
    for (const prop of definition.props) seasonalProps.push({ atlas: definition.atlas, group: scene.makeProp(prop, definition.atlas) });
    updateSeasonalVisibility();
    shownTheme = theme;
  }, () => {
    shownTheme = null;
    for (const { group } of seasonalProps) for (const image of group.images) image.destroy();
    seasonalProps = [];
  });

  function updateSeasonalVisibility() {
    const box = scene.cameras.main.worldView;
    for (const { group } of seasonalProps) {
      const visible = group.left < box.right && group.left + group.width > box.x && group.top < box.bottom && group.top + group.height > box.y;
      for (const image of group.images) if (image.visible !== visible) image.setVisible(visible);
    }
  }

  function sceneryOccupied(box: Rect): boolean {
    const right = box.x + box.width, bottom = box.y + box.height;
    for (const actor of views.values()) {
      if (!actor.container.visible || Math.abs(actor.container.x - box.x) > 96 || Math.abs(actor.container.y - box.y) > 120) continue;
      const hit = hitBox(actor, actorBounds);
      if (hit.x < right && hit.x + hit.width > box.x && hit.y < bottom && hit.y + hit.height > box.y) return true;
      const plate = actor.label;
      if (!plate.visible) continue;
      const title = actor.titleLabel?.visible ? actor.titleLabel : null;
      const half = Math.max(plate.displayWidth, title?.displayWidth ?? 0) / 2;
      if (plate.x - half < right && plate.x + half > box.x && plate.y > box.y && plate.y - plate.displayHeight - (title?.displayHeight ?? 0) < bottom) return true;
    }
    return false;
  }

  function propCoversAnimal(group: PropGroup, atlas: string, x: number, y: number): boolean {
    if (!group.occludes || x < group.left || x >= group.left + group.width || y < group.top || y - 14 >= group.top + group.height) return false;
    for (const slice of group.slices) {
      if (slice.depth <= y || x < slice.x0 || x >= slice.x1) continue;
      return scene.opaqueAt(group.frame, x - group.left, y - 6 - group.top, atlas)
        || scene.opaqueAt(group.frame, x - group.left, y - 14 - group.top, atlas);
    }
    return false;
  }

  function sceneryOccluded(x: number, y: number): boolean {
    for (const group of propGroups) if (propCoversAnimal(group, group.atlas, x, y)) return true;
    for (const { group, atlas } of seasonalProps) if (propCoversAnimal(group, atlas, x, y)) return true;
    return false;
  }

  // Bridge listeners belong to this scene instance and are removed by dispose(), never by SHUTDOWN.
  const unsubscribe: (() => void)[] = [
    deps.bridge.on('camera-zoom', ({ direction }) => {
      if (!live()) return;
      const centre = { x: view.viewWidth / 2, y: view.viewHeight / 2 };
      scene.zoomTo(direction === 'reset' ? 1 : stepZoom(view.zoom, direction === 'in' ? 1 : -1), centre);
    }),
    deps.bridge.on('camera-pan', ({ dx, dy }) => {
      if (!live()) return;
      stopFollowing();
      view = panBy(view, dx, dy, bounds);
      scene.syncCamera();
    }),
    deps.bridge.on('find-character', ({ gladiatorId }) => {
      if (!live()) return;
      const v = views.get(gladiatorId);
      if (!v) return;
      selected = gladiatorId;
      scene.centerOnActor(v);
      scene.showMark(gladiatorId);
    }),
    deps.bridge.on('mark-character', ({ gladiatorId }) => {
      if (live()) scene.showMark(gladiatorId);
    }),
    deps.bridge.on('follow-character', ({ gladiatorId }) => {
      const applied = live() && gladiatorId && views.has(gladiatorId) ? gladiatorId : null;
      if (live()) {
        following = applied;
        if (applied) selected = applied;
      }
      // Answer a refused request with what was applied, so UI toggles never show a follow that is not
      // happening. The answer waits until every listener has seen the request, and is dropped if a
      // later request was accepted meanwhile or this scene was disposed (a replacement scene may own
      // the bridge by then).
      if (gladiatorId && !applied) queueMicrotask(() => { if (!disposed && !following) deps.bridge.emit('follow-character', { gladiatorId: null }); });
    }),
  ];

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (combatSound) {
      document.removeEventListener('visibilitychange', resetCombatSound);
      window.removeEventListener('blur', resetCombatSound);
    }
    for (const off of unsubscribe.splice(0)) off();
    campLife?.setBlocked(true);
    seasonal.dispose();
    water?.destroy();
    for (const pet of pets.values()) pet.sprite.destroy();
    pets.clear();
    fox?.image.destroy();
    fox?.ring.destroy();
    fox = null;
    deps.onFoxControl?.(null);
    talk = null;
  }

  /** The world-space box an actor's clicks and hovers answer in: its hit area around the feet, mirrored with the actor. */
  function hitBox(v: ActorView, out: Rect = { x: 0, y: 0, width: 0, height: 0 }): Rect {
    const r = (v.container.input?.hitArea as PhaserNS.Geom.Rectangle | undefined) ?? STAND_HIT;
    const left = r.x - HIT_ORIGIN.x;
    const x = v.container.scaleX < 0 ? -(left + r.width) : left;
    out.x = v.container.x + x;
    out.y = v.container.y + r.y - HIT_ORIGIN.y;
    out.width = r.width;
    out.height = r.height;
    return out;
  }

  /** Canvas-relative CSS pixel position of an actor's body (20 art px above its feet), or null without a live camera. */
  function screenOfView(v: ActorView): Point | null {
    if (!live()) return null;
    const cam = scene.cameras.main;
    const s = worldToScreen(v.x, v.y);
    return { x: (s.x - cam.worldView.x) * cam.zoom, y: (s.y - 20 - cam.worldView.y) * cam.zoom };
  }

  const handle: CampSceneHandle = {
    resetCombatSound,
    setWorld(next) {
      world = next;
      if (live()) scene.applyWorld(next);
    },
    setTimelines(next) {
      timelines = next;
      arenaDirty = true;
    },
    setTournaments(next) {
      tournaments = next;
      arenaDirty = true;
    },
    ringSchedule: () => schedule,
    setReducedMotion(reduced) {
      reducedMotion = reduced;
    },
    setLabelPrefs(prefs) {
      labelPrefs = prefs;
    },
    setSeasonalTheme(theme) {
      seasonalTheme = theme;
      if (live()) seasonal.select(theme);
    },
    setCompact(value) { compact = value; },
    setAmbientBlocked(blocked) {
      ambientBlocked = blocked;
      campLife?.setBlocked(blocked);
    },
    focusPet(id, open) { campLife?.focus(id, open); },
    petPet(id) { campLife?.pet(id, performance.now()); },
    tapPet(id) { campLife?.tap(id, true); },
    holdPet(held) { campLife?.hold(held); },
    holdFox(held) { if (fox) fox.held = held; },
    dartFox(words) {
      if (!fox) return;
      const now = deps.now();
      fox.held = false;
      fox.focused = false;
      fox.dartAt = performance.now();
      fox.backAt = foxBackAt(now, foxDay(now));
      if (!words) return;
      // The words in the camp's speech bubble (one bubble at a time: a pet's closes).
      campLife?.dismiss();
      const previous = talk ? views.get(talk.id) : undefined;
      if (previous?.npcRoutine) previous.npcHold = releaseNpc(previous.npcHold, now);
      talkSeq += 1;
      talk = { id: FOX_TALK, npcId: FOX_TALK, name: '', index: 0, line: words, at: now, holdMs: talkHoldMs(words), seq: talkSeq };
    },
    focusFox(focused) { if (fox) fox.focused = focused && fox.shown; },
    endTalk() {
      return campLife?.dismiss() || endTalk();
    },
    dispose,
    debug() {
      const cam = live() ? scene.cameras.main : undefined;
      const now = deps.now();
      // Read what is drawn for each gladiator's action and frame now, even between two frames.
      for (const v of views.values()) if (!v.pose && v.kind === 'player') scene.syncLayers(v, frameFor(v, now).frame); else scene.syncLayers(v);
      return {
        ready,
        disposed,
        failed,
        reducedMotion,
        players: [...views.values()].filter(v => v.kind === 'player').length,
        ambientNpcs: [...views.values()].filter(v => v.kind === 'npc').length,
        away: awayCount,
        camera: cam
          ? { centerX: cam.midPoint.x, centerY: cam.midPoint.y, zoom: cam.zoom, worldView: { x: cam.worldView.x, y: cam.worldView.y, width: cam.worldView.width, height: cam.worldView.height }, bounds }
          : { centerX: 0, centerY: 0, zoom: 1, worldView: { x: 0, y: 0, width: 0, height: 0 }, bounds },
        actors: [...views.values()].map(v => ({
          id: v.id, kind: v.kind, name: v.name, x: v.x, y: v.y, zone: v.placement?.zone ?? null, location: v.location,
          action: v.action, frame: v.pose ? v.pose.body.slice(v.pose.body.indexOf('/') + 1) : frameFor(v, now).frame, layers: v.layers.filter(l => l.sprite.visible).map(l => l.id), sprites: v.layers.length, tint: v.placement ? { ...v.placement.routine.tint } : null,
          dyes: v.placement && v.kind === 'player' ? { ...drawnDyes(v.placement) } : {},
          visible: v.container.visible, depth: v.container.depth, walking: !!v.walk,
          flip: v.flip ?? (v.facing === 'sw' || v.facing === 'nw'), marker: v.marker?.text ?? null,
          title: v.titleLabel ? { text: v.titleLabel.text, visible: v.titleLabel.visible, box: (() => { const b = v.titleLabel.getBounds(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })() } : null,
          plates: [v.label, v.marker].filter((t): t is PhaserNS.GameObjects.Text => !!t && t.visible).map(t => { const b = t.getBounds(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }),
          look: v.npcLook ?? null,
          stroll: v.stroll?.stops ?? null,
          torch: v.torch?.visible ? { x: v.torch.x, y: v.torch.y, alpha: v.torch.alpha } : null,
          nameplate: v.label.visible ? { alpha: v.label.alpha, scale: v.label.scaleX } : null,
          zzz: zzzDebug(v.zzz),
          hit: hitBox(v),
        })),
        pets: [...pets].map(([ownerId, pet]) => ({ ownerId, ...pet.pose, pet: pet.pet, coat: pet.coat, stays: pet.stays, atlas: pet.sprite.texture.key,
          frame: pet.sprite.frame.name, visible: pet.sprite.visible })),
        campLife: campLife?.debug(performance.now()) ?? { crowd: [], ring: null, talk: null, reacting: null, hearts: 0, controls: [] },
        fox: fox && cam ? (() => {
          const { spot } = fox, area = foxTapArea(spot, cam.zoom), seen = cam.worldView;
          return { tree: spot.tree, frame: fox.frame, tail: { ...spot.rect }, area,
            screenArea: { x: (area.x - seen.x) * cam.zoom, y: (area.y - seen.y) * cam.zoom, width: area.width * cam.zoom, height: area.height * cam.zoom },
            shown: fox.shown, darting: fox.dartAt !== null, held: fox.held, focused: fox.focused, depth: fox.image.depth };
        })() : null,
        seasonal: { theme: shownTheme, visible: seasonalProps.filter(({ group }) => group.images[0].visible).map(({ group }) => group.id) },
        water: water?.debug() ?? null,
        selected,
        following,
        faded: [...faded].map(g => g.id),
        covers: [...covers.values()].map(c => ({ id: c.id, visible: c.image.visible, depth: c.image.depth })),
        blocked: [...blocked].sort(),
        lighting: { overlayColor: overlay?.fillColor ?? 0, overlayAlpha: overlay?.fillAlpha ?? 0, torchAlpha: lights[0]?.image.alpha ?? 0 },
        arena: arenaDebugState(now),
        tournament: {
          roles: Object.fromEntries([...tournamentRoles].map(([id, r]) => [id, r.role])),
          champion: [...tournamentRoles].find(([, r]) => r.role === 'champion')?.[0] ?? null,
          spectators: [...views.values()].filter(v => v.spectator).map(v => v.id),
        },
        labels: labelPrefs,
        talk: talk ? { npcId: talk.npcId, index: talk.index, line: talk.line, fading: now - talk.at >= talk.holdMs } : null,
        hover: hovered(),
        hoverRing: hoverRing?.visible ? hovered() : null,
        ring: ring?.visible ? { x: ring.x, y: ring.y } : null,
        mark: mark && markRing?.visible && markTag ? { id: mark.id, ring: { x: markRing.x, y: markRing.y }, text: markTag.text, alpha: markRing.alpha } : null,
      };
    },
    props() {
      return propGroups.map(g => ({
        id: g.id, frame: g.frame, x: g.x, y: g.y, occludes: g.occludes, alpha: g.images[0].alpha,
        slices: g.slices.map((s, i) => ({ left: s.left, width: s.width, depth: g.images[i].depth })),
      }));
    },
    centerOn(x, y, zoom) {
      if (!live()) return;
      stopFollowing();
      const s = worldToScreen(x, y);
      view = clampView({ ...view, centerX: s.x, centerY: s.y, zoom: zoom ?? view.zoom }, bounds);
      scene.syncCamera();
    },
    screenOf(id) {
      const v = views.get(id);
      return v ? screenOfView(v) : campLife?.screenOf(id) ?? null;
    },
    actorLayers(id) {
      const v = views.get(id);
      return v ? v.layers.map(l => ({ id: l.id, texture: l.sprite.texture.key })) : null;
    },
    dyeTextureCount() {
      return live() ? dyedTextureCount(scene.game) : 0;
    },
  };
  return { scene, handle };
}
