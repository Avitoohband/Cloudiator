'use client';

// 2.0.9 part 1, the Activities menu: one scrolling list of every place (`activities.ts`), by group, with its schedule card picture. Go
// hands the row to the shell, which opens the Schedule or the Tournaments menu; nothing here sends a command.
import { useState } from 'react';
import type { Rules } from '@domain/types';
import { useClockMode } from '../../lib/clock-setting';
import { ActivityPicture } from '../schedule/cards/ActivityPicture';
import { cardByKey, deepTileDepth, pictureKey } from '../schedule/cards/activity-cards';
import { activityChips, activityRows, GROUP_LABELS, GROUPS, lockText, type ActivityFilter, type ActivityRow } from './activities';
import styles from './ActivitiesPanel.module.css';

export function ActivitiesPanel({ level, rules, onGo }: { level: number; rules: Rules; onGo(row: ActivityRow): void }) {
  const clock = useClockMode();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  // The cards (their names, levels and pictures) exist under the current rules only; an older answer is a moment before the newest.
  if (rules.version !== 'v4') return <p role="status">Loading activities…</p>;
  const rows = activityRows(rules, level, clock);
  const picture = (row: ActivityRow) => pictureKey(cardByKey(rules, row.key === 'tournaments' ? 'arena' : row.key), deepTileDepth(level, null));
  return <div className={styles.activities} data-activities="">
    <p className={styles.intro}>Every place your gladiator can go, the level it needs, and when it runs. Go opens your schedule with it chosen.</p>
    <div className={styles.chips} role="group" aria-label="Activity filters">
      {activityChips(rows).map(chip => <button key={chip.filter} type="button" aria-pressed={chip.filter === filter} data-sound-click=""
        onClick={() => setFilter(chip.filter)}>{chip.label}<span className={styles.count}>{chip.count}</span></button>)}
    </div>
    {GROUPS.filter(group => filter === 'all' || filter === group).map(group => <section key={group} aria-label={GROUP_LABELS[group]}>
      <h3 className={styles.group}>{GROUP_LABELS[group]}</h3>
      <ul className={styles.list}>
        {rows.filter(row => row.group === group).map(row => <li key={row.key} className={styles.row} data-locked={row.locked ? '' : undefined}>
          <span className={styles.picture}><ActivityPicture pictureKey={picture(row)} locked={row.locked} size="tile" /></span>
          <div className={styles.facts}>
            <h4>{row.name}</h4>
            <p className={styles.tags}>
              <span className={styles.level}>Level {row.level}</span><span>{row.who}</span><span>{row.when}</span><span>{row.stamina}</span>
            </p>
          </div>
          {row.locked ? <p className={styles.lock}>{lockText(row)}</p>
            : <button type="button" className={styles.go} aria-label={`Go: ${row.name}`} data-sound-click="" data-sound="open"
              onClick={() => onGo(row)}>Go <span aria-hidden="true">›</span></button>}
        </li>)}
      </ul>
    </section>)}
  </div>;
}
