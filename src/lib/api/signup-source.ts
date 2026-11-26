import { validSignupSourceCode } from '@domain/signup-source';

export const SIGNUP_SOURCE_KEY = 'cloudiator.promo.source.v1';
const MAX_AGE_MS = 30 * 86_400_000;

// Issued placements from the 1.9.4 front door. Additions must match its registry and SQL45.
const ISSUED_CODES = new Set(['yt-profile', 'yt-trailer', 'ig-bio', 'reddit-webgames-01', 'itch-page', 'reddit-ad-01']);

export type SignupSource = { v: 1; code: string; capturedAtMs: number };
type Store = 'localStorage' | 'sessionStorage';

function removeSource(store: Store): void {
  try { globalThis[store].removeItem(SIGNUP_SOURCE_KEY); } catch { /* Storage is optional. */ }
}

function readSource(store: Store, nowMs: number): SignupSource | null {
  try {
    const raw = globalThis[store].getItem(SIGNUP_SOURCE_KEY);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Partial<SignupSource> | null;
    if (value?.v === 1 && validSignupSourceCode(value.code) && ISSUED_CODES.has(value.code)) {
      // Released 1.9.4 tabs provide exactly {v, code}. Only 2.0's durable copy needs a clock.
      const keys = Object.keys(value).length;
      const timestamp = keys === 2 && store === 'sessionStorage' ? nowMs : value.capturedAtMs;
      if ((keys === 2 || keys === 3) && typeof timestamp === 'number' && Number.isSafeInteger(timestamp)
        && timestamp >= 0 && timestamp <= nowMs && nowMs - timestamp < MAX_AGE_MS) {
        return { v: 1, code: value.code, capturedAtMs: timestamp };
      }
    }
  } catch { /* A malformed or inaccessible record cannot stop a sign-up. */ }
  removeSource(store);
  return null;
}

/** Preserve a valid first source through the same-tab OAuth return and later browser sessions. */
export function readSignupSource(nowMs = Date.now()): SignupSource | null {
  const saved = readSource('localStorage', nowMs);
  if (saved) {
    removeSource('sessionStorage');
    return saved;
  }
  const fromTab = readSource('sessionStorage', nowMs);
  if (!fromTab) return null;
  const stored = JSON.stringify(fromTab);
  try {
    localStorage.setItem(SIGNUP_SOURCE_KEY, stored);
    removeSource('sessionStorage');
  } catch {
    // Stamp the legacy record once even in a browser where only the tab can write.
    try { sessionStorage.setItem(SIGNUP_SOURCE_KEY, stored); } catch { return null; }
  }
  return fromTab;
}

export function clearSignupSource(): void {
  removeSource('localStorage');
  removeSource('sessionStorage');
}
