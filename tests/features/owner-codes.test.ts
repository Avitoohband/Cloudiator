import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerCode, OwnerCodeItem } from '@contracts/owner-codes';

// Patch 2.0.3 (the owner Codes tab, M54): the tab's client side. A code's state, an item's label, a refusal in words, and the answers
// read defensively (unknown keys dropped, a malformed entry left out, a malformed list refused). A refusal's reason comes from the
// Edge function's JSON body, read from the error's Response.
const invoke = vi.hoisted(() => ({ answer: null as null | (() => Promise<{ data: unknown; error: unknown }>) }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => invoke.answer ? { functions: { invoke: () => invoke.answer!() } } : null }));

const { cancelCode, codeItemOf, codesListOf, codeState, itemLabel, listCodes, makeCode, ownerCodeOf, refusalText } = await import('../../src/features/game-info/owner-codes');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 15, 40);
const code = (over: Partial<OwnerCode> = {}): OwnerCode => ({ id: '0d4f8b52-3f7e-4c1a-9a55-5b8e2f0c1d23', sku: 'camp-dog', maxRedemptions: 3,
  redemptions: 0, expiresAtMs: NOW + 7 * DAY, revokedAtMs: null, createdAtMs: NOW - DAY, note: 'Chuchi draw, 8 Dec', byScript: false, ...over });
const item = (over: Partial<OwnerCodeItem> = {}): OwnerCodeItem => ({ sku: 'camp-dog', onSale: true, pickable: true, passEndsAtMs: null, ...over });
const refused = (status: number, body: unknown) => async () => ({ data: null,
  error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: new Response(JSON.stringify(body), { status }) }) });

afterEach(() => { invoke.answer = null; });

describe('codeState', () => {
  it('names each of the four states', () => {
    expect(codeState(code(), NOW)).toBe('active');
    expect(codeState(code({ redemptions: 3 }), NOW)).toBe('used');
    expect(codeState(code({ expiresAtMs: NOW }), NOW)).toBe('ended');
    expect(codeState(code({ revokedAtMs: NOW - 1 }), NOW)).toBe('cancelled');
  });

  it('puts cancelled before used up, and used up before ended', () => {
    expect(codeState(code({ revokedAtMs: NOW - 1, redemptions: 3, expiresAtMs: NOW - 1 }), NOW)).toBe('cancelled');
    expect(codeState(code({ redemptions: 3, expiresAtMs: NOW - 1 }), NOW)).toBe('used');
    expect(codeState(code({ redemptions: 1, expiresAtMs: NOW - 1 }), NOW)).toBe('ended');
  });
});

describe('itemLabel', () => {
  it('uses the shop name for a known item and the raw id for one the client does not know', () => {
    expect(itemLabel(item())).toBe('Camp dog');
    expect(itemLabel(item({ sku: 'season-pass-winter', passEndsAtMs: Date.UTC(2027, 1, 1) }))).toBe('Winter pass cosmetic track');
    expect(itemLabel(item({ sku: 'mystery-box' }))).toBe('mystery-box');
  });

  it('marks an item the shop does not sell now, and a pass item with no pass running', () => {
    expect(itemLabel(item({ sku: 'skin:yule-night-watch', onSale: false }))).toMatch(/ · Not on sale now$/);
    expect(itemLabel(item({ sku: 'season-pass-winter', onSale: false, pickable: false }))).toBe('Winter pass cosmetic track · No pass running');
  });
});

describe('refusalText', () => {
  const invalid = (reason: string) => ({ ok: false as const, code: 'invalid' as const, reason: reason as never });
  it('says every reason in words', () => {
    expect(refusalText(invalid('uses'))).toBe('Uses must be a whole number from 1 to 1,000.');
    expect(refusalText(invalid('days'))).toBe('Days valid must be a whole number from 1 to 90.');
    expect(refusalText(invalid('note'))).toBe('Write a note of up to 200 characters, so you know what the code was for.');
    expect(refusalText(invalid('note-code'))).toBe("The note can't contain a code.");
    expect(refusalText(invalid('sku'))).toBe("This item can't be put in a code.");
    expect(refusalText(invalid('no-pass'))).toBe('No pass is running for this item.');
    expect(refusalText(invalid('after-pass-end'), Date.UTC(2027, 1, 1))).toBe('The pass ends 1 February, so this code must end by then.');
    expect(refusalText({ ok: false, code: 'rate-limited', reason: 'daily-cap' })).toBe('You made 50 codes today. Try again tomorrow.');
  });

  it('says every refusal code in words', () => {
    expect(refusalText({ ok: false, code: 'not-found' })).toBe('This code is no longer active.');
    expect(refusalText({ ok: false, code: 'conflict' })).toBe('This code is no longer active.');
    expect(refusalText({ ok: false, code: 'forbidden' })).toBe('Only a Game Info editor can make codes.');
    expect(refusalText({ ok: false, code: 'rate-limited' })).toBe('Too many requests. Wait a moment and try again.');
    expect(refusalText({ ok: false, code: 'unavailable' })).toBe('Codes are unavailable right now. Try again.');
  });
});

