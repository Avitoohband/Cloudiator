// Pure expedition stage core. Given a revealed timeline and the display clock (estimated server time),
// it returns everything the expedition view and scene show: the stages revealed by that time, the
// phase, the progress along the 80-minute slot, where the gladiator is on its journey, the revealed
// battle to play, health read from the battle logs, replay availability and the settled summary.
// It never computes an outcome, health or reward: those come from the published stages, logs and
// summary. Only stages whose revealedAtMs <= displayNowMs exist here, even when the timeline holds
// later ones, and the summary appears only once its settlement time has passed. No Phaser, React,
// clock or randomness is used, so the same inputs always give the same state.
import type { ActivitySummary, BattleLog, RevealedStage, RevealedTimeline } from '@contracts/events';
import { RULES_V1 } from '@domain/rules-v1';
import { REPLAY_OUTRO_MS, reduceReplay } from './replay';
import { replayKept } from '../lib/replay-retention';

/** One expedition fills one shared slot: depart at minute 0, encounters at 20, 40 and 60, arrival at 80. */
export const EXPEDITION_MS = RULES_V1.clock.slotMs;
/** Encounters on every expedition (the catalog's `encounters`); after the last one the gladiator heads home. */
export const EXPEDITION_ENCOUNTERS = 3;
export const ENCOUNTER_INTERVAL_MS = EXPEDITION_MS / (EXPEDITION_ENCOUNTERS + 1);
export type EncounterCount = 3 | 4;
/** The gladiator leaves its search spot this long before the next encounter is due, to wait at the spot. */
export const EXPEDITION_APPROACH_MS = 45_000;

/** Named points of the journey, in route order; the scene resolves them on the expedition map. */
export const JOURNEY = ['start', 'search-1', 'encounter-1', 'search-2', 'encounter-2', 'search-3', 'encounter-3', 'search-4', 'end'] as const;
export type JourneyPoint = (typeof JOURNEY)[number] | 'encounter-4' | 'search-5' | 'safe';
const DEEP_JOURNEY: readonly JourneyPoint[] = [...JOURNEY.slice(0, -1), 'encounter-4', 'search-5', 'end'];
export const journeyPoints = (count: EncounterCount): readonly JourneyPoint[] => count === 4 ? DEEP_JOURNEY : JOURNEY;

export type ExpeditionPhase = 'depart' | 'exploration' | 'encounter' | 'safe-return' | 'returning' | 'arrived' | 'preparing' | 'settled';

/**
 * Where the gladiator is: it left `from` `walkedMs` ago (display time) for `to`, and does `then` once it
 * arrives. The scene walks the map path between the two points at the actors' walking speed and holds
 * at `to`. `segment` is the index of `from` in JOURNEY (the route segment being walked). `leave` means
 * the expedition has arrived at camp: the gladiator leaves the scene from `to`, `walkedMs` ago.
 */
export type RouteProgress = {
  readonly segment: number;
  readonly from: JourneyPoint;
  readonly to: JourneyPoint;
  readonly walkedMs: number;
  readonly then: 'search' | 'wait' | 'fight' | 'rest' | 'leave';
  /**
   * Searching only: the `walkedMs` at which the search ends and the gladiator sets off from its search spot for the next
   * leg (the approach). Its search cycle walks a few steps around the spot and is back on the spot by then, so the next
   * leg starts where it stands (Avi, 2026-10-29).
   */
  readonly untilMs?: number;
  /**
   * Leaving after a defeat only: the rest route it was on at the safe point (at the same display time). The gladiator
   * keeps that rest pose while the scene fades it out, instead of standing up first (Task 15 review round 2 Minor 2).
   */
  readonly rest?: RouteProgress;
};

export type VisibleStage = {
  readonly id: string;
  readonly kind: RevealedStage['kind'];
  /** The published label, except `Encounter N` while that battle is still being fought. */
  readonly label: string;
  readonly startedAtMs: number;
  readonly endsAtMs: number;
  /** 1-based encounter number for encounter stages. */
  readonly encounter: number | null;
  /** An encounter whose battle has not ended by the display time. */
  readonly inProgress: boolean;
  /** Only once the battle has ended. */
  readonly outcome: 'victory' | 'defeat' | null;
  /** A completed encounter whose battle log is kept (not pruned, not expired). */
  readonly replay: boolean;
  /** The zero-length arrival that completes the expedition. */
  readonly final: boolean;
};

