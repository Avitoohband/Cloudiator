import type * as PhaserNS from 'phaser';
import type { PartyAttack, PartyBattleLog, PartyCombatant, PartyRole } from '@contracts/events';
import type { PublicActor, WorldSnapshot } from '@contracts/reads';
import type { DungeonSiteId } from '@contracts/commands';
import type { DyeId } from '@domain/dyes';
import type { Dungeon, HiredRole } from '@domain/types';
import type { ActionId, AssetManifest, Direction, EffectId } from './assets';
import { atlasLayer, equippedWeapon, eyeShownLayers, layersFor, lookFor, tintFor } from './actors';
import { activeExtras, dyeWait, NO_EXTRAS, nextDyeEndMs } from './dye-looks';
import { dyeDetailsNow, keepDyeDetails, type DyeDetails } from './dye-swap';
import { drawnLayer, dyedTextureKey, releaseTextures } from './dye-textures';
import { layerAtlas } from './gear-looks';
import { drawsDye, dyesDrawn, loadLookArt, lookArtReady, lookAtlasKeys, type DrawnLook } from './look-art';
import { frameIndex, NPC_CLOTH } from './battle-stage';
import type { SceneBridge } from './bridge';
import { ZOOM_STEP } from './camera';
import type { DungeonFightOrdinal, DungeonSceneState } from './dungeon-stage';
import type { GladiatorLook } from './expedition-scene';
import { gladiatorPose, journeyMap, type JourneyMap } from './expedition-path';
import { clearOfLabel, CREATURE_FADE_MS, type LabelBox } from './expedition-creatures';
import type { JourneyPoint } from './expedition-stage';
import { tileCentre, worldToScreen, type Point } from './iso';
import { mapBackdrop } from './map-backdrops';
import { createMapCamera, createMapLayer, NAME_LABEL_DEPTH, NAME_LABEL_STYLE, type MapLayer } from './map-layer';
import { groupPartyReplay, reducePartyReplay } from './party-replay';
import { REPLAY_OUTRO_MS } from './replay';
import { lookIdsFor, replayLookOf, type LookMap, type ReplayLook } from './replay-looks';
import { serverNowMs } from './server-clock';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;
type ScenicDungeon = Dungeon<DungeonSiteId>;
type SeatLook = { id: string; gladiatorId: string | null; name: string; role: PartyRole; seat: number | null;
  silhouettes: readonly string[] } & ReplayLook;
type Unit = SeatLook & {
  feet: Point; facing: Direction; scale: number; tint: number | null; creature: string | null;
  action: ActionId; animationMs: number; alpha: number; hp: number | null; max: number | null;
};
type Enemy = { id: string; ordinal: DungeonFightOrdinal; name: string; creature: string; feet: Point; scale: number; tint: number | null; facing: Direction };
type EnemyGroup = { ordinal: DungeonFightOrdinal; point: JourneyPoint; partyAnchor: Point; partyFacing: Direction; units: Enemy[] };
type Impact = { target: string; effect: EffectId; elapsedMs: number; sweep: boolean };
type DungeonFrame = {
  routePoint: JourneyPoint | null; follow: Point; party: Unit[]; enemies: Unit[]; waiting: Enemy[];
  battle: { ordinal: DungeonFightOrdinal; elapsedMs: number; battleId: string } | null; impacts: Impact[];
};

const HIRED = { 'a hired Guard': 'guard', 'a hired Striker': 'striker', 'a hired Skirmisher': 'skirmisher' } as const;
const FIGHTS = ['encounter-1', 'encounter-2', 'encounter-3', 'search-4'] as const;
const MAJOR_TINT = 0xe69e90;
const REACTION_MS = 380;
const IMPACT_MS = 260;
/** The loader key of the dye details (2.0.4). */
const DYE_DETAILS = 'dye-details';

function actorNamed(world: WorldSnapshot | null, name: string): PublicActor | undefined {
  const matching = world?.actors.filter(actor => actor.name === name);
  return matching?.length === 1 ? matching[0] : undefined;
}

/** A party member's look: the replay's fixed snapshot when it has one, else the public actor's (2.0.4: its worn extras too; a bot wears none). */
function partyLook(actor: PublicActor | undefined, gladiatorId: string | null, snapshot?: LookMap): ReplayLook {
  if (snapshot) return replayLookOf(gladiatorId ? snapshot.get(gladiatorId) : null);
  const bot = actor?.botTeam === 'ludus-nimbus';
  return { appearance: actor?.appearance ?? null, skin: bot ? null : actor?.looks?.skin ?? null, ...(!bot && actor?.looks ? { extras: actor.looks } : {}) };
}

