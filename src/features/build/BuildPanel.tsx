'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { Attributes, ClassId, GameCommand, Stance } from '@contracts/commands';
import type { BuildView, ItemInstance, OwnerState } from '@contracts/reads';
import type { BuildInput, Rules } from '@domain/types';
import { itemName } from '../inventory/item-presentation';
import { validateBuild } from '@domain/build';
import { maximumBasePoints } from '@domain/economy';
import { isRulesV3 } from '@domain/rules';
import { HEALTH_POTION_SHARES, healthPotionBelowOf, type HealthPotionBelow } from '@domain/potions';
import { TARGET_PRIORITIES, type TargetPriority } from '@domain/strategy';
import type { GameGateway } from '../../lib/api/gateway';
import type { PublicBuild } from '../../lib/api/reads';
import { displayRules } from '../../lib/rules-version';
import type { DisplayClock } from '../../game/display-clock';
import { dayText } from '../../lib/time-format';
import { splitNote, suggestedSplit } from '../character/class-bonus';
import { ClassChips } from '../character/ClassCard';
import { cappedNote, pointsLeft, raisedNote, setPoints } from '../character/creation-points';
import { useClockMode } from '../../lib/clock-setting';
import { useCompactLayout } from '../character/useCompactLayout';
import { PointsStepper, usePressHold, type PointsSource } from '../character/PointsStepper';
import { slotTimeText } from '../schedule/slot-time';
import { useMinuteNow } from '../schedule/use-minute-now';
import { useOutcomeFocus } from '../shell/focus-lost';
import { AtlasIcon } from '../shops/ShopArt';
import { buildRefusal } from './build-refusal';
import { BuildEquipment, equipmentSlots } from './EquipmentInspection';
import { AttributePicker, LiveStats } from './LiveStats';
import { draftBuild, liveStatRows, planAttributeTips, type LiveStatRow } from './live-stats';
import { useHelpHints } from '../character/stat-hints';
import { fixedClassAndPoints, fixedKey, refloored, takenBackNote } from './fixed-build';
import { targetPriorityOf } from './target-priority';
import { TRY_NOTE, allPlacedNote, tryPoints } from './try-points';
import styles from './BattlePlan.module.css';

/** 2.0 (rules v3, ruling R2, approved with the balance mockup): an Arena evening's bouts drink from the potions set aside for them, in order. */
export const EVENING_POTIONS = 'In an Arena evening, potions are set aside for the bouts in order.';

const attributes = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
const PVE_BUILD_TIPS: Record<ClassId, string> = {
  guardian: 'Build Vitality and Endurance. A shield helps in long fights.',
  berserker: 'Build Strength for damage. Add Vitality for longer runs and Endurance for your gear.',
  duelist: 'Build Agility and Precision. Add Vitality for longer runs and Endurance for your gear.',
};
/** The domain validates class, points and gear. The client carries the saved battle plan as well. */
type BuildDraft = BuildInput & { healthPotionBelow: HealthPotionBelow; targetPriority: TargetPriority };
const TARGET_TEXT: Record<TargetPriority, { label: string; description: string }> = {
  'lowest-health': { label: 'Lowest health', description: 'Finish the enemy with the least health left.' },
  'hardest-hitter': { label: 'Hardest hitter', description: 'Go after the enemy with the highest base damage.' },
  'fastest-attacker': { label: 'Fastest attacker', description: 'Go after the enemy that attacks most often.' },
};
const title = (value: string) => value[0].toUpperCase() + value.slice(1);
/**
 * The form's draft for a saved build. The class and the attribute points are fixed at the CURRENT build's (Avi, 2026-10-28): a
 * build queued before the release may hold another class or fewer points, and the form must never send one (the server refuses
 * it), so it starts from the current class and from no attribute below the current build's (`fixedClassAndPoints`). A pending build
 * that uses the free reset (2.0) keeps its lower points: the reset's floor is zero.
 */
