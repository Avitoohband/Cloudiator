import type { OwnerState } from '@contracts/reads';
import { staminaGain, STAMINA_POTION } from '@domain/potions';
import type { ClockMode } from '../../lib/clock-setting';
import { PotionArt } from './PotionArt';
import { AtlasIcon } from '../shops/ShopArt';
import { drinkCountText, drinkLimitText, partialNote, STAMINA_FULL } from './potion-text';
import styles from './InventoryPanel.module.css';

/**
 * The same drink and game-day allowance in the chosen stack's card and beside the stamina bar. In the card Drink is the card's one main
 * action, the gold `.primary-button` (2.0.4 part 3 Task 11); the compact row beside the stamina bar keeps its own gold button.
 */
export function StaminaPotionControl({ owner, nowMs, clock, busy, drink, compact = false, sounds = false }: {
  owner: OwnerState; nowMs: number; clock: ClockMode; busy: boolean; drink(): void; compact?: boolean;
  /** The accepted drink plays the potion sound itself (`useStaminaDrink`), so the press makes no menu sound. */
  sounds?: boolean;
}) {
  const allowance = owner.staminaPotions;
  if (!allowance) return null;
  const { current, maximum } = owner.stamina;
  const gain = staminaGain(current, maximum), full = gain === 0, limit = allowance.drunkToday >= STAMINA_POTION.perGameDay;
  const count = owner.inventory.filter(item => item.catalogId === 'stamina-potion' && item.reservation === null && !owner.pendingBuild?.reservedItemIds.includes(item.id))
    .reduce((n, item) => n + item.quantity, 0);
  const line = limit ? drinkLimitText(allowance.nextGameDayAtMs, nowMs, clock) : drinkCountText(allowance.drunkToday);
  if (!compact) return <div className={styles.drinkBox} data-stamina-potion="">
    {/* 2.0.6 fix round 1: no heading and tight lines, so the Drink button and the Sell row beneath it fit the phone sheet. */}
    <div className={styles.drinkInfo}>
      <p><AtlasIcon frame="stamina" size={14} /> Stamina {current} / {maximum} → {current + gain} / {maximum}</p>
      <p className={styles.hint}>{line}</p>
    </div>
    {!full && !limit && gain < STAMINA_POTION.restore && <p className={styles.hint}>{partialNote(gain, maximum)}</p>}
    <button type="button" className="primary-button" disabled={full || limit || count === 0} aria-disabled={busy || undefined} data-sound={sounds && !busy ? 'none' : undefined} onClick={() => { if (!busy) drink(); }}>
      Drink · +{STAMINA_POTION.restore} stamina
    </button>
    {full && <p>{STAMINA_FULL}</p>}
  </div>;
  return <div className={`${styles.sellBox} ${styles.potionRow}`} data-stamina-potion="">
    <PotionArt potion="stamina-potion" size={28} /><div className={styles.potionSummary}><b>Stamina potion ×{count}</b><p className="muted">+{STAMINA_POTION.restore} stamina · {line}</p></div>
    {!full && !limit && gain < STAMINA_POTION.restore && <p className={styles.hint}>{partialNote(gain, maximum)}</p>}
    <button type="button" className={styles.drinkButton} disabled={full || limit || count === 0} aria-disabled={busy || undefined} data-sound={sounds && !busy ? 'none' : undefined} onClick={() => { if (!busy) drink(); }}>
      Drink · +{STAMINA_POTION.restore}
    </button>
    {full && <p>{STAMINA_FULL}</p>}
  </div>;
}
