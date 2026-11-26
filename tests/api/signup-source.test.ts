import { afterEach, expect, it, vi } from 'vitest';
import { clearSignupSource, readSignupSource } from '../../src/lib/api/signup-source';
import { PROMO_SOURCES as LIVE_CODES, rememberPromoSource } from '../fixtures/promo-source-1-9-4';

const CAPTURED = 1_798_000_000_000;
const THIRTY_DAYS = 30 * 86_400_000;
const TAB_KEY = 'cloudiator.promo.source.v1';
const DURABLE_KEY = 'cloudiator.signup-source.v1';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

function browser() {
  const stores = { local: storage(), session: storage() };
  vi.stubGlobal('window', { localStorage: stores.local, sessionStorage: stores.session });
  vi.stubGlobal('localStorage', stores.local);
  vi.stubGlobal('sessionStorage', stores.session);
  return stores;
}

afterEach(() => vi.unstubAllGlobals());

it.each(LIVE_CODES)('reads the live 1.9.4 durable record for %s in a new tab', code => {
  const { local } = browser();
  rememberPromoSource(code, CAPTURED, { local });

  expect(JSON.parse(local.getItem(DURABLE_KEY)!)).toEqual({ code, capturedAtMs: CAPTURED });
  expect(readSignupSource(CAPTURED + 1)).toEqual({ code, capturedAtMs: CAPTURED });
});

it('uses the original lifetime and preserves both live records across reads', () => {
  const stores = browser();
  rememberPromoSource('yt-trailer', CAPTURED, stores);
  rememberPromoSource('ig-bio', CAPTURED + 1, stores);

  expect(readSignupSource(CAPTURED + THIRTY_DAYS - 1)).toEqual({ code: 'yt-trailer', capturedAtMs: CAPTURED });
  expect(JSON.parse(stores.session.getItem(TAB_KEY)!)).toEqual({ v: 1, code: 'yt-trailer', capturedAtMs: CAPTURED });
  expect(JSON.parse(stores.local.getItem(DURABLE_KEY)!)).toEqual({ code: 'yt-trailer', capturedAtMs: CAPTURED });
  expect(readSignupSource(CAPTURED + THIRTY_DAYS)).toBeNull();
});

it('chooses the earliest valid capture across stores and prefers local on a tie', () => {
  const { local, session } = browser();
  rememberPromoSource('ig-bio', CAPTURED, { session });
  rememberPromoSource('yt-profile', CAPTURED + 1, { local });
  expect(readSignupSource(CAPTURED + 2)).toEqual({ code: 'ig-bio', capturedAtMs: CAPTURED });

  local.removeItem(DURABLE_KEY);
  rememberPromoSource('yt-profile', CAPTURED, { local });
  expect(readSignupSource(CAPTURED + 2)).toEqual({ code: 'yt-profile', capturedAtMs: CAPTURED });
});

it('uses the timestamped live tab record during local storage denial and expires it at 30 days', () => {
  const { session } = browser();
  const denied = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  vi.stubGlobal('window', { localStorage: denied, sessionStorage: session });
  vi.stubGlobal('localStorage', denied);
  rememberPromoSource('tiktok-bio', CAPTURED, { local: denied, session });
  expect(readSignupSource(CAPTURED + THIRTY_DAYS - 1)).toEqual({ code: 'tiktok-bio', capturedAtMs: CAPTURED });
  expect(readSignupSource(CAPTURED + THIRTY_DAYS)).toBeNull();
});

it.each([
  { v: 1, code: 'yt-trailer' }, { v: 2, code: 'yt-trailer', capturedAtMs: CAPTURED },
  { v: 1, code: 'unknown-placement', capturedAtMs: CAPTURED }, { v: 1, code: 'yt-trailer', capturedAtMs: CAPTURED + 1 },
])('ignores malformed, unapproved or future tab records %j', record => {
  const { session } = browser();
  session.setItem(TAB_KEY, JSON.stringify(record));
  expect(readSignupSource(CAPTURED)).toBeNull();
});

it('clears both live keys on consumption and keeps unrelated browser state', () => {
  const stores = browser();
  rememberPromoSource('indiedb-page', CAPTURED, stores);
  stores.session.setItem('cloudiator.promo.dismissed.v1', '1');
  clearSignupSource();
  expect(stores.local.getItem(DURABLE_KEY)).toBeNull();
  expect(stores.session.getItem(TAB_KEY)).toBeNull();
  expect(stores.session.getItem('cloudiator.promo.dismissed.v1')).toBe('1');
});

it('clears the live tab record even when local storage is inaccessible', () => {
  const { session } = browser();
  rememberPromoSource('reddit-playmygame', CAPTURED, { session });
  vi.stubGlobal('window', { get localStorage() { throw new Error('blocked'); }, sessionStorage: session });
  clearSignupSource();
  expect(session.getItem(TAB_KEY)).toBeNull();
});
