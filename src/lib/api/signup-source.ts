import { PIONEER_KEY, TAB_KEY } from '../../features/promo/source';

export { PIONEER_KEY as SIGNUP_SOURCE_KEY, readPromoSource as readSignupSource } from '../../features/promo/source';

export function clearSignupSource(): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(PIONEER_KEY); } catch { /* Storage is optional. */ }
  try { window.sessionStorage.removeItem(TAB_KEY); } catch { /* Storage is optional. */ }
}
