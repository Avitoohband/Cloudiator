'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type ReactNode } from 'react';
import type { ActivityChoice, DeepDepth, Phase, Schedule } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { DeepRead, OwnerState } from '@contracts/reads';
import type { RaidBooking, RaidContent, RaidOwnerRead } from '@contracts/raids';
import type { RotationCalendarDay, RotationCommand, RotationDays, RotationMutationValue, RotationSlot, RotationSlotChoice, ScheduleRotationsRead } from '@contracts/rotations';
import { nextPhaseStart } from '@domain/clock';
import { CATALOG_V2, isNewDungeonId } from '@domain/catalog-v2';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { ClockMode } from '../../lib/clock-setting';
import { dateText, timeOfDay } from '../../lib/time-format';
import type { ScheduleParties } from '../dungeon/DungeonPartyPanel';
import { PanelFooter } from '../paging/PanelFooter';
import { focusLost, useOutcomeFocus } from '../shell/focus-lost';
import { raidCost, raidName } from '../raids/raid-state';
import { calendarChoiceAvailable, forecastCalendar, type ActivityCosts, type PartVerdict } from './rest-stamina';
import { PHASES, choiceHint, choiceKey, choiceLabel, choicesFor, destination, expeditionXpHint, lockedChoices, optionLabel, scheduleRefusal } from './schedule-text';
import { restedResultText, slotMark } from './stamina-text';
import { trainingRoom } from './training-cap';
import { BookNextAfternoon, bookNextId, type BookNextKey } from './BookNextAfternoon';
import { raidRoute, type RaidRoute } from './booking-routes';
import { DeepSchedule } from './DeepSchedule';
import { utcWeekStartMs } from './deep-schedule-state';
import { HARD_CHALLENGE_HINT, HARD_DUNGEON_LOCK, HardDifficulty, HardDungeonDetails } from './HardDifficulty';
import { PvePreparation } from './PvePreparation';
import type { PickerApply } from './cards/ActivityPicker';
import type { CardKey } from './cards/activity-cards';
import { SLOT_CLOSED, SchedulePicker, scrollParent } from './SchedulePicker';
import { aboutText, backOnBase, clearLabel, keepAfterSave, planOfDay, planState, sourceText, templateOf, undoIntent, type PlanName } from './schedule-switch';
import { leaveDoneText, leftAfter, tripKey } from './booked-afternoon';
import { TripBox } from './BookedSlot';
import { BookedBadge, BookedPicture, ExitButton, lockedCard, partOfTrip, type BookedCalendar } from './BookedCalendar';
import styles from './RotationsPanel.module.css';

/** The server's refusal of a rotation command below level 5 (the tabs themselves explain the lock first). */
const LOCKED = 'Rotations and day plans unlock at level 5.';
const ROTATION_CONFLICT = 'Your rotation changed. Review the latest plan and try again.';
const SLOT_CONFLICT = 'This day plan changed. Review the latest plan and try again.';
const UNAVAILABLE = 'This activity is unavailable. Your gladiator will rest instead.';
/** A rotation saved while it is not in use, whose following command (that keeps it not in use) failed. */
const KEPT_START = 'Your rotation is saved, and it starts the next game morning. To stay on the Regular schedule, press Keep Regular schedule.';
/** A rotation saved while a switch to the Regular schedule waited, whose following command (that keeps the switch) failed. */
const KEPT_SWITCH = 'Your rotation is saved, and it stays in use. To use the Regular schedule, open its tab and press Use Regular schedule.';
const RETRYABLE = ['unavailable', 'processing', 'rate-limited'];
const PHASE_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' } as const;
const PILL = { in: 'In use', off: 'Not in use', next: 'Next' } as const;
/** What a locked tab says when tapped below level 5. */
const LOCK_NOTE = {
  rotation: <><b>Rotation</b> unlocks at level 5: plan 3 game days that repeat, for example an expedition one day and a dungeon the next.</>,
  days: <><b>Day plans</b> unlock at level 5: change one slot of a coming day without changing your plan.</>,
};
/** The plans the Schedule page's section tabs show (2.0.4 part 3: the tabs are `SchedulePanel`'s `SectionStrip`). */
export type PlanTab = 'regular' | 'rotation' | 'days';
type Tab = PlanTab;
type Keep = NonNullable<ReturnType<typeof keepAfterSave>>;
/** `keep`: the command sent after the save so that the plan in use stays the same (see `keepAfterSave`). */
type Draft = { days: RotationDays; version: number; effectiveSlot: number; editing: boolean; keep: Keep | null };
/**
 * `rotationDay`: the rotation day of the slot's game day (null on the Regular schedule), the plan a cleared change goes back to.
 * `start`: the card the v4 picker opens on, big (a Book next afternoon link's); otherwise it opens on the tiles.
 */
type Picker = { phase: Phase; choice: ActivityChoice; target: number; version: number; pinned: boolean; rotationDay: number | null;
  start?: { key: CardKey; big: true } };
/** "Use rotation" or "Use Regular schedule", asked first: the plan, and the version and next game morning it was asked at. */
type Confirm = { to: PlanName; version: number; effectiveSlot: number };
type Feedback = { text: string; error?: true; version?: number; retry?: RotationCommand;
  /** Which trip the line says was left (`leftAfter`): it goes once another trip, or the same one booked again, holds the afternoon. */
  left?: string };
type WithoutOperation<T> = T extends RotationCommand ? Omit<T, 'operationId'> : never;
type Unsent = WithoutOperation<RotationCommand>;
type RefreshCalendar = (minimumVersion?: number) => Promise<ScheduleRotationsRead | null>;

const repeated = (day: Schedule): RotationDays => [{ ...day }, { ...day }, { ...day }];
const calendarLabel = (offset: number) => offset === 0 ? 'Today' : offset === 1 ? 'Next game day' : `In ${offset} game days`;
const displayChoice = (choice: RotationSlotChoice) => choice.kind === 'raid' ? raidName(choice.content)
  : choice.kind === 'deep' ? `The Deep${choice.difficulty === 'hard' ? ' · Hard' : ''}` : choiceLabel(choice);
const booked = (slot: RotationSlot) => slot.source === 'party' || slot.source === 'deep' || slot.source === 'raid';

/** A plan tab's mark: In use, From (while it waits to take over the next game morning), or Level 5 while it is locked. */
export function planMark(name: PlanTab, read: ScheduleRotationsRead, rules: Rules, clock: ClockMode): { kind: 'in' | 'next' | 'lock'; text: string } | null {
  const plan = planState(read);
  if (name !== 'regular' && !read.unlocked) return { kind: 'lock', text: 'Level 5' };
  if (name === plan.inUse) return { kind: 'in', text: 'In use' };
  if (name === plan.next) return { kind: 'next', text: `From ${timeOfDay(read.nextMorningSlot * rules.clock.slotMs, clock)}` };
  return null;
}

function sameAction(previous: RotationCommand, next: Unsent): boolean {
  switch (next.kind) {
    case 'save-rotation': return previous.kind === next.kind && previous.days === next.days;
    case 'set-rotation-enabled': return previous.kind === next.kind && previous.intent === next.intent;
    case 'set-day-override': return previous.kind === next.kind && previous.slotIndex === next.slotIndex
      && (previous.choice ? choiceKey(previous.choice) : null) === (next.choice ? choiceKey(next.choice) : null);
  }
}

