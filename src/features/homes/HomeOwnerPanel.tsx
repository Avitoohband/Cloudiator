'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeCommand, HomeCommandInput, HomeCommandValue, HomeOutboundInvite, HomeOwner, HomeQuote, HomeTrophyEdit, HomeTrophyId } from '@contracts/homes';
import type { FriendPlayer } from '@contracts/friends';
import type { EarnedTitle, PublicActor } from '@contracts/reads';
import { HOME_TROPHY_IDS, homePlacementAction, homeSpotCount } from '@domain/homes';
import type { GameGateway } from '../../lib/api/gateway';
import { useClockMode } from '../../lib/clock-setting';
import { attemptOf, keepsAttempt } from '../../lib/api/command-attempt';
import { HomeScene } from './HomeScene';
import { HomeTrophyArt } from './HomeRoomArt';
import { TrophyCloseUp } from './TrophyCloseUp';
import { closeUpList, type CloseUpItem } from './trophy-closeup';
import { HOME_ROOM_NAMES, HOME_SAVE_TEXT, HOME_TROPHY_TEXT, homeInviteEnds, homeWriteError } from './home-text';
import styles from './homes.module.css';

const TABS = ['Room', 'Trophies', 'Guests'] as const;
type Tab = typeof TABS[number];
type Choice = { kind: 'build'; quote: HomeQuote; expectedTier: 0 | 1 | 2 } |
  { kind: 'trophy'; edit: HomeTrophyEdit; expectedRevision: number } |
  { kind: 'invite'; player: FriendPlayer } | { kind: 'revoke'; invite: HomeOutboundInvite } | { kind: 'close' };
type Attempt = { signature: string; command: HomeCommand };
type HomeGateway = GameGateway & Required<Pick<GameGateway, 'homeOwner'>>;

function TrophyList({ data, spot, pick, view }: { data: HomeOwner; spot: number | null; pick(id: HomeTrophyId): void; view(id: HomeTrophyId): void }) {
  return <ul className={styles.rows}>{HOME_TROPHY_IDS.map(id => {
    const trophy = HOME_TROPHY_TEXT[id];
    const placed = data.placements.find(entry => entry.trophyId === id);
    const earned = data.earnedTrophyIds.includes(id);
    const details = <><HomeTrophyArt trophy={id} /><span>
      <strong>{trophy.name}</strong>
      <small>{placed ? 'On display in spot ' + placed.spot : earned ? 'Earned' : 'Still to earn'}</small>
      <small>{trophy.need}</small>
    </span></>;
    return <li key={id} className={earned ? styles.trophyRow : undefined}>{earned
      ? <><button type="button" className={styles.trophy} disabled={spot === null || spot === placed?.spot} onClick={() => pick(id)}>{details}</button>
        <button type="button" className={styles.button} aria-label={'View ' + trophy.name} onClick={() => view(id)}>View</button></>
      : <div className={styles.trophy}>{details}</div>}</li>;
  })}</ul>;
}

