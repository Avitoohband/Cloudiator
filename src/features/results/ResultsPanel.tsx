'use client';

// The "Results" menu's list of recent results (spec "Menus": recent results and replays, the same public list for a
// player and a visitor). It reads `recent()` 50 rows at a time, shows them eight a page with Back and Next (Patch 1.9 Task 32: Next past the
// loaded rows reads the next 50), and marks the viewer's
// own rows "You". A row holds only public fields (who, what happened, how it ended, when, whether its replay is kept),
// never a reward or receipt. A kept replay offers "Replay", which calls `onWatch` with the result's kind (the camp opens
// it over itself as that kind's scene, Task 13.8). It reads once each time the menu opens and never sends a command.
// Names render as React text.
//
// Task 22.5: one plain line explains retention, and whether a replay is kept is decided by the shared display clock (the
// server's time): until it has the server's time the rows offer no replay and call none gone (never an endless "Loading"
// when the revision cannot be read), and a row stops offering its replay when the clock passes its expiry.
//
// Arena replays Task 4 (spec 1): a player's Results has two tabs, "My bouts" (the player's own Arena and tournament bouts, `MyBouts`,
// where it opens) and "Everyone" (the list above, unchanged). The tab and the chip are the shell's, so Back from a bout and a reload
// open them again. "My bouts" carries a red count of kept replays not watched on this device. A visitor, or a player without a
// gladiator, sees Everyone alone, with no tabs.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { PublicActivitySummary } from '@contracts/events';
import type { GameNotification, ResultRow } from '@contracts/reads';
import type { GameGateway, RestedActivity } from '../../lib/api/gateway';
import { RULES_V2 } from '@domain/rules-v2';
import type { Rules } from '@domain/types';
import { drankBeforeText, restedResultText } from '../schedule/stamina-text';
import type { BoutFilter, MyBout, ResultBouts } from '../../lib/api/reads';
import { isRulesV3 } from '@domain/rules';
import type { DisplayClock } from '../../game/display-clock';
import { useClockMode } from '../../lib/clock-setting';
import type { ReplayExpiry } from '../../lib/replay-retention';
import { badgeText } from '../messages/messages';
import { unwatchedCount } from '../bouts/bout-text';
import { useBoutList, type BoutsStore } from '../bouts/bouts-store';
import { MyBouts } from '../bouts/MyBouts';
import { useWatched } from '../bouts/watched';
import { useLoaded } from '../messages/useLoadedList';
import { usePagedList } from '../paging/usePagedList';
import { Pager } from '../paging/Pager';
import { PanelFooter } from '../paging/PanelFooter';
import { DungeonRewardsView } from './DungeonRewards';
import { RETENTION_TEXT, resultKind, resultLine, resultTime } from './result-text';
import type { ResultsTab } from './results-choice';
import styles from './ResultsPanel.module.css';

export type { ResultsTab } from './results-choice';

const PAGE_ROWS = 50;
/** The rows before the first page has loaded (one array, so the server-time timer is not reset on every render). */
const NO_ROWS: ResultRow[] = [];

export type ResultsReader = Pick<GameGateway, 'recent'> & Partial<Pick<GameGateway, 'resultBouts'>>;
type WatchResult = (activityId: string, kind: PublicActivitySummary['resolvedKind'], origin?: 'rewards') => void;
export type ResultsList = { rows: ResultRow[]; nextCursor: string | null };
export type ResultsModel = ResultsList & { status: 'loading' | 'ready' | 'failed' };

/**
 * The first page (`loaded` null), or `loaded` with the page after its cursor appended: at most 50 new rows, never a row
 * already listed. A page with nothing new (a reader that ignores the cursor) ends the list.
 */
