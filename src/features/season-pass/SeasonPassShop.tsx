import { useId, useLayoutEffect, useRef } from 'react';
import type { OwnerState } from '@contracts/reads';
import { isSeasonPassSku, skuName, type Sku } from '@contracts/payments';
import type { GameGateway } from '@/lib/api/gateway';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { SEASON_REWARDS, seasonDays, type SeasonPass, type SeasonReward } from '@/lib/api/season-pass';
import { RewardPreview, SeasonReadError, SeasonSignIn } from './SeasonPassCard';
import { PASS_TEXT as TEXT, outOfReachLine, passPrice, reachableMilestones, seasonUtcBoundary } from './season-pass-text';
import { useCheckout, type PayPalReturn } from '../supporter/useCheckout';
import { SUPPORTER_TEXT } from '../supporter/supporter-text';
import { SupporterDialog } from '../supporter/SupporterDialog';
import { untilDay } from '../supporter/shop-tabs';
import { AtlasIcon, PetArt } from '../shops/ShopArt';
import supporterStyles from '../supporter/supporter.module.css';
import styles from './season-pass.module.css';

export type SeasonShop = {
  pass: SeasonPass | null;
  failed: boolean;
  focused: boolean;
  onBack(): void;
  refreshPass(): Promise<SeasonPass | null>;
};

/** The product's name: "Winter pass cosmetic track". */
const productName = (season: NonNullable<SeasonPass['season']> | null | undefined, sku?: Sku) =>
  season ? `${season.title} cosmetic track` : sku ? skuName(sku) : TEXT.cosmetic;

/** One reward in the offer's row (polish round 2): its icon and its day, as the mockup draws them; its name for screen readers. */
function OfferReward({ reward }: { reward: SeasonReward }) {
  const { name, icon } = SEASON_REWARDS[reward.sku];
  return <li data-season-reward={reward.sku}>
    <span className={styles.offerIcon}><AtlasIcon frame={icon} size={32} data={{ 'data-reward-icon': icon }} /></span>
    <span className={styles.sr}>{`${name}, `}</span>
    <span><span className={styles.dayWord}>Day </span>{reward.requiredDays}</span>
  </li>;
}

/**
 * The pass as a product. `offer` (Patch 2.0.2) is the Supporter shop's card under Limited time: a tag with the sale's last day, the
 * track's final reward drawn large, and a link that opens the Season pass (no sales-end line: the tag says it). Polish round 2 (Avi,
 * 4 Dec): the offer is the mockup's card, no taller than the skins beside it: the track's rewards in one row, the price, Buy and the
 * link; the account and day-count lines stay in the Season pass's own product.
 */
