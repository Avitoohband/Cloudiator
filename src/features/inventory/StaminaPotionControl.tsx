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
export function StaminaPotionControl({ owner, nowMs, clock, busy, drink, compact = false }: {
  owner: OwnerState; nowMs: number; clock: ClockMode; busy: boolean; drink(): void; compact?: boolean;
}) {
  const allowance = owner.staminaPotions;
  if (!allowance) return null;
  const { current, maximum } = owner.stamina;
  const gain = staminaGain(current, maximum), full = gain === 0, limit = allowance.drunkToday >= STAMINA_POTION.perGameDay;
  const count = owner.inventory.filter(item => item.catalogId === 'stamina-potion' && item.reservation === null && !owner.pendingBuild?.reservedItemIds.includes(item.id))
    .reduce((n, item) => n + item.quantity, 0);
  const line = limit ? drinkLimitText(allowance.nextGameDayAtMs, nowMs, clock) : drinkCountText(allowance.drunkToday);
  return <div className={`${styles.sellBox} ${compact ? styles.potionRow : ''}`} data-stamina-potion="">
    {compact ? <><PotionArt potion="stamina-potion" size={28} /><div className={styles.potionSummary}><b>Stamina potion ×{count}</b><p className="muted">+{STAMINA_POTION.restore} stamina · {line}</p></div></>
      : <><h4>Drink</h4><p><AtlasIcon frame="stamina" size={14} /> Stamina {current} / {maximum} → {current + gain} / {maximum}</p></>}
    {!full && !limit && gain < STAMINA_POTION.restore && <p className={styles.hint}>{partialNote(gain, maximum)}</p>}
    <button type="button" className={compact ? styles.drinkButton : 'primary-button'} disabled={full || limit || count === 0} aria-disabled={busy || undefined} onClick={() => { if (!busy) drink(); }}>
      Drink · +{STAMINA_POTION.restore}{compact ? '' : ' stamina'}
    </button>
    {!compact && <p className={styles.hint}>{line}</p>}
    {full && <p>{STAMINA_FULL}</p>}
  </div>;
}
