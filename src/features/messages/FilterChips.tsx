'use client';

// 2.0.4 part 2: the filter chips of the Messages and Notifications tabs (approved mockup, handoff section A). Each chip is a real button with a
// pressed state; its badge counts the rows loaded so far that are new, and its accessible name says so ("Admin, 2 new").
import { FILTER_LABEL } from './filters';
import { badgeText } from './messages';
import styles from './messages.module.css';

export function FilterChips<F extends keyof typeof FILTER_LABEL>({ label, filters, value, counts, onChange }: {
  label: string; filters: readonly F[]; value: F; counts: Record<F, number>; onChange(filter: F): void;
}) {
  return <div role="group" aria-label={label} className={styles.filters}>
    {filters.map(filter => {
      const n = counts[filter] ?? 0;
      const shown = badgeText(n);
      return <button key={filter} type="button" className={styles.filter} data-filter={filter} aria-pressed={value === filter}
        aria-label={n > 0 ? `${FILTER_LABEL[filter]}, ${n} new` : FILTER_LABEL[filter]} onClick={() => onChange(filter)}>
        <span aria-hidden="true">{FILTER_LABEL[filter]}</span>{shown && <span className={styles.filterBadge} data-filter-badge aria-hidden="true">{shown}</span>}
      </button>;
    })}
  </div>;
}
