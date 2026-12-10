import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cardState, coalescedRead, createCheckoutFlow, type PayPalReturn } from '../../src/features/supporter/useCheckout';
import { SUPPORTER_TEXT, renownConfirm, supporterReadKey } from '../../src/features/supporter/supporter-text';
import { CouponSuccessLine, OpeningNotice, SupporterShop } from '../../src/features/supporter/SupporterShop';
import { saveLooks, withOwnerLooks } from '../../src/features/character/looks';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import type { GameGateway } from '../../src/lib/api/gateway';

const orderId = '22222222-2222-4222-8222-222222222222';
const order = (status: SupporterShopRead['orders'][number]['status'], sku: SupporterShopRead['orders'][number]['sku'] = 'supporter-banner'): SupporterShopRead['orders'][number] =>
  ({ id: orderId, sku, status, amountMinor: 299, currency: 'USD', createdAtMs: 100, paidAtMs: status === 'paid' ? 200 : null, closedAtMs: null });
const shop = (status: SupporterShopRead['orders'][number]['status']): SupporterShopRead => ({ catalog: [], checkoutOpen: true, orders: [order(status)] });
const owner = { ...ownerFixture, looks: { banner: 'none' as const, pet: null, owned: [] as ('supporter-banner' | 'camp-dog')[], bagSlotsBought: 0 } };
const markup = (node: React.ReactNode) => renderToStaticMarkup(node).replace(/<!--.*?-->/g, '');
function flow(sku: 'supporter-banner' | 'bag-slots' = 'supporter-banner') {
  const checkout = vi.fn(async (_request: CheckoutRequest): Promise<CheckoutResult> => ({ ok: true, orderId, status: 'paid' }));
  const read = vi.fn(async () => shop('capturing')), refresh = vi.fn(async () => {}), navigate = vi.fn(() => true);
  const make = () => createCheckoutFlow(sku, { checkout, read, refresh, navigate });
  return { controller: make(), make, checkout, read, refresh, navigate };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('payments UI review regressions', () => {
  it.each(['return', 'cancel'] as const)('consumes a %s reference at handoff so a later flow sends no checkout command (Important 1)', async kind => {
    const s = flow(); let reference: PayPalReturn | null = { kind, orderId };
    const handled = vi.fn(() => { reference = null; });
    await s.controller.returned(reference, handled); s.controller.dispose();
    const later = s.make(); if (reference) await later.returned(reference, handled);
    expect(s.checkout).toHaveBeenCalledTimes(1); expect(handled).toHaveBeenCalledExactlyOnceWith(orderId);
  });
  it('keeps a bag confirmation in its return flow but never derives one from a later paid read (Minor 1)', async () => {
    const paid = order('paid', 'bag-slots');
    expect(cardState('bag-slots', owner, [paid])).toBe('idle');
    const s = flow('bag-slots'); await s.controller.returned({ kind: 'return', orderId });
    expect(s.controller.snapshot().state).toBe('owned'); s.controller.sync('idle', orderId);
    expect(s.controller.snapshot().state).toBe('owned');
    const later = s.make(); later.sync(cardState('bag-slots', owner, [paid]), orderId); expect(later.snapshot().state).toBe('idle');
  });
  it('derives review ahead of ownership and renders its existing notice with Buy disabled (Minor 2)', () => {
    expect(cardState('supporter-banner', { ...owner, looks: { ...owner.looks, owned: ['supporter-banner'] } }, [order('review')])).toBe('error');
    const data: SupporterShopRead = { ...shop('review'), catalog: [{ sku: 'supporter-banner', amountMinor: 299, currency: 'USD', maxPerAccount: 1, renownPrice: null }] };
    const html = markup(createElement(SupporterShop, { owner, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {}, initialShop: data }));
    expect(html).toContain(SUPPORTER_TEXT.review); expect(/<button[^>]*disabled[^>]*>Buy for \$2\.99<\/button>/.test(html)).toBe(true);
  });
  it('returns the saved Looks result even when its follow-up refresh throws (Minor 4)', async () => {
    const command = { kind: 'set-looks' as const, operationId: orderId, banner: 'none' as const, pet: 'camp-dog' as const };
    const result = { ok: true as const, receiptId: orderId, value: { pet: 'camp-dog' } };
    const send = vi.fn(async () => result), refresh = vi.fn(async () => { throw Error('unavailable'); });
    expect(await saveLooks(command, send, refresh)).toBe(result); expect(send).toHaveBeenCalledExactlyOnceWith(command); expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('reads the owner again after a not-found refusal, but not after other refusals (2.0.3 final review)', async () => {
    const command = { kind: 'set-looks' as const, operationId: orderId, skin: 'ashroad-ronin' as const };
    const refresh = vi.fn(async () => {});
    expect(await saveLooks(command, async () => ({ ok: false as const, code: 'not-found' }), refresh)).toEqual({ ok: false, code: 'not-found' });
    expect(refresh).toHaveBeenCalledTimes(1);
    await saveLooks(command, async () => ({ ok: false as const, code: 'daily-limit' }), refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('returns the same world for an already matching own look or an absent own actor (Minor 5)', () => {
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], looks: { banner: null, pet: null } }] };
    expect(withOwnerLooks(world, owner)).toBe(world);
    expect(withOwnerLooks({ ...world, actors: [] }, owner)?.actors).toHaveLength(0);
    const noOwn = { ...world, actors: [] }; expect(withOwnerLooks(noOwn, owner)).toBe(noOwn);
  });
  it('keys private payment reloads on entitlement values instead of owner object identity or equipped choices (Minor 7)', () => {
    const first = supporterReadKey(owner);
    expect(supporterReadKey(structuredClone(owner))).toBe(first);
    expect(supporterReadKey({ ...owner, wallets: { ...owner.wallets, renown: 999 }, looks: { ...owner.looks, banner: 'arena' } })).toBe(first);
    expect(supporterReadKey({ ...owner, looks: { ...owner.looks, owned: ['camp-dog'] } })).not.toBe(first);
    const both = { ...owner, looks: { ...owner.looks, owned: ['camp-dog', 'supporter-banner'] as ('camp-dog' | 'supporter-banner')[] } };
    expect(supporterReadKey(both)).toBe(supporterReadKey({ ...both, looks: { ...both.looks, owned: [...both.looks.owned].reverse() } }));
  });
  it('coalesces overlapping mount reads but allows a later refresh (Minor 7)', async () => {
    let finish!: (value: number) => void;
    const load = vi.fn(async () => 2).mockImplementationOnce(() => new Promise<number>(resolve => { finish = resolve; }));
    const read = coalescedRead(load), first = read(), second = read();
    expect(first).toBe(second); expect(load).toHaveBeenCalledTimes(1); finish(1);
    expect(await first).toBe(1); expect(await second).toBe(1); expect(await read()).toBe(2); expect(load).toHaveBeenCalledTimes(2);
  });
  it('renders the cosmetic coupon shortcut as a named button without changing its sentence (Minor 8)', () => {
    const html = markup(createElement(CouponSuccessLine, { sku: 'camp-dog', capacity: 60, openLooks: () => {} }));
    expect(html.replace(/<[^>]*>/g, '')).toBe('Coupon redeemed: Camp dog. Choose it in My gladiator ›');
    expect(/<button[^>]*>Choose it in My gladiator ›<\/button>/.test(html)).toBe(true);
    // 2.0.2, 8 December (SQL61): a Winter pass code names where the pass opens, with no Looks button.
    const pass = markup(createElement(CouponSuccessLine, { sku: 'season-pass-winter', capacity: 60, openLooks: () => {} }));
    expect(pass).toBe('Coupon redeemed: Winter pass cosmetic track. Open the gift button and choose Season pass.');
  });
  it('uses the catalog renown price throughout the confirmation (Minor 9)', () => {
    expect(renownConfirm(800, 60, 475)).toBe('475 renown from your available renown (800). Your bag grows from 60 to 70 slots.');
    expect(SUPPORTER_TEXT.renownButton(475)).toBe('Buy for 475 renown');
    const data: SupporterShopRead = { catalog: [{ sku: 'bag-slots', amountMinor: 199, currency: 'USD', maxPerAccount: 3, renownPrice: 475 }], checkoutOpen: true, orders: [] };
    const html = markup(createElement(SupporterShop, { owner: { ...owner, wallets: { money: 100, renown: 800 } }, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {}, initialShop: data, initialTab: 'bag-slots' }));
    expect(html).toContain(renownConfirm(800, 60, 475)); expect(html).not.toContain('300 renown');
  });
  it('leaves opening only on a persisted pageshow and never sends a checkout command to recover (Minor 10)', async () => {
    const s = flow(); s.checkout.mockResolvedValueOnce({ ok: true, orderId, status: 'open', approvalUrl: 'https://www.paypal.com/checkoutnow' });
    await s.controller.create(); s.controller.pageshow(false); expect(s.controller.snapshot().state).toBe('opening');
    s.controller.pageshow(true); expect(s.controller.snapshot().state).toBe('idle'); expect(s.checkout).toHaveBeenCalledTimes(1);
    const pending = flow(); let finish!: (result: CheckoutResult) => void;
    pending.checkout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const created = pending.controller.create(); pending.controller.pageshow(true);
    finish({ ok: true, orderId, status: 'open', approvalUrl: 'https://www.paypal.com/checkoutnow' }); await created;
    expect(pending.controller.snapshot().state).toBe('idle'); expect(pending.navigate).not.toHaveBeenCalled(); expect(pending.checkout).toHaveBeenCalledTimes(1);
  });
  it('lets a later paid read leave confirming after polling has stopped (Minor 10)', async () => {
    vi.useFakeTimers(); const s = flow(); s.checkout.mockResolvedValueOnce({ ok: true, orderId, status: 'capturing' });
    await s.controller.returned({ kind: 'return', orderId }); await vi.advanceTimersByTimeAsync(60_000);
    expect(s.read).toHaveBeenCalledTimes(20); s.controller.sync('owned', orderId);
    expect(s.controller.snapshot().state).toBe('owned'); expect(s.checkout).toHaveBeenCalledTimes(1);
  });
  it('draws decorative laurels and an opening spinner while keeping the approved copy (Minor 11)', () => {
    const data: SupporterShopRead = { catalog: [{ sku: 'bag-slots', amountMinor: 199, currency: 'USD', maxPerAccount: 3, renownPrice: 300 }], checkoutOpen: true, orders: [] };
    const html = markup(createElement(SupporterShop, { owner, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {}, initialShop: data, initialTab: 'bag-slots' }));
    expect((html.match(/data-currency-icon="renown"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const opening = markup(createElement(OpeningNotice)); expect(opening).toContain('data-payment-spinner'); expect(opening).toContain(SUPPORTER_TEXT.opening);
  });
});