export type ExpeditionBattle = {
  readonly stageId: string;
  readonly encounter: number;
  readonly log: BattleLog;
  /** Display time since the battle started; the replay controller is seeked to it. */
  readonly elapsedMs: number;
  readonly finished: boolean;
};

export type ExpeditionSceneState = {
  readonly activityId: string;
  readonly encounterCount?: 4;
  readonly displayNowMs: number;
  readonly phase: ExpeditionPhase;
  /** Revealed stages in order, for the activity log. */
  readonly stages: readonly VisibleStage[];
  readonly current: VisibleStage | null;
  /** Position on the 80-minute strip; null until the departure is revealed. */
  readonly progress: { readonly startMs: number; readonly endMs: number; readonly fraction: number; readonly minute: number } | null;
  readonly route: RouteProgress | null;
  /** The current route's search spot. */
  readonly searchSpot: 1 | 2 | 3 | 4 | 5 | null;
  /** The latest revealed encounter that has a battle log, for playback in the scene. */
  readonly battle: ExpeditionBattle | null;
  /** The gladiator's health, read from the latest battle log (running health during a fight). */
  readonly hp: { readonly current: number; readonly max: number; readonly encounter: number } | null;
  /**
   * The gladiator as the first revealed battle log shows it (participant 0): its id and gear. The logged
   * name is not an identity (Task 9 logs say "Gladiator"); views take names from the public world actor.
   */
  readonly gladiator: StageGladiator | null;
  /** The arrival stage is revealed. */
  readonly complete: boolean;
  /** Once complete: from the summary when settled, otherwise from the revealed encounters. */
  readonly outcome: 'success' | 'failure' | null;
  /** The settled summary (owner timelines only), once its settlement time has passed. */
  readonly summary: ActivitySummary | null;
  /**
   * At the display time the encounter replays are no longer kept, by the settled owner summary or, for anyone, the settled
   * public completion (Task 22.5: decided by time, so a summary still saying available past its expiry counts). After
   * cleanup an expedition has no stage left, only this and its summary.
   */
  readonly replayExpired: boolean;
  /** Minute 80 has passed and no summary is visible: an owner sees "Processing results". */
  readonly awaitingSummary: boolean;
};

type Battled = RevealedStage & { battleLog: BattleLog };
type StageGladiator = { readonly id: string; readonly equipmentSilhouettes: readonly string[] };

const gladiatorOf = (log: BattleLog): StageGladiator =>
  ({ id: log.participants[0].gladiatorId ?? log.participants[0].id, equipmentSilhouettes: [...log.participants[0].equipmentSilhouettes] });

/**
 * The gladiator of the whole timeline, whatever the display time: the first battle log's participant 0. The state's
 * `gladiator` knows only the logs revealed by its display time, so it names nobody until the first fight starts; a view that
 * replays an old trip needs the gladiator from its first moment (Patch A Task 7).
 */
export function timelineGladiator(timeline: RevealedTimeline): StageGladiator | null {
  const log = timeline.stages.find((stage): stage is Battled => !!stage.battleLog)?.battleLog;
  return log ? gladiatorOf(log) : null;
}

/** Deep-freezes the state it built; the caller's battle logs are shared by reference and left untouched. */
function freeze<V>(value: V, shared: ReadonlySet<object>): V {
  if (value && typeof value === 'object' && !shared.has(value) && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child, shared);
  }
  return value;
}

/**
 * The logged winner alone decides an encounter, as Task 9 settles it: a simultaneous defeat whose seeded
 * tie-break names the gladiator is a victory even at 0 HP. Health never decides it.
 */
function logOutcome(log: BattleLog): 'victory' | 'defeat' {
  return log.winnerId === log.participants[0].id ? 'victory' : 'defeat';
}

/** The outcome of an ended encounter: its log, else the stage that follows it, else its published label. */
export function encounterOutcome(stage: RevealedStage, next: RevealedStage | undefined): 'victory' | 'defeat' | null {
  if (stage.battleLog) return logOutcome(stage.battleLog);
  if (next?.kind === 'exploration' || next?.kind === 'travel') return 'victory';
  if (next?.kind === 'return' && next.endsAtMs > next.startedAtMs) return 'defeat';
  const word = /:\s*(victory|defeat)\s*$/i.exec(stage.label)?.[1]?.toLowerCase();
  return word === 'victory' || word === 'defeat' ? word : null;
}

