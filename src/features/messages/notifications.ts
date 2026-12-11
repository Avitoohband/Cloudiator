// Words for the Notifications tab of the messages panel (spec "Added 2026-10-28: notifications"): what one of the player's own
// settled activities earned, from its credited summary (the same data the result screens show, owner-only). Plain text lines only,
// never markup. The currency is said as gold, the player-facing word for the `money` fields (the data keeps its field names).
import type { BoundDropConversion, EveningBoutSummary, ItemReward } from '@contracts/events';
import type { GameNotification } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { catalogItem } from '@domain/catalog';
import { dungeonOutcome } from '../dungeon/dungeon-text';
import { roleResultLines } from '../roles/role-xp';
import { drankFirstLine } from '../schedule/stamina-text';

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The line a level-up shows, e.g. "Level up! Now level 4". */
export const levelUpLine = (level: number): string => `Level up! Now level ${level}`;

/**
 * One item found: its rarity, catalog name and tier, with its quantity when it is more than one ("Rare Sword (tier 5)", "Uncommon
 * Light boots (tier 1) ×2"); salvage is only its name and quantity. A catalog entry this client does not know is named from its id
 * ("iron-sword:5:rare" is "Rare Iron sword (tier 5)"), so a future item is still listed.
 */
export function rewardItemName(item: ItemReward, includeTier = true): string {
  const template = item.catalogId.split(':')[0];
  if (template === CATALOG_V1.salvage.id) return CATALOG_V1.salvage.name;
  const name = catalogItem(item.catalogVersion, item.catalogId)?.name ?? capital(template.replace(/-/g, ' '));
  return `${capital(item.rarity)} ${name}${includeTier ? ` (tier ${item.tier})` : ''}`;
}

function itemLine(item: ItemReward): string {
  return `${rewardItemName(item)}${item.quantity > 1 ? ` ×${item.quantity}` : ''}`;
}

export function boundOverflowLines(overflow: readonly BoundDropConversion[] = []): string[] {
  return overflow.flatMap(item => {
    const name = catalogItem(item.catalogVersion, item.catalogId)?.name;
    return name && Number.isSafeInteger(item.salvage) && item.salvage > 0 ? [`Bag full. ${name} became ${item.salvage} Salvage.`] : [];
  });
}

const KIND_NAME = { expedition: 'Expedition', arena: 'Arena', tournament: 'Tournament', dungeon: 'Dungeon' } as const;

/** A v3 Arena evening's bouts (2.0) as settlement writes them in the owner's summary (1 to 3, rounds in order), or null for any other result. */
function eveningOf(n: GameNotification): EveningBoutSummary[] | null {
  const bouts: unknown = n.kind === 'arena' ? n.summary.bouts : undefined;
  if (!Array.isArray(bouts) || bouts.length < 1 || bouts.length > 3) return null;
  const fine = bouts.every((bout, i) => typeof bout === 'object' && bout !== null && bout.round === i + 1 && (bout.result === 'victory' || bout.result === 'defeat')
    && Number.isSafeInteger(bout.renown) && bout.renown >= 0 && Number.isSafeInteger(bout.ratingDelta) && ['human', 'npc', 'bot'].includes(bout.kind));
  return fine ? bouts as EveningBoutSummary[] : null;
}

/**
 * One line for a v3 evening's bouts (2.0, the approved mockup's notification, without the names, which a notification does not read): "Won
 * bout 1 (+5, rating +6) · lost bout 2 (+1, rating −5) · won bout 3 (+2)".
 */
export function eveningBoutsLine(bouts: readonly EveningBoutSummary[]): string {
  return bouts.map((bout, i) => {
    const parts = [bout.renown > 0 ? `+${bout.renown}` : '', bout.kind === 'human' && bout.ratingDelta ? `rating ${bout.ratingDelta > 0 ? '+' : '−'}${Math.abs(bout.ratingDelta)}` : '']
      .filter(Boolean);
    const word = bout.result === 'victory' ? 'won' : 'lost';
    return `${i === 0 ? capital(word) : word} bout ${bout.round}${parts.length ? ` (${parts.join(', ')})` : ''}`;
  }).join(' · ');
}

