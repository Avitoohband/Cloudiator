# Gifts: a reusable gift card, first used for the frozen day (2.0.5)

Status: decided by Avi on 2026-12-21 through the question form. Builder: Claude, branch `claude/2.0.5-gifts`
from the Meadow candidate (ced28b5c); client and Edge parts in the `design-gift` worktree, database parts in `design`.

## Why

On 20 December 2026 at 09:20 UTC the production world stopped: Season 1 could not close (unknown season prizes for v2
Platinum and Diamond), so no game slot was published for about a day. The M62 fix went live on 21 December at 08:09 UTC and
the world caught up. Avi asked for a gift note for the players when the fix ships: "a compensation gift ... Maybe gold, XP,
potions, full stamina for everybody. You name it."

Avi's choices (question form, 21 Dec):
- Contents: "200 gold, 3+3 potions, full stamina (Recommended)".
- Delivery: "Claim card, like the welcome gift (Recommended)", its own small release a few hours after the fix, with a patch note.
- Who: "Everyone made before the fix (Recommended)": every gladiator created before the fix went live.
- Window: "14 days, to 4 Jan (Recommended)": after that the card no longer shows.
- "Reusable gift card (Recommended)": later gifts (an apology, a holiday gift) go out as a small database step with no new
  app version: a title, a message, what it gives and its dates.

## Goals

- Every eligible player sees one card in the camp, like the welcome gift's: a title, a short message, what is inside, Claim,
  Later and the close button. Claim gives everything at once, once per gladiator.
- A later gift needs only a new row in the gifts table (an operator step at release), never a client or Edge change.
- The frozen-day gift row ships with the migration.

Non-goals: no admin screen for gifts (an operator inserts the row); no item gifts beyond the two potions; no XP; no per-player
gifts (the redeem codes already do that); no notification or message (the card is the delivery).

Anti-goals: a gift that can be claimed twice; a claim that half-applies (gold without potions); a card that stays up after its
window; a new player (made after the fix) seeing an apology for a day they never played.

## Design

### Database (SQL source `supabase/sql/72-gifts.sql`, migration M63)

