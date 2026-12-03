'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ActivityChoice, Phase, Schedule } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { OwnerState } from '@contracts/reads';
import type { RaidBooking, RaidContent } from '@contracts/raids';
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
import { afternoonBookings } from './afternoon-bookings';
import { DeepSchedule } from './DeepSchedule';
import { utcWeekStartMs } from './deep-schedule-state';
import { HARD_CHALLENGE_HINT, HARD_DUNGEON_LOCK, HardDifficulty, HardDungeonDetails } from './HardDifficulty';
import { PvePreparation } from './PvePreparation';
import styles from './RotationsPanel.module.css';

const LOCKED = 'Rotations and day plans unlock at level 5.';
const ROTATION_CONFLICT = 'Your rotation changed. Review the latest plan and try again.';
const SLOT_CONFLICT = 'This day plan changed. Review the latest plan and try again.';
const UNAVAILABLE = 'This activity is unavailable. Your gladiator will rest instead.';
const PHASE_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' } as const;
type Tab = 'legacy' | 'days' | 'rotation';
type Draft = { days: RotationDays; version: number; effectiveSlot: number; editing: boolean };
type Picker = { phase: Phase; choice: ActivityChoice; target: number; version: number; pinned: boolean };
type Feedback = { text: string; error?: true; version?: number; retry?: RotationCommand };
type WithoutOperation<T> = T extends RotationCommand ? Omit<T, 'operationId'> : never;
type Unsent = WithoutOperation<RotationCommand>;
type RefreshCalendar = (minimumVersion?: number) => Promise<ScheduleRotationsRead | null>;

const repeated = (day: Schedule): RotationDays => [{ ...day }, { ...day }, { ...day }];
const calendarLabel = (offset: number) => offset === 0 ? 'Today' : offset === 1 ? 'Next game day' : `In ${offset} game days`;
const displayChoice = (choice: RotationSlotChoice) => choice.kind === 'raid' ? raidName(choice.content)
  : choice.kind === 'deep' ? `The Deep${choice.difficulty === 'hard' ? ' · Hard' : ''}` : choiceLabel(choice);
const templateOf = (read: ScheduleRotationsRead) => read.pending?.days ?? read.active ?? read.saved;
const booked = (slot: RotationSlot) => slot.source === 'party' || slot.source === 'deep' || slot.source === 'raid';

function sameAction(previous: RotationCommand, next: Unsent): boolean {
  switch (next.kind) {
    case 'save-rotation': return previous.kind === next.kind && previous.days === next.days;
    case 'set-rotation-enabled': return previous.kind === next.kind && previous.intent === next.intent;
    case 'set-day-override': return previous.kind === next.kind && previous.slotIndex === next.slotIndex
      && (previous.choice ? choiceKey(previous.choice) : null) === (next.choice ? choiceKey(next.choice) : null);
  }
}