export const isFinal = (stage: RevealedStage) => stage.kind === 'settlement' || (stage.kind === 'return' && stage.endsAtMs <= stage.startedAtMs);
const point = (name: string) => name as JourneyPoint;
const segmentOf = (from: JourneyPoint, count: EncounterCount) => Math.max(0, journeyPoints(count).indexOf(from));

/** A leg the journey walks: the gladiator sets off from `from` for `to` at `atMs` (display time). */
export type StageWalk = { readonly atMs: number; readonly from: JourneyPoint; readonly to: JourneyPoint };

/**
 * The legs of a stage that is not an encounter, after `n` encounters (`last` the latest of them, if any): where the gladiator is
 * (`here`), when it sets off (`leave`: the fighters finish their result poses before the gladiator moves on), the leg to the
 * next search spot (`search`, from `leave`) and the leg from that spot to the next encounter spot or the route's end
 * (`approach`, from `stage.endsAtMs - EXPEDITION_APPROACH_MS`, never before `leave`). `journeyAt` follows these legs and
 * `stageWalks` lists them, so the rule lives here once and the two cannot drift.
 */
function legsOf(stage: RevealedStage, last: RevealedStage | undefined, n: number, count: EncounterCount) {
  const here = point(n ? `encounter-${n}` : 'start');
  const leave = last ? last.endsAtMs + REPLAY_OUTRO_MS : stage.startedAtMs;
  const spot = point(`search-${n + 1}`);
  const next = point(n >= count ? 'end' : `encounter-${n + 1}`);
  const search: StageWalk = { atMs: leave, from: here, to: spot };
  const approach: StageWalk = { atMs: Math.max(leave, stage.endsAtMs - EXPEDITION_APPROACH_MS), from: spot, to: next };
  return { here, leave, search, approach };
}

/**
 * The gladiator's movement during the current stage. Departing, exploring after a won encounter and
 * travelling home after the last one all follow one pattern: finish the result poses at the encounter,
 * walk to the next search spot and search there, then walk on and wait at the next encounter spot (or
 * the route's end) shortly before it is due. A fight happens at its encounter spot; after a defeat the
 * gladiator walks back to the safe point and rests there. Once the expedition arrives at camp, the
 * gladiator leaves the scene from where it waited (the trail's end) or rested (the safe point), in the
 * pose it had there.
 */
function journeyAt(t: number, stage: RevealedStage, current: VisibleStage, upToCurrent: RevealedStage[], encounterOf: Map<RevealedStage, number>, failed: boolean, count: EncounterCount): RouteProgress {
  const go = (from: JourneyPoint, to: JourneyPoint, since: number, then: RouteProgress['then']): RouteProgress =>
    ({ segment: segmentOf(from, count), from, to, walkedMs: Math.max(0, t - since), then });
  const last = [...upToCurrent].reverse().find(s => s.kind === 'encounter');
  const n = last ? encounterOf.get(last)! : 0;
  const { here, leave, search, approach } = legsOf(stage, last, n, count);
  if (current.final) {
    if (!failed) return go('end', 'end', stage.startedAtMs, 'leave');
    // It has rested at the safe point since the walk back that began after its defeat (or with the return stage).
    const restFrom = last ? leave : upToCurrent.find(s => s.kind === 'return' && !isFinal(s))?.startedAtMs ?? stage.startedAtMs;
    return { ...go('safe', 'safe', stage.startedAtMs, 'leave'), rest: go(here, 'safe', restFrom, 'rest') };
  }
  if (stage === last) return go(here, here, stage.startedAtMs, 'fight');
  if (last && t < leave) return go(here, here, last.startedAtMs, 'fight');
  if (stage.kind === 'return') return go(here, 'safe', leave, 'rest');
  return t < approach.atMs
    ? { ...go(search.from, search.to, search.atMs, 'search'), untilMs: approach.atMs - search.atMs }
    : go(approach.from, approach.to, approach.atMs, 'wait');
}

/**
 * Every leg `journeyAt` walks over the whole timeline, in order: from each exploring, travelling or returning stage, the leg
 * from its leave time (the result poses are over) and, for the first two kinds, the leg from its approach time (it sets off
 * from the search spot for the next encounter spot). A leg is listed when some display time puts the route on it, so the route
 * `renderExpeditionStage` returns a millisecond after `atMs` is this leg and has walked at most that long.
 *
 * Only these legs are walks. The steps a search takes around its spot (`SEARCH_PATTERN` in expedition-path.ts) are the pose's,
 * not the route's: the route stays on the leg that brought the gladiator to the spot until the approach, so they are not
 * listed, and a search's wander time is part of the search, not of any walk. The same goes for a fight, its result poses and a
 * rest, which stay where they are.
 */
