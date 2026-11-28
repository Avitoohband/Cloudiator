'use client';

import { useId } from 'react';
import type { DungeonSiteId } from '@contracts/commands';
import type { ReactNode } from 'react';
import styles from './PvePicker.module.css';

export const HARD_DUNGEON_LOCK = 'Win this dungeon on Normal to unlock Hard.';
export const HARD_DEPTH_LOCK = 'Win this depth on Normal to unlock Hard.';
export const HARD_CHALLENGE_HINT = 'Needs 2 players. A lone player falls back to Standard on Hard.';
export const HARD_REST_NOTICE = 'Hard was locked at departure. Your gladiator rested.';

const DUNGEON_BOSS: Record<DungeonSiteId, string> = {
  'wolf-den': 'The Alpha of the Den attacks faster after half Health.',
  'raider-stronghold': 'The Raider Warlord attacks faster after half Health.',
  'troll-hall': 'The Troll King attacks faster after half Health.',
  'siltgate-cistern': 'The Sluicekeeper sweeps more often.',
  'ashvault-foundry': 'The Bellows Heart starts hitting the whole party sooner.',
  'skychain-bastion': 'The Chain Marshal sweeps more often and still follows up on the weakest fighter.',
};

export function HardDifficulty({ hard, locked, disabled, onChange, children }: {
  hard: boolean; locked: string | null; disabled?: boolean; onChange(hard: boolean): void; children?: ReactNode;
}) {
  const name = useId(), lockId = `${name}-lock`;
  return <fieldset className={styles.difficulty} disabled={disabled} aria-describedby={locked ? lockId : undefined}>
    <legend>Difficulty</legend>
    <div className={styles.difficultyChoices}>
      <label><input type="radio" name={name} checked={!hard} onChange={() => onChange(false)} />Normal</label>
      <label><input type="radio" name={name} checked={hard} disabled={locked !== null} onChange={() => onChange(true)} />Hard</label>
    </div>
    {locked && <p id={lockId}>{locked}</p>}
    {children}
  </fieldset>;
}

export function HardDungeonDetails({ dungeonId, bonusUsed, fullRewards }: {
  dungeonId: DungeonSiteId; bonusUsed: boolean; fullRewards: boolean;
}) {
  const reward = !fullRewards ? 'Better gear requires full dungeon rewards.'
    : bonusUsed ? 'Your weekly Hard dungeon bonus is used. This run gives the usual boss loot.'
      : 'Your first Hard dungeon boss win each week can drop higher-rarity gear when you qualify for full rewards.';
  return <><p>{DUNGEON_BOSS[dungeonId]}</p><p>{reward}</p></>;
}
