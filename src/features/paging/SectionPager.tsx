'use client';

// Patch 1.9 Task 30: a panel that is a stack of different things (My gladiator, Inventory and shops) shows one named section at a
// time. Fix round 1 (I5), as the approved mockup draws it: there is one bottom bar at a time.
// - `SectionStrip`, under the panel's title, is the section navigation everywhere. 2.0.4 part 3 (design Decision 3, the menus mockup's
//   page head): the section's name as a heading, a small "‹ 3 / 9 ›" beside it (named "Previous section: Inventory", "Next section:
//   Shops"), and under them a row of labelled tabs (`role="tablist"`, the short name shown, the full name read; one tab in the tab order;
//   ← → wrap, Home and End jump). It is the `nav` named "Sections", owns ← and → in the panel (never in a control that uses the arrows
//   itself, the tabs included) and says the section after a move ("Attributes and stats, section 3 of 5"). On a narrow strip the chosen
//   tab is scrolled to the middle of the row after a change.
// - `SectionPager` is the optional bottom bar ("‹ Level and stamina · 3 of 5 · Worn equipment ›", the `nav` named "Section bar"). Render
//   it, in a `PanelFooter`, only in a section that has no paged list or grid of its own; in a section with one, the bottom bar is
//   that list's `Pager`.
// `index` is 0-based everywhere. `PageDots` stays for list paging only.
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { usePageKeys } from './usePageKeys';
import { useCompactLayout } from './useCompactLayout';
import { useMenuPrefs } from '../shell/menu-prefs';
import styles from './paging.module.css';

/**
 * A section: its id, its full name (the heading and the tab's accessible name), the tab's short text, and a "new" dot. 2.0.4 part 3
 * (Task 5): an optional `mark` after the name, the tab's description (the Schedule's "In use", "From 7:00 AM", and "Level 5" on a
 * locked plan, which also shows 🔒). Task 7: the `badge` dot's words ("New", or the words given, such as "New looks") are the tab's
 * description, as a mark's are, so a screen reader hears them while the tab's name stays the section's (`sectionTab` finds it exactly).
 */
export type Section = { id: string; name: string; short?: string; badge?: boolean | string; mark?: { kind: 'in' | 'next' | 'lock'; text: string } };

const neighbours = (sections: readonly Section[], index: number) => {
  const at = Math.min(Math.max(0, index), Math.max(0, sections.length - 1));
  return { at, prev: at > 0 ? sections[at - 1] : null, next: at < sections.length - 1 ? sections[at + 1] : null };
};