function SlotCard({ phase, choice, tournament, children, action }: { phase: Phase; choice: RotationSlotChoice | null; tournament?: boolean; children?: ReactNode; action?: ReactNode }) {
  const id = useId();
  return <article className={styles.card} aria-labelledby={id}>
    <h3 id={id}>{PHASE_LABEL[phase]}</h3>
    <div className={styles.choice}>{tournament ? <strong>Tournament</strong> : choice && <><strong>{displayChoice(choice)}</strong>
      {(choice.kind === 'dungeon' && choice.dungeonMode === 'challenge' || choice.kind === 'raid' && choice.mode === 'challenge') && <small>Party challenge</small>}
      {choice.kind === 'raid' && choice.segment === 2 && <small>Evening continuation</small>}</>}</div>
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
  deepRequest, onWatchDeep, onTournaments, hardMode, onOpenBattlePlan, raidView, raidManagement, children }: {
  read: ScheduleRotationsRead; refreshCalendar: RefreshCalendar; refreshOwner(): Promise<void>;
  owner: OwnerState; gateway: GameGateway; rules: Rules; clock: ClockMode; nowMs: number; slot: number | null; costs: ActivityCosts | null;
  parties?: ScheduleParties; deepRequest: number; onWatchDeep?: (id: string) => void; onTournaments?: () => void; children: ReactNode;
  hardMode: HardModeState | null; onOpenBattlePlan?(): void;
  raidView?: ReactNode;
  raidManagement?: { booking: RaidBooking | null; activeActivityId: string | null;
    open(content: RaidContent, openerId: string, dateId: string): void; watch(activityId: string): void };
}) {
  const [tab, setTab] = useState<Tab>('legacy');
  const [date, setDate] = useState<number | null>(null);
  const [day, setDay] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [pause, setPause] = useState<{ version: number; effectiveSlot: number } | null>(null);
  const [deep, setDeep] = useState(false);
  const [preparationOpen, setPreparationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const panelId = useId();
  const commandAttempt = useRef<RotationCommand | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);
  const previousDeepRequest = useRef(deepRequest);
  const heading = useRef<HTMLHeadingElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const restoreDraft = useRef<HTMLElement | null>(null);
  const focusHeading = useRef(false);
  const { outcome, begin, end, target } = useOutcomeFocus(busy);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (deepRequest !== previousDeepRequest.current) {
      previousDeepRequest.current = deepRequest;
      setTab('legacy'); setPicker(null); setPause(null); setDeep(false);
    }
  }, [deepRequest]);
  useLayoutEffect(() => {
    if (focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus({ preventScroll: true });
    }
  });

  const calendar = read.days.find(candidate => candidate.dayIndex === date) ?? read.days[0];
  const shownFeedback = feedback && (feedback.version === undefined || read.version <= feedback.version) ? feedback : null;
  const effective = read.pending;
  const template = templateOf(read);
  const forecast = useMemo(() => forecastCalendar(read, owner, costs, slot === null ? Number.NaN : slot * rules.clock.slotMs, rules),
    [read, owner, costs, slot, rules]);
  const level = owner.progression.level;
  const room = trainingRoom(owner.progression, rules);
  const dateAt = (index: number) => {
    const ms = index * rules.clock.slotMs;
    return [dateText(ms, nowMs), timeOfDay(ms, clock)].filter(Boolean).join(' · ');
  };
  const timing = (pending: NonNullable<ScheduleRotationsRead['pending']>) => !pending.days ? `Rotation pauses ${dateAt(pending.effectiveSlot)}.`
    : read.active ? `Rotation changes start ${dateAt(pending.effectiveSlot)}.` : `Rotation starts ${dateAt(pending.effectiveSlot)}.`;

  function rememberOpener(element: HTMLElement) { restore.current = element; focusHeading.current = true; }
  function restoreOpener() {
    const opener = restore.current;
    restore.current = null;
    requestAnimationFrame(() => {
      if (!mounted.current || !focusLost()) return;
      const recreated = opener?.id ? document.getElementById(opener.id) : null;
      (opener?.isConnected ? opener : recreated ?? heading.current)?.focus({ preventScroll: true });
    });
  }
  function resetAttempt() { commandAttempt.current = null; setFeedback(null); }
  function navigate(next: Tab) {
    if (sending.current) return;
    resetAttempt();
    setTab(next); setPicker(null); setPause(null); setDeep(false);
    if (next === 'days') setDate(null);
  }
  function openDraft(editing: boolean, origin: HTMLElement) {
    restoreDraft.current = origin; focusHeading.current = true; resetAttempt(); setDay(0);
    setDraft({ days: editing && template ? template : repeated(owner.schedule), version: read.version, effectiveSlot: read.nextMorningSlot, editing });
  }
  function edit(choice: ActivityChoice, phase: Phase, origin: HTMLElement, dateSlot?: RotationSlot) {
    rememberOpener(origin); resetAttempt();
    setPicker({ phase, choice, target: dateSlot?.slotIndex ?? day, version: read.version, pinned: !!dateSlot?.dayChoice });
  }
  function closePicker() { setPicker(null); resetAttempt(); restoreOpener(); }
  function chooseActivity() {
    if (!picker || !draft) return;
    const days: RotationDays = [...draft.days];
    days[picker.target] = { ...days[picker.target], [picker.phase]: picker.choice };
    setDraft({ ...draft, days }); closePicker();
  }

  async function submit(next: Unsent) {
    if (sending.current) return;
    const previous = commandAttempt.current;
    const command = previous && sameAction(previous, next) ? previous : { ...next, operationId: crypto.randomUUID() };
    commandAttempt.current = command;
    sending.current = true;
    begin(); setBusy(true); setFeedback(null);
    try {
      const result = await gateway.command<RotationMutationValue>(command);
      if (!mounted.current) return;
      const once = command.kind === 'set-day-override';
      if (result.ok) {
        commandAttempt.current = null;
        const fresh = await refreshCalendar(result.value.version);
        if (!mounted.current) return;
        void refreshOwner().catch(() => {});
        setPicker(null); setDraft(null); setPause(null);
        const message = once ? command.choice === null ? 'This slot is back on the repeating plan.' : 'Change saved for this slot only.'
          : !fresh && (command.kind === 'save-rotation' || command.intent === 'restart' || command.intent === 'pause')
            ? timing({ effectiveSlot: result.value.effectiveSlot, days: command.kind === 'set-rotation-enabled' && command.intent === 'pause' ? null : template ?? repeated(owner.schedule) }) : '';
        if (message) setFeedback({ text: message, version: result.value.version });
        if (once) restoreOpener();
      } else if (result.code === 'conflict' || result.code === 'already-in-party' || result.code === 'afternoon-started') {
        commandAttempt.current = null;
        const fresh = await refreshCalendar();
        if (!mounted.current) return;
        setPicker(null); setPause(null);
        if (command.kind === 'save-rotation' && fresh) {
          const latest = templateOf(fresh);
          setDraft({ days: latest ?? repeated(owner.schedule), version: fresh.version, effectiveSlot: fresh.nextMorningSlot, editing: !!latest });
        }
        const chosen = once && fresh?.days.flatMap(value => value.slots).find(value => value.slotIndex === command.slotIndex);
        setFeedback({ text: chosen && booked(chosen) ? 'This slot has a booking. Open it to make changes.' : once ? SLOT_CONFLICT : ROTATION_CONFLICT,
          error: true, ...(fresh ? { version: fresh.version } : {}) });
      } else {
        if (result.code !== 'unavailable' && result.code !== 'processing' && result.code !== 'rate-limited') commandAttempt.current = null;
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

  const toggle = (intent: Extract<RotationCommand, { kind: 'set-rotation-enabled' }>['intent']) =>
    void submit({ kind: 'set-rotation-enabled', intent, expectedVersion: intent === 'pause' && pause ? pause.version : read.version,
      effectiveSlot: intent === 'pause' && pause ? pause.effectiveSlot : read.nextMorningSlot });
  const saveSlot = (choice: ActivityChoice | null) => picker && void submit({ kind: 'set-day-override', choice, slotIndex: picker.target, expectedVersion: picker.version });

  function slotDetails(entry: RotationSlot, warning: PartVerdict) {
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
      {entry.dayChoice && entry.source === 'override' && <small>Changed for this slot.</small>}
      {booked(entry) && entry.dayChoice && <small>Day plan: {displayChoice(entry.dayChoice)}</small>}
      {(booked(entry) || entry.source === 'override') && entry.baseChoice && <small>Repeating plan: {displayChoice(entry.baseChoice)}</small>}
      {entry.status !== 'future' && entry.resolvedKind === 'rest' && choice && choice.kind !== 'rest' && <>
        <small>Day plan: {displayChoice(choice)}</small>
        {entry.restReason && choice.kind !== 'raid' && <small>{restedResultText(owner.name, { planned: choice.kind, reason: entry.restReason }, rules)}</small>}
      </>}
      {unavailable && <p className="slot-warn">{UNAVAILABLE}</p>}
      {!unavailable && mark?.tone === 'warn' && <p className="slot-warn">{mark.text}<small>{mark.hint}</small></p>}
      {!unavailable && mark?.tone === 'quiet' && <small>{mark.text}</small>}
    </>;
  }

  function dateSlotCard(entry: RotationSlot) {
    const upcoming = entry.status === 'future' && (slot === null || entry.slotIndex > slot);
    const management = upcoming && entry.phase === 'afternoon' && slot !== null
      && entry.slotIndex * rules.clock.slotMs === nextPhaseStart('afternoon', slot * rules.clock.slotMs);
    const choice = entry.choice;
    const dungeon = choice?.kind === 'dungeon' ? choice : null;
    const raid = choice?.kind === 'raid' ? choice : null;
    const dateId = `${panelId}-date-${Math.floor(entry.slotIndex / PHASES.length)}`;
    const deepButton = management && !dungeon && !raid && booked(entry) && gateway.deep && level >= 15 && <button id={`${panelId}-date-${entry.slotIndex}-deep`} type="button" onClick={event => {
      rememberOpener(event.currentTarget); setDeep(true);
    }}>The Deep</button>;
    const bookings = management && !raid && !booked(entry) ? afternoonBookings(level, { deep: !!gateway.deep, raids: !!raidManagement }) : [];
    const bookingRow = bookings.length > 0 && <>
      <p className={styles.bookLabel}>Or book this afternoon:</p>
      <div className={styles.cardActions}>{bookings.map(entry_ => <button key={entry_.id} id={`${panelId}-date-${entry.slotIndex}-${entry_.id}`} type="button" disabled={entry_.locked}
        onClick={event => {
          if (entry_.id === 'deep') { rememberOpener(event.currentTarget); setDeep(true); }
          else raidManagement?.open(entry_.id, event.currentTarget.id, dateId);
        }}>{entry_.label}{entry_.locked && <small>Level {entry_.needed} needed</small>}</button>)}</div>
    </>;
    const party = parties?.read.party;
    const partyButton = management && dungeon && parties && (entry.source !== 'party' || party?.slotIndex === entry.slotIndex) && <button type="button" data-party-trigger=""
      disabled={busy} onClick={event => parties.open({ kind: booked(entry) ? 'roster' : 'pick', dungeonId: dungeon.dungeonId,
        dungeonMode: dungeon.dungeonMode, difficulty: dungeon.difficulty, slotIndex: entry.slotIndex }, event.currentTarget)}>{booked(entry) ? 'Dungeon party' : 'Choose party'}</button>;
    const activityId = entry.status === 'running' ? raidManagement?.activeActivityId : null;
    const booking = raidManagement?.booking;
    const raidButton = raid && raidManagement && (activityId ? <button type="button" onClick={() => raidManagement.watch(activityId)}>Watch live</button>
      : upcoming && booking?.content === raid.content && booking.slotIndex === entry.slotIndex - raid.segment + 1 &&
        <button id={`${panelId}-raid-${entry.slotIndex}`} type="button" onClick={event => raidManagement.open(raid.content,
          event.currentTarget.id, `${panelId}-date-${Math.floor(entry.slotIndex / PHASES.length)}`)}>View schedule</button>);
    const editButton = upcoming && entry.editable !== false && choice && choice.kind !== 'raid' && !booked(entry) && <button id={`${panelId}-date-${entry.slotIndex}-edit`} type="button" disabled={busy}
      aria-label={`${entry.dayChoice ? 'Edit' : 'Change once'} ${PHASE_LABEL[entry.phase]}`}
      onClick={event => edit(choice, entry.phase, event.currentTarget, entry)}>{entry.dayChoice ? 'Edit' : 'Change once'}</button>;
    return <SlotCard key={entry.slotIndex} phase={entry.phase} choice={entry.resolvedKind === 'rest' ? { kind: 'rest' } : entry.choice} tournament={entry.resolvedKind === 'tournament'}
      action={<><div className={styles.cardActions}>{editButton}{partyButton}{deepButton}{raidButton}</div>{bookingRow}</>}>{slotDetails(entry, forecast.get(entry.slotIndex) ?? null)}</SlotCard>;
  }

  function calendarPanel(active: RotationCalendarDay) {
    return <>
      <div className={styles.intro}><h2 ref={heading} tabIndex={-1}>Day plans</h2><p>A change here applies only to this slot.</p></div>
      <div className={`${styles.days} ${styles.dates}`}>
        {read.days.map((entry, index) => <button id={`${panelId}-date-${entry.dayIndex}`} key={entry.dayIndex} type="button" aria-pressed={active.dayIndex === entry.dayIndex} disabled={busy}
          onClick={() => { resetAttempt(); setDate(entry.dayIndex); }}>{calendarLabel(index)}</button>)}
      </div>
      <p>{dateAt(active.dayIndex * PHASES.length)}{active.rotationDay && <> · <span>{`Rotation day ${active.rotationDay}`}</span></>}</p>
      <div className={styles.cards}>{active.slots.map(dateSlotCard)}</div>
      {onTournaments && <button type="button" onClick={onTournaments}>See tournament times</button>}
      <PanelFooter><div className={styles.actions}><button type="button" onClick={() => navigate('legacy')}>Repeating schedule</button></div></PanelFooter>
    </>;
  }

  const selected = draft?.days[day] ?? template?.[day];
  const dayPicker = picker && tab === 'days';
  const pickerAllowed = picker && (tab === 'rotation' || !!calendar?.slots.find(entry => entry.slotIndex === picker.target && entry.status === 'future'
    && entry.editable !== false && !booked(entry) && (slot === null || entry.slotIndex > slot)));
  const pickerChoiceAllowed = picker && choicesFor(picker.phase, level, rules).some(choice => choiceKey(choice) === choiceKey(picker.choice)
    || choice.kind === 'dungeon' && picker.choice.kind === 'dungeon' && choice.dungeonId === picker.choice.dungeonId);
  const retryingSlot = feedback?.retry?.kind === 'set-day-override' ? feedback.retry : null;
  const preparation = (kind: 'deep' | 'expedition' | 'standard' | 'challenge', expeditionId?: Extract<ActivityChoice, { kind: 'expedition' }>['expeditionId']) =>
    rules.version === 'v4' && <PvePreparation kind={kind} expeditionId={expeditionId} owner={owner} open={preparationOpen}
      onToggle={() => setPreparationOpen(value => !value)} onOpenBattlePlan={onOpenBattlePlan} />;

  if (raidView) return raidView;
  return <>
    <div role="group" aria-label="Schedule" className={styles.tabs}>
      <button type="button" aria-pressed={tab === 'days'} disabled={busy} onClick={() => navigate('days')}>Day plans</button>
      <button type="button" aria-pressed={tab === 'rotation'} disabled={busy} onClick={() => navigate('rotation')}>Rotation</button>
    </div>
    {tab === 'legacy' ? <>{read.unlocked && <p className={styles.muted}>Used when your rotation is off.</p>}{children}</> : <div className={styles.panel} onKeyDown={event => {
      if (event.key !== 'Escape' || busy || (!picker && !pause && !deep)) return;
      event.preventDefault(); event.stopPropagation();
      if (picker) closePicker();
      else { setPause(null); setDeep(false); restoreOpener(); }
    }}>
      {shownFeedback && <p ref={outcome} role={shownFeedback.error ? 'alert' : 'status'} tabIndex={-1} {...target}
        className={`${styles.notice} ${shownFeedback.error ? styles.error : styles.success}`}>{shownFeedback.text}</p>}
      {busy && <p role="status" className={styles.notice}>{tab === 'days' ? 'Saving day plan…' : 'Saving rotation…'}</p>}
      {deep ? <DeepSchedule owner={owner} gateway={gateway} partySlot={parties?.read.party?.slotIndex} nowMs={nowMs} slot={slot} clock={clock}
        refresh={async () => { await Promise.all([refreshOwner(), refreshCalendar()]); }} onBack={() => { setDeep(false); restoreOpener(); }} onWatch={onWatchDeep}
        hardMode={hardMode} preparation={preparation('deep')} />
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
              : <button type="button" className="primary-button" disabled={!pickerChoiceAllowed} onClick={chooseActivity}>Use activity</button>}
            {dayPicker && picker.pinned && <button type="button" disabled={retryingSlot ? retryingSlot.choice !== null : !pickerAllowed} aria-disabled={busy || undefined} onClick={() => saveSlot(null)}>Use repeating plan</button>}
            <button type="button" disabled={busy} onClick={closePicker}>Cancel</button>
          </div></PanelFooter>
        </> : tab === 'days' ? read.unlocked && calendar ? calendarPanel(calendar) : <>
          <h2 ref={heading} tabIndex={-1}>Day plans</h2><p className={styles.notice}>{LOCKED}</p>
          <div className={styles.cards}>{PHASES.map(phase => <SlotCard key={phase} phase={phase} choice={owner.schedule[phase]} />)}</div>
          <PanelFooter><div className={styles.actions}><button type="button" onClick={() => navigate('legacy')}>Repeating schedule</button></div></PanelFooter>
        </> : pause ? <>
          <h2 ref={heading} tabIndex={-1}>Pause rotation</h2><p>Your repeating schedule takes over next game day. Day plans and bookings stay.</p>
          <PanelFooter><div className={styles.actions}>
            <button type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => toggle('pause')}>Pause rotation</button>
            <button type="button" disabled={busy} onClick={() => { setPause(null); resetAttempt(); restoreOpener(); }}>Cancel</button>
          </div></PanelFooter>
        </> : selected && read.unlocked ? <>
          <h2 key="panel-heading" ref={heading} tabIndex={-1}>{draft ? draft.editing ? 'Edit rotation' : 'Build a rotation' : 'Your rotation'}</h2>
          <p>Day 1 follows Day 3.</p>
          {!draft && effective && <p role="status" tabIndex={-1} ref={shownFeedback ? undefined : outcome} {...(shownFeedback ? {} : target)} className={`${styles.notice} ${styles.success}`}>{timing(effective)}</p>}
          {!draft && !effective && !read.active && <p role="status" tabIndex={-1} ref={shownFeedback ? undefined : outcome} {...(shownFeedback ? {} : target)} className={styles.notice}>Rotation paused.</p>}
          <div role="group" aria-label="Rotation days" className={styles.days}>{[0, 1, 2].map(position => <button type="button" key={position} aria-pressed={day === position}
            disabled={busy} onClick={() => setDay(position)}>Day {position + 1}</button>)}</div>
          <div className={styles.cards}>{PHASES.map(phase => <SlotCard key={phase} phase={phase} choice={selected[phase]}
            action={draft && <button id={`${panelId}-template-${day}-${phase}-edit`} type="button" aria-label={`Edit ${PHASE_LABEL[phase]}`}
              disabled={busy} onClick={event => edit(selected[phase], phase, event.currentTarget)}>Edit</button>}>
            <small>{choiceHint(selected[phase], clock, rules, room)}</small>
          </SlotCard>)}</div>
          <PanelFooter><div className={styles.actions}>
            {draft ? <>
              <button type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => void submit({ kind: 'save-rotation', days: draft.days,
                expectedVersion: draft.version, effectiveSlot: draft.effectiveSlot })}>Save rotation</button>
              <button type="button" disabled={busy} onClick={() => { setDraft(null); resetAttempt(); restore.current = restoreDraft.current; restoreOpener(); }}>Cancel</button>
            </> : effective && !effective.days ? <button type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => toggle('keep')}>Keep rotation</button>
              : !effective && !read.active ? <button type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => toggle('restart')}>Restart rotation</button>
                : <><button id={`${panelId}-edit-rotation`} type="button" className="primary-button" disabled={busy} onClick={event => openDraft(true, event.currentTarget)}>Edit rotation</button>
                  {effective && !read.active ? <button type="button" aria-disabled={busy || undefined} onClick={() => toggle('cancel-start')}>Cancel start</button>
                    : <button id={`${panelId}-pause-rotation`} type="button" disabled={busy} onClick={event => {
                      rememberOpener(event.currentTarget); setPause({ version: read.version, effectiveSlot: read.nextMorningSlot });
                    }}>Pause rotation</button>}</>}
          </div></PanelFooter>
        </> : <>
          <div className={`${styles.intro} ${styles.hero}`}><h2 ref={heading} tabIndex={-1}>No rotation yet</h2>
            <p>Plan 3 game days. When Day 3 ends, Day 1 starts again.</p>
            <ol className={styles.cycle}><li>Day 1</li><li>Day 2</li><li>Day 3</li></ol>
          </div>
          {!read.unlocked && <p className={styles.notice}>{LOCKED}</p>}
          <PanelFooter><div className={styles.actions}><button id={`${panelId}-create-rotation`} type="button" className="primary-button" disabled={!read.unlocked}
            onClick={event => openDraft(false, event.currentTarget)}>Create rotation</button></div></PanelFooter>
        </>}
    </div>}
  </>;
}