/** `locked`: a future booked slot (2.0.6 Task 23): gray, with the trip's picture (when the Schedule knows the trip) and name. */
function SlotCard({ phase, choice, tournament, source, children, action, locked }: {
  phase: Phase; choice: RotationSlotChoice | null; tournament?: boolean; source?: ReactNode; children?: ReactNode; action?: ReactNode;
  locked?: { pictureKey: string | null; name: string | null };
}) {
  const id = useId();
  return <article className={locked ? `${styles.card} ${lockedCard}` : styles.card} aria-labelledby={id} data-locked-slot={locked ? '' : undefined}>
    <h3 id={id}>{PHASE_LABEL[phase]}</h3>
    <div className={styles.choice}>{locked?.pictureKey && <BookedPicture pictureKey={locked.pictureKey} />}
      {tournament ? <strong>Tournament</strong> : choice && <><strong>{locked?.name ?? displayChoice(choice)}</strong>
      {(choice.kind === 'dungeon' && choice.dungeonMode === 'challenge' || choice.kind === 'raid' && choice.mode === 'challenge') && <small>Party challenge</small>}
      {choice.kind === 'raid' && choice.segment === 2 && <small>Evening continuation</small>}</>}{source}</div>
    {children && <div className={styles.details}>{children}</div>}
    {action && <div className={styles.actionRow}>{action}</div>}
  </article>;
}

function PickerChoices({ picker, level, rules, hardMode, bonusUsed, busy, change }: {
  picker: Picker; level: number; rules: Rules; hardMode: HardModeState | null; bonusUsed: boolean; busy: boolean;
  change(choice: ActivityChoice): void;
}) {
  const choices = [...choicesFor(picker.phase, level, rules).map(choice => ({ choice, locked: false })),
    ...lockedChoices(picker.phase, level, rules).map(choice => ({ choice, locked: true }))];
  choices.sort((left, right) => Number(left.choice.kind === 'dungeon') - Number(right.choice.kind === 'dungeon'));
  const current = picker.choice;
  const canChallenge = current.kind === 'dungeon' && isNewDungeonId(current.dungeonId) && level >= (destination(current)?.requiredLevel ?? Infinity);
  const hard = current.kind === 'dungeon' && current.difficulty === 'hard';
  return <>
    <div className={styles.choices}>{choices.map(({ choice, locked }) => {
      const sameDungeon = current.kind === 'dungeon' && choice.kind === 'dungeon' && current.dungeonId === choice.dungeonId;
      return <button key={choiceKey(choice)} type="button" disabled={locked}
        aria-pressed={sameDungeon || choiceKey(choice) === choiceKey(current)} onClick={() => change(sameDungeon ? current : choice)}>
        {optionLabel(choice)}{locked && <small>Level {destination(choice)?.requiredLevel} needed</small>}
        {!locked && expeditionXpHint(choice, rules) && <small>{expeditionXpHint(choice, rules)}</small>}
      </button>;
    })}</div>
    {rules.version === 'v4' && current.kind === 'dungeon' && (hardMode || hard) && <HardDifficulty hard={hard}
      locked={(hardMode?.unlockedDungeons.includes(current.dungeonId) ?? hard) ? null : HARD_DUNGEON_LOCK}
      disabled={busy} onChange={value => {
        const { difficulty: _difficulty, ...normal } = current;
        change(value ? { ...normal, difficulty: 'hard' } : normal);
      }}>
      {hard && hardMode && <HardDungeonDetails dungeonId={current.dungeonId} bonusUsed={bonusUsed}
        fullRewards={level <= (CATALOG_V2.dungeons[current.dungeonId].fullRewardsMaxLevel ?? Infinity)} />}
    </HardDifficulty>}
    {canChallenge && <label className={styles.challenge}><input type="checkbox" checked={current.dungeonMode === 'challenge'}
      onChange={event => change({ ...current, dungeonMode: event.currentTarget.checked ? 'challenge' : 'standard' })} />Party challenge</label>}
    {canChallenge && hard && current.dungeonMode === 'challenge' && <p>{HARD_CHALLENGE_HINT}</p>}
  </>;
}

