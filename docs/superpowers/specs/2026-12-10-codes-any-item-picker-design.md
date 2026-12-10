# Codes for any item: search, a kind filter and season rewards (2.0.3, idea 190)

Approved by Avi on 2026-12-10: the mockup https://claude.ai/artifact/PvzQg7VFW59T6P3PdLhduF ("Approve, build it"). Internal tool:
the roadmap and ideas log record it; it gets no Future Updates entry and no player changelog line.

## Intent

Avi: "in the codes tab, should be able to generate everythin, lilke the dear it self. should be able to search in the drop down(auto
complete). should be able to sort(pets, banners, clothes, so on..)". He gives looks to players by code (Indigo, Chuchi, the free
draws). Today the Item drop-down lists only what `public.paid_catalog` sells, so the Christmas deer and the other season rewards cannot
be given, and a long drop-down is slow to search.

## Goals

- The Item field is a search box with suggestions as you type (up to 8), each with its picture, name, kind and a source tag
  (Shop, Season reward, Christmas event, Not on sale). Arrow keys, Enter and Escape work; a press outside closes the list.
- Kind chips above it with counts: All, Pets, Banners, Skins, Titles, Passes, Bag slots. Chip and search work together.
- Under the box, one line says what the code gives (for example "Season reward: the code gives it as owned, no days to claim."); a pass
  keeps today's "The pass ends …, so a code for it can last N days at most."
- Codes can hold the season rewards: Christmas deer, Ember hound, Oak, Pine and Ember banners, and the Winter Supporter title.
- Everything else stays: Uses, Days valid, Note, Make code, the code shown once with Copy, 50 a day, Your codes and Cancel.

## Non-goals and anti-goals

- No gift straight to a gladiator, no new items, no player-visible change except that a redeemed code can now give a season reward.
- Anti-goal: a reward given by code must never break a later pass claim of the same reward, nor be taken away by a pass refund.

## Approaches

1. **One picker, the server's list widened (chosen).** `owner_codes` lists the season rewards beside the shop's items; a code's SKU
   may be any `private.entitlement_products` row. One tab, one path.
2. A separate "give a season reward" tool. Rejected: Avi asked for it in the Codes tab, and a second tool doubles the limits and audit.
3. Keep the `<select>` with groups per kind. Rejected: no search, which Avi asked for.

## Server (source `supabase/sql/65-codes-season-rewards.sql`, migration M57)

1. `private.coupons.sku` references `private.entitlement_products(sku)` instead of `public.paid_catalog(sku)`; the season rewards are
   already rows there (`product_type 'season-reward'`).
2. `entitlements_season_origin_check` (latest source 61) also accepts source `coupon` for the six season-reward SKUs (still
   `requires_access_sku` null), so a pass refund never revokes them.
3. `public.redeem_coupon` (latest source 53): a Winter Supporter code also gives the redeeming gladiator the title row
   (`public.gladiator_titles`, source `season-pass`, `on conflict do nothing`), as a pass claim does. Claude's call: the title row
   keeps the source a pass claim writes, because the client's owner read rejects an unknown title source and a cached older client
   would then fail to read it; the entitlement's own source `coupon` records the code.
4. `public.season_pass_command` (latest source 58): a reward the player already owns (any active entitlement of its SKU) is claimed
   without a second grant; SQL58 did this for skins only, and a coupon-given banner or pet would otherwise hit
   `entitlements_one_active`.
5. `public.owner_codes`: `list` returns the season rewards after the shop's items (`onSale` false, `pickable` true, `passEndsAtMs`
   null); `create` accepts them. Limits and refusals unchanged.

## Client

- `CodesTab.tsx`: the picker (an ARIA combobox with a listbox) and the chips, desktop and 360px, in the tab's own colours, as the mockup.
- Names, kinds and pictures come from the existing look data (`SEASON_REWARDS`, `SKINS`, `skuName`); an unknown SKU from the server
  still shows by its SKU text, as today.
- The redeem result names a season reward by its name.

## Tests

DB: make and redeem a code for each season reward (entitlement source `coupon`, title row for Winter Supporter), a later pass claim of
the same reward succeeds without a second grant, a pass refund leaves the coupon grant, access audit unchanged. Unit: search, chips,
tags and the line under the box. Browser (desktop and 360px): type "deer", pick it, Make code sends `christmas-deer`; chips and keys.

## Left to the builder

Exact CSS within the mockup's look; suggestion order inside a kind (the catalog's order).
