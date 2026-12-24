'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { EquipmentSlot, Stance } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import type { PveRolePreset, PveRolesState, SavePveRoleCommand } from '@contracts/roles';
import { buildElementProfile, hasPveBow, PVE_ABILITIES, type PveAbilityId, type PveRoleId } from '@domain/pve-profile';
import { deriveStats } from '@domain/stats';
import type { Rules } from '@domain/types';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT, attemptOf, keepsAttempt } from '../../lib/api/command-attempt';
import type { GameGateway } from '../../lib/api/gateway';
import { itemLabel, SLOT_NAMES, statText } from '../character/equip-picker';
import { GEAR_SLOTS } from '../inventory/gear';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { presetFor, replaceRoleGear, roleBuild, roleGear, roleProgress, saveRoleCommand, usesBothHands } from './role-draft';
import { PVE_ABILITY_NAMES, PVE_ROLE_NAMES } from './role-text';
import { GearElements } from './element-preview';
import { PVE_GEAR_FALLBACK } from './role-xp';
import styles from './RolePicker.module.css';

const ROLE_ORDER = ['tank', 'summoner', 'buffer', 'ranger'] as const;
const ROLE_COPY: Record<PveRoleId, { purpose: string; build: string; tip: string }> = {
  tank: { purpose: 'Draw enemy attacks.', build: 'Try a sword, shield and Defensive stance.',
    tip: 'Keep your shield and armor within your load limit.' },
  summoner: { purpose: 'Call a spirit for extra damage.', build: 'Try a light weapon and armor.',
    tip: 'Compare attack speed as well as damage. Bring enough armor to finish the fight.' },
  buffer: { purpose: 'Strengthen your allies.', build: 'Try a light weapon and Balanced stance.',
    tip: 'Bring enough armor to stay in the fight. Ward helps your party take less damage.' },
  ranger: { purpose: 'Deal ranged damage with a bow.', build: 'Try a bow and light armor.',
    tip: 'Compare damage and attack speed before switching bows. Check how much protection your armor gives you.' },
};
const intervalSeconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const ABILITY_COPY: Record<PveAbilityId, string> = {
  'stand-firm': 'Draw single attacks for a short time and take less damage.',
  'shield-line': 'Reduce damage from enemy sweeps.',
  'call-ember-spirit': 'Call a spirit that deals Ember damage.',
  'call-frost-spirit': 'Call a spirit that deals Frost damage.',
  rally: 'Boost your party’s next attacks.', ward: 'Reduce the next hit on each ally.',
  longshot: 'Fire a stronger shot with your bow.', 'split-shot': 'Shoot a second enemy when one is in reach.',
};
const STANCES: Record<Stance, string> = { balanced: 'Balanced', offensive: 'Offensive', defensive: 'Defensive' };
const REQUIRE_LEVEL = 'Reach gladiator level 3 to choose a role.';
const SAVE_ERROR = 'Couldn’t save your role. Try again.';
const CHANGED = 'Your role changed elsewhere. Reload your role and try again.';

function Crest({ name }: { name: string }) {
  return hasAtlasFrame(name) ? <span className={styles.crest}><AtlasIcon frame={name} size={24} /></span> : null;
}

function EditGear({ owner, preset, disabled, onEdit }: {
  owner: OwnerState; preset: Extract<PveRolePreset, { gearMode: 'custom' }>; disabled: boolean; onEdit(preset: PveRolePreset): void;
}) {
  const update = (slot: EquipmentSlot, value: string) => onEdit({ ...preset,
    equipment: replaceRoleGear(owner, preset.equipment, slot, value || null) });
  const bothHands = usesBothHands(owner, preset.equipment.weapon);
  return <div className={styles.gear}>
    <label>Stance<select value={preset.stance} disabled={disabled}
      onChange={event => onEdit({ ...preset, stance: event.currentTarget.value as Stance })}>
      {(Object.keys(STANCES) as Stance[]).map(stance => <option key={stance} value={stance}>{STANCES[stance]}</option>)}
    </select></label>
    {GEAR_SLOTS.map(slot => {
      const choices = roleGear(owner, slot);
      const current = preset.equipment[slot];
      const missing = current !== null && !choices.some(choice => choice.id === current);
      return <label key={slot}>{SLOT_NAMES[slot]}
        <select value={current ?? ''} disabled={disabled || (slot === 'offHand' && bothHands)} onChange={event => update(slot, event.currentTarget.value)}>
          <option value="">Empty</option>
          {missing && <option value={current} disabled>Unavailable</option>}
          {choices.map(item => <option key={item.id} value={item.id}>{itemLabel(item)}</option>)}
        </select>
      </label>;
    })}
  </div>;
}