export function SeasonProduct({ pass, sku = pass?.season?.sku, focus, onBack, children, offer = false }: {
  pass: SeasonPass | null; sku?: Sku; focus?: boolean; onBack(): void; children: React.ReactNode; offer?: boolean;
}) {
  const id = useId(), heading = useRef<HTMLHeadingElement>(null), season = pass?.season;
  useLayoutEffect(() => { if (focus) heading.current?.focus({ preventScroll: true }); }, [focus]);
  const rewards = season?.rewards.filter(reward => reward.track === 'cosmetic').sort((a, b) => a.requiredDays - b.requiredDays) ?? [];
  const finale = offer ? rewards.at(-1) : undefined;
  return <article className={offer ? `${styles.shop} ${styles.offer}` : styles.shop} aria-labelledby={id} data-sku={sku} data-season-product="">
    {offer && season && <p className={styles.tag}>{`${TEXT.pass} · until ${untilDay(Date.parse(season.salesEndAt))}`}</p>}
    {/* The final reward drawn large: a pet whole, as the camp draws it (polish round), anything else by its icon. */}
    {finale && <div className={styles.art} aria-hidden="true">{SEASON_REWARDS[finale.sku].kind === 'pet' ? <PetArt pet={finale.sku} />
      : <AtlasIcon frame={SEASON_REWARDS[finale.sku].icon} size={64} />}</div>}
    <h3 id={id} ref={heading} tabIndex={-1}>{productName(season, sku)}</h3>
    {season && pass && <>
      {offer ? <ul className={styles.offerRewards} data-offer-rewards="">
        {rewards.map(reward => <OfferReward key={reward.sku} reward={reward} />)}
      </ul> : <ul className={styles.rewards}>
        {rewards.map(reward => <RewardPreview key={reward.sku} reward={reward} />)}
      </ul>}
      {/* The offer reads as the shop's other cards ("$4.99 · one time"; polish round); the Season pass panel keeps its line. */}
      <p className={styles.price}>{offer ? `${formatPrice(season.amountMinor, season.currency)} · one time` : passPrice(season)}</p>
      {!offer && <>
        <p>{TEXT.accountBound}</p>
        <p>Sales end {seasonUtcBoundary(season.salesEndAt, pass.utcDay)}</p>
        {pass.progress && <p>{TEXT.dayCount(pass.progress.claimedDays, seasonDays(season))}</p>}
      </>}
    </>}
    {children}
    <button type="button" className={styles.link} onClick={onBack}>{offer ? TEXT.open : TEXT.back}</button>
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

export function PlayerSeasonProduct({ season, sku, owner, gateway, shop, refresh, refreshOrders, reference, onReturnHandled, focus, offer = false }: {
  season: SeasonShop; sku: Sku; owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>;
  refreshOrders(): Promise<void>;
  reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void;
  focus?: boolean;
  /** Patch 2.0.2: the offer under Limited time: one gold "Buy for $4.99" that asks first (as every Supporter shop card does). */
  offer?: boolean;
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
  const name = productName(pass?.season, sku), price = pass?.season ? formatPrice(pass.season.amountMinor, pass.season.currency) : '';
  // The offer's one line on what is still within reach, in its Buy confirmation (polish round 2): the soonest reward, else the earned.
  const soonest = reachable?.upcoming[0];
  const reachLine = soonest !== undefined ? TEXT.reach(soonest) : reachable?.earned ? TEXT.earned : null;
  const outLine = pass ? outOfReachLine(pass) : null;
  return <SeasonProduct pass={pass} sku={isSeasonPassSku(sku) ? sku : undefined} focus={focus} onBack={season.onBack} offer={offer}>
    {season.failed && <SeasonReadError retry={season.refreshPass} />}
    {!offer && reachable?.earned && <p>{TEXT.earned}</p>}
    {!offer && reachable?.upcoming.map(day => <p key={day}>{TEXT.reach(day)}</p>)}
    {noReward && <p className={styles.notice}>{TEXT.noReach}</p>}
    {status && <p role="status" className={unlocked ? styles.claimed : styles.notice}>{status}</p>}
    {revoked && <p role="status" className={styles.notice}>{TEXT.revoked}</p>}
    {closed && access !== 'active' && <p className={styles.notice}>{TEXT.closed}</p>}
    {paused && !closed && access !== 'active' && <p className={styles.notice}>{TEXT.paused}</p>}
    {readyOrder && <button type="button" className={styles.button} aria-disabled={flow.state === 'confirming' || undefined}
      aria-busy={flow.state === 'confirming' || undefined} onClick={() => void flow.check()}>{TEXT.check}</button>}
    {mayBuy && !offer && <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void flow.create()}>Continue to PayPal</button>}
    {mayBuy && offer && <button type="button" className={`${styles.button} ${styles.primary} ${supporterStyles.primary}`}
      onClick={() => flow.confirm()}>{`Buy for ${price}`}</button>}
    {offer && <SupporterDialog open={flow.state === 'confirm' && mayBuy} title={`Buy ${name}`} confirm="Continue to PayPal"
      onConfirm={() => void flow.create()} onClose={flow.dismiss}>
      <p>{SUPPORTER_TEXT.confirm(name, price)}</p>{reachLine && <p>{reachLine}</p>}{outLine && <p>{outLine}</p>}<p>{SUPPORTER_TEXT.checkoutHelp}</p>
    </SupporterDialog>}
  </SeasonProduct>;
}
