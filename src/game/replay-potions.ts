import type { BattleLog, BattlePotion, PartyBattleLog } from '@contracts/events';

type PotionLog = Pick<BattleLog | PartyBattleLog, 'events'>;
const cache = new WeakMap<PotionLog, readonly Readonly<BattlePotion>[]>();

/** Only the logged drinks: no allowance, inventory count or healing calculation enters a replay. */
export function replayPotions(log: PotionLog): readonly Readonly<BattlePotion>[] {
  let drinks = cache.get(log);
  if (!drinks) {
    drinks = log.events.filter((event): event is Readonly<BattlePotion> => event.kind === 'potion');
    cache.set(log, drinks);
  }
  return drinks;
}

/** Seeking before the drink removes its chip; seeking forward restores it from the same log. */
export const potionDrunk = (log: PotionLog, drinkerId: string, throughMs: number) =>
  replayPotions(log).find(event => event.drinkerId === drinkerId && event.elapsedMs <= throughMs);