1. `public.gifts`: one row per gift. `id` text primary key (lowercase letters, digits and dashes, 3-48 characters);
   `title` (1-60 characters); `message` (1-400 characters); `gold` bigint 0-100,000; `health_potions` and `stamina_potions`
   integer 0-20; `refill_stamina` boolean; `opens_at_ms` and `closes_at_ms` bigint (closes after opens);
   `created_before_ms` bigint or null (only gladiators created before this moment may claim; null means everyone). At least
   one of gold, potions or refill must give something. A signed-in player reads, through the `player_read` policy, exactly the rows `open_gifts` lists (the view is security
   invoker, so it reads the table with the player's own rights; ruling 21 Dec, Task 3); visitors read nothing;
   written by the service role only through migrations or operator steps.
2. `public.gift_claims`: `(gift_id, gladiator_id)` primary key, `claimed_at_ms`, `receipt_id` unique (the operation receipt).
   Owner-read, written only by the claim.
3. `public.open_gifts`: a security-invoker view for the signed-in player, the welcome gift state's pattern: for the caller's
   own gladiator, every gift open now (`opens_at_ms <= now < closes_at_ms`, the game's clock), that the gladiator may claim
   (`created_before_ms` null or the gladiator's `created_at_ms` before it) and has not claimed. Columns: `gift_id, title,
   message, gold, health_potions, stamina_potions, refill_stamina, closes_at_ms`, ordered by `opens_at_ms, gift_id`.
4. `public.claim_gift(actor_id, operation_id, input)`: the command `claim-gift` `{kind, operationId, giftId}`, in
   `public.claim_welcome_gift`'s order and with its refusals: unauthenticated; invalid shape; account lock; receipt replay and
   conflict; not-found (no gladiator, or no such gift); processing while the world is behind; `expired` outside the window;
   `disabled` when the gladiator may not claim it; `redeemed` when already claimed; `inventory-full` decided before any write
   (each potion kind with too little stack room opens one new row); a wallet past the safe integer is invalid. A success writes
   the receipt, the potions (`private.place_daily_units`, as the welcome gift), the gold (wallet and one ledger row, reason
   `gift`), `stamina_current = stamina_maximum` when `refill_stamina`, and the claim row. Result
   `{ok:true, receiptId, value:{giftId, gold, healthPotions, staminaPotions, staminaRefilled}}`. Backend only.
5. `private.receipted_command_kinds()` counts `claim-gift` (restated from its latest source with the kind in sorted place).
6. The first gift, data only (`on conflict do nothing`): id `frozen-day-2026-12`, title "Sorry for the frozen day", message
   "On 20 December the world stood still for a day. It is moving again, and every missed hour was played. Thank you for your
   patience: here is a gift.", 200 gold, 3 health potions, 3 stamina potions, refill stamina, opens 2026-12-21 00:00 UTC
   (1,797,811,200,000), closes 2027-01-05 00:00 UTC (1,799,107,200,000, the end of 4 January in Israel), created before
   2026-12-21 08:10 UTC (1,797,840,600,000, just after the fix went live at 08:09).

### Edge function (game-command)

`claim-gift` joins the command list: shape `{kind, operationId, giftId}` with `giftId` a string matching the id rule;
`RECEIPTED_KINDS` gains it (the action-cap test keeps it equal to the database list); `database.claimGift` calls the RPC.
Contracts: `ClaimGiftCommand`, `GiftValue`, and the read type `OpenGift`.

### Client

- `gateway.openGifts()` reads `public.open_gifts` (a failed read is an empty list); the fixture gateway returns none.
- `src/features/gifts/`: `useGifts` and `GiftCard`, built from the welcome gift's card and hook: the card shows the gift's own
  title and message, a line per thing inside (gold, health potions, stamina potions, "Full stamina"), and Claim, Later and ×.
  Later, × and Escape hide it until the next load. A full bag shows Open bag, and the card returns when the bag closes. A
  `redeemed` answer says "You already claimed this gift."; an `expired`, `disabled` or `not-found` answer says "This gift has ended."
  The card then shows one line and a Close button only (Escape and × close it too), and closing it closes it for good (the server
  no longer lists it after a reload). After a claim it says what was added and stays until Close or Open bag.
- CampShell shows at most one card at a time: the welcome gift first, then the open gift that closes soonest (the client orders by
  `closes_at_ms, gift_id`; the view's own order, `opens_at_ms, gift_id`, stays as written). A visitor and the fixture
  preview never see a gift.

### Notices also in Messages (Avi, 21 Dec, question form)

Avi, 21 Dec: "it should be also in the notifications, even if some player press the X button and then he refresh the game, maybe it
doesn't show up, but you can see it in the messages." Through the form he chose "Copy each to Admin messages, 2.0.5 (Recommended)".
Checked the same day: the live Known-bug notice shows to a signed-out visitor too (every player and visitor sees notices, by design).

Source `supabase/sql/73-notice-messages.sql`, in the same migration M63. Posting a notice (Game Info › Notices, `public.owner_notices`
action `post`) also posts one broadcast message in the same transaction: kind `admin`, title `Known bug` or `Fixed` (the notice's
lead word), preview the notice's text, body `[{"p": <text>}]`, stamped with the posting time. Ending a notice early leaves its
message. A refused post (invalid, rate-limited, live cap) posts no message. The message is a normal Admin message: it shows under
Messages › Admin messages, counts in the unread badge for gladiators made before it, and an operator can hide it. Least privilege:
keep the invoker style of `public.owner_notices`; grant only what the copy needs (no client role gains anything). No client change.
CHANGELOG 2.0.5 gains: "Known bug and Fixed notices also go to Messages › Admin messages, so you can read one again after closing it."

### Patch 2.0.5

`PATCH` becomes `2.0.5`. CHANGELOG section "2.0.5 — A gift after the frozen day" with two bullets:
- "Fix: on 20 December the world stopped for a day when Season 1 could not close. It is moving again: Season 1 closed, Season 2
  began and every missed hour was played."
- "A gift for everyone who played through the frozen day: 200 gold, 3 health potions, 3 stamina potions and full stamina. Claim
  it from its card in the camp by 4 January."
FEATURES.md gets the gift card row. The Wiki and Future Updates do not change (the card is a one-off delivery).

## Tests

Database: the claim's success writes (gold, ledger reason, both potion kinds, full stamina, claim row, receipt); every refusal
writes nothing; the window edges (opens inclusive, closes exclusive); the eligibility edge (`created_before_ms` exclusive); a
second claim is redeemed; replay and conflict; a gift with `refill_stamina` false leaves stamina; the view lists only open,
eligible, unclaimed gifts for the caller and nothing for another player or a visitor; table and view ACLs and RLS (access
matrix); the capacity classes; the action cap list. Edge: the command shape. Client: unit tests for the card states and a
browser spec with the live transport (claim once, Later and Escape, full bag, redeemed), modelled on `welcome-gift.spec.ts`.

## Left to the builder

The exact clock helper for the view (the welcome view needed none), CSS, the card's icon art (reuse the welcome card's potion
and coin icons), and where the access matrix and capacity model register the two tables.
