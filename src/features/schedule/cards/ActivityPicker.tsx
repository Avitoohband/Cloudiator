'use client';

// 2.0.4 part 3 (spec Decision 5): the activity picker, one component for the Regular schedule, Day plans and the Rotation. It takes
// the menu's chrome while open ("Choose an activity", "Schedule · Regular", the phase switch, level and stamina, "Back to schedule"),
// shows the offers as picture tiles or one big card (`BigCard`) and applies nothing until a big card's button is pressed: the owner's
// `onApply` gets exactly the card on screen with its modes (`applyFor`). Escape steps back: big card to tiles, tiles to the schedule.
// The state is `picker-state.ts`; this component wires it to the DOM (grid columns, focus, scroll, arrows and swipes).
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type TouchEvent } from 'react';
import type { ActivityChoice, Phase } from '@contracts/commands';
import type { Rules } from '@domain/types';
import { PanelFooter } from '../../paging/PanelFooter';
import { useCompactLayout } from '../../paging/useCompactLayout';
import { useMenuChrome, type MenuChrome } from '../../shell/menu-chrome';
import { useMenuPrefs } from '../../shell/menu-prefs';
import { AtlasIcon } from '../../shops/ShopArt';
import { pictureKey, type ActivityCard, type CardKey, type CardMode } from './activity-cards';
import type { ApplyKind, CardActionView, ExtraKind } from './card-action';
import { filterCounts, filterOffers, tileMark, tileName, type CardFilter, type Offer, type PickerPlan } from './card-offers';
import { useCardPrefs } from './card-prefs';
import type { PreparationInput } from './card-text';
import { ActivityPicture } from './ActivityPicture';
import { BigCard, type PickerHardMode } from './BigCard';
import {
  applyFor, arrowBrowses, gridColumns, initialPicker, isSwipe, modeFor, pageSize, pickerReducer, tilePage, type PickerContext, type PickerEvent,
  type PickerState,
} from './picker-state';
import styles from './ActivityPicker.module.css';

export type { PickerHardMode } from './BigCard';
export type PickerApply = { kind: ApplyKind | ExtraKind; card: ActivityCard; mode: CardMode; choice: ActivityChoice | null };
export type ActivityPickerProps = {
  plan: PickerPlan;
  /** The subtitle's plan: "Regular", "Today", "Rotation · Day 2". */
  source: string;
  phase: Phase;
  /** The phase switch; a disabled phase gives its reason (Day plans: "This slot has started or has a booking"). */
  phases: readonly { phase: Phase; disabled: string | null }[];
  onPhase(phase: Phase): void;
  /** `phaseOffers` for `phase`. A new array is a refresh; the same content leaves the state as it is (memoising saves a render). */
  offers: readonly Offer[];
  current: { key: CardKey; mode: CardMode } | null;
  booked: CardKey | null;
  level: number;
  stamina: { current: number; maximum: number };
  earnedAttributePoints: number;
  restMaximum: number | null;
  rules: Rules;
  tileWarnings: ReadonlyMap<CardKey, 'Training limit' | 'Low stamina'>;
  hardMode: PickerHardMode;
  /** Whether the afternoon is the next afternoon (Regular, or Day plans on Today): a dungeon's kicker says "Next afternoon". */
  nextAfternoon: boolean;
  /** Arena's tournament time and Ironwake's end, written with `src/lib/time-format.ts` (see `PreparationInput`). */
  preparationTimes: Pick<PreparationInput, 'time' | 'end'>;
  action(card: ActivityCard, mode: CardMode): CardActionView;
  /** The Preparation of a trip, a dungeon or the Deep (`PvePreparation`); the other cards show their own from `preparationText`. */
  preparation(card: ActivityCard, mode: CardMode): ReactNode;
  /** The card to open on (a Book next afternoon link) and whether to open it big; the saved size applies otherwise. */
  start: { key: CardKey | null; big: boolean };
  onApply(apply: PickerApply, opener: HTMLElement): void;
  onLeave(): void;
};

const PHASE_NAMES: Readonly<Record<Phase, string>> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const count = (value: number) => value.toLocaleString('en-US');