export async function readResults(reader: ResultsReader, loaded: ResultsList | null): Promise<ResultsList> {
  if (loaded && !loaded.nextCursor) return loaded;
  const page = await reader.recent(loaded?.nextCursor ?? undefined);
  const seen = new Set((loaded?.rows ?? []).map(row => row.summary.activityId));
  const fresh: ResultRow[] = [];
  for (const row of page.rows) {
    if (fresh.length === PAGE_ROWS || seen.has(row.summary.activityId)) continue;
    seen.add(row.summary.activityId);
    fresh.push(row);
  }
  if (loaded && !fresh.length) return { ...loaded, nextCursor: null };
  return { rows: [...(loaded?.rows ?? []), ...fresh], nextCursor: page.nextCursor };
}

/**
 * The shared display clock's time once it has the server's time (or a test holds it), else null: the device's own clock
 * never decides whether a replay is kept. It is read again when the clock is held or let go, when the next listed replay
 * expires (checked at least every minute, as a later revision read can move the clock forward), and every second until
 * the clock has the server's time. `expiries` is one array per change of the rows, so the timer is not reset on every render.
 */
function useServerTime(clock: DisplayClock, expiries: readonly ReplayExpiry[]): number | null {
  const sample = useCallback(() => (clock.synced() || clock.frozen() !== null ? clock.now() : null), [clock]);
  const [now, setNow] = useState<number | null>(sample);
  useEffect(() => {
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      const t = sample();
      setNow(t);
      if (t === null) { timer = window.setTimeout(update, 1000); return; }
      const next = Math.min(...expiries.flatMap(e => (e.state === 'available' && e.expiresAtMs > t ? [e.expiresAtMs] : [])));
      if (Number.isFinite(next) && clock.frozen() === null) timer = window.setTimeout(update, Math.min(60_000, next - t + 50));
    };
    update();
    const off = clock.subscribe(update);
    return () => { off(); window.clearTimeout(timer); };
  }, [clock, expiries, sample]);
  return now;
}

/** Pure view of the loaded results. */
export function ResultsView({ model, viewerId, serverNowMs, onMore, onRetry, onWatch, timeZone, rested, drank, rules = RULES_V2, evenings }: {
  model: ResultsModel;
  /** 2.0: the public bouts of the listed Arena evenings, by activity id (rules v3 only); an evening then reads "won 2 of 3 Arena bouts". */
  evenings?: ReadonlyMap<string, ResultBouts>;
  /**
   * Patch 1.9 Task 29: the viewer's own rests that replaced a planned activity, by activity id: its own row then says so ("Aster rested instead
   * of Expedition: not enough stamina"). Another player's rest always reads "finished resting": the reason is the owner's only.
   */
  rested?: ReadonlyMap<string, RestedActivity>;
  /** 2.0.3 Potions place: the stamina potions drunk before the viewer's own activities, by activity id (owner only): the row then says so. */
  drank?: ReadonlyMap<string, 1 | 2>;
  /** The rules in force, for the daily Training limit an own rested-instead line names. */
  rules?: Rules;
  /** The viewer's own gladiator, whose rows say "You"; null for a visitor. */
  viewerId: string | null;
  /** The server's time (the shared display clock), which decides whether each replay is kept; null until it is known (no replay offered). */
  serverNowMs: number | null;
  /** Reads the next page of results: resolves once the rows have grown, rejects when the read fails (Next past the loaded rows). */
  onMore(): Promise<unknown> | void;
  onRetry(): void;
  onWatch: WatchResult;
  /** Tests only: the time zone of the settlement times (the viewer's own otherwise). */
  timeZone?: string;
}) {
  const titleId = useId();
  const clockMode = useClockMode();
  const { rows, status } = model;
  // Eight a page (Patch 1.9 Task 32); Next past the loaded rows reads the next 50.
  const paged = usePagedList(rows, { list: 'results', more: model.nextCursor ? { hasMore: true, load: async () => { await onMore(); } } : undefined });
  return (
    <section className={styles.results} aria-labelledby={titleId}>
      <p id={titleId} className="eyebrow">RECENT RESULTS</p>
      <p className="muted">{RETENTION_TEXT}</p>
      {status === 'failed' && rows.length === 0
        ? <div className={styles.failed} role="alert"><p>Recent results could not be loaded right now.</p><button type="button" onClick={onRetry}>Try again</button></div>
        : status === 'loading' && rows.length === 0 ? <p className="muted" role="status">Loading recent results…</p>
          : rows.length === 0 ? <p className="muted" role="status">No results yet.</p>
            : <ul ref={paged.listRef as RefObject<HTMLUListElement | null>} className={styles.list} aria-label="Recent results">{paged.rows.map(row => {
              const own = row.gladiatorId === viewerId && viewerId !== null && row.summary.resolvedKind === 'rest'
                ? rested?.get(row.summary.activityId.toLowerCase()) ?? null : null;
              const bouts = evenings?.get(row.summary.activityId.toLowerCase()) ?? null;
              const line = own ? { text: restedResultText(row.name, own, rules), replay: false } : resultLine(row, serverNowMs, bouts);
              const potions = row.gladiatorId === viewerId && viewerId !== null ? drank?.get(row.summary.activityId.toLowerCase()) : undefined;
              return (
                <li key={row.summary.activityId} className={styles.row} data-page-row="" tabIndex={-1} data-rested={own ? '' : undefined}>
                  <div className={styles.what}>
                    <p className={styles.line}>{line.text}{row.gladiatorId === viewerId && <span className={styles.you}>You</span>}</p>
                    {potions && <p className={styles.drank} data-drank="">{drankBeforeText(row.name, row.summary.resolvedKind, potions)}</p>}
                    <p className={styles.when}>{[resultKind(row, bouts), resultTime(row.summary.settledAtMs, clockMode, timeZone)].filter(Boolean).join(' · ')}</p>
                  </div>
                  {line.replay && (
                    <button type="button" className={styles.watch} aria-label={`Replay: ${line.text}`} onClick={() => onWatch(row.summary.activityId, row.summary.resolvedKind)}>Replay</button>
                  )}
                </li>
              );
            })}</ul>}
      <PanelFooter><Pager list={paged} show /></PanelFooter>
    </section>
  );
}

