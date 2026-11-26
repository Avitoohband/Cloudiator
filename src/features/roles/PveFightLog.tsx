'use client';

import { useId, useMemo, useState } from 'react';
import type { BattleLog, PartyBattleLog } from '@contracts/events';
import { PVE_ABILITIES } from '@domain/pve-profile';
import { replayAttackLine, replayLines } from '../../game/replay';
import { clockText } from '../../game/trip-replay';
import { PVE_ABILITY_NAMES, PVE_ELEMENT_NAMES } from './role-text';
import styles from './RoleDetails.module.css';

type Fight = BattleLog | PartyBattleLog;

export function pveFightLines(log: Fight, appliedEvents: number, abilitiesOnly: boolean) {
  const names = new Map(log.participants.map(player => [player.id, player.name]));
  const ordinary = new Map(('winnerId' in log && !abilitiesOnly ? replayLines(log) : []).map(line => [line.sequence, line.text]));
  const name = (id: string) => names.get(id) ?? '';
  return log.events.slice(0, appliedEvents).flatMap(event => {
    const lines: string[] = [];
    if (event.kind === 'ability') {
      const ability = PVE_ABILITY_NAMES[event.ability];
      const target = event.targetId && name(event.targetId);
      lines.push(`${name(event.casterId)} uses ${ability}${target ? ` on ${target}` : ''}.`);
    } else if (event.kind === 'attack' && (!abilitiesOnly || event.pveAbility || event.protection)) {
      const target = name(event.defenderId);
      if ('targetReason' in event && event.targetReason && !abilitiesOnly) {
        const reason = event.targetReason === 'hardest-hitter' ? 'hardest hitter' : 'fastest attacker';
        lines.push(`${name(event.attackerId)} targets ${target} (${reason}).`);
      }
      if (event.pveAbility && PVE_ABILITIES.summoner.some(ability => ability === event.pveAbility?.ability)) {
        lines.push(`${name(event.pveAbility.sourceId)}’s spirit strikes ${target}.`);
      }
      if (event.hit && event.elemental?.damage) {
        const split = `${event.elemental.damage} ${PVE_ELEMENT_NAMES[event.elemental.element]}`;
        lines.push(`${target} takes ${event.damage} damage (${split}).`);
      } else lines.push(replayAttackLine(event, name).text);
      if (event.protection) {
        lines.push(`${target} blocks ${event.protection.prevented} damage with ${PVE_ABILITY_NAMES[event.protection.ability]}.`);
      }
    }
    const standard = ordinary.get(event.sequence);
    const displayed = lines.map((text, index) => ({ key: `${event.sequence}:${index}`, elapsedMs: event.elapsedMs, text }));
    if (standard && event.kind !== 'attack') {
      displayed.push({ key: `${event.sequence}:standard`, elapsedMs: -1, text: standard });
    }
    return displayed;
  });
}

export function PveFightLog({ log, appliedEvents, showTitle = true }: { log: Fight; appliedEvents: number; showTitle?: boolean }) {
  const [abilitiesOnly, setAbilitiesOnly] = useState(false);
  const id = useId();
  const lines = useMemo(() => pveFightLines(log, appliedEvents, abilitiesOnly), [log, appliedEvents, abilitiesOnly]);
  return <section className={styles.fightLog} aria-labelledby={showTitle ? id : undefined}>
    {showTitle && <h3 id={id}>Fight log</h3>}
    <label><input type="checkbox" checked={abilitiesOnly} onChange={event => setAbilitiesOnly(event.target.checked)} />Role abilities only</label>
    <ol aria-label="Fight log">
      {lines.map(line => <li key={line.key}>
        {line.elapsedMs >= 0 && <><time dateTime={`PT${line.elapsedMs / 1000}S`}>{clockText(line.elapsedMs)}</time>{' '}</>}{line.text}
      </li>)}
    </ol>
  </section>;
}