export function stageWalks(timeline: RevealedTimeline, count: EncounterCount = EXPEDITION_ENCOUNTERS): StageWalk[] {
  const walks: StageWalk[] = [];
  const { stages } = timeline;
  let encounters = 0;
  let last: RevealedStage | undefined;
  stages.forEach((stage, i) => {
    if (stage.kind === 'encounter') { last = stage; encounters += 1; return; }
    if (isFinal(stage)) return;
    // The same legs as `journeyAt` follows (`legsOf`).
    const { here, leave, search, approach } = legsOf(stage, last, Math.min(encounters, count), count);
    if (stage.kind === 'return') { walks.push({ atMs: leave, from: here, to: 'safe' }); return; }
    // The stage is current until the next one starts; a leg that no display time reaches while it is current is not walked.
    const until = stages[i + 1]?.startedAtMs ?? Infinity;
    if (leave < Math.min(approach.atMs, until)) walks.push(search);
    if (approach.atMs < until) walks.push(approach);
  });
  return walks;
}

/** The stages revealed by `t` as the view shows them, each encounter's number, and the latest one started by `t` (-1: none). */
function visibleStages(revealed: RevealedStage[], t: number, count: EncounterCount, replayExpired: boolean) {
  let encounters = 0;
  const encounterOf = new Map<RevealedStage, number>();
  const stages: VisibleStage[] = revealed.map((stage, i) => {
    const encounter = stage.kind === 'encounter' ? (encounters += 1) : null;
    if (encounter !== null) encounterOf.set(stage, encounter);
    const inProgress = encounter !== null && t < stage.endsAtMs;
    const outcome = encounter !== null && !inProgress ? encounterOutcome(stage, revealed[i + 1]) : null;
    return {
      id: stage.id, kind: stage.kind,
      label: inProgress ? count === 4 ? stage.label.replace(/:\s*(victory|defeat)\s*$/i, '') : `Encounter ${encounter}` : stage.label,
      startedAtMs: stage.startedAtMs, endsAtMs: stage.endsAtMs,
      encounter, inProgress, outcome,
      replay: encounter !== null && !inProgress && !!stage.battleLog && !replayExpired,
      final: isFinal(stage),
    };
  });
  let index = -1;
  for (let i = 0; i < revealed.length; i += 1) if (revealed[i].startedAtMs <= t) index = i;
  return { stages, encounterOf, index };
}

/** A lost encounter, or a published walk back to the safe point, sends the gladiator to rest there. */
const failedAt = (revealed: RevealedStage[], stages: VisibleStage[]) =>
  stages.some(s => s.encounter !== null && s.outcome === 'defeat') || revealed.some(s => s.kind === 'return' && !isFinal(s));

function routeOf(t: number, revealed: RevealedStage[], stages: VisibleStage[], encounterOf: Map<RevealedStage, number>, index: number, count: EncounterCount) {
  const currentStage = index >= 0 ? revealed[index] : undefined;
  const current = index >= 0 ? stages[index] : null;
  return currentStage && current ? journeyAt(t, currentStage, current, revealed.slice(0, index + 1), encounterOf, failedAt(revealed, stages), count) : null;
}

/**
 * 2.0.7 (plan Task 11): only where the gladiator is at display time `displayNowMs`, as `renderExpeditionStage(...).route` says it, without
 * the rest of the state (its health, its summary): a pet on the trail asks it for many moments of the trip.
 */
export function expeditionRouteAt(timeline: RevealedTimeline, displayNowMs: number, count: EncounterCount = EXPEDITION_ENCOUNTERS): RouteProgress | null {
  const revealed = timeline.stages.filter(stage => stage.revealedAtMs <= displayNowMs);
  const { stages, encounterOf, index } = visibleStages(revealed, displayNowMs, count, false);
  return routeOf(displayNowMs, revealed, stages, encounterOf, index, count);
}

