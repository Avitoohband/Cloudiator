'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ActivityChoice, DayScheduleValue, DeepDepth, GameCommand, Phase, Schedule } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { OwnerState } from '@contracts/reads';
import type { ScheduleRotationsRead } from '@contracts/rotations';
import { nextPhaseStart } from '@domain/clock';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { isPveVersion, PVE_VERSION } from '@domain/pve-profile';
import { RULES_V1 } from '@domain/rules-v1';
import { hasV2Economy } from '@domain/rules';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { DisplayClock } from '../../game/display-clock';
import { useClockMode } from '../../lib/clock-setting';
import { timeOfDay } from '../../lib/time-format';
import { SectionStrip, type Section } from '../paging/SectionPager';
import { useOutcomeFocus } from '../shell/focus-lost';
import type { ScheduleParties } from '../dungeon/DungeonPartyPanel';
import { afternoonText, dungeonName, partyInviteText } from '../dungeon/party-text';
import partyStyles from '../dungeon/DungeonPartyPanel.module.css';
import { DungeonElementPreview, ExpeditionElementPreview } from '../roles/element-preview';
import { pveRoleLabel } from '../roles/role-text';
import { RaidSchedule } from '../raids/RaidSchedule';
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
import { PvePreparation } from './PvePreparation';
import styles from './PvePicker.module.css';
import { slotTimeText } from './slot-time';
import { trainingLimitWarning, trainingRoom } from './training-cap';
import { useMinuteNow } from './use-minute-now';
import { RotationsPanel, planMark, type PlanTab } from './RotationsPanel';
import { ActivityPicture } from './cards/ActivityPicture';
import { activityCards, choiceCard, deepTileDepth, pictureKey, type CardKey } from './cards/activity-cards';
import type { PickerApply } from './cards/ActivityPicker';
import type { PickerPlan } from './cards/card-offers';
import { RequirementsSection } from './RequirementsSection';
import { SchedulePicker, scrollParent } from './SchedulePicker';
import { BookNextAfternoon, bookNextId, type BookNextKey } from './BookNextAfternoon';
import { PartiesSection, PARTIES_PRIMARY_ID } from './PartiesSection';
import { raidRoute, type RaidRoute } from './booking-routes';
import { pickEntry, rosterEntry } from './party-entries';
import { bookedTrip, leaveDoneText, leftAfter, tripKey, tripTime, usualPlan } from './booked-afternoon';
import { LockedSlot, TripBox, bookedViewId } from './BookedSlot';
import { useBookedDeep } from './use-booked-deep';
import { useLeaveBooking } from './use-leave-booking';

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
const PHASE_NAME = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' } as const;
/** 2.0.9: Activities' Go, a part of the day with a card to choose. A new `id` asks again. */
export type ScheduleGoRequest = { id: number; phase: Phase; key: CardKey };
/** How long Go waits for the reads that say whether a booking holds the part; after it, the picker's own cards say what is booked. */
const GO_WAIT_MS = 4_000;
/** The cards that are bookings of their own, no part of any plan. */
const BOOKINGS: ReadonlySet<CardKey> = new Set<CardKey>(['deep', 'cinder-aerie', 'ironwake-redoubt']);

/**
 * 2.0.4 part 3 (design Decision 4): the Schedule page's sections under rules v4, in the mockup's order. The panel shows the ones the
 * owner's data allows: Day plans and Rotation need the rotation read (`rotations.read.available`), Parties the party read (`parties`).
 */
