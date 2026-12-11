'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ActivityChoice, DayScheduleValue, GameCommand, Phase, Schedule } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { OwnerState } from '@contracts/reads';
import type { ScheduleRotationsRead } from '@contracts/rotations';
import { nextPhaseStart } from '@domain/clock';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { isPveVersion, PVE_VERSION } from '@domain/pve-profile';
import { RULES_V1 } from '@domain/rules-v1';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { DisplayClock } from '../../game/display-clock';
import { useClockMode } from '../../lib/clock-setting';
import { useOutcomeFocus } from '../shell/focus-lost';
import type { ScheduleParties, PartyEntry } from '../dungeon/DungeonPartyPanel';
import { afternoonText, dungeonName, partyInviteText } from '../dungeon/party-text';
import partyStyles from '../dungeon/DungeonPartyPanel.module.css';
import { DungeonElementPreview, ExpeditionElementPreview } from '../roles/element-preview';
import { pveRoleLabel } from '../roles/role-text';
import { RaidSchedule, type RaidTab } from '../raids/RaidSchedule';
import type { RaidReadState } from '../raids/useRaidRead';
import { raidName, raidSite } from '../raids/raid-state';
import { RestGainText } from './RestGainText';
import { activityCosts, autoPotionsOf, partVerdicts, projectRest, restHint } from './rest-stamina';
import { slotMark, runningRestLines, runningRestNotice } from './stamina-text';
import { useRunningRest } from './use-running-rest';
import { PHASES, arenaNote, choiceHint, choiceKey, choiceLabel, choiceOf, choicesFor, destination, dungeonAdvice, dungeonNote, expeditionXpHint, lockedChoices, optionLabel, runningNotice, runningPart, savedSummary, scheduleRefusal } from './schedule-text';
import { AtlasIcon } from '../shops/ShopArt';
import { DeepSchedule } from './DeepSchedule';
import { utcWeekStartMs } from './deep-schedule-state';
import { HARD_CHALLENGE_HINT, HARD_DUNGEON_LOCK, HARD_REST_NOTICE, HardDifficulty, HardDungeonDetails } from './HardDifficulty';
import { PvePicker } from './PvePicker';
import { PvePreparation } from './PvePreparation';
import styles from './PvePicker.module.css';
import { slotTimeText } from './slot-time';
import { trainingLimitWarning, trainingRoom } from './training-cap';
import { useMinuteNow } from './use-minute-now';
import { RotationsPanel } from './RotationsPanel';

const sameChoice = (a: ActivityChoice, b: ActivityChoice) => choiceKey(a) === choiceKey(b);
type Edit = Extract<GameCommand, { kind: 'edit-day-schedule' }>;
const SLOT_MS = RULES_V1.clock.slotMs;
/** How often the panel checks the shared clock for a slot boundary while the tab is visible. */
const TICK_MS = 1000;
/**
 * Refusals that say nothing about the choice itself (a retry or a reload answers them, or the day's 1,000 receipted commands are sent): its
 * field is not invalid.
 */
const NOT_THE_CHOICE = ['processing', 'conflict', 'unavailable', 'rate-limited', 'action-limit'];

/**
 * The Regular schedule: the whole day is one draft (a choice for each part), saved with one button as one command that the
 * server applies in full or not at all (launch feedback, 2026-10-25). Each part offers only the choices it may hold and
 * says what its choice costs; the part running now says so, when it ends and that a change to it
 * starts with its next occurrence.
 *
 * The estimated next start of each part and the running part come from the shared display clock (estimated server time), and
 * follow it: past a slot boundary, or when the clock is held or moved, they move with it, so the panel never shows a start
 * that has already passed or the wrong part as running (the Task 6 stale-clock gate). Its times are short (`slotTimeText`,
 * Task 23.10) and shown against the same clock by the minute, so "tomorrow" and the weekday follow it too.
 *
 * Patch 1.6: the words follow `rules`, the active rules the revision read names (v1 until the economy switch): the Training line says
 * how far the point cap lets Training go, Arena says tournament entry is free, a Rest's number allows for the daily Training limit, and a
 * v2 draft holding any Training shows the generic daily-limit warning before Save, which describes Save and never blocks it.
 */