/** Everyone's results (today's list): the first page when it mounts, then Next past the loaded rows. */
function EveryoneResults({ reads, viewerId, clock, onWatch, loadRested, loadDrank, rules }: {
  reads: ResultsReader; viewerId: string | null; clock: DisplayClock; onWatch: WatchResult;
  /** Patch 1.9 Task 29: the owner's own rests that replaced a planned activity, by id (owner only; absent for a visitor). */
  loadRested?: GameGateway['rested'];
  /** 2.0.3 Potions place: the stamina potions drunk before the owner's own activities, by id (owner only; absent for a visitor). */
  loadDrank?: GameGateway['drank'];
  rules?: Rules;
}) {
  const [list, setList] = useState<ResultsList | null>(null);
  const [status, setStatus] = useState<ResultsModel['status']>('loading');
  const [attempt, setAttempt] = useState(0);
  /** The next page being read (a second Next while it reads does nothing); the controller also holds one read at a time. */
  const loadingMore = useRef(false);
  /** The current read generation: a page that arrives for an older one (another reader, a retry) is dropped. */
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    setStatus('loading');
    loadingMore.current = false;
    readResults(reads, null).then(
      next => { if (mine === generation.current) { setList(next); setStatus('ready'); } },
      () => { if (mine === generation.current) setStatus('failed'); },
    );
    return () => { generation.current += 1; };
  }, [reads, attempt]);

  const more = useCallback(async () => {
    if (!list?.nextCursor || loadingMore.current) return;
    const mine = generation.current;
    loadingMore.current = true;
    try {
      const next = await readResults(reads, list);
      if (mine === generation.current) setList(next);
    } catch (error) {
      // The rows already shown stay, and Next tries again: the pager says so (its failure line is the one line).
      throw error;
    } finally {
      if (mine === generation.current) loadingMore.current = false;
    }
  }, [list, reads]);

  const rows = list?.rows ?? NO_ROWS;
  const expiries = useMemo(() => rows.map(row => row.summary.replayExpiry), [rows]);
  const serverNowMs = useServerTime(clock, expiries);
  const rested = useOwnRests(rows, viewerId, loadRested);
  const drank = useOwnDrinks(rows, viewerId, loadDrank);
  const evenings = useEveningBouts(rows, rules && isRulesV3(rules) ? reads.resultBouts : undefined);
  const model: ResultsModel = { rows, nextCursor: list?.nextCursor ?? null, status };
  return <ResultsView model={model} viewerId={viewerId} serverNowMs={serverNowMs} onMore={more} onRetry={() => setAttempt(n => n + 1)}
    onWatch={onWatch} rested={rested} drank={drank} rules={rules} evenings={evenings} />;
}

