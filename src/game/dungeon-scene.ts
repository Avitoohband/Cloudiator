import type * as PhaserNS from 'phaser';
import type { PartyBattleLog, PartyCombatant, PartyRole } from '@contracts/events';
import type { PublicActor, WorldSnapshot } from '@contracts/reads';
import type { DungeonSiteId } from '@contracts/commands';
import type { Dungeon, HiredRole } from '@domain/types';
import type { ActionId, AssetManifest, Direction, EffectId, MapData } from './assets';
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
import { fightSide, petGround, PET_LAG_MS, routePoses, seatPet, type SeatOwner, type SeatPetOptions, type TrailFight } from './pet-trail';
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
  /**
   * 2.0.7: the pets drawn beside their owners' seats, the first one's feet in map tiles (by its owner's seat: at the side spot in a fight),
   * and the pet atlases that failed to load.
   */
  pets: TripPetDebug[]; petTrail: { x: number; y: number } | null; petAtlasesFailed: string[]; petLife: ReturnType<TripPetLayer['debug']>['life'] };
/**
 * 2.0.7 (plan Task 11): the pets that came along on this run, by their owner's gladiator id (each as its owner's trip started it), and
 * where the view says the party is at any display time (for the trail), and the view's whole state then (for its members' seats).
 */
export type DungeonPets = { /** By the owner's lowercase gladiator id. */ looks: ReadonlyMap<string, TripPetLook>; routeAt(displayMs: number): RouteProgress | null;
  stateAt(displayMs: number): DungeonSceneState };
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

/**
 * 2.0.7: where a member's pet may sit beside its seat (screen px from its owner's feet), most wanted first: straight down the screen (in
 * front of its owner), else straight up, nearer as the ground needs, on its owner's feet as the last resort. Straight down or up, never
 * across: the next seat is 20 px across and 14 px up or down the screen, so the pet stays nearer its own owner than any other seat.
 */
export const SEAT_PET_PLACES: readonly Point[] = [18, 12, -18, -12, 6, -6, 0].map(y => ({ x: 0, y }));
/** 2.0.7: how much room (screen px) a pet's place keeps from the edge of the map's ground: more than an owner walks in 100 ms. */
const SEAT_ROOM_PX = 5;

/**
 * 2.0.7: whether a pet's place (screen px) is on the map's ground with `SEAT_ROOM_PX` of it all round, so a place that fits at each
 * 100 ms of a phase fits between them too.
 */
export function dungeonSeatFits(at: Point, ground: (x: number, y: number) => boolean): boolean {
  return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]].every(([dx, dy]) => {
    const w = screenToWorld(at.x + dx * SEAT_ROOM_PX, at.y + dy * SEAT_ROOM_PX);
    return ground(Math.floor(w.x), Math.floor(w.y));
  });
}

/**
 * 2.0.7: in a room's fight, each further pet waits about this far (screen px) from the one before: a little toward the party, and a step
 * further from the viewer (the fight rows run the other way, toward the viewer, so the pets stay clear of them).
 */
const FIGHT_PET_STEP = { x: 6, y: -16 };
/** 2.0.7: how far (screen px) a waiting pet stays from every fighter's feet (a member's as it strikes, too), and from the pet before it. */
const FIGHT_CLEAR_PX = 24;
const FIGHT_APART_PX = 12;

/**
 * 2.0.7: where each pet waits in each of a dungeon's four fights (map tiles), by rank (the order of its owner's seat): the first at the
 * fight's side spot (`dungeonPetGround`), each next as near as the ground allows to a short step from the one before (`FIGHT_PET_STEP`),
 * every one on the pet's ground, clear of every fighter and of the pets before it. Null where the fight has no side spot.
 */