/** The public departure label is the only lineup before a fight log. Exact world matches supply appearance and the team marker. */
export function dungeonDepartureParty(dungeon: ScenicDungeon, departure: string | null, world: WorldSnapshot | null, snapshot?: LookMap): SeatLook[] {
  const prefix = `Enter ${dungeon.name} with `;
  if (!departure?.startsWith(prefix)) return [];
  const names = departure.slice(prefix.length).split(', '), tail = names.pop() ?? '';
  // Names may themselves include " and ". Prefer the split with the most exact public matches or known hired labels.
  const match = (name: string) => Number(Object.hasOwn(HIRED, name) || !!actorNamed(world, name));
  const splits = [...tail.matchAll(/ and /g)].map(({ index }) => [tail.slice(0, index), tail.slice(index + 5)]);
  const pair = splits.sort((a, b) => match(b[0]) + match(b[1]) - match(a[0]) - match(a[1]))[0];
  names.push(...(pair ?? [tail]));
  if (names.length > 3 || names.some(name => !name.trim())) return [];
  return names.map((name, seat) => {
    if (Object.hasOwn(HIRED, name)) {
      const role: HiredRole = HIRED[name as keyof typeof HIRED];
      const silhouettes = Object.values(dungeon.hired[role].equipment).filter((id): id is string => id !== null);
      return { id: `hired:${seat}`, name: name.slice(2).replace(/^h/, 'H'), seat, role: 'hireling', gladiatorId: null, appearance: null, skin: null, silhouettes };
    }
    const actor = actorNamed(world, name);
    return { id: actor?.gladiatorId ?? `departure:${seat}`, gladiatorId: actor?.gladiatorId ?? null, name, seat,
      role: actor?.botTeam === 'ludus-nimbus' ? 'bot' : 'gladiator', ...partyLook(actor, actor?.gladiatorId ?? null, snapshot), silhouettes: actor?.equipmentSilhouettes ?? [] };
  });
}

/** Later room logs can have fewer fighters. Wait for the first roster or a complete public departure match. */
export function dungeonReplayLookIds(dungeon: ScenicDungeon, departure: string | null, world: WorldSnapshot | null, firstFight?: PartyBattleLog): string[] | null {
  if (firstFight) return lookIdsFor(firstFight);
  const seats = dungeonDepartureParty(dungeon, departure, world);
  if (seats.length === 0 || seats.some(seat => seat.role !== 'hireling' && !seat.gladiatorId)) return null;
  return seats.flatMap(seat => seat.gladiatorId ? [seat.gladiatorId] : []);
}

/** Seat zero leads. Travel rows trail the facing; battle rows stagger down the field for readable silhouettes. */
export function dungeonFormation(origin: Point, facing: Direction, seat: number, fighting: boolean): Point {
  const right = facing === 'se' || facing === 'ne';
  const down = facing === 'se' || facing === 'sw';
  return { x: origin.x + (right ? -1 : 1) * seat * 20, y: origin.y + (fighting || !down ? 1 : -1) * seat * 14 };
}

export function dungeonEnemyGroups(dungeon: ScenicDungeon, journey: JourneyMap): EnemyGroup[] {
  return FIGHTS.map((point, i) => {
    const ordinal = (i + 1) as DungeonFightOrdinal, spot = journey.encounters[i];
    const major = ordinal === 4;
    const tile = spot?.enemy ?? journey.points['search-4'];
    const anchor = tileCentre(tile.x, tile.y), facing = major ? 'sw' : spot.enemyFacing;
    const partyAnchor = major ? { x: anchor.x - 72, y: anchor.y } : tileCentre(spot.gladiator.x, spot.gladiator.y);
    const units = (major ? [dungeon.major] : dungeon.rooms[i]).map((monster, index): Enemy => ({
      id: `waiting:${ordinal}:${index}`, ordinal, name: monster.name, creature: monster.creature, facing,
      feet: dungeonFormation(anchor, facing, index, true), scale: major ? 2 : 1, tint: major ? MAJOR_TINT : null,
    }));
    return { ordinal, point, partyAnchor, partyFacing: major ? 'se' : spot.facing, units };
  });
}

function recordedLook(unit: PartyCombatant, world: WorldSnapshot | null, snapshot?: LookMap): SeatLook {
  const actor = unit.gladiatorId ? world?.actors.find(candidate => candidate.gladiatorId === unit.gladiatorId) : undefined;
  return { id: unit.id, gladiatorId: unit.gladiatorId, name: unit.name, seat: unit.seat, role: unit.role,
    ...partyLook(actor, unit.gladiatorId, snapshot), silhouettes: unit.equipmentSilhouettes };
}

