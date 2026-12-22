// Task 19 (2.0.6): where a raid party is at every moment. Real raid maps, synthetic logs shaped like the server's.
import { describe, expect, it } from 'vitest';
import type { PartyAttack, PartyBattleLog, PartyCombatant, PartyVictory } from '@contracts/events';
import type { RaidCue, RaidLiveFight } from '@contracts/raids';
import { loadAssetManifest } from '@/game/assets';
import { gridFromMap } from '@/game/paths';
import { screenToWorld } from '@/game/iso';
import { raidJourney, raidPicture, type RaidPicture, type RaidPictureInput, type RaidUnit } from '@/game/raid-stage';
import type { RaidSite } from '@/features/raids/raid-state';

const MIN = 60_000;
const TPS = 1;
const SITES = {
  'ironwake-redoubt': { minutes: [16, 40, 64, 104, 144], duration: 160,
    party: [['Gate sentry', 'Gate sentry'], ['Winch runner', 'Winch guard'], ['Floodwall sentry', 'Wall archer'], ['Yard runner', 'Ironwake Captain', 'Yard archer'], ['Ironwake Keeper']],
    solo: [['Gate sentry'], ['Winch runner'], ['Floodwall sentry'], ['Yard runner'], ['Ironwake Keeper']] },
  'cinder-aerie': { minutes: [16, 32, 48, 64], duration: 80,
    party: [['Cinder runner', 'Cinder runner', 'Cinder runner'], ['Cinder runner', 'Cinder runner', 'Hatch guard'], ['Hatch guard', 'Ashcaller', 'Ashcaller'], ['Veyr, the Ashwing']],
    solo: [['Cinder runner'], ['Cinder runner'], ['Hatch guard'], ['Veyr, the Ashwing']] },
} as const;
const SITE_IDS = Object.keys(SITES) as RaidSite[];
const OWN = 'g-own';

const manifest = loadAssetManifest();
const mapOf = (site: RaidSite) => manifest.maps.find(map => map.id === site)!;

const unit = (id: string, name: string, side: 0 | 1, role: PartyCombatant['role'], seat: number | null, gladiatorId: string | null, health = 400): PartyCombatant => ({
  id, gladiatorId, name, classId: null, stance: 'balanced', attributes: { strength: 5, agility: 5, vitality: 5, endurance: 5, precision: 5 },
  maxHealth: health, initialHealth: health, armor: 0, weaponDamage: 5, attackIntervalMs: 800, efficiencyBasisPoints: 10_000, equipmentSilhouettes: [],
  side, role, seat,
});
type Party = 'solo' | 'party';
const partyOf = (mode: Party, health: Record<string, number> = {}): PartyCombatant[] => (mode === 'solo'
  ? [unit(OWN, 'Own', 0, 'gladiator', 0, OWN)]
  : [unit('g-mate', 'Mate', 0, 'gladiator', 0, 'g-mate'), unit(OWN, 'Own', 0, 'gladiator', 1, OWN), unit('hired:2', 'Hired Guard', 0, 'hireling', 2, null)])
  .map(u => ({ ...u, initialHealth: health[u.id] ?? u.initialHealth }));

