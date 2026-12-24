'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { FriendRow, FriendsPage, FriendSparReplay } from '@contracts/friends';
import { GatewayReadError, type GameGateway } from '../../lib/api/gateway';
import { placeCard } from '../character/ProfileCard';
import type { MenuPlace } from '../shell/menu-prefs';
import { blockText, BLOCK_DESCRIPTION, inviteText, INVITE_CLOSED, REPLAY_CLOSED, REPLAY_ERROR, requestText, REQUEST_CLOSED,
  sparText, SPAR_COST } from './friend-text';
import { useFriendActions } from './useFriendActions';
import type { FriendStep, FriendTab, FriendView } from './useFriendsLayer';
import styles from './friends.module.css';

const TABS = [['friends', 'Friends'], ['requests', 'Requests'], ['spars', 'Spars']] as const;
const CHOICE_ACTIONS = {
  invite: { kind: 'send-spar-invite', text: 'Send invite' },
  remove: { kind: 'remove-friend', text: 'Remove friend' },
  block: { kind: 'block-player', text: 'Block player' },
} as const;
export type FriendGateway = GameGateway & Required<Pick<GameGateway, 'friends' | 'sparReplay'>>;
const EMPTY_PAGE: FriendsPage = { rows: [], nextCursor: null };

function Row({ row, children, actions }: { row: FriendRow; children: ReactNode; actions: ReactNode }) {
  return <li className={styles.row} data-friend-row={row.id}>
    <div className={styles.copy}>{children}</div><div className={styles.actions}>{actions}</div>
  </li>;
}

