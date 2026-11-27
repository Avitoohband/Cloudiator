import { expect, test } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { PVE_DUNGEONS } from '@domain/catalog-v2';
import { loadAssetManifest, type MapData } from '../../src/game/assets';
import { gladiatorPose, journeyMap, legPath } from '../../src/game/expedition-path';
import { tileCentre, worldToScreen } from '../../src/game/iso';
import { renderDungeonStage } from '../../src/game/dungeon-stage';
import { groupPartyReplay } from '../../src/game/party-replay';
import { pathLength } from '../../src/game/paths';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { worldFixture } from '../fixtures/domain';

const scene = () => import('../../src/game/dungeon-scene');
const wolf = CATALOG_V1.dungeons['wolf-den'];
const mapOf = (dungeon: { readonly map: MapData['id'] }) => journeyMap(loadAssetManifest().maps.find(map => map.id === dungeon.map)!);
const world = { ...worldFixture, actors: [
  { ...worldFixture.actors[0], name: 'Aster and Oak', appearance: { body: 'female' as const, hair: 'long' as const, skin: 1, hairColor: 1, cloth: 1 } },
  { ...worldFixture.actors[0], gladiatorId: 'bot-id', name: 'Grit and Stone', botTeam: 'ludus-nimbus' as const },
] };

test('keeps the three departure seats in order and takes bot identity and appearance from the matching public actor', async () => {
  const { dungeonDepartureParty } = await scene();
  const party = dungeonDepartureParty(wolf, 'Enter Wolf Den with Aster and Oak, a hired Guard and Grit and Stone', world);
  expect(party.map(({ name, role, seat, gladiatorId }) => [name, role, seat, gladiatorId])).toEqual([
    ['Aster and Oak', 'gladiator', 0, world.actors[0].gladiatorId], ['Hired Guard', 'hireling', 1, null], ['Grit and Stone', 'bot', 2, 'bot-id'],
  ]);
  expect(party[0].appearance).toEqual(world.actors[0].appearance);
  expect(party[1].silhouettes).toContain(wolf.hired.guard.equipment.offHand);
  expect(dungeonDepartureParty(wolf, 'Enter Wolf Den with Aster, Grit and Stone', null).map(unit => unit.role)).toEqual(['gladiator', 'gladiator', 'gladiator']);
});

test('draws the live dungeon leader in the effective world skin and uses the fixed replay look when available', async () => {
  const { dungeonLeaderLook } = await scene();
  const actor = { ...world.actors[0], name: 'Aster', looks: { banner: null, pet: null, skin: 'threadstep-ninja' as const } };
  const dressed = { ...world, actors: [actor] };
  const departure = 'Enter Wolf Den with Aster';
  expect(dungeonLeaderLook(wolf, departure, dressed, null).layers).toContain('skin-threadstep-ninja-female');
  const snapshot = new Map([[actor.gladiatorId, { appearance: actor.appearance, skin: null }]]);
  expect(dungeonLeaderLook(wolf, departure, dressed, null, snapshot).layers).toContain('cloth-female');
  expect(dungeonLeaderLook(wolf, departure, dressed, null, snapshot).layers).not.toContain('skin-threadstep-ninja-female');
});

test('waits to read dungeon replay skins until a partial world roster is completed by a revealed log', async () => {
  const { dungeonReplayLookIds } = await scene();
  const fixture = DUNGEON_FIXTURES['full-victory'];
  const log = fixture.fights[0].log;
  const [leader, partner, bot] = log.participants.slice(0, 3);
  const departure = `Enter ${wolf.name} with ${leader.name}, ${partner.name} and ${bot.name}`;
  const partial = { ...world, actors: [{ ...world.actors[0], gladiatorId: leader.gladiatorId!, name: leader.name }] };
  expect(dungeonReplayLookIds(wolf, departure, partial)).toBeNull();
  expect(dungeonReplayLookIds(wolf, departure, partial, log)).toEqual([leader.gladiatorId, partner.gladiatorId, bot.gladiatorId].filter(Boolean));
});

