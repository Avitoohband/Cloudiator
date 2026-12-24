import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { OwnerState } from '@contracts/reads';
import { SEASON_REWARDS, seasonDays, type SeasonMilestone, type SeasonPass, type SeasonReward, type SeasonTrack } from '@/lib/api/season-pass';
import { AtlasIcon } from '../shops/ShopArt';
import { lookByKey, lookCatalog, lookForReward, type LookEntry } from '../character/look-catalog';
import { useNewLooks } from '../character/new-looks';
import { useWearLook, type SendLooks, type WearLook } from '../character/useWearLook';
import { GoogleMark, SIGN_IN_NOT_STARTED, useGoogleSignIn } from '../auth/SignIn';
import { PASS_TEXT as TEXT, passPrice, seasonUtcBoundary } from './season-pass-text';
import type { ClaimTarget, SeasonClaim, SeasonPassView } from './useSeasonPass';
import gift from '../daily-reward/daily-reward.module.css';
import styles from './season-pass.module.css';

export type GiftPage = 'daily' | 'season';
type Option<T> = { key: T; label: string };
const giftPages: readonly Option<GiftPage>[] = [{ key: 'daily', label: 'Daily reward' }, { key: 'season', label: TEXT.pass }];
const tracks: readonly Option<SeasonTrack>[] = [{ key: 'free', label: TEXT.free }, { key: 'cosmetic', label: TEXT.cosmetic }];

function Tabs<T extends string>({ options, selected, select, id, controls, label, inset }: {
  options: readonly Option<T>[]; selected: T; select(next: T): void; id: string; controls: string; label?: string; inset?: boolean;
}) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, current: T) {
    const index = options.findIndex(item => item.key === current);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowLeft'
      ? (index - 1 + options.length) % options.length : event.key === 'ArrowRight' ? (index + 1) % options.length : null;
    if (next === null) return;
    event.preventDefault();
    const key = options[next].key;
    select(key);
    document.getElementById(`${id}-${key}`)?.focus();
  }
  return <div className={inset ? styles.trackTabs : styles.giftTabs} role="tablist" aria-label={label}>
    {options.map(({ key, label }) => <button id={`${id}-${key}`} type="button" key={key} role="tab"
      aria-selected={key === selected} aria-controls={controls} tabIndex={key === selected ? 0 : -1}
      data-season-track={inset ? key : undefined} onClick={() => select(key)} onKeyDown={event => navigate(event, key)}>{label}</button>)}
  </div>;
}

export function GiftTabs({ selected, select, id }: { selected: GiftPage; select(page: GiftPage): void; id: string }) {
  return <Tabs options={giftPages} selected={selected} select={select} id={id} controls={`${id}-content`} />;
}

export function SeasonReadError({ retry }: { retry(): Promise<SeasonPass | null> }) {
  return <><p role="alert">{TEXT.loadError}</p><button className={styles.button} type="button" onClick={() => void retry()}>Try again</button></>;
}

export function SeasonSignIn() {
  const google = useGoogleSignIn();
  return <div className={styles.signIn}>
    <p>{TEXT.prompt}</p>
    <button type="button" className={styles.button} aria-disabled={google.busy || undefined} aria-busy={google.busy || undefined}
      onClick={() => { if (!google.busy) void google.begin(); }}><GoogleMark />Sign in with Google</button>
    {google.failed && <p role="alert">{SIGN_IN_NOT_STARTED}</p>}
  </div>;
}

export function RewardPreview({ reward, children, nameId, fresh = false }: { reward: SeasonReward; children?: ReactNode; nameId?: string; fresh?: boolean }) {
  return <li className={styles.reward} data-season-reward={reward.sku}>
    <span className={styles.icon}><AtlasIcon frame={SEASON_REWARDS[reward.sku].icon} size={32}
      data={{ 'data-reward-icon': SEASON_REWARDS[reward.sku].icon }} /></span>
    <span><strong id={nameId}>{SEASON_REWARDS[reward.sku].name}</strong>{fresh && <span className={styles.new}>New</span>}<br /><span className={styles.muted}>Day {reward.requiredDays}</span></span>
    {children}
  </li>;
}

