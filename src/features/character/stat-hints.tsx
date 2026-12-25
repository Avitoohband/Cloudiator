'use client';

// The help tooltips on a stat or attribute label (Task 11c's profile card; Patch 1.9 Task 10 shares them with My gladiator). A dotted label is a
// button: hovering its row (mouse), focusing it by keyboard or pressing it (touch) opens a tooltip with the stat's breakdown (`StatTip`, 2.0.9
// part 1), or a sentence where there is none; Escape or a press elsewhere closes it. The button is described by its tooltip
// (`aria-describedby`) while it is open. The tooltip sits below its row, or above when the scrollport has no room below it; it stays inside
// the scrollport and the screen, and scrolls when it is taller than the room (↑ ↓ on its button scroll it: the tooltip itself is no tab
// stop, which would close it as the focus left the button). One tooltip is open at a time.
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { menuZoom } from '../shell/menu-zoom';
import card from './CharacterPanel.module.css';
import type { StatTip as Tip } from './stat-breakdown';
import { StatTip } from './stat-tip';
import tipStyles from './stat-tip.module.css';

type Hint = { label: string; source: 'hover' | 'focus' | 'press' };
/** The space the tooltip keeps from the scrollport's and the screen's sides. */
const EDGE = 4;
/** How far ↑ or ↓ scrolls a tooltip taller than its room. */
const SCROLL_STEP = 60;
/** Said on the document when a tooltip opens, so another hook's closes: one tooltip on screen (the planner and the item cards have their own). */
const OPENED = 'cloudiator-stat-hint';

export type StatHintOptions = {
  /** The button's, the tooltip's and the flipped tooltip's classes (the caller's stylesheet). */
  buttonClass: string;
  tipClass: string;
  aboveClass: string;
  /** The box the tooltip must stay inside, for a row; the nearest scrolling ancestor by default. */
  scrollport?(row: Element): HTMLElement | null;
};

