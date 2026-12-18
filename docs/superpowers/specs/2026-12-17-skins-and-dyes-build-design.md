# Weapon skins, dyes and pet coats: how 2.0.4 builds them

**What players get** is already approved: [the skins and dyes design](2026-12-15-skins-and-dyes-design.md) (15 Dec preview, 16 Dec answers, idea 205). **The art** is Codex's commit `21d98c4e` on `codex/2.0.3-looks`, with its [handoff](2026-12-16-skins-art-handoff.md) (on that branch until it is merged). This doc decides how the game stores, sells, wears and draws them. Avi chose this as the next build on 17 Dec 2026 ("Skins and dyes", idea 206). The patch label in the 15 Dec doc (2.0.3) is superseded: these ship in **2.0.4**.

## Intent

Players buy and wear the 12 weapon skins, color their armor and weapon for 30 days, and give a pet a new coat. The Supporter shop sells them through PayPal, one dye also costs 200 renown, and codes can give any of them. They change looks only.

Anti-goals: anything that changes stats; a dye that keeps showing on other players' screens after it ends; taking money for something the player cannot wear; touching how today's full-body skins, Banner, pets or bag slots are bought.

## Approaches

- **A, chosen.** Permanent items (weapon skins, pet coats) go in the paid-items record the shop already uses, under new names. Dyes get their own record, because they run out, stack and come three to a pack. The existing record can do none of those three without loosening the checks that protect live payments.
- **B.** One new record for every new cosmetic. Rejected: it copies the payment, refund, code and owned-items paths that already work for permanent items.
- **C.** Give the existing record an end date and a count. Rejected: its "one active row per item" and frozen columns underpin refunds, codes and the shop's "owned" label; changing them risks the live shop.

## Decided

Marked *Avi* where Avi decided it; everything else is Claude's call, with the reason.

### Owning and buying

- **Weapon skins:** items `weapon-skin:<theme>-<kind>` (for example `weapon-skin:firebird-sword`), $2.49, one each. A new prefix, because everything today reads `skin:` as a full-body skin.
- **Pet coats:** items `coat:<pet>:<color>`, $1.99, one each, only for the camp dog, ember hound and Christmas deer. Sold only to a player who owns that pet, so nobody pays for a coat they cannot use. If a refund later removes the pet, the coat stays owned and unused.
- **Dyes:** one dye `dye:<color>` for $0.99 or 200 renown; a pack `dye-pack:<metals|royal|nature|night-and-day>` for $1.99 gives its three dyes (*Avi*: the game chooses the colors, four themed packs). A paid dye order may repeat and adds one or three dyes to the player's **dye stock** in place of a one-per-account item. The renown dye is its own command, like buying bag slots.
- **Using a dye** (*Avi*: used when the player chooses, 30 days from then; the same color again adds 30 days): the player presses Use on a color in stock. If that color is already running, it adds 30 days to its end; otherwise it starts now and ends in 30 days, by server time. A started dye keeps counting down while it is not worn.
- **Codes** (*Avi*) can give a weapon skin, a coat, one dye or a pack. Dyes from a code go into the stock unused.
- **Refunds:** a refunded dye order removes its dyes. Each refunded dye that was already used takes its 30 days back off that color, never below now: a color with only that dye ends now, and days that other dyes added stay (Claude's call while planning, 17 Dec). A refunded weapon skin or coat comes off the gladiator, as full-body skins do today.
- **Refund of a used dye whose 30 days are already spent:** it still takes 30 days off that color's current run, never below now, so the refunded value is clawed back from any days other dyes added (Claude's call while building, 17 Dec).

### Wearing

- One weapon skin is worn at a time; running colors and the dye stock belong to the account (Claude's calls while planning, 17 Dec).
- The existing "change looks" command gains: weapon skin, armor dye, weapon dye, pet coat, and two eyes (weapon, shield). It keeps today's daily limit on look changes.
- A weapon skin shows only while the equipped weapon is its kind (a sword skin on a sword); otherwise the regular weapon shows. A skin keeps its own colors: the weapon dye colors only the regular weapon.
- Armor dye colors the worn headpiece, body, boots and shield together; the weapon dye colors the regular weapon on its own. One running color can be on both (*Avi*).
- **Eyes** (*Avi*: "Weapon and shield"): with a full-body skin on, the weapon and the shield can each be shown over it, with their skin and dyes. Two-handed weapons still hide the shield. Everyone sees the eyes' choice (in camp, profiles, Showoff and replays), because Avi's reason was players who want to show their weapon.
- **The fitting room's worn look** is the player's real worn look: the worn gear, the worn weapon skin when its kind matches the weapon shown, and the running dyes. It is used at the start, by Reset and by Show original; a tried item overrides only what it names (Claude's call while building, 17 Dec).
- **Expiry on every screen:** the public look carries each dye's end time, and every screen stops drawing a dye after it. Nothing waits for a clean-up job; the next look change also clears ended dyes.

### Drawing

- Dyes repaint each frame's pixels with the handoff's palette swap (`skin-review.mjs` `applyDye`, `ui/dye-details.json`), into generated images cached per layer, frame and color, for the camp and other scenes and for menu portraits.
- Weapon skins use `skin-<theme>-<kind>` layers; eyes use the handoff's costume poses, grips, sleeves and the Yule belt; coats use `coat-<pet>-<color>` animations.
- The pets image grows to 3584×3584; it joins the phone memory check already planned before 2.0.4.

### Menus

- **Supporter shop:** Weapon skins and Dyes sections, and coats with the pets, using Codex's 42 icons; packs show their three colors.
- **Cosmetics:** the weapon line (skin, dye, eye), the armor line (dye), the shield line (eye), the pet line (coat), and the dye stock with Use and days left.
- Dye days left round up (a dye used just now reads 30 days); the shop sale countdown keeps rounding down (18 Dec, review of Task 12).
- **Try this look** in the shop: the approved fitting room (dye hall, camp and expedition backgrounds, Show original, Reset). Trying spends nothing and changes nothing worn.

## Answered by Avi, 17 Dec 2026

1. **One dye covers armor and weapon** ("Armor and weapon"): using a color unlocks it for 30 days, and the player puts it on the armor, the weapon or both.
2. **Pet coats come in the next build**, "and also add the cat pet with dyes": the winged cat ($3.99) and its five coats move there from 2.1. This build ships the weapon skins and dyes only; the coat decisions above stay for that build. The cat needs its art (Codex) first.

Avi approved this design on 17 Dec 2026 ("Approve it").

## Left to the builder

Exact table, command and column names; database update numbers; test names; how the generated images are cached and released; the shop layout within Codex's menu style.

Out of scope: permanent colors for full-body skins and the 2.1 pets' coats (their own 2.1 plans).