export function renderExpeditionStage(timeline: RevealedTimeline, displayNowMs: number, count: EncounterCount = EXPEDITION_ENCOUNTERS): ExpeditionSceneState {
  const t = displayNowMs;
  const revealed = timeline.stages.filter(stage => stage.revealedAtMs <= t);
  const summary = timeline.summary && timeline.summary.settledAtMs <= t ? structuredClone(timeline.summary) : null;
  // Replay expiry, like everything else in the summary, counts only once the summary is settled; a spectator's public
  // completion decides the same way (Task 22.5).
  const completion = timeline.completion && timeline.completion.settledAtMs <= t ? timeline.completion : null;
  const expiry = summary?.replayExpiry ?? completion?.replayExpiry;
  const replayExpired = !!expiry && !replayKept(expiry, t);

  const { stages, encounterOf, index } = visibleStages(revealed, t, count, replayExpired);
  const encounters = encounterOf.size;
  const currentStage = index >= 0 ? revealed[index] : undefined;
  const current = index >= 0 ? stages[index] : null;
  const departure = revealed[0];
  const startMs = departure?.startedAtMs ?? null;

  // Phase.
  const complete = stages.some(s => s.final);
  let phase: ExpeditionPhase;
  if (!currentStage || !current) phase = 'preparing';
  else if (current.final) phase = summary ? 'settled' : 'arrived';
  else if (t >= currentStage.endsAtMs) phase = 'preparing';
  else if (currentStage.kind === 'depart') phase = 'depart';
  else if (currentStage.kind === 'encounter') phase = 'encounter';
  else if (currentStage.kind === 'travel') phase = encounters > 0 ? 'returning' : 'depart';
  else if (currentStage.kind === 'return') phase = 'safe-return';
  else phase = 'exploration';

  // The latest revealed encounter with a log: played in the scene and the source of health.
  let battle: ExpeditionBattle | null = null;
  for (const stage of revealed) {
    if (stage.kind !== 'encounter' || !stage.battleLog) continue;
    battle = { stageId: stage.id, encounter: encounterOf.get(stage)!, log: stage.battleLog, elapsedMs: t - stage.startedAtMs, finished: t >= stage.endsAtMs };
  }
  const latestEncounter = [...revealed].reverse().find(stage => stage.kind === 'encounter');
  let hp: ExpeditionSceneState['hp'] = null;
  if (battle && latestEncounter?.id === battle.stageId) {
    const me = battle.log.participants[0];
    hp = { current: battle.finished ? battle.log.finalHp[0] : reduceReplay(battle.log, battle.elapsedMs).hp[0], max: me.maxHealth, encounter: battle.encounter };
  }
  const firstLog = revealed.find((stage): stage is Battled => !!stage.battleLog)?.battleLog;
  const gladiator = firstLog ? gladiatorOf(firstLog) : null;

  // Journey.
  const failed = failedAt(revealed, stages);
  const route = routeOf(t, revealed, stages, encounterOf, index, count);
  const searchSpot = route && route.to.startsWith('search-') ? (Number(route.to.slice('search-'.length)) as 1 | 2 | 3 | 4 | 5) : null;

  const outcome: ExpeditionSceneState['outcome'] = !complete ? null : summary ? (summary.success ? 'success' : 'failure') : failed ? 'failure' : 'success';
  const progress = startMs === null ? null : (() => {
    const elapsed = Math.min(EXPEDITION_MS, Math.max(0, t - startMs));
    return { startMs, endMs: startMs + EXPEDITION_MS, fraction: elapsed / EXPEDITION_MS, minute: elapsed / 60_000 };
  })();

  return freeze({
    activityId: timeline.activityId,
    ...(count === 4 ? { encounterCount: count } : {}),
    displayNowMs: t,
    phase,
    stages,
    current,
    progress,
    route,
    searchSpot,
    battle,
    hp,
    gladiator,
    complete,
    outcome,
    summary,
    awaitingSummary: !summary && startMs !== null && t >= startMs + EXPEDITION_MS,
    replayExpired,
  }, new Set(revealed.flatMap(stage => (stage.battleLog ? [stage.battleLog] : []))));
}

/**
 * Display times when a fresh timeline read may reveal more: the end of the current stage and each
 * 20-minute mark still ahead. Nothing is due once the expedition is complete.
 */
export function expeditionRevealMarks(state: ExpeditionSceneState): number[] {
  if (state.complete || !state.progress) return [];
  // Each encounter's start, and the arrival after the last one.
  const count = state.encounterCount ?? EXPEDITION_ENCOUNTERS;
  const interval = EXPEDITION_MS / (count + 1);
  const marks = Array.from({ length: count + 1 }, (_, i) => state.progress!.startMs + (i + 1) * interval);
  if (state.current) marks.push(state.current.endsAtMs);
  return [...new Set(marks)].filter(mark => mark > state.displayNowMs).sort((a, b) => a - b);
}
