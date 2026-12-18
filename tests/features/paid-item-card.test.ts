import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Sku } from '@contracts/payments';
import { PaidItemCard } from '../../src/features/supporter/PaidItemCard';
import type { GameGateway } from '../../src/lib/api/gateway';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import { ownerFixture } from '../fixtures/domain';

// 2.0.4 final review (F4, accessibility): each card's buttons name the item, so a screen reader tells the dyes apart.
const dye = (color: string) => ({ sku: `dye:${color}` as Sku, amountMinor: 99, currency: 'USD' as const, renownPrice: 200, maxPerAccount: 1 });
const SHOP: SupporterShopRead = { checkoutOpen: true, orders: [], catalog: [dye('gold'), dye('jade')] };

function card(item: SupporterShopRead['catalog'][number]) {
  const owner = { ...ownerFixture, wallets: { money: 0, renown: 500 }, reservedFees: { money: 0, renown: 0 } };
  const section = { owner, gateway: {} as GameGateway, shop: SHOP, refresh: async () => {}, preview: false, openLooks: () => {}, referenceFor: () => null };
  return renderToStaticMarkup(createElement(PaidItemCard, { item, icon: null, section, compact: true })).replace(/<!--.*?-->/g, '');
}

describe('PaidItemCard', () => {
  it('names the dye on its renown button, as the PayPal button does', () => {
    const gold = card(dye('gold')), jade = card(dye('jade'));
    expect(gold).toContain('aria-label="Buy Gold dye for $0.99"');
    expect(gold).toContain('aria-label="Buy Gold dye for 200 renown"');
    expect(jade).toContain('aria-label="Buy Jade dye for 200 renown"');
    expect(gold).not.toContain('Jade');
  });
});
