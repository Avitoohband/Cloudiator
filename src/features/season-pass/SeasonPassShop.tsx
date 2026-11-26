import { useId, useLayoutEffect, useRef } from 'react';
import type { OwnerState } from '@contracts/reads';
import { isSeasonPassSku, skuName, type Sku } from '@contracts/payments';
import type { GameGateway } from '@/lib/api/gateway';
import type { SupporterShopRead } from '@/lib/api/payments';
import type { SeasonPass } from '@/lib/api/season-pass';
import { RewardPreview, SeasonReadError, SeasonSignIn } from './SeasonPassCard';
import { PASS_TEXT as TEXT, passPrice, reachableMilestones, seasonUtcBoundary } from './season-pass-text';
import { useCheckout, type PayPalReturn } from '../supporter/useCheckout';
import { SUPPORTER_TEXT } from '../supporter/supporter-text';
import styles from './season-pass.module.css';

export type SeasonShop = {
  pass: SeasonPass | null;
  failed: boolean;
  focused: boolean;
  onBack(): void;
  refreshPass(): Promise<SeasonPass | null>;
};

export function SeasonProduct({ pass, sku = pass?.season?.sku, focus, onBack, children }: {
  pass: SeasonPass | null; sku?: Sku; focus?: boolean; onBack(): void; children: React.ReactNode;
}) {
  const id = useId(), heading = useRef<HTMLHeadingElement>(null), season = pass?.season;
  useLayoutEffect(() => { if (focus) heading.current?.focus({ preventScroll: true }); }, [focus]);
  return <article className={styles.shop} aria-labelledby={id} data-sku={sku} data-season-product="">
    <h3 id={id} ref={heading} tabIndex={-1}>{season ? `${season.title} cosmetic track` : sku ? skuName(sku) : TEXT.cosmetic}</h3>
    {season && pass && <>
      <ul className={styles.rewards}>
        {season.rewards.filter(reward => reward.track === 'cosmetic').sort((a, b) => a.requiredDays - b.requiredDays)
          .map(reward => <RewardPreview key={reward.sku} reward={reward} />)}
      </ul>
      <p className={styles.price}>{passPrice(season)}</p>
      <p>{TEXT.accountBound}</p>
      <p>Sales end {seasonUtcBoundary(season.salesEndAt, pass.utcDay)}</p>
      {pass.progress && <p>{TEXT.dayCount(pass.progress.claimedDays)}</p>}
    </>}
    {children}
    <button type="button" className={styles.link} onClick={onBack}>{TEXT.back}</button>
  </article>;
}

export function VisitorSeasonShop({ season }: { season: SeasonShop }) {
  return <section aria-label="Supporter shop">
    <SeasonProduct pass={season.pass} focus={season.focused} onBack={season.onBack}>
      {season.failed && <SeasonReadError retry={season.refreshPass} />}
      {!season.pass?.checkoutOpen && <p className={styles.notice}>{TEXT.paused}</p>}
      <SeasonSignIn />
    </SeasonProduct>
  </section>;
}

export function PlayerSeasonProduct({ season, sku, owner, gateway, shop, refresh, refreshOrders, reference, onReturnHandled, focus }: {
  season: SeasonShop; sku: Sku; owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>;
  refreshOrders(): Promise<void>;
  reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void;
  focus?: boolean;
}) {
  const pass = season.pass?.season?.sku === sku ? season.pass : null;
  const access = pass?.progress?.access;
  const flow = useCheckout(sku, { gateway, owner, shop, reference, onReturnHandled,
    refresh: async () => { await Promise.allSettled([refreshOrders(), refresh(), season.refreshPass()]); },
  });
  const reachable = pass && reachableMilestones(pass);
  const pending = flow.state === 'pending' || flow.state === 'confirming' || flow.state === 'opening'
    || (flow.state === 'owned' && access === 'none');
  const review = flow.state === 'error' && flow.code === 'review';
  const closed = pass?.phase !== 'sale', paused = !pass?.checkoutOpen || !shop.checkoutOpen || flow.code === 'paused';
  const noReward = !!reachable && !reachable.earned && reachable.upcoming.length === 0;
  const mayBuy = !season.failed && !closed && !paused && !noReward && !pending && !review && access !== 'active';
  const readyOrder = flow.state === 'pending' || flow.state === 'confirming';
  const revoked = access === 'revoked' || flow.state === 'revoked';
  const unlocked = access === 'active' && flow.state !== 'revoked';
  const status = review ? SUPPORTER_TEXT.review : unlocked ? TEXT.unlocked : pending ? TEXT.pending : flow.state === 'cancelled'
    ? TEXT.cancelled : flow.state === 'failed' || (flow.state === 'error' && flow.code !== 'paused' && flow.code !== 'expired') ? TEXT.failed : null;
  return <SeasonProduct pass={pass} sku={isSeasonPassSku(sku) ? sku : undefined} focus={focus} onBack={season.onBack}>
    {season.failed && <SeasonReadError retry={season.refreshPass} />}
    {reachable?.earned && <p>{TEXT.earned}</p>}
    {reachable?.upcoming.map(day => <p key={day}>{TEXT.reach(day)}</p>)}
    {noReward && <p className={styles.notice}>{TEXT.noReach}</p>}
    {status && <p role="status" className={unlocked ? styles.claimed : styles.notice}>{status}</p>}
    {revoked && <p role="status" className={styles.notice}>{TEXT.revoked}</p>}
    {closed && access !== 'active' && <p className={styles.notice}>{TEXT.closed}</p>}
    {paused && !closed && access !== 'active' && <p className={styles.notice}>{TEXT.paused}</p>}
    {readyOrder && <button type="button" className={styles.button} aria-disabled={flow.state === 'confirming' || undefined}
      aria-busy={flow.state === 'confirming' || undefined} onClick={() => void flow.check()}>{TEXT.check}</button>}
    {mayBuy && <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void flow.create()}>Continue to PayPal</button>}
  </SeasonProduct>;
}
