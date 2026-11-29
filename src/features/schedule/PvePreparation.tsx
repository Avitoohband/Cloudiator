'use client';

import { useId } from 'react';
import type { ExpeditionId } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { healthPotionBelowOf } from '@domain/potions';
import { spareHealthPotions } from '../inventory/set-aside';
import styles from './PvePicker.module.css';

const TIPS = {
  expedition: 'Health carries between fights. Bring Health potions and gear that helps you survive the last fight.',
  standard: 'Bring a build that can survive the boss. Health potions can help you reach it.',
  challenge: 'Plan who will protect the party and who will deal damage. Bring Health potions for the boss.',
  deep: 'Wear armor that helps you reach the last fight. Carry Health potions for the run.',
};

export function PvePreparation({ kind, expeditionId, owner, open, onToggle, onOpenBattlePlan }: {
  kind: keyof typeof TIPS; expeditionId?: ExpeditionId; owner: OwnerState; open: boolean; onToggle(): void; onOpenBattlePlan?(): void;
}) {
  const detailsId = useId();
  const threshold = healthPotionBelowOf(owner.currentBuild);
  const potions = spareHealthPotions(owner);
  const setting = threshold === 0 ? 'Your battle plan has Health potions turned off.' : `You drink a Health potion below ${threshold}% Health.`;
  const available = potions === 0 ? 'You have no Health potions available.'
    : potions === 1 ? 'You have 1 Health potion available.' : `You have ${potions} Health potions available.`;
  return <div className={styles.preparation}>
    <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>Preparation</button>
    <div id={detailsId} hidden={!open}>
      <p>{TIPS[kind]}</p>
      {kind === 'expedition' && expeditionId === 'slatewater-ford' && owner.currentBuild.classId === 'duelist' &&
        <p>For a Duelist using a spear or bow, try a level-10 Iron helmet and level-5 Heavy armor from the Gold shop.</p>}
      <p>{onOpenBattlePlan ? <a href="#build-potion" aria-label="Health potion" onClick={event => {
        event.preventDefault();
        onOpenBattlePlan();
      }}>{setting}</a> : setting}</p>
      <p>{available}</p>
    </div>
  </div>;
}