/** The header's "Time of day" switch. A phase that is unavailable is aria-disabled, not disabled, so a read cannot drop the focus a player has on it. */
export function PhaseSwitch({ phase, phases, onPhase }: { phase: Phase; phases: ActivityPickerProps['phases']; onPhase(phase: Phase): void }) {
  return <div role="group" aria-label="Time of day" className={styles.segments}>
    {phases.map(entry => <button key={entry.phase} type="button" aria-pressed={entry.phase === phase} aria-disabled={entry.disabled !== null || undefined}
      title={entry.disabled ?? undefined} onClick={() => { if (entry.disabled === null && entry.phase !== phase) onPhase(entry.phase); }}>{PHASE_NAMES[entry.phase]}</button>)}
  </div>;
}

/** The nearest ancestor that scrolls vertically (the menu's body). */
function scrollParent(element: Element | null): HTMLElement | null {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return at;
  }
  return null;
}

/** A swipe starts on the card itself: not on a control, not inside something that scrolls sideways. */
function swipeStarts(target: Element, card: Element): boolean {
  if (target.closest('button, a, input, select, textarea, label, summary')) return false;
  for (let at: Element | null = target; at && at !== card; at = at.parentElement) {
    if (at.scrollWidth > at.clientWidth) {
      const overflow = getComputedStyle(at).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') return false;
    }
  }
  return true;
}

type Box = { state: PickerState; phase: Phase; offers: readonly Offer[] };
type Focus = 'tile' | 'card' | 'card-if-lost';

