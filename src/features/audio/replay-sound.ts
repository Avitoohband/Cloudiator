import type { BattleLog, PartyBattleLog } from '@contracts/events';
import type { Point, Rect } from '../../game/iso';
import { groupPartyReplay, type PartyReplayEvent } from '../../game/party-replay';
import { groupReplay, type ReplayEvent } from '../../game/replay';

export type CombatCue = 'hit' | 'crit' | 'potion';

type CombatLog = BattleLog | PartyBattleLog;
type CombatSample = { log: CombatLog; elapsedMs: number; source: 'live' | 'trip' };
const CUES_PER_SECOND = 4;
const MAX_SAMPLE_GAP_MS = 400;
const CLOCK_JUMP_TOLERANCE_MS = 100;

/** Lower is better. A fight outside the camera does not contribute a combat cue. */
export function campCombatPriority(feet: readonly [Point, Point], view: Rect, focused: boolean): number {
  if (!feet.some(({ x, y }) => x >= view.x && x < view.x + view.width && y >= view.y && y < view.y + view.height)) return Infinity;
  if (focused) return -1;
  const x = (feet[0].x + feet[1].x) / 2 - (view.x + view.width / 2);
  const y = (feet[0].y + feet[1].y) / 2 - (view.y + view.height / 2);
  return x * x + y * y;
}

function groupCue(events: readonly (ReplayEvent | PartyReplayEvent)[]): CombatCue | null {
  let cue: CombatCue | null = null;
  for (const event of events) {
    if (event.kind === 'potion') return 'potion';
    if (event.kind === 'attack' && event.hit && !event.evade) {
      if (event.critical) cue = 'crit';
      else cue ??= 'hit';
    }
  }
  return cue;
}

/** The first group after `ms`, or `groups.length` when there are no later groups. */
function nextGroup(groups: readonly { elapsedMs: number }[], ms: number): number {
  let low = 0, high = groups.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (groups[middle].elapsedMs <= ms) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Uses each player's presented range and keeps a rolling limit in real time. */
export function createReplaySoundCursor(emit: (cue: CombatCue) => void) {
  let played: { at: number; cue: CombatCue }[] = [];
  let previous: (CombatSample & { nowMs: number }) | null = null;

  /** Only call for continuous playback ticks. A seek changes the next tick's start. */
  function advance(log: CombatLog, fromMs: number, throughMs: number, nowMs: number, rate = 1) {
    throughMs = Math.min(throughMs, log.durationMs);
    if (!(throughMs > fromMs)) return;
    const groups = 'winnerSide' in log ? groupPartyReplay(log) : groupReplay(log);
    const start = nextGroup(groups, fromMs);
    const end = nextGroup(groups, throughMs);
    if (start === end) return;
    played = played.filter(({ at }) => nowMs - at < 1_000);
    const available = CUES_PER_SECOND - played.length;
    if (!available) return;
    // A fast replay can fill the window with ordinary hits before a later potion or crit is revealed.
    const hitSlots = rate > 1 ? CUES_PER_SECOND - 1 - played.filter(({ cue }) => cue === 'hit').length : available;

    // Prefer potions, then critical hits, among groups newly presented in this tick.
    // Play the selected groups in their original order and discard any overflow.
    const candidates: Record<CombatCue, number[]> = { potion: [], crit: [], hit: [] };
    for (let index = start; index < end; index++) {
      const cue = groupCue(groups[index].events);
      if (cue && candidates[cue].length < (cue === 'hit' ? hitSlots : available)) candidates[cue].push(index);
    }
    const selected = (['potion', 'crit', 'hit'] as const)
      .flatMap(cue => candidates[cue].map(index => ({ cue, index })))
      .slice(0, available)
      .sort((first, second) => first.index - second.index);
    for (const { cue } of selected) {
      played.push({ at: nowMs, cue });
      emit(cue);
    }
  }

  /** Live and whole-trip fights are sampled from the view's continuous, 1× combat clock. */
  function sample(current: CombatSample | null, nowMs: number) {
    const last = previous;
    previous = current && { ...current, nowMs };
    if (!current || !last || current.log !== last.log || current.source !== last.source) return;
    const gap = nowMs - last.nowMs;
    if (gap <= 0 || gap > MAX_SAMPLE_GAP_MS || current.elapsedMs - last.elapsedMs > gap + CLOCK_JUMP_TOLERANCE_MS) return;
    advance(current.log, last.elapsedMs, current.elapsedMs, nowMs);
  }

  return { advance, sample };
}
