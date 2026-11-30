import type { RaidCue } from '@contracts/raids';

export type RaidSite = 'ironwake-redoubt' | 'cinder-aerie';

const stages = {
  'ironwake-redoubt': ['Gate watch', 'Winch room', 'Floodwall', 'Command yard', 'Ironwake Keeper'],
  'cinder-aerie': ['Hatch stair', 'Ash bridge', 'Signal door', 'Veyr, the Ashwing'],
} as const;
export const raidSite = (site: string): site is RaidSite => Object.hasOwn(stages, site);
export const raidName = (site: RaidSite) => site === 'ironwake-redoubt' ? 'Ironwake Redoubt' : 'The Cinder Aerie';
export const raidLevel = (site: RaidSite) => site === 'ironwake-redoubt' ? 27 : 30;
export const raidCost = (site: RaidSite) => site === 'ironwake-redoubt' ? 60 : 40;
export const raidStages = (site: RaidSite): readonly string[] => stages[site];
export const RAID_RESET = 'Resets Monday at 00:00 UTC.';
export const QUEST_NAME = 'Save Prince Tavin';
export const RAID_MINUTE = 60_000;

type Week = { startsUsed: number; cleared: boolean };
export function weekNotice(week: Week) {
  return week.cleared ? 'Cleared this week' : week.startsUsed >= 2 ? 'No attempts left this week'
    : `${2 - week.startsUsed} of 2 attempts left this week`;
}

export function canBook(site: RaidSite, level: number, week: Week, booking: { content: RaidSite } | null) {
  return !booking && level >= raidLevel(site) && (site === 'cinder-aerie' || !week.cleared && week.startsUsed < 2);
}

export function raidFrame<T extends { ordinal: number; offsetMs: number; won: boolean | null }>(site: RaidSite, elapsedMs: number, all: readonly T[]) {
  const duration = site === 'ironwake-redoubt' ? 160 : 80;
  const ms = Math.min(duration * RAID_MINUTE, Math.max(0, elapsedMs));
  const reached: T[] = [];
  let stopped = false;
  for (const stage of all) {
    if (stage.offsetMs > ms || stopped) break;
    reached.push(stage);
    stopped = stage.won === false;
  }
  return { minute: Math.floor(ms / RAID_MINUTE), duration, reached, evening: duration === 160 && ms >= 80 * RAID_MINUTE, stopped };
}

const BREATH_DISPLAY_MS = 600;

export function cueAt(cues: readonly RaidCue[], elapsedMs: number): RaidCue | null {
  for (let i = cues.length - 1; i >= 0; i--) {
    const cue = cues[i];
    if (cue.elapsedMs > elapsedMs) continue;
    const previous = cues[i - 1];
    // Combat opens the guard in the breath's batch. Give the breath a visible beat before showing that guard.
    if (cue.cue === 'guard-open' && previous?.cue === 'breath' && previous.elapsedMs === cue.elapsedMs
      && elapsedMs - cue.elapsedMs < BREATH_DISPLAY_MS) return previous;
    return cue;
  }
  return null;
}
