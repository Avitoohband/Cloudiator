import { STAMINA_POTION } from '@domain/potions';
import type { ClockMode } from '../../lib/clock-setting';
import { timeOfDay } from '../../lib/time-format';
import { untilText } from '../daily-reward/daily-reward-text';
import { refusalText } from './refusal-text';

export const STAMINA_FULL = 'Your stamina is full.';
export const NO_STAMINA_POTION = 'You have no stamina potion left.';
export const drinkCountText = (drunk: number) => `${drunk} of ${STAMINA_POTION.perGameDay} drunk this game day`;
export const drinkLimitText = (nextGameDayAtMs: number, nowMs: number, clock: ClockMode, timeZone?: string) =>
  `${drinkCountText(STAMINA_POTION.perGameDay)}. More from the next game day, at ${timeOfDay(nextGameDayAtMs, clock, timeZone).replace('\u00a0', ' ')} (in ${untilText(nextGameDayAtMs - nowMs)}).`;
export const drankText = (gain: number, after: number, maximum: number) => `You drank a stamina potion: +${gain} stamina. Stamina ${after} / ${maximum}.`;
export const partialNote = (gain: number, maximum: number) => `Another one now gives ${gain} of its ${STAMINA_POTION.restore}: stamina stops at ${maximum}.`;
export const inFightText = (below: number) => below === 0 ? 'Your battle plan says never to drink one.'
  : `Your gladiator drinks one by itself when its health falls below ${below}%. At most one a fight; a fight that needs none uses none.`;
/** Task 9b, approved by Avi (2026-11-21): the health potion card while a fight has potions set aside. */
export const SET_ASIDE_TEXT = 'Set aside for a fight: free again when it ends.';
export const potionShopFoot = (count: number) => `Potions are sold by the Healer, for gold. A stack of up to 999 uses one bag slot. ${count} items.`;
/** A daily-limit response reloads the allowance; the control then shows the authoritative limit line. */
export const drinkRefusal = (code: string) => code === 'daily-limit' ? null : code === 'conflict' ? STAMINA_FULL
  : code === 'not-found' ? NO_STAMINA_POTION : refusalText(false, code, 'drink-stamina-potion');
