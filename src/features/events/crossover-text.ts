import type { CrossoverEvent } from '../../lib/api/crossovers';
import { dateText, timeOfDay } from '../../lib/time-format';

export const CROSSOVER_TEXT = {
  view: 'View event',
  viewShop: 'View event shop',
  label: 'Limited-time event',
  keepSkin: 'You can keep wearing this skin after the event ends.',
  scheduled: 'Expeditions count by their scheduled finish. A game day lasts 4 hours.',
  openSchedule: 'Open Schedule',
  closed: 'The event sale is closed.',
  keepRewards: 'You keep the skins you bought and the titles you earned.',
  delayed: 'Expeditions scheduled to finish during the event can still count.',
  paused: 'Event checkout is paused.',
  expired: 'This event order expired before payment started.',
  pending: 'Payment is still being checked.',
  orders: 'Recent event orders',
  ended: (title: string) => `${title} has ended.`,
  rule: (title: string) => `Win an expedition on 3 different game days during ${title}.`,
  progress: (days: number) => `${days} of 3 game days`,
};

export function eventBoundary(prefix: 'Starts' | 'Ends', ms: number) {
  return `${prefix} ${dateText(ms, ms, 'UTC')} at ${timeOfDay(ms, '24', 'UTC')} UTC.`;
}

export function eventDates(event: CrossoverEvent) {
  const { startMs, endMs } = event;
  return `${dateText(startMs, startMs, 'UTC')}, ${timeOfDay(startMs, '24', 'UTC')} – ${dateText(endMs, startMs, 'UTC')}, ${timeOfDay(endMs, '24', 'UTC')} UTC`;
}