function scrollingAncestor(row: Element): HTMLElement | null {
  for (let node = row.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/**
 * What is seen of a box's inside, in viewport pixels: its client area, cut to that of the scrolling box around it (the profile card's body
 * inside a card that scrolls).
 */
function seen(port: HTMLElement) {
  const inside = (box: HTMLElement) => {
    const zoom = menuZoom(box), rect = box.getBoundingClientRect();
    const top = rect.top + box.clientTop * zoom, left = rect.left + box.clientLeft * zoom;
    return { top, left, bottom: top + box.clientHeight * zoom, right: left + box.clientWidth * zoom };
  };
  const own = inside(port), around = scrollingAncestor(port);
  if (!around) return own;
  const outer = inside(around);
  return { top: Math.max(own.top, outer.top), left: Math.max(own.left, outer.left), bottom: Math.min(own.bottom, outer.bottom), right: Math.min(own.right, outer.right) };
}

export function useStatHints({ buttonClass, tipClass, aboveClass, scrollport = scrollingAncestor }: StatHintOptions) {
  const hintId = useId();
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const hintOpen = hint !== null;
  const openLabel = hint?.label;
  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const row = tooltip?.closest('[data-profile-stat-help]');
    if (!tooltip || !row) return;

    const update = () => {
      const port = scrollport(row);
      const box = port ? seen(port) : null;
      const top = box ? box.top : 0;
      const bottom = box ? box.bottom : window.innerHeight;
      const bounds = row.getBoundingClientRect();
      const tipZoom = menuZoom(tooltip);
      // Across: from the row's left edge, moved in as far as the scrollport and the screen ask (measured before the height, which the
      // width decides).
      const left = Math.max(0, box ? box.left : 0) + EDGE;
      const right = Math.min(window.innerWidth, box ? box.right : window.innerWidth) - EDGE;
      if (Number.isFinite(right - left)) {
        tooltip.style.maxWidth = `${Math.floor((right - left) / tipZoom)}px`;
        const x = Math.max(left, Math.min(bounds.left, right - tooltip.offsetWidth * tipZoom));
        tooltip.style.left = `${(x - bounds.left - row.clientLeft * menuZoom(row)) / tipZoom}px`;
      }
      const below = Math.min(window.innerHeight, bottom) - bounds.bottom;
      const above = bounds.top - Math.max(0, top);
      // Its whole height, also while a `max-height` holds it shorter.
      const height = Math.max(tooltip.offsetHeight, (tooltip.scrollHeight || 0) + (tooltip.offsetHeight - tooltip.clientHeight || 0)) * tipZoom;
      const up = below < height && above > below;
      tooltip.classList.toggle(aboveClass, up);
      const room = up ? above : below;
      tooltip.style.maxHeight = height > room ? `${Math.floor(room / tipZoom)}px` : '';
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
    // `scrollport` and the class are the caller's constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLabel]);
  useEffect(() => {
    if (!hintOpen) return;
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || (event.target instanceof Element && event.target.closest('dialog[open]'))) return;
      event.preventDefault();
      setHint(null);
    };
    const dismissOutside = (event: globalThis.PointerEvent) => {
      // Only a press inside one of this hook's own rows keeps its tooltip: another hook's row (the panel's, the card's) closes it.
      if (event.target instanceof Element && event.target.closest('[data-profile-stat-help]')?.getAttribute('data-profile-stat-help') !== hintId) setHint(null);
    };
    document.addEventListener('keydown', dismissOnEscape, true);
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => {
      document.removeEventListener('keydown', dismissOnEscape, true);
      document.removeEventListener('pointerdown', dismissOutside, true);
    };
  }, [hintOpen]);
  useEffect(() => {
    if (openLabel === undefined) return;
    document.dispatchEvent(new CustomEvent(OPENED, { detail: hintId }));
    const closeForAnother = (event: Event) => { if ((event as CustomEvent<string>).detail !== hintId) setHint(null); };
    document.addEventListener(OPENED, closeForAnother);
    return () => document.removeEventListener(OPENED, closeForAnother);
  }, [openLabel, hintId]);

  /** The props of the (positioned) row that holds a label's button and tooltip: hovering it opens the hint. */
  const hintRow = (label: string) => ({
    'data-profile-stat-help': hintId,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && window.matchMedia('(any-hover: hover)').matches) {
        setHint(current => current && (current.label === label || current.source !== 'hover') ? current : { label, source: 'hover' });
      }
    },
    onPointerLeave: () => setHint(current => current?.label === label && current.source === 'hover' ? null : current),
  });
  /**
   * The label's button, and its tooltip while open: the stat's breakdown, or a sentence where there is none. `label` names the hint and
   * matches its row's; `text` is the button's words where another button of this hook has the same ones (a card's two "Damage" labels).
   */
  const hintLabel = (label: string, content: string | Tip, text: string = label): ReactNode => {
    const open = hint?.label === label;
    const id = `${hintId}-${label.toLowerCase().replaceAll(' ', '-')}`;
    return <>
      <button type="button" className={buttonClass} aria-expanded={open} aria-describedby={open ? id : undefined}
        onFocus={event => {
          if (event.currentTarget.matches(':focus-visible')) setHint({ label, source: 'focus' });
        }}
        onBlur={() => setHint(current => current?.label === label ? null : current)}
        onKeyDown={event => {
          const tip = tooltipRef.current;
          if (!open || !tip || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || tip.scrollHeight <= tip.clientHeight) return;
          event.preventDefault();
          tip.scrollTop += event.key === 'ArrowDown' ? SCROLL_STEP : -SCROLL_STEP;
        }}
        onClick={() => setHint(current => current?.label === label && current.source === 'press' ? null : { label, source: 'press' })}
      >{text}</button>
      {/* A press or a tap inside keeps the focus on the button (its blur would close the tooltip); a press on the scrollbar is left to it. */}
      {open && <span ref={tooltipRef} id={id} role="tooltip" tabIndex={-1} className={tipClass}
        onMouseDown={event => { if (event.clientX < event.currentTarget.getBoundingClientRect().left + event.currentTarget.clientWidth * menuZoom(event.currentTarget)) event.preventDefault(); }}>{typeof content === 'string' ? content : <StatTip tip={content} />}</span>}
    </>;
  };
  return { hintRow, hintLabel };
}

/** The props `hintRow` gives a row. */
export type HintRowProps = ReturnType<ReturnType<typeof useStatHints>['hintRow']>;

/** The hints of the planner and the item cards: My gladiator's look, with a button that stays a label inside forms and large-button panels. */
export function useHelpHints() {
  return useStatHints({ buttonClass: `${card.hintButton} ${tipStyles.button}`, tipClass: card.hint, aboveClass: card.hintAbove });
}
