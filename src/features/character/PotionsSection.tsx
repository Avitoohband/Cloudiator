'use client';
// 2.0.3 Potions place (Avi, 2026-12-08: "one place to mange potions for stamina and health, auto consume for both"; the mockup approved
// 2026-12-11): My gladiator's own Potions section. The stamina potion with its Drink (the same drink as beside the stamina bar), the switch
// that drinks one by itself before an activity that would rest for stamina, and the health potion's share in a fight (the battle plan's own
// setting, queued from here with only the share changed).
import { useEffect, useId, useRef, useState } from 'react';
import type { GameCommand, Phase } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { HEALTH_POTION_SHARES, type HealthPotionBelow } from '@domain/potions';
import { RULES_V1 } from '@domain/rules-v1';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { ClockMode } from '../../lib/clock-setting';
import { timeOfDay } from '../../lib/time-format';
import { buildRefusal } from '../build/build-refusal';
import { PotionArt } from '../inventory/PotionArt';
import { StaminaPotionControl } from '../inventory/StaminaPotionControl';
import type { useStaminaDrink } from '../inventory/useStaminaDrink';
import { activityCosts, autoPotionsOf, partVerdicts } from '../schedule/rest-stamina';
import type { PlannedKind } from '../schedule/stamina-text';
import { autoStateLine, healthHelp, healthShareCommand, healthShareOf, healthShareToTurnOn, switchRefusal } from './potions-section';
import styles from './PotionsSection.module.css';

type AutoCommand = Extract<GameCommand, { kind: 'set-auto-stamina-potions' }>;
type Note = { kind: 'status' | 'alert'; text: string } | null;
const SLOT_MS = RULES_V1.clock.slotMs;
const PHASES = RULES_V1.clock.phases;
const SHARE_TEXT: Record<HealthPotionBelow, string> = { 0: 'Never drink one', 25: 'Below 25% health', 40: 'Below 40% health', 60: 'Below 60% health' };
const SAVED_SHARE = 'Saved. It counts from your next activity, as a battle plan change does.';

/** The next part of the day plan and what it will do (unknown while a rotation plans the days: the calendar is not read here). */
function nextPart(owner: OwnerState, nowMs: number, rules: Rules): { phase: Phase; kind: PlannedKind; verdict: ReturnType<typeof partVerdicts>[Phase] } | null {
  if (owner.rotationVersion || !Number.isFinite(nowMs)) return null;
  const phase = PHASES[(Math.floor(nowMs / SLOT_MS) + 1) % PHASES.length], choice = owner.schedule[phase];
  if (choice.kind === 'rest') return null;
  const verdicts = partVerdicts({ nowMs, owner, day: owner.schedule, costs: activityCosts(owner, rules), rules, tournamentOptIn: owner.tournamentOptIn,
    potions: autoPotionsOf(owner) });
  return { phase, kind: choice.kind, verdict: verdicts[phase] };
}