test('leads with seat zero, trails in both walking directions and keeps the logged combat rows distinct', async () => {
  const { dungeonFormation } = await scene();
  const origin = { x: 350, y: 120 };
  const [lead, rear, last] = [0, 1, 2].map(seat => dungeonFormation(origin, 'se', seat, false));
  expect(lead).toEqual(origin);
  expect(last.x).toBeLessThan(rear.x);
  expect(rear.x).toBeLessThan(lead.x);
  expect(last.y).toBeLessThan(lead.y);
  const reverse = dungeonFormation(origin, 'nw', 2, false);
  expect(reverse.x).toBeGreaterThan(lead.x);
  expect(reverse.y).toBeGreaterThan(lead.y);
  expect(dungeonFormation(origin, 'se', 2, true).y).toBeGreaterThan(lead.y);
});

test('uses the three shipped encounter points and the fourth search point with the catalog groups and larger tinted major', async () => {
  const { dungeonEnemyGroups } = await scene();
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const journey = mapOf(dungeon);
    const groups = dungeonEnemyGroups(dungeon, journey);
    expect(groups.map(group => group.ordinal)).toEqual([1, 2, 3, 4]);
    for (const group of groups.slice(0, 3)) {
      const spot = journey.encounters[group.ordinal - 1];
      expect(group.partyAnchor).toEqual(tileCentre(spot.gladiator.x, spot.gladiator.y));
      expect(group.units[0].feet).toEqual(tileCentre(spot.enemy.x, spot.enemy.y));
      expect(group.units.map(unit => unit.creature)).toEqual(dungeon.rooms[group.ordinal - 1].map(monster => monster.creature));
    }
    const boss = groups[3].units[0];
    expect(boss.feet).toEqual(tileCentre(journey.points['search-4'].x, journey.points['search-4'].y));
    expect(boss.creature).toBe(dungeon.major.creature);
    expect(boss.scale).toBe(groups[0].units[0].scale + 1);
    expect(boss.tint).not.toBeNull();
  }
});

test.each(Object.values(PVE_DUNGEONS))('follows the route to $name’s major without jumping ahead', async dungeon => {
  const { dungeonEnemyGroups, dungeonFrame } = await scene();
  const journey = mapOf(dungeon);
  // The scene maps its last approach to the fourth encounter on four-encounter maps.
  journey.points['search-4'] = journey.points['encounter-4'];
  const groups = dungeonEnemyGroups(dungeon, journey);
  const fixture = DUNGEON_FIXTURES['full-victory'];
  const state = renderDungeonStage(fixture.timeline, fixture.startsAtMs, new Map());
  const departure = `Enter ${dungeon.name} with Aster`;
  const routeAt = (walkedMs: number) => ({ segment: 6, from: 'encounter-3', to: 'search-4', walkedMs, then: 'wait' } as const);
  const pictureAt = (walkedMs: number) => dungeonFrame(dungeon, journey, { ...state, route: routeAt(walkedMs) }, departure, null, 1, { groups });
  const walkMs = 1000 * pathLength(legPath(journey, 'encounter-3', 'search-4')!);
  for (const walkedMs of [0, walkMs / 2]) {
    const pose = gladiatorPose(journey, routeAt(walkedMs), 1);
    const at = worldToScreen(pose.x, pose.y);
    expect(pictureAt(walkedMs).follow).toEqual(at);
    expect(pictureAt(walkedMs).party[0].feet).toEqual(at);
  }
  const target = groups[3].partyAnchor;
  const near = pictureAt(walkMs - 1).follow;
  expect(Math.hypot(near.x - target.x, near.y - target.y)).toBeLessThan(1);
  expect(pictureAt(walkMs + 1).follow).toEqual(target);
});