/** The tab a key on a section tab goes to: → and ← wrap around, Home and End jump to the ends; any other key is not the tabs'. */
export function tabKey(key: string, index: number, count: number): number | null {
  if (count < 1) return null;
  switch (key) {
    case 'ArrowRight': return (index + 1) % count;
    case 'ArrowLeft': return (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

/**
 * Brings tab `index` to the middle of the tab row when the row scrolls. Only the row's own scrollLeft moves (the row is its tabs' offset
 * parent, `.tabs`): no scrollIntoView, which also scrolled the menu body back up to the strip after a panel had scrolled it (Task 5 fix
 * round 1: My gladiator's Spend points, whose Plan a build heading must stay at the top).
 */
function centreTab(list: HTMLElement | null, index: number) {
  const tab = list?.querySelectorAll<HTMLElement>('[role="tab"]')[index];
  if (list && tab && list.scrollWidth > list.clientWidth) list.scrollLeft = tab.offsetLeft + tab.offsetWidth / 2 - list.clientWidth / 2;
}

/** The section navigation under the panel's title. */
export function SectionStrip({ sections, index, onGo }: { sections: readonly Section[]; index: number; onGo(index: number): void }) {
  const nav = useRef<HTMLElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const markId = useId();
  const count = sections.length;
  const { at, prev, next } = neighbours(sections, index);
  const [status, setStatus] = useState('');
  const last = useRef(at);
  /** The tab a key asked for: it takes the focus once it shows (a refused move leaves the focus where it is). */
  const focusTab = useRef<number | null>(null);
  // Task 2 fix round 1 (design Decision 3, "the row centres the active tab on narrow screens"): a strip that mounts on a later section (a
  // reopened menu, the Shop entry, Plan a build) starts with its chosen tab in the middle of a row that scrolls.
  useLayoutEffect(() => { centreTab(row.current, last.current); }, []);
  useEffect(() => {
    if (at === last.current) return;
    last.current = at;
    setStatus(`${sections[at]?.name ?? ''}, section ${at + 1} of ${count}`);
    // After a change, never on the first render: the chosen tab to the middle of a row that scrolls (nothing moves when all tabs fit).
    centreTab(row.current, at);
    const tab = row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[at];
    if (focusTab.current === at) tab?.focus({ preventScroll: true });
    focusTab.current = null;
  }, [at, count, sections]);
  const back = () => { if (prev) onGo(at - 1); };
  const forward = () => { if (next) onGo(at + 1); };
  usePageKeys(nav, { ArrowLeft: back, ArrowRight: forward }, count > 1);
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const to = tabKey(event.key, at, count);
    if (to === null) return;
    // The tabs' own keys: the nav's ← → (usePageKeys) must not move a second time.
    event.preventDefault();
    event.stopPropagation();
    if (to === at) return;
    focusTab.current = to;
    onGo(to);
  };
  // A focus that leaves the tabs drops a key's pending request.
  const onRowBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) focusTab.current = null;
  };
  return (
    <nav ref={nav} className={styles.strip} aria-label="Sections" data-section-strip="">
      <h2 className={styles.stripName} data-section-name="">{sections[at]?.name}</h2>
      {count > 1 && <>
        <div className={styles.turn}>
          <button type="button" className={styles.stripMove} aria-label={prev ? `Previous section: ${prev.name}` : 'Previous section'} aria-disabled={!prev}
            data-sound={prev ? 'cancel' : undefined} onClick={back}>‹</button>
          <span>{`${at + 1} / ${count}`}</span>
          <button type="button" className={styles.stripMove} aria-label={next ? `Next section: ${next.name}` : 'Next section'} aria-disabled={!next}
            onClick={forward}>›</button>
        </div>
        <div ref={row} className={styles.tabs} role="tablist" aria-label="Section tabs" data-many={count > 3 ? '' : undefined} onBlur={onRowBlur}>
          {sections.map((section, n) => (
            <button key={section.id} type="button" className={styles.tab} role="tab" aria-selected={n === at} tabIndex={n === at ? 0 : -1} aria-label={section.name}
              aria-describedby={[section.badge ? `${markId}-${n}-badge` : '', section.mark ? `${markId}-${n}` : ''].filter(Boolean).join(' ') || undefined}
              data-locked={section.mark?.kind === 'lock' ? '' : undefined} onClick={() => { if (n !== at) onGo(n); }} onKeyDown={onTabKey}>
              {section.mark?.kind === 'lock' && <span aria-hidden="true">🔒 </span>}
              {section.short ?? section.name}{section.badge && <span id={`${markId}-${n}-badge`} className={styles.tabBadge} role="img"
                aria-label={typeof section.badge === 'string' ? section.badge : 'New'} />}
              {section.mark && <span id={`${markId}-${n}`} className={styles.tabMark} data-kind={section.mark.kind}>{section.mark.text}</span>}
            </button>
          ))}
        </div>
      </>}
      <p className={styles.sr} role="status">{status}</p>
    </nav>
  );
}

/**
 * The bottom bar of a section with no paged list or grid of its own (put it in a `PanelFooter`). 2.0.4 part 3 Task 7 fix round 1: in the
 * touch layout its Back and Next show the sections' short names ("‹ Stats", "Level ›"), as the tabs do, so a 360 px phone shows them whole
 * beside the footer's Lists and Size; their accessible names keep the full names.
 */
export function SectionPager({ sections, index, onGo }: { sections: readonly Section[]; index: number; onGo(index: number): void }) {
  const [{ lists }] = useMenuPrefs();
  const phone = useCompactLayout();
  const count = sections.length;
  const { at, prev, next } = neighbours(sections, index);
  if (lists === 'scroll' || count <= 1) return null;
  const shown = (section: Section) => (phone ? section.short ?? section.name : section.name);
  return (
    <nav className={`${styles.pager} ${styles.sectionBar}`} aria-label="Section bar" data-pager="">
      <button type="button" className={styles.back} aria-label={prev ? `Previous section: ${prev.name}` : 'Previous section'} aria-disabled={!prev}
        data-sound={prev ? 'cancel' : undefined} onClick={() => { if (prev) onGo(at - 1); }}>‹ {prev ? shown(prev) : 'Back'}</button>
      <div className={styles.where}><span className={styles.label}><b>{at + 1} of {count}</b></span></div>
      <button type="button" className={styles.next} aria-label={next ? `Next section: ${next.name}` : 'Next section'} aria-disabled={!next}
        onClick={() => { if (next) onGo(at + 1); }}>{next ? shown(next) : 'Next'} ›</button>
    </nav>
  );
}
