import type * as PhaserNS from 'phaser';
import type { PartyBattleLog, PartyCombatant, PartyRole } from '@contracts/events';
import type { PublicActor, WorldSnapshot } from '@contracts/reads';
import type { DungeonSiteId } from '@contracts/commands';
import type { Dungeon, HiredRole } from '@domain/types';
import type { ActionId, AssetManifest, Direction, EffectId } from './assets';
import { lookFor } from './actors';
import { activeExtras, dyeWait, NO_EXTRAS, nextDyeEndMs } from './dye-looks';
import { lookAtlasKeys } from './look-art';
import type { SceneBridge } from './bridge';
import { ZOOM_STEP } from './camera';
import type { DungeonFightOrdinal, DungeonSceneState } from './dungeon-stage';
import type { GladiatorLook } from './expedition-scene';
import { gladiatorPose, journeyMap, type JourneyMap } from './expedition-path';
import { CREATURE_FADE_MS } from './expedition-creatures';
import type { JourneyPoint, RouteProgress } from './expedition-stage';
import { screenToWorld, tileCentre, worldToScreen, type Point } from './iso';
import { fightSide, petGround, PET_LAG_MS, routePoses, trailPet, type TrailFight } from './pet-trail';
import { createTripPetLayer, type PlacedPet, type TripPetDebug, type TripPetHooks, type TripPetLayer, type TripPetLook } from './trip-pets';
import { mapBackdrop } from './map-backdrops';
import { createMapCamera, createMapLayer, type MapLayer } from './map-layer';
import { IMPACT_MS, partyAnimation, REACTION_MS } from './party-actions';
import { createPartyPainter, MAJOR_TINT, partyArt, partyLook, partyUnitLook } from './party-painter';
import { reducePartyReplay } from './party-replay';
import { REPLAY_OUTRO_MS } from './replay';
import { lookIdsFor, type LookMap, type ReplayLook } from './replay-looks';
import { serverNowMs } from './server-clock';

type Phaser = typeof PhaserNS;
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
  /**
   * 2.0.7: how the drawn party stands: its formation's origin and facing, whether in rows (standing or fighting, not walking), and each
   * drawn member's place in it (by unit id).
   */
  formation?: { origin: Point; facing: Direction; rows: boolean; slots: Record<string, number> };
};

const HIRED = { 'a hired Guard': 'guard', 'a hired Striker': 'striker', 'a hired Skirmisher': 'skirmisher' } as const;
const FIGHTS = ['encounter-1', 'encounter-2', 'encounter-3', 'search-4'] as const;