function titleOf(n: GameNotification): string {
  if (n.kind === 'training') return 'Training finished';
  if (n.kind === 'deep') return n.summary.success ? 'Delve cleared' : 'Delve ended';
  // 2.0: one notification an evening, "Arena evening: 2 of 3 won".
  const evening = eveningOf(n);
  if (evening) return `Arena evening: ${evening.filter(bout => bout.result === 'victory').length} of ${evening.length} won`;
  if (n.kind === 'dungeon') return dungeonOutcome(n.summary, 'you') ?? (n.destination ? `Dungeon finished: ${n.destination}` : 'Dungeon finished');
  const name = KIND_NAME[n.kind], result = n.summary.result;
  const title = `${name} ${result === 'victory' ? 'victory' : result === 'defeat' ? 'defeat' : 'finished'}`;
  return n.kind === 'expedition' && n.destination ? `${title}: ${n.destination}` : title;
}

/** The approved wide, phone and accessible Watch words; training has no replay. */
export function watchLabel(note: GameNotification): { wide: string; narrow: string; name: string } | null {
  if (note.kind === 'training') return null;
  const trip = note.kind === 'expedition' || note.kind === 'dungeon' || note.kind === 'deep';
  return { wide: trip ? '▶ Watch the trip' : '▶ Watch', narrow: trip ? '▶ The trip' : '▶ Watch', name: `${trip ? 'Watch the trip' : 'Watch'}: ${titleOf(note)}` };
}

/** Patch 1.6 (spec "Notification of a Training at the cap"): a Training that gave no point was full for the gladiator's level. */
export const TRAINING_FULL_LINE = 'No point: Training was full for your level';

/**
 * A notification as a title and its lines, in the order gold, XP, the level reached, renown, attribute points, the rating change,
 * each item found and the gold for items that did not fit (the result screens' wording). Only what was earned is listed; a result
 * that earned nothing says so in one line. A Training that gave no attribute point (the point cap, Patch 1.6) says so in its place,
 * never "No rewards"; an excess Training request settles as a Rest, which is no notification. `levelUp` is the level reached (the
 * same one the "Level up!" line names) when this result raised the level, else null.
 */
export function notificationLines(n: GameNotification): { title: string; lines: string[]; levelUp: number | null } {
  const r = n.summary.rewards, rating = n.summary.ratingDelta;
  const lines = [
    // 2.0.3 Potions place: the stamina potions the switch drank before it, first.
    n.potionsDrunk ? drankFirstLine(n.potionsDrunk) : null,
    r.money ? `+${r.money} gold` : null,
    r.xp ? `+${r.xp} XP` : null,
    n.levelAfter !== null ? levelUpLine(n.levelAfter) : null,
    ...roleResultLines(n.summary),
    r.renown ? `+${r.renown} renown` : null,
    r.attributePoints ? `+${r.attributePoints} attribute point${r.attributePoints === 1 ? '' : 's'}` : n.kind === 'training' ? TRAINING_FULL_LINE : null,
    rating === undefined ? null : rating === 0 ? 'Rating unchanged' : `Rating ${rating > 0 ? '+' : '−'}${Math.abs(rating)}`,
    ...(eveningOf(n) ? [eveningBoutsLine(eveningOf(n)!)] : []),
    ...(r.items ?? []).map(itemLine),
    ...boundOverflowLines(r.boundOverflow),
    r.overflowMoney ? `+${r.overflowMoney} gold for items that did not fit` : null,
  ].filter((line): line is string => line !== null);
  return { title: titleOf(n), lines: lines.length ? lines : ['No rewards'], levelUp: n.levelAfter };
}