export function FriendsPanel({ view, step, resumeReplayId, gateway, onClose, onNavigate, onPanel, onWatch, compact, menuPlace, covered, onCover }: {
  view: FriendView; gateway: FriendGateway; compact: boolean; menuPlace: MenuPlace; covered: boolean;
  step: FriendStep | null; resumeReplayId: string | null;
  onClose(): void; onNavigate(step: FriendStep, focus: string): void; onPanel(step?: FriendStep): void;
  onWatch(replay: FriendSparReplay, fromView: number, resuming: boolean): void; onCover(covers: boolean): void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const choiceHeading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const ids = useId();
  const [panelTab, setTab] = useState<FriendTab>(view.tab);
  const tab = step?.kind === 'blocked' ? 'blocked' : panelTab;
  const [target, setTarget] = useState(view.id);
  const choice = step?.kind === 'blocked' ? null : step;
  const [position, setPosition] = useState<CSSProperties>();
  const [stack, setStack] = useState<(string | undefined)[]>([undefined]);
  const cursor = stack[stack.length - 1];
  const [loaded, setLoaded] = useState<{ tab: FriendTab; value: FriendsPage } | null>(null);
  const page = loaded?.tab === tab ? loaded.value : null;
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [replayError, setReplayError] = useState<{ id: string; text: string; canRetry: boolean } | null>(null);
  const [watching, setWatching] = useState(false);
  const watchFlight = useRef(false);
  const autoWatch = useRef(view.watch === true);
  const focusTarget = useRef(view.id);
  const refresh = () => setRevision(value => value + 1);
  const mutation = useFriendActions(gateway, refresh);
  const positionKey = useRef('');
  const request = useRef(0);

  useLayoutEffect(() => {
    const element = document.querySelector<HTMLElement>('[data-menu-surface="gladiators"]');
    if (compact || !element) { onCover(compact); setPosition(undefined); positionKey.current = ''; return; }
    const update = () => {
      const rect = element.getBoundingClientRect();
      const size = element.dataset.menuSize;
      const height = size === 'small' ? 440 : size === 'medium' ? 540 : 644;
      const pos = placeCard(null, { width: 520, height: Math.min(height, window.innerHeight - 76) },
        { width: window.innerWidth, height: window.innerHeight }, { place: menuPlace, panel: rect });
      const key = `${pos.left}|${pos.top}|${pos.width ?? 520}|${height}`;
      if (positionKey.current !== key) {
        positionKey.current = key;
        setPosition({ left: pos.left, top: pos.top, width: pos.width ?? 520, '--friends-height': `${height}px` } as CSSProperties);
      }
      onCover(!!pos.covers);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [compact, menuPlace, onCover]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const own = ++request.current;
      try {
        const next = await gateway.friends(tab, target ? { targetId: target } : cursor ? { cursor } : undefined);
        if (!active || own !== request.current) return;
        setLoaded({ tab, value: next });
        setFailed(false);
      } catch (error) {
        if (!active || own !== request.current) return;
        if (target && error instanceof GatewayReadError && (error.code === 'expired' || error.code === 'not-found' || error.code === 'replay-expired')) {
          setLoaded({ tab, value: EMPTY_PAGE });
          setFailed(false);
        } else setFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden && !covered && !choice && !watchFlight.current) void load();
    }, tab === 'spars' ? 8_000 : 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [gateway, tab, target, cursor, revision, covered, choice]);

  useLayoutEffect(() => {
    if (!covered) (choiceHeading.current ?? heading.current)?.focus({ preventScroll: true });
  }, [choice, tab]);

  const clear = () => {
    mutation.reset();
    setReplayError(null);
    setFailed(false);
    setLoaded(null);
    body.current?.scrollTo(0, 0);
  };
  const select = (next: FriendTab, id?: string, focus = false) => {
    if (tab !== next || target !== id || stack.length > 1) clear();
    setTab(next); setTarget(id); setStack([undefined]);
    focusTarget.current = focus ? id : undefined;
  };
  const navigate = (next: FriendStep, focus: string) => { mutation.reset(); onNavigate(next, focus); };
  const back = () => {
    if (mutation.busy || watching) return;
    mutation.reset();
    onClose();
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || covered ||
        document.querySelector('dialog:modal, [data-testid="corner-chip"][data-popover]')) return;
      event.preventDefault();
      back();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  });

  const watch = useCallback(async (id: string, resuming = false) => {
    if (watchFlight.current) return;
    watchFlight.current = true;
    setWatching(true); setReplayError(null);
    try { onWatch(await gateway.sparReplay(id), view.serial, resuming); }
    catch (error) {
      const code = error instanceof GatewayReadError ? error.code : '';
      const expired = code === 'replay-expired' || code === 'not-found';
      setReplayError({ id, text: expired ? REPLAY_CLOSED : REPLAY_ERROR, canRetry: !expired });
      setRevision(value => value + 1);
    } finally { watchFlight.current = false; setWatching(false); }
  }, [gateway, onWatch, view.serial]);
  useEffect(() => { if (resumeReplayId) void watch(resumeReplayId, true); }, [resumeReplayId, watch]);
  useLayoutEffect(() => {
    if ((replayError || mutation.status) && !covered) (choiceHeading.current ?? heading.current)?.focus({ preventScroll: true });
  }, [replayError, mutation.status, covered]);
  useEffect(() => {
    if (!page || !focusTarget.current) return;
    const id = focusTarget.current;
    const row = page.rows.find(item => item.id === id);
    if (row?.status === 'preparing') return;
    focusTarget.current = undefined;
    if (autoWatch.current && row?.status === 'replay-ready') void watch(id);
    else {
      const action = [...(panel.current?.querySelectorAll<HTMLElement>('[data-friend-row]') ?? [])]
        .find(element => element.dataset.friendRow === id)?.querySelector<HTMLElement>('button');
      (action ?? heading.current)?.focus({ preventScroll: true });
    }
    autoWatch.current = false;
  });

  const after = (next?: FriendTab, nextStep?: FriendStep) => {
    if (next) select(next);
    else { if (target) setLoaded(null); setTarget(undefined); }
    if (choice) onPanel(nextStep);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  const rows = page?.rows ?? [];
  const requests = (incoming: boolean) => rows.filter(row => row.status === (incoming ? 'incoming-request' : 'outgoing-request'));
  const requestRow = (row: FriendRow) => {
    const name = row.player.name;
    const incoming = row.status === 'incoming-request';
    return <Row key={row.id} row={row} actions={incoming ? <>
      <button type="button" className={styles.primary} aria-label={`Accept ${name}’s friend request`} disabled={mutation.busy}
        onClick={() => mutation.send({ kind: 'respond-to-friend-request', requestId: row.id, decision: 'accept' }, () => after('friends'))}>Accept</button>
      <button type="button" aria-label={`Decline ${name}’s friend request`} disabled={mutation.busy}
        onClick={() => mutation.send({ kind: 'respond-to-friend-request', requestId: row.id, decision: 'decline' }, () => after())}>Decline</button>
    </> : <button type="button" aria-label={`Cancel request · ${name}`} disabled={mutation.busy}
      onClick={() => mutation.send({ kind: 'cancel-friend-request', requestId: row.id }, () => after())}>Cancel request</button>}>
      <strong>{incoming ? requestText(name) : name}</strong>{!incoming && <span>Friend request sent</span>}
    </Row>;
  };
  const sparRow = (row: FriendRow) => {
    const name = row.player.name;
    switch (row.status) {
      case 'incoming-spar':
        return <Row key={row.id} row={row} actions={<>
          <button type="button" className={styles.primary} aria-label={`Accept ${name}’s spar invite`} disabled={mutation.busy}
            onClick={() => mutation.send({ kind: 'respond-to-spar-invite', sparId: row.id, decision: 'accept' }, () => {
              focusTarget.current = row.id;
              setLoaded(null);
            })}>Accept</button>
          <button type="button" aria-label={`Decline ${name}’s spar invite`} disabled={mutation.busy}
            onClick={() => mutation.send({ kind: 'respond-to-spar-invite', sparId: row.id, decision: 'decline' }, () => after())}>Decline</button>
        </>}><strong>{inviteText(name)}</strong><span>{SPAR_COST}</span></Row>;
      case 'outgoing-spar':
        return <Row key={row.id} row={row} actions={<button type="button" aria-label={`Cancel invite · ${name}`} disabled={mutation.busy}
          onClick={() => mutation.send({ kind: 'cancel-spar-invite', sparId: row.id }, () => after())}>Cancel invite</button>}>
          <strong>{name}</strong><span>Spar invite sent</span>
        </Row>;
      case 'replay-ready':
        return <Row key={row.id} row={row} actions={<button type="button" className={styles.primary} id={`spar-watch-${row.id}`}
          aria-label={`Watch replay · ${name}`} disabled={watching} onClick={() => void watch(row.id)}>Watch replay</button>}>
          <strong>{sparText(name)}</strong><span>Replay ready</span>
        </Row>;
      case 'preparing':
        return <Row key={row.id} row={row} actions={null}><strong>{sparText(name)}</strong><span role="status">Loading…</span></Row>;
      case 'replay-failed':
        return <Row key={row.id} row={row} actions={null}><strong>{sparText(name)}</strong><span role="status">{REPLAY_ERROR}</span></Row>;
      default: return null;
    }
  };
  const friendRow = (row: FriendRow) => {
    const player = row.player;
    const invite = row.openSpar;
    const inviteAction = invite?.direction === 'incoming' ? 'See invite' : 'Spar invite sent';
    return <Row key={row.id} row={row} actions={<>
      {invite ? <button type="button" aria-label={`${inviteAction} · ${player.name}`}
        onClick={() => select('spars', invite.id, true)}>{inviteAction}</button>
        : <button type="button" className={styles.primary} aria-label={`Invite to spar with ${player.name}`} id={`spar-invite-${row.id}`}
          onClick={() => navigate({ kind: 'invite', player }, `spar-invite-${row.id}`)}>Invite to spar</button>}
      <button type="button" aria-label={`Manage ${player.name}`} id={`friend-manage-${row.id}`}
        onClick={() => navigate({ kind: 'manage', player }, `friend-manage-${row.id}`)}>Manage</button>
    </>}><strong>{player.name}</strong></Row>;
  };
  const blockedRow = (row: FriendRow) => <Row key={row.id} row={row} actions={<button type="button" aria-label={`Unblock ${row.player.name}`}
    disabled={mutation.busy} onClick={() => mutation.send({ kind: 'unblock-player', targetGladiatorId: row.player.gladiatorId }, () => after())}>Unblock</button>}>
    <strong>{row.player.name}</strong>
  </Row>;

  const title = tab === 'blocked' ? 'Blocked players' : 'Friends';
  const closed = target && page && rows.length === 0 ? tab === 'requests' ? REQUEST_CLOSED
    : tab === 'spars' ? view.watch ? REPLAY_CLOSED : INVITE_CLOSED : '' : '';
  const choiceTitle = choice && { invite: `Invite ${choice.player.name} to spar?`, manage: choice.player.name,
    remove: `Remove ${choice.player.name} from Friends?`, block: blockText(choice.player.name) }[choice.kind];
  const choiceAction = choice && choice.kind !== 'manage' ? CHOICE_ACTIONS[choice.kind] : null;
  return <section ref={panel} className={styles.panel} role="dialog" aria-label={title} hidden={covered} style={position}>
    <header className={styles.head}>
      <h2 ref={heading} tabIndex={-1} data-friends-heading="">{title}</h2>
      <button type="button" className={styles.close} data-sound="close" aria-label="Close" onClick={back}>×</button>
    </header>
    {tab !== 'blocked' && <div role="tablist" aria-label="Friends" className={styles.tabs}>
      {TABS.map(([key, label], index) => <button key={key} type="button" role="tab" id={`${ids}-${key}`}
        aria-controls={`${ids}-body`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
        aria-disabled={!!choice || watching || mutation.busy || undefined}
        onClick={() => { if (!choice && !watching && !mutation.busy) select(key); }}
        onKeyDown={event => {
          if (choice || watching || mutation.busy) return;
          const next = event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length
            : event.key === 'ArrowRight' ? (index + 1) % TABS.length : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
          if (next === null) return;
          event.preventDefault();
          const [key] = TABS[next];
          select(key);
          requestAnimationFrame(() => document.getElementById(`${ids}-${key}`)?.focus());
        }}>{label}</button>)}
    </div>}
    <div ref={body} className={styles.body} id={`${ids}-body`} role={tab === 'blocked' ? undefined : 'tabpanel'}
      aria-labelledby={tab === 'blocked' ? undefined : `${ids}-${tab}`}>
      <p className={styles.notice} role="status" hidden={!(mutation.status || replayError || closed)}>
        {mutation.status || replayError?.text || closed}
      </p>
      {mutation.retry && <button type="button" onClick={mutation.retry}>Try again</button>}
      {replayError?.canRetry && <button type="button" onClick={() => void watch(replayError.id, resumeReplayId === replayError.id)} disabled={watching}>Try again</button>}
      {choice ? <div className={styles.choice}>
        <h3 ref={choiceHeading} tabIndex={-1}>{choiceTitle}</h3>
        {choice.kind === 'invite' && <p>{SPAR_COST}</p>}
        {choice.kind === 'block' && <p>{BLOCK_DESCRIPTION}</p>}
        <div className={styles.actions}>
          {!choiceAction ? <>
            <button type="button" id="friend-remove" onClick={() => navigate({ ...choice, kind: 'remove' }, 'friend-remove')}>Remove friend</button>
            <button type="button" id="friend-block" onClick={() => navigate({ ...choice, kind: 'block' }, 'friend-block')}>Block player</button>
          </> : <button type="button" className={choice.kind === 'invite' ? styles.primary : undefined} disabled={mutation.busy}
            onClick={() => mutation.send({ kind: choiceAction.kind, targetGladiatorId: choice.player.gladiatorId }, () =>
              after(choice.kind === 'invite' ? 'spars' : 'friends', choice.kind === 'block' ? { kind: 'blocked' } : undefined))}>
            {choiceAction.text}
          </button>}
          <button type="button" disabled={mutation.busy} onClick={back} data-sound="cancel">Cancel</button>
        </div>
      </div> : <>
        {failed && <p role="alert" className={styles.notice}>Try again later. <button type="button" onClick={() => setRevision(value => value + 1)}>Try again</button></p>}
        {!page && !failed && <p role="status">Loading…</p>}
        {page && !closed && (rows.length === 0 ? <div className={styles.empty}>
          <p>{{ friends: 'No friends yet.', requests: 'No friend requests.', spars: 'No spar invites or replays.', blocked: 'No blocked players.' }[tab]}</p>
          {tab === 'friends' && <p>Open a gladiator’s card to send a friend request.</p>}
        </div> : tab === 'requests' ? [true, false].map(incoming => {
          const group = requests(incoming);
          return group.length > 0 && <div key={String(incoming)} className={styles.group}>
            <h3>{incoming ? 'Incoming' : 'Sent'}</h3><ul className={styles.list}>{group.map(requestRow)}</ul>
          </div>;
        }) : <ul className={styles.list}>{rows.map(tab === 'friends' ? friendRow : tab === 'blocked' ? blockedRow : sparRow)}</ul>)}
      </>}
    </div>
    {!choice && (tab === 'friends' || tab === 'requests' || target || page?.nextCursor || stack.length > 1) &&
      <footer className={`${styles.foot} ${styles.actions}`}>
        {target ? <button type="button" data-sound="cancel" onClick={() => select(tab)}>← Friends</button> : <>
          {(tab === 'friends' || tab === 'requests') && <button type="button" onClick={onClose}>Find a gladiator</button>}
          {tab === 'friends' && <button type="button" id="friends-blocked" onClick={() => navigate({ kind: 'blocked' }, 'friends-blocked')}>Blocked players</button>}
          {stack.length > 1 && <button type="button" data-sound="cancel" onClick={() => { clear(); setStack(stack.slice(0, -1)); }}>Back</button>}
          {page?.nextCursor && <button type="button" onClick={() => { const next = page.nextCursor!; clear(); setStack([...stack, next]); }}>Next</button>}
        </>}
      </footer>}
  </section>;
}
