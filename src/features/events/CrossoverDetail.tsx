import { useEffect, useId, useRef } from 'react';
import type { DisplayClock } from '../../game/display-clock';
import type { GameGateway } from '../../lib/api/gateway';
import { SUPPORTER_TEXT } from '../supporter/supporter-text';
import { CROSSOVER_TEXT as TEXT, eventBoundary, eventDates } from './crossover-text';
import { useCrossovers } from './useCrossovers';
import styles from './crossovers.module.css';

export type MessageCrossovers = {
  scope: string; load: NonNullable<GameGateway['crossovers']>; clock: DisplayClock; invalidation: string;
  shop(): void; schedule(): void; looks(): void; titles(): void;
};

export function CrossoverDetail({ messageId, actions }: { messageId: number; actions: MessageCrossovers }) {
  const { read, failed, refresh } = useCrossovers(actions.scope, actions.load, actions.clock, actions.invalidation, messageId);
  const event = read?.event;
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const moved = useRef(false);
  useEffect(() => {
    if (event && !moved.current) {
      moved.current = true;
      const active = document.activeElement;
      if (active === document.body || active?.hasAttribute('data-event-back') || active?.getAttribute('data-open-crossover') === String(messageId)) {
        heading.current?.focus({ preventScroll: true });
      }
    }
  }, [event, messageId]);
  if (!event && (failed || read)) return <div className={styles.detail}><p role="alert">Messages could not be loaded.</p>
    <button type="button" onClick={() => void refresh()}>Try again</button></div>;
  if (!event) return <p className={styles.detail} role="status">Loading messages…</p>;
  const ended = event.phase === 'ended';
  return <article className={styles.detail} aria-label={event.title}>
    <h3 ref={heading} id={headingId} tabIndex={-1}>{ended ? TEXT.ended(event.title) : event.title}</h3>
    <p>{eventDates(event)}</p>
    {ended ? <><p>{TEXT.closed}</p><p>{TEXT.keepRewards}</p></> : <>
      <p>{eventBoundary(event.phase === 'announced' ? 'Starts' : 'Ends', event.phase === 'announced' ? event.startMs : event.endMs)}</p>
      {event.offers.length > 0 && <p>{SUPPORTER_TEXT.skinIntro}</p>}
    </>}
    {event.titleId && <div className={styles.objective}>
      <h4>Vigil Keeper</h4>
      <p>{TEXT.rule(event.title)}</p>
      <p>{ended ? TEXT.delayed : TEXT.scheduled}</p>
      {event.days !== null && <p>{TEXT.progress(event.days)}</p>}
    </div>}
    <div className={styles.actions}>
      {!ended && event.offers.length > 0 && <button type="button" data-focus-fallback={headingId} onClick={actions.shop}>{TEXT.viewShop}</button>}
      {event.phase === 'active' && event.titleId && !event.earned && <button type="button" data-focus-fallback={headingId} onClick={actions.schedule}>{TEXT.openSchedule}</button>}
      {ended && event.offers.some(offer => offer.owned) && <button type="button" onClick={actions.looks}>{SUPPORTER_TEXT.skinLooks}</button>}
      {event.earned && <button type="button" onClick={actions.titles}>Choose a title</button>}
    </div>
  </article>;
}