export function dungeonFightSpots(groups: EnemyGroup[], ground: (x: number, y: number) => boolean, sides: readonly (Point | null)[]): (Point[] | null)[] {
  return groups.map((group, i) => {
    const side = sides[i];
    if (!side) return null;
    const at = worldToScreen(side.x, side.y);
    const fighters = [
      ...[0, 1, 2].flatMap(seat => { const p = dungeonFormation(group.partyAnchor, group.partyFacing, seat, true); return [{ x: p.x - 8, y: p.y }, { x: p.x + 8, y: p.y }]; }),
      ...group.units.map(unit => unit.feet),
    ];
    const toward = Math.sign(group.partyAnchor.x - at.x) || 1;
    const lattice: Point[] = [];
    for (let j = -12; j <= 12; j += 1) for (let k = -12; k <= 12; k += 1) lattice.push({ x: at.x + k * 4, y: at.y + j * 4 });
    const onGround = (p: Point) => { const w = screenToWorld(p.x, p.y); return ground(Math.floor(w.x), Math.floor(w.y)); };
    const spots: Point[] = [];
    for (let rank = 0; rank < 3; rank += 1) {
      const ideal = { x: at.x + rank * FIGHT_PET_STEP.x * toward, y: at.y + rank * FIGHT_PET_STEP.y };
      const best = lattice.filter(p => onGround(p) && fighters.every(f => Math.hypot(f.x - p.x, f.y - p.y) > FIGHT_CLEAR_PX)
        && spots.every(q => Math.hypot(q.x - p.x, q.y - p.y) >= FIGHT_APART_PX))
        .sort((a, b) => Math.hypot(a.x - ideal.x, a.y - ideal.y) - Math.hypot(b.x - ideal.x, b.y - ideal.y) || a.y - b.y || a.x - b.x)[0];
      if (!best) break;
      spots.push(best);
    }
    return spots.map(p => screenToWorld(p.x, p.y));
  });
}

/** 2.0.7: a dungeon's map as its scene walks it: its journey, with the major's fight on the last encounter's spot where it has four. */
export function dungeonJourney(map: MapData): JourneyMap {
  const journey = journeyMap(map);
  // The party renderer's final approach was named search-4 when its boss used the final search spot.
  if (journey.encounters.length === 4) journey.points['search-4'] = journey.points['encounter-4'];
  return journey;
}

/** 2.0.7: what the run's pets are drawn from (the scene's own input). */
export type DungeonPetInput = Pick<SceneInput, 'state' | 'departure' | 'world' | 'replay' | 'reduced' | 'snapshot' | 'pets'>;

/** 2.0.7: at most about this many pictures are kept for the run's pets (cleared when over, at a miss and at each new moment drawn). */
const PICTURES_KEPT = 4_000;

/**
 * 2.0.7: the run's pets on a dungeon's map, for each picture the scene draws (`frame`, from `input`): where each is, and the first one's
 * (by its owner's seat) feet in map tiles (the scene's debug). Each pet keeps its own place beside its owner's seat (`SEAT_PET_PLACES`),
 * moving exactly as its owner does; in a room's fight it walks over its ground to its own spot at the side (`dungeonFightSpots`), and after it
 * follows the party's track until the party next stops, then walks back to its place (src/game/pet-trail.ts `seatPet`). Pure: the view's
 * own state at any display time (`pets.stateAt`) places the same pets for every viewer at the same moment.
 */