const NO_EVENINGS: ReadonlyMap<string, ResultBouts> = new Map();
/**
 * 2.0 (rules v3): the public bouts of the listed Arena results, asked once each (at most 50 at a time) through `load`, by activity id; an
 * Arena result that is not a v3 evening has none. A failed read leaves those rows as one Arena bout each, and asks no more.
 */
function useEveningBouts(rows: readonly ResultRow[], load: GameGateway['resultBouts'] | undefined): ReadonlyMap<string, ResultBouts> {
  const [found, setFound] = useState<ReadonlyMap<string, ResultBouts>>(NO_EVENINGS);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!load) return;
    const ids = rows.filter(row => row.summary.resolvedKind === 'arena').map(row => row.summary.activityId.toLowerCase()).filter(id => !asked.current.has(id)).slice(0, 50);
    if (ids.length === 0) return;
    for (const id of ids) asked.current.add(id);
    load(ids).then(bouts => {
      if (bouts.size === 0) return;
      setFound(previous => new Map([...previous, ...bouts]));
    }, () => undefined);
  }, [rows, load]);
  return found;
}

const NO_RESTS: ReadonlyMap<string, RestedActivity> = new Map();
/**
 * Patch 1.9 Task 29: the viewer's own Rest rows of the list, asked once each (at most 50 at a time) through `load`, as a map by activity id of
 * those that replaced a planned activity. A failed read leaves those rows as they were ("finished resting"), and asks no more.
 */
function useOwnRests(rows: readonly ResultRow[], viewerId: string | null, load: GameGateway['rested'] | undefined): ReadonlyMap<string, RestedActivity> {
  const [found, setFound] = useState<ReadonlyMap<string, RestedActivity>>(NO_RESTS);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!load || !viewerId) return;
    const ids = rows.filter(row => row.gladiatorId === viewerId && row.summary.resolvedKind === 'rest').map(row => row.summary.activityId.toLowerCase())
      .filter(id => !asked.current.has(id)).slice(0, 50);
    if (ids.length === 0) return;
    for (const id of ids) asked.current.add(id);
    load(ids).then(rests => {
      if (rests.length === 0) return;
      setFound(previous => new Map([...previous, ...rests.map(rest => [rest.activityId.toLowerCase(), rest] as const)]));
    }, () => undefined);
  }, [rows, viewerId, load]);
  return found;
}

const NO_DRINKS: ReadonlyMap<string, 1 | 2> = new Map();
/**
 * 2.0.3 Potions place: the viewer's own rows of the list that ran (not a Rest), asked once each (at most 50 at a time) through `load`, as a map
 * by activity id of the stamina potions the switch drank before them. A failed read leaves those rows as they were, and asks no more.
 */
function useOwnDrinks(rows: readonly ResultRow[], viewerId: string | null, load: GameGateway['drank'] | undefined): ReadonlyMap<string, 1 | 2> {
  const [found, setFound] = useState<ReadonlyMap<string, 1 | 2>>(NO_DRINKS);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!load || !viewerId) return;
    const ids = rows.filter(row => row.gladiatorId === viewerId && row.summary.resolvedKind !== 'rest').map(row => row.summary.activityId.toLowerCase())
      .filter(id => !asked.current.has(id)).slice(0, 50);
    if (ids.length === 0) return;
    for (const id of ids) asked.current.add(id);
    load(ids).then(drinks => {
      if (drinks.length === 0) return;
      setFound(previous => new Map([...previous, ...drinks.map(drink => [drink.activityId.toLowerCase(), drink.potions] as const)]));
    }, () => undefined);
  }, [rows, viewerId, load]);
  return found;
}