type Plan = { partyDamage: number; foeDamage: number; focus?: string; cues?: RaidCue[] };
/** A small fight: every 800 ms the first standing party member hits the first standing foe, and 400 ms later a foe hits back. */
function battle(ordinal: number, offsetMs: number, party: PartyCombatant[], foeNames: readonly string[], plan: Plan): RaidLiveFight & { won: boolean } {
  const boss = ordinal > 0 && foeNames.length === 1 && /Keeper|Veyr/.test(foeNames[0]);
  const foes = foeNames.map((name, i) => unit(`enemy:${ordinal - 1}:${i}`, name, 1, boss ? 'major' : 'monster', null, null, boss ? 900 : 200));
  const all = [...party, ...foes];
  const hp = new Map(all.map(u => [u.id, u.initialHealth]));
  const events: (PartyAttack | PartyVictory)[] = [];
  let sequence = 0, now = 0, winnerSide: 0 | 1 | null = null;
  const alive = (side: 0 | 1) => all.filter(u => u.side === side && hp.get(u.id)! > 0);
  const strike = (attacker: PartyCombatant, defender: PartyCombatant, damage: number, ms: number, evade = false) => {
    const before = hp.get(defender.id)!, after = Math.max(0, before - (evade ? 0 : damage));
    hp.set(defender.id, after);
    events.push({ kind: 'attack', sequence: sequence++, elapsedMs: ms, attackerId: attacker.id, defenderId: defender.id, hit: !evade, critical: sequence % 5 === 0,
      defend: false, evade, damage: evade ? 0 : damage, healthBefore: before, healthAfter: after, sweep: false });
  };
  for (let step = 1; winnerSide === null && step < 200; step++) {
    now = step * 800;
    strike(alive(0)[0], alive(1)[0], plan.partyDamage, now, step % 4 === 0);
    if (!alive(1).length) { winnerSide = 0; break; }
    const victim = alive(0).find(u => u.id === plan.focus) ?? alive(0)[0];
    strike(alive(1)[0], victim, plan.foeDamage, now + 400);
    now += 400;
    if (!alive(0).length) winnerSide = 1;
  }
  events.push({ kind: 'victory', sequence: sequence++, elapsedMs: now, winnerSide: winnerSide ?? 0, reason: 'defeat' });
  const log: PartyBattleLog = { battleId: `run:fight:${ordinal}`, rulesVersion: 'v4', participants: all, events, durationMs: now, winnerSide: winnerSide ?? 0,
    victoryReason: 'defeat', finalHp: all.map(u => hp.get(u.id)!), tieBreakReason: null };
  return { ordinal, offsetMs, won: winnerSide === 0, log, cues: plan.cues ?? [] };
}

type Raid = { site: RaidSite; stages: RaidLiveFight[] };
/** A whole raid: every stage the plans list, each starting at its map minute unless `offsets` moves it, party carried over (no recovery). */
function raid(site: RaidSite, mode: Party, plans: (Plan | null)[], offsets: Record<number, number> = {}): Raid {
  const { minutes, party, solo } = SITES[site];
  const rooms = mode === 'solo' ? solo : party;
  const stages: RaidLiveFight[] = [];
  let carried = partyOf(mode);
  for (const [index, plan] of plans.entries()) {
    if (!plan) break;
    const fight = battle(index + 1, offsets[index] ?? minutes[index] * MIN, carried.filter(u => u.initialHealth > 0), rooms[index], plan);
    stages.push(fight);
    if (!fight.won) break;
    const done = fight.log as PartyBattleLog;
    carried = carried.map(u => ({ ...u, initialHealth: done.finalHp[done.participants.findIndex(p => p.id === u.id)] ?? u.initialHealth }));
  }
  return { site, stages };
}
const WIN: Plan = { partyDamage: 100, foeDamage: 20 };
const winAll = (site: RaidSite) => SITES[site].minutes.map(() => WIN);
const input = (r: Raid, elapsedMs: number, extra: Partial<RaidPictureInput> = {}): RaidPictureInput => ({
  content: r.site, stages: r.stages, elapsedMs, ownId: OWN, ownName: 'Own', replay: false, reduced: false, tilesPerSecond: TPS, ...extra,
});
const picture = (r: Raid, elapsedMs: number, extra: Partial<RaidPictureInput> = {}) => raidPicture(raidJourney(mapOf(r.site)), input(r, elapsedMs, extra));
const windowEnd = (stage: RaidLiveFight) => stage.offsetMs + stage.log.durationMs + 2000;
const tileOf = (feet: { x: number; y: number }) => { const w = screenToWorld(feet.x, feet.y); return { x: Math.floor(w.x), y: Math.floor(w.y) }; };
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const party = (p: RaidPicture) => p.units.filter(u => u.foe === null && !u.boss);
const foes = (p: RaidPicture) => p.units.filter(u => u.foe !== null || u.boss);