export const SCHEDULE_SECTIONS: readonly Section[] = [
  { id: 'regular', name: 'Regular schedule', short: 'Regular' },
  { id: 'days', name: 'Day plans' },
  { id: 'rotation', name: 'Rotation' },
  { id: 'parties', name: 'Parties' },
  { id: 'requirements', name: 'Requirements' },
];
type SectionId = 'regular' | 'days' | 'rotation' | 'parties' | 'requirements';
const planTab = (id: SectionId): PlanTab | null => id === 'requirements' || id === 'parties' ? null : id;
/** A raid page over the schedule (`RaidSchedule`): its tab and panel, and where the focus goes back to. */
type RaidPage = RaidRoute & { openerId?: string; dateId?: string };
/** The Regular schedule's phase switch: every part can change (its next occurrence). */
const PICKER_PHASES = PHASES.map(phase => ({ phase, disabled: null }));
type Picker = { plan: PickerPlan; phase: Phase; start: { key: CardKey | null; big: boolean }; returnTo: string };
/** The draft after a new saved version arrives while the picker is open: the parts the player changed stay, the others take the new version. */
const rebase = (draft: Schedule, base: Schedule, latest: Schedule): Schedule =>
  ({ morning: sameChoice(draft.morning, base.morning) ? latest.morning : draft.morning,
    afternoon: sameChoice(draft.afternoon, base.afternoon) ? latest.afternoon : draft.afternoon,
    evening: sameChoice(draft.evening, base.evening) ? latest.evening : draft.evening });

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
export function SchedulePanel({ owner, gateway, refresh, clock, rules = RULES_V1, parties, onOpenRoles, onOpenBattlePlan, onOpenPotions, onWatchDeep,
  deepRequest = 0, raids, onWatchRaid, onOpenHome, raidRequest = 0, rotations, onTournaments, onOpenFriends, goRequest = null }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; clock: DisplayClock;
  parties?: ScheduleParties;
  onOpenRoles?(opener: HTMLElement): void;
  /** Opens Friends (the Parties section's Find a friend). */
  onOpenFriends?(): void;
  onOpenBattlePlan?(): void;
  /** Opens My gladiator on its Potions section (the Requirements section's link). */
  onOpenPotions?(): void;
  onWatchDeep?: (id: string) => void;
  onTournaments?: () => void;
  rotations?: { read: ScheduleRotationsRead | null; refresh(minimumVersion?: number): Promise<ScheduleRotationsRead | null>;
    /** False only while the calendar's first read is still on its way (not when it failed, or when there is no calendar). */
    settled?: boolean };
  deepRequest?: number;
  /** Activities' Go: opens that part's picker on the card, once per id. It never saves. */
  goRequest?: ScheduleGoRequest | null;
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
  /** 2.0.4 part 3: the activity picker open on a Regular schedule part (rules v4), and where the focus goes back to. */
  const [picker, setPicker] = useState<Picker | null>(null);
  /** The section shown (rules v4); null until the rotation read decides the opening one (the plan in use). */
  const [section, setSection] = useState<SectionId | null>(null);
  const showPlan = useCallback((tab: PlanTab) => setSection(tab), []);
  const [deep, setDeep] = useState(deepRequest > 0);
  /** 2.0.4 part 3 (design Decision 7): the depth and difficulty The Deep's schedule opens with (the card's, from Plan The Deep). */
  const [deepStart, setDeepStart] = useState<{ depth: DeepDepth; hard: boolean }>({ depth: 15, hard: false });
  /** The control the focus goes back to when The Deep's schedule closes (the opener of the picker it came from). */
  const deepReturn = useRef('schedule-afternoon');
  const [preparationOpen, setPreparationOpen] = useState(false);
  const [raidPage, setRaidPage] = useState<RaidPage | null>(raidRequest > 0 ? { tab: 'quest', panel: 'list' } : null);
  useEffect(() => {
    if (!deepRequest) return;
    setPicker(null); setSection('regular'); setDeepStart({ depth: 15, hard: false }); deepReturn.current = 'schedule-afternoon'; setDeep(true); setRaidPage(null);
  }, [deepRequest]);
  useEffect(() => { if (raidRequest) { setDeep(false); setPicker(null); setRaidPage({ tab: 'quest', panel: 'list' }); } }, [raidRequest]);
  /** The Deep's weekly read for the picker's Deep card (a stable function: the picker reads when it opens on the next afternoon). */
  const deepRead = useMemo(() => gateway.deep ? () => gateway.deep!() : undefined, [gateway]);
  /** 2.0.6 Task 22: The Deep's booking, read when the Schedule opens (level 15 and up) and after any booking or leaving. */
  const bookedDeep = useBookedDeep(deepRead, rules.version === 'v4' && owner.progression.level >= 15);
  /** The status line after a booked trip is left (and which trip that was), and the part whose Edit button gets the focus once its card is open again. */
  const [leftNote, setLeftNote] = useState<{ text: string; left: string } | null>(null);
  const [focusEdit, setFocusEdit] = useState<Phase | null>(null);
  const panelId = useId(), outcomeId = `${panelId}-outcome`, noteId = `${panelId}-note`, warningId = `${panelId}-training-limit`;
  /** The shared clock's time to the minute, the "now" every time on this panel is shown against. */
  const nowMs = useMinuteNow(clock);
  const clockMode = useClockMode();
  // A save sent by keyboard whose button lost the focus gives it to the outcome, never to <body>; a pointer save moves
  // nothing (Task 23.5, `useOutcomeFocus`).
  const { outcome, begin, end, target } = useOutcomeFocus(busy);
  /** The slot the shared clock is in; the estimates and the running part depend on nothing else. Null until mounted. */
  const [slot, setSlot] = useState<number | null>(null);
  const [hardModeRead, setHardModeRead] = useState<{ gladiatorId: string; value: HardModeState | 'failed' } | null>(null);
  const ownHardMode = hardModeRead?.gladiatorId === owner.gladiatorId ? hardModeRead.value : null;
  const hardMode = ownHardMode === 'failed' ? null : ownHardMode;
  /** The hard-mode read failed before it ever answered: the picker's dungeon cards say Hard is locked (Normal still schedules). */
  const hardModeFailed = ownHardMode === 'failed';
  const sending = useRef(false), mounted = useRef(false);
  const attempt = useRef<Edit | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const draftVersion = useRef(owner.scheduleVersion);
  /** The saved day the draft was taken from (a new version while the picker is open is rebased onto it, `rebase`). */
  const draftBase = useRef(owner.schedule);
  /** The Rotation panel's tab guard (busy, the level 5 lock), which the section tabs go through. */
  const navigation = useRef<((tab: PlanTab | null) => boolean) | null>(null);
  /** The picker's opening (its key: a new opening starts a new picker, a phase switch does not), the body's scroll, the focus after. */
  const opening = useRef(0);
  const pickerScroll = useRef<number | null>(null);
  const focusOnLeave = useRef<string | null>(null);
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
    }, () => {
      // Legacy transport can still schedule Normal; the picker's cards say Hard is locked until a read answers.
      if (current) setHardModeRead(prior => prior?.gladiatorId === owner.gladiatorId && prior.value !== 'failed' ? prior : { gladiatorId: owner.gladiatorId, value: 'failed' });
    });
    return () => { current = false; };
  }, [gateway, owner.gladiatorId, owner.processedSlotIndex, slot, rules.version]);
  useEffect(() => {
    if (draftVersion.current !== owner.scheduleVersion) {
      draftVersion.current = owner.scheduleVersion; attempt.current = null;
      // 2.0.4 part 3: while the picker shows a card for this draft, a new saved version keeps the parts the player changed.
      const base = draftBase.current;
      if (picker) setDraft(current => rebase(current, base, owner.schedule));
      else setDraft(owner.schedule);
      draftBase.current = owner.schedule;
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
    attempt.current = null; setDraft({ ...draft, [phase]: choice }); setError(''); setMessage(null); setRefused(false); setLeftNote(null);
  }
  function changeDifficulty(phase: Phase, choice: Extract<ActivityChoice, { kind: 'dungeon' }>, hard: boolean) {
    const { difficulty: _difficulty, ...normal } = choice;
    edit(phase, hard ? { ...normal, difficulty: 'hard' } : normal);
  }
  // After a booked trip is left, the focus goes to the part's Edit once its card is open again (the card unlocks when the reads are back).
  useEffect(() => {
    if (!focusEdit) return;
    const edit = document.getElementById(`schedule-${focusEdit}`);
    if (edit && !edit.closest('[data-locked-slot]')) { edit.focus({ preventScroll: true }); setFocusEdit(null); }
  });
  /**
   * 2.0.4 part 3 (design Decisions 5 and 7): Edit opens the picker on its part, over the slot list (whose scroll is kept for the return);
   * the picker applies exactly the card on screen with its modes (so not `choose`, which keeps an earlier mode of the same dungeon).
   */
  function openPicker(plan: PickerPlan, phase: Phase, start: Picker['start'] = { key: null, big: false }, returnTo = `schedule-${phase}`) {
    pickerScroll.current = scrollParent(document.getElementById(returnTo))?.scrollTop ?? null;
    opening.current += 1;
    setFocusEdit(null);
    setSection(current => current ?? 'regular');
    setPicker({ plan, phase, start, returnTo });
  }
  /** Leaves the picker: the slot list comes back at its scroll, and the focus goes to the part's Edit (`returnTo`). */
  function leavePicker() {
    if (!picker) return;
    focusOnLeave.current = picker.returnTo;
    setPicker(null);
  }
  useLayoutEffect(() => {
    if (picker || focusOnLeave.current === null) return;
    const target = document.getElementById(focusOnLeave.current);
    focusOnLeave.current = null;
    const scroller = scrollParent(target);
    if (scroller && pickerScroll.current !== null) scroller.scrollTop = pickerScroll.current;
    pickerScroll.current = null;
    // Always: Back to schedule leaves the focus on the header's button, which becomes × again.
    target?.focus({ preventScroll: true });
  }, [picker]);
  /**
   * 2.0.4 part 3 (design Decision 7): what a card's button does. Plan The Deep opens The Deep's schedule at the card's depth and
   * difficulty (a booked Deep's View booking, on its booking); the raids open their own page (`raidRoute`), whose Back returns to the
   * picker's opener; a next-afternoon dungeon's Choose party opens the party picker for the card's dungeon and modes, and the focus comes
   * back to the button.
   */
  function applyCard(apply: PickerApply, opener: HTMLElement) {
    if (!picker) return;
    const { phase, returnTo } = picker;
    const key = apply.card.key;
    if (key === 'deep' && (apply.kind === 'plan-deep' || apply.kind === 'view-booking')) {
      setDeepStart({ depth: apply.mode.depth, hard: apply.kind === 'plan-deep' && apply.mode.hard });
      deepReturn.current = returnTo;
      setDeep(true); leavePicker(); return;
    }
    const route = raidRoute(apply);
    if (route) { setDeep(false); setPicker(null); setRaidPage({ ...route, openerId: returnTo }); return; }
    const choice = apply.choice;
    if (apply.kind === 'choose-party' && choice?.kind === 'dungeon') {
      parties?.open(pickEntry(choice, nextAfternoonSlot ?? parties.read.slotIndex), opener);
      return;
    }
    if (apply.kind !== 'use' || !choice) return;
    if (lockedPart(phase) && !pickerSeen.current?.held) { leaveForLocked(phase); return; }
    edit(phase, choice);
    if (phase === 'afternoon') setDeep(false);
    leavePicker();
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
  /** The next afternoon's slot by the clock (the one the Regular afternoon's picker and its bookings are for); null until mounted. */
  const nextAfternoonSlot = slot === null ? null : Math.floor(nextPhaseStart('afternoon', slotStart) / SLOT_MS);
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
  const pickerPhase = picker?.phase ?? null;
  /** The picker's forecast (design Decision 8): the draft day with the picker's part replaced by a card's choice. */
  const regularForecast = useMemo(() => pickerPhase === null ? null : (choice: ActivityChoice) => partVerdicts({
    nowMs: slot === null ? Number.NaN : slotStart, owner, day: { ...draft, [pickerPhase]: choice }, costs, rules, tournamentOptIn: owner.tournamentOptIn,
    potions: autoPotionsOf(owner) })[pickerPhase], [pickerPhase, slot, slotStart, owner, draft, costs, rules]);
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
  const modern = rules.version === 'v4';
  const raidBooking = raids?.read?.booking ?? null;
  /**
   * 2.0.6 Task 22 (spec goal 18): the trip that holds the next afternoon (a raid claim, then a party, then The Deep). It locks the Regular
   * tab's part when the Regular schedule is what it replaces; under a rotation or a day plan the trip shows as a box above the usual card.
   */
  const trip = modern && nextAfternoonSlot !== null ? bookedTrip({ slotIndex: nextAfternoonSlot, party: parties?.read.party ?? null, raidBooking,
    deep: bookedDeep.booking, ownId: owner.gladiatorId, level }) : null;
  // Never on a guess: while the calendar's first read is on its way the plan is unknown and the card stays open (the trip box shows above it).
  const tripLocks = !!trip && usualPlan(rotations?.read ?? null, trip.slotIndex, !!rotations && rotations.settled === false) === 'regular';
  /** Ironwake Redoubt takes the evening as well. */
  const lockedPart = (phase: Phase) => tripLocks && (phase === 'afternoon' || (phase === 'evening' && !!trip?.bothSlots));
  /** "Your usual afternoon is back." holds only until another trip takes the afternoon. */
  const heldBy = trip ? tripKey(trip) : null;
  useEffect(() => setLeftNote(current => {
    const left = current && leftAfter(current.left, heldBy);
    return !current || left === null ? null : left === current.left ? current : { ...current, left };
  }), [heldBy, leftNote]);
  /**
   * 2.0.6 final wave: a booking can take the part the picker is open on. A party (made from the picker's own Choose party, or one that arrives
   * with a read) closes the picker, so the player sees the locked card; a raid or The Deep booked elsewhere shows on the picker's own cards, and
   * "Use" then goes to the locked card (`applyCard`): it never changes the plan under a booking without the question. `held` is a lock that was
   * there when the picker opened and still is: Leave and change opens the picker although a read that failed still shows the old trip.
   */
  const pickerLocked = !!picker && lockedPart(picker.phase);
  const pickerSeen = useRef<{ opening: number; phase: Phase; held: boolean } | null>(null);
  const showLocked = useRef<{ phase: Phase; focus: boolean } | null>(null);
  /** Leaves the picker for the locked card. The focus goes to it, unless the player is in a window over the Schedule (the party window), which gives it back when it closes. */
  function leaveForLocked(phase: Phase) {
    const at = document.activeElement;
    showLocked.current = { phase, focus: !at || at === document.body || !!at.closest('[data-menu-surface="schedule"]') };
    setPicker(null);
  }
  useLayoutEffect(() => {
    const seen = pickerSeen.current, same = !!picker && seen?.opening === opening.current && seen.phase === picker.phase;
    const held = pickerLocked && (!same || seen.held);
    pickerSeen.current = picker && { opening: opening.current, phase: picker.phase, held };
    if (picker && pickerLocked && !held && trip?.kind === 'party') leaveForLocked(picker.phase);
  }, [picker, pickerLocked, trip?.kind]);
  useLayoutEffect(() => {
    if (picker || !showLocked.current) return;
    const { phase, focus } = showLocked.current;
    showLocked.current = null; pickerScroll.current = null;
    const control = document.getElementById(`schedule-${phase}`);
    control?.closest('[data-slot]')?.scrollIntoView({ block: 'nearest' });
    if (focus) control?.focus({ preventScroll: true });
  }, [picker]);
  const tripWhen = trip && slot !== null ? tripTime({ slotIndex: trip.slotIndex, currentSlot: slot, nowMs, clock: clockMode }) : null;
  async function reloadBooking() {
    // The party window's own refresh (parties, raids and the calendar), the owner and The Deep's own read: all in before the caller goes on.
    await Promise.allSettled([bookedDeep.reload(), refresh(), parties ? parties.refresh() : Promise.all([raids?.refresh(), rotations?.refresh()])]);
  }
  const leaving = useLeaveBooking({ gateway, ownId: owner.gladiatorId, reload: reloadBooking, refreshParties: parties?.refresh });
  /** Asks before the booked trip is left, from a control (`opener`); `done` runs once it is left. */
  function askFirst(then: 'change' | 'leave', opener: HTMLElement | null, done: () => void, fallbackId?: string) {
    if (!trip || !tripWhen) { done(); return; }
    leaving.ask({ trip, time: tripWhen, then, opener, fallbackId, done });
  }
  const activeControl = () => document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  /** Opens the Regular picker on a part; a part the booking has locked asks first and opens once the trip is left. */
  function openPart(phase: Phase, start?: Picker['start'], returnTo?: string, opener?: HTMLElement | null) {
    const open = () => openPicker('regular', phase, start, returnTo);
    if (lockedPart(phase)) askFirst('change', opener ?? activeControl(), open, `schedule-${phase}`); else open();
  }
  const leftTrip = (phase: Phase) => () => { if (trip) { setLeftNote({ text: leaveDoneText(trip), left: tripKey(trip) }); setFocusEdit(phase); } };
  /** View party, or View booking: the party window, the raid's page or The Deep's own schedule. */
  function viewTrip(opener: HTMLElement) {
    if (!trip) return;
    const party = parties?.read.party;
    if (trip.kind === 'party' && party && parties) { parties.open(rosterEntry(party), opener); return; }
    if (trip.kind === 'deep' && bookedDeep.booking) {
      setDeepStart({ depth: bookedDeep.booking.depth, hard: bookedDeep.booking.difficulty === 'hard' }); deepReturn.current = bookedViewId('afternoon');
      setPicker(null); setDeep(true); return;
    }
    if (trip.kind !== 'deep') setRaidPage({ tab: trip.content === 'ironwake-redoubt' ? 'raids' : 'dungeon', panel: 'schedule', openerId: bookedViewId('afternoon') });
  }
  // 2.0.9: Activities' Go. A plan's activity opens in the plan the Schedule opens by default: with the rotation on, the Rotation tab's
  // picker (`RotationsPanel`); otherwise, and for a booking, the Regular picker, which asks first when a booking holds the part.
  const [rotationGo, setRotationGo] = useState<ScheduleGoRequest | null>(null);
  const handledGo = useRef(0);
  const [goOverdue, setGoOverdue] = useState(0);
  useEffect(() => {
    if (!goRequest) return;
    const timer = window.setTimeout(() => setGoOverdue(goRequest.id), GO_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [goRequest?.id]);
  useEffect(() => {
    if (!goRequest || handledGo.current === goRequest.id) return;
    const { id, phase, key } = goRequest;
    // A picker the player opened while Go waited is theirs: the request is dropped.
    if (picker) { handledGo.current = id; return; }
    if (slot === null || rotations?.settled === false) return;
    const calendar = rotations?.read?.available ? rotations.read : null;
    const rotationOn = !!calendar?.unlocked && !!calendar.active && !BOOKINGS.has(key);
    // Only the afternoon and the evening can be locked, and only the Regular schedule is.
    const known = bookedDeep.settled && (!raids || !!raids.read || raids.failed) && (!(hasV2Economy(rules) && gateway.dungeonParties) || !!parties);
    if (!rotationOn && phase !== 'morning' && !known && goOverdue !== id) return;
    handledGo.current = id;
    setDeep(false); setRaidPage(null); setLeftNote(null);
    if (rotationOn) { setSection('rotation'); setRotationGo(goRequest); return; }
    setSection('regular');
    openPart(phase, { key, big: true });
  });
  const partyRows = (usualLocked = false) => {
    if (!parties) return null;
    const { read, open } = parties;
    const openButton = (label: string, entry: Parameters<ScheduleParties['open']>[0]) => <button type="button" className={partyStyles.primary} data-party-trigger=""
      onClick={event => open(entry, event.currentTarget)}>{label}</button>;
    const scheduled = read.party ?? read.departure;
    const pick = !usualLocked && draft.afternoon.kind === 'dungeon' && !read.party ? draft.afternoon : null;
    // A booked party shows as the trip box on the card, with its own View party (so does a raid party's afternoon).
    const bookedRaid = !!scheduled && raidSite(scheduled.dungeonId) && !!raids?.read?.booking;
    const boxed = bookedRaid || (!!read.party && trip?.kind === 'party');
    return <>
      {scheduled && !boxed && <div className={partyStyles.entry}>
        <div><strong>Party</strong><small>{dungeonName(scheduled.dungeonId)}{scheduled.difficulty === 'hard' && ' · Hard'} · {afternoonText(scheduled.slotIndex, nowMs, clockMode)}</small></div>
        {openButton(scheduled.dungeonId === 'ironwake-redoubt' ? 'Raid party' : 'Dungeon party', rosterEntry(scheduled))}
      </div>}
      {pick && <div className={partyStyles.entry}>
        <div><strong>Party</strong><small>Auto grouping{pick.difficulty === 'hard' && ' · Hard'}</small></div>
        {openButton('Choose party', pickEntry(pick, read.slotIndex))}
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
  /** The Deep's own schedule, inside the afternoon card (a booked Deep's View booking, or Plan The Deep). */
  const deepView = showingDeep ? <DeepSchedule owner={owner} gateway={gateway} partySlot={parties?.read.party?.slotIndex}
    clock={clockMode} nowMs={nowMs} slot={slot} hardMode={hardMode} initialDepth={deepStart.depth} initialHard={deepStart.hard}
    refresh={async () => { await Promise.all([bookedDeep.reload(), refresh(), rotations?.refresh()]); }}
    onBack={() => {
      (document.getElementById(deepReturn.current) ?? document.getElementById('schedule-afternoon'))?.focus({ preventScroll: true });
      setDeep(false);
    }}
    onWatch={onWatchDeep} preparation={preparation} /> : null;
  const raidView = raidPage && raids && onWatchRaid ? <RaidSchedule state={raids} initial={raidPage.tab}
    initialPanel={raidPage.panel} level={level} clock={clockMode} now={nowMs}
    parties={parties} gateway={gateway} refreshOwner={refresh} refreshCalendar={rotations?.refresh} onWatch={onWatchRaid} onHome={onOpenHome}
    onBack={() => {
      setRaidPage(null);
      requestAnimationFrame(() => {
        const opener = document.getElementById(raidPage.openerId ?? 'schedule-afternoon');
        (opener ?? document.getElementById(raidPage.dateId ?? 'schedule-afternoon'))?.focus({ preventScroll: true });
      });
    }} /> : null;
  /** The bookings the afternoon offers (the picker's booking cards and the Book next afternoon row). */
  const offered = { deep: !!gateway.deep, raids: !!raids && !!onWatchRaid };
  /**
   * 2.0.4 part 3 (design Decision 4): a Book next afternoon link opens the afternoon's picker on its card, big, and the focus comes back
   * to the link; View booking opens the booked raid's schedule.
   */
  function openBooking(key: BookNextKey) {
    if (busy) return;
    if (key !== 'view') { openPart('afternoon', { key, big: true }, bookNextId(key), document.getElementById(bookNextId(key))); return; }
    if (raidBooking) setRaidPage({ tab: raidBooking.content === 'ironwake-redoubt' ? 'raids' : 'dungeon', panel: 'schedule', openerId: bookNextId('view') });
  }
  /** A part's picture: its choice's card (2.0.4 part 3, rules v4 only); a choice with no card (an older save) shows its key, as missing art. */
  const slotPicture = (choice: ActivityChoice) => {
    const key = choiceCard(choice), card = activityCards(rules).find(candidate => candidate.key === key);
    return card ? pictureKey(card, deepTileDepth(level, null)) : key;
  };
  const daily = <div className="planning-form">
    {/* Under rules v4 the section tabs' heading names the section. */}
    {!modern && <h2>Regular schedule</h2>}
    <p className="muted">Edits apply to the next occurrence that has not started. Your current activity continues.</p>
    {running && <p role="note" className="schedule-running">{hardRested ? HARD_REST_NOTICE
      : truth ? truth.notice : runningNotice(running, nextPhaseStart(running.phase, slotStart), nowMs, clockMode)}</p>}
    <div className="schedule-grid" data-cards={modern ? '' : undefined}>{PHASES.map((phase, index) => {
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
      const truthBlock = isRunning && truth ? <div className="running-truth" data-testid="running-truth">
        <p className="running-what">{truth.lines.what}<span className="running-instead">{truth.lines.instead}</span></p>
        <p className="running-planned">{truth.lines.planned}</p>
      </div> : null;
      // 2.0.6 Task 22: a part the booking has locked is the booked card (the trip, the usual plan in gray), not an editable one.
      if (lockedPart(phase) && trip && tripWhen) return <LockedSlot key={phase} index={index} phase={phase as 'afternoon' | 'evening'} running={isRunning} trip={trip}
        when={afternoonText(trip.slotIndex, nowMs, clockMode)} usual={{ name: choiceLabel(picked), pictureKey: slotPicture(picked) }}
        onView={viewTrip} onExit={opener => askFirst('leave', opener, leftTrip(phase), `schedule-${phase}`)} onChange={opener => openPart(phase, undefined, undefined, opener)}
        above={truthBlock}>{phase === 'afternoon' && <>{deepView}{partyRows(true)}</>}</LockedSlot>;
      const challenge = modern && !showingDeep && picked.kind === 'dungeon' && (destination(picked)?.requiredLevel ?? 0) > 12;
      const hard = picked.kind === 'dungeon' && picked.difficulty === 'hard';
      const saved = owner.schedule[phase];
      const savedHard = picked.kind === 'dungeon' && saved.kind === 'dungeon' && saved.dungeonId === picked.dungeonId && saved.difficulty === 'hard';
      const described = [arena ? arenaLine : '', dungeon ? dungeonLine : '', advice ? adviceLine : '', hintLine, mark ? markLine : '', marked && outcomeShown ? outcomeShown : ''].filter(Boolean).join(' ');
      const xpHint = modern ? expeditionXpHint(picked, rules) : null;
      return <article className={`schedule-slot slot-${index}`} key={phase} data-slot={phase} data-running={isRunning ? '' : undefined}>
        <div className="slot-head"><h3>{phase}</h3>{isRunning && <span className="running-badge">Running now</span>}</div>
        {truthBlock}
        {/* 2.0.4 part 3 (design Decision 4): under rules v4 the part shows its activity's picture and name, and Edit opens the picker
            (the old opener's id, for the focus to come back to; its name says the part). */}
        {modern && phase === 'afternoon' && trip && <TripBox trip={trip} when={afternoonText(trip.slotIndex, nowMs, clockMode)} onView={viewTrip}
          onExit={trip.exit ? opener => askFirst('leave', opener, leftTrip(phase), `schedule-${phase}`) : undefined} />}
        {modern ? <div className="slot-pick">
          <span className="slot-picture"><ActivityPicture pictureKey={slotPicture(picked)} locked={false} size="tile" /></span>
          <p className="slot-choice"><span>{phase} activity</span><strong>{choiceLabel(picked)}</strong></p>
          <button type="button" id={`schedule-${phase}`} className="outline-button" aria-label={`Edit ${PHASE_NAME[phase]} activity`} disabled={busy}
            aria-invalid={marked || undefined} aria-describedby={described} onClick={() => openPicker('regular', phase)}>Edit</button>
        </div> : <label htmlFor={`schedule-${phase}`}>{phase} activity</label>}
        {!modern && <select id={`schedule-${phase}`} value={choiceKey(picked)} disabled={busy} onChange={event => {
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
        {phase === 'afternoon' && deepView}
        {mark?.tone === 'warn' && <p id={markLine} className="slot-warn" data-testid={`stamina-mark-${phase}`}>{mark.text}<small>{mark.hint}</small></p>}
        {mark?.tone === 'quiet' && <p id={markLine} className={mark.hint ? 'slot-after slot-drink' : 'slot-after'} data-testid={`stamina-mark-${phase}`}>{mark.text}{mark.hint && <small>{mark.hint}</small>}</p>}
        {phase === 'afternoon' && partyRows()}
        {modern && phase === 'evening' && raids?.read?.booking?.content === 'ironwake-redoubt' &&
          <p className="slot-note">Takes your afternoon and evening. Uses stamina once.</p>}
        {estimate(phase)}
      </article>;
    })}</div>
    {modern && <BookNextAfternoon level={level} offered={offered} onOpen={openBooking}
      booked={raidBooking && !tripLocks ? { title: raidName(raidBooking.content), time: slotTimeText(raidBooking.slotIndex * SLOT_MS, nowMs, clockMode) } : null} />}
    {dirty && <p className="schedule-unsaved">Unsaved changes: {changed.join(', ')}.</p>}
    {message && <p ref={outcome} id={outcomeId} role="status" className="schedule-saved" tabIndex={-1} {...target}>{savedSummary(message.value, message.day, nowMs, clockMode)}</p>}
    {error && <p ref={outcome} id={outcomeId} role="alert" className="form-error" tabIndex={-1} {...target}>{error}</p>}
    {leftNote && <p role="status" className="schedule-saved" data-testid="left-note">{leftNote.text}</p>}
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
  const read = rotations?.read?.available ? rotations.read : null;
  // The opening section, once the rotation read says which plan is in use (a choice of the player's is never replaced).
  if (section === null && read) setSection(read.unlocked && read.active && deepRequest === 0 ? 'rotation' : 'regular');
  const sections = SCHEDULE_SECTIONS.filter(entry => entry.id === 'regular' || (entry.id === 'requirements' ? modern
    : entry.id === 'parties' ? modern && !!parties : read !== null))
    .map(entry => {
      const plan = planTab(entry.id as SectionId);
      const mark = read && plan ? planMark(plan, read, rules, clockMode) : null;
      return mark ? { ...entry, mark } : entry;
    });
  const shown: SectionId = sections.some(entry => entry.id === section) ? section as SectionId : 'regular';
  const go = (index: number) => {
    const id = sections[index]?.id as SectionId | undefined;
    if (!id || id === shown) return;
    if (navigation.current && !navigation.current(planTab(id))) return;
    setDeep(false); setSection(id);
  };
  const strip = modern || read ? <SectionStrip sections={sections} index={sections.findIndex(entry => entry.id === shown)} onGo={go} /> : null;
  /** The Regular schedule's part, as the picker shows it: the status line's slot ("Afternoon · 4:20 AM · Regular schedule"). */
  const regularSlot = (phase: Phase) => [PHASE_NAME[phase], slot === null ? '' : timeOfDay(nextPhaseStart(phase, slotStart), clockMode), 'Regular schedule']
    .filter(Boolean).join(' · ');
  const regularPicker = picker && <SchedulePicker key={opening.current} plan={picker.plan} source="Regular" phase={picker.phase}
    phases={PICKER_PHASES} onPhase={phase => {
      const switchTo = () => setPicker(current => current && { ...current, phase, returnTo: `schedule-${phase}` });
      if (lockedPart(phase)) askFirst('change', activeControl(), switchTo, `schedule-${picker.phase}`); else switchTo();
    }}
    owner={owner} rules={rules} clock={clockMode} current={draft[picker.phase]}
    booked={picker.phase === 'afternoon' && raidBooking ? raidBooking.content : null}
    nextAfternoon={picker.phase === 'afternoon'} bookings={offered} deepRead={deepRead} raids={raids?.read ?? null} partyRoute={!!parties}
    hardMode={hardMode} hardModeFailed={hardModeFailed}
    bonusUsed={slot !== null && !!hardMode && utcWeekStartMs(nextPhaseStart(picker.phase, slotStart)) === hardMode.dungeonBonusWeekStartMs}
    forecast={regularForecast} slot={regularSlot(picker.phase)} retrying={() => false} clearLabel={null} closed={null}
    raidEnd={slot === null ? null : timeOfDay(nextPhaseStart('afternoon', slotStart) + 2 * SLOT_MS, clockMode)}
    preparationOpen={preparationOpen} onPreparation={() => setPreparationOpen(value => !value)} onOpenBattlePlan={onOpenBattlePlan}
    start={picker.start} onApply={applyCard} onLeave={leavePicker} />;
  const requirements = <RequirementsSection onOpenRoles={onOpenRoles} onOpenBattlePlan={onOpenBattlePlan} onOpenPotions={onOpenPotions}
    onOpenHome={onOpenHome} onTournaments={onTournaments} />;
  /** 2.0.4 part 3 (design Decision 4): the Parties section, from the party read, the raid booking and the existing openers. */
  const partiesSection = () => {
    if (!parties) return null;
    const { read: partyRead, open } = parties;
    // The next afternoon's choice: the calendar's (a rotation or a day plan) when the rotation read has it, else the Regular schedule's.
    const calendarChoice = read?.days.flatMap(day => day.slots).find(entry => entry.slotIndex === partyRead.slotIndex)?.choice;
    const choice = calendarChoice ?? owner.schedule.afternoon;
    const dungeon = choice.kind === 'dungeon' ? choice : null;
    return <PartiesSection next={afternoonText(partyRead.slotIndex, nowMs, clockMode)} party={partyRead.party} booking={raidBooking}
      inviteTime={slotIndex => slotTimeText(slotIndex * SLOT_MS, nowMs, clockMode)}
      invites={partyRead.invites} afternoonDungeon={dungeon && { id: dungeon.dungeonId, name: dungeonName(dungeon.dungeonId) }}
      onViewParty={opener => { if (partyRead.party) open(rosterEntry(partyRead.party), opener); }}
      onViewBooking={() => { if (raidBooking) setRaidPage({ tab: raidBooking.content === 'ironwake-redoubt' ? 'raids' : 'dungeon', panel: 'schedule', openerId: PARTIES_PRIMARY_ID }); }}
      onChooseParty={opener => { if (dungeon) open(pickEntry(dungeon, partyRead.slotIndex), opener); }}
      onBrowse={() => {
        if (navigation.current && !navigation.current('regular')) return;
        setDeep(false); setSection('regular'); openPart('afternoon');
      }}
      onFindFriend={onOpenFriends} onChangeRole={onOpenRoles} onInvite={(invite, opener) => open({ kind: 'invite', invite }, opener)} />;
  };
  const content = shown === 'requirements' ? requirements : shown === 'parties' ? partiesSection() : regularPicker || daily;
  /** 2.0.6 Task 23: the booked trip as Day plans and the Rotation tab show it (the Schedule's own trip, no second read). */
  const calendarTrip = trip && tripWhen ? { trip, when: afternoonText(trip.slotIndex, nowMs, clockMode), view: viewTrip,
    leave: (opener: HTMLElement, done: () => void, fallbackId: string) => askFirst('leave', opener, done, fallbackId) } : undefined;
  // The question is shown here, once, on every tab and page (the Regular tab alone hands `RotationsPanel` its children).
  const withQuestion = (view: ReactNode) => <>{view}{leaving.dialog}</>;
  if (!read || !rotations) return withQuestion(raidView ?? (modern ? <>{!picker && strip}{content}</> : daily));
  return withQuestion(<RotationsPanel read={read} refreshCalendar={rotations.refresh} refreshOwner={refresh} owner={owner} gateway={gateway}
    rules={rules} clock={clockMode} nowMs={nowMs} slot={slot} costs={costs} parties={parties} deepRequest={deepRequest}
    onWatchDeep={onWatchDeep} onTournaments={onTournaments} hardMode={hardMode} hardModeFailed={hardModeFailed} onOpenBattlePlan={onOpenBattlePlan}
    raidView={raidView} tab={picker || shown === 'requirements' ? null : planTab(shown)} onTab={showPlan} navigation={navigation}
    strip={picker ? null : strip}
    deepRead={deepRead} reloadDeep={bookedDeep.reload} partyRoute={!!parties} calendarTrip={calendarTrip} goRequest={rotationGo}
    raidManagement={raids && onWatchRaid ? { read: raids.read, booking: raids.read?.booking ?? null, activeActivityId: raids.read?.activeActivityId ?? null,
      open: (content, openerId, dateId, route) => setRaidPage({ tab: route?.tab ?? (content === 'ironwake-redoubt' ? 'raids' : 'dungeon'),
        panel: route?.panel ?? 'schedule', openerId, dateId }),
      watch: onWatchRaid } : undefined}>{content}</RotationsPanel>);
}
