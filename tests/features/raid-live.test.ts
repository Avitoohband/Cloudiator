// 2.0.6 final wave: a raid watched live, with the reads cut by the clock as the server cuts them.
import { describe, expect, it } from 'vitest';
import type { PartyAttack } from '@contracts/events';
import type { RaidRunRead } from '@contracts/raids';
import { loadAssetManifest } from '@/game/assets';
import { raidJourney, raidPicture } from '@/game/raid-stage';
import { RAID_LIVE_DELAY_MS, raidLiveMs, reachedStages } from '@/features/raids/raid-state';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { raidReadAt } from '../fixtures/raid-live';

const startSlotIndex = 373_249, start = startSlotIndex * 4_800_000;
const log = DUNGEON_FIXTURES['full-victory'].fights[3].log;
const own = log.participants[0].id;
const whole: RaidRunRead = { activityId: 'a', runId: 'r', content: 'ironwake-redoubt', mode: 'party', startSlotIndex, endAtMs: start + 9_600_000, stage: 'victory',
  stages: [16, 40].map((minute, index) => ({ ordinal: index + 1, offsetMs: minute * 60_000, won: true, log, cues: [] })) };
const journey = raidJourney(loadAssetManifest().maps.find(map => map.id === 'ironwake-redoubt')!);

/** Watches the first fight live at 60 pictures a second: a read every 2.5 s after the last answer, each 300 ms under way. */
function watch(firstReadMs: number) {
  const fight = whole.stages[0], from = start + fight.offsetMs;
  const answers: { atMs: number; read: RaidRunRead }[] = [];
  for (let asked = from + firstReadMs; asked < from + log.durationMs + 12_000; asked += 2800) answers.push({ atMs: asked + 300, read: raidReadAt(whole, asked + 150) });
  const posed = new Set<string>(), numbered = new Set<string>();
  for (let now = answers[0].atMs; now < from + log.durationMs + 10_000; now += 16) {
    const read = answers.filter(answer => answer.atMs <= now).at(-1)!.read;
    const elapsedMs = raidLiveMs(read, now), inFight = elapsedMs - fight.offsetMs;
    const picture = raidPicture(journey, { content: read.content, stages: reachedStages(read.stages, elapsedMs), elapsedMs, ownId: own, ownName: 'Aster', replay: false, reduced: false, tilesPerSecond: 1 });
    for (const unit of picture.units) if (unit.action === 'attack') posed.add(`${unit.id}@${Math.round(inFight - unit.animationMs)}`);
    for (const hit of picture.hits) numbered.add(`${hit.target}@${Math.round(inFight - hit.elapsedMs)}`);
  }
  const attacks = log.events.filter((event): event is PartyAttack => event.kind === 'attack');
  const hits = attacks.filter(event => event.hit);
  return { posed: attacks.filter(event => posed.has(`${event.attackerId}@${event.elapsedMs}`)).length / attacks.length,
    numbered: hits.filter(event => numbered.has(`${event.defenderId}@${event.elapsedMs}`)).length / hits.length };
}

describe('a raid watched live', () => {
  it('draws nearly every attack and the number of every hit, whenever the first read comes', () => {
    for (let first = 0; first <= 2500; first += 500) {
      const seen = watch(first);
      expect(seen.posed, `attack poses, first read ${first} ms into the fight`).toBeGreaterThan(0.9);
      expect(seen.numbered, `numbers, first read ${first} ms into the fight`).toBe(1);
    }
  });

  it('is a constant 4 s behind the clock from the raid’s start to its end', () => {
    expect(RAID_LIVE_DELAY_MS).toBe(4000);
    expect(raidLiveMs(whole, start - 1000)).toBe(0);
    expect(raidLiveMs(whole, start + 3999)).toBe(0);
    for (const ms of [5000, 16 * 60_000, 16 * 60_000 + 2500, 100 * 60_000]) expect(raidLiveMs(whole, start + ms)).toBe(ms - 4000);
    expect(raidLiveMs(whole, whole.endAtMs + 60_000)).toBe(9_600_000);
  });

  it('keeps back a fight the shown time has not reached, and hands on the same list when it holds none', () => {
    const at = 40 * 60_000;
    expect(reachedStages(whole.stages, at - 1).map(stage => stage.ordinal)).toEqual([1]);
    expect(reachedStages(whole.stages, at)).toBe(whole.stages);
  });
});
