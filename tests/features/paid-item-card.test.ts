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

// 2.0.9 (R10): a look bought once says so after its price; a dye or dye pack can be bought again and keeps the bare price.
describe('PaidItemCard price line', () => {
  // The price paragraph alone: the confirm dialog below it has its own words.
  const priceLine = (html: string) => /<p class="[^"]*price[^"]*">(.*?)<\/p>/.exec(html)?.[1];
  const once = (sku: Sku, amountMinor: number) => priceLine(card({ sku, amountMinor, currency: 'USD', renownPrice: null, maxPerAccount: 1 }));

  it('a pet card reads $3.99 · one time', () => {
    expect(once('owl', 399)).toBe('$3.99 · one time');
  });

  it('a weapon skin card reads $1.99 · one time', () => {
    expect(once('weapon-skin:firebird-sword', 199)).toBe('$1.99 · one time');
  });

  it('a pet coat card reads one time', () => {
    expect(once('coat:camp-dog:pearl', 199)).toBe('$1.99 · one time');
  });

  it('a dye card keeps the bare price and its renown alternative', () => {
    const line = priceLine(card(dye('gold')));
    expect(line).toMatch(/^\$0\.99 or .*200 renown$/);
    expect(line).not.toContain('one time');
  });

  it('a dye pack card has no one time', () => {
    expect(once('dye-pack:royal', 249)).toBe('$2.49');
  });
});
