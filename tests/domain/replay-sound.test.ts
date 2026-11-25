import { describe, expect, it } from 'vitest';
import type { BattleAction, BattleLog } from '@contracts/events';
import { campCombatPriority, createReplaySoundCursor, type CombatCue } from '@/features/audio/replay-sound';
import { createReplayController } from '@/game/replay';
import { POTION_DRINK, POTION_PARTY_REPLAY, POTION_REPLAY } from '../fixtures/potion-replay';

function testCursor() {
  const cues: CombatCue[] = [];
  return { cues, cursor: createReplaySoundCursor(cue => cues.push(cue)) };
}

const landed = POTION_REPLAY.events.find((event): event is BattleAction => event.kind === 'attack')!;
const attack = (elapsedMs: number, flags: Partial<BattleAction> = {}): BattleAction => ({ ...landed, elapsedMs, ...flags });

describe('replay combat sound', () => {
  it('uses the strongest revealed cue in an applied party group', () => {
    const { cursor, cues } = testCursor();
    cursor.advance(POTION_PARTY_REPLAY, 9_000, 9_059, 40);
    expect(cues).toEqual([]);
    cursor.advance(POTION_PARTY_REPLAY, 9_059, 9_060, 41);
    cursor.advance(POTION_PARTY_REPLAY, 9_060, 9_160, 141);
    expect(cues).toEqual(['potion']);
  });

  it('skips misses, dodges and the victory event, and emits one cue per strike group', () => {
    const { cursor, cues } = testCursor();
    const log: BattleLog = { ...POTION_REPLAY, events: [
      attack(100, { hit: false, critical: true }), attack(200, { evade: true }),
      attack(300), attack(300, { critical: true }), attack(400, { defend: true }),
      { kind: 'victory', sequence: 5, elapsedMs: 500, winnerId: 'aster', loserId: 'varro', reason: 'defeat' },
    ] };
    cursor.advance(log, 0, 600, 10);
    expect(cues).toEqual(['crit', 'hit']);
  });

  it('keeps up to four groups in a real rolling second and drops low-priority overflow', () => {
    const { cursor, cues } = testCursor();
    const log: BattleLog = { ...POTION_REPLAY, events: [
      attack(10), attack(20), attack(30), attack(40), attack(50, { critical: true }),
      { ...POTION_DRINK, elapsedMs: 60 }, attack(2_000), attack(2_010),
    ] };
    cursor.advance(log, 0, 60, 100);
    cursor.advance(log, 60, 2_000, 1_099);
    expect(cues).toEqual(['hit', 'hit', 'crit', 'potion']);
    cursor.advance(log, 2_000, 2_010, 1_100);
    expect(cues).toEqual(['hit', 'hit', 'crit', 'potion', 'hit']);
  });

  it('leaves room for a fast-playback potion after several ordinary hits on separate ticks', () => {
    const { cursor, cues } = testCursor();
    const log: BattleLog = { ...POTION_REPLAY, events: [attack(10), attack(20), attack(30), attack(40), { ...POTION_DRINK, elapsedMs: 50 }] };
    cursor.advance(log, 0, 10, 100, 4);
    cursor.advance(log, 10, 20, 200, 4);
    cursor.advance(log, 20, 30, 300, 4);
    cursor.advance(log, 30, 40, 400, 4);
    cursor.advance(log, 40, 50, 500, 4);
    expect(cues).toEqual(['hit', 'hit', 'hit', 'potion']);
  });

  it('keeps skips and seeks silent, then sounds events crossed on a new Watch again pass', () => {
    const { cursor, cues } = testCursor();
    const player = createReplayController(POTION_REPLAY);
    const tick = (deltaMs: number, nowMs: number) => {
      const fromMs = player.frame.throughMs;
      player.tick(deltaMs);
      cursor.advance(POTION_REPLAY, fromMs, player.frame.throughMs, nowMs);
    };

    player.play();
    player.seek(9_059);
    tick(1, 30);
    player.skipToResult();
    tick(1, 40);
    expect(cues).toEqual(['potion']);

    player.restart();
    tick(2_999, 3_039);
    expect(cues).toEqual(['potion']);
    tick(1, 3_040);
    expect(cues).toEqual(['potion', 'hit']);
  });

  it('starts a fresh baseline on load, background resume, time jumps and source switches', () => {
    const { cursor, cues } = testCursor();
    cursor.sample({ log: POTION_REPLAY, source: 'live', elapsedMs: 2_990 }, 0);
    cursor.sample({ log: POTION_REPLAY, source: 'live', elapsedMs: 3_010 }, 20);
    cursor.sample(null, 30);
    cursor.sample({ log: POTION_REPLAY, source: 'live', elapsedMs: 6_001 }, 100);
    cursor.sample({ log: POTION_REPLAY, source: 'live', elapsedMs: 9_061 }, 150);
    cursor.sample({ log: POTION_REPLAY, source: 'trip', elapsedMs: 16_990 }, 160);
    cursor.sample({ log: POTION_REPLAY, source: 'trip', elapsedMs: 17_000 }, 170);
    expect(cues).toEqual(['hit', 'hit']);
  });

  it('keeps the first frame of a new chapter and a long frame gap silent', () => {
    const { cursor, cues } = testCursor();
    cursor.sample({ log: POTION_REPLAY, source: 'trip', elapsedMs: 2_990 }, 0);
    cursor.sample({ log: POTION_PARTY_REPLAY, source: 'trip', elapsedMs: 6_001 }, 10);
    cursor.sample({ log: POTION_PARTY_REPLAY, source: 'trip', elapsedMs: 9_061 }, 3_070);
    expect(cues).toEqual([]);
  });

  it('prefers the focused visible camp fight, then the one closest to the camera center', () => {
    const view = { x: 0, y: 0, width: 100, height: 100 };
    const offscreen = [{ x: 120, y: 80 }, { x: 130, y: 80 }] as const;
    const edge = [{ x: 80, y: 80 }, { x: 110, y: 80 }] as const;
    const center = [{ x: 40, y: 50 }, { x: 60, y: 50 }] as const;
    expect(campCombatPriority(offscreen, view, true)).toBe(Infinity);
    expect(campCombatPriority(edge, view, true)).toBeLessThan(campCombatPriority(center, view, false));
    expect(campCombatPriority(center, view, false)).toBeLessThan(campCombatPriority(edge, view, false));
  });
});
