# Welcome gift for new gladiators — design (2.0.3)

Date: 2026-12-09. Status: approved by Avi with the mockup on 2026-12-09 ("Approve, build it"):
https://claude.ai/artifact/HTQ5cyrhXqswwmu5K6J3rF.

## Intent

Avi, 9 Dec 2026: "we need to release ASAP the starter bundle, which includes potions and things to start
with the game for new players to get it." The ad test brings new players this week (YouTube promotions
and, soon, Meta and Google games ads). A free starter pack helps them through their first days, so more of
them stay.

## Decided by Avi (question form, 9 Dec)

- **Free welcome gift**, not a paid pack (no PayPal, no receipts).
- **Contents:** 3 Health potions, 3 Stamina potions and 100 gold (about 205 gold of value; a new gladiator
  starts with 100 gold).
- **Who:** every gladiator created on or after 2026-12-09 00:00 UTC (`created_at_ms >= 1796774400000`),
  once each, so the players the ads bring in before the release get it too.
- **Delivery:** a Welcome gift card with a **Claim** button, like the daily reward.

## Approaches considered

1. **Card with Claim (chosen).** A new claim command and a small table. It adds new code without
   changing anything else: gladiator creation (restated many times) stays as it is. Gladiators made
   before the release can still claim.
2. Straight into the bag at creation. Restating `public.create_gladiator` plus a one-time backfill of
   today's gladiators. More risk and a production data write, and players may not notice the gift.
3. A message with Claim. The messages system has no claim action today, so it would need more work than 1.

## Design

**Player view (mockup).** The card opens the first time an eligible gladiator enters the camp:
eyebrow "Welcome gift", title "Welcome to the camp, {name}!", a line "A starter pack for your first days.
It goes straight to your bag.", three tiles (Health potion × 3, Stamina potion × 3, 100 Gold, with the
game's potion art), **Claim gift** and **Later**, and "One gift per gladiator. If you close it, it waits
here for your next visit." Later or × closes it until the next camp visit. After claiming: a green
"Added to your bag: 3 Health potions, 3 Stamina potions and 100 gold." with **Open bag** and **Close**;
the top bar's gold updates on the next read. If the bag has no room: "Your bag is full. Make room for the
potions, then claim again. The gift keeps waiting." Desktop and 360 px phone, as the mockup shows.

**Database (SQL64 source, migration M56).**
- `public.welcome_gifts`: one row per gladiator that claimed (gladiator id, claim time, receipt id).
  Row security on; the owner reads its own row; only the claim function writes.
- `public.claim_welcome_gift(actor_id uuid, operation_id uuid, input jsonb)`: the daily reward's command
  pattern (operation receipt replay, account lock, security invoker, empty search path, service_role
  only). Refusals: `unauthenticated`, `invalid`, `conflict`, `processing`, `not-found` (no gladiator),
  `disabled` (created before the start), `redeemed` (already claimed), `inventory-full` (checked for
  both potion kinds before anything is written, so a claim is all or nothing). Existing codes only, so
  the client's error list does not change (builder's call, 9 Dec). Grant: `private.place_daily_units` for 3 `health-potion`
  and 3 `stamina-potion` (they fill open stacks first, then new rows of up to 999), and the wallet's
  money +100. The constants (start time, 3, 3, 100) live in one place in the function.
- Two new ad link codes in the same migration: `meta-ad-01` (Instagram and Meta Audience Network)
  and `google-games-01` (Google Display inside Android games), the M55 pattern.

- `public.welcome_gift_state`: a small security-invoker view, one row for the signed-in player's own
  gladiator: `status` = `claimed` (a `welcome_gifts` row exists), `ready` (created on or after the
  start) or `none`. The browser reads it directly, as it reads `owner_state`; `public.owner_state`
  itself is not restated (builder check, 9 Dec: restating it would add the view to the replay chain
  and lock it at release).

**Edge (game-command).** A new command `claim-welcome-gift` (no fields beyond kind and operationId),
the same contract and backend layers as `claim-daily-reward`.

**Client.** A `WelcomeGiftCard` in the camp shell for players (never visitors), open when the read says
`ready` and not closed during this visit; claim through the gateway, then refresh the owner read.
A visit is one page load (Avi, 9 Dec: "Next visit + Open bag"): Later or × hides the card until the
next load. In the full-bag state the primary button is **Open bag**: it opens the bag, and when the bag
closes while the gift is still `ready` the card opens again.
"Open bag" opens the existing inventory. Ad link pages `/game/p/meta-ad-01/` and
`/game/p/google-games-01/`, and the promo source list.

**Tests.** DB: claims once; replays the receipt; refuses before the start time, a second time, another
account's gladiator and a full bag (nothing written); potions stack onto existing stacks; money +100.
Edge: command parsing and the read field. Browser: card opens for `ready`, Later closes it, Claim shows
the claimed state, nothing for visitors or `claimed`, desktop and 360 px.

## Not in scope

A paid starter pack; gifts for gladiators made before 9 Dec; changing starting gold or starter items.

## Calls I made (Avi can change them)

- Gift potions are tradable, like the daily reward's potions (the helper creates them that way).
- No end date for claiming.
- Release: M56, then the game-command Edge deploy, then the client, each on Avi's go; Wiki line
  "Welcome gift" at release. The two ad links ship in the same release (Avi, 9 Dec: "Together with the
  gift"); the Meta and Google games ads start after it.
