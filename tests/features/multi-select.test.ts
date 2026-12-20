import { describe, expect, it } from 'vitest';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { npcSaleValue } from '@domain/inventory';
import { salvageYield } from '@domain/forge';
import { RULES_V1 } from '@domain/rules-v1';
import { itemFixture, ownerFixture } from '../fixtures/domain';
import { canPick, pickTotals, pickedPieces, pickedRun } from '../../src/features/inventory/multi-select';
import {
  pickedConfirmButton, pickedCount, pickedHeading, pickedNames, pickedProgress, pickedSaleLine, pickedSalvageButton, pickedSalvageDone, pickedSellButton,
  pickedSoldPart, pickedStale, pickedWhy, saleRunRefusal, saleRunUnknown,
} from '../../src/features/inventory/refusal-text';

// 2.0.4 part 3 Task 11 (Avi, 19 Dec: "add multi select in items for salvage or sell"): Inventory's Select mode picks gear pieces; potions and
// salvage keep their own quantity box, and a reserved piece (worn, queued, listed, set aside for a fight) is never picked.
const piece = (catalogId: string, id: string, extra: Partial<ItemInstance> = {}): ItemInstance => ({ ...itemFixture(CATALOG_V1.items[catalogId]), id, ...extra });
const material = (catalogId: 'salvage' | 'stamina-potion' | 'health-potion', id: string, quantity: number): ItemInstance => {
  const entry = catalogId === 'salvage' ? CATALOG_V1.salvage : CATALOG_V1.potions[catalogId];
  return { id, ownerId: ownerFixture.gladiatorId, catalogId, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: structuredClone(entry.stats), quantity,
    origin: catalogId === 'salvage' ? 'expedition' : 'shop', binding: 'tradable', reservation: null };
};
const owner = (inventory: ItemInstance[], change: (state: OwnerState) => void = () => {}): OwnerState => {
  const state: OwnerState = { ...structuredClone(ownerFixture), inventory };
  change(state);
  return state;
};

describe('canPick', () => {
  it('accepts a free weapon or armor piece', () => {
    const sword = piece('sword:1:common', 'sword'), armor = piece('light-armor:5:rare', 'armor');
    const state = owner([sword, armor]);
    expect(canPick(state, sword)).toEqual({ ok: true });
    expect(canPick(state, armor)).toEqual({ ok: true });
  });

  it('refuses a worn, a queued and a listed piece, each with its reason in player words', () => {
    const worn = piece('sword:1:common', 'worn', { reservation: { kind: 'equipment', referenceId: ownerFixture.gladiatorId } });
    const queued = piece('spear:1:common', 'queued', { reservation: { kind: 'pending-build', referenceId: 'operation' } });
    const listed = piece('axe:1:common', 'listed', { reservation: { kind: 'listing', referenceId: 'listing' } });
    const state = owner([worn, queued, listed], next => {
      next.currentBuild.equipment.weapon = worn.id;
      next.pendingBuild = { build: { ...structuredClone(next.currentBuild), equipment: { ...next.currentBuild.equipment, weapon: queued.id } },
        effectiveSlotIndex: next.processedSlotIndex + 1, reservedMoney: 0, reservedItemIds: [queued.id], operationId: 'operation' };
    });
    expect(canPick(state, worn)).toEqual({ ok: false, reason: 'Worn: change gear first' });
    expect(canPick(state, queued)).toEqual({ ok: false, reason: 'Queued to wear: change gear first' });
    expect(canPick(state, listed)).toEqual({ ok: false, reason: 'Listed for sale' });
  });

  it('refuses a piece worn now by the build alone, as the server reserves it', () => {
    const sword = piece('sword:1:common', 'sword');
    const state = owner([sword], next => { next.currentBuild.equipment.weapon = sword.id; });
    expect(canPick(state, sword)).toEqual({ ok: false, reason: 'Worn: change gear first' });
  });

  it('refuses potions and salvage, which keep their quantity box, and a potion set aside for a fight says so', () => {
    const stamina = material('stamina-potion', 'stamina', 3), salvage = material('salvage', 'salvage', 7), health = material('health-potion', 'health', 2);
    const free = owner([stamina, salvage, health]);
    expect(canPick(free, stamina)).toEqual({ ok: false, reason: 'Potions are sold from their card' });
    expect(canPick(free, health)).toEqual({ ok: false, reason: 'Potions are sold from their card' });
    expect(canPick(free, salvage)).toEqual({ ok: false, reason: 'Salvage is sold from its card' });
    // Task 9b: the two health potions a fight may drink are set aside until it ends.
    const fighting = owner([health], next => { next.healthPotionsSetAside = 2; });
    expect(canPick(fighting, health)).toEqual({ ok: false, reason: 'Set aside for a fight' });
  });
});