/** The gift menu's Wear (2.0.3, idea 189): what a claimed reward's row can put on or take off, shared by every row of the list. */
type Wearing = { hook: WearLook; looks: LookEntry[]; fresh: ReadonlySet<string> };
export type PassWear = { owner: OwnerState; send: SendLooks; preview?: boolean };

function WearScope({ wear, children }: { wear?: PassWear; children(state: Wearing | null): ReactNode }) {
  return wear ? <WearOn wear={wear}>{children}</WearOn> : <>{children(null)}</>;
}
function WearOn({ wear, children }: { wear: PassWear; children(state: Wearing): ReactNode }) {
  const hook = useWearLook(wear), looks = lookCatalog(wear.owner, null);
  const { fresh } = useNewLooks(wear.owner.gladiatorId, looks.filter(look => look.owned).map(look => look.key));
  return <>{children({ hook, looks, fresh })}</>;
}

function RewardRow({ reward, trackOwned, reached, claim, wearing, onTitle }: {
  reward: SeasonMilestone; trackOwned: boolean; reached: boolean; claim?: SeasonClaim; wearing: Wearing | null;
  /** A claimed title is worn from My gladiator's title picker (Avi, 11 Dec 2026: Winter Supporter is not a banner). */
  onTitle?(): void;
}) {
  const name = SEASON_REWARDS[reward.sku].name, nameId = useId();
  const pending = claim?.pending === reward.sku;
  const key = lookForReward(reward.sku), look = key && wearing ? lookByKey(wearing.looks, key) : undefined;
  const owned = !!look?.owned && reward.claimed;
  const claimed = <span className={styles.claimed}><span aria-hidden="true">✓ </span>{TEXT.claimed}</span>;
  return <RewardPreview reward={reward} nameId={nameId} fresh={owned && !!key && !!wearing?.fresh.has(key)}>
    <div className={styles.rewardAction}>
      {reward.claimed && !pending ? owned && look && wearing ? look.worn ? <>
        <span className={styles.claimed}><span aria-hidden="true">✓ </span>{TEXT.wearing}</span>
        <button type="button" className={styles.button} data-season-result={reward.sku} aria-label={`${TEXT.takeOff}, ${name}`}
          aria-disabled={wearing.hook.busy || undefined} onClick={() => void wearing.hook.takeOff(look)}>{TEXT.takeOff}</button>
      </> : <>
        {claimed}
        <button type="button" className={`${styles.button} ${styles.primary}`} data-season-result={reward.sku} aria-label={`${TEXT.wear}, ${name}`}
          aria-disabled={wearing.hook.busy || undefined} onClick={() => void wearing.hook.wear(look)}>{TEXT.wear}</button>
      </> : SEASON_REWARDS[reward.sku].kind === 'title' && onTitle ? <>
        {claimed}
        <button type="button" className={styles.button} data-season-result={reward.sku} aria-label={`${TEXT.wearTitle}, ${name}`}
          onClick={onTitle}>{TEXT.wearTitle}</button>
      </> : <span className={styles.claimed} tabIndex={-1} data-season-result={reward.sku}><span aria-hidden="true">✓ </span>{TEXT.claimed}</span>
        : (reward.claimable || pending) && claim ? <button className={styles.button} type="button" data-season-claim={reward.sku}
        aria-label={`${TEXT.claimReward}, ${name}`} aria-disabled={claim.pending !== null || undefined}
        aria-busy={pending || undefined} onClick={() => void claim.claim(reward.sku)}>{pending ? TEXT.claiming : TEXT.claimReward}</button>
        : <span className={styles.muted}>{!reached ? TEXT.locked : trackOwned ? TEXT.unclaimed : TEXT.trackNeeded}</span>}
    </div>
  </RewardPreview>;
}

const closingText = (pass: SeasonPass) => pass.phase === 'archived' ? TEXT.archived : pass.phase === 'grace' && pass.season
  ? `Season ended. Claim earned rewards by ${seasonUtcBoundary(pass.season.claimsEndAt, pass.utcDay)}.` : null;