describe.each(SITE_IDS)('raid stage: %s', site => {
  const journey = raidJourney(mapOf(site));
  const grid = gridFromMap(mapOf(site));
  const raidMap = mapOf(site).raid!;
  const full = raid(site, 'party', winAll(site));
  const walkable = (feet: { x: number; y: number }) => { const t = tileOf(feet); return grid.walkable(t.x, t.y); };

  it('has a journey that is computed once', () => {
    expect(raidJourney(mapOf(site))).toBe(journey);
  });

  it('puts the party on its room\'s point when each fight starts, seamlessly', () => {
    for (const [index, stage] of full.stages.entries()) {
      const at = picture(full, stage.offsetMs + 1), before = picture(full, stage.offsetMs - 1);
      const lead = party(at).find(u => u.own)!;
      expect(tileOf(lead.feet)).toEqual({ x: raidMap.stages[index].x, y: raidMap.stages[index].y });
      expect(at.phase).toBe('fight');
      expect(before.phase).toBe('room');
      for (const u of party(at)) expect(dist(u.feet, party(before).find(b => b.id === u.id)!.feet), `${u.id} at ${index}`).toBeLessThan(2);
    }
  });

  it('walks on at each share of the gap and never jumps', () => {
    const last = full.stages.at(-1)!;
    const limit = 5;
    let previous: RaidPicture | null = null;
    let moved = 0, jumps = 0;
    for (let t = 0; t <= windowEnd(last) + 90_000; t += 100) {
      const now = picture(full, t);
      if (previous) {
        for (const u of now.units) {
          const was = previous.units.find(p => p.id === u.id);
          if (!was) continue;
          const allowance = limit + (now.phase === 'fight' ? 8 : 0);
          const d = dist(u.feet, was.feet);
          if (d > allowance) jumps++;
          if (d > 0.01) moved++;
        }
        // The view eases between a fight's middle and a walker; within one phase it never jumps.
        if (now.phase === previous.phase) expect(dist(now.follow, previous.follow)).toBeLessThanOrEqual(limit + 8);
      }
      previous = now;
    }
    expect(jumps).toBe(0);
    expect(moved).toBeGreaterThan(100);
  });

  it('shares each gap evenly over the route points: it walks on at each, then looks around', () => {
    const first = full.stages[0], gap = first.offsetMs;
    const legs = journey.rooms[0].routeIndex;
    expect(legs).toBe(raidMap.route.findIndex(p => p.x === raidMap.stages[0].x && p.y === raidMap.stages[0].y));
    const share = gap / legs;
    for (let leg = 0; leg < legs; leg++) {
      const start = picture(full, leg * share + 1000), end = picture(full, (leg + 1) * share - 1000);
      expect(party(end).some(u => u.action === 'search' || u.action === 'idle'), `looking around at the end of leg ${leg}`).toBe(true);
      expect(end.phase).toBe(leg === legs - 1 ? 'room' : 'way');
      expect(start.phase).toBe('way');
    }
    // While the party looks around at a route point only its leader steps about; the rest stand in file and look with it.
    for (let t = share + 60_000; t < 2 * share - 60_000; t += 7000) {
      for (const u of party(picture(full, t)).filter(u => !u.own)) expect(u.action, `${t}`).not.toBe('walk');
    }
  });

  it('walks a replay over the whole gap, with the feet keeping pace with the ground', () => {
    const a = full.stages[0], b = full.stages[1];
    const from = windowEnd(a), to = b.offsetMs;
    const samples = Array.from({ length: 21 }, (_, i) => picture(full, i === 20 ? to - 1 : from + (to - from) * i / 20, { replay: true }));
    const lead = (p: RaidPicture) => party(p).find(u => u.own)!;
    let walkedTiles = 0;
    for (let i = 1; i < samples.length - 1; i++) {
      if (lead(samples[i]).action !== 'walk' || lead(samples[i + 1]).action !== 'walk') continue;
      const chord = dist(screenToWorld(lead(samples[i]).feet.x, lead(samples[i]).feet.y), screenToWorld(lead(samples[i + 1]).feet.x, lead(samples[i + 1]).feet.y));
      expect(chord).toBeGreaterThan(0.2);
      const anim = (lead(samples[i + 1]).animationMs - lead(samples[i]).animationMs) * TPS / 1000;
      expect(anim).toBeGreaterThanOrEqual(chord * 0.99);
      expect(anim).toBeLessThan(chord * 2.5);
      walkedTiles += anim;
    }
    expect(walkedTiles).toBeGreaterThan(5);
    expect(lead(samples[10]).action).toBe('walk');
    expect(samples.at(-1)!.phase).toBe('room');
  });

  it('gives every standing place a walkable tile for three against three, with the sides apart', () => {
    for (const [index, stage] of full.stages.entries()) {
      const p = picture(full, stage.offsetMs + 1500, { reduced: true });
      expect(p.units.length, `room ${index}`).toBe(stage.log.participants.length);
      for (const u of p.units) expect(walkable(u.feet), `${u.id} in room ${index} at ${JSON.stringify(u.feet)}`).toBe(true);
      const mine = party(p), theirs = foes(p);
      for (const a of mine) for (const b of theirs) expect(dist(a.feet, b.feet), `${a.id}/${b.id} room ${index}`).toBeGreaterThanOrEqual(48);
      for (const group of [mine, theirs]) for (const [i, a] of group.entries()) for (const b of group.slice(i + 1)) expect(dist(a.feet, b.feet)).toBeGreaterThanOrEqual(20);
    }
    // The rooms' own spots hold three against three, bosses on their own.
    for (const room of journey.rooms) {
      expect(room.party.length).toBeGreaterThanOrEqual(3);
      for (const spot of [...room.party, ...room.foes]) expect(walkable(spot)).toBe(true);
    }
  });

  it('stands everyone on walkable tiles when it rests and when it ends', () => {
    const lost = raid(site, 'party', [WIN, { partyDamage: 5, foeDamage: 400 }]);
    const rest = picture(lost, windowEnd(lost.stages[1]) + 20 * MIN);
    expect(rest.units.length).toBeGreaterThan(0);
    for (const u of rest.units) expect(walkable(u.feet)).toBe(true);
    const done = picture(full, windowEnd(full.stages.at(-1)!) + 20 * MIN);
    for (const u of done.units) expect(walkable(u.feet)).toBe(true);
  });

  it('draws a boss from its single picture, following the cue on now', () => {
    const cues: RaidCue[] = site === 'ironwake-redoubt'
      ? [{ elapsedMs: 2000, cue: 'chain-warning' }, { elapsedMs: 4000, cue: 'chain-sweep' }]
      : [{ elapsedMs: 2000, cue: 'breath-warning' }, { elapsedMs: 3000, cue: 'breath' }, { elapsedMs: 5000, cue: 'wing-sweep' },
        { elapsedMs: 6000, cue: 'guard-open' }, { elapsedMs: 7000, cue: 'guard-close' }];
    const plans = winAll(site).map((plan, i, all) => i === all.length - 1 ? { partyDamage: 40, foeDamage: 5, cues } : plan);
    const r = raid(site, 'party', plans);
    const boss = r.stages.at(-1)!;
    const art = site === 'ironwake-redoubt' ? manifest.raidArt.keeper : manifest.raidArt.dragon;
    const poseAt = (ms: number) => foes(picture(r, boss.offsetMs + ms)).find(u => u.boss)!.pose;
    const expected = site === 'ironwake-redoubt'
      ? [[1000, 'idle'], [2500, 'chain-warning'], [4500, 'chain-sweep']]
      : [[1000, 'idle'], [2500, 'inhale'], [3500, 'breath'], [5500, 'wing'], [6500, 'open'], [7500, 'idle']];
    for (const [ms, pose] of expected as [number, string][]) expect(poseAt(ms), `${ms} ms`).toBe(art[pose as keyof typeof art]);
    expect(poseAt(boss.log.durationMs + 100)).toBe(art.defeat);
    for (const u of party(picture(r, boss.offsetMs + 2500))) expect(u.pose).toBeNull();
    expect(foes(picture(r, boss.offsetMs + 2500)).find(u => u.boss)!.foe).toBe(site === 'ironwake-redoubt' ? 'ironwake-keeper' : 'veyr');
  });

  it('shows no foe before its fight, and none well after it', () => {
    for (const [index, stage] of full.stages.entries()) {
      const from = index === 0 ? 0 : windowEnd(full.stages[index - 1]) + 1600;
      for (let t = from; t < stage.offsetMs; t += 30_000) expect(foes(picture(full, t)).length, `before fight ${index + 1} at ${t}`).toBe(0);
      expect(foes(picture(full, stage.offsetMs + 1500)).length).toBe(stage.log.participants.filter(p => p.side === 1).length);
    }
  });

  it('draws someone else\'s raid before the first fight with nobody known, the view still moving along the route', () => {
    const none: Raid = { site, stages: [] };
    const seen = [0, 4, 8, 12, 15].map(m => picture(none, m * MIN, { ownId: null, ownName: null }));
    for (const p of seen) { expect(p.units).toEqual([]); expect(p.phase === 'way' || p.phase === 'room').toBe(true); }
    expect(new Set(seen.map(p => `${Math.round(p.follow.x)},${Math.round(p.follow.y)}`)).size).toBeGreaterThan(1);
    const room = tileOf(picture(none, 16 * MIN, { ownId: null, ownName: null }).follow);
    expect(Math.hypot(room.x - raidMap.stages[0].x, room.y - raidMap.stages[0].y)).toBeLessThan(4);
  });

  it('walks the own gladiator alone before the first fight of a live raid, and the whole party in a replay', () => {
    const none: Raid = { site, stages: [] };
    const alone = picture(none, 5 * MIN);
    expect(alone.units.map(u => [u.id, u.own, u.name])).toEqual([[OWN, true, 'Own']]);
    expect(alone.follow).toEqual(alone.units[0].feet);
    const whole = picture(full, 5 * MIN, { replay: true });
    expect(party(whole).map(u => u.id).sort()).toEqual(['g-mate', OWN, 'hired:2']);
    expect(party(whole)[0].own).toBe(true);
  });

  it('never walks with reduced motion, and the party stands where it last got to', () => {
    const feet = new Set<string>();
    const last = full.stages.at(-1)!;
    for (let t = 0; t <= windowEnd(last) + 60_000; t += 1000) {
      const p = picture(full, t, { reduced: true });
      for (const u of p.units) { expect(u.action).not.toBe('walk'); feet.add(`${u.id}@${u.feet.x.toFixed(1)},${u.feet.y.toFixed(1)}`); }
      for (const u of foes(p)) expect(u.alpha).toBe(1);
    }
    const lead = [...feet].filter(f => f.startsWith(`${OWN}@`));
    // A few stops (a route point each, a place per fight), never a continuous walk.
    expect(lead.length).toBeLessThan(40);
    expect(lead.length).toBeGreaterThan(5);
    const fightA = full.stages[0];
    const unitsA = party(picture(full, fightA.offsetMs + 3000, { reduced: true }));
    expect(unitsA.map(u => u.feet)).toEqual(party(picture(full, fightA.offsetMs + 3100, { reduced: true })).map(u => u.feet));
  });

  it('gives the same picture at the same moment, forwards, backwards and out of order', () => {
    const times = [0, 5 * MIN, 16 * MIN + 3000, 16 * MIN + 41_000, 30 * MIN, 40 * MIN + 12_000, 63 * MIN, 79 * MIN, 1_000_000_000];
    const forward = times.map(t => JSON.stringify(picture(full, t)));
    const backward = [...times].reverse().map(t => JSON.stringify(picture(full, t))).reverse();
    expect(backward).toEqual(forward);
    expect(JSON.stringify(picture(full, 5 * MIN, { replay: true }))).toBe(JSON.stringify(picture(full, 5 * MIN, { replay: true })));
  });

  it('keeps everyone on walkable ground the whole way, alone or in a party, live or replayed', () => {
    const near = (feet: { x: number; y: number }) => { const w = screenToWorld(feet.x, feet.y);
      return [[-1e-6, -1e-6], [1e-6, 1e-6], [-1e-6, 1e-6], [1e-6, -1e-6]].some(([dx, dy]) => grid.walkable(Math.floor(w.x + dx), Math.floor(w.y + dy))); };
    for (const r of [full, raid(site, 'solo', winAll(site)), raid(site, 'party', [WIN, { partyDamage: 5, foeDamage: 400 }])]) {
      const last = r.stages.at(-1)!;
      for (const replay of [false, true]) for (let t = 0; t <= windowEnd(last) + 30 * MIN; t += 1500) {
        for (const u of picture(r, t, { replay }).units) expect(near(u.feet), `${u.id} at ${t} ${JSON.stringify(u.feet)}`).toBe(true);
      }
    }
  });

  it('never jumps for a lone gladiator', () => {
    const solo = raid(site, 'solo', winAll(site));
    let previous: RaidPicture | null = null;
    for (let t = 0; t <= windowEnd(solo.stages.at(-1)!) + 60_000; t += 250) {
      const now = picture(solo, t);
      for (const u of now.units) { const was = previous?.units.find(p => p.id === u.id); if (was) expect(dist(u.feet, was.feet), `${t}`).toBeLessThanOrEqual(15); }
      previous = now;
    }
  });

  it('keeps to the first moment before 0 and carries on after the end', () => {
    expect(picture(full, -5000)).toEqual(picture(full, 0));
    expect(picture(full, Number.NaN)).toEqual(picture(full, 0));
    const end = picture(full, 10_000 * MIN);
    expect(end.phase).toBe('end');
    const done = full.stages.at(-1)!.log as PartyBattleLog;
    expect(party(end).length).toBe(done.participants.filter((p, i) => p.side === 0 && done.finalHp[i] > 0).length);
  });
});

