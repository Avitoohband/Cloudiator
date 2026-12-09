# Owner Codes tab in Game Info: design

Status: approved by Avi 2026-12-08 ("Approve both": this design and the [mockup](https://claude.ai/artifact/SzoeyA8xehcPf7brTJrk8m)). Idea 183; roadmap 2.0.3 row.

## Why

Avi wants to give players items (Indigo's Winter pass, Chuchi's gifts, prizes for draws) without scripts. His words
(2026-12-08), after the Winter pass code script failed in his PowerShell window: "I should have a way to generate redeem
code for those items to give players. It shouldn't be something complicated like a PowerShell script. It should be like
in-game menu or dashboard for admins to generate redeem codes."

Today a code can only be made with `scripts/issue-coupon.mjs` and a database password from the DPAPI vault, run in a
terminal. The live database already makes, checks and cancels codes (`private.create_coupon`, `private.revoke_coupon`,
`public.redeem_coupon`; SQL36, SQL53, SQL61). Only a screen is missing.

## Decisions Avi made

- **Codes only** (form, 2026-12-08). No gift by name; known players redeem a code in Supporter shop › Redeem a code.
- **Inside Game Info** (form, 2026-12-08): a Codes tab next to Feedback, behind the same server check that guards
  Feedback, plus one small database update.

## Goals

- The owner makes a code in a few clicks: pick an item, the number of uses, how many days it stays valid, a note, then
  **Make code**. The code shows once, with **Copy**.
- The owner sees the codes made so far and can cancel one that is still active.
- Only Game Info editors can see the tab or use its actions, checked on the server.

## Non-goals

- Gifting an item straight to a gladiator by name (Avi chose codes only).
- Many single-use codes in one press (draw winners get theirs from the 2.0.3 draw feature; a later request if needed).
- Codes for Season pass rewards (the deer, the Ember hound, the banners): they stay earned by claiming. The database
  already refuses them (they are not in `public.paid_catalog`).
- Changing how players redeem a code.

## Anti-goals (a failure even if it works)

- Any account that is not a Game Info editor can make, list or cancel codes, or learn that the tab exists from a server
  answer other than "forbidden".
- A code can be read back later from the database, a log, the server's answer to a list, or the page after the owner
  leaves the tab. The database keeps only the SHA-256 fingerprint, as today.
- The MCP credential (Claude) can make or cancel codes. Codes give paid items; only Avi's signed-in account may.

## Approaches considered

1. **Inside Game Info, through the existing `game-info` server function** (chosen). Reuses the editor check, rate
   budget, origin check and error shapes the Feedback tab has used since 1.9. One SQL source and migration add the
   owner-checked database step.
2. **A separate Admin page** with its own address and owner check. Room for later admin tools, but a new page and new
   security to build and test. Not chosen.
3. **The browser calls the database directly** with an owner check in SQL. Dropped: every owner action in this game
   goes through a server function that verifies the account and applies the rate budget.

## How it works

### Screen (Game Info › Codes)

The tab shows only when the editor probe succeeds, like Feedback. Layout (a mockup goes to Avi before approval):

```
Game Info  [Wiki] [Future Updates] [Feedback] [Codes]
Make a code
  Item [Winter Season pass ▾]  Uses [1]  Valid for [3] days
  Note [Gift for Indigo                     ]   [Make code]
  ┌ CAMP-7K2Q-…   [Copy]  Copy it now: it is shown only once. ┐
Your codes (newest first)
  Winter Season pass · 0 of 1 used · ends 11 Dec · Gift for Indigo · Active   [Cancel]
  Camp dog · 3 of 3 used · ends 2 Dec · Chuchi draw · Used up
```

- **Item** lists what the server says a code can hold: every `public.paid_catalog` item, with the names the Supporter
  shop uses (`skuName`: Supporter Banner, Camp dog, 10 bag slots, Winter Season pass, each skin). Items the shop does
  not sell right now (a Christmas skin in January) are listed too, marked "Not on sale now", so they can still be
  gifted (Claude's call). An item the client has no name for shows its catalog id; new shop items get their names with
  the client change that adds them to the shop.
- **Uses** 1 to 1,000 (default 1). **Valid for** 1 to 90 days (default 7). **Note** 1 to 200 characters, required,
  for Avi's own record ("Gift for Indigo", "Chuchi draw, 8 Dec"). A note that contains a code is refused ("The note
  can't contain a code"), as `private.create_coupon` already does.
- **Season pass.** A pass item is offered only while a published pass for it has not ended (`season_passes.ends_at` in
  the future); the form shows "Pass ends 1 February" and refuses a code that would end after `ends_at`. No published
  pass, or an ended one: the item shows "No pass running" and cannot be picked. Redeeming does not check the pass, so
  this server rule is the only guard (Claude's call; payments.md already says a pass code must end before the pass).
- **Make code** shows the new code once, with **Copy** and the line "Copy it now: it is shown only once." Leaving the
  tab, closing Game Info or making another code clears it. The code is never written to storage, the URL or a log.
  Added 2026-12-09 (final review): a refused attempt (a field the tab or the server refuses) leaves the shown code in place;
  only a new code replaces it. When a make gets no answer, the tab reads the list again, so a code made all the same shows
  up and can be cancelled.
- Added 2026-12-09 (Avi approved): under **Make code**, "N of 50 made today", from the list's `madeToday`, counting
  up as codes are made.
- **Your codes**: the 50 newest, each with item, uses ("0 of 1 used"), end date, note and state (Active, Used up,
  Ended, Cancelled). Active means not cancelled, not past its end and not used up. **Cancel** on an active code asks
  once inline ("Cancel this code? Players can no longer redeem it." with **Cancel code** / **Keep**), never a browser
  dialog. A cancelled code cannot be restored. Codes made earlier by script are listed too, marked "made by script".
- The tab shows when the existing editor probe (the Wiki draft read on opening Game Info, `GameInfoPanel.tsx`
  `editGameInfo({ tab: 'wiki', action: 'read' })`; corrected 2026-12-08, it was named as the Feedback list read) says the
  account is an editor; both use `private.game_info_editors`, so there is no second probe. The codes list is read only when the tab
  is opened.
- Works at 360 px wide (mobile) and with the keyboard; results are announced to screen readers like the Feedback tab's.

### Server (`game-info` Edge function)

New requests, parsed with exactly their keys like the feedback actions:

- `{ tab: 'codes', action: 'list' }` → `{ ok, items: [{ sku, name, passEndsAtMs? }], codes: [...] }`
- `{ tab: 'codes', action: 'create', sku, maxRedemptions, validDays, note }` → `{ ok, code, coupon }` (the code only here)
- `{ tab: 'codes', action: 'cancel', id }` → `{ ok, coupon }`

The MCP credential gets "forbidden" for every codes action. A signed-in account goes through the shared command budget
first (60 a rolling minute), as the feedback actions do. Answers are rebuilt from their expected keys only.

### Database (new SQL source `62-owner-codes.sql`, migration M54)

- `public.owner_codes(actor_id uuid, mcp boolean, input jsonb) returns jsonb`, `security definer`,
  `search_path = ''`, execute granted to `service_role` only. It refuses unless `mcp` is false and the actor is in
  `private.game_info_editors`, then lists, creates (through `private.create_coupon` with a generated code) or cancels
  (through `private.revoke_coupon`).
  Superseded 2026-12-08 (build ruling): `security invoker`, not definer. The access matrix forbids SECURITY DEFINER
  everywhere, so `service_role` instead gets INSERT on `private.coupons` and EXECUTE on `private.create_coupon` (still
  reachable only through `public.owner_codes`: `private` is not in the Data API). Cancel is the function's own guarded
  UPDATE of `revoked_at_ms`, not `private.revoke_coupon`, which stays the operator's. Do not restore definer.
- `private.coupons` gains `created_by uuid` (null for codes made before M54, by script), set for every code the tab makes.
- A cap of 50 codes made in the tab per UTC day (by `created_at_ms`, counting rows with `created_by` set, across all
  editors; Claude's call: a stolen session cannot mint codes without limit; Avi can raise it). Uses up to 1,000 and
  1 to 90 days are checked here too, not only in the form.
- Refusals and their answers: not an editor or MCP → `forbidden` (403); a bad field, a note with a code, a pass item
  with no running pass or a code ending after the pass → `invalid` (400) with a reason the tab shows in words; the
  daily cap → `rate-limited` (429, "You made 50 codes today. Try again tomorrow."); cancel of an unknown id →
  `not-found` (404); cancel of a code that is no longer active → `conflict` (409, "This code is no longer active.").
- The list never returns a code or its fingerprint.

M53 (codes for any shop item) is live since 8 December 2026, so M54 builds on it with no ordering constraint.

## Tests (Claude's calls)

- Database: editor only; non-editor and MCP refused; limits (uses, days, note, daily cap, pass end date); `created_by`
  set; list carries no code or digest; cancel only an active code; a pass reward SKU refused; the access audit and
  `tests/db/access-matrix.test.ts` after the migration (AGENTS.md).
- Edge handler: exact-key parsing, MCP forbidden, rate budget before the store, answers rebuilt.
- Browser (desktop and mobile): tab hidden for a non-editor; make a code, copy, code cleared on leaving; cancel with the
  inline confirm; a server refusal shown in words.

## Release

Client, Edge function and M54, each on Avi's go, per the release steps in `docs/operations/`. Avi then makes Indigo's
Winter pass code in the tab. Claude's proposal: it can ship on its own as soon as it is ready, ahead of the rest of
2.0.3, because Indigo's pass waits for it. `scripts/issue-coupon.mjs` stays as the fallback.

## Left to the builder

File layout, component split and test file names; exact wording of errors beyond those above; the list's paging beyond
50 if ever needed.
