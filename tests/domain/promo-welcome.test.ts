import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PromoWelcome } from '../../src/features/promo/PromoWelcome';
import { promoWelcomeBlocked, showPromoWelcome } from '../../src/features/promo/usePromoWelcome';

describe('campaign welcome', () => {
  it('renders the approved welcome as a region with two actions', () => {
    const html = renderToStaticMarkup(createElement(PromoWelcome, { onDismiss: () => {} }));
    expect(html).toContain('<section');
    expect(html).toContain('aria-labelledby=');
    expect(html).toContain('Build your gladiator');
    expect(html).toContain('Sign in with Google to save your gladiator. It takes a few seconds.');
    expect(html).toMatch(/<button[^>]+aria-describedby=[^>]+>Play free in your browser<\/button>/);
    expect(html).toMatch(/<button[^>]+>Explore the camp first<\/button>/);
    expect(html).not.toContain('aria-modal');
  });

  const eligible = { confirmedVisitor: true, source: 'yt-profile' as const, dismissed: false, blocked: false };

  it('offers the welcome on a confirmed anonymous campaign entry', () => {
    expect(showPromoWelcome(eligible)).toBe(true);
  });

  it.each([
    { confirmedVisitor: false },
    { source: null },
    { dismissed: true },
    { blocked: true },
  ])('keeps the camp clear when %j', state => {
    expect(showPromoWelcome({ ...eligible, ...state })).toBe(false);
  });
});

describe('what keeps the welcome back (2.0.4 fast card)', () => {
  const clear = { openedSurface: false, sceneOpen: false, sceneStatus: 'loading' as const, modal: false, patchNotice: false, signInNotice: false };

  it.each(['loading', 'ready', 'unavailable'] as const)('does not wait for the camp scene (%s)', sceneStatus => {
    expect(promoWelcomeBlocked({ ...clear, sceneStatus })).toBe(false);
  });

  it.each([
    { openedSurface: true }, { sceneOpen: true }, { modal: true }, { patchNotice: true }, { signInNotice: true },
  ])('still stands down for %j', blocker => {
    expect(promoWelcomeBlocked({ ...clear, ...blocker })).toBe(true);
  });

  it('shows while the scene loads, and not for a signed-in, unconfirmed or dismissed visitor', () => {
    const blocked = promoWelcomeBlocked(clear);
    const eligible = { source: 'yt-ad-01' as const, confirmedVisitor: true, dismissed: false, blocked };
    expect(showPromoWelcome(eligible)).toBe(true);
    expect(showPromoWelcome({ ...eligible, confirmedVisitor: false })).toBe(false);
    expect(showPromoWelcome({ ...eligible, dismissed: true })).toBe(false);
  });
});