function idleEnemy(enemy: Enemy, now: number): Unit {
  return { ...enemy, gladiatorId: null, role: enemy.ordinal === 4 ? 'major' : 'monster', seat: null, silhouettes: [], appearance: null, skin: null,
    action: 'idle', animationMs: now + enemy.ordinal * 370 + (enemy.feet.y % 100), hp: null, max: null, alpha: 1 };
}

function reaction(event: PartyAttack): ActionId {
  if (event.defend) return 'defend';
  if (event.evade || !event.hit) return 'evade';
  return 'hit';
}

function animationFor(log: PartyBattleLog, frame: ReturnType<typeof reducePartyReplay>, unit: PartyCombatant, hp: number, elapsed: number) {
  if (frame.result) return { action: hp === 0 ? 'defeat' : unit.side === frame.result.winnerSide ? 'victory' : 'idle', animationMs: elapsed - log.durationMs } as const;
  const groups = groupPartyReplay(log);
  for (let i = frame.groupIndex; i >= 0; i -= 1) {
    const group = groups[i], animationMs = elapsed - group.elapsedMs;
    if (animationMs >= REACTION_MS) break;
    const attack = group.events.some(event => event.kind === 'attack' && event.attackerId === unit.id);
    const hit = group.events.find((event): event is PartyAttack => event.kind === 'attack' && event.defenderId === unit.id);
    if (hp === 0) return { action: 'defeat' as const, animationMs: hit ? animationMs : REACTION_MS };
    if (attack) return { action: 'attack' as const, animationMs };
    if (hit) return { action: reaction(hit), animationMs };
  }
  return hp === 0 ? { action: 'defeat' as const, animationMs: REACTION_MS } : { action: 'idle' as const, animationMs: elapsed };
}