const TABS: readonly { id: ResultsTab; label: string }[] = [{ id: 'mine', label: 'My bouts' }, { id: 'everyone', label: 'Everyone' }];
const OWNER_TABS = [...TABS, { id: 'rewards', label: 'Your rewards' } as const];
const EMPTY_NOTES: readonly GameNotification[] = [];

function DungeonRewards({ load, clock, onWatch, ownerId, seenThroughMs }: {
  load: GameGateway['notifications']; clock: DisplayClock; onWatch(activityId: string): void; ownerId: string | null; seenThroughMs?: number;
}) {
  const { value, failed, reload } = useLoaded(load, true);
  const notes = useMemo(() => value?.items.filter(note => note.kind === 'dungeon') ?? EMPTY_NOTES, [value]);
  const expiries = useMemo(() => notes.map(note => note.summary.replayExpiry), [notes]);
  const now = useServerTime(clock, expiries);
  return <>
    {failed && <div className={styles.failed} role="alert"><p>Dungeon rewards could not be loaded right now.</p><button type="button" onClick={reload}>Try again</button></div>}
    {value ? <DungeonRewardsView notes={notes} serverNowMs={now} onWatch={onWatch} ownerId={ownerId} seenThroughMs={seenThroughMs} />
      : !failed && <p className="muted" role="status">Loading dungeon rewards…</p>}
  </>;
}

/**
 * A player's two tabs over the shown one's panel: ARIA tabs (arrow keys, Home and End move between them, as the messages panel's).
 * "My bouts" carries the red count of kept replays not watched on this device ("9+" above 9); its name says the real number.
 */