export function SchedulePanel({ owner, gateway, refresh, clock, rules = RULES_V1, parties, onOpenRoles, onOpenBattlePlan, onWatchDeep, deepRequest = 0,
  raids, onWatchRaid, onOpenHome, raidRequest = 0, rotations, onTournaments }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; clock: DisplayClock;
  parties?: ScheduleParties;
  onOpenRoles?(opener: HTMLElement): void;
  onOpenBattlePlan?(): void;
  onWatchDeep?: (id: string) => void;
  onTournaments?: () => void;
  rotations?: { read: ScheduleRotationsRead | null; refresh(minimumVersion?: number): Promise<ScheduleRotationsRead | null> };
  deepRequest?: number;
  raids?: RaidReadState; onWatchRaid?(activityId: string): void; onOpenHome?(): void; raidRequest?: number;
  /** The active rules (`displayRules` of the latest revision read's version). */
  rules?: Rules;
}) {
  const [draft, setDraft] = useState<Schedule>(owner.schedule);
  /** The saved day the status line answers: the server's answer and the day sent are kept, not their text, so the wording follows the clock. */
  const [message, setMessage] = useState<{ value: DayScheduleValue; day: Schedule } | null>(null);
  const [error, setError] = useState('');
  /** Whether the server refused the day's choices (not a retry or a reload answering a conflict): the changed parts are then marked invalid. */
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<Phase | null>(null);
  const [deep, setDeep] = useState(deepRequest > 0);
  const [preparationOpen, setPreparationOpen] = useState(false);
  const [raidPage, setRaidPage] = useState<{ tab: RaidTab; openerId?: string; dateId?: string } | null>(raidRequest > 0 ? { tab: 'quest' } : null);
  useEffect(() => { if (deepRequest) { setPicking(null); setDeep(true); setRaidPage(null); } }, [deepRequest]);
  useEffect(() => { if (raidRequest) { setDeep(false); setPicking(null); setRaidPage({ tab: 'quest' }); } }, [raidRequest]);
  const panelId = useId(), outcomeId = `${panelId}-outcome`, noteId = `${panelId}-note`, warningId = `${panelId}-training-limit`;
  /** The shared clock's time to the minute, the "now" every time on this panel is shown against. */
  const nowMs = useMinuteNow(clock);
  const clockMode = useClockMode();
  // A save sent by keyboard whose button lost the focus gives it to the outcome, never to <body>; a pointer save moves
  // nothing (Task 23.5, `useOutcomeFocus`).
  const { outcome, begin, end, target } = useOutcomeFocus(busy);
  /** The slot the shared clock is in; the estimates and the running part depend on nothing else. Null until mounted. */
  const [slot, setSlot] = useState<number | null>(null);
  const [hardModeRead, setHardModeRead] = useState<{ gladiatorId: string; value: HardModeState } | null>(null);
  const hardMode = hardModeRead?.gladiatorId === owner.gladiatorId ? hardModeRead.value : null;
  const sending = useRef(false), mounted = useRef(false);
  const attempt = useRef<Edit | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const draftVersion = useRef(owner.scheduleVersion);
  /** Keep the conflict explanation through its own reload, then clear it on later background versions. */
  const conflictRefresh = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const update = () => setSlot(Math.floor(clock.now() / SLOT_MS));
    update();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') update(); }, TICK_MS);
    const off = clock.subscribe(update);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(timer); off(); document.removeEventListener('visibilitychange', update); };
  }, [clock]);
  useEffect(() => {
    if (rules.version !== 'v4' || slot === null || !gateway.readHardMode) return;
    let current = true;
    void gateway.readHardMode().then(value => {
      if (current) setHardModeRead({ gladiatorId: owner.gladiatorId, value });
    }, () => { /* Legacy transport can still schedule Normal. */ });
    return () => { current = false; };
  }, [gateway, owner.gladiatorId, owner.processedSlotIndex, slot, rules.version]);
  useEffect(() => {
    if (draftVersion.current !== owner.scheduleVersion) {
      draftVersion.current = owner.scheduleVersion; setDraft(owner.schedule); attempt.current = null;
      if (!conflictRefresh.current) setError('');
      conflictRefresh.current = false; setRefused(false);
      // A save may set its success line in the same render as the refreshed owner. Keep only that version's outcome.
      setMessage(current => current?.value.version === owner.scheduleVersion ? current : null);
    }
  }, [owner.scheduleVersion, owner.schedule]);
  /** The parts whose draft choice differs from the saved day. */
  const changed = PHASES.filter(phase => !sameChoice(draft[phase], owner.schedule[phase]));
  const dirty = changed.length > 0;
  /** The outcome describes a control only while it shows: a saved day or a refusal. */
  const outcomeShown = message || error ? outcomeId : undefined;
  function edit(phase: Phase, choice: ActivityChoice) {
    attempt.current = null; setDraft({ ...draft, [phase]: choice }); setError(''); setMessage(null); setRefused(false);
  }
  function choose(phase: Phase, choice: ActivityChoice) {
    if (choice.kind === 'dungeon') {
      const current = draft[phase], saved = owner.schedule[phase];
      if (current.kind === 'dungeon' && current.dungeonId === choice.dungeonId) choice = current;
      else if (saved.kind === 'dungeon' && saved.dungeonId === choice.dungeonId) choice = saved;
    }
    edit(phase, choice);
    if (phase === 'afternoon') setDeep(false);
  }
  function changeDifficulty(phase: Phase, choice: Extract<ActivityChoice, { kind: 'dungeon' }>, hard: boolean) {
    const { difficulty: _difficulty, ...normal } = choice;
    edit(phase, hard ? { ...normal, difficulty: 'hard' } : normal);
  }
  function undo() {
    if (sending.current) return;
    attempt.current = null; setDraft(owner.schedule); setError(''); setMessage(null); setRefused(false);
    // Undo disables itself (nothing is left to undo), and Chrome then drops its focus to <body> without an event: a keyboard
    // player is put back on the first part that was changed, never left on the page's top (Task 23.5).
    if (document.activeElement === undoButton.current && undoButton.current?.matches(':focus-visible')) document.getElementById(`schedule-${changed[0]}`)?.focus({ preventScroll: true });
  }
  async function save() {
    if (sending.current || !dirty) return;
    begin();
    sending.current = true; setBusy(true); setError(''); setMessage(null); setRefused(false);
    // The same command (and operation id) is sent again after a failure that left the outcome unknown or the world busy; any edit starts a new one.
    const command: Edit = attempt.current ?? { kind: 'edit-day-schedule', operationId: crypto.randomUUID(), expectedVersion: owner.scheduleVersion, day: draft };
    attempt.current = command;
    try {
      const result = await gateway.command<DayScheduleValue>(command);
      if (!mounted.current) return;
      if (result.ok) {
        await refresh();
        if (mounted.current) { attempt.current = null; setMessage({ value: result.value, day: command.day }); }
      } else {
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
        if (result.code === 'conflict') { conflictRefresh.current = draftVersion.current === command.expectedVersion; await refresh(); }
        if (!mounted.current) return;
        setRefused(!NOT_THE_CHOICE.includes(result.code));
        setError(scheduleRefusal(result.code));
      }
    } catch { conflictRefresh.current = false; if (mounted.current) { setRefused(false); setError('This change could not be confirmed. Retry to confirm the same request.'); } }
    finally { sending.current = false; end(); if (mounted.current) setBusy(false); }
  }
  /** The part the clock is in (none until mounted); a change to it starts with its next occurrence, three slots on. */
  const slotStart = (slot ?? 0) * SLOT_MS;
  const running = slot === null ? null : runningPart(slotStart);
  /** A phase's estimated next start, left out until mounted or when its time cannot be shown (`slotTimeText` gives ''). */
  const estimate = (phase: Phase) => {
    const time = slot === null ? '' : slotTimeText(nextPhaseStart(phase, slotStart), nowMs, clockMode);
    return time ? <p>Estimated next start: {time}</p> : null;
  };
  const level = owner.progression.level;
  /** What each kind of activity costs the current build under the active rules (null when it cannot be derived): a Rest's number is walked from them. */
  const costs = useMemo(() => activityCosts({ currentBuild: owner.currentBuild, inventory: owner.inventory, progression: owner.progression }, rules),
    [owner.currentBuild, owner.inventory, owner.progression, rules]);
  /** How far the point cap lets Training go (null under v1, which has none). */
  const room = trainingRoom(owner.progression, rules);
  /** The generic daily-limit warning, for a v2 draft holding any Training (null otherwise). */
  const warning = trainingLimitWarning(draft, rules);
  /**
   * The line under a part's select. A Rest says how much stamina it will give (Patch A item 6), projected from the draft day against the
   * shared clock (null until mounted: no number then, and the same words as when no number can be told); the other choices say what they cost.
   */
  /**
   * Patch 1.9 Task 29: whether each part's next occurrence of the draft day will run (`partVerdicts`, the same walk as the Rest's number; all
   * unknown until mounted), marked on its card under the hint line.
   */
  const verdicts = useMemo(() => partVerdicts({ nowMs: slot === null ? Number.NaN : slotStart, owner, day: draft, costs, rules, tournamentOptIn: owner.tournamentOptIn,
    potions: autoPotionsOf(owner) }),
    [slot, slotStart, owner, draft, costs, rules]);
  /** Patch 1.9 Task 29: the part running now when it rests instead of its plan (the owner's own activity row says what was planned and why). */
  const rested = useRunningRest(gateway, owner, slot);
  const activity = owner.currentActivity;
  const hardRested = activity?.kind === 'rest' && activity.restReason === 'hard-locked'
    && slot === Math.floor(activity.startsAtMs / SLOT_MS);
  const truth = rested && running && !hardRested ? {
    lines: runningRestLines({ planned: rested.planned, destination: rested.destination, reason: rested.reason, had: owner.stamina.current,
      needed: costs ? costs[rested.planned] ?? null : null }, rules),
    notice: runningRestNotice({ phase: running.phase, planned: rested.planned, reason: rested.reason,
      ends: slotTimeText(running.endsAtMs, nowMs, clockMode), next: slotTimeText(nextPhaseStart(running.phase, slotStart), nowMs, clockMode) }, rules),
  } : null;
  const hintFor = (phase: Phase) => draft[phase].kind === 'rest'
    ? <RestGainText text={restHint(slot === null ? null : projectRest({ phase, nowMs: slotStart, owner, day: draft, costs, rules, tournamentOptIn: owner.tournamentOptIn,
      potions: autoPotionsOf(owner) }))} />
    : choiceHint(draft[phase], clockMode, rules, room);
  const elementPreview = isPveVersion(PVE_VERSION, rules.version);
  const afternoon = draft.afternoon;
  const showingDeep = rules.version === 'v4' && deep;
  const preparationKind = showingDeep ? 'deep' : afternoon.kind === 'expedition' ? 'expedition'
    : afternoon.kind === 'dungeon' ? afternoon.dungeonMode ?? 'standard' : null;
  const preparation = elementPreview && preparationKind !== null
    ? <PvePreparation kind={preparationKind} owner={owner} open={preparationOpen}
      expeditionId={afternoon.kind === 'expedition' ? afternoon.expeditionId : undefined}
      onToggle={() => setPreparationOpen(value => !value)} onOpenBattlePlan={onOpenBattlePlan} />
    : null;
  // Avi, 10 Dec 2026: a booked Cinder Aerie (or Ironwake) trip shows on the afternoon card, not only the Regular pick.
  const raidBooking = raids?.read?.booking ?? null;
  const raidParty = parties?.read.party && raidSite(parties.read.party.dungeonId) ? parties.read.party : null;
  const partyRows = () => {
    if (!parties) return null;
    const { read, open } = parties;
    const openButton = (label: string, entry: PartyEntry) => <button type="button" className={partyStyles.primary} data-party-trigger=""
      onClick={event => open(entry, event.currentTarget)}>{label}</button>;
    const scheduled = read.party ?? read.departure;
    const pick = draft.afternoon.kind === 'dungeon' && !read.party ? draft.afternoon : null;
    // A raid party's afternoon already shows as the Booked card above the picker, with its own View party.
    const bookedRaid = !!scheduled && raidSite(scheduled.dungeonId) && !!raids?.read?.booking;
    return <>
      {scheduled && !bookedRaid && <div className={partyStyles.entry}>
        <div><strong>Party</strong><small>{dungeonName(scheduled.dungeonId)}{scheduled.difficulty === 'hard' && ' · Hard'} · {afternoonText(scheduled.slotIndex, nowMs, clockMode)}</small></div>
        {openButton(scheduled.dungeonId === 'ironwake-redoubt' ? 'Raid party' : 'Dungeon party', { kind: 'roster', slotIndex: scheduled.slotIndex,
          ...('dungeonMode' in scheduled && scheduled.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}),
          ...(raidSite(scheduled.dungeonId) ? { dungeonId: scheduled.dungeonId }
            : { dungeonId: scheduled.dungeonId, ...(scheduled.difficulty === 'hard' ? { difficulty: 'hard' as const } : {}) }) })}
      </div>}
      {pick && <div className={partyStyles.entry}>
        <div><strong>Party</strong><small>Auto grouping{pick.difficulty === 'hard' && ' · Hard'}</small></div>
        {openButton('Choose party', { kind: 'pick', dungeonId: pick.dungeonId, slotIndex: read.slotIndex,
          ...(pick.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}),
          ...(pick.difficulty === 'hard' ? { difficulty: 'hard' } : {}) })}
      </div>}
      {pick && read.ownPveRole !== undefined && <div className={partyStyles.entry}>
        <div><strong>Your role</strong><small>{pveRoleLabel(read.ownPveRole)}</small></div>
        {onOpenRoles && <button type="button" onClick={event => onOpenRoles(event.currentTarget)}>Change role</button>}
      </div>}
      {read.invites.map(invite => <div key={invite.id} className={partyStyles.entry}>
        <div><strong>{partyInviteText(invite.inviterName, invite.dungeonId)}</strong><small>{afternoonText(invite.slotIndex, nowMs, clockMode)}</small></div>
        {openButton(invite.dungeonId === 'ironwake-redoubt' ? 'Raid invite' : 'Dungeon invite', { kind: 'invite', invite })}
      </div>)}
    </>;
  };
  const raidView = raidPage && raids && onWatchRaid ? <RaidSchedule state={raids} initial={raidPage.tab}
    initialPanel={raidPage.openerId ? 'schedule' : 'list'} level={level} clock={clockMode} now={nowMs}
    parties={parties} gateway={gateway} refreshOwner={refresh} refreshCalendar={rotations?.refresh} onWatch={onWatchRaid} onHome={onOpenHome}
    onBack={() => {
      setRaidPage(null);
      requestAnimationFrame(() => {
        const opener = document.getElementById(raidPage.openerId ?? 'schedule-afternoon');
        (opener ?? document.getElementById(raidPage.dateId ?? 'schedule-afternoon'))?.focus({ preventScroll: true });
      });
    }} /> : null;
  const daily = <div className="planning-form">
    <h2>Regular schedule</h2>
    <p className="muted">Edits apply to the next occurrence that has not started. Your current activity continues.</p>
    {running && <p role="note" className="schedule-running">{hardRested ? HARD_REST_NOTICE
      : truth ? truth.notice : runningNotice(running, nextPhaseStart(running.phase, slotStart), nowMs, clockMode)}</p>}
    <div className="schedule-grid">{PHASES.map((phase, index) => {
      const isRunning = running?.phase === phase;
      const arena = arenaNote(phase, rules), dungeon = dungeonNote(phase, rules);
      const arenaLine = `${panelId}-${phase}-note`, dungeonLine = `${panelId}-${phase}-dungeon`, hintLine = `${panelId}-${phase}-hint`, markLine = `${panelId}-${phase}-mark`;
      // 2.0 (rules v3): Troll Hall's advice above its hint, with the heavy-armor icon (the approved mockup).
      const advice = dungeonAdvice(draft[phase], rules), adviceLine = `${panelId}-${phase}-advice`;
      const verdictMark = slotMark(verdicts[phase], draft[phase], rules);
      // Fix round 1: the running card has no quiet "Stamina after" line (beside "had 12, needed 30" it reads as a contradiction); a warning stays.
      const mark = isRunning && verdictMark?.tone === 'quiet' ? null : verdictMark;
      const marked = refused && changed.includes(phase);
      const selected = draft[phase];
      const options = [
        ...choicesFor(phase, level, rules).map(choice => ({ choice, shut: false })),
        ...lockedChoices(phase, level, rules).map(choice => ({ choice, shut: true })),
      ];
      // Keep all dungeons after the expeditions, including locked expeditions.
      options.sort((a, b) => Number(a.choice.kind === 'dungeon') - Number(b.choice.kind === 'dungeon'));
      const picked = draft[phase];
      const modern = rules.version === 'v4';
      const challenge = modern && !showingDeep && picked.kind === 'dungeon' && (destination(picked)?.requiredLevel ?? 0) > 12;
      const hard = picked.kind === 'dungeon' && picked.difficulty === 'hard';
      const saved = owner.schedule[phase];
      const savedHard = picked.kind === 'dungeon' && saved.kind === 'dungeon' && saved.dungeonId === picked.dungeonId && saved.difficulty === 'hard';
      const described = [arena ? arenaLine : '', dungeon ? dungeonLine : '', advice ? adviceLine : '', hintLine, mark ? markLine : '', marked && outcomeShown ? outcomeShown : ''].filter(Boolean).join(' ');
      const xpHint = modern ? expeditionXpHint(picked, rules) : null;
      return <article className={`schedule-slot slot-${index}`} key={phase} data-running={isRunning ? '' : undefined}>
        <div className="slot-head"><h3>{phase}</h3>{isRunning && <span className="running-badge">Running now</span>}</div>
        {isRunning && truth && <div className="running-truth" data-testid="running-truth">
          <p className="running-what">{truth.lines.what}<span className="running-instead">{truth.lines.instead}</span></p>
          <p className="running-planned">{truth.lines.planned}</p>
        </div>}
        <label htmlFor={`schedule-${phase}`}>{phase} activity</label>
        {modern && phase === 'afternoon' && raidBooking && <div className="slot-booked" data-testid="afternoon-booked">
          <div><strong>{raidName(raidBooking.content)} · Booked</strong>
            {raidParty && parties && <button type="button" data-party-trigger="" onClick={event => parties.open({ kind: 'roster',
              slotIndex: raidParty.slotIndex, dungeonId: raidParty.dungeonId,
              ...(raidParty.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}) }, event.currentTarget)}>View party</button>}</div>
          <small>{afternoonText(raidBooking.slotIndex, nowMs, clockMode)} · replaces {raidBooking.content === 'ironwake-redoubt'
            ? 'your afternoon and evening' : choiceLabel(owner.schedule.afternoon)} once</small>
        </div>}
        {modern ? <PvePicker phase={phase} selected={picked} options={options} busy={busy} open={picking === phase}
          setOpen={isOpen => setPicking(current => isOpen ? phase : current === phase ? null : current)}
          onChoose={choice => choose(phase, choice)}
          selectDeep={phase === 'afternoon' ? () => setDeep(true) : undefined}
          selectRaids={phase === 'afternoon' && raids ? () => { setDeep(false); setRaidPage({ tab: 'raids' }); } : undefined}
          selectAerie={phase === 'afternoon' && raids ? () => { setDeep(false); setRaidPage({ tab: 'dungeon' }); } : undefined}
          aria-invalid={marked || undefined} aria-describedby={described} />
          : <select id={`schedule-${phase}`} value={choiceKey(picked)} disabled={busy} onChange={event => {
          const choice = choiceOf(event.target.value, rules);
          if (choice) edit(phase, choice);
        }}
          aria-invalid={marked ? true : undefined}
          aria-describedby={described}>
          {options.map(({ choice, shut }) => <option key={choiceKey(choice)} value={choiceKey(choice)} disabled={shut}>{optionLabel(choice)}</option>)}
        </select>}
        {arena && <p id={arenaLine} className="slot-note">{arena}</p>}
        {dungeon && <p id={dungeonLine} className="slot-note">{dungeon}</p>}
        {advice && <p id={adviceLine} className="slot-note slot-advice" data-testid={`dungeon-advice-${phase}`}><AtlasIcon frame="armor-heavy" size={16} /><span>{advice}</span></p>}
        {elementPreview && selected.kind === 'expedition' && <ExpeditionElementPreview expeditionId={selected.expeditionId} />}
        {elementPreview && selected.kind === 'dungeon' && <DungeonElementPreview dungeonId={selected.dungeonId} />}
        <p id={hintLine} className="slot-hint">{hintFor(phase)}</p>
        {xpHint && <p className="slot-hint">{xpHint}</p>}
        {modern && !showingDeep && (hardMode || savedHard) && picked.kind === 'dungeon' && <HardDifficulty hard={hard}
          locked={(hardMode?.unlockedDungeons.includes(picked.dungeonId) ?? savedHard) ? null : HARD_DUNGEON_LOCK}
          disabled={busy} onChange={value => changeDifficulty(phase, picked, value)}>
          {hard && hardMode && <HardDungeonDetails dungeonId={picked.dungeonId}
            fullRewards={level <= (CATALOG_V2.dungeons[picked.dungeonId].fullRewardsMaxLevel ?? Infinity)}
            bonusUsed={slot !== null && utcWeekStartMs(nextPhaseStart(phase, slotStart)) === hardMode.dungeonBonusWeekStartMs} />}
        </HardDifficulty>}
        {challenge && picked.kind === 'dungeon' && <div className={styles.challenge}>
          <label><input type="checkbox" checked={picked.dungeonMode === 'challenge'} disabled={busy}
            aria-describedby={`${panelId}-challenge-hint`} onChange={event => edit(phase, { ...picked, dungeonMode: event.currentTarget.checked ? 'challenge' : 'standard' })} />Party challenge</label>
          <div id={`${panelId}-challenge-hint`}><p>{hard ? HARD_CHALLENGE_HINT : 'Needs 2 players. Falls back to the standard run.'}</p><p>Less recovery between rooms. Better boss loot.</p></div>
        </div>}
        {phase === 'afternoon' && !showingDeep && preparation}
        {phase === 'afternoon' && showingDeep && <DeepSchedule owner={owner} gateway={gateway} partySlot={parties?.read.party?.slotIndex}
          clock={clockMode} nowMs={nowMs} slot={slot} hardMode={hardMode}
          refresh={async () => { await Promise.all([refresh(), rotations?.refresh()]); }}
          onBack={() => { document.getElementById('schedule-afternoon')?.focus({ preventScroll: true }); setDeep(false); }}
          onWatch={onWatchDeep} preparation={preparation} />}
        {mark?.tone === 'warn' && <p id={markLine} className="slot-warn" data-testid={`stamina-mark-${phase}`}>{mark.text}<small>{mark.hint}</small></p>}
        {mark?.tone === 'quiet' && <p id={markLine} className={mark.hint ? 'slot-after slot-drink' : 'slot-after'} data-testid={`stamina-mark-${phase}`}>{mark.text}{mark.hint && <small>{mark.hint}</small>}</p>}
        {phase === 'afternoon' && partyRows()}
        {modern && phase === 'evening' && raids?.read?.booking?.content === 'ironwake-redoubt' &&
          <p className="slot-note">Takes your afternoon and evening. Uses stamina once.</p>}
        {estimate(phase)}
      </article>;
    })}</div>
    {dirty && <p className="schedule-unsaved">Unsaved changes: {changed.join(', ')}.</p>}
    {message && <p ref={outcome} id={outcomeId} role="status" className="schedule-saved" tabIndex={-1} {...target}>{savedSummary(message.value, message.day, nowMs, clockMode)}</p>}
    {error && <p ref={outcome} id={outcomeId} role="alert" className="form-error" tabIndex={-1} {...target}>{error}</p>}
    {warning && <p id={warningId} role="note" className="schedule-warning">{warning}</p>}
    <div className="schedule-actions">
      {/* Save stays focusable while the day is sent (aria-disabled; save() ignores a press then): Chrome drops the focus of a
          control that becomes disabled at its next frame, after the shell's focus rescue has looked, and a keyboard player
          would be left on <body> for the whole save. A saved day then disables it and the saved line takes the focus
          (`useOutcomeFocus`); after a refusal the focus stays on Save. */}
      <button type="button" className="primary-button" onClick={() => void save()} disabled={!busy && !dirty} aria-disabled={busy || undefined}
        aria-describedby={[warning ? warningId : '', noteId, outcomeShown ?? ''].filter(Boolean).join(' ')}>Save schedule</button>
      <button type="button" ref={undoButton} onClick={undo} disabled={busy || !dirty}>Undo changes</button>
    </div>
    <p id={noteId} className="muted">One save for the whole day: all three parts are saved together, or none is.</p>
  </div>;
  if (!rotations?.read?.available) return raidView ?? daily;
  return <RotationsPanel read={rotations.read} refreshCalendar={rotations.refresh} refreshOwner={refresh} owner={owner} gateway={gateway}
    rules={rules} clock={clockMode} nowMs={nowMs} slot={slot} costs={costs} parties={parties} deepRequest={deepRequest}
    onWatchDeep={onWatchDeep} onTournaments={onTournaments} hardMode={hardMode} onOpenBattlePlan={onOpenBattlePlan} raidView={raidView}
    raidManagement={raids && onWatchRaid ? { booking: raids.read?.booking ?? null, activeActivityId: raids.read?.activeActivityId ?? null,
      open: (content, openerId, dateId) => setRaidPage({ tab: content === 'ironwake-redoubt' ? 'raids' : 'dungeon', openerId, dateId }),
      watch: onWatchRaid } : undefined}>{daily}</RotationsPanel>;
}