/** Derive a seekable map picture from published state. The camera and sprites only draw this picture. */
export function dungeonFrame(dungeon: ScenicDungeon, journey: JourneyMap, state: DungeonSceneState, departure: string | null,
  world: WorldSnapshot | null, speed: number, options: { reduced?: boolean; replay?: boolean; groups?: EnemyGroup[]; snapshot?: LookMap } = {}): DungeonFrame {
  const groups = options.groups ?? dungeonEnemyGroups(dungeon, journey);
  const { route, fight, displayNowMs: now } = state;
  const pose = route ? gladiatorPose(journey, route, speed, { wander: !options.reduced && !options.replay }) : null;
  let anchor = pose ? worldToScreen(pose.x, pose.y) : tileCentre(journey.points.start.x, journey.points.start.y);
  if (route?.to === 'search-4') {
    const stage = groups[3].partyAnchor;
    if (!pose?.walking) {
      anchor = stage;
    } else if (journey.encounters.length === 3) {
      // In the original dungeons, the final search point is the major's own tile.
      anchor = { ...anchor, x: Math.min(anchor.x, stage.x) };
    } else {
      // The party's marked tile is beside the major. Ease the short offset into formation near arrival,
      // keeping the walked route intact when the party approaches from either side of the screen.
      const target = journey.points['search-4'];
      const arrival = tileCentre(target.x, target.y);
      const distance = Math.hypot(anchor.x - arrival.x, anchor.y - arrival.y);
      const blend = Math.max(0, 1 - distance / 16);
      anchor = { x: anchor.x + (stage.x - arrival.x) * blend, y: anchor.y + (stage.y - arrival.y) * blend };
    }
  }
  let follow = pose?.follow ? worldToScreen(pose.follow.x, pose.follow.y) : anchor;
  const drawingFight = fight && route?.then === 'fight' && FIGHTS[fight.ordinal - 1] === route.to;
  const after = fight ? fight.elapsedMs - fight.log.durationMs - REPLAY_OUTRO_MS : 0;
  const fadingWin = fight?.log.winnerSide === 0 && !options.reduced && after < CREATURE_FADE_MS;
  const battle = drawingFight && (after <= 0 || fadingWin) && fight.elapsedMs >= 0 ? fight : null;
  const stoppedAt = state.stages.find(stage => stage.outcome === 'defeat')?.ordinal;
  const waiting = groups.flatMap(group => {
    if (group.ordinal === battle?.ordinal) return [];
    const stage = state.stages.find(value => value.ordinal === group.ordinal);
    return stage?.outcome === 'victory' ? [] : group.units;
  });
  const picture: DungeonFrame = { routePoint: route?.to ?? null, follow, party: [], enemies: [], waiting, battle: null, impacts: [] };
  if (battle) {
    const { log, elapsedMs, ordinal } = battle;
    const { partyAnchor, partyFacing, units: seats } = groups[ordinal - 1];
    const mid = seats[0].feet;
    follow = { x: (partyAnchor.x + mid.x) / 2, y: (partyAnchor.y + mid.y) / 2 + 10 };
    const frame = reducePartyReplay(log, elapsedMs);
    let enemySeat = 0;
    log.participants.forEach((unit, index) => {
      const friendly = unit.side === 0, hp = frame.hp[index];
      const enemy = friendly ? null : seats[enemySeat++];
      const facing = friendly ? partyFacing : enemy?.facing ?? 'sw';
      const feet = friendly ? dungeonFormation(partyAnchor, facing, unit.seat ?? index, true) : { ...(enemy?.feet ?? mid) };
      const animation = animationFor(log, frame, unit, hp, elapsedMs);
      if (!options.reduced && animation.action === 'attack') {
        const right = facing === 'se' || facing === 'ne';
        feet.x += (right ? 1 : -1) * Math.round(8 * Math.sin(Math.PI * Math.min(1, animation.animationMs / REACTION_MS)));
      }
      const creature = friendly ? null : /^creature:([a-z0-9-]+):/.exec(unit.id)?.[1] ?? enemy?.creature ?? null;
      const major = unit.role === 'major';
      (friendly ? picture.party : picture.enemies).push({ ...recordedLook(unit, world, options.snapshot), ...animation, feet, facing, creature,
        scale: major ? 2 : 1, tint: major ? MAJOR_TINT : null, hp, max: unit.maxHealth,
        alpha: !friendly && after > 0 ? Math.max(0, 1 - after / CREATURE_FADE_MS) : 1 });
    });
    const since = frame.group ? elapsedMs - frame.group.elapsedMs : Infinity;
    if (!frame.finished && since < IMPACT_MS) {
      picture.impacts = (frame.group?.events ?? []).flatMap(event => event.kind === 'attack' ? [{ target: event.defenderId,
        effect: event.defend ? 'defend' : event.evade || !event.hit ? 'evade' : event.critical ? 'critical' : 'hit', elapsedMs: since, sweep: event.sweep }] : []);
    }
    return { ...picture, follow, battle: { ordinal, elapsedMs, battleId: log.battleId } };
  }
  if (!pose) return picture;
  const alpha = route?.then !== 'leave' ? 1 : options.reduced ? 0 : Math.max(0, 1 - route.walkedMs / CREATURE_FADE_MS);
  if (!alpha) return picture;
  const known = state.party;
  let roster: SeatLook[];
  if (fight) {
    const logged = fight.log.participants.filter(unit => unit.side === 0);
    const standing = logged.filter(unit => known.find(health => health.unitId === unit.id)?.hp !== 0);
    // At the safe point the last room's whole surviving lineup may have been knocked out together.
    roster = (standing.length ? standing : stoppedAt || route?.then === 'rest' ? logged : []).map(unit => recordedLook(unit, world, options.snapshot));
  } else {
    roster = dungeonDepartureParty(dungeon, departure, world, options.snapshot).filter(unit => known.find(health => health.unitId === unit.id || health.name === unit.name)?.hp !== 0);
    if (!roster.length) roster = known.filter(unit => unit.hp > 0).map((unit, seat) => {
      const actor = world?.actors.find(candidate => candidate.gladiatorId === unit.unitId);
      return { id: unit.unitId, gladiatorId: unit.role === 'hireling' ? null : unit.unitId, name: unit.name, role: unit.role,
        seat, ...partyLook(actor, unit.role === 'hireling' ? null : unit.unitId, options.snapshot), silhouettes: actor?.equipmentSilhouettes ?? [] };
    });
  }
  picture.party = roster.map((unit, i) => {
    const health = known.find(value => value.unitId === unit.id || value.name === unit.name);
    const action = pose.action === 'fight' ? 'idle' : pose.action;
    return { ...unit, action, animationMs: (pose.animMs ?? now) + i * 95, facing: pose.facing,
      feet: dungeonFormation(anchor, pose.facing, i, !pose.walking), scale: 1, tint: null, creature: null,
      hp: health?.hp ?? null, max: health?.max ?? null, alpha };
  });
  return picture;
}

