import type { ReactNode } from 'react';
import type { BattleLog, BattlePotion, PartyBattleLog } from '@contracts/events';
import { replayPotions } from '../../game/replay-potions';
import { PotionArt } from '../inventory/PotionArt';
import styles from './ReplayPotions.module.css';

export function PotionChip({ drink }: { drink: Readonly<BattlePotion> | undefined }) {
  return drink ? <span className={styles.chip} data-potion-drinker={drink.drinkerId}>
    <PotionArt potion="health-potion" size={18} />
    <span>Drank a health potion · +{drink.healthAfter - drink.healthBefore}</span>
  </span> : null;
}

export function PotionTrack({ log, endMs, children }: { log: BattleLog | PartyBattleLog; endMs: number; children: ReactNode }) {
  return <div className={styles.track}>
    {children}
    <div className={styles.marks}>
      {replayPotions(log).map(drink => <span key={drink.sequence} title="Health potion" className={styles.mark}
        style={{ left: `${100 * drink.elapsedMs / endMs}%` }}>
        <PotionArt potion="health-potion" size={14} />
      </span>)}
    </div>
  </div>;
}