export function dungeonPetWalker(dungeon: ScenicDungeon, journey: JourneyMap, tilesPerSecond: number, groups: EnemyGroup[] = dungeonEnemyGroups(dungeon, journey)) {
  const { ground, sides } = dungeonPetGround(journey);
  const spots = dungeonFightSpots(groups, ground, sides);
  const mapGround = (x: number, y: number) => journey.grid.walkable(x, y);
  const places = SEAT_PET_PLACES.map(p => screenToWorld(p.x, p.y));
  const fits = (at: Point) => { const p = worldToScreen(at.x, at.y); return dungeonSeatFits(p, mapGround); };
  const poses = routePoses(journey, tilesPerSecond);
  type Kept = DungeonPetInput & { run: DungeonPets; lineup: string; order: string[]; seats: Map<string, Pick<SeatPetOptions, 'ownerAt' | 'fightAt'>>;
    frames: Map<number, { frame: DungeonFrame; fight: DungeonSceneState['fight'] }> };
  let kept: Kept | null = null;
  // Where the members stand depends on the world only through who the departure names: a new world with the same lineup keeps what the
  // pets did (the world changes often on a live run).
  let named: { world: WorldSnapshot | null; snapshot: LookMap | undefined; departure: string | null; lineup: string } | null = null;
  const lineupOf = (input: DungeonPetInput) => {
    if (named?.world !== input.world || named.snapshot !== input.snapshot || named.departure !== input.departure) {
      named = { world: input.world, snapshot: input.snapshot, departure: input.departure,
        lineup: dungeonDepartureParty(dungeon, input.departure, input.world, input.snapshot).map(unit => unit.gladiatorId ?? unit.id).join(',') };
    }
    return named.lineup;
  };

  /** One run seen with one lineup: its pictures at any display time, and each pet's place and fight spot, kept while they hold. */
  const keep = (input: DungeonPetInput, run: DungeonPets, lineup: string): Kept => {
    const { departure, world, snapshot, reduced, replay } = input;
    const seatOf = new Map<string, number>();
    for (const unit of dungeonDepartureParty(dungeon, departure, world, snapshot)) if (unit.gladiatorId && unit.seat !== null) seatOf.set(unit.gladiatorId.toLowerCase(), unit.seat);
    for (const unit of input.state.fight?.log.participants ?? []) {
      if (unit.side === 0 && unit.gladiatorId && unit.seat !== null && !seatOf.has(unit.gladiatorId.toLowerCase())) seatOf.set(unit.gladiatorId.toLowerCase(), unit.seat);
    }
    const order = [...run.looks.keys()].sort((a, b) => (seatOf.get(a) ?? 99) - (seatOf.get(b) ?? 99) || (a < b ? -1 : 1));
    const frames: Kept['frames'] = new Map();
    const pictureAt = (ms: number) => {
      let known = frames.get(ms);
      if (!known) {
        const state = run.stateAt(ms);
        known = { frame: dungeonFrame(dungeon, journey, state, departure, world, tilesPerSecond, { groups, reduced, replay, snapshot }), fight: state.fight };
        if (frames.size > PICTURES_KEPT) frames.clear();
        frames.set(ms, known);
      }
      return known;
    };
    const seats = new Map(order.map((id, rank) => [id, {
      ownerAt(ms: number): SeatOwner | null {
        const unit = pictureAt(ms).frame.party.find(value => value.gladiatorId?.toLowerCase() === id);
        if (!unit) return null;
        const at = screenToWorld(unit.feet.x, unit.feet.y);
        return { x: at.x, y: at.y, facing: unit.facing, action: unit.action === 'walk' ? 'walk' : unit.action === 'sit' || unit.action === 'sleep' ? 'sit' : 'idle' };
      },
      fightAt(ms: number): TrailFight | null {
        const fight = pictureAt(ms).fight;
        const spot = fight ? spots[fight.ordinal - 1]?.[rank] : undefined;
        return fight && spot ? { side: spot, wonAtMs: fight.log.winnerSide === 0 ? ms - fight.elapsedMs + fight.log.durationMs : null } : null;
      },
    }]));
    return { ...input, run, lineup, order, seats, frames };
  };

  return (input: DungeonPetInput, frame: DungeonFrame): { placed: PlacedPet[]; trail: { x: number; y: number } | null } => {
    const run = input.pets;
    if (!run?.looks.size || !input.state.route) return { placed: [], trail: null };
    const lineup = lineupOf(input);
    if (!kept || kept.run !== run || kept.departure !== input.departure || kept.lineup !== lineup || kept.reduced !== input.reduced || kept.replay !== input.replay) {
      kept = keep(input, run, lineup);
    }
    const now = input.state.displayNowMs;
    // This picture is the one at its own moment: the pets' places are read from what is drawn. Capped here too (final review): a long stop
    // or rest draws a new moment every frame and reads nothing it lacks, so the cap at a miss alone never runs.
    if (kept.frames.size > PICTURES_KEPT && !kept.frames.has(now)) kept.frames.clear();
    kept.frames.set(now, { frame, fight: input.state.fight });
    const poseAt = poses(run.routeAt, !input.reduced && !input.replay);
    const placed: PlacedPet[] = [];
    let trail: { x: number; y: number } | null = null, first = Infinity;
    for (const unit of frame.party) {
      const id = unit.gladiatorId?.toLowerCase(), look = id ? run.looks.get(id) : undefined, pet = id ? kept.seats.get(id) : undefined;
      if (!id || !look || !pet) continue;
      const at = seatPet(poseAt, now, { ...pet, places, fits, walkable: ground, ground: mapGround, lagMs: PET_LAG_MS, reduced: input.reduced, tilesPerSecond });
      placed.push({ ...look, ownerName: unit.name, feet: worldToScreen(at.x, at.y), facing: at.facing, action: at.action, hop: at.hop, alpha: unit.alpha });
      const rank = kept.order.indexOf(id);
      if (rank < first) { first = rank; trail = { x: at.x, y: at.y }; }
    }
    return { placed, trail };
  };
}

/** Renders only the view clock, with a shared map/camera layer and local atlas sprites. */
export function createDungeonScene(P: Phaser, deps: SceneDeps): { scene: PhaserNS.Scene; handle: DungeonSceneHandle } {
  const { manifest, dungeon } = deps;
  const map = manifest.maps.find(item => item.id === dungeon.map);
  if (!map?.expedition) throw new Error(`Missing dungeon map ${dungeon.map}`);
  const journey = dungeonJourney(map);
  const groups = dungeonEnemyGroups(dungeon, journey), gladiator = manifest.actors.gladiator;
  const walkPets = dungeonPetWalker(dungeon, journey, gladiator.walk.tilesPerSecond, groups);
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
      ({ placed, trail: petTrail } = walkPets(input, frame));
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