describe('pickTotals', () => {
  it('sums the gold and the salvage over a mixed set, and counts a piece the NPC does not buy as not sellable', () => {
    const sword = piece('sword:1:common', 'sword'), armor = piece('light-armor:5:rare', 'armor'), renown = piece('sword:1:renown', 'renown');
    const items = [sword, armor, renown];
    const gold = npcSaleValue(sword, CATALOG_V1, RULES_V1)! + npcSaleValue(armor, CATALOG_V1, RULES_V1)!;
    expect(npcSaleValue(renown, CATALOG_V1, RULES_V1)).toBeNull();
    expect(pickTotals(items, RULES_V1)).toEqual({ count: 3, sellable: 2, gold, salvageable: 3,
      salvage: salvageYield(sword)! + salvageYield(armor)! + salvageYield(renown)! });
    expect(gold).toBeGreaterThan(0);
  });

  it('is all zero for nothing picked', () => {
    expect(pickTotals([], RULES_V1)).toEqual({ count: 0, sellable: 0, gold: 0, salvageable: 0, salvage: 0 });
  });
});

describe('pickedPieces', () => {
  it('drops a piece that became worn and expands a stack tile to its free pieces', () => {
    const sword = piece('sword:1:common', 'sword'), axe = piece('axe:1:common', 'axe');
    const boots = ['boots-a', 'boots-b', 'boots-c'].map(id => piece('light-boots:1:common', id));
    const before = owner([sword, axe, ...boots]);
    // The stack tile is known by its first piece's id; picking it takes all three boots.
    const picked = new Set([sword.id, axe.id, boots[0].id]);
    expect(pickedPieces(before, picked).map(item => item.id)).toEqual(['sword', 'axe', 'boots-a', 'boots-b', 'boots-c']);
    // The sword is worn now: it is no longer picked; the rest stay.
    const after = owner(structuredClone([sword, axe, ...boots]), next => {
      next.inventory[0].reservation = { kind: 'equipment', referenceId: next.gladiatorId };
      next.currentBuild.equipment.weapon = 'sword';
    });
    expect(pickedPieces(after, picked).map(item => item.id)).toEqual(['axe', 'boots-a', 'boots-b', 'boots-c']);
  });

  it('drops a picked piece that left the bag, and a stack piece that was listed leaves the stack and the picks', () => {
    const boots = ['boots-a', 'boots-b', 'boots-c'].map(id => piece('light-boots:1:common', id));
    const state = owner([boots[0], { ...boots[1], reservation: { kind: 'listing', referenceId: 'listing' } }, boots[2]]);
    expect(pickedPieces(state, new Set(['boots-a', 'gone'])).map(item => item.id)).toEqual(['boots-a', 'boots-c']);
  });

  it('returns the current pieces, not the ones seen when they were picked', () => {
    const sword = piece('sword:1:common', 'sword');
    const state = owner([{ ...sword, upgrade: 1 }]);
    expect(pickedPieces(state, new Set(['sword']))[0].upgrade).toBe(1);
  });
});