describe('the answers, read defensively', () => {
  it('drops unknown keys from an item and a code', () => {
    expect(codeItemOf({ ...item(), price: 299 })).toEqual(item());
    expect(ownerCodeOf({ ...code(), code: 'CAMP-AAAA-BBBB-CCCC-DDDD', digest: 'ab'.repeat(32) })).toEqual(code());
  });

  it('leaves out a malformed item or code', () => {
    for (const bad of [item({ sku: '' }), item({ onSale: 'yes' as never }), item({ passEndsAtMs: -1 }), { ...item(), pickable: undefined }]) {
      expect(codeItemOf(bad), JSON.stringify(bad)).toBeNull();
    }
    for (const bad of [code({ id: 'seven' }), code({ maxRedemptions: 0 }), code({ redemptions: 1.5 }), code({ note: 4 as never }),
      code({ revokedAtMs: 'now' as never }), code({ byScript: null as never })]) {
      expect(ownerCodeOf(bad), JSON.stringify(bad)).toBeNull();
    }
    const listed = codesListOf({ ok: true, items: [item(), { sku: 5 }], codes: [code(), code({ id: 'x' })], madeToday: 1 });
    expect(listed).toEqual({ items: [item()], codes: [code()], madeToday: 1 });
  });

  it('refuses a malformed list', () => {
    for (const bad of [null, [], { items: {}, codes: [], madeToday: 0 }, { items: [], codes: 'none', madeToday: 0 },
      { items: [], codes: [], madeToday: -1 }, { items: [], codes: [] }]) {
      expect(codesListOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the calls', () => {
  it('lists the items, codes and the day count', async () => {
    invoke.answer = async () => ({ data: { ok: true, items: [item()], codes: [code()], madeToday: 2 }, error: null });
    expect(await listCodes()).toEqual({ ok: true, value: { items: [item()], codes: [code()], madeToday: 2 } });
    invoke.answer = async () => ({ data: { ok: true, items: 'none' }, error: null });
    expect(await listCodes()).toEqual({ ok: false, code: 'unavailable' });
  });

  it('makes a code and reads a refusal with its reason from the answer body', async () => {
    invoke.answer = async () => ({ data: { ok: true, code: 'CAMP-AAAA-BBBB-CCCC-DDDD', coupon: code() }, error: null });
    const made = await makeCode({ sku: 'camp-dog', maxRedemptions: 3, validDays: 7, note: 'Chuchi draw, 8 Dec' });
    expect(made.ok && made.value.coupon).toEqual(code());
    expect(made.ok && made.value.code === 'CAMP-AAAA-BBBB-CCCC-DDDD').toBe(true);
    invoke.answer = refused(400, { ok: false, code: 'invalid', reason: 'after-pass-end' });
    expect(await makeCode({ sku: 'season-pass-winter', maxRedemptions: 1, validDays: 60, note: 'Gift' })).toEqual({ ok: false, code: 'invalid', reason: 'after-pass-end' });
    invoke.answer = refused(429, { ok: false, code: 'rate-limited', reason: 'daily-cap' });
    expect(await makeCode({ sku: 'camp-dog', maxRedemptions: 1, validDays: 7, note: 'Gift' })).toEqual({ ok: false, code: 'rate-limited', reason: 'daily-cap' });
    invoke.answer = refused(400, { ok: false, code: 'invalid', reason: 'made-up' });
    expect(await makeCode({ sku: 'camp-dog', maxRedemptions: 1, validDays: 7, note: 'Gift' })).toEqual({ ok: false, code: 'invalid' });
    invoke.answer = async () => ({ data: { ok: true, code: 'not a code', coupon: code() }, error: null });
    expect(await makeCode({ sku: 'camp-dog', maxRedemptions: 1, validDays: 7, note: 'Gift' })).toEqual({ ok: false, code: 'unavailable' });
  });

  it('cancels a code, and names a refusal by its status', async () => {
    invoke.answer = async () => ({ data: { ok: true, coupon: code({ revokedAtMs: NOW }) }, error: null });
    expect(await cancelCode(code().id)).toEqual({ ok: true, value: { coupon: code({ revokedAtMs: NOW }) } });
    invoke.answer = refused(409, { ok: false, code: 'conflict' });
    expect(await cancelCode(code().id)).toEqual({ ok: false, code: 'conflict' });
    invoke.answer = refused(404, { ok: false, code: 'not-found' });
    expect(await cancelCode(code().id)).toEqual({ ok: false, code: 'not-found' });
    invoke.answer = refused(403, 'not json');
    expect(await cancelCode(code().id)).toEqual({ ok: false, code: 'forbidden' });
    invoke.answer = null;
    expect(await cancelCode(code().id)).toEqual({ ok: false, code: 'unavailable' });
  });
});