describe.each(SITE_IDS)('raid stage fights and outcomes: %s', site => {
  const raidMap = mapOf(site).raid!;
  it('draws a solo raid as one gladiator against one foe per room', () => {
    const solo = raid(site, 'solo', winAll(site));
    for (const stage of solo.stages) {
      const p = picture(solo, stage.offsetMs + 3000);
      expect(party(p).length).toBe(1);
      expect(foes(p).length).toBe(1);
      expect(party(p)[0].own).toBe(true);
    }
  });

  it('follows the log as the dungeon does and fades a foe in over 400 ms and out after it falls', () => {
    const r = raid(site, 'party', winAll(site));
    const stage = r.stages[0];
    const at = (ms: number, extra: Partial<RaidPictureInput> = {}) => picture(r, stage.offsetMs + ms, extra);
    expect(foes(at(200))[0].alpha).toBeCloseTo(0.5, 1);
    expect(foes(at(400))[0].alpha).toBe(1);
    expect(foes(at(0, { reduced: true }))[0].alpha).toBe(1);
    // 800 ms: the first party member attacks, its target (the first foe) reacts 400 ms later; at 800 the attack just began.
    const attacker = party(at(800 + 100)).find(u => u.id === stage.log.events[0].kind && false) ?? party(at(900))[0];
    expect(['attack', 'idle']).toContain(attacker.action);
    const hit = stage.log.events.find(e => e.kind === 'attack')!;
    const first = at(hit.elapsedMs + 100);
    const struck = first.units.find(u => u.id === (hit as PartyAttack).defenderId)!;
    expect(['hit', 'evade', 'defend', 'defeat']).toContain(struck.action);
    expect(first.hits.some(h => h.target === struck.id && !h.heal)).toBe(hit.kind === 'attack' && (hit as PartyAttack).hit);
    expect(first.impacts.some(i => i.target === struck.id)).toBe(true);
    const ages = at(3000).hits.map(h => h.elapsedMs);
    expect(ages).toEqual([...ages].sort((a, b) => b - a));
    expect(at(hit.elapsedMs + 300).impacts).toEqual([]);
    // After the last blow every foe lies; the party stands victorious; the foes fade after the outro.
    const end = stage.log.durationMs;
    const lying = at(end + 500);
    for (const u of foes(lying)) expect(u.action).toBe('defeat');
    for (const u of party(lying)) expect(u.action).toBe('victory');
    const fading = at(end + 2000 + 750);
    for (const u of foes(fading)) expect(u.alpha).toBeCloseTo(0.5, 1);
    expect(foes(at(end + 2000 + 1500)).length).toBe(0);
    expect(foes(at(end + 2100, { reduced: true })).length).toBe(0);
  });

  it('draws every fight facing the other side', () => {
    const r = raid(site, 'party', winAll(site));
    for (const stage of r.stages) {
      const p = picture(r, stage.offsetMs + 3000, { reduced: true });
      const mineX = party(p).reduce((sum, u) => sum + u.feet.x, 0) / party(p).length, theirX = foes(p).reduce((sum, u) => sum + u.feet.x, 0) / foes(p).length;
      for (const u of party(p)) expect(u.facing).toBe(theirX >= mineX ? 'se' : 'sw');
      for (const u of foes(p)) expect(u.facing).toBe(theirX >= mineX ? 'sw' : 'se');
    }
  });

  it('does not walk around a fallen fighter, and it lies where it fell until the fight ends', () => {
    const r = raid(site, 'party', [{ partyDamage: 100, foeDamage: 120, focus: OWN }, WIN, WIN, WIN, WIN].slice(0, SITES[site].minutes.length));
    const stage = r.stages[0];
    const log = stage.log as PartyBattleLog;
    const fell = log.events.find(e => e.kind === 'attack' && e.defenderId === OWN && e.healthAfter === 0)!;
    expect(fell).toBeTruthy();
    const lyingAt = picture(r, stage.offsetMs + fell.elapsedMs + 900);
    const own = lyingAt.units.find(u => u.id === OWN)!;
    expect(own.action).toBe('defeat');
    expect(own.hp).toBe(0);
    const spot = own.feet;
    expect(picture(r, stage.offsetMs + log.durationMs).units.find(u => u.id === OWN)!.feet).toEqual(spot);
    // The party walks on without it, and the view follows the first who stands.
    const walking = picture(r, windowEnd(stage) + 10_000);
    expect(walking.units.some(u => u.id === OWN)).toBe(false);
    expect(party(walking).length).toBe(log.participants.filter(p => p.side === 0 && p.id !== OWN && log.finalHp[log.participants.indexOf(p)] > 0).length);
    expect(walking.follow).toEqual(party(walking)[0].feet);
    // In the fight the view looks at the middle of the two sides.
    const mid = picture(r, stage.offsetMs + 3000, { reduced: true });
    const xs = mid.units.map(u => u.feet.x);
    expect(mid.follow.x).toBeGreaterThan(Math.min(...xs));
    expect(mid.follow.x).toBeLessThan(Math.max(...xs));
    // It comes back lying in the next fight when that log has it.
    const next = r.stages[1];
    expect(next.log.participants.some(p => p.id === OWN)).toBe(false);
    const withFallen: RaidLiveFight = { ...next, log: { ...(next.log as PartyBattleLog), participants: [...next.log.participants, { ...partyOf('solo')[0], initialHealth: 0 }] } };
    const back = raidPicture(raidJourney(mapOf(site)), input({ site, stages: [stage, withFallen] }, withFallen.offsetMs + 3000));
    const lying = back.units.find(u => u.id === OWN)!;
    expect(lying.action).toBe('defeat');
    expect(lying.hp).toBe(0);
  });

  it('follows the own gladiator while it stands, else the first who stands', () => {
    const r = raid(site, 'party', winAll(site));
    const p = picture(r, windowEnd(r.stages[0]) + 20_000);
    expect(p.follow).toEqual(p.units.find(u => u.own)!.feet);
    const stranger = picture(r, windowEnd(r.stages[0]) + 20_000, { ownId: null });
    expect(stranger.follow).toEqual(party(stranger)[0].feet);
  });

  it('ends a lost fight at the safe point, resting', () => {
    const lost = raid(site, 'party', [WIN, { partyDamage: 5, foeDamage: 400 }]);
    const stage = lost.stages[1];
    expect(stage.won).toBe(false);
    const safe = raidMap.safePoint;
    const early = picture(lost, windowEnd(stage) + 5000);
    expect(early.phase).toBe('safe');
    const later = picture(lost, windowEnd(stage) + 30 * MIN);
    expect(later.phase).toBe('safe');
    expect(foes(later)).toEqual([]);
    for (const u of later.units) expect(Math.hypot(tileOf(u.feet).x - safe.x, tileOf(u.feet).y - safe.y)).toBeLessThan(4);
    // It sits for 2 minutes, then sleeps for 4, over and over.
    const seen = new Set<string>();
    for (let s = 0; s < 720; s += 10) {
      const lead = picture(lost, windowEnd(stage) + 10 * MIN + s * 1000).units[0];
      seen.add(lead.action);
      expect(['sit', 'sleep']).toContain(lead.action);
      expect(lead.action).toBe(picture(lost, windowEnd(stage) + 10 * MIN + (s + 360) * 1000).units[0].action);
    }
    expect([...seen].sort()).toEqual(['sit', 'sleep']);
    expect(picture(lost, windowEnd(stage) + 30 * MIN, { replay: true }).phase).toBe('safe');
    expect(picture(lost, windowEnd(stage) + 30 * MIN, { reduced: true }).units.every(u => u.action === 'sit' || u.action === 'sleep' || u.action === 'idle')).toBe(true);
  });

  it('walks to the end after the last win, cheers for 6 s, then looks around', () => {
    const won = raid(site, 'party', winAll(site));
    const stage = won.stages.at(-1)!;
    const end = raidMap.end;
    const arrived = picture(won, windowEnd(stage) + 5 * MIN);
    expect(arrived.phase).toBe('end');
    for (const u of arrived.units) expect(Math.hypot(tileOf(u.feet).x - end.x, tileOf(u.feet).y - end.y)).toBeLessThan(4);
    expect(tileOf(arrived.units.find(u => u.own)!.feet)).toEqual({ x: end.x, y: end.y });
    // Cheering fills the first 6 s after it gets there, then it looks around.
    let cheer = -1, look = -1;
    for (let ms = 0; ms < 120_000; ms += 500) {
      const lead = picture(won, windowEnd(stage) + ms).units.find(u => u.own)!;
      if (lead.action === 'victory' && cheer < 0) cheer = ms;
      if (lead.action === 'search' && look < 0) look = ms;
    }
    expect(cheer).toBeGreaterThan(0);
    expect(look - cheer).toBeGreaterThanOrEqual(5500);
    expect(look - cheer).toBeLessThanOrEqual(6500);
  });

  // 2.0.6 Task 20: 6 s of raid time last 40 ms at 150 times speed, so a replay's party cheers until the replay ends.
  it('cheers in a replay from its arrival at the end until the replay is over, and not at replay speed', () => {
    const won = raid(site, 'party', winAll(site));
    const stage = won.stages.at(-1)!;
    const lead = (ms: number) => picture(won, windowEnd(stage) + ms, { replay: true }).units.find(u => u.own)!;
    expect(lead(2 * MIN).action).toBe('walk');
    const arrived = lead(5 * MIN + 1000);
    expect(arrived.action).toBe('victory');
    for (const ms of [6 * MIN, 12 * MIN, 30 * MIN, 150 * MIN]) {
      expect(lead(ms).action, `${ms / MIN} min`).toBe('victory');
      expect(picture(won, windowEnd(stage) + ms, { replay: true }).phase).toBe('end');
    }
    // The cheer's frames advance at a person's pace: 2 s of replay time (13 ms of real time at 150x) is not 2 s of animation.
    const step = lead(10 * MIN + 2000).animationMs - lead(10 * MIN).animationMs;
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(2000 / 100);
  });

  it('uses a stage\'s own offset when the read holds one, and waits in the room until the fight starts', () => {
    const late = 90_000;
    const r = raid(site, 'party', winAll(site), { 1: SITES[site].minutes[1] * MIN + late });
    const mapMinute = SITES[site].minutes[1] * MIN;
    const waiting = picture(r, mapMinute + 30_000);
    expect(waiting.phase).toBe('room');
    expect(foes(waiting)).toEqual([]);
    expect(picture(r, mapMinute + late + 3000).phase).toBe('fight');
    const [before, after] = [mapMinute + late - 100, mapMinute + late + 1].map(t => party(picture(r, t)));
    for (const u of before) expect(dist(u.feet, after.find(a => a.id === u.id)!.feet)).toBeLessThan(2);
  });

  it('shows a live read exactly as the finished read does at every moment so far', () => {
    const r = raid(site, 'party', winAll(site));
    const live = (t: number): Raid => ({ site, stages: r.stages.filter(s => s.offsetMs <= t).map(s => windowEnd(s) - 2000 <= t ? s : ({
      ordinal: s.ordinal, offsetMs: s.offsetMs, won: null, cues: s.cues.filter(c => s.offsetMs + c.elapsedMs <= t),
      log: { battleId: s.log.battleId, rulesVersion: s.log.rulesVersion, participants: s.log.participants, durationMs: s.log.durationMs,
        events: s.log.events.filter(e => s.offsetMs + e.elapsedMs <= t) },
    } as RaidLiveFight)) });
    const times = [16 * MIN + 500, 16 * MIN + 6000, 16 * MIN + 20_000, 16 * MIN + 80_000, 30 * MIN, 40 * MIN + 9000, 63 * MIN + 59_000, 64 * MIN + 5000, 100 * MIN, 120 * MIN];
    for (const t of times) {
      const finished = picture(r, t), partial = raidPicture(raidJourney(mapOf(site)), input(live(t), t));
      expect(partial.phase, `${t}`).toBe(finished.phase);
      expect(partial.units.map(u => [u.id, u.feet, u.action, u.alpha]), `${t}`).toEqual(finished.units.map(u => [u.id, u.feet, u.action, u.alpha]));
    }
  });
});