export function RotationsPanel({ read, refreshCalendar, refreshOwner, owner, gateway, rules, clock, nowMs, slot, costs, parties,
  deepRequest, onWatchDeep, onTournaments, hardMode, hardModeFailed = false, onOpenBattlePlan, raidView, raidManagement, tab, onTab, navigation, strip,
  deepRead, reloadDeep, partyRoute = !!parties, calendarTrip, goRequest = null, children }: {
  read: ScheduleRotationsRead; refreshCalendar: RefreshCalendar; refreshOwner(): Promise<void>;
  owner: OwnerState; gateway: GameGateway; rules: Rules; clock: ClockMode; nowMs: number; slot: number | null; costs: ActivityCosts | null;
  parties?: ScheduleParties; deepRequest: number; onWatchDeep?: (id: string) => void; onTournaments?: () => void; children: ReactNode;
  hardMode: HardModeState | null; hardModeFailed?: boolean; onOpenBattlePlan?(): void;
  raidView?: ReactNode;
  /**
   * 2.0.4 part 3 (design Decision 4): the plan shown, chosen by `SchedulePanel`'s section tabs; null shows `children` alone (the
   * Requirements section, or the Regular schedule's picker).
   */
  tab: PlanTab | null;
  /** Asks for a plan (opened for The Deep, the panel goes back to the Regular schedule). */
  onTab(tab: PlanTab): void;
  /** Set by the panel: the section tabs' guard, false while a command is sent or (below level 5) for a locked plan, which shows its note. */
  navigation: MutableRefObject<((tab: PlanTab | null) => boolean) | null>;
  /** The section tabs, shown above the plan unless its picker has the body. */
  strip: ReactNode;
  /**
   * The raids: the read (Ironwake's attempts, the Aerie's chest, the quest) and its booking, and their page over the schedule, opened
   * on a tab and panel (`route`; the booking's schedule by default) with the focus going back to `openerId`.
   */
  raidManagement?: { read: RaidOwnerRead | null; booking: RaidBooking | null; activeActivityId: string | null;
    open(content: RaidContent, openerId: string, dateId: string, route?: RaidRoute): void; watch(activityId: string): void };
  /** The Deep's weekly read for the Day plans picker's Deep card (`gateway.deep`, stable). */
  deepRead?: () => Promise<DeepRead>;
  /** Reads the Schedule's own Deep booking again (the lock and the trip box on every tab): after a delve is planned or cancelled on this panel's page. */
  reloadDeep?(): Promise<void>;
  /** Whether a dungeon card's Choose party has a party picker to open. */
  partyRoute?: boolean;
  /** 2.0.6 Task 23: the trip that holds the next afternoon (the Schedule's own), for Day plans' locked slots and the Rotation tab's box. */
  calendarTrip?: BookedCalendar;
  /** 2.0.9: Activities' Go while the rotation is on: a draft of it, with that part's picker on the card. Nothing is saved. */
  goRequest?: { id: number; phase: Phase; key: CardKey } | null;
}) {
  // The Rotation tab opens on today's rotation day (`SchedulePanel` opens Schedule on the plan in use).
  const [lockNote, setLockNote] = useState<'rotation' | 'days' | null>(null);
  const [date, setDate] = useState<number | null>(null);
  const [day, setDay] = useState(() => (planState(read).today ?? 1) - 1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [deep, setDeep] = useState(false);
  /** 2.0.4 part 3 (design Decision 7): the depth and difficulty The Deep's schedule opens with (the card's, from Plan The Deep). */
  const [deepStart, setDeepStart] = useState<{ depth: DeepDepth; hard: boolean }>({ depth: 15, hard: false });
  const [preparationOpen, setPreparationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** The id of the control that takes the focus once it is on the page (after a booked trip is left and the plan has been read again). */
  const [focusId, setFocusId] = useState<string | null>(null);
  const panelId = useId();
  const commandAttempt = useRef<RotationCommand | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);
  const previousDeepRequest = useRef(deepRequest);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  /** The opener's id when the opener itself is not on screen (the v4 picker opened The Deep from a slot's Change once). */
  const restoreId = useRef<string | null>(null);
  const restoreDraft = useRef<HTMLElement | null>(null);
  const focusHeading = useRef(false);
  const focusConfirm = useRef(false);
  /** 2.0.4 part 3: the picker's opening (a new one starts a new picker), the panel scroll it opened at, and the control the focus returns to. */
  const pickerOpening = useRef(0);
  const pickerScroll = useRef<number | null>(null);
  const focusOnLeave = useRef<string | null>(null);
  /** The id of the slot's Edit or Change once the focus returns to (the phase switch moves it to that phase's slot). */
  const pickerReturn = useRef<string | null>(null);
  const modern = rules.version === 'v4';
  const { outcome, begin, end, target } = useOutcomeFocus(busy);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (deepRequest !== previousDeepRequest.current) {
      previousDeepRequest.current = deepRequest;
      onTab('regular'); setPicker(null); setConfirm(null); setDeep(false); setLockNote(null);
    }
  }, [deepRequest, onTab]);
  useEffect(() => {
    if (!focusId) return;
    const target = document.getElementById(focusId);
    if (target && !target.closest('[inert]')) { target.focus({ preventScroll: true }); setFocusId(null); }
  });
  useLayoutEffect(() => {
    if (focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus({ preventScroll: true });
    }
    if (focusConfirm.current) {
      focusConfirm.current = false;
      confirmHeading.current?.focus({ preventScroll: true });
    }
  });

  // "Your usual afternoon is back." holds only until another trip takes the afternoon.
  const heldBy = calendarTrip ? tripKey(calendarTrip.trip) : null;
  useEffect(() => setFeedback(current => {
    if (current?.left === undefined) return current;
    const left = leftAfter(current.left, heldBy);
    return left === null ? null : left === current.left ? current : { ...current, left };
  }), [heldBy, feedback]);

  const calendar = read.days.find(candidate => candidate.dayIndex === date) ?? read.days[0];
  const shownFeedback = feedback && (feedback.version === undefined || read.version <= feedback.version) ? feedback : null;
  const plan = planState(read);
  const template = templateOf(read);
  const forecast = useMemo(() => forecastCalendar(read, owner, costs, slot === null ? Number.NaN : slot * rules.clock.slotMs, rules),
    [read, owner, costs, slot, rules]);
  const level = owner.progression.level;
  const room = trainingRoom(owner.progression, rules);
  const dateAt = (index: number) => {
    const ms = index * rules.clock.slotMs;
    return [dateText(ms, nowMs), timeOfDay(ms, clock)].filter(Boolean).join(' · ');
  };
  const nextAt = dateAt(read.nextMorningSlot);
  const todayIs = plan.today ? ` Today is Day ${plan.today}.` : '';
  const startText = (at: string) => `Your rotation starts the next game morning, ${at}, with Day 1.`;

  function rememberOpener(element: HTMLElement) { restore.current = element; focusHeading.current = true; }
  function restoreOpener() {
    const opener = restore.current;
    const id = opener?.id || restoreId.current;
    restore.current = null; restoreId.current = null;
    requestAnimationFrame(() => {
      if (!mounted.current || !focusLost()) return;
      const recreated = id ? document.getElementById(id) : null;
      (opener?.isConnected ? opener : recreated ?? heading.current)?.focus({ preventScroll: true });
    });
  }
  function resetAttempt() { commandAttempt.current = null; setFeedback(null); }
  /** The section tabs' guard (`navigation`): false keeps the section; otherwise the plan's views close and the section changes. */
  function navigate(next: Tab | null): boolean {
    if (sending.current) return false;
    // Below level 5 a locked tab says what it is, and Schedule stays on the Regular schedule.
    if ((next === 'rotation' || next === 'days') && !read.unlocked) { setLockNote(next); return false; }
    resetAttempt(); setLockNote(null); setFocusId(null);
    setPicker(null); setConfirm(null); setDeep(false);
    if (next === 'days') setDate(null);
    if (next === 'rotation' && !draft) setDay((plan.today ?? 1) - 1);
    return true;
  }
  // The latest guard, for the parent's tabs (a ref, assigned after each render: it reads this render's state).
  useLayoutEffect(() => { navigation.current = navigate; });
  useLayoutEffect(() => () => { navigation.current = null; }, [navigation]);
  function openDraft(editing: boolean, origin: HTMLElement) {
    restoreDraft.current = origin; focusHeading.current = true; resetAttempt(); setDay(0);
    setDraft({ days: editing && template ? template : repeated(owner.schedule), version: read.version, effectiveSlot: read.nextMorningSlot, editing,
      keep: keepAfterSave(plan) });
  }
  function openConfirm(to: PlanName, event: MouseEvent<HTMLButtonElement>) {
    if (sending.current) return;
    restore.current = event.currentTarget; focusConfirm.current = true;
    setConfirm({ to, version: read.version, effectiveSlot: read.nextMorningSlot });
  }
  function closeConfirm() { setConfirm(null); resetAttempt(); restoreOpener(); }
  function edit(choice: ActivityChoice, phase: Phase, origin: HTMLElement, dateSlot?: RotationSlot, rotationDay: number | null = null, start?: Picker['start']) {
    // 2.0.4 part 3: under rules v4 the picker takes the body; leaving it brings back this scroll and focuses the opener.
    if (modern) { pickerReturn.current = origin.id || null; pickerOpening.current += 1; pickerScroll.current = scrollParent(origin)?.scrollTop ?? null; }
    else rememberOpener(origin);
    resetAttempt();
    setPicker({ phase, choice, target: dateSlot?.slotIndex ?? day, version: read.version, pinned: !!dateSlot?.dayChoice, rotationDay,
      ...(start ? { start } : {}) });
  }
  /**
   * 2.0.9: Activities' Go. The draft being edited, else one of the rotation as Edit rotation starts it, opened on today's rotation day (the
   * day the tab opens on) with the part's picker on the card. Use activity changes the draft; only Save rotation sends it.
   */
  const handledGo = useRef(0);
  useEffect(() => {
    if (!goRequest || handledGo.current === goRequest.id || !modern) return;
    handledGo.current = goRequest.id;
    const { phase, key } = goRequest;
    const position = (plan.today ?? 1) - 1;
    const base = draft ?? { days: template ?? repeated(owner.schedule), version: read.version, effectiveSlot: read.nextMorningSlot,
      editing: !!template, keep: keepAfterSave(plan) };
    resetAttempt(); setLockNote(null); setConfirm(null); setDeep(false);
    setDraft(base); setDay(position);
    pickerOpening.current += 1; pickerScroll.current = null; pickerReturn.current = `${panelId}-template-${position}-${phase}-edit`;
    setPicker({ phase, choice: base.days[position][phase], target: position, version: read.version, pinned: false, rotationDay: null,
      start: { key, big: true } });
  }, [goRequest?.id]);
  function closePicker() { setPicker(null); resetAttempt(); restoreOpener(); }
  /** Leaves the v4 picker (its Back, its Escape, Use activity): the plan comes back at its scroll with the focus on the slot's Edit. */
  function leavePicker() {
    focusOnLeave.current = pickerReturn.current;
    setPicker(null); resetAttempt();
  }
  useLayoutEffect(() => {
    if (picker || focusOnLeave.current === null) return;
    const target = document.getElementById(focusOnLeave.current);
    focusOnLeave.current = null;
    const scroller = scrollParent(target);
    if (scroller && pickerScroll.current !== null) scroller.scrollTop = pickerScroll.current;
    pickerScroll.current = null;
    target?.focus({ preventScroll: true });
  }, [picker]);
  function chooseActivity(choice: ActivityChoice | undefined = picker?.choice) {
    if (!picker || !draft || !choice) return;
    const days: RotationDays = [...draft.days];
    days[picker.target] = { ...days[picker.target], [picker.phase]: choice };
    setDraft({ ...draft, days });
    if (modern) leavePicker(); else closePicker();
  }

  /** After a save, the command that keeps the plan in use (see `keepAfterSave`), and how it went. */
  async function keepPlan(intent: Keep, saved: RotationMutationValue): Promise<{ ok: true; version: number } | { ok: false; command: RotationCommand; code: string }> {
    const command: RotationCommand = { kind: 'set-rotation-enabled', intent, expectedVersion: saved.version, effectiveSlot: saved.effectiveSlot,
      operationId: crypto.randomUUID() };
    try {
      const result = await gateway.command<RotationMutationValue>(command);
      return result.ok ? { ok: true, version: result.value.version } : { ok: false, command, code: result.code };
    } catch {
      return { ok: false, command, code: 'unavailable' };
    }
  }

  async function submit(next: Unsent, keep: Keep | null = null) {
    if (sending.current) return;
    const previous = commandAttempt.current;
    const command = previous && sameAction(previous, next) ? previous : { ...next, operationId: crypto.randomUUID() };
    const backTo = picker?.rotationDay ?? null;
    commandAttempt.current = command;
    sending.current = true;
    begin(); setBusy(true); setFeedback(null);
    setBusyText(command.kind === 'set-day-override' ? 'Saving day plan…' : command.kind === 'save-rotation' ? 'Saving rotation…' : 'Saving…');
    try {
      const result = await gateway.command<RotationMutationValue>(command);
      if (!mounted.current) return;
      const once = command.kind === 'set-day-override';
      if (result.ok) {
        commandAttempt.current = null;
        const kept = keep && command.kind === 'save-rotation' ? await keepPlan(keep, result.value) : null;
        if (!mounted.current) return;
        const fresh = await refreshCalendar(kept?.ok ? kept.version : result.value.version);
        if (!mounted.current) return;
        void refreshOwner().catch(() => {});
        // The v4 picker leaves with the focus on its slot's Edit (now "Edit", the slot holds a change).
        if (modern && picker) focusOnLeave.current = pickerReturn.current;
        setPicker(null); setDraft(null); setConfirm(null);
        const now = fresh && planState(fresh);
        const keptAnyway = now && (keep === 'cancel-start' ? now.inUse === 'regular' && !now.next : now.next === 'regular');
        if (kept && !kept.ok && !keptAnyway) {
          // The rotation is saved, but the plan in use would change: say so, and let the button that takes it back resend the same command.
          const retry = RETRYABLE.includes(kept.code);
          commandAttempt.current = retry ? kept.command : null;
          setFeedback({ text: keep === 'cancel-start' ? KEPT_START : KEPT_SWITCH, error: true,
            ...(fresh ? { version: fresh.version } : {}), ...(retry ? { retry: kept.command } : {}) });
          return;
        }
        const at = dateAt(result.value.effectiveSlot);
        const message = once ? command.choice === null ? backOnBase(backTo) : 'Change saved for this slot only.'
          : fresh ? '' : command.kind === 'save-rotation' ? kept ? 'Your rotation is saved.' : read.active ? `Rotation changes start ${at}.` : startText(at)
            : command.intent === 'pause' ? `The Regular schedule starts the next game morning, ${at}.` : command.intent === 'restart' ? startText(at) : '';
        if (message) setFeedback({ text: message, version: kept?.ok ? kept.version : result.value.version });
        if (once && !modern) restoreOpener();
      } else if (result.code === 'conflict' || result.code === 'already-in-party' || result.code === 'afternoon-started') {
        commandAttempt.current = null;
        const fresh = await refreshCalendar();
        if (!mounted.current) return;
        if (modern && picker) focusOnLeave.current = pickerReturn.current;
        setPicker(null); setConfirm(null);
        if (command.kind === 'save-rotation' && fresh) {
          const latest = templateOf(fresh);
          setDraft({ days: latest ?? repeated(owner.schedule), version: fresh.version, effectiveSlot: fresh.nextMorningSlot, editing: !!latest,
            keep: keepAfterSave(planState(fresh)) });
        }
        const chosen = once && fresh?.days.flatMap(value => value.slots).find(value => value.slotIndex === command.slotIndex);
        setFeedback({ text: chosen && booked(chosen) ? 'This slot has a booking. Open it to make changes.' : once ? SLOT_CONFLICT : ROTATION_CONFLICT,
          error: true, ...(fresh ? { version: fresh.version } : {}) });
      } else {
        if (!RETRYABLE.includes(result.code)) {
          commandAttempt.current = null;
          // Task 5 fix round 1: a refusal that cannot be retried (the day's limit) leaves the v4 picker, as a conflict does, so its notice
          // shows (the bar's status only carries a retry) and the focus goes back to the slot's button.
          if (modern && picker) { focusOnLeave.current = pickerReturn.current; setPicker(null); }
        }
        const text = result.code === 'daily-limit' ? 'You’ve reached today’s limit for rotation and day plan changes. Try again next game day.'
          : result.code === 'level-required' ? LOCKED : scheduleRefusal(result.code);
        setFeedback({ text, error: true, ...(commandAttempt.current ? { retry: commandAttempt.current } : {}) });
      }
    } catch {
      if (mounted.current) setFeedback({ text: scheduleRefusal('unavailable'), error: true, retry: command });
    } finally {
      sending.current = false;
      if (mounted.current) { end(); setBusy(false); }
    }
  }

  const undo = () => {
    const intent = undoIntent(plan);
    if (intent) void submit({ kind: 'set-rotation-enabled', intent, expectedVersion: read.version, effectiveSlot: read.nextMorningSlot });
  };
  const saveSlot = (choice: ActivityChoice | null) => picker && void submit({ kind: 'set-day-override', choice, slotIndex: picker.target, expectedVersion: picker.version });

  function slotDetails(entry: RotationSlot, warning: PartVerdict, rotationDay: number | null, lockedLook: boolean) {
    const choice = entry.choice;
    const mark = choice && entry.status === 'future' && !entry.restReason ? slotMark(warning, choice, rules) : null;
    const unavailable = entry.status === 'future' && !!choice && !calendarChoiceAvailable(entry, level, rules);
    return <>
      <small>{dateAt(entry.slotIndex)}</small>
      {choice && entry.status === 'future' && (choice.kind === 'raid' ? choice.segment === 1 && <small>{raidCost(choice.content)} base stamina</small>
        : <small>{choiceHint(choice, clock, rules, room)}</small>)}
      {entry.status === 'ended' && <small>Slot has ended.</small>}
      {entry.status === 'running' && <small>This slot has started.</small>}
      {entry.status === 'processing' && <small>{scheduleRefusal('processing')}</small>}
      {booked(entry) && entry.phase === 'afternoon' && entry.status === 'future' && <small>Booked for this afternoon.</small>}
      {booked(entry) && entry.dayChoice && <small>Day plan: {displayChoice(entry.dayChoice)}</small>}
      {(booked(entry) || entry.source === 'override') && entry.baseChoice && (lockedLook
        ? <small>Your usual {entry.phase}: {displayChoice(entry.baseChoice)} ({planOfDay(rotationDay)}). Back after this trip.</small>
        : <small>Replaces {displayChoice(entry.baseChoice)} ({planOfDay(rotationDay)})</small>)}
      {entry.status !== 'future' && entry.resolvedKind === 'rest' && choice && choice.kind !== 'rest' && <>
        <small>Day plan: {displayChoice(choice)}</small>
        {entry.restReason && choice.kind !== 'raid' && <small>{restedResultText(owner.name, { planned: choice.kind, reason: entry.restReason }, rules)}</small>}
      </>}
      {unavailable && <p className="slot-warn">{UNAVAILABLE}</p>}
      {!unavailable && mark?.tone === 'warn' && <p className="slot-warn">{mark.text}<small>{mark.hint}</small></p>}
      {!unavailable && mark?.tone === 'quiet' && <small>{mark.text}{mark.hint && <> {mark.hint}</>}</small>}
    </>;
  }

  /** Whether a calendar slot is the next afternoon by the clock (where the bookings and parties are made). */
  const isNextAfternoon = (entry: RotationSlot) => entry.status === 'future' && slot !== null && entry.slotIndex > slot && entry.phase === 'afternoon'
    && entry.slotIndex * rules.clock.slotMs === nextPhaseStart('afternoon', slot * rules.clock.slotMs);

  /**
   * Leaving the booked trip from a Day plans slot (`slotIndex`) or from the Rotation tab's box (no slot): the question comes first; once the
   * trip is left and the plan has been read again, the tab says so and the focus goes to the slot's Change once, or to the selected day.
   */
  function leaveTrip(handoff: BookedCalendar, slotIndex: number | null, opener: HTMLElement) {
    const trip = handoff.trip;
    handoff.leave(opener, () => {
      setFeedback({ text: leaveDoneText(trip), left: tripKey(trip) });
      setFocusId(slotIndex === null ? `${panelId}-day-${day}` : `${panelId}-date-${slotIndex}-edit`);
    }, slotIndex === null ? `${panelId}-day-${day}` : `${panelId}-date-${Math.floor(slotIndex / PHASES.length)}`);
  }
  /** The trip box's View: The Deep's page is this tab's own; a party or a raid opens the Schedule's. */
  function viewTrip(handoff: BookedCalendar, opener: HTMLElement) {
    if (handoff.trip.kind !== 'deep') { handoff.view(opener); return; }
    rememberOpener(opener); setDeepStart({ depth: 15, hard: false }); setDeep(true);
  }

  function dateSlotCard(entry: RotationSlot, rotationDay: number | null) {
    const upcoming = entry.status === 'future' && (slot === null || entry.slotIndex > slot);
    const management = isNextAfternoon(entry);
    const choice = entry.choice;
    const dungeon = choice?.kind === 'dungeon' ? choice : null;
    const raid = choice?.kind === 'raid' ? choice : null;
    const dateId = `${panelId}-date-${Math.floor(entry.slotIndex / PHASES.length)}`;
    const deepButton = management && !dungeon && !raid && booked(entry) && gateway.deep && level >= 15 && <button id={`${panelId}-date-${entry.slotIndex}-deep`} type="button" className="outline-button" onClick={event => {
      rememberOpener(event.currentTarget); setDeep(true);
    }}>The Deep</button>;
    const party = parties?.read.party;
    const partyButton = management && dungeon && parties && (entry.source !== 'party' || party?.slotIndex === entry.slotIndex) && <button type="button" className="outline-button" data-party-trigger=""
      disabled={busy} onClick={event => parties.open({ kind: booked(entry) ? 'roster' : 'pick', dungeonId: dungeon.dungeonId,
        dungeonMode: dungeon.dungeonMode, difficulty: dungeon.difficulty, slotIndex: entry.slotIndex }, event.currentTarget)}>{booked(entry) ? 'Dungeon party' : 'Choose party'}</button>;
    const activityId = entry.status === 'running' ? raidManagement?.activeActivityId : null;
    const booking = raidManagement?.booking;
    const raidButton = raid && raidManagement && (activityId ? <button type="button" className="outline-button" onClick={() => raidManagement.watch(activityId)}>Watch live</button>
      : upcoming && booking?.content === raid.content && booking.slotIndex === entry.slotIndex - raid.segment + 1 &&
        <button id={`${panelId}-raid-${entry.slotIndex}`} type="button" className="outline-button" onClick={event => raidManagement.open(raid.content,
          event.currentTarget.id, dateId)}>View schedule</button>);
    // 2.0.6 Task 23: a future booked slot is locked; the part of the Schedule's own trip also has its picture, its name and its exit.
    // Rules v4 only: before it the booked slot is the plain card it was (source chip, "Replaces ...", no picture, no exit).
    const lockedLook = modern && upcoming && booked(entry);
    const tripHere = lockedLook && calendarTrip && partOfTrip(entry, calendarTrip.trip) ? calendarTrip.trip : null;
    const exitButton = tripHere?.exit && entry.slotIndex === tripHere.slotIndex && calendarTrip
      && <ExitButton label={tripHere.exit} disabled={busy} onExit={opener => leaveTrip(calendarTrip, entry.slotIndex, opener)} />;
    const editButton = upcoming && entry.editable !== false && choice && choice.kind !== 'raid' && !booked(entry) && <button id={`${panelId}-date-${entry.slotIndex}-edit`} type="button" className="outline-button" disabled={busy}
      aria-label={`${entry.dayChoice ? 'Edit' : 'Change once'} ${PHASE_LABEL[entry.phase]}`}
      onClick={event => edit(choice, entry.phase, event.currentTarget, entry, rotationDay)}>{entry.dayChoice ? 'Edit' : 'Change once'}</button>;
    return <SlotCard key={entry.slotIndex} phase={entry.phase} choice={entry.resolvedKind === 'rest' ? { kind: 'rest' } : entry.choice} tournament={entry.resolvedKind === 'tournament'}
      locked={lockedLook ? { pictureKey: tripHere?.pictureKey ?? null, name: tripHere && entry.slotIndex === tripHere.slotIndex ? tripHere.name : null } : undefined}
      source={lockedLook ? <BookedBadge source={entry.source} text={sourceText(entry.source, rotationDay)} />
        : <span className={styles.source} data-source={entry.source}>{sourceText(entry.source, rotationDay)}</span>}
      action={<div className={styles.cardActions}>{editButton}{partyButton}{deepButton}{raidButton}{exitButton}</div>}>
      {slotDetails(entry, forecast.get(entry.slotIndex) ?? null, rotationDay, lockedLook)}</SlotCard>;
  }

  /**
   * 2.0.4 part 3 (design Decision 4): Book next afternoon under the cards of the day that holds the next afternoon, while that slot can
   * still change (a booked slot shows its booking on its card). A link opens the slot's picker on its card, big.
   */
  function bookingRow(active: RotationCalendarDay) {
    const next = active.slots.find(isNextAfternoon);
    const choice = next?.choice;
    if (!modern || !next || !choice || choice.kind === 'raid' || !slotOpen(next)) return null;
    // A calendar refresh can take the row away (the afternoon started or was booked) while a link has the focus: the day's button stays.
    return <BookNextAfternoon level={level} offered={{ deep: !!gateway.deep, raids: !!raidManagement }} booked={null}
      fallbackId={`${panelId}-date-${active.dayIndex}`} onOpen={key => {
      const origin = document.getElementById(bookNextId(key));
      if (key === 'view' || !origin || busy) return;
      edit(choice, 'afternoon', origin, next, active.rotationDay, { key, big: true });
    }} />;
  }

  function calendarPanel(active: RotationCalendarDay) {
    const inUse = plan.inUse === 'regular'
      ? plan.next ? <>In use: <b>Regular schedule</b> until {nextAt}, then your <b>rotation</b> from Day 1.</> : <>In use: <b>Regular schedule</b>.</>
      : plan.next ? <>In use: <b>Rotation</b> until {nextAt}, then the <b>Regular schedule</b>.</> : <>In use: <b>Rotation</b>.{todayIs}</>;
    return <>
      <div className={styles.intro}><h2 ref={heading} tabIndex={-1}>Day plans</h2>
        <p>One-time changes on top of the plan in use. Each slot says where it comes from.</p>
        <p className={styles.plan}>{inUse}</p></div>
      <div className={`${styles.days} ${styles.dates}`}>
        {read.days.map((entry, index) => <button id={`${panelId}-date-${entry.dayIndex}`} key={entry.dayIndex} type="button" className="outline-button" aria-pressed={active.dayIndex === entry.dayIndex} disabled={busy}
          onClick={() => { resetAttempt(); setDate(entry.dayIndex); }}>{calendarLabel(index)}</button>)}
      </div>
      <p>{dateAt(active.dayIndex * PHASES.length)}{active.rotationDay && <> · <span>{`Rotation day ${active.rotationDay}`}</span></>}</p>
      <div className={styles.cards}>{active.slots.map(entry => dateSlotCard(entry, active.rotationDay))}</div>
      {bookingRow(active)}
      {onTournaments && <button type="button" className={`outline-button ${styles.link}`} onClick={onTournaments}>See tournament times</button>}
    </>;
  }

  /** The plan's state under the tabs: In use, Not in use (with the button that uses it) or Next (with the one that takes it back). */
  function stateBox(kind: keyof typeof PILL, main: ReactNode, rest?: ReactNode) {
    // Without a message, the state takes the focus when a keyboard command's control leaves (Task 23.5).
    const own = shownFeedback ? {} : { ref: outcome, ...target };
    return <div className={styles.state} data-kind={kind} role={kind === 'next' ? 'status' : undefined}>
      <p tabIndex={-1} {...own}><span className={styles.pill}>{PILL[kind]}</span>{main}</p>
      {rest}
    </div>;
  }

  function confirmBox(asked: Confirm) {
    const regular = asked.to === 'regular';
    const about = aboutText(asked.effectiveSlot * rules.clock.slotMs - nowMs);
    return <div role="dialog" aria-labelledby={`${panelId}-confirm`} className={styles.confirm}>
      <h3 id={`${panelId}-confirm`} ref={confirmHeading} tabIndex={-1}>{regular ? 'Use the Regular schedule?' : 'Use your rotation?'}</h3>
      <p>From the next game morning, <b>{dateAt(asked.effectiveSlot)}</b>{about && ` (${about})`}, {regular
        ? 'your gladiator does the Regular schedule every game day.' : 'your gladiator follows your rotation, starting with Day 1.'}</p>
      <p>{regular ? `Until then, ${plan.today ? `Day ${plan.today} of your rotation` : 'your rotation'} goes on. Your rotation is kept: use it again any time, and it starts at Day 1.`
        : 'Until then, today stays on the Regular schedule. Your Regular schedule is kept for later.'}</p>
      <p>Slots changed in Day plans and bookings stay as they are.</p>
      <div className={styles.row}>
        <button type="button" className="primary-button" aria-disabled={busy || undefined} data-sound={busy ? undefined : 'confirm'} onClick={() => void submit({ kind: 'set-rotation-enabled',
          intent: regular ? 'pause' : 'restart', expectedVersion: asked.version, effectiveSlot: asked.effectiveSlot })}>{regular ? 'Use Regular schedule' : 'Use rotation'}</button>
        <button type="button" className="outline-button" disabled={busy} onClick={closeConfirm} data-sound="cancel">Cancel</button>
      </div>
    </div>;
  }

  function banner(): ReactNode {
    if (tab === null || tab === 'days' || draft || picker || deep) return null;
    if (confirm) return confirmBox(confirm);
    if (tab === 'regular') {
      if (plan.inUse === 'regular') return plan.next ? stateBox('in', `Until ${nextAt}. Then your rotation takes over, with Day 1.`)
        : stateBox('in', 'Your gladiator does this every game day.',
          read.unlocked && plan.saved && <p className={styles.small}>Want your rotation instead? Open the Rotation tab.</p>);
      return plan.next ? stateBox('next', <>The Regular schedule starts the next game morning, <b>{nextAt}</b>.</>, <>
        <p className={styles.small}>{plan.today ? `Until then, your rotation runs (Day ${plan.today} today).` : 'Until then, your rotation runs.'}</p>
        <div className={styles.row}><button type="button" className="outline-button" aria-disabled={busy || undefined} onClick={undo}>Keep rotation</button></div>
      </>) : stateBox('off', 'Your gladiator follows your rotation now.', <>
        <div className={styles.row}><button id={`${panelId}-use-regular`} type="button" className="primary-button" disabled={busy}
          onClick={event => openConfirm('regular', event)}>Use Regular schedule</button></div>
        <p className={styles.small}>It starts the next game morning, {nextAt}. You can edit it below either way.</p>
      </>);
    }
    if (plan.inUse === 'rotation') return plan.next ? stateBox('in', `Until ${nextAt}.${todayIs} Then the Regular schedule takes over.`)
      : stateBox('in', `Your gladiator follows this rotation.${todayIs}`, <p className={styles.small}>Want the same plan every day? Open the Regular schedule tab.</p>);
    if (plan.next) return stateBox('next', <>Your rotation starts the next game morning, <b>{nextAt}</b>, with Day 1.</>, <>
      <p className={styles.small}>Until then, the Regular schedule runs.</p>
      <div className={styles.row}><button type="button" className="outline-button" aria-disabled={busy || undefined} onClick={undo}>Keep Regular schedule</button></div>
    </>);
    return plan.saved ? stateBox('off', 'Your gladiator follows the Regular schedule now.', <>
      <div className={styles.row}><button id={`${panelId}-use-rotation`} type="button" className="primary-button" disabled={busy}
        onClick={event => openConfirm('rotation', event)}>Use rotation</button></div>
      <p className={styles.small}>It starts the next game morning, {nextAt}, with Day 1.</p>
    </>) : null;
  }

  function escape(event: KeyboardEvent<HTMLDivElement>) {
    // 2.0.4 part 3: the v4 picker's Escape is its own (the menu chrome's ladder: big card, tiles, the plan).
    if (event.key !== 'Escape' || busy || (modern && picker) || (!picker && !confirm && !deep)) return;
    event.preventDefault(); event.stopPropagation();
    if (picker) closePicker();
    else if (confirm) closeConfirm();
    else { setDeep(false); restoreOpener(); }
  }

  const selected = draft?.days[day] ?? template?.[day];
  const dayPicker = picker && tab === 'days';
  const pickerAllowed = picker && (tab === 'rotation' || !!calendar?.slots.find(entry => entry.slotIndex === picker.target && entry.status === 'future'
    && entry.editable !== false && !booked(entry) && (slot === null || entry.slotIndex > slot)));
  const pickerChoiceAllowed = picker && choicesFor(picker.phase, level, rules).some(choice => choiceKey(choice) === choiceKey(picker.choice)
    || choice.kind === 'dungeon' && picker.choice.kind === 'dungeon' && choice.dungeonId === picker.choice.dungeonId);
  const retryingSlot = feedback?.retry?.kind === 'set-day-override' ? feedback.retry : null;
  /** Whether a Day plans slot still takes a change (its Change once shows): to come, not booked, editable, after the running slot. */
  const slotOpen = (entry: RotationSlot | undefined) => !!entry && entry.status === 'future' && entry.editable !== false && !booked(entry)
    && (slot === null || entry.slotIndex > slot) && !!entry.choice && entry.choice.kind !== 'raid';
  const pickerTarget = picker && tab === 'days' ? picker.target : null;
  /** Day plans on Today (design Decision 8): the calendar forecast with this slot's change replaced by a card's choice. */
  const dayForecast = useMemo(() => pickerTarget === null ? null : (choice: ActivityChoice) => {
    const copy = { ...read, days: read.days.map(entry => ({ ...entry, slots: entry.slots.map(value => value.slotIndex === pickerTarget
      ? { ...value, choice, dayChoice: choice, source: 'override' as const } : value) })) };
    return forecastCalendar(copy, owner, costs, slot === null ? Number.NaN : slot * rules.clock.slotMs, rules).get(pickerTarget) ?? null;
  }, [pickerTarget, read, owner, costs, slot, rules]);
  const preparation = (kind: 'deep' | 'expedition' | 'standard' | 'challenge', expeditionId?: Extract<ActivityChoice, { kind: 'expedition' }>['expeditionId']) =>
    rules.version === 'v4' && <PvePreparation kind={kind} expeditionId={expeditionId} owner={owner} open={preparationOpen}
      onToggle={() => setPreparationOpen(value => !value)} onOpenBattlePlan={onOpenBattlePlan} />;

  /** 2.0.4 part 3 (design Decisions 5, 7 and 8): the picture picker for a Day plans slot or a rotation draft day, under rules v4. */
  const cardPicker = () => {
    if (!picker) return null;
    const days = tab === 'days';
    const pickerDay = days ? read.days.find(entry => entry.dayIndex === Math.floor(picker.target / PHASES.length)) ?? null : null;
    const entryOf = (phase: Phase) => pickerDay?.slots.find(entry => entry.phase === phase);
    const entry = entryOf(picker.phase);
    const offset = pickerDay ? pickerDay.dayIndex - read.dayIndex : 0;
    const nextAfternoon = days && picker.phase === 'afternoon' && slot !== null
      && picker.target * rules.clock.slotMs === nextPhaseStart('afternoon', slot * rules.clock.slotMs);
    const raidBooking = raidManagement?.booking;
    const bookedHere: CardKey | null = days && raidBooking && raidBooking.slotIndex === picker.target ? raidBooking.content : null;
    const returnId = (phase: Phase, target: number) => days ? `${panelId}-date-${target}-edit` : `${panelId}-template-${target}-${phase}-edit`;
    const onPhase = (phase: Phase) => {
      if (busy) return;
      if (days) {
        const next = entryOf(phase), choice = next?.choice;
        if (!next || !choice || choice.kind === 'raid' || !slotOpen(next)) return;
        setPicker({ ...picker, phase, choice, target: next.slotIndex, pinned: !!next.dayChoice });
        pickerReturn.current = returnId(phase, next.slotIndex);
      } else if (draft) {
        setPicker({ ...picker, phase, choice: draft.days[picker.target][phase] });
        pickerReturn.current = returnId(phase, picker.target);
      }
      resetAttempt();
    };
    const apply = (applied: PickerApply, opener: HTMLElement) => {
      if (busy) return;
      const key = applied.card.key;
      // Design Decision 7: Plan The Deep opens The Deep's schedule at the card's depth and difficulty; the raids open their own page
      // (`raidRoute`), whose Back returns to the picker's opener.
      if (key === 'deep' && (applied.kind === 'plan-deep' || applied.kind === 'view-booking')) {
        restore.current = null; restoreId.current = pickerReturn.current;
        setDeepStart({ depth: applied.mode.depth, hard: applied.kind === 'plan-deep' && applied.mode.hard });
        setPicker(null); setDeep(true); return;
      }
      const route = raidRoute(applied);
      if (route && raidManagement) {
        setPicker(null);
        raidManagement.open(key as RaidContent, pickerReturn.current ?? returnId(picker.phase, picker.target),
          `${panelId}-date-${Math.floor(picker.target / PHASES.length)}`, route);
        return;
      }
      const choice = applied.choice;
      if (applied.kind === 'choose-party' && choice?.kind === 'dungeon') {
        parties?.open({ kind: 'pick', dungeonId: choice.dungeonId, dungeonMode: choice.dungeonMode, difficulty: choice.difficulty, slotIndex: picker.target }, opener);
        return;
      }
      if (applied.kind === 'use' && choice && !days) chooseActivity(choice);
      else if ((applied.kind === 'save-change' || applied.kind === 'retry') && choice && days) saveSlot(choice);
      else if (applied.kind === 'clear-change' && days) saveSlot(null);
    };
    const retrying = (choice: ActivityChoice | null) => !!retryingSlot && retryingSlot.slotIndex === picker.target
      && (retryingSlot.choice ? choiceKey(retryingSlot.choice) : null) === (choice ? choiceKey(choice) : null);
    return <SchedulePicker key={pickerOpening.current} plan={days ? 'day' : 'rotation'}
      source={days ? calendarLabel(offset) : `Rotation · Day ${picker.target + 1}`} phase={picker.phase}
      phases={PHASES.map(phase => ({ phase, disabled: days && !slotOpen(entryOf(phase)) ? SLOT_CLOSED : null }))} onPhase={onPhase}
      owner={owner} rules={rules} clock={clock} current={days ? entry?.choice ?? null : draft?.days[picker.target][picker.phase] ?? null} booked={bookedHere}
      nextAfternoon={nextAfternoon} bookings={{ deep: days && !!gateway.deep, raids: days && !!raidManagement }}
      deepRead={deepRead} raids={raidManagement?.read ?? null} partyRoute={partyRoute}
      hardMode={hardMode} hardModeFailed={hardModeFailed}
      bonusUsed={days && utcWeekStartMs(picker.target * rules.clock.slotMs) === hardMode?.dungeonBonusWeekStartMs}
      forecast={days && offset === 0 ? dayForecast : null}
      slot={days ? `${calendarLabel(offset)} · This slot only` : `${PHASE_LABEL[picker.phase]} · Rotation draft`}
      retrying={retrying} clearLabel={days && picker.pinned ? clearLabel(picker.rotationDay) : null}
      closed={days && !slotOpen(entry) ? SLOT_CLOSED : null}
      raidEnd={nextAfternoon ? timeOfDay((picker.target + 2) * rules.clock.slotMs, clock) : null}
      preparationOpen={preparationOpen} onPreparation={() => setPreparationOpen(value => !value)} onOpenBattlePlan={onOpenBattlePlan}
      start={picker.start ?? { key: null, big: false }} onApply={apply} onLeave={leavePicker} />;
  };
  /** The v4 picker has the body: the section tabs, the plan's state and its notices give way (the card's status line says the outcome). */
  const picking = modern && !!picker && tab !== null && tab !== 'regular';

  if (raidView) return raidView;
  return <>
    {!picking && strip}
    <div className={styles.frame} onKeyDown={escape}>
      {!read.unlocked && <div role="status" className={lockNote ? styles.state : undefined} data-kind="lock">
        {lockNote && <p><span aria-hidden="true">🔒 </span>{LOCK_NOTE[lockNote]}</p>}</div>}
      {shownFeedback && !picking && tab !== null && <p ref={outcome} role={shownFeedback.error ? 'alert' : 'status'} tabIndex={-1} {...target}
        className={`${styles.notice} ${shownFeedback.error ? styles.error : styles.success}`}>{shownFeedback.text}</p>}
      {busy && <p role="status" className={styles.notice}>{busyText}</p>}
      {banner()}
      {tab === null || tab === 'regular' ? children : <div className={styles.panel}>
        {deep ? <DeepSchedule owner={owner} gateway={gateway} partySlot={parties?.read.party?.slotIndex} nowMs={nowMs} slot={slot} clock={clock}
          initialDepth={deepStart.depth} initialHard={deepStart.hard}
          refresh={async () => { await Promise.all([reloadDeep?.(), refreshOwner(), refreshCalendar()]); }} onBack={() => { setDeep(false); restoreOpener(); }} onWatch={onWatchDeep}
          hardMode={hardMode} preparation={preparation('deep')} />
          : picking ? cardPicker()
          : picker ? <>
            {/* Distinct keys: the picker and panel headings share a position, and a reused node kept focus after Escape. */}
            <h2 key="picker-heading" ref={heading} tabIndex={-1}>{dayPicker ? 'Change this slot' : `Choose ${picker.phase} activity`}</h2>
            <p>{dayPicker ? `${calendarLabel((calendar?.dayIndex ?? read.dayIndex) - read.dayIndex)} · ${dateAt(picker.target)} · ${PHASE_LABEL[picker.phase]}` : `Day ${day + 1}`}</p>
            <PickerChoices picker={picker} level={level} rules={rules} hardMode={hardMode} busy={busy}
              bonusUsed={!!dayPicker && utcWeekStartMs(picker.target * rules.clock.slotMs) === hardMode?.dungeonBonusWeekStartMs}
              change={choice => { if (!busy) { resetAttempt(); setPicker({ ...picker, choice }); } }} />
            {picker.phase === 'afternoon' && (picker.choice.kind === 'expedition' ? preparation('expedition', picker.choice.expeditionId)
              : picker.choice.kind === 'dungeon' ? preparation(picker.choice.dungeonMode ?? 'standard') : null)}
            <PanelFooter><div className={styles.actions}>
              {dayPicker ? <button type="button" className="primary-button" disabled={retryingSlot ? retryingSlot.choice === null : !pickerAllowed || !pickerChoiceAllowed}
                aria-disabled={busy || undefined} onClick={() => saveSlot(picker.choice)}>Save this change</button>
                : <button type="button" className="primary-button" disabled={!pickerChoiceAllowed} onClick={() => chooseActivity()}>Use activity</button>}
              {dayPicker && picker.pinned && <button type="button" className="outline-button" disabled={retryingSlot ? retryingSlot.choice !== null : !pickerAllowed} aria-disabled={busy || undefined}
                onClick={() => saveSlot(null)}>{clearLabel(picker.rotationDay)}</button>}
              <button type="button" className="outline-button" disabled={busy} onClick={closePicker} data-sound="cancel">Cancel</button>
            </div></PanelFooter>
          </> : tab === 'days' ? calendar && calendarPanel(calendar)
          : selected ? <>
            <h2 key="panel-heading" ref={heading} tabIndex={-1}>{draft ? draft.editing ? 'Edit rotation' : 'Build a rotation' : 'Your rotation'}</h2>
            <p>Day 1 follows Day 3.</p>
            {/* A waiting edit of the rotation in use: not a switch, the rotation stays in use. */}
            {!draft && read.active && read.pending?.days && <p role="status" className={`${styles.notice} ${styles.success}`}>{`Rotation changes start ${nextAt}.`}</p>}
            {modern && calendarTrip && !draft && <TripBox trip={calendarTrip.trip} when={calendarTrip.when} onView={opener => viewTrip(calendarTrip, opener)}
              onExit={calendarTrip.trip.exit ? opener => leaveTrip(calendarTrip, null, opener) : undefined} />}
            <div role="group" aria-label="Rotation days" className={styles.days}>{[0, 1, 2].map(position => <button id={`${panelId}-day-${position}`} type="button" className="outline-button" key={position} aria-pressed={day === position}
              disabled={busy} onClick={() => setDay(position)}>Day {position + 1}{plan.today === position + 1 && <>{' '}<span className={styles.today}>Today</span></>}</button>)}</div>
            <div className={styles.cards}>{PHASES.map(phase => <SlotCard key={phase} phase={phase} choice={selected[phase]}
              action={draft && <button id={`${panelId}-template-${day}-${phase}-edit`} type="button" className="outline-button" aria-label={`Edit ${PHASE_LABEL[phase]}`}
                disabled={busy} onClick={event => edit(selected[phase], phase, event.currentTarget)}>Edit</button>}>
              <small>{choiceHint(selected[phase], clock, rules, room)}</small>
            </SlotCard>)}</div>
            <PanelFooter><div className={styles.actions}>
              {draft ? <>
                <button type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => void submit({ kind: 'save-rotation', days: draft.days,
                  expectedVersion: draft.version, effectiveSlot: draft.effectiveSlot }, draft.keep)}>Save rotation</button>
                <button type="button" className="outline-button" disabled={busy} data-sound="cancel" onClick={() => { setDraft(null); resetAttempt(); restore.current = restoreDraft.current; restoreOpener(); }}>Cancel</button>
              </> : <button id={`${panelId}-edit-rotation`} type="button" className={plan.inUse === 'regular' && !plan.next ? 'outline-button' : 'primary-button'} disabled={busy}
                onClick={event => openDraft(true, event.currentTarget)}>Edit rotation</button>}
            </div></PanelFooter>
          </> : <>
            <div className={`${styles.intro} ${styles.hero}`}><h2 ref={heading} tabIndex={-1}>No rotation yet</h2>
              <p>Plan 3 game days. When Day 3 ends, Day 1 starts again.</p>
              <ol className={styles.cycle}><li>Day 1</li><li>Day 2</li><li>Day 3</li></ol>
            </div>
            <PanelFooter><div className={styles.actions}><button id={`${panelId}-create-rotation`} type="button" className="primary-button"
              onClick={event => openDraft(false, event.currentTarget)}>Create rotation</button></div></PanelFooter>
          </>}
      </div>}
    </div>
  </>;
}