export function ResultsTabs({ view, onView, unwatched, children, rewards = false }: {
  view: ResultsTab; onView(view: ResultsTab): void; unwatched: number; children: ReactNode; rewards?: boolean;
}) {
  const tabs = rewards ? OWNER_TABS : TABS;
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    onView(tabs[target].id);
    root.current?.querySelector<HTMLElement>(`[data-results-tab="${tabs[target].id}"]`)?.focus();
  };
  return (
    <div ref={root} className={styles.tabbed}>
      <div role="tablist" aria-label="Results" className={styles.tabs}>
        {tabs.map((tab, index) => {
          const count = tab.id === 'mine' ? unwatched : 0;
          const shown = badgeText(count);
          return <button key={tab.id} id={`${ids}-tab-${tab.id}`} type="button" role="tab" data-results-tab={tab.id} className={styles.tab} aria-selected={view === tab.id}
            aria-controls={view === tab.id ? `${ids}-panel` : undefined} tabIndex={view === tab.id ? 0 : -1}
            aria-label={count > 0 ? `${tab.label}, ${count} not watched` : tab.label} onClick={() => onView(tab.id)} onKeyDown={event => onKey(event, index)}>
            <span aria-hidden="true">{tab.label}</span>{shown && <span className={styles.count} aria-hidden="true">{shown}</span>}
          </button>;
        })}
      </div>
      <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${view}`}>{children}</div>
    </div>
  );
}

/** A player's Results: the tabs, My bouts (with the chip) or Everyone, and the count of bouts not watched. */
function PlayerResults({ reads, viewerId, clock, onWatch, bouts, view, onView, filter, onFilter, onWatchBout, loadRewards, loadRested, loadDrank, rules,
  soundSeenThroughMs }: {
  reads: ResultsReader; viewerId: string | null; clock: DisplayClock; onWatch: WatchResult;
  loadRewards?: GameGateway['notifications'];
  loadRested?: GameGateway['rested'];
  loadDrank?: GameGateway['drank'];
  soundSeenThroughMs?: number;
  rules?: Rules;
  bouts: BoutsStore; view: ResultsTab; onView(view: ResultsTab): void; filter: BoutFilter; onFilter(filter: BoutFilter): void;
  onWatchBout(bout: MyBout, filter: BoutFilter, round?: number): void;
}) {
  // The count is the All list's (read for it whichever tab is shown); the shown chip's rows join it for the server-time timer.
  const all = useBoutList(bouts, 'all');
  const shown = useBoutList(bouts, view === 'mine' ? filter : 'all');
  const expiries = useMemo(() => [...all.rows, ...(shown === all ? [] : shown.rows)].map(bout => bout.replayExpiry), [all, shown]);
  const nowMs = useServerTime(clock, expiries);
  const watched = useWatched();
  return <ResultsTabs view={view} onView={onView} unwatched={unwatchedCount(all.rows, watched, nowMs)} rewards={!!loadRewards}>
    {view === 'mine'
      ? <MyBouts store={bouts} filter={filter} onFilter={onFilter} nowMs={nowMs} onOpen={(bout, round) => onWatchBout(bout, filter, round)} />
      : view === 'rewards' && loadRewards
        ? <DungeonRewards key={viewerId} load={loadRewards} clock={clock} onWatch={id => onWatch(id, 'dungeon', 'rewards')} ownerId={viewerId} seenThroughMs={soundSeenThroughMs} />
        : <EveryoneResults reads={reads} viewerId={viewerId} clock={clock} onWatch={onWatch} loadRested={loadRested} loadDrank={loadDrank} rules={rules} />}
  </ResultsTabs>;
}

const ignore = () => {};

export function ResultsPanel({ reads, viewerId, clock, onWatch, bouts = null, view = 'mine', onView = ignore, filter = 'all', onFilter = ignore,
  onWatchBout = ignore, loadRewards, loadRested, loadDrank, rules, soundSeenThroughMs }: {
  reads: ResultsReader;
  /** Patch 1.9 Task 29: the owner's own rests that replaced a planned activity (owner only). */
  loadRested?: GameGateway['rested'];
  /** 2.0.3 Potions place: the stamina potions drunk before the owner's own activities (owner only). */
  loadDrank?: GameGateway['drank'];
  rules?: Rules;
  viewerId: string | null;
  /** The shared display clock: whether each replay is kept is decided by the server's time. */
  clock: DisplayClock;
  /** Watches a result's kept replay. */
  onWatch: WatchResult;
  loadRewards?: GameGateway['notifications'];
  soundSeenThroughMs?: number;
  /** The owner's My bouts lists: null for a visitor or a player without a gladiator, who see Everyone alone, with no tabs. */
  bouts?: BoutsStore | null;
  /** The tab shown, and the chip of My bouts (the shell's, so a scene's Back and a reload open them again). */
  view?: ResultsTab;
  onView?(view: ResultsTab): void;
  filter?: BoutFilter;
  onFilter?(filter: BoutFilter): void;
  /** Watches one of My bouts (its replay, or the saved outcome of one that is gone), from the chip it was listed under; `round` a v3 evening's bout. */
  onWatchBout?(bout: MyBout, filter: BoutFilter, round?: number): void;
}) {
  if (!bouts) return <EveryoneResults reads={reads} viewerId={viewerId} clock={clock} onWatch={onWatch} rules={rules} />;
  const ownerRead = viewerId ? loadRewards : undefined;
  return <PlayerResults reads={reads} viewerId={viewerId} clock={clock} onWatch={onWatch} bouts={bouts}
    view={view === 'rewards' && !ownerRead ? 'everyone' : view} onView={onView}
    filter={filter} onFilter={onFilter} onWatchBout={onWatchBout} loadRewards={ownerRead} loadRested={viewerId ? loadRested : undefined}
    loadDrank={viewerId ? loadDrank : undefined}
    rules={rules} soundSeenThroughMs={soundSeenThroughMs} />;
}