export function HomeOwnerPanel({ gateway, sleeper, titles, ownerName, onFriends, onPurchase }: {
  gateway: HomeGateway;
  titles?: readonly EarnedTitle[];
  ownerName: string;
  sleeper?: PublicActor;
  onFriends(): void;
  onPurchase(): void;
}) {
  const clockMode = useClockMode();
  const [data, setData] = useState<HomeOwner | null>(null);
  const [tab, setTab] = useState<Tab>('Room');
  const [choice, setChoice] = useState<Choice | null>(null);
  const [spot, setSpot] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<HomeCommandInput | null>(null);
  const [friends, setFriends] = useState<{ players: FriendPlayer[]; cursor: string | null } | null>(null);
  const [friendsError, setFriendsError] = useState(false);
  const active = useRef(false);
  const busyRef = useRef(false);
  const attemptRef = useRef<Attempt | null>(null);
  const readTicket = useRef(0);
  const friendTicket = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const chosenOpener = useRef<HTMLElement | null>(null);
  const [closeUp, setCloseUp] = useState<{ from: 'room' | 'trophies'; start: number } | null>(null);
  const closeUpOpener = useRef<HTMLElement | null>(null);

  const reload = useCallback(async () => {
    const ticket = ++readTicket.current;
    setLoadFailed(false);
    try {
      const state = await gateway.homeOwner();
      if (active.current && readTicket.current === ticket) setData(state);
      return state;
    } catch {
      if (active.current && readTicket.current === ticket) setLoadFailed(true);
      return null;
    }
  }, [gateway]);

  useEffect(() => {
    active.current = true;
    void reload();
    return () => { active.current = false; readTicket.current++; friendTicket.current++; };
  }, [reload]);

  /**
   * Ending the close-up asks for the focus to go back; the effect below gives it once the page behind is shown again and not busy. A
   * disabled tab button (the save was still settling when the last placed trophy was put away) or the hidden room cannot take the
   * focus, so a frame callback would miss it under load.
   */
  const [focusBack, setFocusBack] = useState(false);
  const endCloseUp = useCallback(() => { setCloseUp(null); setFocusBack(true); }, []);
  useEffect(() => {
    if (!focusBack || closeUp || busy) return;
    setFocusBack(false);
    const opener = closeUpOpener.current;
    if (opener?.isConnected) { opener.focus({ preventScroll: true }); return; }
    // The opener left (the last placed trophy was put away): the selected tab button, or the panel, keeps the keyboard in the menu.
    const root = panel.current;
    if (!root || root.contains(document.activeElement)) return;
    (root.querySelector<HTMLElement>('nav button[aria-pressed="true"]') ?? root).focus({ preventScroll: true });
  }, [focusBack, closeUp, busy]);

  const loadFriends = useCallback(async (cursor?: string) => {
    if (!gateway.friends) { setFriends({ players: [], cursor: null }); return; }
    const ticket = ++friendTicket.current;
    setFriendsError(false);
    try {
      const result = await gateway.friends('friends', cursor ? { cursor } : undefined);
      if (!active.current || ticket !== friendTicket.current) return;
      setFriends(previous => {
        const existing = cursor ? previous?.players ?? [] : [];
        const byId = new Map(existing.map(player => [player.gladiatorId, player]));
        result.rows.forEach(row => { if (row.status === 'friend') byId.set(row.player.gladiatorId, row.player); });
        return { players: [...byId.values()], cursor: result.nextCursor };
      });
    } catch {
      if (active.current && ticket === friendTicket.current) setFriendsError(true);
    }
  }, [gateway]);

  const canInvite = tab === 'Guests' && !!data?.invitationsEnabled;
  useEffect(() => {
    if (canInvite) void loadFriends();
  }, [canInvite, loadFriends]);

  useEffect(() => {
    if (!data || !choice) return;
    if ((choice.kind === 'build' && (data.tier !== choice.expectedTier || data.nextUpgrade?.tier !== choice.quote.tier ||
      data.nextUpgrade.gold !== choice.quote.gold || data.nextUpgrade.quoteRevision !== choice.quote.quoteRevision)) ||
      (choice.kind === 'trophy' && data.revision !== choice.expectedRevision)) {
      setChoice(null);
      setRetry(null);
      setError('Your home changed. Check it and try again.');
    }
  }, [data, choice]);

  function dismissChoice(restore = true) {
    setChoice(null);
    setRetry(null);
    if (restore) requestAnimationFrame(() => {
      if (chosenOpener.current?.isConnected) chosenOpener.current.focus({ preventScroll: true });
    });
  }

  function choose(next: Choice) {
    chosenOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(null);
    setStatus(null);
    setRetry(null);
    setChoice(next);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[data-home-choice]')?.focus());
  }

  function changeTab(next: Tab) {
    setError(null);
    setStatus(null);
    setTab(next);
    setSpot(null);
    setCloseUp(null);
    dismissChoice(false);
  }

  async function perform(input: HomeCommandInput) {
    if (busyRef.current) return;
    const signature = JSON.stringify(input);
    const attempt = attemptOf(attemptRef.current, old => old.signature === signature,
      operationId => ({ signature, command: { ...input, operationId } }), () => crypto.randomUUID());
    attemptRef.current = attempt;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setStatus(null);
    setRetry(null);
    try {
      const result = await gateway.command<HomeCommandValue>(attempt.command);
      if (!active.current) return;
      if (!result.ok) {
        if (keepsAttempt(result.code)) setRetry(input);
        else attemptRef.current = null;
        if (result.code === 'conflict' || result.code === 'insufficient-funds' || result.code === 'trophy-unavailable') {
          const fresh = await reload();
          if (!active.current) return;
          if (result.code === 'insufficient-funds' && fresh?.nextUpgrade && (input.kind === 'build-home' || input.kind === 'upgrade-home') && fresh.tier === input.expectedTier) {
            setChoice({ kind: 'build', quote: fresh.nextUpgrade, expectedTier: input.expectedTier });
            return;
          }
          dismissChoice();
        }
        setError(homeWriteError(result.code, input.kind === 'send-home-invite'));
        return;
      }
      attemptRef.current = null;
      setStatus(HOME_SAVE_TEXT[result.value.status] ?? null);
      dismissChoice();
      if (input.kind === 'upgrade-home') onPurchase();
      await reload();
    } catch {
      if (active.current) {
        setRetry(input);
        setError('Could not save. Try again.');
      }
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }

  if (!data) return loadFailed ? <div className={styles.error} role="status">
    <p>Could not open your home. Try again.</p><button type="button" className={styles.button} onClick={() => void reload()}>Try again</button>
  </div> : <p role="status">Opening home…</p>;

  const spots = homeSpotCount(data.tier);
  const openCloseUp = (from: 'room' | 'trophies', match: (item: CloseUpItem) => boolean) => {
    const start = closeUpList(from, data).findIndex(match);
    if (start < 0) return;
    closeUpOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStatus(null);
    setError(null);
    setRetry(null);
    setCloseUp({ from, start });
  };
  const shown = data.placements.find(entry => entry.spot === spot);
  const buildChoice = choice?.kind === 'build' ? choice : null;
  const preview = buildChoice?.quote;
  const cancel = <button type="button" data-sound="cancel" className={styles.button} disabled={busy} onClick={() => dismissChoice()}>Cancel</button>;
  const action = (label: string, input: HomeCommandInput, disabled = false) =>
    <button type="button" className={styles.button + ' ' + styles.primary} disabled={busy || disabled} onClick={() => void perform(input)}>
      {busy ? (input.kind === 'build-home' ? 'Building…' : 'Saving…') : label}
    </button>;
  const selectSpot = (next: number) => {
    setSpot(next);
    setStatus(null);
    setError(null);
    dismissChoice(false);
  };
  return <div ref={panel} className={styles.panel} onKeyDown={event => {
    if (event.key !== 'Escape' || !choice) return;
    event.preventDefault();
    event.stopPropagation();
    if (!busy) dismissChoice();
  }}>
    {closeUp && <TrophyCloseUp key={closeUp.from + closeUp.start} items={closeUpList(closeUp.from, data)} start={closeUp.start} tier={data.tier}
      ownerName={ownerName} heading="Your trophies" titles={titles} onClose={endCloseUp}
      message={{ status, error, retry: retry ? () => perform(retry) : undefined }} actions={{
        move: item => {
          setCloseUp(null);
          changeTab('Trophies');
          if (item.spot !== null) selectSpot(item.spot);
          // The close-up's button left with it: the chosen Spot (or, for a stored trophy, the spots heading) takes the focus.
          requestAnimationFrame(() => (item.spot !== null
            ? [...(panel.current?.querySelectorAll<HTMLElement>('button[aria-pressed="true"]') ?? [])].find(el => el.textContent === 'Spot ' + item.spot)
            : panel.current?.querySelector<HTMLElement>('[data-home-spots]'))?.focus({ preventScroll: true }));
        },
        putAway: async item => { await perform({ kind: 'edit-home-trophy', expectedRevision: data.revision, action: 'put-away', spot: item.spot! }); },
      }} />}
    <div hidden={!!closeUp}>
    <nav className={styles.tabs} aria-label="Home">{TABS.map(name =>
      <button className={styles.button} key={name} type="button" aria-pressed={tab === name} disabled={busy} onClick={() => changeTab(name)}>{name}</button>)}</nav>
    <div className={styles.layout}>
      <HomeScene tier={preview?.tier ?? data.tier} placements={data.placements} gold={data.gold} preview={!!preview} sleeper={sleeper}
        spot={spot ?? undefined} onSpot={tab === 'Trophies' && !choice && !busy ? selectSpot : undefined}
        onTrophy={tab === 'Room' && !preview ? placed => openCloseUp('room', item => item.spot === placed) : undefined} />
      <div className={styles.side}>
        {status && <p role="status" className={styles.good}>{status}</p>}
        {error && <div role="status" className={styles.error}>
          <p>{error}</p>
          {retry && <button type="button" className={styles.button} onClick={() => void perform(retry)} disabled={busy}>Try again</button>}
        </div>}
        {loadFailed && <div role="status" className={styles.error}><p>Could not open your home. Try again.</p>
          <button type="button" className={styles.button} disabled={busy} onClick={() => void reload()}>Try again</button></div>}
        {preview && buildChoice && <section className={styles.section}>
          <h3 tabIndex={-1} data-home-choice>{buildChoice.expectedTier ? 'Upgrade to ' + HOME_ROOM_NAMES[preview.tier] : 'Build your lodge?'}</h3>
          {buildChoice.expectedTier === 0 ? <><p>Free · 2 trophy spots</p><p>Your lodge opens right away.</p></> :
            <><div className={styles.quote}><span>{preview.spots} trophy spots</span><span>{preview.gold} gold</span></div><p>Your trophies stay where they are.</p></>}
          {data.gold < preview.gold && <p>You need {preview.gold - data.gold} more gold.</p>}
          <div className={styles.buttons} data-sound="confirm">{cancel}
            {buildChoice.expectedTier === 0 ? action('Build lodge', { kind: 'build-home', expectedTier: 0, quoteRevision: preview.quoteRevision }) :
              action('Upgrade for ' + preview.gold + ' gold',
                { kind: 'upgrade-home', expectedTier: buildChoice.expectedTier, quoteRevision: preview.quoteRevision }, data.gold < preview.gold)}
          </div>
        </section>}
        {!preview && data.tier === 0 && <section className={styles.section}>
          <h3>Home plot</h3><p>A place of your own beside the Resting quarters.</p><p>Free · 2 trophy spots</p>
          <button type="button" className={styles.button + ' ' + styles.primary} disabled={busy || !data.nextUpgrade}
            onClick={() => { if (data.nextUpgrade) { setTab('Room'); choose({ kind: 'build', quote: data.nextUpgrade, expectedTier: 0 }); } }}>Build a lodge</button>
        </section>}
        {!preview && data.tier > 0 && tab === 'Room' && <>
          <section className={styles.section}>
            <h3>{data.placements.length ? 'Trophies' : 'No trophies on display yet.'}</h3>
            <p>Choose one of your earned trophies to put on display.</p>
            <button type="button" className={styles.button + ' ' + styles.primary} onClick={() => changeTab('Trophies')} disabled={busy}>Put trophies on display</button>
          </section>
          <section className={styles.section}><h3>Room</h3>
            <p>{data.invitationsEnabled ? 'Only friends you invite can visit.' : 'Your home is private.'}</p>
            {data.nextUpgrade ? <button type="button" className={styles.button} disabled={busy}
              onClick={() => { if (data.nextUpgrade && (data.tier === 1 || data.tier === 2)) choose({ kind: 'build', quote: data.nextUpgrade, expectedTier: data.tier }); }}>Preview upgrade</button> :
              <p>Your home is fully built.</p>}
          </section>
        </>}
        {data.tier > 0 && tab === 'Trophies' && <>
          <section className={styles.section}>
            <h3 tabIndex={-1} data-home-spots>{spot === null ? 'Trophy spots' : 'Spot ' + spot}</h3>
            {spot === null ? <p>Choose a trophy spot.</p> : shown ? <><p>This spot holds {HOME_TROPHY_TEXT[shown.trophyId].name}.</p>
              {action('Put away', { kind: 'edit-home-trophy', expectedRevision: data.revision, action: 'put-away', spot })}</> : <p>Empty</p>}
            <div className={styles.buttons}>{Array.from({ length: spots }, (_, index) => index + 1).map(id =>
              <button type="button" className={styles.button} key={id} aria-pressed={id === spot} disabled={busy} onClick={() => selectSpot(id)}>Spot {id}</button>)}</div>
          </section>
          {choice?.kind === 'trophy' && choice.edit.action !== 'put-away' ? <section className={styles.section}>
            <h3 tabIndex={-1} data-home-choice>{HOME_TROPHY_TEXT[choice.edit.trophyId].name}</h3>
            {shown && choice.edit.action === 'place' && <p>Put away {HOME_TROPHY_TEXT[shown.trophyId].name} and place {HOME_TROPHY_TEXT[choice.edit.trophyId].name}.</p>}
            <div className={styles.buttons} data-sound="confirm">{cancel}{action({ place: 'Place trophy', move: 'Move trophy', swap: 'Swap trophies' }[choice.edit.action],
              { kind: 'edit-home-trophy', expectedRevision: choice.expectedRevision, ...choice.edit })}</div>
          </section> : <section className={styles.section}>
            <h3>Choose a trophy</h3><TrophyList data={data} spot={spot} view={id => openCloseUp('trophies', item => item.trophyId === id)} pick={trophy => {
              if (spot === null || busy) return;
              const edit = homePlacementAction(data.placements, spot, trophy);
              if (edit) choose({ kind: 'trophy', edit, expectedRevision: data.revision });
            }} />
          </section>}
        </>}
        {data.tier > 0 && tab === 'Guests' && (choice?.kind === 'close' ? <section className={styles.section}>
          <h3 tabIndex={-1} data-home-choice>Close your home to guests?</h3><p>All open invitations will end.</p>
          <div className={styles.buttons} data-sound="confirm">{cancel}{action('Close home to guests', { kind: 'set-home-invitations', enabled: false })}</div>
        </section> : choice?.kind === 'revoke' ? <section className={styles.section}>
          <h3 tabIndex={-1} data-home-choice>End {choice.invite.name}’s invitation?</h3>
          <div className={styles.buttons} data-sound="confirm">{cancel}{action('End invite', { kind: 'revoke-home-invite', inviteId: choice.invite.id })}</div>
        </section> : choice?.kind === 'invite' ? <section className={styles.section}>
          <h3 tabIndex={-1} data-home-choice>Invite {choice.player.name} to visit?</h3><p>They can visit for 48 hours.</p>
          <div className={styles.buttons} data-sound="confirm">{cancel}{action('Send invitation', { kind: 'send-home-invite', targetGladiatorId: choice.player.gladiatorId })}</div>
        </section> : !data.invitationsEnabled ? <section className={styles.section}>
          <h3>Private home</h3><p>Only you can open your home.</p>{action('Allow invitations', { kind: 'set-home-invitations', enabled: true })}
        </section> : <>
          <section className={styles.section}><h3>Invitations are on.</h3><p>Only friends you invite can visit.</p>
            <button type="button" className={styles.button} onClick={() => choose({ kind: 'close' })} disabled={busy}>Close home to guests</button>
          </section>
          <section className={styles.section}><h3>Open invitations</h3>
            {data.openInvites.length === 0 ? <p>No open invitations.</p> : <ul className={styles.rows}>{data.openInvites.map(invite =>
              <li className={styles.row} key={invite.id}><span><strong>{invite.name}</strong><small>{homeInviteEnds(invite.expiresAtMs, clockMode)}</small></span>
                <button type="button" className={styles.button} onClick={() => choose({ kind: 'revoke', invite })} disabled={busy}>End invite</button>
              </li>)}</ul>}
          </section>
          <section className={styles.section}><h3>Invite a friend</h3>
            {friendsError ? <button type="button" className={styles.button} onClick={() => void loadFriends()}>Try again</button> : friends &&
              (friends.players.length === 0 ? <><p>No friends to invite yet.</p>
                <button type="button" className={styles.button} onClick={onFriends}>Open Friends</button></> :
                <ul className={styles.rows}>{friends.players.map(player => <li className={styles.row} key={player.gladiatorId}>
                  <span>{player.name}</span>
                  {data.openInvites.some(invite => invite.targetGladiatorId === player.gladiatorId) ? <span>Invitation sent.</span> :
                    <button type="button" className={styles.button} disabled={busy} onClick={() => choose({ kind: 'invite', player })}>Invite {player.name}</button>}
                </li>)}</ul>)}
            {friends?.cursor && <button type="button" className={styles.button} onClick={() => void loadFriends(friends.cursor ?? undefined)}>Show more</button>}
          </section>
        </>)}
      </div>
    </div>
    </div>
  </div>;
}
