'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { ClaimDailyRewardCommand, CommandResult, DailyRewardValue } from '@contracts/commands';
import type { DailyRewardState } from '@contracts/reads';
import { DAILY_REWARDS, dailyRewardOf, type DailyReward } from '@domain/daily-reward';
import type { DisplayClock } from '../../game/display-clock';
import { attemptOf, keepsAttempt } from '../../lib/api/command-attempt';
import { useClockMode, type ClockMode } from '../../lib/clock-setting';
import { progressSound } from '../audio/use-owner-sound';
import { AtlasIcon } from '../shops/ShopArt';
import { ItemIcon } from '../inventory/ItemPresentation';
import type { SeasonTrack } from '@/lib/api/season-pass';
import type { GameGateway } from '@/lib/api/gateway';
import { GiftTabs, SeasonPassDialog, type GiftPage, type PassWear } from '../season-pass/SeasonPassCard';
import { PASS_TEXT, seasonReady } from '../season-pass/season-pass-text';
import { useSeasonClaim, type SeasonPassView } from '../season-pass/useSeasonPass';
import { claimedNote, claimedWords, claimRefusalText, dailyButtonName, PREVIEW_TEXT, readyNote, rewardWords, shownClaim, tileOf } from './daily-reward-text';
import styles from './daily-reward.module.css';

export type DailyRewardActions = {
  claim(command: ClaimDailyRewardCommand): Promise<CommandResult<DailyRewardValue>>;
  refresh(): Promise<void>;
  preview: boolean;
  ownerId?: string;
};

/** Day 7's supply chest in the order its words name it: each supply's icon and amount (a potion's icon is its item art). */
function supplies(reward: Pick<DailyReward, 'staminaPotions' | 'healthPotions' | 'salvage' | 'renown'>, size: number) {
  return [
    { id: 'stamina-potion', amount: reward.staminaPotions, icon: <ItemIcon catalogId="stamina-potion" size={size} /> },
    { id: 'health-potion', amount: reward.healthPotions, icon: <ItemIcon catalogId="health-potion" size={size} /> },
    { id: 'salvage', amount: reward.salvage, icon: <AtlasIcon frame="salvage" size={size} /> },
    { id: 'renown', amount: reward.renown, icon: <AtlasIcon frame="renown" size={size} /> },
  ];
}
/** Pure card markup, shared by the live button and the static rendering tests. Gold is at the gladiator's `level` (2.0.2). */
export function DailyRewardCard({ state, shown, busy, message, nowMs, clock, timeZone, titleId, panelId, level, onClaim, onClose, navigation, giftId }: {
  state: DailyRewardState; shown: DailyRewardValue | null; busy: boolean; message: string | null;
  nowMs: number; clock: ClockMode; timeZone?: string; titleId: string; panelId: string; level: number;
  onClaim(): void; onClose(): void;
  navigation?: ReactNode; giftId?: string;
}) {
  const day = shown?.day ?? state.day;
  const note = shown ? claimedNote(shown, level, nowMs, clock, timeZone) : null;
  const reward = dailyRewardOf(day, level);
  return <div id={panelId} className={styles.panel} role="dialog" aria-labelledby={titleId} data-daily-reward-panel="">
    {navigation}
    <div className={styles.page} {...(giftId ? { id: `${giftId}-content`, role: 'tabpanel', 'aria-labelledby': `${giftId}-daily` } : {})}>
    <div className={styles.head}>
      <div><p className={styles.eye}>Daily reward</p><h2 id={titleId}>Day {day} of 7</h2>
        <p className={styles.sub}>A reward each day you visit. Day 7 is the big one.</p></div>
      <button type="button" className={styles.close} data-sound="close" aria-label="Close" onClick={onClose} data-daily-close="">×</button>
    </div>
    <div className={styles.body}>
      {!shown && state.missed && <p className={styles.warn}>You missed a day, so the streak starts again at Day 1.</p>}
      <ol className={styles.days} aria-label="Seven days">
        {DAILY_REWARDS.map((_, index) => {
          const n = index + 1, tile = tileOf(n, day, shown !== null, level), reward = dailyRewardOf(n, level);
          return <li key={n} aria-label={tile.name} className={[styles.day, n === 7 ? styles.big : '', tile.done ? styles.done : '', tile.today ? styles.today : '', tile.next ? styles.next : ''].join(' ')}>
            <span className={styles.label}>{tile.label}</span>
            {/* Day 7, the supply chest: four supplies in two rows, each icon with its amount beside it (it fits a 360 px phone's tile). */}
            {n === 7 ? <span className={styles.supplies}>
              {supplies(reward, 20).map(supply => <span key={supply.id} data-daily-supply={supply.id}>
                <span className={styles.icon}>{supply.icon}</span><span className={styles.amount}>{supply.amount}</span></span>)}
            </span> : <><span className={styles.icon}><AtlasIcon frame="money" size={20} /></span><span className={styles.amount}>{reward.gold}</span></>}
            {tile.done && <span className={styles.check} aria-hidden="true">✓</span>}
          </li>;
        })}
      </ol>
      {/* When Claim leaves under the focus, the shell's focus rescue gives it to this marked line, which a screen reader then reads. */}
      {shown ? <p className={styles.claimed} role="status" tabIndex={-1} data-focus-target=""><span aria-hidden="true">✓</span><span>Claimed today: <b>{claimedWords(shown)}</b></span></p>
        // Busy, Claim stays focusable (aria-disabled; `claim` ignores a press then): Chrome drops the focus of a disabled button.
        : <button type="button" className={styles.claim} aria-label={`Claim ${rewardWords(day, level)}`} aria-disabled={busy || undefined} aria-busy={busy} data-sound={busy ? undefined : 'none'} onClick={onClaim} data-daily-claim="">
          Claim {reward.gold ? <><AtlasIcon frame="money" size={18} />{reward.gold} gold</>
            : supplies(reward, 18).map(supply => <span key={supply.id} className={styles.supply}>{supply.icon}<span>{supply.amount}</span></span>)}
        </button>}
      {/* A refusal line belongs to an unconfirmed claim: once the owner read shows today's claim, nothing is left to retry. */}
      {message && !shown && <p className={styles.error} role="alert">{message}</p>}
      <p className={styles.note}>{note ? <>{note.lead}Next: <b>{note.next}</b>, {note.when}</> : readyNote(state)}</p>
    </div>
    </div>
  </div>;
}

