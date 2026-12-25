'use client';

// Plan a build's live Before / After table and the phone attribute picker (2.0.4 part 2; Avi approved the mockup).
import type { Attributes } from '@contracts/commands';
import { useHelpHints } from '../character/stat-hints';
import tipStyles from '../character/stat-tip.module.css';
import type { LiveStatRow } from './live-stats';
import styles from './BattlePlan.module.css';

export type AttributeKey = keyof Attributes;
const ATTRIBUTES = [['strength', 'Str'], ['agility', 'Agi'], ['vitality', 'Vit'], ['endurance', 'End'], ['precision', 'Pre']] as const;
const ARROWS = { up: '▲', down: '▼' } as const;

export function LiveStats({ rows, stale }: { rows: readonly LiveStatRow[]; stale: boolean }) {
  const { hintRow, hintLabel } = useHelpHints();
  return <table className={stale ? `${styles.live} ${styles.liveStale}` : styles.live} aria-label="Live stats" data-live-stats aria-disabled={stale || undefined}>
    <thead><tr><th scope="col">Live stats</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.key} data-change={row.change}>
      <th scope="row" {...(row.tip ? { className: tipStyles.anchor, ...hintRow(row.label) } : {})}>{row.tip ? hintLabel(row.label, row.tip) : row.label}</th><td>{row.before}</td>
      <td>{row.after}{row.arrow && row.change !== 'same' && <> <b aria-label={row.change}>{ARROWS[row.arrow]}</b></>}</td>
    </tr>)}</tbody>
  </table>;
}

export function AttributePicker({ value, allocation, onChange }: { value: AttributeKey; allocation: Attributes; onChange(key: AttributeKey): void }) {
  return <div role="group" aria-label="Choose an attribute" className={styles.picker}>
    {ATTRIBUTES.map(([key, short]) => <button key={key} type="button" aria-pressed={key === value}
      aria-label={`${short} ${allocation[key]} · ${key[0].toUpperCase()}${key.slice(1)}`} onClick={() => onChange(key)}>{short} {allocation[key]}</button>)}
  </div>;
}
