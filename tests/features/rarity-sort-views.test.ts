import { expect, test } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { itemFixture } from '../fixtures/domain';
import { rarityRank } from '../../src/features/inventory/item-query';
import { offerView, sellView } from '../../src/features/market/market-text';
import { buyBackView } from '../../src/features/shops/buy-back';
import { choiceView } from '../../src/features/shops/shop-offers';

// Avi, 2026-12-16: Level sorts Rare, then Uncommon, then Common within one level, wherever gear is sorted by Level.
test('rarity ranks Common 0, Uncommon 1, Rare 2', () => {
  expect([rarityRank('common'), rarityRank('uncommon'), rarityRank('rare')]).toEqual([0, 1, 2]);
});

test('every gear view gives the Level sort its rarity: Marketplace, Sell, Buyback and the shops', () => {
  const rare = { ...itemFixture(CATALOG_V1.items['axe:5:rare']), id: 'rare-axe' };
  expect(offerView({ item: rare, price: 100 } as never).rarity).toBe(2);
  expect(sellView(rare).rarity).toBe(2);
  expect(buyBackView({ saleId: 1, item: rare, price: 10, soldAtMs: 0, expiresAtMs: 1 }).rarity).toBe(2);
  expect(choiceView({ kind: 'item', offer: { catalogId: 'axe:5:common', requiredLevel: 5, unitPrice: 120 } } as never).rarity).toBe(0);
});