type Attempt = { nextDayAtMs: number; command: ClaimDailyRewardCommand };
export type GiftSeasonRequest = { id: number; from: 'link' | 'shop' };
export type GiftSeason = {
  view: SeasonPassView; scope: string; gladiatorId: string; gateway: GameGateway; request: GiftSeasonRequest | null;
  onShop(): void; onLooks(): void;
  /** Opens My gladiator's title picker, for a claimed title reward (2.0.3). */
  onTitle?(): void;
  /** Wear and Take off on a claimed reward's row (2.0.3). */
  wear?: PassWear;
};

export function DailyRewardButton({ reward, level, actions, displayClock, open, panelId, onToggle, onClose, buttonRef, timeZone, season }: {
  reward: DailyRewardState; level: number; actions: DailyRewardActions; displayClock: DisplayClock; open: boolean; panelId: string;
  onToggle(): void; onClose(): void; buttonRef?: Ref<HTMLButtonElement>; timeZone?: string;
  season?: GiftSeason;
}) {
  const attempt = useRef<Attempt | null>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ nextDayAtMs: number; text: string | null } | null>(null);
  const [claimedNow, setClaimedNow] = useState<DailyRewardValue | null>(null);
  const [nowMs, setNowMs] = useState(() => displayClock.now());
  const titleId = useId(), giftId = useId(), clock = useClockMode();
  const shown = shownClaim(reward, claimedNow);
  const [page, setPage] = useState<GiftPage>('daily'), [track, setTrack] = useState<SeasonTrack>('free');
  const scroll = useRef(0);
  const focusTab = useRef(false);
  const request = useRef<number | null>(null);
  const [restore, setRestore] = useState<number | undefined>();
  const ready = seasonReady(season?.view.pass);
  const name = shown && ready ? PASS_TEXT.ready : dailyButtonName({ ...reward, claimed: shown });
  const claimSeason = useSeasonClaim(season?.view.pass ?? null, season && !actions.preview ? {
    scope: season.scope, gladiatorId: season.gladiatorId, send: season.gateway.command, refreshOwner: actions.refresh,
  } : null, season?.view.refresh ?? (async () => null));
  const sessionKey = season ? `cloudiator.gift-panel.v1:${season.scope}` : null;
  const awaitingRequestedPass = !!season?.request && season.view.pass === null;
  const showTabs = !!season && (!!season.view.pass?.season || page === 'season' || awaitingRequestedPass);

  useEffect(() => {
    if (!sessionKey) return;
    try { if (sessionStorage.getItem(sessionKey) === 'season') setPage('season'); } catch { /* Memory lasts for this page. */ }
  }, [sessionKey]);
  useEffect(() => {
    if (!open) { setRestore(undefined); return; }
    if (!season?.request || !open || request.current === season.request.id) return;
    request.current = season.request.id;
    const fromShop = season.request.from === 'shop';
    setPage('season'); setRestore(fromShop ? season.request.id : undefined);
    if (fromShop) setTrack('cosmetic');
  }, [open, season?.request]);

  function selectPage(next: GiftPage) {
    focusTab.current = next !== page;
    setPage(next); setRestore(undefined);
    if (sessionKey) {
      try { sessionStorage.setItem(sessionKey, next); } catch { /* Memory lasts for this page. */ }
    }
  }
  useLayoutEffect(() => {
    if (!focusTab.current) return;
    focusTab.current = false;
    document.getElementById(`${giftId}-${page}`)?.focus({ preventScroll: true });
  }, [giftId, page]);

  useEffect(() => {
    if (!open) return;
    const update = () => { if (document.visibilityState === 'visible') setNowMs(displayClock.now()); };
    update();
    const off = displayClock.subscribe(update);
    const timer = window.setInterval(update, 30_000);
    document.addEventListener('visibilitychange', update);
    return () => { off(); window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [displayClock, open]);

  useEffect(() => {
    if (!open) return;
    const panel = document.getElementById(panelId);
    if (season?.request && request.current !== season.request.id) return;
    const target = panel?.querySelector<HTMLButtonElement>('[data-daily-claim]')
      ?? panel?.querySelector<HTMLButtonElement>('[data-season-claim="day"]')
      ?? panel?.querySelector<HTMLButtonElement>('[data-daily-close]');
    target?.focus();
    // The card keeps focus on user-initiated tab changes and restores its own shop opener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, panelId]);

  const claim = async () => {
    if (sending.current || shown) return;
    if (actions.preview) { setMessage({ nextDayAtMs: reward.nextDayAtMs, text: PREVIEW_TEXT }); return; }
    const current = attemptOf(attempt.current, previous => previous.nextDayAtMs === reward.nextDayAtMs,
      operationId => ({ nextDayAtMs: reward.nextDayAtMs, command: { kind: 'claim-daily-reward' as const, operationId } }), () => crypto.randomUUID());
    attempt.current = current;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      let result: CommandResult<DailyRewardValue>;
      try { result = await actions.claim(current.command); }
      catch { result = { ok: false, code: 'unavailable' }; }
      if (result.ok) {
        attempt.current = null;
        setClaimedNow(result.value);
        if (actions.ownerId) progressSound.confirmDaily(actions.ownerId, result.value.nextDayAtMs);
      } else {
        if (!keepsAttempt(result.code)) attempt.current = null;
        setMessage({ nextDayAtMs: current.nextDayAtMs, text: claimRefusalText(result.code) });
      }
      if (result.ok || result.code === 'daily-limit') {
        // A failed refresh cannot turn a confirmed receipt into an uncertain send.
        try { await actions.refresh(); } catch { /* The next owner sync will bring the wallet and streak. */ }
      }
    } finally { sending.current = false; setBusy(false); }
  };

  const navigation = showTabs ? <GiftTabs selected={page} select={selectPage} id={giftId} /> : undefined;
  return <>
    <button ref={buttonRef} type="button" className={styles.button} data-daily-reward-button="" aria-label={name} title="Daily reward"
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={onToggle}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v8h14v-8" /><path d="M12 8v12" />
        <path d="M12 8C10.5 4.5 7 4 7 6.2 7 7.6 9.5 8 12 8zM12 8c1.5-3.5 5-4 5-1.8C17 7.6 14.5 8 12 8z" />
      </svg>
      {(!shown || ready) && <span className={styles.dot} data-testid="daily-reward-dot" aria-hidden="true" />}
    </button>
    {open && (page === 'season' && season
      ? <SeasonPassDialog id={panelId} giftId={giftId} navigation={navigation} view={season.view} track={track} selectTrack={next => { setTrack(next); scroll.current = 0; }}
        claim={claimSeason} onShop={season.onShop} onLooks={season.onLooks} onTitle={season.onTitle} wear={season.wear} onClose={onClose} scrollTop={scroll.current}
        onScroll={top => { scroll.current = top; }} restore={restore} />
      : <DailyRewardCard state={reward} shown={shown} busy={busy} message={message?.nextDayAtMs === reward.nextDayAtMs ? message.text : null}
        nowMs={nowMs} clock={clock} timeZone={timeZone} titleId={titleId} panelId={panelId} level={level} onClaim={() => void claim()} onClose={onClose}
        navigation={navigation} giftId={showTabs ? giftId : undefined} />)}
  </>;
}