describe('pickedRun', () => {
  it('sends the picked tiles in the bag’s order, each stack from its end, so a stack’s first piece (its tile’s key, so its pick) goes last', () => {
    const sword = piece('sword:1:common', 'sword'), axe = piece('axe:1:common', 'axe');
    const boots = ['boots-a', 'boots-b', 'boots-c'].map(id => piece('light-boots:1:common', id));
    const state = owner([sword, ...boots, axe]);
    expect(pickedRun(state, new Set([sword.id, boots[0].id, axe.id])).map(item => item.id)).toEqual(['sword', 'boots-c', 'boots-b', 'boots-a', 'axe']);
    // The same pieces as `pickedPieces`, only in the order a run sends them.
    expect(new Set(pickedRun(state, new Set([boots[0].id])))).toEqual(new Set(pickedPieces(state, new Set([boots[0].id]))));
  });
});

describe('the picked items’ lines', () => {
  it('words the bar, the confirmation and the outcome, with a comma from 1,000', () => {
    expect(pickedCount(3)).toBe('3 picked');
    expect(pickedSellButton(1250)).toBe('Sell · 1,250 gold');
    expect(pickedSalvageButton(6)).toBe('Salvage · 6 salvage');
    expect(pickedWhy('salvage', 2)).toBe('2 picked items can’t be salvaged.');
    expect(pickedWhy('sell', 1)).toBe('1 picked item can’t be sold.');
    expect(pickedHeading('sell', 3, 45)).toBe('Sell 3 items for 45 gold?');
    expect(pickedHeading('salvage', 3, 6)).toBe('Salvage 3 items for 6 salvage?');
    expect(pickedConfirmButton('sell', 3)).toBe('Sell 3 items');
    expect(pickedConfirmButton('salvage', 1)).toBe('Salvage 1 item');
    expect(pickedProgress('sell', 1, 3)).toBe('Selling 1 of 3…');
    expect(pickedProgress('salvage', 2, 3)).toBe('Salvaging 2 of 3…');
    expect(pickedSaleLine(45, 3, true)).toBe('Sold 3 items for 45 gold. You can buy them back in Shops until the next game day.');
    expect(pickedSaleLine(10, 1, true)).toBe('Sold 1 item for 10 gold. You can buy it back in Shops until the next game day.');
    expect(pickedSaleLine(1200, 12, true)).toBe('Sold 12 items for 1,200 gold. You can buy back the last 10 in Shops until the next game day.');
    expect(pickedSaleLine(45, 3, false)).toBe('Sold 3 items for 45 gold.');
    expect(pickedSalvageDone(3, 6, 13)).toBe('Salvaged 3 items: +6 salvage. You have 13 salvage.');
    expect(pickedStale('sell')).toBe('Your inventory changed. Review the updated inventory before selling.');
  });

  it('stops with the stack run’s pattern: what was done, then what stopped it', () => {
    expect(saleRunRefusal(pickedSoldPart(1, 3, 10), 2, 'conflict'))
      .toBe('Sold 1 of 3 items for 10 gold. Sale 2 was refused: your inventory changed. Review the updated items and sell the rest again.');
    expect(saleRunUnknown(pickedSoldPart(0, 3, 0), 1)).toBe('The result of sale 1 is unknown; check your gold. Review the updated items and sell the rest again.');
  });

  it('lists one line per kind of piece, at most six, then how many more', () => {
    const kinds = ['sword:1:common', 'axe:1:common', 'spear:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'light-armor:1:common', 'heavy-boots:1:common'];
    const boots = ['b1', 'b2', 'b3'].map(id => piece('light-boots:1:common', id));
    expect(pickedNames([piece('sword:1:common', 's'), ...boots])).toEqual(['Sword, level 1 common', '3 × Light boots, level 1 common']);
    const many = [...kinds.map((id, n) => piece(id, `k${n}`)), ...boots];
    expect(pickedNames(many)).toEqual(['Sword, level 1 common', 'Axe, level 1 common', 'Spear, level 1 common', 'Round shield, level 1 common',
      'Iron helmet, level 1 common', 'Light armor, level 1 common', 'and 4 more']);
  });
});