test('draws a revealed fight from its logged roster and HP, then keeps earlier knockouts out of the major', async () => {
  const { dungeonFrame } = await scene();
  const fixture = DUNGEON_FIXTURES['member-fell-party-cleared'];
  const logs = new Map(fixture.fights.map(fight => [fight.ordinal, fight.log]));
  const two = fixture.fights[1], major = fixture.fights[3];
  const at = (ms: number) => dungeonFrame(wolf, mapOf(wolf), renderDungeonStage(fixture.timeline, ms, logs), fixture.timeline.stages[0].label, world, 1);
  const second = at(two.reveal_at_ms + two.log.durationMs);
  expect(second.battle?.ordinal).toBe(2);
  expect(second.party.map(unit => unit.hp)).toEqual(two.log.finalHp.slice(0, 3));
  expect(second.party[0]).toMatchObject({ id: fixture.gladiatorId, hp: 0, action: 'defeat' });
  expect(second.waiting.map(unit => unit.ordinal)).toEqual([3, 3, 3, 4]);
  const boss = at(major.reveal_at_ms);
  expect(boss.battle?.ordinal).toBe(4);
  expect(boss.party.map(({ seat, role }) => [seat, role])).toEqual([[1, 'gladiator'], [2, 'bot']]);
  expect(boss.enemies[0]).toMatchObject({ role: 'major', scale: 2, hp: major.log.participants.at(-1)?.initialHealth });
  expect(boss.party.map(unit => unit.id)).not.toContain(fixture.gladiatorId);
});

test('follows the route to the safe point after the losing room and leaves its major unplayed', async () => {
  const { dungeonFrame } = await scene();
  const fixture = DUNGEON_FIXTURES['room-lost'];
  const dungeon = CATALOG_V1.dungeons['troll-hall'], journey = mapOf(dungeon);
  const state = renderDungeonStage(fixture.timeline, fixture.startsAtMs + 75 * 60_000,
    new Map(fixture.fights.map(fight => [fight.ordinal, fight.log])));
  const frame = dungeonFrame(dungeon, journey, state, fixture.timeline.stages[0].label, null, 1);
  expect(frame.routePoint).toBe('safe');
  expect(frame.follow).toEqual(tileCentre(journey.points.safe.x, journey.points.safe.y));
  expect(frame.battle).toBeNull();
  expect(frame.party.map(unit => unit.id)).not.toContain(fixture.gladiatorId);
  expect(frame.waiting.map(unit => unit.ordinal)).toEqual([3, 3, 3, 4]);
  expect(frame.waiting.at(-1)).toMatchObject({ ordinal: 4, creature: dungeon.major.creature });
});

test('draws all targets of one logged sweep together without shifting the stored major anchor', async () => {
  const { dungeonEnemyGroups, dungeonFrame } = await scene();
  const fixture = DUNGEON_FIXTURES['full-victory'], major = fixture.fights[3];
  const logs = new Map(fixture.fights.map(fight => [fight.ordinal, fight.log]));
  const journey = mapOf(wolf), groups = dungeonEnemyGroups(wolf, journey), anchor = { ...groups[3].units[0].feet };
  const sweep = groupPartyReplay(major.log).find(group => group.events.filter(event => event.kind === 'attack' && event.sweep).length >= 2)!;
  const at = (offset: number) => dungeonFrame(wolf, journey, renderDungeonStage(fixture.timeline, major.reveal_at_ms + sweep.elapsedMs + offset, logs),
    fixture.timeline.stages[0].label, world, 1, { groups });
  expect(at(0).impacts.filter(impact => impact.sweep).map(impact => impact.target)).toEqual(sweep.events.flatMap(event =>
    event.kind === 'attack' && event.sweep ? [event.defenderId] : []));
  const first = at(60);
  expect(first.enemies[0]).toMatchObject({ action: 'attack' });
  expect(first.enemies[0].feet).not.toEqual(anchor);
  expect(groups[3].units[0].feet).toEqual(anchor);
  expect(at(60)).toEqual(first);
});
