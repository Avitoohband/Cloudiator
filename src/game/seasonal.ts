import type { DisplayClock } from './display-clock';

export type SeasonalTheme = Readonly<{
  id: string;
  startMonthDayUtc: string;
  endMonthDayUtc: string;
  enabled: boolean;
  availability: string;
}>;

export const NO_SEASONAL_THEME = 'No seasonal theme right now.';
export const CHRISTMAS = {
  id: 'christmas', startMonthDayUtc: '12-01', endMonthDayUtc: '01-01', enabled: true,
  availability: 'Christmas decorations are available December 1–31 (UTC).',
} satisfies SeasonalTheme;

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MAX_DELAY_MS = 2_147_483_647;

function monthDay(value: string): number | null {
  if (!/^\d{2}-\d{2}$/.test(value)) return null;
  const month = Number(value.slice(0, 2));
  const day = Number(value.slice(3));
  // A recurring boundary must exist every year.
  return month >= 1 && month <= 12 && day >= 1 && day <= MONTH_LENGTHS[month - 1] ? month * 100 + day : null;
}

type SeasonalCalendar = {
  themeAt(ms: number): SeasonalTheme | null;
  nextBoundary(ms: number): number | null;
};

const EMPTY_CALENDAR: SeasonalCalendar = { themeAt: () => null, nextBoundary: () => null };

export function createSeasonalCalendar(themes: readonly SeasonalTheme[]): SeasonalCalendar {
  const ids = new Set<string>();
  const ranges: { start: number; end: number; theme: SeasonalTheme }[] = [];
  const boundaries = new Set<number>();
  for (const theme of themes) {
    const start = monthDay(theme.startMonthDayUtc);
    const end = monthDay(theme.endMonthDayUtc);
    if (!theme.id || ids.has(theme.id) || start === null || end === null || start === end) return EMPTY_CALENDAR;
    ids.add(theme.id);
    if (!theme.enabled) continue;
    boundaries.add(start);
    boundaries.add(end);
    if (start < end) ranges.push({ start, end, theme });
    else {
      ranges.push({ start, end: 1232, theme });
      if (end > 101) ranges.push({ start: 101, end, theme });
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  if (ranges.some((range, i) => i > 0 && ranges[i - 1].end > range.start)) return EMPTY_CALENDAR;
  return {
    themeAt(ms) {
      const date = new Date(ms);
      const day = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
      return ranges.find(({ start, end }) => start <= day && day < end)?.theme ?? null;
    },
    nextBoundary(ms) {
      const year = new Date(ms).getUTCFullYear();
      if (!Number.isFinite(year)) return null;
      let next = Infinity;
      for (const boundary of boundaries) {
        const date = new Date(0);
        date.setUTCFullYear(year, Math.floor(boundary / 100) - 1, boundary % 100);
        if (date.getTime() <= ms) date.setUTCFullYear(year + 1);
        next = Math.min(next, date.getTime());
      }
      return Number.isFinite(next) ? next : null;
    },
  };
}

export const SEASONAL_CALENDAR = createSeasonalCalendar([CHRISTMAS]);

export function watchSeasonalTheme(calendar: SeasonalCalendar, clock: DisplayClock,
  page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>, change: (theme: SeasonalTheme | null) => void) {
  let last: SeasonalTheme | null | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function update() {
    clearTimeout(timer);
    const now = clock.now();
    const theme = calendar.themeAt(now);
    if (theme !== last) {
      last = theme;
      change(theme);
    }
    if (page.hidden || clock.frozen() !== null) return;
    const next = calendar.nextBoundary(now);
    if (next !== null) timer = setTimeout(update, Math.max(1, Math.min(next - now, MAX_DELAY_MS)));
  }
  const unsubscribe = clock.subscribe(update);
  page.addEventListener('visibilitychange', update);
  update();
  return () => {
    clearTimeout(timer);
    unsubscribe();
    page.removeEventListener('visibilitychange', update);
  };
}