function actorNamed(world: WorldSnapshot | null, name: string): PublicActor | undefined {
  const matching = world?.actors.filter(actor => actor.name === name);
  return matching?.length === 1 ? matching[0] : undefined;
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
      const animation = partyAnimation(log, frame, unit, hp, elapsedMs);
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
    const slots = Object.fromEntries(log.participants.flatMap((unit, index) => unit.side === 0 ? [[unit.id, unit.seat ?? index]] : []));
    return { ...picture, follow, battle: { ordinal, elapsedMs, battleId: log.battleId },
      formation: { origin: partyAnchor, facing: partyFacing, rows: true, slots } };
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
  picture.formation = { origin: anchor, facing: pose.facing, rows: !pose.walking, slots: Object.fromEntries(roster.map((unit, i) => [unit.id, i])) };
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

/** How a dungeon unit is drawn at `nowMs` (src/game/party-painter.ts). */
export const dungeonUnitLook = partyUnitLook;

/**
 * The actor atlases the dungeon loads for a picture: the gladiator and gear atlases, and (2.0.4) the pets atlas only when someone
 * drawn wears a weapon skin, equipment eyes or dye boots. Whether the dye details are needed comes with it.
 */
export function dungeonArt(frame: DungeonFrame, manifest: AssetManifest, nowMs: number): { atlases: string[]; dyes: boolean } {
  return partyArt([...frame.party, ...frame.enemies], manifest, nowMs);
}

export type DungeonSceneDebug = DungeonFrame & { ready: boolean; phase: DungeonSceneState['phase'] | null;
  displayNowMs: number | null; following: boolean; camera: ReturnType<ReturnType<typeof createMapCamera>['view']>;
  /** 2.0.7: the pets drawn beside their owners' seats, the leader's trail in map tiles, and the pet atlases that failed to load. */
  pets: TripPetDebug[]; petTrail: { x: number; y: number } | null; petAtlasesFailed: string[]; petLife: ReturnType<TripPetLayer['debug']>['life'] };
/**
 * 2.0.7 (plan Task 11): the pets that came along on this run, by their owner's gladiator id (each as its owner's trip started it), and
 * where the view says the party is at any display time (for the trail).
 */
export type DungeonPets = { /** By the owner's lowercase gladiator id. */ looks: ReadonlyMap<string, TripPetLook>; routeAt(displayMs: number): RouteProgress | null };
type SceneInput = { state: DungeonSceneState; departure: string | null; world: WorldSnapshot | null; replay: boolean; paused: boolean; reduced: boolean; snapshot?: LookMap;
  pets?: DungeonPets | null };
export type DungeonSceneHandle = { dispose(): void; ready(): boolean; debug(): DungeonSceneDebug | null;
  /** 2.0.7: the pets' keyboard buttons, their bubble's Pet and hold. */
  pets: Pick<TripPetLayer, 'focus' | 'tap' | 'pet' | 'hold' | 'dismiss' | 'setBlocked'> };
type SceneDeps = {
  manifest: AssetManifest; atlasData: Record<string, unknown>; assetBase: string; dungeon: ScenicDungeon; input: () => SceneInput; bridge: SceneBridge;
  onReady(): void; onError(reason: 'assets' | 'error', message: string): void;
  /** 2.0.7: the pets' keyboard buttons and bubble on the page (as the camp's). */
  petHooks?: TripPetHooks;
};

/**
 * 2.0.7: a dungeon's ground for the pets (the map's walkable tiles less every room's fighters' spots; in an original dungeon also the
 * major's own tile and the party's tile beside it, 72 px to its left: one tile back on each axis) and where they wait during each of
 * its four fights (`fightSide`; null where no tile is clear).
 */
export function dungeonPetGround(journey: JourneyMap) {
  const boss = journey.points['search-4'];
  const bossParty = journey.encounters.length === 3 ? (() => { const d = screenToWorld(-72, 0); return { x: boss.x + Math.round(d.x), y: boss.y + Math.round(d.y) }; })() : null;
  const base = petGround(journey);
  const ground = (x: number, y: number) => base(x, y) && !(bossParty && ((x === boss.x && y === boss.y) || (x === bossParty.x && y === bossParty.y)));
  const sides = [0, 1, 2, 3].map(i => {
    const spot = journey.encounters[i];
    return spot ? fightSide(spot.gladiator, spot.enemy, ground) : bossParty ? fightSide(bossParty, boss, ground) : null;
  });
  return { ground, sides };
}

/** 2.0.7: how far a member's pet is from its seat (screen px), across the party's column. */
const BESIDE_PX = 28;
/**
 * 2.0.7: where a member's pet is beside its seat (screen px from the member's feet): across the formation's column (the way one seat
 * follows the last), on the side nearer the viewer, so it is drawn in front of its owner and never on the next seat.
 */
function besideSeat(facing: Direction, rows: boolean): Point {
  const step = dungeonFormation({ x: 0, y: 0 }, facing, 1, rows);
  const length = Math.hypot(step.x, step.y) || 1;
  const front = step.x >= 0 ? { x: -step.y, y: step.x } : { x: step.y, y: -step.x };
  return { x: (front.x / length) * BESIDE_PX, y: (front.y / length) * BESIDE_PX };
}

/**
 * 2.0.7: in a room's fight, each further pet waits this far (screen px) from the one before: a little toward the party, and a step
 * further from the viewer (the fight rows run the other way, toward the viewer, so the pets stay clear of them).
 */
const FIGHT_PET_STEP = { x: 6, y: -16 };

/**
 * 2.0.7: where each pet of the run is in a picture, only for an owner the picture draws. On the way each walks beside its own owner's
 * seat in the party's formation (doing what the leader's trail does: walking, standing or sitting); in a room's fight the leader's
 * trail (src/game/pet-trail.ts) goes to the side spot beside the party on screen, two tiles from the fighters, and the pets wait there
 * together in seat order, each a short step toward the party and away from the viewer from the one before (so a narrow view that shows
 * the first shows them all, clear of the fight rows).
 */
export function dungeonPetsAt(frame: DungeonFrame, /** By the owner's lowercase gladiator id. */ pets: ReadonlyMap<string, TripPetLook>, trail: { x: number; y: number; facing: Direction; action: PlacedPet['action']; hop: number }): PlacedPet[] {
  const formation = frame.formation;
  if (!formation) return [];
  const side = worldToScreen(trail.x, trail.y);
  const beside = besideSeat(formation.facing, formation.rows);
  const toward = Math.sign(formation.origin.x - side.x) || 1;
  const ranks = frame.party.flatMap(unit => (unit.gladiatorId && pets.has(unit.gladiatorId.toLowerCase()) && formation.slots[unit.id] !== undefined
    ? [formation.slots[unit.id]] : [])).sort((a, b) => a - b);
  return frame.party.flatMap(unit => {
    const look = unit.gladiatorId ? pets.get(unit.gladiatorId.toLowerCase()) : undefined;
    const slot = formation.slots[unit.id];
    if (!look || slot === undefined) return [];
    if (frame.battle) {
      const rank = ranks.indexOf(slot);
      return [{ ...look, ownerName: unit.name, feet: { x: side.x + rank * FIGHT_PET_STEP.x * toward, y: side.y + rank * FIGHT_PET_STEP.y },
        facing: trail.facing, action: trail.action, hop: trail.hop, alpha: unit.alpha }];
    }
    return [{ ...look, ownerName: unit.name, feet: { x: unit.feet.x + beside.x, y: unit.feet.y + beside.y },
      facing: unit.facing, action: trail.action, hop: trail.hop, alpha: unit.alpha }];
  });
}

/** Renders only the view clock, with a shared map/camera layer and local atlas sprites. */
export function createDungeonScene(P: Phaser, deps: SceneDeps): { scene: PhaserNS.Scene; handle: DungeonSceneHandle } {
  const { manifest, dungeon } = deps;
  const map = manifest.maps.find(item => item.id === dungeon.map);
  if (!map?.expedition) throw new Error(`Missing dungeon map ${dungeon.map}`);
  const journey = journeyMap(map);
  // The party renderer's final approach was named search-4 when its boss used the final search spot.
  if (journey.encounters.length === 4) journey.points['search-4'] = journey.points['encounter-4'];
  const groups = dungeonEnemyGroups(dungeon, journey), gladiator = manifest.actors.gladiator;
  const { ground, sides } = dungeonPetGround(journey);
  const poses = routePoses(journey, gladiator.walk.tilesPerSecond);
  let pets: TripPetLayer | null = null;
  let placed: PlacedPet[] = [];
  let petTrail: { x: number; y: number } | null = null;
  let ready = false, disposed = false, failed = false, snap = true;
  let layer: MapLayer | null = null, current: SceneInput | null = null, frame: DungeonFrame | null = null;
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
      painter.preloadDetails(this.load, art.dyes);
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (!painter.isDetailsFile(file)) fail('assets', `could not load ${file.key}`); });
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
        painter.adoptDetails();
        pets = createTripPetLayer(P, this, { manifest, atlasData: deps.atlasData, assetBase: deps.assetBase, live: () => ready && !disposed && !failed,
          hooks: deps.petHooks ?? null });
        camera.start(tileCentre(journey.points.start.x, journey.points.start.y));
        ready = true;
        this.tick();
        deps.onReady();
      } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    update(_time: number, delta: number) {
      if (!ready || disposed || failed || document.visibilityState === 'hidden') return;
      try {
        const input = deps.input();
        if (!input.paused) this.tick();
        // 2.0.7: a paused replay keeps its pets where they are, and their bubbles and hearts still answer.
        pets?.update(placed, { reduced: input.reduced, now: input.state.displayNowMs, delta, camera: this.cameras.main });
      } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    tick() {
      const next = deps.input();
      // 2.0.4: a dye ended (or the hourly check is due): the same picture is painted again with the looks of now.
      if (painter.relookDue() && frame) this.paint(frame, next.state.displayNowMs, next.reduced);
      if (next !== current || !frame) {
        current = next;
        frame = dungeonFrame(dungeon, journey, next.state, next.departure, next.world, gladiator.walk.tilesPerSecond,
          { groups, reduced: next.reduced, replay: next.replay, snapshot: next.snapshot });
        layer?.update(next.state.displayNowMs, next.reduced);
        this.paint(frame, next.state.displayNowMs, next.reduced);
        this.placePets(next, frame);
      }
      if (camera.following()) camera.follow(frame.follow, snap);
      snap = false;
      layer?.occlude(frame.party[0]?.feet ?? null);
    }

    /** 2.0.7: where the run's pets are in this picture (none without a pet that came along, or before the run). */
    placePets(input: SceneInput, frame: DungeonFrame) {
      placed = [];
      petTrail = null;
      const run = input.pets;
      if (!run?.looks.size || !input.state.route) return;
      const now = input.state.displayNowMs;
      const poseAt = poses(run.routeAt, !input.reduced && !input.replay);
      const fight = input.state.fight;
      const side = fight ? sides[fight.ordinal - 1] : null;
      const trailFight: TrailFight | null = fight && side
        ? { side, wonAtMs: fight.log.winnerSide === 0 ? now - fight.elapsedMs + fight.log.durationMs : null } : null;
      const at = trailPet(poseAt, now, { lagMs: PET_LAG_MS, fight: trailFight, walkable: ground, reduced: input.reduced, tilesPerSecond: gladiator.walk.tilesPerSecond });
      petTrail = { x: at.x, y: at.y };
      placed = dungeonPetsAt(frame, run.looks, at);
    }

    paint(frame: DungeonFrame, now: number, reduced: boolean) {
      const drawn = [...frame.party, ...frame.enemies, ...frame.waiting.map(enemy => idleEnemy(enemy, now))];
      painter.paint(drawn, frame.impacts, reduced);
    }

    /** Paints the current picture again (new art arrived). */
    repaint() {
      if (frame && ready && !disposed && !failed) this.paint(frame, current?.state.displayNowMs ?? 0, current?.reduced ?? false);
    }
  }

  const scene = new DungeonMapScene();
  const painter = createPartyPainter(P, scene, { manifest, atlasData: deps.atlasData, assetBase: deps.assetBase, repaint: () => scene.repaint(),
    options: { bar: 'feet', creatureNames: false } });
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
      displayNowMs: current?.state.displayNowMs ?? null, following: camera.following(), camera: camera.view(),
      pets: pets?.debug().pets ?? [], petTrail, petAtlasesFailed: pets?.debug().failed ?? [], petLife: pets?.debug().life ?? null } : null,
    pets: {
      focus: (id, open) => pets?.focus(id, open),
      tap: id => pets?.tap(id),
      pet: id => pets?.pet(id),
      hold: held => pets?.hold(held),
      dismiss: () => pets?.dismiss() ?? false,
      setBlocked: blocked => pets?.setBlocked(blocked),
    },
  } };
}