/** The party's leader: seat zero of the revealed fight, else of the departure. */
function dungeonLeader(dungeon: ScenicDungeon, departure: string | null, world: WorldSnapshot | null, fight: DungeonSceneState['fight'], snapshot?: LookMap): SeatLook | undefined {
  const recorded = fight?.log.participants.find(unit => unit.side === 0 && unit.seat === 0);
  return recorded ? recordedLook(recorded, world, snapshot) : dungeonDepartureParty(dungeon, departure, world, snapshot)[0];
}

/** 2.0.4: when the leader's look next changes by a dye's end (at most an hour away, `dyeWait`), as a time; null with no dye. */
export function dungeonLeaderRelookAt(dungeon: ScenicDungeon, departure: string | null, world: WorldSnapshot | null, fight: DungeonSceneState['fight'], snapshot: LookMap | undefined,
  nowMs: number): number | null {
  const unit = dungeonLeader(dungeon, departure, world, fight, snapshot);
  const wait = dyeWait(nextDyeEndMs([unit?.role === 'gladiator' ? unit.extras : undefined], nowMs), nowMs);
  return wait === null ? null : nowMs + wait;
}

/** `nowMs` (2.0.4) is when the leader's dyes are judged (a dye that has ended is not drawn). */
export function dungeonLeaderLook(dungeon: ScenicDungeon, departure: string | null, world: WorldSnapshot | null, fight: DungeonSceneState['fight'], snapshot?: LookMap, manifest?: AssetManifest,
  nowMs: number = serverNowMs()): GladiatorLook {
  const unit = dungeonLeader(dungeon, departure, world, fight, snapshot);
  const key = unit?.id ?? 'dungeon-party';
  const gladiator = unit?.role === 'gladiator';
  return { key, name: unit?.name ?? 'Party leader', ...lookFor(unit?.appearance ?? null, key, unit?.silhouettes ?? [], gladiator ? unit.skin : null, manifest,
    gladiator ? activeExtras(unit.extras, nowMs) : NO_EXTRAS) };
}

/**
 * How a dungeon unit is drawn at `nowMs`: a hireling in the neutral NPC grey; a gladiator with its skin and (2.0.4) its worn extras
 * (weapon skin, eyes, the dyes still running); a bot in its plain look.
 */
export function dungeonUnitLook(unit: Pick<SeatLook, 'id' | 'role' | 'gladiatorId' | 'appearance' | 'skin' | 'extras' | 'silhouettes'>, manifest: AssetManifest,
  nowMs: number): DrawnLook & { dyes: Readonly<Record<string, DyeId>> } {
  if (unit.role === 'hireling') {
    const layers = layersFor(unit.silhouettes);
    return { layers, sleepLayers: layers, tint: { ...tintFor(unit.id), cloth: NPC_CLOTH }, dyes: {} };
  }
  const gladiator = unit.role === 'gladiator';
  const look = lookFor(unit.appearance, unit.gladiatorId ?? unit.id, unit.silhouettes, gladiator ? unit.skin : null, manifest,
    gladiator ? activeExtras(unit.extras, nowMs) : NO_EXTRAS);
  return { layers: look.layers, sleepLayers: look.layers, tint: look.tint, dyes: look.dyes };
}

/**
 * The actor atlases the dungeon loads for a picture: the gladiator and gear atlases, and (2.0.4) the pets atlas only when someone
 * drawn wears a weapon skin, equipment eyes or dye boots. Whether the dye details are needed comes with it.
 */
export function dungeonArt(frame: DungeonFrame, manifest: AssetManifest, nowMs: number): { atlases: string[]; dyes: boolean } {
  const looks = [...frame.party, ...frame.enemies].filter(unit => !unit.creature).map(unit => dungeonUnitLook(unit, manifest, nowMs));
  return { atlases: lookAtlasKeys(manifest, looks), dyes: looks.some(drawsDye) };
}

/** A drawn unit; `eyes` caches, per body frame, the layers an eyes look shows (null without eyes). */
type Painted = { container: PhaserNS.GameObjects.Container; layers: { id: string; prefix: string; sprite: Sprite }[];
  label: PhaserNS.GameObjects.Text; bar: PhaserNS.GameObjects.Graphics; key: string; eyes: Map<string, ReadonlySet<string>> | null };
export type DungeonSceneDebug = DungeonFrame & { ready: boolean; phase: DungeonSceneState['phase'] | null;
  displayNowMs: number | null; following: boolean; camera: ReturnType<ReturnType<typeof createMapCamera>['view']> };
