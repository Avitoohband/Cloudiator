// 2.0.4 part 3 (spec Decision 5, Review Focus 3 and 7): the activity picker's state. Pure: what is shown (Tiles or a big card),
// the filter, the card on screen with its modes, the tile to focus and the tile page. The card on screen is the card applied:
// `applyFor` reads the same state the big card draws, after any browsing, filter, phase switch, mode change or background refresh.
import type { ActivityChoice } from '@contracts/commands';
import { cardChoice, deepTileDepth, type ActivityCard, type CardKey, type CardMode } from './activity-cards';
import { filterCounts, filterOffers, type CardFilter, type Offer } from './card-offers';
import type { CardSize } from './card-prefs';

/** What the owner knows that decides a card's starting modes: the player's level and the phase's current choice. */
export type PickerContext = { level: number; current: { key: CardKey; mode: CardMode } | null };
/**
 * `shown` is the card the big view shows and would apply, kept while the tiles show so "Big cards" reopens it (null when none is
 * chosen); `focusTile` is the tile that takes the focus when the tiles come back; `page` is the tile page in Pages mode, or
 * `FOLLOW_FOCUS` for the page that holds `focusTile`.
 */
export type PickerState = { view: 'tiles' | 'big'; filter: CardFilter; shown: CardKey | null; focusTile: CardKey | null; mode: CardMode; page: number };
export type PickerEvent =
  /** A tile pressed: that card, big. */
  | { type: 'open-big'; key: CardKey; context: PickerContext }
  /** The size switch's Big cards: the card shown, else the tile in focus, else the first. */
  | { type: 'big'; context: PickerContext }
  /** The size switch's Tiles. */
  | { type: 'tiles' }
  | { type: 'next'; context: PickerContext }
  | { type: 'prev'; context: PickerContext }
  | { type: 'escape' }
  | { type: 'filter'; filter: CardFilter }
  | { type: 'mode'; mode: Partial<CardMode> }
  | { type: 'page'; page: number; perPage: number }
  /** The phase switched: `offers` are the new phase's, `context.current` its current choice. */
  | { type: 'phase'; context: PickerContext }
  /** New offers for the same phase (a background refresh, a level-up, a booking made elsewhere). */
  | { type: 'refresh' };

/** `page` value: show the page holding the tile to focus. */
export const FOLLOW_FOCUS = -1;
const SWIPE_PX = 45;
const SWIPE_RATIO = 1.45;

/** The tile columns for the grid's width (the design's container steps at 1010, 850, 665 and 490 px). */
export function gridColumns(width: number): 2 | 3 | 4 | 5 | 6 {
  return width >= 1010 ? 6 : width >= 850 ? 5 : width >= 665 ? 4 : width >= 490 ? 3 : 2;
}

/** Tiles per page in Pages mode: 12 on the wide grids, 8 on four columns, 6 on phones. */
export function pageSize(columns: number): 6 | 8 | 12 {
  return columns >= 5 ? 12 : columns === 4 ? 8 : 6;
}

/** A horizontal swipe on the big card: more than 45 px across and more than 1.45 times the vertical move. */
export function isSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) > SWIPE_PX && Math.abs(dx) > SWIPE_RATIO * Math.abs(dy);
}

type Closest = { closest(selector: string): { querySelector?(selector: string): unknown } | null };
/** Whether ArrowLeft or ArrowRight on the big card browses: never from a select, a group of radios or a checkbox, which use them. */
export function arrowBrowses(target: Closest): boolean {
  if (target.closest('select, [role="radiogroup"], input[type="checkbox"], input[type="radio"]')) return false;
  return !target.closest('fieldset')?.querySelector?.('input[type="radio"]');
}

const offered = (offers: readonly Offer[], key: CardKey | null | undefined): key is CardKey => !!key && offers.some(offer => offer.card.key === key);

/** A card's starting modes: the current choice's when it is the current choice, otherwise Normal, no challenge and the Deep's tile depth. */
export function modeFor(key: CardKey, context: PickerContext): CardMode {
  if (context.current?.key === key) return context.current.mode;
  return { hard: false, challenge: false, depth: deepTileDepth(context.level, null) };
}

/** Shows `key` big; its modes reset unless it is the card already shown. */
function show(state: PickerState, key: CardKey, context: PickerContext): PickerState {
  return { ...state, view: 'big', shown: key, focusTile: key, mode: key === state.shown ? state.mode : modeFor(key, context) };
}

