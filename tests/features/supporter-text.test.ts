import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTER_TEXT, SUPPORTER_ITEMS, bagSlotsLine, checkoutError, couponError, couponSuccess, deerPrice, dyeAdded, dyeRenownConfirm, isCouponSku, pendingText, renownConfirm, supporterSections } from '../../src/features/supporter/supporter-text';
import { cardState, createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import { ownerFixture } from '../fixtures/domain';
import { ACTION_LIMIT_TEXT } from '../../src/lib/api/command-attempt';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SupporterShop } from '../../src/features/supporter/SupporterShop';
import type { GameGateway } from '../../src/lib/api/gateway';

const orderId = '22222222-2222-4222-8222-222222222222';
const order = (status: SupporterShopRead['orders'][number]['status']): SupporterShopRead['orders'][number] => ({ id: orderId, sku: 'supporter-banner',
  amountMinor: 299, currency: 'USD', status, createdAtMs: 100, paidAtMs: status === 'paid' ? 200 : null, closedAtMs: null });
const shop = (status: SupporterShopRead['orders'][number]['status']): SupporterShopRead => ({ catalog: [], checkoutOpen: true, orders: [order(status)] });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('approved Supporter shop words', () => {
  it('offers the three published skins with gear-free preview controls and replaces buy with the Looks shortcut for an owned skin', () => {
    const data: SupporterShopRead = { checkoutOpen: true, orders: [], catalog: [
      { sku: 'skin:ashroad-ronin', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'skin:threadstep-ninja', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'skin:bellgrove-guardian', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
    ] };
    const owner = { ...ownerFixture, looks: { ...ownerFixture.looks!, owned: ['skin:ashroad-ronin' as const] } };
    const html = renderToStaticMarkup(createElement(SupporterShop, { owner, gateway: {} as GameGateway,
      refresh: async () => {}, initialShop: data, openLooks: () => {}, initialTab: 'skins' }));
    expect(html).toContain('>All year</h2>');
    expect(html).toContain('Looks only. No combat bonuses.');
    expect(html).toContain('View in Cosmetics');
    expect(html).not.toContain('aria-label="Buy Ashroad Ronin for $2.99"');
    for (const name of ['Ashroad Ronin', 'Threadstep Ninja', 'Bellgrove Guardian']) {
      expect(html).toContain(`aria-label="Preview ${name}"`);
    }
    for (const name of ['Threadstep Ninja', 'Bellgrove Guardian']) expect(html).toContain(`aria-label="Buy ${name} for $2.99"`);
    expect(pendingText('skin:ashroad-ronin')).toBe('PayPal is still checking this payment. Your skin arrives when PayPal confirms it.');
  });
  it('renders server-catalog prices, named controls and the coupon form without a browser', () => {
    const data: SupporterShopRead = { checkoutOpen: true, orders: [], catalog: [{ sku: 'supporter-banner', amountMinor: 349, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 }, { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 }] };
    // Each price on its page: the Supporter Banner on Featured, the camp dog on Pets, the bag slots on Bag slots; the coupon on Redeem a code.
    const html = (['featured', 'pets', 'bag-slots', 'redeem'] as const).map(initialTab => renderToStaticMarkup(createElement(SupporterShop, {
      owner: { ...ownerFixture, wallets: { money: 0, renown: 25 }, reservedFees: { money: 0, renown: 0 } },
      gateway: {} as GameGateway, refresh: async () => {}, initialShop: data, openLooks: () => {}, initialTab })).replace(/<!--.*?-->/g, '')).join('');
    expect(html).toContain('Buy for $3.49'); expect(html).not.toContain('$2.99'); expect(html).toContain('Buy for $3.99'); expect(html).toContain('Buy for $1.99');
    expect(html).toContain('Coupon code'); expect(html).toContain('Not enough available renown (25)');
    for (const icon of ['supporter-banner', 'inventory']) expect(html).toContain(`data-item-icon="${icon}"`);
    // Polish round (Avi, 4 Dec): the camp dog's card draws the whole dog from the pets atlas, as the approved mockup.
    expect(html).toContain('data-pet-art="camp-dog"'); expect(html).not.toContain('data-item-icon="camp-dog"');
  });
  it('keeps the approved cards, coupon and featured-shop words exactly (2.0.2)', () => {
    // The head, intro and foot lines went: their words moved to the Bag slots lead and About paying, without the receipt sentence.
    for (const removed of ['head', 'intro', 'foot']) expect(Object.hasOwn(SUPPORTER_TEXT, removed), removed).toBe(false);
    expect(SUPPORTER_TEXT.renown(25)).toBe('Available renown 25');
    expect(SUPPORTER_TEXT.aboutPaying).toBe('About paying');
    expect(SUPPORTER_TEXT.aboutPayingText).toBe('Paid through PayPal: a card works without a PayPal account. Prices are in US dollars; PayPal may show them in your own currency. Paid items stay with your account and cannot be traded. For help with a payment, use Send feedback in Messages.');
    expect(SUPPORTER_TEXT.limited).toBe('Limited time');
    expect(SUPPORTER_TEXT.christmasBack).toBe('The Christmas skins come back next December.');
    expect(SUPPORTER_TEXT.heroEyebrow).toBe('Support the game');
    expect(SUPPORTER_TEXT.christmasNote).toBe('December only · back next December');
    expect(SUPPORTER_TEXT.allYear).toBe('All year');
    expect(SUPPORTER_TEXT.petsLead).toBe('Pets follow your gladiator around the camp. Looks only, no combat bonus.');
    expect(SUPPORTER_TEXT.deer).toEqual({ tag: 'From the Winter pass', line: 'Follows your gladiator around the camp.',
      note: "The Winter pass's final reward, at 25 claimed days.", button: 'See the Winter pass' });
    expect(deerPrice('$4.99')).toBe('With the Winter pass ($4.99)');
    expect(SUPPORTER_TEXT.cosmeticsLead).toBe('Banners show on your gladiator card and Showoff card.');
    expect(SUPPORTER_ITEMS['supporter-banner']).toEqual({ name: 'Supporter Banner', type: 'Cosmetic · Account-bound', description: 'Shows on your gladiator card and Showoff card. A thank-you for supporting the game. No combat bonus.' });
    expect(SUPPORTER_ITEMS['camp-dog']).toEqual({ name: 'Camp dog', type: 'Pet · Cosmetic · Account-bound', description: 'Follows your gladiator around the camp and sits beside it on your Showoff card. No combat bonus.' });
    expect(SUPPORTER_ITEMS['bag-slots'].description).toBe('Your bag grows from 60 to 70 slots. Up to 3 times (90 slots). No combat bonus.');
    expect(SUPPORTER_TEXT.couponHeading).toBe('Redeem a code'); expect(SUPPORTER_TEXT.couponPlaceholder).toBe('For example CAMP-2026-GIFT');
    expect(SUPPORTER_TEXT.couponHelp).toBe('Codes come from giveaways and gifts. Each code works once per account.');
  });
  it('keeps every approved checkout state and dialog sentence', () => {
    expect(SUPPORTER_TEXT.confirm('Supporter Banner', '$2.99')).toBe('$2.99, one time. It stays with your account.');
    expect(SUPPORTER_TEXT.checkoutHelp).toBe("You pay on PayPal's own page. A card works without a PayPal account. When you are done, PayPal brings you back here.");
    expect(SUPPORTER_TEXT.opening).toBe('Opening PayPal…'); expect(SUPPORTER_TEXT.openingHelp).toBe("Taking you to PayPal's page. Keep this tab open.");
    expect(SUPPORTER_TEXT.confirming).toBe('Confirming your payment with PayPal…');
    expect(SUPPORTER_TEXT.confirmingHelp).toBe('This takes a few seconds. You can close the menu: the item arrives anyway, with a receipt in your Messages.');
    expect(SUPPORTER_TEXT.confirmed).toBe('✓ Payment confirmed: it is yours. A receipt is in your Messages.');
    expect(SUPPORTER_TEXT.choose).toBe('Choose it in My gladiator ›');
    expect(SUPPORTER_TEXT.cancelled).toBe('Payment cancelled on PayPal. Nothing was charged.');
    expect(SUPPORTER_TEXT.pending).toBe('PayPal is still checking this payment. The banner arrives when PayPal confirms it; a message will tell you.');
    expect(SUPPORTER_TEXT.failed).toBe("The payment did not go through, and nothing was charged. Try again, or pay another way on PayPal's page.");
  });
  it('keeps the proposed new copy and action-cap refusal in one place', () => {
    expect(SUPPORTER_TEXT.paused).toBe('PayPal checkout is paused for now. Renown and coupons still work.');
    expect(SUPPORTER_TEXT.unreachable).toBe('PayPal could not be reached. Nothing was charged. Try again.');
    expect(SUPPORTER_TEXT.preview).toBe('Paying is unavailable in this preview.');
    expect(renownConfirm(500, 60, 300)).toBe('300 renown from your available renown (500). Your bag grows from 60 to 70 slots.');
    expect(bagSlotsLine(1, 70)).toBe('Bought 1 of 3: your bag has 70 slots.'); expect(bagSlotsLine(3, 90)).toBe('Bought 3 of 3: your bag has 90 slots.');
    expect(couponSuccess('bag-slots', 70)).toBe('Coupon redeemed: +10 bag slots. Your bag now has 70 slots.');
    expect(couponSuccess('camp-dog', 60)).toBe('Coupon redeemed: Camp dog. Choose it in My gladiator ›');
    // 2.0.2, 8 December (SQL61): a code may hold the Winter pass or a skin.
    expect(couponSuccess('season-pass-winter', 60)).toBe('Coupon redeemed: Winter pass cosmetic track. Open the gift button and choose Season pass.');
    expect(couponSuccess('skin:yule-night-watch', 60)).toBe('Coupon redeemed: Yule Night Watch. Choose it in My gladiator ›');
    // 2.0.3 (SQL65, idea 190): a code may hold a season reward.
    expect(couponSuccess('christmas-deer', 60)).toBe('Coupon redeemed: Christmas deer. Choose it in My gladiator ›');
    expect(couponSuccess('oak-banner', 60)).toBe('Coupon redeemed: Oak banner. Choose it in My gladiator ›');
    expect(couponSuccess('winter-supporter', 60)).toBe('Coupon redeemed: Winter Supporter title.');
    expect(isCouponSku('christmas-deer') && isCouponSku('camp-dog') && !isCouponSku('mystery-box')).toBe(true);
    expect(isCouponSku('constructor') || isCouponSku('toString'), 'inherited names are no coupon item (final review)').toBe(false);
    expect(couponError('not-found')).toBe('That code is not valid. Check it and try again.');
    expect(couponError('redeemed')).toBe('You already used this code.'); expect(couponError('owned')).toBe('You already have this, so the code was not used.');
    expect(couponError('daily-limit')).toBe('Too many tries today. Try again tomorrow.'); expect(couponError('action-limit')).toBe(ACTION_LIMIT_TEXT);
    expect(checkoutError('not-found')).toBe(SUPPORTER_TEXT.unknownReturn);
    expect(pendingText('supporter-banner')).toBe(SUPPORTER_TEXT.pending);
    expect(pendingText('camp-dog')).toBe('PayPal is still checking this payment. The camp dog arrives when PayPal confirms it; a message will tell you.');
    expect(pendingText('bag-slots')).toBe('PayPal is still checking this payment. The bag slots arrive when PayPal confirms it; a message will tell you.');
  });
  it('tells the player to wait until tomorrow after too many wrong coupon codes', () => {
    expect(couponError('coupon-wrong-code-limit')).toBe('Too many wrong codes today. Try again tomorrow.');
  });
  it('disables both bag-slot purchases at the account maximum', () => {
    const data: SupporterShopRead = { checkoutOpen: true, orders: [], catalog: [{ sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 }] };
    const owner = { ...ownerFixture, inventoryCapacity: 90, wallets: { money: 100, renown: 500 }, looks: { banner: null, pet: null, owned: [], bagSlotsBought: 3 } };
    const html = renderToStaticMarkup(createElement(SupporterShop, { owner, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {}, initialShop: data,
      initialTab: 'bag-slots' })).replace(/<!--.*?-->/g, '');
    expect(html).toContain('Bought 3 of 3: your bag has 90 slots.');
    const buttons = [...html.slice(0, html.indexOf('<dialog')).matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
      .filter(match => /^Buy for (?:\$1\.99|300 renown)$/.test(match[2].replace(/<[^>]*>/g, '')));
    expect(buttons).toHaveLength(2); for (const match of buttons) expect(match[1]).toContain('disabled');
  });
  it('appends Supporter shop after Forge when present and leaves three sections without it', () => {
    const base = [{ id: 'inventory', name: 'Inventory' }, { id: 'shops', name: 'Shops' }];
    expect(supporterSections(base).map(section => section.name)).toEqual(['Inventory', 'Shops', 'Supporter shop']);
    expect(supporterSections([...base, { id: 'forge', name: 'Forge' }]).map(section => section.name)).toEqual(['Inventory', 'Shops', 'Forge', 'Supporter shop']);
  });
});

describe('weapon skins and dyes (2.0.4)', () => {
  it('names the renown dye confirm, the dye pending line and a dye code as pinned', () => {
    expect(dyeRenownConfirm(320, 'Gold')).toBe('200 renown from your available renown (320). Gold dye goes to your dye stock; press Use in My gladiator › Cosmetics.');
    expect(dyeAdded(['Bronze', 'Silver', 'Gold'])).toBe('Added to your dye stock: Bronze, Silver, Gold.');
    expect(dyeAdded(['Gold'])).toBe('Added to your dye stock: Gold.');
    expect(pendingText('weapon-skin:firebird-sword')).toBe('PayPal is still checking this payment. The weapon skin arrives when PayPal confirms it; a message will tell you.');
    const dyes = 'PayPal is still checking this payment. The dyes arrive in your dye stock when PayPal confirms it; a message will tell you.';
    expect(pendingText('dye:gold')).toBe(dyes);
    expect(pendingText('dye-pack:metals')).toBe(dyes);
    expect(couponSuccess('dye:gold', 60)).toBe('Coupon redeemed: Gold dye. It is in your dye stock: press Use in My gladiator › Cosmetics.');
    expect(couponSuccess('dye-pack:metals', 60)).toBe('Coupon redeemed: Metals dye pack. It is in your dye stock: press Use in My gladiator › Cosmetics.');
    expect(couponSuccess('weapon-skin:firebird-sword', 60)).toBe('Coupon redeemed: Sunflare sword skin. Choose it in My gladiator ›');
    expect(isCouponSku('dye:gold')).toBe(true);
  });
  it('a dye card is never owned and returns to idle after a completed order', async () => {
    const { looks: _looks, ...legacyOwner } = ownerFixture;
    const paid = { ...order('paid'), sku: 'dye:gold' as const };
    expect(cardState('dye:gold', legacyOwner, [paid])).toBe('idle');
    expect(cardState('dye-pack:metals', legacyOwner, [{ ...paid, sku: 'dye-pack:metals' }])).toBe('idle');
    const owner = { ...ownerFixture, looks: { banner: null, pet: null, owned: ['weapon-skin:firebird-sword' as const], bagSlotsBought: 0 } };
    expect(cardState('weapon-skin:firebird-sword', owner, [])).toBe('owned');
    expect(cardState('dye:gold', owner, [paid])).toBe('idle');
    const checkout = vi.fn(async (): Promise<CheckoutResult> => ({ ok: true, orderId, status: 'paid' }));
    const refresh = vi.fn(async () => {});
    const controller = createCheckoutFlow('dye:gold', { checkout, read: async () => shop('paid'), refresh, navigate: () => true });
    await controller.create();
    expect(controller.snapshot()).toEqual({ state: 'idle', paymentConfirmed: true });
    expect(refresh).toHaveBeenCalled();
    controller.confirm();
    expect(controller.snapshot().state).toBe('confirm');
  });
});

describe('checkout card state and lifecycle', () => {
  it('closes a skin confirmation when another device purchases it and the owned list refreshes', async () => {
    const checkout = vi.fn(), controller = createCheckoutFlow('skin:ashroad-ronin', { checkout,
      read: async () => shop('paid'), refresh: async () => {}, navigate: () => false });
    controller.confirm();
    expect(controller.snapshot().state).toBe('confirm');
    controller.sync('owned');
    expect(controller.snapshot().state).toBe('owned');
    await controller.create();
    expect(checkout).not.toHaveBeenCalled();
  });
  it('does not treat a paid historical skin receipt as current ownership on a legacy owner read', () => {
    const { looks: _looks, ...legacyOwner } = ownerFixture;
    expect(cardState('skin:ashroad-ronin', legacyOwner, [{ ...order('paid'), sku: 'skin:ashroad-ronin' }])).toBe('idle');
  });
  it('derives ownership from active entitlements and does not revive a refunded cosmetic', () => {
    const owner = { ...ownerFixture, looks: { banner: null, pet: null, owned: ['camp-dog'] as const, bagSlotsBought: 0 } };
    const { looks: _looks, ...legacyOwner } = ownerFixture;
    expect(cardState('camp-dog', owner, [])).toBe('owned');
    expect(cardState('supporter-banner', owner, [order('refunded')])).toBe('idle');
    expect(cardState('supporter-banner', legacyOwner, [order('paid')])).toBe('owned');
    expect(cardState('supporter-banner', owner, [order('pending')])).toBe('pending');
    expect(cardState('supporter-banner', owner, [order('failed')])).toBe('idle');
  });
  function flow() {
    const checkout = vi.fn(async (_request: CheckoutRequest): Promise<CheckoutResult> => ({ ok: true, orderId, status: 'open', approvalUrl: 'https://www.paypal.com/checkoutnow' }));
    const read = vi.fn(async () => shop('capturing')), refresh = vi.fn(async () => {}), navigate = vi.fn(() => true);
    const controller = createCheckoutFlow('supporter-banner', { checkout, read, refresh, navigate });
    return { controller, checkout, read, refresh, navigate };
  }
  it('creates only on confirmation, sends a SKU only and navigates with the validated helper', async () => {
    const s = flow(); s.controller.confirm(); expect(s.controller.snapshot().state).toBe('confirm'); expect(s.checkout).not.toHaveBeenCalled();
    await s.controller.create(); expect(s.checkout).toHaveBeenCalledWith({ action: 'create', sku: 'supporter-banner' });
    expect(s.controller.snapshot().state).toBe('opening'); expect(s.navigate).toHaveBeenCalledWith('https://www.paypal.com/checkoutnow');
  });
  it('turns a refused create into its stable error and never opens an unaccepted redirect', async () => {
    const s = flow(); s.checkout.mockResolvedValueOnce({ ok: false, code: 'paused' }); await s.controller.create();
    expect(s.controller.snapshot()).toMatchObject({ state: 'error', code: 'paused' }); expect(s.navigate).not.toHaveBeenCalled();
    s.navigate.mockReturnValueOnce(false); await s.controller.create(); expect(s.controller.snapshot().state).toBe('error');
  });
  it('captures one return reference, polls every 3 seconds and refreshes once paid', async () => {
    vi.useFakeTimers(); const s = flow(); s.checkout.mockResolvedValue({ ok: true, orderId, status: 'capturing' });
    s.read.mockResolvedValueOnce(shop('capturing')).mockResolvedValueOnce(shop('paid'));
    await s.controller.returned({ kind: 'return', orderId }); await s.controller.returned({ kind: 'return', orderId });
    expect(s.checkout).toHaveBeenCalledTimes(1); expect(s.controller.snapshot().state).toBe('confirming');
    await vi.advanceTimersByTimeAsync(3000); expect(s.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000); expect(s.controller.snapshot().state).toBe('owned'); expect(s.refresh).toHaveBeenCalledTimes(1);
  });
  it('keeps confirming after an uncertain capture and stops polling at 60 seconds', async () => {
    vi.useFakeTimers(); const s = flow(); s.checkout.mockRejectedValueOnce(Error('network'));
    await s.controller.returned({ kind: 'return', orderId }); await vi.advanceTimersByTimeAsync(63_000);
    expect(s.controller.snapshot().state).toBe('confirming'); const count = s.read.mock.calls.length;
    expect(count).toBe(20); await vi.advanceTimersByTimeAsync(90_000); expect(s.read).toHaveBeenCalledTimes(count);
  });
  it.each([['cancelled', 'cancelled'], ['pending', 'pending'], ['failed', 'failed']] as const)('shows %s after a return', async (status, state) => {
    const s = flow(); s.checkout.mockResolvedValueOnce({ ok: true, orderId, status });
    await s.controller.returned({ kind: status === 'cancelled' ? 'cancel' : 'return', orderId }); expect(s.controller.snapshot().state).toBe(state);
  });
  it('discards an answer after disposal instead of redirecting a different account', async () => {
    const s = flow(); let finish!: (result: CheckoutResult) => void;
    s.checkout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })); const pending = s.controller.create();
    s.controller.dispose(); finish({ ok: true, orderId, status: 'open', approvalUrl: 'https://www.paypal.com/checkoutnow' });
    await pending; expect(s.navigate).not.toHaveBeenCalled();
  });
  it('resumes read-only confirmation after a Strict Mode cleanup without capturing twice', async () => {
    vi.useFakeTimers(); const s = flow(); let finish!: (result: CheckoutResult) => void;
    s.checkout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = s.controller.returned({ kind: 'return', orderId }); s.controller.dispose(); s.controller.activate();
    finish({ ok: true, orderId, status: 'capturing' }); await pending;
    s.read.mockResolvedValueOnce(shop('paid')); await vi.advanceTimersByTimeAsync(3000);
    expect(s.controller.snapshot().state).toBe('owned'); expect(s.checkout).toHaveBeenCalledTimes(1);
  });
  it('polls an already-capturing order discovered when the shop opens', async () => {
    vi.useFakeTimers(); const s = flow(); s.read.mockResolvedValueOnce(shop('paid'));
    s.controller.sync('confirming', orderId); await vi.advanceTimersByTimeAsync(3000);
    expect(s.controller.snapshot().state).toBe('owned'); expect(s.checkout).not.toHaveBeenCalled();
  });
});