export function ActivityPicker(props: ActivityPickerProps) {
  const { phase, offers, level, current, booked } = props;
  const [{ size }, setCardPrefs] = useCardPrefs();
  const [{ lists }] = useMenuPrefs();
  const compact = useCompactLayout();
  const id = useId();
  const context = useMemo<PickerContext>(() => ({ level, current }), [level, current]);
  const [box, setBox] = useState<Box>(() => ({ state: initialPicker({ start: props.start, size, offers, context }), phase, offers }));
  // A new phase or new offers (a refresh) reach the state in this render, so a card that is no longer offered is never drawn.
  let now = box;
  if (box.phase !== phase || box.offers !== offers) {
    const next = pickerReducer(box.state, box.phase !== phase ? { type: 'phase', context } : { type: 'refresh' }, offers);
    now = { state: next === 'leave' ? box.state : next, phase, offers };
    setBox(now);
  }
  const { state } = now;
  const latest = useRef(now);
  const handlers = useRef(props);
  useLayoutEffect(() => { latest.current = now; handlers.current = props; });

  const dispatch = useCallback((event: PickerEvent) => {
    const at = latest.current;
    const next = pickerReducer(at.state, event, at.offers);
    if (next === 'leave') { handlers.current.onLeave(); return; }
    if (next === at.state) return;
    latest.current = { ...at, state: next };
    setBox(latest.current);
  }, []);

  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const cardFrame = useRef<HTMLElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const tilesScroll = useRef<number | null>(null);
  const focusNext = useRef<Focus | null>(state.view === 'big' ? 'card' : 'tile');
  const shownView = useRef(state.view);
  const [slide, setSlide] = useState<'next' | 'prev' | null>(null);
  const [columns, setColumns] = useState<2 | 3 | 4 | 5 | 6>(6);

  const escape = useCallback(() => {
    if (latest.current.state.view === 'big') focusNext.current = 'tile';
    dispatch({ type: 'escape' });
  }, [dispatch]);

  const { source, phases, stamina } = props;
  const chrome = useMemo<MenuChrome>(() => ({
    title: 'Choose an activity',
    subtitle: `Schedule · ${source}`,
    extra: <div className={styles.headExtra}>
      <PhaseSwitch phase={phase} phases={phases} onPhase={next => handlers.current.onPhase(next)} />
      {/* One line, "Level 22 · Stamina 80 / 104"; on phones its two parts stack (Task 5 ruling, the mockup's header at 700 px). */}
      <p className={styles.player}><span>{`Level ${count(level)}`}</span><span className={styles.dot}> · </span><span>{`Stamina ${count(stamina.current)} / ${count(stamina.maximum)}`}</span></p>
    </div>,
    back: { label: 'Back to schedule', onBack: () => handlers.current.onLeave() },
    onEscape: escape,
  }), [source, phase, phases, level, stamina.current, stamina.maximum, escape]);
  useMenuChrome(chrome);

  // The tile columns follow the grid's width.
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const measure = () => setColumns(gridColumns(element.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [state.view]);

  // Focus after a step: the card when it opens; the tile (with the tiles' scroll back) when the tiles return; the card when a
  // browse left the focus on nothing; and on any change of view that dropped the focus (a refresh removing the card shown).
  useLayoutEffect(() => {
    const changed = shownView.current !== state.view;
    shownView.current = state.view;
    let want = focusNext.current;
    focusNext.current = null;
    const active = document.activeElement as HTMLElement | null;
    const lost = !active || active === document.body || (active as HTMLButtonElement).disabled === true;
    if (!want && changed && lost) want = state.view === 'big' ? 'card' : 'tile';
    if (!want) return;
    const scroller = scrollParent(root.current);
    if (state.view === 'tiles' && want === 'tile') {
      if (scroller && tilesScroll.current !== null) scroller.scrollTop = tilesScroll.current;
      tilesScroll.current = null;
      const tiles = [...(grid.current?.querySelectorAll<HTMLElement>('[data-card-key]') ?? [])];
      const target = tiles.find(tile => tile.dataset.cardKey === state.focusTile) ?? tiles[0];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    } else if (state.view === 'big' && want === 'card') {
      if (scroller) scroller.scrollTop = 0;
      cardFrame.current?.focus({ preventScroll: true });
    } else if (state.view === 'big' && want === 'card-if-lost' && lost) {
      cardFrame.current?.focus({ preventScroll: true });
    }
  });

  const visible = filterOffers(offers, state.filter);
  const counts = filterCounts(offers);
  const perPage = lists === 'pages' ? pageSize(columns) : null;
  const { page, pages } = perPage ? tilePage(state, offers, perPage) : { page: 0, pages: 1 };
  const offer = state.view === 'big' ? visible.find(candidate => candidate.card.key === state.shown) : undefined;
  const at = offer ? visible.indexOf(offer) : -1;

  const openBig = (event: PickerEvent) => {
    if (latest.current.state.view === 'tiles') tilesScroll.current = scrollParent(root.current)?.scrollTop ?? null;
    focusNext.current = 'card';
    setSlide(null);
    dispatch(event);
  };
  const step = (type: 'next' | 'prev', swiped = false) => {
    focusNext.current = 'card-if-lost';
    setSlide(swiped ? type : null);
    dispatch({ type, context });
  };
  const showTiles = () => {
    if (latest.current.state.view === 'big') focusNext.current = 'tile';
    dispatch({ type: 'tiles' });
    setCardPrefs({ size: 'tiles' });
  };
  const showBig = () => {
    if (latest.current.state.view === 'tiles') openBig({ type: 'big', context });
    setCardPrefs({ size: 'big' });
  };
  const choosePage = (to: number) => {
    if (!perPage) return;
    focusNext.current = 'tile';
    dispatch({ type: 'page', page: to, perPage });
  };
  const press = (kind: ApplyKind | ExtraKind, button: HTMLElement) => {
    const apply = applyFor(latest.current.state, latest.current.offers);
    if (apply) handlers.current.onApply({ kind, ...apply }, button);
  };
  const onCardKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // The action bar renders in the menu's footer: its keys reach here through the portal, but it is not the card.
    if (!event.currentTarget.contains(target) || !arrowBrowses(target)) return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 'next' : 'prev');
  };
  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    const target = event.target as Element;
    const first = event.touches[0];
    touch.current = event.touches.length === 1 && event.currentTarget.contains(target) && swipeStarts(target, event.currentTarget)
      ? { x: first.clientX, y: first.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touch.current;
    touch.current = null;
    const end = event.changedTouches[0];
    if (!start || !end) return;
    const dx = end.clientX - start.x;
    if (isSwipe(dx, end.clientY - start.y)) step(dx < 0 ? 'next' : 'prev', true);
  };

  const tileDepth = state.shown === 'deep' ? state.mode.depth : modeFor('deep', context).depth;
  const shownTiles = perPage ? visible.slice(page * perPage, (page + 1) * perPage) : visible;

  return <div ref={root} className={styles.picker} data-activity-picker={state.view} data-plan={props.plan}>
    <div className={styles.tools}>
      {offer && <div className={styles.browse}>
        <button type="button" aria-label="Previous activity" disabled={at <= 0} onClick={() => step('prev')}>‹</button>
        <span aria-live="polite">{`${at + 1} / ${visible.length}`}</span>
        <button type="button" aria-label="Next activity" disabled={at >= visible.length - 1} onClick={() => step('next')}>›</button>
      </div>}
      {compact
        ? <select aria-label="Activity type" className={styles.filterSelect} value={state.filter}
          onChange={event => dispatch({ type: 'filter', filter: event.currentTarget.value as CardFilter })}>
          {counts.map(entry => <option key={entry.filter} value={entry.filter}>{`${entry.label} (${entry.count})`}</option>)}
        </select>
        : <div role="group" aria-label="Activity type" className={styles.filters}>
          {counts.map(entry => <button key={entry.filter} type="button" aria-pressed={state.filter === entry.filter}
            onClick={() => dispatch({ type: 'filter', filter: entry.filter })}>{entry.label} <span>{entry.count}</span></button>)}
        </div>}
      <div role="group" aria-label="Card size" className={styles.segments}>
        <button type="button" data-size="tiles" aria-pressed={!offer} onClick={showTiles}>Tiles</button>
        <button type="button" data-size="big" aria-pressed={!!offer} onClick={showBig}>Big cards</button>
      </div>
    </div>
    {offer
      ? <article ref={cardFrame} className={styles.cardFrame} tabIndex={-1} aria-label={offer.card.name}
        onKeyDown={onCardKey} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null; }}>
        <div key={offer.card.key} className={styles.slide} data-slide={slide ?? undefined}>
          <BigCard offer={offer} mode={state.mode} level={level} rules={props.rules} earnedAttributePoints={props.earnedAttributePoints}
            restMaximum={props.restMaximum} badge={current?.key === offer.card.key ? '✓ Current' : booked === offer.card.key ? '✓ Booked' : null}
            nextAfternoon={props.nextAfternoon} hardMode={props.hardMode} currentMode={current?.key === offer.card.key ? current.mode : null}
            compact={compact} view={props.action(offer.card, state.mode)} preparationTimes={props.preparationTimes} preparation={props.preparation}
            onMode={change => dispatch({ type: 'mode', mode: change })} onPress={press} />
        </div>
      </article>
      : <div ref={grid} className={styles.grid} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} data-columns={columns}>
        {shownTiles.map(({ card, lockedLevel }) => {
          const isCurrent = current?.key === card.key;
          const isBooked = booked === card.key;
          const warning = props.tileWarnings.get(card.key) ?? null;
          const markId = `${id}-${card.key}-mark`, tagId = `${id}-${card.key}-tag`;
          // The name says the level and kind; a lock, a booking or a warning is said as the description.
          const described = [lockedLevel !== null || isBooked ? markId : '', warning ? tagId : ''].filter(Boolean).join(' ');
          return <button key={card.key} type="button" className={styles.tile} data-card-key={card.key} aria-label={tileName(card)}
            aria-current={isCurrent ? 'true' : undefined} aria-describedby={described || undefined} data-locked={lockedLevel !== null ? '' : undefined}
            onClick={() => openBig({ type: 'open-big', key: card.key, context })}>
            <span className={styles.thumb}>
              <ActivityPicture pictureKey={pictureKey(card, tileDepth)} locked={lockedLevel !== null} size="tile" />
              <span id={markId} className={styles.mark}>{tileMark({ current: isCurrent, booked: isBooked, lockedLevel, level: card.level })}</span>
            </span>
            <span className={styles.tileName}>{card.name}</span>
            <span className={styles.tileMeta}>
              <span id={tagId} data-warning={warning ? '' : undefined}>{warning ?? card.kind}</span>
              <span><AtlasIcon frame="stamina" size={16} />{card.stamina === 0 ? 'Free' : count(card.stamina)}</span>
            </span>
          </button>;
        })}
      </div>}
    {!offer && perPage !== null && pages > 1 && <PanelFooter>
      <div className={styles.pager}>
        <button type="button" disabled={page === 0} onClick={() => choosePage(page - 1)}>‹ Previous</button>
        <span>{`Page ${page + 1} / ${pages}`}</span>
        <button type="button" disabled={page >= pages - 1} onClick={() => choosePage(page + 1)}>Next ›</button>
      </div>
    </PanelFooter>}
  </div>;
}
