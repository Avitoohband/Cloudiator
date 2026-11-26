import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSignupSource, readSignupSource, SIGNUP_SOURCE_KEY } from '../../src/lib/api/signup-source';

const NOW = 1_798_000_000_000;
const THIRTY_DAYS = 30 * 86_400_000;

function storage(initial?: unknown) {
  const values = new Map(initial === undefined ? [] : [[SIGNUP_SOURCE_KEY, JSON.stringify(initial)]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('promotion storage on the 2.0 client', () => {
  it('adopts the 1.9.4 tab record and preserves the original code and time through 30 days', () => {
    const local = storage(), tab = storage({ v: 1, code: 'yt-trailer' });
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', tab);

    expect(readSignupSource(NOW)).toEqual({ v: 1, code: 'yt-trailer', capturedAtMs: NOW });
    expect(JSON.parse(local.getItem('cloudiator.promo.source.v1')!)).toEqual({ v: 1, code: 'yt-trailer', capturedAtMs: NOW });
    expect(tab.getItem(SIGNUP_SOURCE_KEY)).toBeNull();

    tab.setItem(SIGNUP_SOURCE_KEY, JSON.stringify({ v: 1, code: 'ig-bio' }));
    expect(readSignupSource(NOW + THIRTY_DAYS - 1)?.code).toBe('yt-trailer');
    expect(tab.getItem(SIGNUP_SOURCE_KEY)).toBeNull();
    expect(readSignupSource(NOW + THIRTY_DAYS)).toBeNull();
    expect(local.getItem(SIGNUP_SOURCE_KEY)).toBeNull();
  });

  it.each([
    { v: 2, code: 'yt-trailer' }, { v: 1, code: 'unknown-placement' }, { v: 1, code: 'ig--bio' },
    { v: 1, code: 'yt-trailer\n' }, { v: 1, code: 'YT-trailer' }, { v: 1, code: 'ig-bio', capturedAtMs: NOW + 1 },
  ])('ignores an invalid or unknown stored referral %j', (value) => {
    vi.stubGlobal('localStorage', storage());
    vi.stubGlobal('sessionStorage', storage(value));
    expect(readSignupSource(NOW)).toBeNull();
  });

  it('retains the adoption time when the tab is the only writable storage', () => {
    const tab = storage({ v: 1, code: 'ig-bio' });
    vi.stubGlobal('sessionStorage', tab);
    vi.stubGlobal('localStorage', { ...storage(), setItem() { throw new Error('blocked'); } });
    expect(readSignupSource(NOW)?.capturedAtMs).toBe(NOW);
    expect(readSignupSource(NOW + THIRTY_DAYS - 1)?.capturedAtMs).toBe(NOW);
    expect(readSignupSource(NOW + THIRTY_DAYS)).toBeNull();
  });

  it('ignores an untimed legacy record when neither store can save its expiry', () => {
    const readOnly = (initial?: unknown) => ({ ...storage(initial), setItem() { throw new Error('blocked'); } });
    vi.stubGlobal('sessionStorage', readOnly({ v: 1, code: 'ig-bio' }));
    vi.stubGlobal('localStorage', readOnly());
    expect(readSignupSource(NOW)).toBeNull();
  });

  it('clears both copies on consumption and tolerates inaccessible storage', () => {
    const tab = storage({ v: 1, code: 'ig-bio' });
    const local = storage({ v: 1, code: 'yt-profile', capturedAtMs: NOW });
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', tab);
    clearSignupSource();
    expect(tab.getItem(SIGNUP_SOURCE_KEY)).toBeNull();
    expect(local.getItem(SIGNUP_SOURCE_KEY)).toBeNull();
    const denied = { getItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    vi.stubGlobal('localStorage', denied);
    vi.stubGlobal('sessionStorage', denied);
    expect(readSignupSource(NOW)).toBeNull();
    expect(clearSignupSource).not.toThrow();
  });
});
