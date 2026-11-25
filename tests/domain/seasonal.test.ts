import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDisplayClock } from '@/game/display-clock';
import { CHRISTMAS, SEASONAL_CALENDAR, createSeasonalCalendar, watchSeasonalTheme } from '@/game/seasonal';
import { createOptionalCampLayer } from '@/game/optional-camp-layer';
import { createSeasonalPreference, SEASONAL_PREFERENCE_KEY } from '@/features/shell/seasonal-preference';

const date = Date.parse;
const show = (at: string) => SEASONAL_CALENDAR.themeAt(date(at))?.id;
const halloween = { ...CHRISTMAS, id: 'halloween', startMonthDayUtc: '10-25', endMonthDayUtc: '11-01' };

describe('seasonal calendar', () => {
  afterEach(() => vi.useRealTimers());

  it('opens and closes Christmas at exactly midnight UTC every year', () => {
    expect(show('2026-11-30T23:59:59Z')).toBeUndefined();
    expect(show('2026-12-01T00:00:00Z')).toBe('christmas');
    expect(show('2026-12-31T23:59:59Z')).toBe('christmas');
    expect(show('2027-01-01T00:00:00Z')).toBeUndefined();
    expect(show('2027-12-01T02:00:00+02:00')).toBe('christmas');
    expect(SEASONAL_CALENDAR.nextBoundary(date('2027-01-01T00:00:00Z'))).toBe(date('2027-12-01T00:00:00Z'));
  });

  it('validates recurring dates, unique IDs, and enabled overlap across New Year', () => {
    const wrapped = { ...halloween, startMonthDayUtc: '12-29', endMonthDayUtc: '01-04' };
    for (const theme of [wrapped, { ...halloween, startMonthDayUtc: '10-32' },
      { ...halloween, startMonthDayUtc: '2-10' }, { ...halloween, startMonthDayUtc: '02-29' },
      { ...halloween, startMonthDayUtc: halloween.endMonthDayUtc }, { ...halloween, id: 'christmas' }]) {
      const invalid = createSeasonalCalendar([CHRISTMAS, theme]);
      expect(invalid.themeAt(date('2026-12-20'))).toBeNull();
      expect(invalid.nextBoundary(date('2026-12-20'))).toBeNull();
    }
    expect(createSeasonalCalendar([wrapped]).themeAt(date('2027-01-03'))?.id).toBe('halloween');
    expect(createSeasonalCalendar([CHRISTMAS, { ...wrapped, enabled: false }]).themeAt(date('2026-12-31'))?.id).toBe('christmas');
    expect(createSeasonalCalendar([CHRISTMAS, halloween]).themeAt(date('2026-10-25'))?.id).toBe('halloween');
    expect(createSeasonalCalendar([CHRISTMAS, { ...halloween, endMonthDayUtc: '12-01' }]).themeAt(date('2026-12-01'))?.id).toBe('christmas');
  });

  it('rechecks on the boundary, display clock reconciliation and tab resume', () => {
    vi.useFakeTimers();
    const start = date('2026-11-30T23:59:59Z');
    let wall = start;
    const clock = createDisplayClock(() => 0, () => wall);
    const page = Object.assign(new EventTarget(), { hidden: false });
    const changed = vi.fn();
    const stop = watchSeasonalTheme(SEASONAL_CALENDAR, clock, page, changed);
    expect(changed).toHaveBeenLastCalledWith(null);
    wall += 1000;
    vi.advanceTimersByTime(1000);
    expect(changed).toHaveBeenLastCalledWith(CHRISTMAS);

    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    wall = date('2027-01-01');
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(changed).toHaveBeenLastCalledWith(null);
    clock.sync(date('2027-12-01'));
    expect(changed).toHaveBeenLastCalledWith(CHRISTMAS);
    clock.freeze(date('2028-01-01'));
    expect(changed).toHaveBeenLastCalledWith(null);
    expect(vi.getTimerCount()).toBe(0);
    stop();
    clock.freeze(date('2028-12-01'));
    expect(changed).toHaveBeenCalledTimes(5);
  });
});

describe('seasonal preference', () => {
  it('uses one validated default-on setting and listens for cross-tab changes and clear', () => {
    const values = new Map<string, string>([[SEASONAL_PREFERENCE_KEY, '"false"']]);
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
    const store = createSeasonalPreference(() => storage);
    const changed = vi.fn();
    store.subscribe(changed);
    expect(store.read()).toBe(true);
    store.write(false);
    expect(createSeasonalPreference(() => storage).read()).toBe(false);
    store.receive('unrelated', 'true');
    expect(store.read()).toBe(false);
    store.receive(SEASONAL_PREFERENCE_KEY, 'true');
    expect(store.read()).toBe(true);
    store.receive(SEASONAL_PREFERENCE_KEY, 'false');
    store.receive(null, null);
    expect(store.read()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('retains both choices in memory when storage is denied', () => {
    const store = createSeasonalPreference(() => { throw new Error('denied'); });
    expect(store.read()).toBe(true);
    store.write(false);
    expect(store.read()).toBe(false);
    store.write(true);
    expect(store.read()).toBe(true);
  });

  it('keeps a choice after remount when storage reads succeed but writes are denied', () => {
    const store = createSeasonalPreference(() => ({ getItem: () => null, setItem() { throw new Error('denied'); } }));
    store.write(false);
    store.refresh();
    expect(store.read()).toBe(false);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('optional camp art', () => {
  it('ignores obsolete loads after opt-out/expiry and restores only selected art', async () => {
    const loading = deferred<string>();
    const load = vi.fn(() => loading.promise);
    const attach = vi.fn();
    const detach = vi.fn();
    const layer = createOptionalCampLayer(load, attach, detach);
    layer.restore();
    expect(load).not.toHaveBeenCalled();
    layer.select('christmas');
    layer.select(null);
    loading.resolve('texture');
    await loading.promise;
    expect(attach).not.toHaveBeenCalled();
    layer.select('christmas');
    await loading.promise;
    expect(attach).toHaveBeenCalledWith('christmas', 'texture');
    layer.restore();
    expect(detach).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(1);
    layer.select(null);
    expect(detach).toHaveBeenCalledTimes(2);
  });

  it('retries a failed load only after another selection and ignores completion after disposal', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const attach = vi.fn();
    const layer = createOptionalCampLayer(load, attach, vi.fn());
    layer.select('christmas');
    first.reject(new Error('missing art'));
    await first.promise.catch(() => {});
    layer.restore();
    layer.select('christmas');
    expect(load).toHaveBeenCalledTimes(1);
    layer.select(null);
    layer.select('christmas');
    expect(load).toHaveBeenCalledTimes(2);
    layer.dispose();
    second.resolve('texture');
    await second.promise;
    expect(attach).not.toHaveBeenCalled();
  });

  it('clears partial art if restoration cannot attach the cached texture', async () => {
    const loaded = Promise.resolve('texture');
    const load = vi.fn(() => loaded);
    const attach = vi.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw new Error('lost texture'); });
    const detach = vi.fn();
    const layer = createOptionalCampLayer(load, attach, detach);
    layer.select('christmas');
    await loaded;
    expect(() => layer.restore()).not.toThrow();
    expect(detach).toHaveBeenCalledTimes(2);
    layer.select(null);
    layer.select('christmas');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
