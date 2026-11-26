import type { HomeGuest } from '@contracts/homes';

export type HomeVisitState = { status: 'loading' | 'ended' | 'failed' } | { status: 'ready'; room: HomeGuest };
type Events = { visibility: EventTarget; connection: EventTarget; visible(): boolean };
const CHECK_MS = 30_000;

export function watchHomeVisit(load: () => Promise<HomeGuest>, show: (state: HomeVisitState) => void, events: Events) {
  let ticket = 0;
  let ended = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function finish() {
    ended = true;
    ticket++;
    clearTimeout(expiry);
    show({ status: 'ended' });
  }
  function check(hide: boolean) {
    if (ended) return;
    const current = ++ticket;
    if (hide) show({ status: 'loading' });
    if (!events.visible()) return;
    const started = performance.now();
    void load().then(room => {
      if (ticket !== current) return;
      const remaining = room.expiresAtMs - room.serverTimeMs - (performance.now() - started);
      if (!Number.isFinite(remaining) || remaining <= 0) { finish(); return; }
      clearTimeout(expiry);
      expiry = setTimeout(finish, remaining);
      show({ status: 'ready', room });
    }, error => {
      if (ticket !== current) return;
      if (error?.code === 'not-found' || error?.code === 'expired' || error?.code === 'unauthenticated') finish();
      else show({ status: 'failed' });
    });
  }
  const resume = () => check(true);
  events.visibility.addEventListener('visibilitychange', resume);
  events.connection.addEventListener('online', resume);
  const interval = setInterval(() => { if (events.visible()) check(false); }, CHECK_MS);
  check(true);
  return () => {
    ended = true;
    ticket++;
    clearTimeout(expiry);
    clearInterval(interval);
    events.visibility.removeEventListener('visibilitychange', resume);
    events.connection.removeEventListener('online', resume);
  };
}
