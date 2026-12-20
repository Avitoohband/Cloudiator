'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { naturalDirection, sortOrderLabel, type SortDirection, type SortKey } from './item-query';
import styles from './InventoryPanel.module.css';

/**
 * The search field and the Sort select above an item grid (Patch 1.9, the approved search mockup), shared by the Inventory and the
 * Shops. Escape clears a typed search (an empty field leaves Escape to close the menu as it always did); the × button clears it
 * and puts the focus back in the field. The Sort select turns gold when it is not on its default. Each panel names its search
 * landmark, field and Sort (`label`, `sortLabel`: "Search your items", "Sort the shops"), so the two in one menu are told apart.
 * The arrow beside Sort (Avi, 9 Dec 2026; approved mockup "Sort up or down") turns the order around: it points down for high to low or
 * newest first, up for low to high or A to Z, goes gold when turned from the sort's usual direction, and names the order ("Order: A to Z.
 * Turn it around"); a tap also shows that order under it for a moment. Choosing another sort starts it in its usual direction.
 * `children` end the row after the arrow: the Inventory's Select (2.0.4 part 3 Task 11); the Shops have none.
 */
export function ItemSearch({ query, setQuery, sorts, sort, setSort, direction, setDirection, label, sortLabel, children }: {
  query: string; setQuery(query: string): void; sorts: readonly [SortKey, string][]; sort: SortKey; setSort(sort: SortKey): void;
  direction: SortDirection; setDirection(direction: SortDirection): void; label: string; sortLabel: string; children?: ReactNode;
}) {
  const field = useRef<HTMLInputElement>(null);
  const changed = sort !== sorts[0][0] ? '' : undefined;
  const turned = direction !== naturalDirection(sort) ? '' : undefined, order = sortOrderLabel(sort, direction);
  const [tip, setTip] = useState(false), tipTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tipTimer.current), []);
  const turn = () => {
    setDirection(direction === 'asc' ? 'desc' : 'asc');
    setTip(true);
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setTip(false), 1400);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && query !== '') { event.preventDefault(); event.stopPropagation(); setQuery(''); }
  };
  return <div className={styles.searchRow}>
    <div className={styles.search} role="search" aria-label={label}>
      <svg className={styles.magnifier} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M10 10l4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
      <input ref={field} type="search" autoComplete="off" aria-label={label} placeholder="Search by name" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={onKeyDown} />
      {query !== '' && <button type="button" className={styles.clear} aria-label="Clear search" onClick={() => { setQuery(''); field.current?.focus(); }}>&times;</button>}
    </div>
    <label className={styles.sort} data-changed={changed}>Sort
      <select aria-label={sortLabel} value={sort} data-changed={changed} onChange={event => {
        const next = event.target.value as SortKey;
        setSort(next);
        setDirection(naturalDirection(next));
      }}>
        {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <button type="button" className={styles.sortDirection} aria-label={`Order: ${order}. Turn it around`} data-up={direction === 'asc' ? '' : undefined}
      data-flipped={turned} data-tip={tip ? '' : undefined} onClick={turn}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v15M6 13l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className={styles.sortTip} aria-hidden="true">{order}</span>
    </button>
    {children}
  </div>;
}

/**
 * What the grid shows when nothing matches: the typed text and a button that clears it. `filter` names the chosen filter chip when
 * it hides matches that All would show ("No match for “sword” in Armor"). Not a live region: `MatchCount` announces it, once.
 */
export function NoMatch({ query, clear, filter }: { query: string; clear(): void; filter?: string }) {
  return <div className={styles.noMatch}>
    <span>{filter ? 'No match for' : 'No items match'} &ldquo;<b>{query.trim()}</b>&rdquo;{filter ? ` in ${filter}` : ''}</span>
    <button type="button" onClick={clear}>Clear search</button>
  </div>;
}

/**
 * The line under the grid: how many items match the typed text (with no match, in the filter that hides matches, as `NoMatch`); `idle`
 * is what it says while nothing is typed. It stays mounted so the first count is announced.
 */
export function MatchCount({ count, query, idle = '', filter, noun = 'item' }: { count: number; query: string; idle?: string; filter?: string; noun?: string }) {
  const text = query.trim();
  return <p className={styles.matchCount} role="status">{text ? `${count} ${noun}${count === 1 ? '' : 's'} match “${text}”${count === 0 && filter ? ` in ${filter}` : ''}` : idle}</p>;
}