export function SeasonPassDialog({ id, giftId, navigation, view, track, selectTrack, claim, onShop, onLooks, onTitle, wear, onClose, scrollTop, onScroll, restore }: {
  id: string; giftId?: string; navigation?: ReactNode; view: SeasonPassView; track: SeasonTrack; selectTrack(track: SeasonTrack): void;
  claim?: SeasonClaim; onShop?(): void; onLooks?(): void; onTitle?(): void; wear?: PassWear; onClose(): void; scrollTop?: number; onScroll?(top: number): void; restore?: number;
}) {
  const trackId = useId(), heading = useId(), activeBody = useRef<HTMLDivElement>(null), activeContent = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const focusFrom = useRef<{ target: ClaimTarget; element: Element } | null>(null);
  const announcedTarget = useRef<ClaimTarget | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { pass, failed, refresh } = view, season = pass?.season, progress = pass?.progress;
  const available = !!season && !!pass;
  const settled = claim?.outcome;

  useLayoutEffect(() => {
    if (typeof scrollTop === 'number') {
      // On short screens the parent scrolls the header and rewards in a single region.
      if (activeBody.current) activeBody.current.scrollTop = scrollTop;
      if (activeContent.current) activeContent.current.scrollTop = scrollTop;
    }
    if (restore !== undefined) {
      const restored = dialog.current?.querySelector<HTMLElement>('[data-season-shop]')
        ?? dialog.current?.querySelector<HTMLElement>(`[data-season-track="${track}"]`)
        ?? dialog.current?.querySelector<HTMLElement>('[data-daily-close]');
      restored?.focus({ preventScroll: true });
    }
    // A return request can arrive after the panel mounts. Track changes leave focus on the chosen tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, restore]);
  useLayoutEffect(() => {
    if (claim?.pending) {
      setAnnouncement('');
      announcedTarget.current = claim.pending;
      const active = document.activeElement;
      if (active?.getAttribute('data-season-claim') === claim.pending) focusFrom.current = { target: claim.pending, element: active };
      return;
    }
    if (!settled || announcedTarget.current !== settled.target) return;
    announcedTarget.current = null;
    const former = focusFrom.current;
    focusFrom.current = null;
    if (settled.failed) return;
    if (former?.target === settled.target && !former.element.isConnected && (document.activeElement === document.body || !document.activeElement)) {
      const target = dialog.current?.querySelector<HTMLElement>(`[data-season-result="${former.target}"]`);
      target?.focus({ preventScroll: true });
      if (target && settled.target === 'day') return;
    }
    setAnnouncement(settled.target === 'day' ? TEXT.dayClaimed : TEXT.claimed);
  }, [claim?.pending, settled]);

  return <div ref={dialog} id={id} className={`${gift.panel} ${styles.panel}`} role="dialog" aria-labelledby={heading} data-daily-reward-panel="" data-season-pass-panel="">
    <div className={`${gift.head} ${styles.panelHead}`}>
      {navigation ?? <h2 id={heading}>{TEXT.pass}</h2>}
      <button type="button" className={gift.close} data-sound="close" aria-label="Close" data-daily-close="" onClick={onClose}>×</button>
    </div>
    <div ref={activeContent} {...(giftId ? { id: `${giftId}-content`, role: 'tabpanel', 'aria-labelledby': `${giftId}-season` } : {})} className={styles.content}
      onScroll={event => onScroll?.(event.currentTarget.scrollTop)}>
      {available && <>
        <header className={styles.passHead}>
          <h2 id={navigation ? heading : undefined}>{season.title}</h2>
          <p>Ends {seasonUtcBoundary(season.endsAt, pass.utcDay)}</p>
          {closingText(pass) && <p className={styles.notice}>{closingText(pass)}</p>}
          {claim && progress && <div className={styles.progress}>
            <strong>{TEXT.dayCount(progress.claimedDays, seasonDays(season))}</strong>
            <progress value={progress.claimedDays} max={seasonDays(season)} aria-label={TEXT.dayCount(progress.claimedDays, seasonDays(season))} />
            {(progress.dayClaimable || claim.pending === 'day') ? <button type="button" className={`${styles.button} ${styles.primary}`}
              data-season-claim="day" aria-disabled={claim.pending !== null || undefined} aria-busy={claim.pending === 'day' || undefined}
              onClick={() => void claim.claim('day')}>{claim.pending === 'day' ? TEXT.claiming : TEXT.claimDay}</button>
              : progress.claimedToday && (pass.phase === 'sale' || pass.phase === 'active') &&
                <p className={styles.claimed} tabIndex={-1} data-season-result="day">{TEXT.dayClaimed}</p>}
            <p>{TEXT.dayNote}</p>
          </div>}
          <Tabs options={tracks} selected={track} select={selectTrack} id={trackId} controls={`${trackId}-content`} label={TEXT.tracks} inset />
        </header>
        <div ref={activeBody} id={`${trackId}-content`} className={styles.body} role="tabpanel" aria-labelledby={`${trackId}-${track}`}
          onScroll={event => onScroll?.(event.currentTarget.scrollTop)}>
          {failed && <SeasonReadError retry={refresh} />}
          <WearScope key={track} wear={claim ? wear : undefined}>{wearing => <>
            <ul className={styles.rewards}>
              {(progress?.rewards ?? season.rewards.map(reward => ({ ...reward, claimed: false, claimable: false })))
                .filter(reward => reward.track === track).sort((a, b) => a.requiredDays - b.requiredDays).map(reward =>
                  <RewardRow key={reward.sku} reward={reward} claim={claim} reached={!!progress && progress.claimedDays >= reward.requiredDays}
                    trackOwned={track === 'free' || progress?.access === 'active'} wearing={wearing} onTitle={claim ? onTitle : undefined} />)}
            </ul>
            {wearing?.hook.error ? <p className={styles.claimOutcome} role="alert">{wearing.hook.error}</p>
              : wearing && <p className={styles.wearOutcome} role="status">{wearing.hook.notice}</p>}
          </>}</WearScope>
          {claim && onLooks && <button type="button" className={`${styles.link} ${styles.allLooks}`} data-all-looks="" onClick={onLooks}>{TEXT.allLooks}</button>}
          {track === 'cosmetic' && <div className={styles.trackDetails}>
            {progress?.access === 'active' ? <p className={styles.claimed}>{TEXT.unlocked}</p> : <>
              <p className={styles.price}>{passPrice(season)}</p>
              <p>Sales end {seasonUtcBoundary(season.salesEndAt, pass.utcDay)}</p>
              {progress?.access === 'revoked' && <p className={styles.notice}>{TEXT.revoked}</p>}
              {pass.phase !== 'sale' && <p className={styles.notice}>{TEXT.closed}</p>}
              {pass.phase === 'sale' && !pass.checkoutOpen && <p className={styles.notice}>{TEXT.paused}</p>}
              {onShop && (pass.phase === 'sale' || !!claim && pass.phase !== 'archived') &&
                <button type="button" className={`${styles.button} ${pass.phase === 'sale' ? styles.primary : ''}`} data-season-shop="" onClick={onShop}>
                  {pass.phase === 'sale' ? TEXT.getTrack : 'Supporter shop'}
                </button>}
            </>}
            <p className={styles.muted}>{TEXT.trackNote}</p>
          </div>}
          {!claim && <SeasonSignIn />}
        </div>
        {settled?.failed && <p className={styles.claimOutcome} role="alert">{TEXT.claimError}</p>}
        <p className={styles.sr} role="status">{announcement}</p>
      </>}
      {!available && <div className={styles.body}>
        {navigation && <h2 id={heading}>{TEXT.pass}</h2>}
        {failed ? <SeasonReadError retry={refresh} />
          : <p role="status">{pass ? TEXT.empty : TEXT.loading}</p>}
      </div>}
    </div>
  </div>;
}