const draftFrom = (build: BuildView, current: BuildView, freeReset = false): BuildDraft => {
  const { classId, allocations } = fixedClassAndPoints(build, current, freeReset);
  return { classId, stance: build.stance, healthPotionBelow: healthPotionBelowOf(build),
    targetPriority: targetPriorityOf(build, targetPriorityOf(current)), allocation: allocations, equipment: { ...build.equipment } };
};
/** The note under the points: what they cost, what can no longer be done, and what comes later (the spec's copy). */
const POINTS_NOTE = "Adding points is free. Points can't be taken back once this build takes effect, and your class is fixed. Respec and class changes will come later as paid options.";
/** 2.0 balance (the approved mockup, Task 9): the note while the free reset is on, in place of the one above. */
const RESET_NOTE = 'Free reset: take points from any attribute and place them again. Your class is fixed. The reset is spent when this build takes effect; until then you can change or cancel it.';
/**
 * The status line under the points: what a typed number was capped or raised to, or what "Suggested for {class}" added (`undo` is
 * the allocation from before it, which Undo puts back). Any other edit, and a reload of the build, clears both.
 */
type PointsNote = { text: string; undo: Attributes | null };
const NO_NOTE: PointsNote = { text: '', undo: null };
/** Which fields a build validation reason names (Task 23.5): the attribute points, or the equipment. */
const EQUIPMENT_REASONS = new Set(['item', 'slot', 'level', 'reserved', 'two-handed']);
type BuildCommand = Extract<GameCommand, { kind: 'queue-build' | 'cancel-build' }>;
function BuildSummary({ build, inventory, freeReset = false, targetPriority }: {
  build: BuildView; inventory: ItemInstance[]; freeReset?: boolean; targetPriority?: TargetPriority;
}) {
  const share = healthPotionBelowOf(build);
  return <><p>{build.classId} · {build.stance} · {share === 0 ? 'no health potion' : `health potion below ${share}%`}{freeReset && <> · <strong className="build-reset-mark">free reset</strong></>}</p>
    {targetPriority && <p>Target priority · {TARGET_TEXT[targetPriority].label}</p>}
    <dl>{attributes.map(key => <div key={key}><dt>{key}</dt><dd>{build.allocations[key]}</dd></div>)}
    {equipmentSlots.map(slot => { const item = inventory.find(item => item.id === build.equipment[slot]); return <div key={slot}><dt>{slot}</dt><dd>{item ? itemName(item) : 'None'}</dd></div>; })}</dl></>;
}

