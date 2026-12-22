import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OpenGift } from '@contracts/reads';
import { GiftCard } from '../../src/features/gifts/GiftCard';
import type { GiftView } from '../../src/features/gifts/useGifts';

// Patch 2.0.5: the gift card's pictures and its refused answers. The browser spec (tests/browser/gifts.spec.ts) drives the same card live.
const GIFT: OpenGift = { giftId: 'frozen-day-2026-12', title: 'Sorry for the frozen day', message: 'Thank you for your patience.', gold: 200,
  healthPotions: 3, staminaPotions: 3, refillStamina: true, closesAtMs: Date.UTC(2027, 0, 5) };
const noop = () => undefined;
const html = (state: GiftView, gift: OpenGift = GIFT, failure: { failed: boolean; stillBusy: boolean } = { failed: false, stillBusy: false }) =>
  renderToStaticMarkup(createElement(GiftCard, { gift, state, ...failure,
  onClaim: noop, onLater: noop, onOpenBag: noop, onClose: noop }));

describe('GiftCard', () => {
  it('gives Full stamina a picture of its own, like the other things in the gift', () => {
    const items = html('ready').match(/<li>[^]*?<\/li>/g)!;
    expect(items).toHaveLength(4);
    for (const item of items) expect(item, item).toMatch(/<(svg|span)[^>]*aria-hidden="true"|<svg/);
    expect(items[3]).toContain('Full stamina');
    expect(items[3]).toContain('background-image');
  });

  it('says why a claimed or ended gift is refused, with a Close button only', () => {
    for (const [state, line] of [['redeemed', 'You already claimed this gift.'], ['ended', 'This gift has ended.']] as const) {
      const markup = html(state);
      expect(markup, state).toContain(line);
      expect(markup, state).toContain('>Close</button>');
      expect(markup, state).not.toContain('Claim gift');
      expect(markup, state).not.toContain('Claim it by');
      expect(markup, state).not.toContain('Later');
    }
  });

  it('still offers Claim gift and the Claim it by day before a claim', () => {
    const markup = html('ready');
    expect(markup).toContain('Claim gift');
    expect(markup).toContain('Claim it by 4 January.');
  });

  it('while a claim waits for a new slot: the status line says so, Claim reads Waiting…, Later stays on', () => {
    const markup = html('waiting');
    expect(markup).toMatch(/<p[^>]*role="status"[^>]*>A new slot is starting\. Your gift comes in a minute\.<\/p>/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Waiting…<\/button>/);
    expect(markup).toMatch(/<button(?![^>]*disabled)[^>]*>Later<\/button>/);
  });

  it('says the camp is busy only after a busy server, any other failure keeps the old line', () => {
    expect(html('ready', GIFT, { failed: true, stillBusy: true })).toContain('The camp is still busy. Try again in a minute.');
    const other = html('ready', GIFT, { failed: true, stillBusy: false });
    expect(other).toContain('The gift could not be claimed. Try again in a moment.');
    expect(other).not.toContain('still busy');
  });
});
