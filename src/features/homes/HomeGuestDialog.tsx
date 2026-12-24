'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { PublicActor } from '@contracts/reads';
import type { HomeCommandValue, HomeNotice } from '@contracts/homes';
import type { GameGateway } from '../../lib/api/gateway';
import { useClockMode } from '../../lib/clock-setting';
import { keepsAttempt } from '../../lib/api/command-attempt';
import { HomeScene } from './HomeScene';
import { HomeTrophyArt } from './HomeRoomArt';
import { TrophyCloseUp } from './TrophyCloseUp';
import { closeUpList } from './trophy-closeup';
import { HOME_TROPHY_TEXT, homeInviteEnds } from './home-text';
import { watchHomeVisit, type HomeVisitState } from './home-visit';
import styles from './homes.module.css';

const HISTORY_KEY = 'cloudiatorHomeInvite';
const button = styles.button;
const primary = button + ' ' + styles.primary;

export function HomeGuestDialog({ notice, gateway, visitor, onClose }: {
  notice: HomeNotice;
  gateway: GameGateway & Required<Pick<GameGateway, 'homeVisit'>>;
  visitor?: PublicActor;
  onClose(restoreNotification: boolean): void;
}) {
  const titleId = useId();
  const clockMode = useClockMode();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const historyMarker = useRef<string | null>(null);
  const restoreOnBack = useRef(true);
  const [attempt, setAttempt] = useState(0);
  const [visiting, setVisiting] = useState(false);
  const [visit, setVisit] = useState<HomeVisitState>({ status: 'loading' });
  const [declined, setDeclined] = useState(false);
  const [declineError, setDeclineError] = useState(false);
  const [declining, setDeclining] = useState(false);
  const declineOperation = useRef<string | null>(null);
  const active = useRef(false);
  const [closeUp, setCloseUp] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const element = dialog.current;
    const token = historyMarker.current ?? crypto.randomUUID();
    historyMarker.current = token;
    active.current = true;
    if (window.history.state?.[HISTORY_KEY] !== token) window.history.pushState({ ...window.history.state, [HISTORY_KEY]: token }, '');
    const back = () => {
      if (window.history.state?.[HISTORY_KEY] !== token) closeRef.current(restoreOnBack.current);
    };
    window.addEventListener('popstate', back);
    element?.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => {
      active.current = false;
      window.removeEventListener('popstate', back);
      queueMicrotask(() => {
        if (!active.current && window.history.state?.[HISTORY_KEY] === token) {
          const { [HISTORY_KEY]: _homeInvite, ...rest } = window.history.state;
          window.history.replaceState(rest, '');
        }
      });
      element?.close();
    };
  }, []);

  useEffect(() => {
    if (!visiting) return;
    return watchHomeVisit(() => gateway.homeVisit(notice.id), setVisit, {
      visibility: document, connection: window, visible: () => !document.hidden,
    });
  }, [visiting, gateway, notice.id, attempt]);

  function close(restore: boolean) {
    restoreOnBack.current = restore;
    if (historyMarker.current && window.history.state?.[HISTORY_KEY] === historyMarker.current) window.history.back();
    else closeRef.current(restore);
  }

  function startVisit() {
    setVisit({ status: 'loading' });
    setCloseUp(null);
    setVisiting(true);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  async function decline() {
    if (declining) return;
    setDeclining(true);
    setDeclineError(false);
    const operationId = declineOperation.current ?? crypto.randomUUID();
    declineOperation.current = operationId;
    try {
      const result = await gateway.command<HomeCommandValue>({ kind: 'decline-home-invite', operationId, inviteId: notice.id });
      if (!active.current) return;
      if (result.ok || result.code === 'not-found' || result.code === 'expired') setDeclined(true);
      else {
        if (!keepsAttempt(result.code)) declineOperation.current = null;
        setDeclineError(true);
      }
    } catch {
      if (active.current) setDeclineError(true);
    } finally {
      if (active.current) setDeclining(false);
    }
  }

  const view = visiting && visit.status === 'ready' ? visit.room : null;
  const items = view ? closeUpList('guest', view) : [];
  const openCloseUp = (spot: number) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCloseUp(Math.max(0, items.findIndex(item => item.spot === spot)));
  };
  const endCloseUp = useCallback(() => {
    setCloseUp(null);
    requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); });
  }, []);
  const title = view ? view.hostName + '’s home' : 'Notifications';
  return <dialog ref={dialog} className={styles.visit} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }}>
    <header className={styles.visitHead}>
      <h2 ref={heading} id={titleId} tabIndex={-1}>{title}</h2>
      <div className={styles.buttons}>
        {view && <button type="button" className={button} data-sound="close" onClick={() => close(true)}>Leave home</button>}
        <button type="button" className={button} aria-label="Close" data-sound="close" onClick={() => close(true)}>×</button>
      </div>
    </header>
    {view && closeUp !== null && <TrophyCloseUp key={closeUp} items={items} start={closeUp} tier={view.tier} ownerName={view.hostName}
      heading={view.hostName + '’s home'} onClose={endCloseUp} />}
    {view ? <div className={styles.layout} hidden={closeUp !== null}>
      <HomeScene tier={view.tier} placements={view.placements} visitor={visitor} onTrophy={openCloseUp} />
      <div className={styles.side}>
        <section className={styles.section}><h3>You’re visiting.</h3>
          <p>Choose View to see a trophy up close.</p><p>{homeInviteEnds(view.expiresAtMs, clockMode)}</p>
        </section>
        <section className={styles.section}><h3>Trophies</h3>
          {view.placements.length === 0 ? <p>No trophies on display yet.</p> : <ul className={styles.rows}>
            {view.placements.map(placed => <li key={placed.spot} className={styles.trophyRow}>
              <div className={styles.trophy}>
                <HomeTrophyArt trophy={placed.trophyId} /><span><strong>{HOME_TROPHY_TEXT[placed.trophyId].name}</strong><small>Spot {placed.spot}</small></span>
              </div>
              <button type="button" className={button} aria-label={'View ' + HOME_TROPHY_TEXT[placed.trophyId].name + ' in spot ' + placed.spot} onClick={() => openCloseUp(placed.spot)}>View</button>
            </li>)}
          </ul>}
        </section>
      </div>
    </div> : visiting ? <section className={styles.section}>
      <p role="status">{visit.status === 'ended' ? 'This visit is no longer available.' :
        visit.status === 'failed' ? 'Could not open this home. Try again.' : 'Opening home…'}</p>
      {visit.status === 'failed' && <button type="button" className={primary} onClick={() => {
        setVisit({ status: 'loading' }); setAttempt(value => value + 1);
      }}>Try again</button>}
      {visit.status === 'ended' && <button type="button" className={primary} onClick={() => close(false)}>Back to camp</button>}
    </section> : declined ? <section className={styles.section}>
      <p role="status">Invitation declined.</p>
      <button type="button" className={primary} onClick={() => close(false)}>Back to camp</button>
    </section> : <section className={styles.section}>
      <h3>{notice.hostName} invited you to visit their home.</h3><p>{homeInviteEnds(notice.expiresAtMs, clockMode)}</p>
      {declineError && <p role="status">Could not save. Try again.</p>}
      <div className={styles.buttons}>
        <button type="button" className={button} disabled={declining} onClick={() => void decline()}>{declining ? 'Saving…' : 'Decline'}</button>
        <button type="button" className={primary} disabled={declining} onClick={startVisit}>Visit home</button>
      </div>
    </section>}
  </dialog>;
}