export function RolePicker({ owner, gateway, rules, onClose, onSaved }: {
  owner: OwnerState; gateway: GameGateway; rules: Rules; onClose(): void; onSaved(state: PveRolesState): void;
}) {
  const [state, setState] = useState<PveRolesState | null>(null);
  const [drafts, setDrafts] = useState<PveRolesState['presets']>({});
  const [roleId, setRoleId] = useState<PveRoleId | null>(null);
  const [detail, setDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [retryRead, setRetryRead] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const roleListScroll = useRef(0);
  const alive = useRef(false);
  const sending = useRef(false);
  const finished = useRef(false);
  const attempt = useRef<{ key: string; command: SavePveRoleCommand } | null>(null);
  const headingId = useId(), descriptionId = useId();

  useEffect(() => {
    alive.current = true;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        const next = await gateway.readPveRoles?.();
        if (!current) return;
        if (!next) { setError(SAVE_ERROR); return; }
        setState(next);
        setDrafts({});
        setRoleId(next.roleId);
      } catch {
        if (current) setError(SAVE_ERROR);
      } finally {
        if (current) setLoading(false);
      }
    };
    void load();
    return () => { current = false; };
  }, [gateway, retryRead]);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    if (dialog.current?.open) dialog.current.close();
    onClose();
  };
  const locked = (state?.level ?? owner.progression.level) < 3;
  const presets = { ...state?.presets, ...drafts };
  const preset = roleId === null ? null : presetFor(roleId, presets);
  const progress = roleId === null || !state ? null : state.progress[roleId];
  const rank = progress && roleProgress(progress);
  const invalidGear = preset?.gearMode === 'custom' && GEAR_SLOTS.some(slot => {
    const item = preset.equipment[slot];
    return item !== null && !roleGear(owner, slot).some(choice => choice.id === item);
  });
  const build = preset && roleBuild(owner, rules, preset.gearMode === 'custom' && !invalidGear ? preset : owner.currentBuild);
  const stats = build && deriveStats(build, rules);
  const weapon = build?.equipment.weapon;
  const showInterval = weapon && roleGear(owner, 'weapon').some(item => item.id === weapon.id);
  const bow = build && hasPveBow(build);

  function assign(id: PveRoleId | null) {
    if (sending.current) return;
    setRoleId(id);
    setDetail(true);
    setSaved('');
    setError('');
    if (window.matchMedia('(max-width: 700px)').matches) {
      if (!detail) roleListScroll.current = body.current?.scrollTop ?? 0;
      requestAnimationFrame(() => {
        if (body.current) body.current.scrollTop = 0;
        detailHeading.current?.focus({ preventScroll: true });
      });
    }
  }

  function edit(next: PveRolePreset) {
    if (!roleId || sending.current) return;
    setDrafts(previous => ({ ...previous, [roleId]: next }));
    setSaved('');
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || locked || sending.current || invalidGear) return;
    const key = JSON.stringify(saveRoleCommand(roleId, presets, state.revision, ''));
    const next = attemptOf(attempt.current, value => value.key === key,
      operationId => ({ key, command: saveRoleCommand(roleId, presets, state.revision, operationId) }), () => crypto.randomUUID());
    attempt.current = next;
    sending.current = true;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const result = await gateway.command<PveRolesState>(next.command);
      if (result.ok) {
        attempt.current = null;
        onSaved(result.value);
        if (alive.current) {
          setState(result.value);
          if (roleId !== null) setDrafts(previous => {
            const remaining = { ...previous };
            delete remaining[roleId];
            return remaining;
          });
          setSaved('Role saved for your next departure.');
        }
      } else if (alive.current) {
        if (!keepsAttempt(result.code)) attempt.current = null;
        if (result.code === 'conflict') {
          setError(CHANGED);
          const latest = await gateway.readPveRoles?.().catch(() => undefined);
          if (alive.current && latest) setState(latest);
        } else setError(result.code === 'daily-limit' ? DAILY_CHANGES_TEXT : result.code === 'action-limit' ? ACTION_LIMIT_TEXT
          : result.code === 'level-required' ? REQUIRE_LEVEL : SAVE_ERROR);
      }
    } catch {
      if (alive.current) setError(SAVE_ERROR);
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={headingId} aria-describedby={descriptionId}
    onClose={finish} onCancel={event => { event.preventDefault(); if (!sending.current) finish(); }}>
    <form className={styles.form} data-detail={detail ? 'true' : undefined} onSubmit={submit} aria-busy={loading || busy}>
      <header className={styles.header}>
        <h2 ref={heading} tabIndex={-1} id={headingId}>Choose a role</h2>
        <button type="button" className={styles.close} data-sound="close" aria-label="Close" onClick={finish} disabled={busy}>×</button>
      </header>
      <div className={styles.body} ref={body}>
        <p className={styles.intro} id={descriptionId}>For expeditions and dungeons.</p>
        {locked && <p>{REQUIRE_LEVEL}</p>}
        {loading ? <p role="status">Loading…</p> : state && <div className={styles.layout}>
          <div className={styles.roles} role="group" aria-label="PvE roles">
            {([null, ...ROLE_ORDER] as const).map(id => <label key={id ?? 'none'} className={styles.choice} data-selected={roleId === id || undefined}>
              <input type="radio" name="pve-role" aria-label={id ? PVE_ROLE_NAMES[id] : 'No role'} checked={roleId === id}
                disabled={busy} onChange={() => assign(id)} onClick={() => { if (roleId === id) assign(id); }} />
              {id && <Crest name={`pve-role-${id}`} />}
              <span><strong>{id ? PVE_ROLE_NAMES[id] : 'No role'}</strong>{id && <>
                <span className={styles.level}>Level {state.progress[id].level}</span>
                <small>{ROLE_COPY[id].purpose}</small>
              </>}</span>
            </label>)}
          </div>
          <section key={roleId ?? 'none'} className={styles.detail} aria-label={roleId ? PVE_ROLE_NAMES[roleId] : 'No role'}>
            {roleId && preset && progress ? <>
              <div className={styles.roleHead}><Crest name={`pve-role-${roleId}`} />
                <h3 ref={detailHeading} tabIndex={-1}>{PVE_ROLE_NAMES[roleId]}</h3><span>Level {progress.level}</span></div>
              {rank ? <div className={styles.rank}><p>{rank.xp} / {rank.next} role XP</p>
                <progress max={rank.next} value={rank.xp} aria-label="Role XP" /></div> : <p>Mastered</p>}
              <fieldset className={styles.abilities} disabled={locked || busy}>
                <legend>Abilities</legend><p>Choose one ability.</p>
                {PVE_ABILITIES[roleId].map((ability, index) => {
                  const lockedAbility = index === 1 && progress.level < 3;
                  return <label key={ability} className={styles.choice} data-selected={preset.abilityId === ability || undefined}>
                    <input type="radio" name="pve-ability" checked={preset.abilityId === ability} disabled={lockedAbility}
                      aria-label={PVE_ABILITY_NAMES[ability]} onChange={() => edit({ ...preset, abilityId: ability })} />
                    <Crest name={`pve-ability-${ability}`} />
                    <span><strong>{PVE_ABILITY_NAMES[ability]}</strong><small>{ABILITY_COPY[ability]}</small>
                      {lockedAbility && <small className={styles.level}>Level 3 needed</small>}</span>
                  </label>;
                })}
              </fieldset>
              <fieldset className={styles.build} disabled={locked || busy}>
                <legend>PvE build</legend>
                <p className={styles.gearTip}><strong>Gear tip</strong><span>{ROLE_COPY[roleId].tip}</span></p>
                <p>{ROLE_COPY[roleId].build}</p>
                {roleId === 'ranger' && !bow && <p>Equip a bow to use Ranger abilities.</p>}
                <div className={styles.buildActions}>
                  <button type="button" aria-pressed={preset.gearMode === 'worn'}
                    onClick={() => edit({ ...preset, gearMode: 'worn' })}>Use worn gear</button>
                  <button type="button" aria-pressed={preset.gearMode === 'custom'} onClick={() => {
                    if (preset.gearMode !== 'custom') edit({ abilityId: preset.abilityId, gearMode: 'custom',
                      stance: preset.stance ?? owner.currentBuild.stance, equipment: { ...(preset.equipment ?? owner.currentBuild.equipment) } });
                  }}>Set PvE gear</button>
                </div>
                {preset.gearMode === 'custom' && <EditGear owner={owner} preset={preset} disabled={busy || locked} onEdit={edit} />}
                {invalidGear && <p role="status">{PVE_GEAR_FALLBACK}</p>}
                {stats && <dl className={styles.stats}>
                  <div><dt>Damage</dt><dd>{statText(stats.weaponDamage)}</dd></div>
                  {showInterval && <div><dt>Attack interval</dt><dd>{intervalSeconds.format(stats.weaponIntervalMs / 1000)} s</dd></div>}
                  <div><dt>Armor</dt><dd>{statText(stats.armor)}</dd></div>
                  <div><dt>Load</dt><dd>{statText(stats.load)} / {statText(stats.loadCapacity)}</dd></div>
                  <div><dt>Efficiency</dt><dd>{Math.round(stats.efficiency * 100)}%</dd></div>
                </dl>}
                {build && <GearElements profile={buildElementProfile(build)} />}
                <p>Entry stamina uses worn gear.</p>
              </fieldset>
            </> : <>
              <h3 ref={detailHeading} tabIndex={-1}>No role</h3>
              <p className={styles.gearTip}><strong>Gear tip</strong><span>A one-handed weapon and shield can help you last through several fights.</span></p>
            </>}
          </section>
        </div>}
      </div>
      <footer className={styles.footer}>
        {detail && <button type="button" className={styles.back} data-sound="cancel" disabled={busy} onClick={() => {
          setDetail(false);
          requestAnimationFrame(() => {
            if (body.current) body.current.scrollTop = roleListScroll.current;
            dialog.current?.querySelector<HTMLInputElement>('input[name="pve-role"]:checked')?.focus({ preventScroll: true });
          });
        }}>Back</button>}
        <div className={styles.outcome}><p role="status">{saved}</p>{error && <p role="alert">{error}</p>}</div>
        {!state && !loading && <button type="button" onClick={() => setRetryRead(value => value + 1)}>Try again</button>}
        <button className={styles.save} type="submit" disabled={locked || !state || !!invalidGear} aria-disabled={busy || undefined}>
          {busy ? 'Saving role…' : 'Save role'}
        </button>
      </footer>
    </form>
  </dialog>;
}