type SceneInput = { state: DungeonSceneState; departure: string | null; world: WorldSnapshot | null; replay: boolean; paused: boolean; reduced: boolean; snapshot?: LookMap };
export type DungeonSceneHandle = { dispose(): void; ready(): boolean; debug(): DungeonSceneDebug | null };
type SceneDeps = {
  manifest: AssetManifest; atlasData: Record<string, unknown>; assetBase: string; dungeon: ScenicDungeon; input: () => SceneInput; bridge: SceneBridge;
  onReady(): void; onError(reason: 'assets' | 'error', message: string): void;
};

/** Renders only the view clock, with a shared map/camera layer and local atlas sprites. */
export function createDungeonScene(P: Phaser, deps: SceneDeps): { scene: PhaserNS.Scene; handle: DungeonSceneHandle } {
  const { manifest, dungeon } = deps;
  const map = manifest.maps.find(item => item.id === dungeon.map);
  if (!map?.expedition) throw new Error(`Missing dungeon map ${dungeon.map}`);
  const journey = journeyMap(map);
  // The party renderer's final approach was named search-4 when its boss used the final search spot.
  if (journey.encounters.length === 4) journey.points['search-4'] = journey.points['encounter-4'];
  const groups = dungeonEnemyGroups(dungeon, journey), gladiator = manifest.actors.gladiator;
  const sprites = new Map<string, Painted>(), effects: Sprite[] = [];
  let ready = false, disposed = false, failed = false, snap = true;
  let layer: MapLayer | null = null, current: SceneInput | null = null, frame: DungeonFrame | null = null;
  /** 2.0.4: the dye details once loaded; when the drawn looks next change by a dye's end (at least hourly); art loading at runtime. */
  let details: DyeDetails | null = dyeDetailsNow(deps.assetBase), relookAt = Infinity, loadingArt = false, artFailed = false;
  /** Drops a unit's sprites; a dyed texture nobody else draws goes with them. */
  const destroyView = (view: Painted) => {
    const textures = view.layers.map(item => item.sprite.texture.key);
    view.container.destroy(); view.label.destroy(); view.bar.destroy();
    releaseTextures(scene, textures);
  };

  class DungeonMapScene extends P.Scene {
    constructor() { super({ key: 'dungeon' }); }

    init() {
      this.events.once(P.Scenes.Events.DESTROY, dispose);
      const repaint = () => layer?.paint();
      this.renderer.on(P.Renderer.Events.RESTORE_WEBGL, repaint);
      this.events.once(P.Scenes.Events.DESTROY, () => this.renderer.off(P.Renderer.Events.RESTORE_WEBGL, repaint));
      this.events.on(P.Scenes.Events.WAKE, () => { snap = true; });
    }

    preload() {
      // 2.0.4: the pets atlas and the dye details only when the first picture draws them (a later look loads them then).
      const art = this.firstArt();
      for (const key of new Set([...art.atlases, 'creatures', 'effects', journey.map.tilesAtlas, journey.map.propsAtlas])) {
        const atlas = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${atlas.image}`, deps.atlasData[atlas.data] as object);
      }
      if (!details && art.dyes) this.load.json(DYE_DETAILS, `${deps.assetBase}${gladiator.dyes.details}`);
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (file.key !== DYE_DETAILS) fail('assets', `could not load ${file.key}`); });
    }

    /** The art the first picture needs (the base atlases alone when the input cannot be read yet). */
    firstArt(): { atlases: string[]; dyes: boolean } {
      try {
        const input = deps.input();
        const first = dungeonFrame(dungeon, journey, input.state, input.departure, input.world, gladiator.walk.tilesPerSecond,
          { groups, reduced: input.reduced, replay: input.replay, snapshot: input.snapshot });
        return dungeonArt(first, manifest, serverNowMs());
      } catch {
        return { atlases: lookAtlasKeys(manifest, []), dyes: false };
      }
    }

    create() {
      if (failed || disposed) return;
      try {
        this.cameras.main.setBackgroundColor(mapBackdrop(journey.map.id));
        layer = createMapLayer(P, this, manifest, journey.map);
        if (!details && this.cache.json.exists(DYE_DETAILS)) {
          details = this.cache.json.get(DYE_DETAILS) as DyeDetails;
          keepDyeDetails(deps.assetBase, details);
        }
        camera.start(tileCentre(journey.points.start.x, journey.points.start.y));
        ready = true;
        this.tick();
        deps.onReady();
      } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    update() {
      if (!ready || disposed || failed || document.visibilityState === 'hidden' || deps.input().paused) return;
      try { this.tick(); } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    tick() {
      const next = deps.input();
      // 2.0.4: a dye ended (or the hourly check is due): the same picture is painted again with the looks of now.
      if (serverNowMs() >= relookAt && frame) { relookAt = Infinity; this.paint(frame, next.state.displayNowMs, next.reduced); }
      if (next !== current || !frame) {
        current = next;
        frame = dungeonFrame(dungeon, journey, next.state, next.departure, next.world, gladiator.walk.tilesPerSecond,
          { groups, reduced: next.reduced, replay: next.replay, snapshot: next.snapshot });
        layer?.update(next.state.displayNowMs, next.reduced);
        this.paint(frame, next.state.displayNowMs, next.reduced);
      }
      if (camera.following()) camera.follow(frame.follow, snap);
      snap = false;
      layer?.occlude(frame.party[0]?.feet ?? null);
    }

    paint(frame: DungeonFrame, now: number, reduced: boolean) {
      const drawn = [...frame.party, ...frame.enemies, ...frame.waiting.map(enemy => idleEnemy(enemy, now))];
      const ids = new Set(drawn.map(unit => unit.id));
      for (const [id, view] of sprites) {
        if (ids.has(id)) continue;
        destroyView(view); sprites.delete(id);
      }
      const labels: LabelBox[] = [];
      const wallNow = serverNowMs();
      for (const unit of drawn) this.drawUnit(unit, labels, reduced, wallNow);
      const dyeEnd = nextDyeEndMs(drawn.filter(unit => unit.role === 'gladiator').map(unit => unit.extras), wallNow);
      const wait = dyeWait(dyeEnd, wallNow);
      relookAt = wait === null ? Infinity : wallNow + wait;
      let index = 0;
      if (!reduced) for (const impact of frame.impacts) {
        const target = drawn.find(unit => unit.id === impact.target);
        if (!target) continue;
        const animation = manifest.animations[manifest.effects[impact.effect]];
        const name = animation.frames[frameIndex(animation, impact.elapsedMs)];
        const sprite = effects[index] ?? (effects[index] = this.add.sprite(0, 0, 'effects', name).setDepth(NAME_LABEL_DEPTH + 2));
        sprite.setFrame(name).setPosition(target.feet.x, target.feet.y - 22 * target.scale).setVisible(true);
        if (impact.sweep) sprite.setTint(MAJOR_TINT); else sprite.clearTint();
        index++;
      }
      for (; index < effects.length; index += 1) effects[index].setVisible(false);
    }

    /**
     * A look whose art is not here yet is drawn in its plain look until its atlases (the pets atlas) load, and undyed until the dye
     * details load; then the picture is painted again. Art that failed to load is not asked for again.
     */
    lookNow(unit: Unit, nowMs: number): DrawnLook & { dyes: Readonly<Record<string, DyeId>> } {
      const look = dungeonUnitLook(unit, manifest, nowMs);
      if (!lookArtReady(this, manifest, look, details) && !loadingArt && !artFailed) {
        loadingArt = true;
        void loadLookArt(this, manifest, deps.atlasData, deps.assetBase, look).then(loaded => { details ??= loaded; }, () => { artFailed = true; })
          .then(() => { loadingArt = false; this.repaint(); });
      }
      return lookArtReady(this, manifest, { ...look, dyes: {} }, details) ? look : dungeonUnitLook({ ...unit, extras: undefined }, manifest, nowMs);
    }

    /** Paints the current picture again (new art arrived). */
    repaint() {
      if (frame && ready && !disposed && !failed) this.paint(frame, current?.state.displayNowMs ?? 0, current?.reduced ?? false);
    }

    drawUnit(unit: Unit, labels: LabelBox[], reduced: boolean, nowMs: number) {
      const creature = manifest.actors.creatures.find(value => value.id === unit.creature);
      const look = creature ? null : this.lookNow(unit, nowMs);
      const dyes = look ? dyesDrawn(look, details) : {};
      const layers = look ? look.layers : [''], atlasOf = (id: string) => creature?.atlas ?? layerAtlas(id, manifest);
      const textureOf = (id: string) => creature ? creature.atlas : Object.hasOwn(dyes, atlasLayer(id)) ? dyedTextureKey(atlasLayer(id), dyes[atlasLayer(id)]) : atlasOf(id);
      const weapon = equippedWeapon(unit.silhouettes);
      const variant = unit.action === 'attack' && weapon ? gladiator.attackVariants[weapon] : undefined;
      const back = unit.facing === 'ne' || unit.facing === 'nw';
      const creatureAction = creature?.animations[unit.action as keyof typeof creature.animations];
      const directions = creature ? creatureAction ?? creature.animations.idle! : gladiator.animations[variant || unit.action];
      const animation = manifest.animations[back && directions.ne ? directions.ne : directions.se];
      const milliseconds = reduced ? (unit.action === 'defeat' ? Number.MAX_SAFE_INTEGER : 0) : unit.animationMs;
      const frame = animation.frames[frameIndex(animation, milliseconds)];
      const lookKey = [...layers.map(textureOf), ...layers, look?.tint.skin, look?.tint.cloth, look?.tint.hair, unit.tint].join('|');
      let view = sprites.get(unit.id);
      if (view?.key !== lookKey) {
        const old = view;
        const art = layers.map(id => {
          const prefix = atlasLayer(id);
          const drawn = creature ? { texture: creature.atlas, tint: null } : drawnLayer(this, manifest, id, dyes, details);
          const sprite = this.add.sprite(0, 0, drawn.texture, creature ? frame : frame.replace(/^body\//, `${prefix}/`));
          const tintKey = look ? drawn.tint : null;
          if (unit.tint !== null) sprite.setTint(unit.tint);
          else if (tintKey && look) sprite.setTint(look.tint[tintKey]);
          return { id, prefix, sprite };
        });
        if (old) destroyView(old);
        view = { key: lookKey, layers: art, container: this.add.container(0, 0, art.map(item => item.sprite)),
          label: this.add.text(0, 0, '', NAME_LABEL_STYLE).setOrigin(0.5, 1).setDepth(NAME_LABEL_DEPTH).setResolution(2),
          bar: this.add.graphics().setDepth(NAME_LABEL_DEPTH + 1), eyes: layers.some(id => atlasLayer(id) !== id) ? new Map() : null };
        sprites.set(unit.id, view);
      }
      for (const { prefix, sprite } of view.layers) {
        const name = creature ? frame : frame.replace(/^body\//, `${prefix}/`);
        if (sprite.frame.name !== name) sprite.setFrame(name);
      }
      // An eyes look shows its weapon and shield behind or in front as the pose turns (cached per look and frame).
      if (view.eyes) {
        const suffix = frame.replace(/^body\//, '');
        let shown = view.eyes.get(suffix);
        if (!shown) view.eyes.set(suffix, shown = eyeShownLayers(layers, suffix));
        for (const { id, sprite } of view.layers) if (sprite.visible !== shown.has(id)) sprite.setVisible(shown.has(id));
      }
      const x = Math.round(unit.feet.x), y = Math.round(unit.feet.y), flipped = unit.facing === 'sw' || unit.facing === 'nw';
      view.container.setPosition(x, y).setDepth(y).setScale(flipped ? -unit.scale : unit.scale, unit.scale).setAlpha(unit.alpha);
      view.label.setText(unit.role === 'bot' ? `${unit.name} · BOT` : unit.name).setAlpha(unit.alpha);
      // Show friendly names and the distinct major. Ordinary enemies in a tight group share the space with fight effects.
      const labelVisible = !creature || unit.role === 'major';
      view.label.setVisible(labelVisible);
      if (labelVisible) {
        const box = { x, y: y - (unit.action === 'defeat' ? 20 : 45 * unit.scale), width: view.label.width, height: view.label.height };
        for (const above of labels) box.y = clearOfLabel(box, above);
        view.label.setPosition(box.x, box.y);
        labels.push(box);
      }
      view.bar.clear().setAlpha(unit.alpha);
      if (unit.hp !== null && unit.max) {
        view.bar.fillStyle(0x1a1423, 1).fillRect(x - 13, y + 4, 26, 4);
        view.bar.fillStyle(creature ? 0xd78175 : 0x8ad399, 1).fillRect(x - 12, y + 5, Math.round(24 * unit.hp / unit.max), 2);
      }
    }
  }

  const scene = new DungeonMapScene();
  const camera = createMapCamera(P, scene, { map, zoom: ZOOM_STEP, bridge: deps.bridge, reducedMotion: () => deps.input().reduced,
    live: () => ready && !disposed && !failed });
  function fail(reason: 'assets' | 'error', message: string) {
    if (failed || disposed) return;
    failed = true;
    deps.onError(reason, message);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    camera.dispose();
  }
  return { scene, handle: {
    dispose, ready: () => ready && !disposed && !failed,
    debug: () => frame ? { ...frame, ready: ready && !disposed && !failed, phase: current?.state.phase ?? null,
      displayNowMs: current?.state.displayNowMs ?? null, following: camera.following(), camera: camera.view() } : null,
  } };
}