export function BuildPanel({ owner, gateway, refresh, clock, rules = displayRules(owner.rulesVersion), onTryFight }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; clock: DisplayClock; rules?: Rules;
  /**
   * Try other points' ⚔ Fight the dummy with these points (2.0.4 part 3 Task 12): the practice dialog with the build After shows (the
   * draft's stance and gear with the points tried; fix round 1, the controller's ruling on review I1). Without it, no button.
   */
  onTryFight?(build: PublicBuild): void;
}) {
  /** The shared display clock's time to the minute: the pending build's effective time is shown against it (Task 23.10). */
  const nowMs = useMinuteNow(clock);
  const clockMode = useClockMode();
  /**
   * 2.0 balance (plan decision D7, the approved mockup): the free attribute reset. `resetPending`: the pending build uses it (the revise
   * form keeps it on). `resetChosen`: Use free reset (once) was pressed for a new build, until Cancel free reset or the build reloads.
   * While it is on, every attribute can go down to 0 (a − button), the class stays, and Queue build sends `freeReset` when a point is
   * below the current build's.
   */
  const resetPending = owner.pendingBuild?.freeReset === true;
  const [resetChosen, setResetChosen] = useState(false);
  const resetOn = resetPending || (resetChosen && owner.attributeReset === 'available');
  const [draft, setDraft] = useState(() => draftFrom(owner.pendingBuild?.build ?? owner.currentBuild, owner.currentBuild, resetPending));
  /**
   * 2.0.4 part 3 Task 12 (Avi, 2026-12-19): Try other points. The points tried, from the draft's when it starts (null outside the try mode):
   * every attribute down to 0, never more than the points earned in all (`tryPoints`). The draft is left as it is, so Back to my build finds
   * its points as they were; stance, the potion share, target and gear stay the draft's and keep working. Nothing is sent: Queue build,
   * Suggested and the free reset are not shown. Offered only while the free reset is off (with it on, points go down for real). A new build
   * version ends it as it reloads the draft; a same-version read keeps it; the menu closing unmounts the planner, which ends it too.
   */
  const [tried, setTried] = useState<Attributes | null>(null);
  /** The short status line after a typed number was capped or raised, or the split was suggested; any other edit, and a reload of the build, clears it. */
  const [pointsNote, setPointsNote] = useState<PointsNote>(NO_NOTE);
  /**
   * The control a keyboard command hands the focus to once the one it came from has gone (Suggested leaves with the last point, Undo with the
   * line). Not `useOutcomeFocus`: nothing is sent here, so there is no outcome line to take the focus. Not `useFocusRescue` alone either: it
   * would drop the focus on the menu panel (the nearest container), where the next step is the Undo or Suggested beside it.
   */
  const [focusAfter, setFocusAfter] = useState<'undo' | 'suggest' | null>(null);
  const suggestButton = useRef<HTMLButtonElement>(null), undoButton = useRef<HTMLButtonElement>(null);
  /** What each points field held when it took the focus: the capped line says it differently when that was 0 (as in creation). */
  const heldAtFocus = useRef<Partial<Record<keyof Attributes, number>>>({});
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const attempt = useRef<BuildCommand | null>(null), sending = useRef(false), mounted = useRef(false);
  const draftVersion = useRef(owner.buildVersion);
  /** The class and points the draft's floor was taken from (`fixedKey`): the current build moves without a new build version when the boundary applies a pending build. */
  const draftFloor = useRef(fixedKey(owner.currentBuild));
  /** Whether the free reset was on at the last render: when it goes (Cancel free reset, the reset spent or gone), the draft is raised to the floor. */
  const resetWasOn = useRef(resetOn);
  const reviewId = useId(), respecId = useId(), potionHelpId = useId(), targetId = useId(), tryId = useId(), currentId = useId();
  const targeting = owner.dungeonTargetingAvailable === true;
  const currentPriority = targetPriorityOf(owner.currentBuild);
  const defaultPlan = draft.stance === 'balanced' && draft.healthPotionBelow === 40 && draft.targetPriority === 'lowest-health';
  const healthPotions = owner.inventory.filter(item => item.catalogId === 'health-potion').reduce((sum, item) => sum + item.quantity, 0);
  /** A blur that corrects a typed number holds back the Queue build or +1/+5 press that caused it (fix round 2). */
  const pressHold = usePressHold();
  // A command sent by keyboard whose control went away (Cancel pending build removes its section) gives the focus to its
  // outcome, never to <body>; a pointer command moves nothing (Task 23.5, `useOutcomeFocus`).
  const { outcome, begin, end, target } = useOutcomeFocus(busy);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const floor = fixedKey(owner.currentBuild);
    if (draftVersion.current !== owner.buildVersion) {
      draftVersion.current = owner.buildVersion; draftFloor.current = floor;
      setDraft(draftFrom(owner.pendingBuild?.build ?? owner.currentBuild, owner.currentBuild, owner.pendingBuild?.freeReset === true)); attempt.current = null;
      setPointsNote(NO_NOTE); setResetChosen(false); setTried(null);
    } else if (draftFloor.current !== floor) {
      // The boundary applied the pending build under the open form: the current build (so the class and the floor of every attribute) moved
      // while the build version did not. Compared by content, since every owner read brings a new object. The draft keeps its unsent edits
      // but is raised to the new floor, so it can never hold a class or a point the server would refuse (and Queue build is never stuck).
      // While the free reset is on, its floor is zero: the draft keeps its lower points.
      draftFloor.current = floor;
      if (!resetOn) setDraft(previous => ({ ...previous, ...refloored(previous, owner.currentBuild) }));
      attempt.current = null; setPointsNote(NO_NOTE);
    }
  }, [owner.buildVersion, owner.currentBuild, owner.pendingBuild, resetOn]);
  useEffect(() => {
    // The free reset went (Cancel free reset, or it was spent or withdrawn under the open form): a point below the current build's is raised
    // to it, as after a boundary, so the draft never holds what the server would refuse without the reset.
    if (resetWasOn.current && !resetOn) setDraft(previous => ({ ...previous, ...refloored(previous, owner.currentBuild) }));
    resetWasOn.current = resetOn;
  }, [resetOn, owner.currentBuild]);
  // Set together with the draft that brings the control, so it commits with it: the focus is never asked for before the control is there.
  // Whichever of this and the rescue observer runs first, the focus ends here: the rescue leaves a focus that is not on <body>.
  useEffect(() => {
    if (!focusAfter) return;
    (focusAfter === 'undo' ? undoButton : suggestButton).current?.focus();
    setFocusAfter(null);
  }, [focusAfter]);
  const valid = validateBuild(draft, owner.inventory, owner.progression.earnedAttributePoints, owner.progression.level, rules);
  /** The points tried while the try mode is on (never with the free reset on), else null; the rows, the counter and the live stats show them. */
  const trialPoints = resetOn ? null : tried;
  const trying = trialPoints !== null;
  const shownPoints = trialPoints ?? draft.allocation;
  // The review message names its fields: they are marked invalid and described by it (Task 23.5). More points than earned
  // marks every attribute; an attribute that is not a whole number in range (`invalid-input`) marks that one alone, or every
  // attribute when only their sum is over the cap.
  const pointsCap = maximumBasePoints(rules);
  const notWhole = attributes.filter(key => {
    const points = draft.allocation[key];
    return !Number.isSafeInteger(points) || points < 0 || points > pointsCap;
  });
  const pointsInvalid = (key: typeof attributes[number]) => !valid.ok
    && (valid.reason === 'points' || (valid.reason === 'invalid-input' && (notWhole.length ? notWhole.includes(key)
      : attributes.reduce((sum, k) => sum + draft.allocation[k], 0) > pointsCap)));
  const equipmentInvalid = !valid.ok && EQUIPMENT_REASONS.has(valid.reason);
  const reviewed = (invalid: boolean) => (invalid ? { 'aria-invalid': true, 'aria-describedby': reviewId } : {});
  // Live stats (2.0.4 part 2): an invalid draft never reaches the rows; the table keeps the last good ones, marked stale. In the try mode
  // (Task 12) After is the draft with the points tried; Before is the active build, as always.
  const shownDraft = useMemo(() => (trialPoints ? { ...draft, allocation: trialPoints } : draft), [draft, trialPoints]);
  const shownValid = trialPoints ? validateBuild(shownDraft, owner.inventory, owner.progression.earnedAttributePoints, owner.progression.level, rules) : valid;
  const rows = useMemo(() => (shownValid.ok ? liveStatRows(owner, shownDraft, rules) : null), [shownValid.ok, owner, shownDraft, rules]);
  const lastRows = useRef<readonly LiveStatRow[] | null>(null);
  if (rows) lastRows.current = rows;
  const shownRows = rows ?? lastRows.current;
  // 2.0.9: each attribute's name explains itself for the points shown, and what one more would change.
  const help = useHelpHints();
  const attributeTips = useMemo(() => planAttributeTips(owner, shownDraft, rules), [owner, shownDraft, rules]);
  const compact = useCompactLayout();
  const [picked, setPicked] = useState<typeof attributes[number]>('strength');
  const liveTable = shownRows && <div className={styles.liveBlock}><LiveStats rows={shownRows} stale={!rows} />
    <p>Raising Endurance increases capacity without restoring current stamina.</p></div>;
  /**
   * The points earned, how many are left of them (of the points shown: the draft's, or the ones tried), and the floor of each attribute: the
   * current build's value (permanent), or 0 with the free reset on or in the try mode.
   */
  const earned = owner.progression.earnedAttributePoints, left = pointsLeft(shownPoints, earned);
  const floorOf = (key: keyof Attributes) => (resetOn || trying ? 0 : owner.currentBuild.allocations[key]);
  /** The pending build's effective time, or '' when it cannot be shown: its line is then left out. */
  const effective = owner.pendingBuild ? slotTimeText(owner.pendingBuild.effectiveSlotIndex * rules.clock.slotMs, nowMs, clockMode) : '';
  function update(next: BuildInput & Partial<Pick<BuildDraft, 'healthPotionBelow' | 'targetPriority'>>, note = '', undo: Attributes | null = null) {
    attempt.current = null; setDraft({ ...next, healthPotionBelow: next.healthPotionBelow ?? draft.healthPotionBelow,
      targetPriority: next.targetPriority ?? draft.targetPriority });
    setError(''); setMessage(''); setPointsNote({ text: note, undo });
  }
  /**
   * A typed or stepped number for one attribute: raised to the current build's value when below it, capped at what is left when
   * above, with a status line saying which. Only typing can go below (the build step has no −); +5 may ask past the cap, but lands on
   * it with no line (the counter says it, points hotfix 2026-10-29). So a line comes after typing, when the field has had the
   * focus and `heldAtFocus` holds what it started from. With the free reset on, the floor is 0 and − takes a point back.
   */
  function changePoints(key: keyof Attributes, wanted: number, source: PointsSource = 'field') {
    const floor = floorOf(key), held = draft.allocation[key];
    const result = setPoints(draft.allocation, key, wanted, earned, floor);
    update({ ...draft, allocation: result.allocation }, result.raised ? raisedNote(title(key), floor)
      : result.capped && source === 'field' ? cappedNote(title(key), left, left + held, heldAtFocus.current[key] ?? held) : '');
  }
  /**
   * A typed or stepped number for one attribute in the try mode (Task 12): down to 0, up to what is left (`tryPoints`); a typed number above
   * that says so, as in the build (`cappedNote`). The draft is not touched.
   */
  function tryChange(key: keyof Attributes, wanted: number, source: PointsSource) {
    if (!trialPoints) return;
    const held = trialPoints[key], next = tryPoints(trialPoints, key, wanted, earned);
    setTried(next);
    setPointsNote({ text: source === 'field' && Math.floor(wanted) > next[key] ? cappedNote(title(key), left, next[key], heldAtFocus.current[key] ?? held) : '', undo: null });
  }
  /**
   * Try other points and Back to my build (Task 12): one button whose words change, so a keyboard user keeps the focus on it (as the free
   * reset's). It starts from the draft's points, and leaving puts nothing back: the draft was never changed. Either way the points line goes.
   */
  function toggleTry() {
    setTried(trying ? null : { ...draft.allocation });
    setPointsNote(NO_NOTE);
  }
  /**
   * Use free reset (once) and Cancel free reset: one button whose words change, so a keyboard user keeps the focus on it. Cancel puts the
   * points back where the build started (the pending build's, else the current build's); stance, share and gear edits stay.
   */
  function toggleReset() {
    if (resetOn) {
      const { allocations } = fixedClassAndPoints(owner.pendingBuild?.build ?? owner.currentBuild, owner.currentBuild);
      update({ ...draft, allocation: allocations });
      setResetChosen(false);
    } else { setResetChosen(true); setError(''); setMessage(''); setPointsNote(NO_NOTE); attempt.current = null; }
  }
  /**
   * "Suggested for {class}": the points left go on the attributes the class's way (only adds, only the points left). Nothing is sent: it
   * is a draft edit like any other, and Undo puts the fields back. By keyboard the focus moves to Undo, since this button leaves with the last point.
   */
  function suggest(event: MouseEvent<HTMLButtonElement>) {
    const after = suggestedSplit(draft.allocation, left, draft.classId);
    if (event.currentTarget.matches(':focus-visible')) setFocusAfter('undo');
    update({ ...draft, allocation: after }, splitNote(draft.allocation, after, draft.classId), draft.allocation);
  }
  function undoSuggestion(event: MouseEvent<HTMLButtonElement>) {
    if (!pointsNote.undo) return;
    if (event.currentTarget.matches(':focus-visible')) setFocusAfter('suggest');
    update({ ...draft, allocation: pointsNote.undo });
  }
  async function send(kind: BuildCommand['kind']) {
    if (sending.current || (kind === 'queue-build' && !valid.ok)) return;
    begin();
    sending.current = true; setBusy(true); setError(''); setMessage('');
    // The free reset goes with the build only when a point is below the current build's: a build that only adds keeps the reset.
    const freeReset = resetOn && attributes.some(key => draft.allocation[key] < owner.currentBuild.allocations[key]);
    const { targetPriority, ...build } = draft;
    const command: BuildCommand = attempt.current?.kind === kind ? attempt.current : kind === 'queue-build'
      ? { kind, operationId: crypto.randomUUID(), expectedVersion: owner.buildVersion, ...structuredClone(build),
        ...(targeting ? { targetPriority } : {}), ...(freeReset ? { freeReset: true as const } : {}) }
      : { kind, operationId: crypto.randomUUID(), expectedVersion: owner.buildVersion };
    attempt.current = command;
    try {
      const result = await gateway.command(command);
      if (!mounted.current) return;
      if (result.ok) {
        await refresh();
        if (mounted.current) { attempt.current = null; setMessage(kind === 'queue-build' ? 'Build queued. Your current build continues until the boundary.' : 'Pending build canceled. Reservations released.'); }
      } else {
        setError(buildRefusal(result.code));
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
        if (result.code === 'conflict' || result.code === 'invalid') await refresh();
      }
    } catch { if (mounted.current) setError('This change could not be confirmed. Retry to confirm the same request.'); }
    finally { sending.current = false; end(); if (mounted.current) setBusy(false); }
  }
  // The try mode sends nothing: an Enter in a points field (a phone's one field submits the form by itself) does nothing there.
  function submit(event: FormEvent) { event.preventDefault(); if (trying) return; if (!pressHold.take()) void send('queue-build'); }
  /** The status line: a capped, raised or suggested line, else, with the free reset on, the points taken back from the current build. */
  const pointsStatus = pointsNote.text || (resetOn ? takenBackNote(owner.currentBuild.allocations, draft.allocation) : '');
  /** The reset's time in the pending build: "at 4:00 AM" (a time alone takes "at"; "tomorrow 4:00 AM" stands as it is). */
  const spentAt = /^\d/.test(effective) ? `at ${effective}` : effective;
  const usedOn = typeof owner.attributeResetUsedAtMs === 'number' ? dayText(owner.attributeResetUsedAtMs) : '';
  return <div className="planning-form">
    <div className="build-comparison">
      {/* Patch 1.9.2: Spend points (My gladiator's Attributes and stats, the away summary) brings the planner's heading (`data-plan-heading`)
          into view and gives it the focus. 2.0.4 part 3 Task 12: the section's own title is "Plan a build", so the form no longer repeats it;
          the planner's heading is Current build, or Revise pending build while a build is pending (whose Tab goes on into the form). */}
      <section data-testid="current-build"><h2 id={currentId} tabIndex={-1} data-plan-heading={owner.pendingBuild ? undefined : ''}>Current build</h2>
        <BuildSummary build={owner.currentBuild} inventory={owner.inventory}
        targetPriority={targeting ? currentPriority : undefined} /></section>
      {owner.pendingBuild && <section data-testid="pending-build"><h2>Pending build</h2><BuildSummary build={owner.pendingBuild.build} inventory={owner.inventory} freeReset={resetPending}
        targetPriority={targeting ? targetPriorityOf(owner.pendingBuild.build, currentPriority) : undefined} />
        {effective && <p>Effective {effective}</p>}
        {resetPending && <p className="build-reset-spent">{spentAt ? `The free reset is spent ${spentAt}, when this build takes effect.` : 'The free reset is spent when this build takes effect.'} Change or cancel the build before then and you keep it.</p>}
        <p>Reserved: {owner.pendingBuild.reservedMoney} gold · {owner.pendingBuild.reservedItemIds.length} equipment items</p>
        <button aria-disabled={busy || undefined} onClick={() => void send('cancel-build')}>Cancel pending build</button>
      </section>}
    </div>
    <form onSubmit={submit}>
      {/* Should the pending build go while this heading has the focus, the focus goes to Current build. */}
      {owner.pendingBuild && <h3 data-plan-heading="" tabIndex={-1} data-focus-fallback={currentId}>Revise pending build</h3>}
      <fieldset disabled={busy} className={styles.battlePlan}><legend className={styles.legend}>Class and battle plan
        {targeting && defaultPlan && <span className={styles.defaultPlan}>Default plan</span>}
      </legend>
        <div className="build-class"><p>Class: {title(draft.classId)}</p><ClassChips classId={draft.classId} /></div>
        <div className={targeting ? styles.selectors : undefined}>
          <div><label htmlFor="build-stance">Stance</label><select id="build-stance" value={draft.stance} onChange={e => update({ ...draft, stance: e.target.value as Stance })}>{Object.keys(rules.stances).map(value => <option key={value}>{value}</option>)}</select></div>
          <div><label htmlFor="build-potion">Health potion</label><select id="build-potion" value={healthPotionBelowOf(draft)} aria-describedby={potionHelpId}
            onChange={e => update({ ...draft, healthPotionBelow: Number(e.target.value) as HealthPotionBelow })}>
            {HEALTH_POTION_SHARES.map(share => <option key={share} value={share}>{share === 0 ? 'Never drink one' : `Below ${share}% health`}</option>)}
          </select></div>
        </div>
        <p id={potionHelpId} className="build-potion-help">In a fight your gladiator drinks a health potion by itself when its health falls below this share: one a fight, while you have potions ({healthPotions} now).{isRulesV3(rules) ? ` ${EVENING_POTIONS}` : ''} Saved with the build, as stance is: it applies from the next slot.</p>
        {targeting && <fieldset className={styles.targetChoices} aria-describedby={`${targetId}-help`}>
          <legend className={styles.targetLegend}><AtlasIcon frame="battle-plan" size={16} />Target priority</legend>
          <p id={`${targetId}-help`} className={styles.help}>Used in dungeon fights with more than one enemy.</p>
          {TARGET_PRIORITIES.map(priority => {
            const id = `${targetId}-${priority}`, copy = TARGET_TEXT[priority];
            return <label className={styles.targetChoice} key={priority} data-selected={draft.targetPriority === priority}>
              <input type="radio" name={targetId} value={priority} checked={draft.targetPriority === priority}
                aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`} onChange={() => update({ ...draft, targetPriority: priority })} />
              <span className={styles.targetCopy}><strong id={`${id}-label`}>{copy.label}</strong>
                <span id={`${id}-description`}>{copy.description}</span></span>
            </label>;
          })}
        </fieldset>}
      </fieldset>
      <fieldset disabled={busy}><legend>Attribute points · {owner.progression.earnedAttributePoints} earned</legend>
        {trying && <p className={styles.tryNote} role="status">{TRY_NOTE}</p>}
        <div className="build-counter-row">
          <p className="build-counter" role="status" data-done={left === 0}>{left === 0 ? `All ${earned} spent` : `${left} of ${earned} left`}</p>
          {!trying && left > 0 && <button type="button" ref={suggestButton} className="build-suggest" onClick={suggest}>Suggested for {title(draft.classId)}</button>}
        </div>
        {/* Task 12: a player with every point placed is told why the points cannot move (the raised line still says it for a typed number);
            beside an unused free reset, that the reset can move them once (fix round 1: never "placed points stay" beside the offer). */}
        {!trying && !resetOn && left === 0 && <p className={styles.allPlaced} role="status">{allPlacedNote(left, owner.attributeReset === 'available')}</p>}
        {isRulesV3(rules) && <p className={styles.pveTip}>
          <strong>PvE build tip</strong><span>{PVE_BUILD_TIPS[draft.classId]}</span>
        </p>}
        {compact && <AttributePicker value={picked} allocation={shownPoints} onChange={setPicked} />}
        <div className="build-points">{(compact ? [picked] : attributes).map(key => { const floor = floorOf(key), value = shownPoints[key];
          return <PointsStepper key={key} label={key} name={title(key)} value={value} floor={floor}
            help={attributeTips ? { row: help.hintRow(key), button: help.hintLabel(key, attributeTips[key], title(key)) } : undefined} cap={Math.max(floor, value + left)} minus={resetOn || trying} hold={pressHold}
            fieldProps={trying ? undefined : reviewed(pointsInvalid(key))} fallback={trying ? tryId : undefined} onFocus={() => { heldAtFocus.current[key] = value; }}
            onChange={(wanted, source) => (trying ? tryChange(key, wanted, source) : changePoints(key, wanted, source))} />; })}</div>
        <div className="build-points-status">
          <p className="build-points-note" role="status">{pointsStatus}</p>
          {pointsNote.undo && <button type="button" ref={undoButton} className="build-undo" onClick={undoSuggestion}>Undo</button>}
        </div>
        {/* Task 12: Try other points under the rows while the free reset is off; in the try mode it reads Back to my build, beside the dummy
            fight with the points tried (an opener of the practice dialog: closing it gives the focus back here). Should a new build version
            end the try mode under the focus, the focus goes to this button. */}
        {!resetOn && <div className={styles.tryRow}>
          <button type="button" id={tryId} className="outline-button" onClick={toggleTry}>{trying ? 'Back to my build' : 'Try other points'}</button>
          {trialPoints && onTryFight && <button type="button" className="outline-button" data-practice-button="" data-focus-fallback={tryId}
            onClick={() => onTryFight(draftBuild(owner, shownDraft))}><span><span aria-hidden="true">⚔</span> Fight the dummy with these points</span></button>}
        </div>}
        {compact && liveTable}
        <p>{resetOn ? RESET_NOTE : POINTS_NOTE}</p>
        {/* 2.0 balance (the approved mockup): the free reset in place of Respec while it can be used; the pending reset build says it uses it;
            once spent, Respec again with the day it was used. Without a reset (none granted, or an older server): Respec, a paid option to
            come (Avi, change round 1): shown gray and aria-disabled with the line that says so; it does nothing. */}
        {trying ? null : resetPending ? <div className="build-respec" data-testid="reset-pending"><span>This pending build uses your free reset: points can go down until it takes effect.</span></div>
          : owner.attributeReset === 'available' ? <div className="build-respec">
            <button type="button" className={resetOn ? 'build-reset-cancel' : 'build-reset-use'} aria-describedby={respecId} onClick={toggleReset}>{resetOn ? 'Cancel free reset' : 'Use free reset (once)'}</button>
            <span id={respecId}>{resetOn ? 'Free reset on: points can go down. Spent when this build takes effect.' : 'Free with 2.0, once: points can go down. Your class stays.'}</span></div>
          : <div className="build-respec"><button type="button" aria-disabled="true" aria-describedby={respecId}>Respec</button>
            <span id={respecId}>{owner.attributeReset === 'used' ? `Free reset used${usedOn ? ` on ${usedOn}` : ''}. Respec comes later as a paid option.` : 'Coming later as a paid option'}</span></div>}
      </fieldset>
      <BuildEquipment draft={draft} owner={owner} busy={busy} reviewId={equipmentInvalid ? reviewId : undefined} onChange={update} rules={rules} />
      {!compact && liveTable}
      {!valid.ok && <p id={reviewId} role="status">Review your build: {valid.reason}.</p>}
      {!trying && <button className="primary-button" disabled={!valid.ok} aria-disabled={busy || undefined} type="submit" aria-describedby={!valid.ok ? reviewId : undefined}>Queue build</button>}
      {targeting && <p className={styles.timing}>A fight already under way keeps its plan.</p>}
    </form>
    <p className="muted">Available gold: {owner.wallets.money - owner.reservedFees.money}. Reserved fees remain in your wallet until activation.</p>
    {message && <p ref={outcome} role="status" tabIndex={-1} {...target}>{message}</p>}
    {error && <p ref={outcome} role="alert" className="form-error" tabIndex={-1} {...target}>{error}</p>}
  </div>;
}