export function PotionsSection({ owner, gateway, refresh, preview, nowMs, clock, rules, drinking, onPlan }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; preview: boolean; nowMs: number; clock: ClockMode; rules: Rules;
  drinking: ReturnType<typeof useStaminaDrink>; onPlan(): void;
}) {
  const switchHelp = useId(), shareHelp = useId();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const auto = owner.autoStaminaPotions === true;
  const reserved = new Set(owner.pendingBuild?.reservedItemIds ?? []);
  const units = (catalogId: string) => owner.inventory.filter(item => item.catalogId === catalogId && item.reservation === null && !reserved.has(item.id))
    .reduce((sum, item) => sum + item.quantity, 0);
  const stamina = units('stamina-potion'), health = units('health-potion');

  // The switch: a free change, sent as the tournament opt-in is (the same request again after a failure the server may have kept).
  const [switching, setSwitching] = useState(false), [switchNote, setSwitchNote] = useState<Note>(null);
  // The position shown while the request runs (Avi, 19 Dec: the switch must move at once); it goes back to the saved value when it ends.
  const [shownAuto, setShownAuto] = useState<boolean | null>(null);
  const autoOn = shownAuto ?? auto;
  const attempt = useRef<AutoCommand | null>(null), sending = useRef(false);
  async function toggle() {
    if (sending.current) return;
    const enabled = !auto;
    const command: AutoCommand = attempt.current?.enabled === enabled ? attempt.current
      : { kind: 'set-auto-stamina-potions', operationId: crypto.randomUUID(), enabled };
    attempt.current = command;
    sending.current = true; setSwitching(true); setSwitchNote(null); setShownAuto(enabled);
    try {
      const result = await gateway.command<unknown>(command);
      if (!mounted.current) return;
      if (result.ok) { attempt.current = null; await refresh(); if (mounted.current) setSwitchNote({ kind: 'status', text: 'Saved.' }); return; }
      if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
      setSwitchNote({ kind: 'alert', text: switchRefusal(result.code) });
    } catch {
      if (mounted.current) setSwitchNote({ kind: 'alert', text: switchRefusal('unavailable') });
    } finally {
      sending.current = false;
      if (mounted.current) { setSwitching(false); setShownAuto(null); }
    }
  }

  // The health share: the battle plan queued with only the share changed.
  const saved = healthShareOf(owner);
  const [sharing, setSharing] = useState(false), [shareNote, setShareNote] = useState<Note>(null);
  // Shown at once while the request runs, and the last level chosen here (kept while the switch is off).
  const [shownShare, setShownShare] = useState<HealthPotionBelow | null>(null), [lastShare, setLastShare] = useState<HealthPotionBelow | null>(null);
  const share = shownShare ?? saved, healthOn = share !== 0, levelShown = healthShareToTurnOn(share, lastShare);
  const shareSending = useRef(false);
  async function changeShare(below: HealthPotionBelow) {
    if (shareSending.current || below === saved) return;
    // Turning off remembers the saved level to come back to (never a level that was not saved).
    if (below === 0 && saved !== 0) setLastShare(saved);
    shareSending.current = true; setSharing(true); setShareNote(null); setShownShare(below);
    try {
      const result = await gateway.command(healthShareCommand(owner, below, crypto.randomUUID()));
      if (!mounted.current) return;
      if (result.ok) { await refresh(); if (mounted.current) setShareNote({ kind: 'status', text: SAVED_SHARE }); return; }
      setShareNote({ kind: 'alert', text: buildRefusal(result.code) });
      if (result.code === 'conflict' || result.code === 'invalid') await refresh();
    } catch {
      if (mounted.current) setShareNote({ kind: 'alert', text: buildRefusal('unavailable') });
    } finally {
      shareSending.current = false;
      if (mounted.current) { setSharing(false); setShownShare(null); }
    }
  }

  const allowance = owner.staminaPotions;
  const state = auto && allowance ? autoStateLine({ units: stamina, drunkToday: allowance.drunkToday, next: nextPart(owner, nowMs, rules),
    nextGameDay: timeOfDay(allowance.nextGameDayAtMs, clock).replace(' ', ' ') }) : null;
  return <div className={styles.potions} data-potions-section="">
    <p className={styles.intro}>Your potions in one place. Your gladiator can drink both kinds by itself.</p>
    <div className={styles.card} data-potion-card="stamina">
      {allowance ? <StaminaPotionControl owner={owner} nowMs={nowMs} clock={clock} busy={drinking.busy} drink={() => void drinking.drink()} compact sounds />
        : <div className={styles.row}><PotionArt potion="stamina-potion" size={28} /><b>Stamina potion ×{stamina}</b></div>}
      {drinking.message && <p role="status">{drinking.message}</p>}{drinking.error && <p role="alert">{drinking.error}</p>}
      {drinking.retry && <button type="button" aria-disabled={drinking.busy || undefined} data-sound={drinking.busy ? undefined : 'none'} onClick={() => void drinking.drink()}>Retry request</button>}
      <label className={styles.switch}>
        <input type="checkbox" role="switch" checked={autoOn} disabled={preview} aria-disabled={switching || undefined} aria-describedby={switchHelp}
          onChange={() => { if (!switching) void toggle(); }} />
        <span><b>Drink one by itself before an activity</b>
          <span id={switchHelp} className={styles.help}>When your next activity needs more stamina than your gladiator has, it drinks a stamina potion instead of resting. These count toward the 2 a game day.</span></span>
      </label>
      {preview && <p className={styles.help}>This preview cannot change it.</p>}
      {state && <p className={styles.state} data-tone={state.tone} data-testid="auto-stamina-state">{state.text}</p>}
      <p role={switchNote?.kind === 'alert' ? 'alert' : 'status'} className={styles.note}>{switchNote?.text ?? ''}</p>
    </div>
    <div className={styles.card} data-potion-card="health">
      <div className={styles.row}>
        <PotionArt potion="health-potion" size={28} />
        <div className={styles.summary}><b>Health potion ×{health}</b><p className="muted">Drunk in a fight, at most one a fight</p></div>
      </div>
      <div className={styles.fightRow}>
        <label className={`${styles.switch} ${styles.inline}`}>
          <input type="checkbox" role="switch" checked={healthOn} disabled={preview} aria-disabled={sharing || undefined} aria-describedby={shareHelp}
            onChange={() => { if (!sharing) void changeShare(healthOn ? 0 : healthShareToTurnOn(saved, lastShare)); }} />
          <span><b>Drink one by itself in a fight</b></span>
        </label>
        <select className={styles.level} aria-label="Health level to drink at" value={healthOn ? share : levelShown} disabled={preview || !healthOn}
          aria-disabled={sharing || undefined} aria-describedby={shareHelp}
          onChange={event => { if (!sharing) void changeShare(Number(event.target.value) as HealthPotionBelow); }}>
          {HEALTH_POTION_SHARES.filter(below => below !== 0).map(below => <option key={below} value={below}>{SHARE_TEXT[below]}</option>)}
        </select>
      </div>
      <p id={shareHelp} className={styles.help}>{healthHelp(share)}</p>
      {preview && <p className={styles.help}>This preview cannot change it.</p>}
      {!preview && <button type="button" className={styles.link} onClick={onPlan}>Open Plan a build <span aria-hidden="true">›</span></button>}
      <p role={shareNote?.kind === 'alert' ? 'alert' : 'status'} className={styles.note} data-tone={shareNote?.kind === 'status' ? 'ok' : undefined}>{shareNote?.text ?? ''}</p>
    </div>
    <p className={styles.help}>Need more? Shops › Potions (the Healer, for gold).</p>
  </div>;
}