/** The picker as it opens: on `start.key` (a Book next afternoon link) or the current choice; big for `start.big` or a saved Big cards. */
export function initialPicker(input: { start: { key: CardKey | null; big: boolean }; size: CardSize; offers: readonly Offer[]; context: PickerContext }): PickerState {
  const { start, offers, context } = input;
  const big = start.big || input.size === 'big';
  const chosen = offered(offers, start.key) ? start.key : offered(offers, context.current?.key) ? context.current.key : null;
  const shown = chosen ?? (big ? offers[0]?.card.key ?? null : null);
  return {
    view: big && shown ? 'big' : 'tiles', filter: 'all', shown, focusTile: shown,
    mode: shown ? modeFor(shown, context) : { hard: false, challenge: false, depth: deepTileDepth(context.level, null) }, page: FOLLOW_FOCUS,
  };
}

export function pickerReducer(state: PickerState, event: PickerEvent, offers: readonly Offer[]): PickerState | 'leave' {
  const visible = filterOffers(offers, state.filter);
  const inView = (key: CardKey | null): key is CardKey => offered(visible, key);
  switch (event.type) {
    case 'open-big':
      if (!offered(offers, event.key)) return state;
      return show(inView(event.key) ? state : { ...state, filter: 'all' }, event.key, event.context);
    case 'big': {
      const key = inView(state.shown) ? state.shown : inView(state.focusTile) ? state.focusTile : visible[0]?.card.key;
      return key ? show(state, key, event.context) : state;
    }
    case 'tiles':
      return state.view === 'tiles' ? state : { ...state, view: 'tiles', focusTile: state.shown, page: FOLLOW_FOCUS };
    case 'next':
    case 'prev': {
      if (state.view !== 'big') return state;
      const at = visible.findIndex(offer => offer.card.key === state.shown);
      const target = at < 0 ? undefined : visible[at + (event.type === 'next' ? 1 : -1)];
      return target ? show(state, target.card.key, event.context) : state;
    }
    case 'escape':
      return state.view === 'big' ? { ...state, view: 'tiles', focusTile: state.shown, page: FOLLOW_FOCUS } : 'leave';
    case 'filter': {
      const now = filterOffers(offers, event.filter);
      const kept = offered(now, state.shown);
      if (state.view === 'big' && !kept) {
        return { ...state, filter: event.filter, view: 'tiles', shown: null, focusTile: null, page: FOLLOW_FOCUS };
      }
      return { ...state, filter: event.filter, focusTile: kept ? state.shown : null, page: FOLLOW_FOCUS };
    }
    case 'mode':
      return { ...state, mode: { ...state.mode, ...event.mode } };
    case 'page': {
      const pages = Math.max(1, Math.ceil(visible.length / event.perPage));
      const page = Math.min(Math.max(event.page, 0), pages - 1);
      return { ...state, page, focusTile: visible[page * event.perPage]?.card.key ?? state.focusTile };
    }
    case 'phase': {
      const current = event.context.current?.key;
      const shown = offered(offers, current) ? current : null;
      return { view: 'tiles', filter: 'all', shown, focusTile: shown, page: FOLLOW_FOCUS,
        mode: shown ? modeFor(shown, event.context) : { hard: false, challenge: false, depth: deepTileDepth(event.context.level, null) } };
    }
    case 'refresh': {
      const filter = filterCounts(offers).some(entry => entry.filter === state.filter) ? state.filter : 'all';
      // No card shown has nothing to lose: the same offers in a new array leave the state (and an explicit page) as it is.
      const shownStays = state.shown === null || offered(offers, state.shown);
      const focusStays = offered(offers, state.focusTile);
      if (filter === state.filter && shownStays && (focusStays || state.focusTile === null)) return state;
      if (shownStays) return { ...state, filter, focusTile: focusStays ? state.focusTile : state.shown, page: filter === state.filter ? state.page : FOLLOW_FOCUS };
      return { ...state, filter, view: 'tiles', shown: null, focusTile: focusStays ? state.focusTile : null, page: FOLLOW_FOCUS };
    }
  }
}

/** The tile page to show and the page count, for `perPage` tiles a page. */
export function tilePage(state: PickerState, offers: readonly Offer[], perPage: number): { page: number; pages: number } {
  const visible = filterOffers(offers, state.filter);
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const focus = state.focusTile === null ? -1 : visible.findIndex(offer => offer.card.key === state.focusTile);
  const page = state.page === FOLLOW_FOCUS ? Math.max(0, Math.floor(focus / perPage)) : state.page;
  return { page: Math.min(Math.max(page, 0), pages - 1), pages };
}

/** What the big card's buttons apply: the card on screen with its modes, and its schedule choice (null for a booking). Nothing from the tiles. */
export function applyFor(state: PickerState, offers: readonly Offer[]): { card: ActivityCard; mode: CardMode; choice: ActivityChoice | null } | null {
  if (state.view !== 'big' || state.shown === null) return null;
  const offer = filterOffers(offers, state.filter).find(candidate => candidate.card.key === state.shown);
  if (!offer) return null;
  return { card: offer.card, mode: state.mode, choice: offer.choice ? cardChoice(offer.card, state.mode) : null };
}
