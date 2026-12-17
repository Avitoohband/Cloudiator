# Fast welcome card (2.0.4) — short design

**Status:** approved by Avi on 2026-12-17 ("Yes, after the plan (Recommended)"; ships "With 2.0.4 (Recommended)"), from the
proposal in the ad-funnel review: "show the card right away and load the camp behind it, so the card appears near first paint".

## Why

Ad visitors (promo links such as `/yt-ad-01`) see the "Build your gladiator" card only after the whole camp has loaded.
Measured on 17 Dec (production, Pixel 7 size, CPU 4x slower, fresh browser, 3 runs each): first paint about 0.4 s, card
about 2.9 s on a fast network; first paint about 2.6 s, card about 11.8 s on slow 4G. Many ad visitors leave before the
card shows. The card is the one place that offers the sign-in and "Explore the camp first".

## Cause (found while designing)

`CampShell` passes `blocked = … || game.sceneStatus !== 'ready' || …` to `usePromoWelcome`, so the card waits for the
Phaser camp scene and all its images (1.73 MB in 56 requests), not only for the signed-out check.

## Goals

- The card shows as soon as the page has run its script and the visitor is confirmed signed out, while the camp keeps
  loading behind it. Target: near first paint, and well under the 2.9 s / 11.8 s measured today.
- When the camp finishes loading, the card stays put: no flicker, no remount, no focus jump away from the card.
- "Explore the camp first" closes the card; if the camp is still loading, the player sees today's loading state until it
  is ready. "Play free in your browser" works the same as today.

## Non-goals and anti-goals

- No change to the card's words (2ed61b76 already changed them), the Google sign-in flow, or who sees the card
  (promo link, confirmed signed-out visitor, not dismissed in this tab).
- A signed-in player must never see the card, not even for a moment (no flash before the session check finishes).
- No new downloads or packages; no change to other notices' order (modal, patch notice, sign-in notice still win).

## Approach

Drop the "scene is ready" condition from the card's blockers while the scene is loading (keep the others). If the scene
fails ("unavailable"), the card may still show. Check that nothing that runs when the scene becomes ready (camera focus,
canvas focus, the visitor Join button, the rail reveal) moves focus or covers the card. Left to the builder: whether the
scene's loading status text sits behind the card or is hidden while the card shows.

## Proof

- Unit: `showPromoWelcome`/`usePromoWelcome` show the card while the scene is loading, still hide it for a signed-in
  or unconfirmed session, a dismissed tab and the other blockers.
- Browser (desktop and 360 px): with the camp's big images held back by a route delay, the card is visible and usable
  (both buttons, Escape) before the scene is ready; it keeps focus when the scene becomes ready; Explore closes it; a
  signed-in session never shows it. Existing `front-door.spec.ts` stays green.
- Measure: rerun `logs/ad-funnel-20261217/cold-load.mjs` against a local production build of the change (not
  production), fast and slow 4G, and record card times beside the 17 Dec numbers.
