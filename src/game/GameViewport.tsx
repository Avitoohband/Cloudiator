'use client';

// React host for the Phaser camp. Phaser and the asset package load lazily in the browser,
// so the static build never touches WebGL. Unmounting removes the scene's bridge listeners
// synchronously and destroys the game. With a timeline reader, the host also reads the
// timelines of Arena entrants once their bouts are due (src/game/arena-layout.ts), so the
// camp can stage revealed fights, forgets those of activities no longer in the world, and
// lists the ring fights as keyboard buttons below the camp view (with `chrome: 'none'` the page shell lists them, from the
// bridge's `arena-fights` event, and holds the camera buttons). With a tournament reader it
// reads the tournaments of entrants in camp during their slot (src/game/tournament-camp.ts),
// so they wait, fight and spectate by the revealed bracket, and forgets a tournament once its
// entrants have left the camp. Tournament views carry no battle logs: the scene stages a revealed
// bout from its fight summary, and the host loads its log, through the reader's log cache that the
// Tournaments panel shares, only while its ring window is current or about to start.
//
// Task 23.4: the camp stops drawing while an opaque scene covers it (`paused`, C8); a camp that cannot start says why and
// offers Reload, which starts it again in place (R13); the views of tournaments read together are published together, so
// leagues that share reveal times lay out their rings the same whichever view arrives first, and a failed ring log is
// asked for again after 2 s, backing off to 30 s (C9); and at most two Arena timelines are read at once, skipping a
// partner whose bout a landed timeline already shows (Task 17 review M7).
//
// Patch 1.9, Task 11: the camp draws names and titles by the page's `labels` (the Settings choices), and a click on an NPC
// shows its line in a speech bubble over the view (`TalkBubble`, also announced to screen readers); Escape on the camp view
// closes it.
//
// Patch 2.0.7: every pet on screen gets a keyboard button over it, named for whose it is ("Talia's winged cat"; the camp-life animals'
// buttons before), and the open pet's bubble (`PetBubble`) goes right after its button, with Pet and, for a signed-in viewer and
// somebody else's pet, Report (`onReportPet`). The pets' words are read through `petWords`, the page's memory.
import { Fragment, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { TournamentView, WorldSnapshot } from '@contracts/reads';
import type { BattleLog, RevealedTimeline } from '@contracts/events';
import type { GameGateway } from '../lib/api/gateway';
import { playSound } from '../features/audio/sound';
import type { Point } from './iso';
import type { ArenaFightSummary, SceneBridge, SceneEventName, SceneEvents } from './bridge';
import type { CampDebugState, CampSceneHandle, FoxControl, PropDebug, TalkFrame } from './camp-scene';
import type { PetControl } from './camp-life-scene';
import { petOwnerLine } from './camp-life';
import { DEFAULT_LABEL_PREFS, type LabelPrefs } from './labels';
import { PetBubble } from './PetBubble';
import { TalkBubble, type TalkInsets } from './TalkBubble';
import type { CommandResult, FindFoxCommand, FindFoxValue, ReportPetCommand, ReportPetValue } from '@contracts/commands';
import { createFoxFinder, foxDay } from './fox';
import type { PetId } from '@domain/pets';
import { petKey, type PetRef, type PetWordsMemory } from '../lib/api/pets';
import { arenaFightButton, arenaPartnersShown, arenaReadsDue, type ArenaRead } from './arena-layout';
import {
  TOURNAMENT_LOG_WINDOW_MS, campTournamentIds, recordTournamentRead, ringLogRetryDelay, tournamentLogsDue, tournamentReadsDue, type TournamentRead,
} from './tournament-camp';
import { withTournamentLogs } from './tournament-stage';
import { createDisplayClock, type DisplayClock } from './display-clock';
import { prefersReducedMotion, supportsWebGL } from './webgl';
import { hashString } from './actors';
import { startGame } from './phaser-game';
import styles from './GameViewport.module.css';

/** How often the host checks for due Arena timeline reads (display ms pass in real time). */
const ARENA_CHECK_MS = 1000;
/** At most this many tournament battle logs load at once (each ring asks for at most its current and next bout). */
const LOG_LOADS = 6;
/**
 * At most this many Arena timelines load at once, so a landed one can spare its partner's read (Task 17 review M7): two
 * keep a pair's sides rarely in flight together, and a 50-entrant wave still lands in about 13 round trips.
 */
const ARENA_TIMELINE_READS = 2;
/** Tournament views read together are published together, waiting at most this long for a slow one (Task 23.4, C9). */
const TOURNAMENT_BATCH_WAIT_MS = 5_000;

/** Keeps every battle log a view already carries (a scene test's view, an older reader) so it is never asked for. */
function keepLogs(view: TournamentView, logs: Map<string, BattleLog>) {
  for (const bout of view.bouts) if (bout.revealedResult?.battleLog && !logs.has(bout.id)) logs.set(bout.id, bout.revealedResult.battleLog);
}
/** The views with their loaded logs merged in, as the scene stages them. */
function withLogs(views: ReadonlyMap<string, TournamentView>, logs: ReadonlyMap<string, BattleLog>): Map<string, TournamentView> {
  return new Map([...views].map(([id, view]) => [id, withTournamentLogs(view, logs)]));
}

type Status = { kind: 'loading' } | { kind: 'ready' } | { kind: 'unavailable'; message: string };

/** Drops what is kept for activities no longer in the world; true when something was dropped. */
function forgetLeft<V>(kept: Map<string, V>, world: WorldSnapshot | null): boolean {
  if (!world) return false;
  const live = new Set(world.actors.map(a => a.activityId));
  let dropped = false;
  for (const id of [...kept.keys()]) if (!live.has(id)) { kept.delete(id); dropped = true; }
  return dropped;
}
/**
 * Drops the tournament views, and the logs of their bouts, of tournaments with no entrant left in the world (Task 20
 * review minor 4); true when something was dropped. Logs stay in the reader's cache, so nothing is read twice.
 */
function forgetLeftTournaments(views: Map<string, TournamentView>, logs: Map<string, BattleLog>, world: WorldSnapshot | null): boolean {
  if (!world) return false;
  const live = campTournamentIds(world.actors);
  let dropped = false;
  for (const [id, view] of [...views]) {
    if (live.has(id)) continue;
    views.delete(id);
    for (const bout of view.bouts) logs.delete(bout.id);
    dropped = true;
  }
  return dropped;
}

/** Fixture builds only (NEXT_PUBLIC_FIXTURE_ENABLED): browser tests read and drive the scene. */
export type CampTestHook = {
  state(): CampDebugState | null;
  props(): PropDebug[];
  canvases(): number;
  listeners(): number;
  emit<E extends SceneEventName>(event: E, payload: SceneEvents[E]): void;
  centerOn(x: number, y: number, zoom?: number): void;
  screenOf(id: string): Point | null;
  /** The layers a gladiator is drawn with and the texture each is on, or null when not placed. */
  actorLayers(gladiatorId: string): { id: string; texture: string }[] | null;
  /** 2.0.4: the generated dyed textures the camp holds now (one per dyed layer and color). */
  dyeTextureCount(): number;
  world(): WorldSnapshot | null;
  /** Pushes a world straight to the scene, as a new server snapshot would. */
  setWorld(world: WorldSnapshot): void;
  /** Stops the scene clock at a server time (null resumes it) for deterministic captures. */
  freezeClock(serverNowMs: number | null): void;
  /** Arena timeline reads so far, and the activities whose timelines the camp holds. */
  arenaReads(): number;
  arenaTimelines(): string[];
  /** Hands Arena timelines straight to the scene, as completed reads would (scene tests without a reader). */
  setArenaTimelines(timelines: Record<string, RevealedTimeline>): void;
  /** Tournament view reads so far, and handing views straight to the scene (scene tests without a reader). */
  tournamentReads(): number;
  setTournaments(views: TournamentView[]): void;
  /** The tournaments whose views the camp keeps. */
  tournamentViews(): string[];
  /** Tournament battle logs asked for on demand so far, and the bouts whose logs the camp holds. */
  tournamentLogReads(): number;
  tournamentLogs(): string[];
};
declare global {
  interface Window { __cloudiatorCamp?: CampTestHook }
}

export function GameViewport({ world, bridge, focusGladiatorId = null, clock: sharedClock, timelines = null, tournaments = null, onStatus, chrome = 'framed', paused = false,
  labels = DEFAULT_LABEL_PREFS, talkInsets, seasonalTheme = null, compact = false, ambientBlocked = false, petWords = null, canReport = false, onReportPet, onFindFox }: {
  world: WorldSnapshot | null;
  bridge: SceneBridge;
  focusGladiatorId?: string | null;
  /**
   * The page's display clock, shared with its panels and synced by its owner (the game state's sync controller), so the
   * viewport never syncs it from the world. Without one the viewport keeps its own, synced from each world's server time.
   */
  clock?: DisplayClock;
  /** Reads Arena entrants' timelines so revealed bouts can be staged; without it the arena only warms up. */
  timelines?: Pick<GameGateway, 'timeline'> | null;
  /**
   * Reads tournament views so camp entrants take their roles, and the logs of the bouts it stages; without it they wait
   * in staging (and without `tournamentLog` a revealed bout's pair stands in its ring unless its view carries the log).
   */
  tournaments?: (Pick<GameGateway, 'tournament'> & Partial<Pick<GameGateway, 'tournamentLog'>>) | null;
  /** Hears the scene's availability: loading, ready, or unavailable (no WebGL, art that failed to load, a stopped scene). */
  onStatus?(status: 'loading' | 'ready' | 'unavailable'): void;
  /**
   * `framed` (the default): a bordered view with its camera buttons and the ring-fight buttons below it. `none`: the view
   * fills its parent with neither, for a page shell that offers them itself (zoom on its menu rail, Find and Follow in
   * its Gladiators menu, the fights in its Arena menu).
   */
  chrome?: 'framed' | 'none';
  /**
   * An opaque scene covers the camp (a replay or an expedition over it, Task 13.8): the camp's loop stops updating and
   * drawing until it is uncovered, from where its display clock has moved on (Task 23.4, C8). Reads go on meanwhile.
   */
  paused?: boolean;
  /** When names and titles show over the camp (the Settings choices, Task 11); When zoomed in for both by default. */
  labels?: LabelPrefs;
  /** What a speech bubble keeps clear of at the view's sides and bottom: the page's pinned menu rail (Task 11). */
  talkInsets?: TalkInsets;
  seasonalTheme?: string | null;
  compact?: boolean;
  ambientBlocked?: boolean;
  /** 2.0.7: the page's pet-words memory (`petWordsFor` its gateway); without one a pet's bubble shows its kind and owner only. */
  petWords?: PetWordsMemory | null;
  /** 2.0.7: a signed-in viewer, who may report somebody else's pet's words (a visitor reads and pets only). */
  canReport?: boolean;
  /** 2.0.7: sends `report-pet` for a pet (the bubble asks first, and says what the answer means). */
  onReportPet?: (command: ReportPetCommand) => Promise<CommandResult<ReportPetValue>>;
  /** 2.0.7 Task 13: sends `find-fox` for a signed-in player; without it (a visitor) a tap on the fox's tail only makes it dart away. */
  onFindFox?: (command: FindFoxCommand) => Promise<CommandResult<FindFoxValue>>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<CampSceneHandle | null>(null);
  /** The pets on screen, own first (their buttons), the buttons by owner id and the place after each for its open bubble. */
  const [petButtons, setPetButtons] = useState<{ gladiatorId: string; pet: PetId; label: string }[]>([]);
  const petButtonKey = useRef('');
  const petEls = useRef(new Map<string, HTMLButtonElement>());
  const petSlots = useRef(new Map<string, HTMLSpanElement>());
  /** A pet button that takes the focus back from its closed bubble (Escape) does not open the bubble again. */
  const quietFocus = useRef<string | null>(null);
  const petSink = useRef<((frame: TalkFrame | null) => void) | null>(null);
  // 2.0.7 Task 13: the fox. Its hidden button exists only while its tail is out on screen; a tap or the button goes to one finder,
  // which sends `find-fox` once a day for a signed-in player (src/game/fox.ts).
  const [foxShown, setFoxShown] = useState(false);
  const foxShownNow = useRef(false);
  const foxEl = useRef<HTMLButtonElement | null>(null);
  const findFox = useRef(onFindFox);
  useEffect(() => { findFox.current = onFindFox; }, [onFindFox]);
  const [foxFinder] = useState(() => createFoxFinder({
    send: command => findFox.current?.(command) ?? null,
    hold: held => handle.current?.holdFox(held),
    dart: words => handle.current?.dartFox(words),
    newOperationId: () => crypto.randomUUID(),
  }));
  const latestWorld = useRef(world);
  const focus = useRef(focusGladiatorId);
  const [ownClock] = useState(() => createDisplayClock());
  const clock = useRef<DisplayClock>(sharedClock ?? ownClock);
  /** Whether the viewport syncs the clock from world snapshots: only its own clock. */
  const syncsClock = useRef(!sharedClock);
  useEffect(() => { clock.current = sharedClock ?? ownClock; syncsClock.current = !sharedClock; }, [ownClock, sharedClock]);
  const arenaTimelines = useRef(new Map<string, RevealedTimeline>());
  const arenaReadCount = useRef(0);
  const tournamentViews = useRef(new Map<string, TournamentView>());
  const tournamentReadCount = useRef(0);
  /** Battle logs of staged tournament bouts of the kept views (the reader's cache holds them for the session). */
  const tournamentLogs = useRef(new Map<string, BattleLog>());
  const tournamentLogReadCount = useRef(0);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  /** Each Reload starts the camp again (R13): a new game over the same world, timelines, views and logs. */
  const [attempt, setAttempt] = useState(0);
  /** The running game, so a covering scene can pause it. */
  const running = useRef<ReturnType<typeof startGame> | null>(null);
  const [following, setFollowing] = useState(false);
  const [fights, setFights] = useState<ArenaFightSummary[]>([]);
  const statusId = useId();

  useEffect(() => { focus.current = focusGladiatorId; }, [focusGladiatorId]);
  // The Settings choices apply at once, to a running scene and to the next one.
  const labelPrefs = useRef(labels);
  useEffect(() => { labelPrefs.current = labels; handle.current?.setLabelPrefs(labels); }, [labels]);
  const seasonal = useRef(seasonalTheme);
  useEffect(() => { seasonal.current = seasonalTheme; handle.current?.setSeasonalTheme(seasonalTheme); }, [seasonalTheme]);
  const compactView = useRef(compact);
  useEffect(() => { compactView.current = compact; handle.current?.setCompact(compact); }, [compact]);
  const blocked = useRef(ambientBlocked || paused);
  useEffect(() => {
    blocked.current = ambientBlocked || paused;
    const update = () => handle.current?.setAmbientBlocked(blocked.current || document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [ambientBlocked, paused]);
  /** Where the scene hands the talking NPC's bubble (`TalkBubble` listens while mounted). */
  const talkSink = useRef<((frame: TalkFrame | null) => void) | null>(null);
  const statusListener = useRef(onStatus);
  useEffect(() => { statusListener.current = onStatus; }, [onStatus]);
  useEffect(() => { statusListener.current?.(status.kind); }, [status.kind]);

  useEffect(() => {
    latestWorld.current = world;
    if (!world) return;
    if (syncsClock.current) clock.current.sync(world.serverNowMs);
    handle.current?.setWorld(world);
    if (forgetLeft(arenaTimelines.current, world)) handle.current?.setTimelines(new Map(arenaTimelines.current));
    if (forgetLeftTournaments(tournamentViews.current, tournamentLogs.current, world)) handle.current?.setTournaments(withLogs(tournamentViews.current, tournamentLogs.current));
  }, [world]);

  // Arena timelines: read once an entrant's bout is due, retried while it is missing; paused in hidden tabs. At most
  // ARENA_TIMELINE_READS at a time: a landed timeline whose bout names a partner in camp spares that partner's read, since
  // both sides' timelines carry the same battle (Task 17 review M7).
  useEffect(() => {
    if (!timelines) return;
    let alive = true;
    const known = new Map<string, ArenaRead>();
    const inFlight = new Set<string>();
    const check = () => {
      const current = latestWorld.current;
      if (!current || document.visibilityState !== 'visible') return;
      forgetLeft(known, current);
      const now = clock.current.now();
      // In a stable order unrelated to the world's (which may list a pair's sides together), so the two reads at a time
      // are rarely both sides of one pair.
      const queue = arenaReadsDue(current.actors, known, now).filter(id => !inFlight.has(id)).sort((p, q) => hashString(p) - hashString(q) || (p < q ? -1 : 1));
      if (!queue.length) return;
      for (const id of queue) { inFlight.add(id); known.set(id, { readAtMs: now, hasBout: false }); }
      const next = async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
          // The other side of a pair whose timeline landed meanwhile needs no read of its own.
          if (known.get(id)?.hasBout) { inFlight.delete(id); continue; }
          arenaReadCount.current += 1;
          try {
            const timeline = await timelines.timeline(id);
            if (!alive) return;
            clock.current.sync(timeline.serverNowMs);
            const at = clock.current.now();
            known.set(id, { readAtMs: at, hasBout: timeline.stages.some(s => s.kind === 'bout' && s.revealedAtMs <= at) });
            arenaTimelines.current.set(id, timeline);
            for (const partner of arenaPartnersShown(timeline, latestWorld.current?.actors ?? [], at)) {
              if (!known.get(partner)?.hasBout) known.set(partner, { readAtMs: at, hasBout: true });
            }
          } catch {
            // Asked again after ARENA_RETRY_MS, while the bout is missing.
          } finally {
            inFlight.delete(id);
          }
        }
      };
      // Reads due together land together, so bouts revealed at the same minute are scheduled as one wave.
      void Promise.all(Array.from({ length: Math.min(ARENA_TIMELINE_READS, queue.length) }, next)).then(() => {
        if (!alive) return;
        forgetLeft(arenaTimelines.current, latestWorld.current);
        handle.current?.setTimelines(new Map(arenaTimelines.current));
      });
    };
    check();
    const timer = window.setInterval(check, ARENA_CHECK_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [timelines]);

  // Tournament views: read once an entrant is in camp during its slot, again after each reveal mark, every 30 s while
  // a read failed, and while a due round is unpublished after 30 s, 60 s, 120 s, 240 s and then every 5 minutes (back to
  // 30 s once it is not processing); paused in hidden tabs, with one re-read of a processing tournament on coming back.
  // A tournament whose entrants have all left the camp is forgotten. The views carry no battle logs: a bout's log loads
  // only while its ring window is current or starts within TOURNAMENT_LOG_WINDOW_MS (the scene's ring schedule), at most
  // LOG_LOADS at a time, through the reader's session cache that the Tournaments panel shares, so a viewer who joins
  // late asks only for what the rings show now and next (Task 19 live-camp gate). Views read together are published
  // together (C9): the ring schedule keeps the bouts that have entered their rings, so publishing one league's view before
  // another's that shares its reveal times would let arrival order decide the rings. A failed log is asked for again after
  // 2 s, 4 s, 8 s, 16 s, then every 30 s (`ringLogRetryDelay`, by real time: the display clock may be held).
  useEffect(() => {
    if (!tournaments) return;
    let alive = true;
    const known = new Map<string, TournamentRead>();
    const inFlight = new Set<string>();
    const logsInFlight = new Set<string>();
    /** Each bout's failed log loads in a row and when the last one failed (`performance.now()`). */
    const logFailures = new Map<string, { count: number; at: number }>();
    const publish = () => handle.current?.setTournaments(withLogs(tournamentViews.current, tournamentLogs.current));
    /** Whether a tournament still has an entrant in the world, so a read or log that lands late is kept. */
    const inCamp = (id: string) => campTournamentIds(latestWorld.current?.actors ?? []).has(id);
    const check = (focused = false) => {
      const current = latestWorld.current;
      if (!current || document.visibilityState !== 'visible') return;
      const now = clock.current.now();
      const live = campTournamentIds(current.actors);
      for (const id of [...known.keys()]) if (!live.has(id)) known.delete(id);
      const batch: Promise<void>[] = [];
      const landed = new Map<string, TournamentView>();
      for (const id of tournamentReadsDue(current.actors, known, now, { focused })) {
        if (inFlight.has(id)) continue;
        inFlight.add(id);
        const previous = known.get(id);
        known.set(id, { ...previous, view: previous?.view ?? null, readAtMs: now });
        tournamentReadCount.current += 1;
        batch.push(tournaments.tournament(id).then(view => {
          if (!alive || !inCamp(id)) return;
          known.set(id, recordTournamentRead(previous, view, clock.current.now()));
          landed.set(id, view);
        }, () => { if (alive && inCamp(id)) known.set(id, recordTournamentRead(previous, null, clock.current.now())); }).finally(() => { inFlight.delete(id); }));
      }
      if (batch.length) {
        // This check's views are kept and published together; a read that hangs holds the others back at most
        // TOURNAMENT_BATCH_WAIT_MS, and is published when it lands.
        const flush = () => {
          if (!alive || !landed.size) return;
          for (const [id, view] of landed) {
            if (!inCamp(id)) continue;
            keepLogs(view, tournamentLogs.current);
            tournamentViews.current.set(id, view);
          }
          landed.clear();
          publish();
        };
        const all = Promise.all(batch);
        let wait: number | undefined;
        const timedOut = new Promise<boolean>(resolve => { wait = window.setTimeout(() => resolve(false), TOURNAMENT_BATCH_WAIT_MS); });
        void Promise.race([all.then(() => true), timedOut]).then(complete => {
          window.clearTimeout(wait);
          flush();
          if (!complete) void all.then(flush);
        });
      }
      const loadLog = tournaments.tournamentLog;
      const rings = handle.current?.ringSchedule();
      if (!loadLog || !rings) return;
      const due = [...withLogs(tournamentViews.current, tournamentLogs.current).values()]
        .flatMap(view => tournamentLogsDue(view, now, TOURNAMENT_LOG_WINDOW_MS, rings))
        .sort((p, q) => rings.get(p)!.enterAtMs - rings.get(q)!.enterAtMs);
      for (const boutId of due) {
        if (logsInFlight.size >= LOG_LOADS) break;
        const failed = logFailures.get(boutId);
        if (logsInFlight.has(boutId) || tournamentLogs.current.has(boutId) || (failed && performance.now() - failed.at < ringLogRetryDelay(failed.count))) continue;
        logsInFlight.add(boutId);
        tournamentLogReadCount.current += 1;
        loadLog(boutId).then(log => {
          logFailures.delete(boutId);
          // A log of a tournament the camp has forgotten meanwhile is not kept (the reader's cache still holds it).
          if (!alive || ![...tournamentViews.current.values()].some(view => view.bouts.some(bout => bout.id === boutId))) return;
          tournamentLogs.current.set(boutId, log);
          publish();
        }, () => { logFailures.set(boutId, { count: (logFailures.get(boutId)?.count ?? 0) + 1, at: performance.now() }); }).finally(() => logsInFlight.delete(boutId));
      }
    };
    check();
    const timer = window.setInterval(() => check(), ARENA_CHECK_MS);
    const onFocus = () => { if (document.visibilityState === 'visible') check(true); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      alive = false; window.clearInterval(timer);
      window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus);
    };
  }, [tournaments]);

  useEffect(() => bridge.on('arena-fights', ({ fights: next }) => setFights(next)), [bridge]);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const onChange = () => handle.current?.setReducedMotion(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => bridge.on('follow-character', ({ gladiatorId }) => setFollowing(!!gladiatorId && gladiatorId === focus.current)), [bridge]);
  // Find and Follow only make sense while the owner is drawn in camp (not away, not before the scene is ready).
  const [inCamp, setInCamp] = useState<readonly string[]>([]);
  useEffect(() => bridge.on('roster', roster => setInCamp(roster.inCamp)), [bridge]);
  const ownerInCamp = !!focusGladiatorId && inCamp.includes(focusGladiatorId);

  useEffect(() => {
    let cancelled = false;
    let failed = false;
    let game: ReturnType<typeof startGame> | null = null;
    const fail = (reason: 'webgl' | 'assets' | 'error', message: string) => {
      if (cancelled || failed) return;
      failed = true;
      setStatus({ kind: 'unavailable', message });
      handle.current?.dispose();
      game?.destroy();
      game = null;
      running.current = null;
      // Deferred so panels that subscribe in their own effects (which run after ours) still hear it.
      setTimeout(() => { if (!cancelled) bridge.emit('scene-unavailable', { reason, message }); }, 0);
    };
    if (!supportsWebGL()) {
      fail('webgl', 'The animated camp needs WebGL, which this browser does not provide. Management panels still work.');
      return () => { cancelled = true; };
    }
    if (latestWorld.current && syncsClock.current) clock.current.sync(latestWorld.current.serverNowMs);
    (async () => {
      const [P, assets, campScene] = await Promise.all([import('phaser'), import('./assets'), import('./camp-scene')]);
      if (cancelled || !host.current) return;
      const updatePetControls = (controls: readonly PetControl[]) => {
        const shown = controls.filter(control => control.visible);
        const key = shown.map(control => `${control.gladiatorId}|${control.pet}|${control.ownerName}`).join('\n');
        for (const control of controls) {
          const button = petEls.current.get(control.gladiatorId);
          if (!button) continue;
          if (!control.visible) {
            if (document.activeElement === button) host.current?.focus({ preventScroll: true });
            if (!button.hidden) button.hidden = true;
            continue;
          }
          const size = Math.round(control.size);
          const x = Math.round(control.x - size / 2);
          const y = Math.round(control.y - size / 2);
          if (button.hidden) button.hidden = false;
          if (button.dataset.x === String(x) && button.dataset.y === String(y) && button.dataset.size === String(size)) continue;
          button.dataset.x = String(x);
          button.dataset.y = String(y);
          button.dataset.size = String(size);
          button.style.transform = `translate(${x}px, ${y}px)`;
          button.style.width = `${size}px`;
          button.style.height = `${size}px`;
        }
        if (key === petButtonKey.current) return;
        petButtonKey.current = key;
        setPetButtons(shown.map(control => ({ gladiatorId: control.gladiatorId, pet: control.pet, label: petOwnerLine(control.ownerName, control.pet) })));
      };
      const updateFoxControl = (control: FoxControl | null) => {
        const shown = control !== null;
        if (shown !== foxShownNow.current) {
          foxShownNow.current = shown;
          if (!shown && document.activeElement === foxEl.current) host.current?.focus({ preventScroll: true });
          setFoxShown(shown);
        }
        const button = foxEl.current;
        if (!button || !control) return;
        const size = Math.round(control.size), x = Math.round(control.x - size / 2), y = Math.round(control.y - size / 2);
        if (button.dataset.x === String(x) && button.dataset.y === String(y) && button.dataset.size === String(size)) return;
        button.dataset.x = String(x);
        button.dataset.y = String(y);
        button.dataset.size = String(size);
        button.style.transform = `translate(${x}px, ${y}px)`;
        button.style.width = `${size}px`;
        button.style.height = `${size}px`;
      };
      const created = campScene.createCampScene(P, {
        manifest: assets.loadAssetManifest(),
        atlasData: assets.ATLAS_DATA,
        assetBase: '/assets/',
        world: latestWorld.current,
        bridge,
        focusId: () => focus.current,
        reducedMotion: prefersReducedMotion(),
        labels: labelPrefs.current,
        seasonalTheme: seasonal.current,
        compact: compactView.current,
        ambientBlocked: blocked.current || document.hidden,
        onPetControls: updatePetControls,
        onPetTalk: frame => petSink.current?.(frame),
        onFoxTap: () => foxFinder.tap(foxDay(clock.current.now())),
        onFoxControl: updateFoxControl,
        onTalk: frame => talkSink.current?.(frame),
        onCombatSound: playSound,
        now: () => clock.current.now(),
        clockSynced: () => clock.current.synced(),
        onReady: () => { if (!cancelled) setStatus({ kind: 'ready' }); },
        onError: (reason, message) => fail(reason, reason === 'assets' ? `The camp art could not load (${message}). Management panels still work.` : `The camp view stopped: ${message}`),
      });
      handle.current = created.handle;
      created.handle.setTimelines(new Map(arenaTimelines.current));
      created.handle.setTournaments(withLogs(tournamentViews.current, tournamentLogs.current));
      game = startGame(P, {
        type: P.WEBGL,
        parent: host.current,
        // Crisp pixels at every zoom step, without the uneven texels of nearest sampling at fractional scales.
        smoothPixelArt: true,
        backgroundColor: '#1c3f24',
        banner: false,
        disableContextMenu: true,
        input: { keyboard: false },
        scale: { mode: P.Scale.RESIZE, width: '100%', height: '100%' },
        scene: [created.scene],
      });
      running.current = game;
      if (process.env.NEXT_PUBLIC_FIXTURE_ENABLED === 'true') {
        window.__cloudiatorCamp = {
          state: () => handle.current?.debug() ?? null,
          props: () => handle.current?.props() ?? [],
          canvases: () => document.querySelectorAll('canvas').length,
          listeners: () => bridge.listenerCount(),
          emit: (event, payload) => bridge.emit(event, payload),
          centerOn: (x, y, zoom) => handle.current?.centerOn(x, y, zoom),
          screenOf: id => handle.current?.screenOf(id) ?? null,
          actorLayers: id => handle.current?.actorLayers(id) ?? null,
          dyeTextureCount: () => handle.current?.dyeTextureCount() ?? 0,
          world: () => latestWorld.current,
          setWorld: next => {
            latestWorld.current = next;
            handle.current?.setWorld(next);
            if (forgetLeft(arenaTimelines.current, next)) handle.current?.setTimelines(new Map(arenaTimelines.current));
            if (forgetLeftTournaments(tournamentViews.current, tournamentLogs.current, next)) handle.current?.setTournaments(withLogs(tournamentViews.current, tournamentLogs.current));
          },
          freezeClock: ms => clock.current.freeze(ms),
          arenaReads: () => arenaReadCount.current,
          arenaTimelines: () => [...arenaTimelines.current.keys()],
          setArenaTimelines: next => {
            for (const [id, timeline] of Object.entries(next)) arenaTimelines.current.set(id, timeline);
            forgetLeft(arenaTimelines.current, latestWorld.current);
            handle.current?.setTimelines(new Map(arenaTimelines.current));
          },
          tournamentReads: () => tournamentReadCount.current,
          setTournaments: views => {
            for (const view of views) { keepLogs(view, tournamentLogs.current); tournamentViews.current.set(view.id, view); }
            handle.current?.setTournaments(withLogs(tournamentViews.current, tournamentLogs.current));
          },
          tournamentViews: () => [...tournamentViews.current.keys()],
          tournamentLogReads: () => tournamentLogReadCount.current,
          tournamentLogs: () => [...tournamentLogs.current.keys()],
        };
      }
    })().catch(error => fail('error', error instanceof Error ? error.message : String(error)));
    return () => {
      cancelled = true;
      handle.current?.dispose();
      handle.current = null;
      talkSink.current?.(null);
      petSink.current?.(null);
      petButtonKey.current = '';
      setPetButtons([]);
      foxShownNow.current = false;
      setFoxShown(false);
      game?.destroy();
      game = null;
      running.current = null;
      if (window.__cloudiatorCamp) delete window.__cloudiatorCamp;
    };
  }, [bridge, attempt, foxFinder]);

  // Covered by an opaque scene, the ready camp's loop stops updating and drawing; uncovered, it goes on from its display
  // clock's time (C8). A camp opened under a scene (a shared link) gets ready first, then pauses.
  useEffect(() => {
    const game = running.current?.game;
    if (!game || status.kind !== 'ready') return;
    if (paused) {
      handle.current?.resetCombatSound();
      game.pause();
    } else game.resume();
  }, [paused, status.kind]);

  /** Starts the camp again after it could not start (R13); the keyboard stays on the camp view, never on <body>. */
  const reload = () => {
    host.current?.focus({ preventScroll: true });
    setStatus({ kind: 'loading' });
    setAttempt(n => n + 1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave browser zoom and shortcuts alone
    // Escape closes an NPC's speech bubble first (and nothing else then: the shell's Escape stands down).
    if (event.key === 'Escape' && handle.current?.endTalk()) { event.preventDefault(); return; }
    const step = 64;
    const pan: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (pan[event.key]) { bridge.emit('camera-pan', { dx: pan[event.key][0], dy: pan[event.key][1] }); event.preventDefault(); }
    else if (event.key === '+' || event.key === '=') { bridge.emit('camera-zoom', { direction: 'in' }); event.preventDefault(); }
    else if (event.key === '-' || event.key === '_') { bridge.emit('camera-zoom', { direction: 'out' }); event.preventDefault(); }
    else if (event.key === '0') { bridge.emit('camera-zoom', { direction: 'reset' }); event.preventDefault(); }
  };

  // The open pet's bubble: Pet, holding it open, Escape back to the pet's button, and a lost focus back to the camp.
  const petPet = useCallback((id: string) => handle.current?.petPet(id), []);
  const holdPet = useCallback((held: boolean) => handle.current?.holdPet(held), []);
  const escapePet = useCallback((id: string) => {
    handle.current?.endTalk();
    const button = petEls.current.get(id);
    if (button && !button.hidden) { quietFocus.current = id; button.focus({ preventScroll: true }); }
    else host.current?.focus({ preventScroll: true });
  }, []);
  const lostPet = useCallback(() => host.current?.focus({ preventScroll: true }), []);
  const slotOf = useCallback((id: string) => petSlots.current.get(id) ?? null, []);
  const reportPet = useCallback((ref: PetRef, operationId: string) =>
    onReportPet ? onReportPet({ kind: 'report-pet', operationId, gladiatorId: ref.gladiatorId, pet: ref.pet }) : Promise.resolve({ ok: false, code: 'unavailable' } as const),
  [onReportPet]);

  const unavailable = status.kind === 'unavailable';
  const framed = chrome === 'framed';
  return (
    <div className={framed ? styles.frame : styles.fill}>
      <div className={framed ? styles.viewport : styles.fillViewport}>
        <div
          ref={host}
          className={styles.canvas}
          tabIndex={unavailable ? -1 : 0}
          role={unavailable ? undefined : 'application'}
          aria-label={unavailable ? 'Camp view unavailable' : 'Isometric camp view. Drag or use the arrow keys to look around; use plus and minus to zoom.'}
          aria-describedby={statusId}
          onKeyDown={unavailable ? undefined : onKeyDown}
          // Phaser cancels the default pointerdown, so focus the host ourselves for the arrow keys.
          onPointerDown={() => host.current?.focus({ preventScroll: true })}
        />
        {!unavailable && petButtons.map(({ gladiatorId: id, pet, label }) => (
          <Fragment key={id}>
            <button type="button" className={styles.petControl} hidden data-testid="pet-control" data-pet={id} data-kind={pet}
              aria-label={label}
              ref={element => { if (element) petEls.current.set(id, element); else petEls.current.delete(id); }}
              onFocus={() => { const quiet = quietFocus.current === id; quietFocus.current = null; handle.current?.focusPet(id, !quiet); }}
              onBlur={() => handle.current?.focusPet(null)}
              onClick={() => handle.current?.tapPet(id)} onKeyDown={onKeyDown} />
            <span ref={element => { if (element) petSlots.current.set(id, element); else petSlots.current.delete(id); }} data-pet-slot={id} />
          </Fragment>
        ))}
        {!unavailable && foxShown && (
          <button type="button" className={styles.petControl} data-testid="fox-control" aria-label="Something red moves behind a tree"
            ref={foxEl} onFocus={() => handle.current?.focusFox(true)} onBlur={() => handle.current?.focusFox(false)}
            onClick={() => foxFinder.tap(foxDay(clock.current.now()))} onKeyDown={onKeyDown} />
        )}
        {framed && !unavailable && (
          <div className={styles.controls} role="group" aria-label="Camera controls">
            <button type="button" onClick={() => bridge.emit('camera-zoom', { direction: 'in' })} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => bridge.emit('camera-zoom', { direction: 'out' })} aria-label="Zoom out">−</button>
            <button type="button" onClick={() => bridge.emit('camera-zoom', { direction: 'reset' })} aria-label="Reset zoom">1:1</button>
            {focusGladiatorId && (
              <>
                <button type="button" disabled={!ownerInCamp} onClick={() => bridge.emit('find-character', { gladiatorId: focusGladiatorId })} aria-label="Find my gladiator">Find</button>
                <button
                  type="button"
                  disabled={!ownerInCamp}
                  aria-pressed={following && ownerInCamp}
                  onClick={() => bridge.emit('follow-character', { gladiatorId: following ? null : focusGladiatorId })}
                  aria-label="Follow my gladiator"
                >Follow</button>
              </>
            )}
          </div>
        )}
        {unavailable
          ? <div className={styles.fallback} data-camp-fallback="">
            <p id={statusId} role="status">{status.message}</p>
            <button type="button" className={styles.reload} onClick={reload}>Reload</button>
          </div>
          : <p id={statusId} className={styles.status} role="status">{status.kind === 'loading' ? 'Opening the camp…' : ''}</p>}
        {!unavailable && <TalkBubble sink={talkSink} hud={!framed} insets={talkInsets}
          onShop={merchant => bridge.emit('open-merchant', { merchant })} />}
        {!unavailable && <PetBubble sink={petSink} hud={!framed} insets={talkInsets} words={petWords} canReport={canReport}
          onReport={onReportPet ? reportPet : undefined} onPet={petPet} onHold={holdPet} onEscape={escapePet} onLost={lostPet}
          slotOf={slotOf} slots={petButtons.map(button => petKey(button)).join(' ')} />}
      </div>
      {/* Keyboard and touch equivalents of clicking a fighting pair, below the view so they never cover it. */}
      {framed && !unavailable && fights.length > 0 && (
        <div className={styles.fights} role="group" aria-label="Arena bouts in the rings">
          {fights.map(f => {
            const { label, entrant } = arenaFightButton(f);
            return (
              <button
                key={f.battleId}
                type="button"
                onClick={() => {
                  if (entrant.gladiatorId) bridge.emit('find-character', { gladiatorId: entrant.gladiatorId });
                  bridge.emit('open-arena', { activityId: entrant.activityId, gladiatorId: entrant.gladiatorId });
                }}
              >{label}</button>
            );
          })}
        </div>
      )}
    </div>
  );
}
