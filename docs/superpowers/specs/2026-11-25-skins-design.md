# Purchasable skins · Cloudiator 2.0 design

**Approved for implementation on 2026-11-25.** Avi decided on 2026-11-25 to build the system in 2.0 with original anime-style skins and add licensed crossovers later. Each launch skin costs **$2.99 USD** in the **Supporter shop**. The account owns the skin and equips it under **Looks**. Skins are appearance only, with no combat or progression bonus. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-skins/mockup.html) · [Roadmap](../../ROADMAP.md) · [Ideas log](2026-10-29-next-patch-ideas.md) · [Future Updates](../../game-info/future-updates.draft.json)

## Skin and gear

A skin is a full-body costume fitted to the gladiator’s existing body. It replaces the base outfit and cloth accents with authored head or neck accessories, torso and sleeve shapes, legwear, boots and a fixed costume palette. The gladiator keeps their chosen body, face, skin tone and hair style/color. A costume hood can cover hair when its silhouette calls for it. Removing a skin restores the player’s saved appearance, including its cloth color. Legacy gladiators use their existing deterministic base look. Changing Appearance while a skin is worn updates the base underneath it.

**Superseded 2026-11-25: Avi chose the complete skin over equipped gear.** A worn skin covers armor, helmet, footwear, weapon and off hand visually. **Show gear** on the gladiator card displays the normal appearance and equipped gear in that card. It defaults to off and remembers the viewer’s choice on this device. The gear list always shows the equipped items. Show the outfit by itself in the shop preview. The preview changes no saved settings. Actual gear, stats, item properties, combat silhouettes used by simulation, movement, hit areas and replay logs stay authoritative. The skin never supplies a weapon or item. Future cloth dyes can color the normal outfit while skins use their own authored palettes.

## Original launch lineup

Superseded 2026-12-26 for the looks: Avi approved the redrawn outfits, each with its own head piece, for 2.1 ("Looks good, fix 2 things (Recommended)"). Their art and shop texts are in the [outfits art handoff](2026-12-26-outfits-art-handoff.md).

| Skin and SKU | Original outfit direction |
| --- | --- |
| **Ashroad Ronin** · `skin:ashroad-ronin` | Wandering ronin. Sand and ochre split road coat, uneven rust scarf, and dark tied boots. The trailing scarf and alternating coat panels read at camp zoom. Shop copy: `A sand-colored split coat with a rust-red travel scarf.` |
| **Threadstep Ninja** · `skin:threadstep-ninja` | Slate and violet wrap suit with a short teal shoulder knot, high collar and narrow bindings. Clean diagonal folds make the silhouette readable against dark camp lighting. Shop copy: `A slate wrap suit with a teal knot at the shoulder.` |
| **Bellgrove Guardian** · `skin:bellgrove-guardian` | Shrine guardian in a deep green and bone coat with a plain brass bell at the belt. Bright paired cuffs and pale lapels break up the silhouette. Shop copy: `A green shrine coat with pale sleeves and a brass bell.` |

**Copyright guard.** Use only generic anime style and stock archetypes, drawn in Cloudiator’s own pixel-art style. Never use an existing character’s signature outfit, hair-and-color combination, emblem, weapon, name, catchphrase or logo. Never write `inspired by <show>` in product, event or marketing text. Do not use another party’s name, characters or distinctive style without a license. Apply the recognition test to every silhouette, palette and name at review. No fan should be able to point at a skin and name an existing character. Redraw any design that fails that test. Real anime crossovers use the crossover slot only after the rights holder or authorized creator grants permission.

The mockup’s idle sprites are original generator-code studies. For production, use layered deterministic painters in the existing art pipeline. Use the 64×64 palette-locked actor frames, alpha rules, per-frame anchors, body masks and depth slots. Implement matching layers for both body variants, all current actions and (where authored) southeast/northeast facings and mirrored counterparts. Keep a costume layer above the body, with rig clipping for sleeves, folds and head layers. Suppress equipment layers while displaying the skin. Preserve weapon anchors, held props and the sleeping pose’s anchor. Use nearest-neighbor rendering and content-addressed manifests. Review 1× camp and 3× replay size, dark lighting, both bodies, mirrored walk, sleep, work and attack poses, with no gear, light and heavy armor, helmet/hood, shield and a two-handed weapon. Check that the entire skin is visible by default and that Show gear restores the corresponding equipped silhouette. Keep the base attachment points stable. [Mockup README and generator](../../../.superpowers/design/2026-11-25-skins/README.md) · [Art source](../../../assets/source/README.md) · [Gladiator generator](../../../assets/source/generators/gladiator.mjs) · [Layer selection](../../../src/game/actors.ts)

## Player flow

1. **Discover.** In the signed-in **Supporter shop**, open **Skins**. Each card shows its name, thumbnail, price and a preview. Thumbnails and the preview are isolated from the live character and use allowlisted released art.
2. **Buy.** Reuse the shop’s buy and confirmation steps and existing PayPal return, pending, failed, paused and refund states. Refresh authoritative ownership after verified payment. The card shows **Owned** and a **View in Looks** shortcut. A purchase never equips a skin. A skin bought on another device is available on the next owner refresh.
3. **Equip.** In **My gladiator → Worn equipment → Looks**, add **Skin** alongside **Banner** and **Pet**. Offer **Normal look** and one named choice per owned skin. Choosing a skin sets that slot only. Banner and pet remain independently equipped, including the approved season pass banners and Ember hound. Apply changes after the existing Looks save succeeds. Choosing **Normal look** is free and keeps ownership. An unowned choice is previewable through the shop and unavailable to equip.
4. **See it.** Use the same resolved appearance layers on the launch surfaces below. A Showoff card shows the skin name on its Looks line alongside any worn banner and pet. Its gear list always describes worn items. Read the skin for visitors from the same entitlement-checked public actor path that draws the owner and visitor in camp. Signed-out visitors see equipped skins through public surfaces.
5. **Handle refunds.** A verified full refund or final reversal removes the entitlement. If the order funded the worn skin, restore **Normal look** in camp, Arena, dungeon and Showoff, remove that skin from Looks, and update the shop. A live owner view announces the fallback once when its refresh observes the loss of the worn skin and a verified refund. The existing payment receipt communicates the verified outcome on later visits and for unequipped skins. Use the existing reversal or support state when the reason differs. The public sees the resulting appearance only. Repurchasing a skin while it is still on sale allows a fresh equip. [Payments runbook](../../operations/payments.md) · [Season pass design](2026-11-25-season-pass-design.md)

### Where it appears

| Surface | Display and source |
| --- | --- |
| Camp | Self and other gladiators in the scene, with the existing lighting and depth. The owner’s latest confirmed refresh may reconcile their actor before the next world poll. The pet keeps its follower behavior alongside the decorative animals and crowd. [Camp life design](2026-11-25-camp-life-design.md) |
| Arena | Fight, staging, spectator and character portraits that draw a gladiator resolve the same full skin over equipped gear. Arena rules, fighter identifiers and readability stay intact. |
| Replays | Use each fighter’s current effective skin at replay open, covering the equipment silhouettes from the revealed battle log. The recorded gear is the fallback for a fighter without a current skin. The bounded `readLooks` batch from `world_actor_reads` returns `{ appearance, skin }` for each found fighter, with either field nullable. Unknown fighters are absent. Read again at replay open even if the caller already has saved appearance data. Use the existing 1.5-second wait, with the ordinary saved appearance or legacy base as fallback. Keep the authorized look fixed during that playback. A replay reopened after refund uses the normal outfit. Old logs remain valid, and bought cosmetics stay outside replay payloads and match hashes. |
| Showoff card and visitors | Current effective skin in the portrait and Looks line on both own and public cards, with Show gear scoped to the portrait. Preserve banner behind the gladiator and pet alongside it. Visitors get the same public, equipped-only data in camp, Arena and on cards. The next authoritative refresh picks up a revocation. |

Launch replay scope covers Arena, tournament, dungeon and other player battle replays that use the shared `BattleReplay` look loader. Live dungeon scenes show the current skin. Independent activity viewers and editable practice dummies keep their existing art. NPCs and hired fighters have no account-owned skin.

**Superseded 2026-11-25: Avi chose the full worn skin in dungeon scenes and the current skin over recorded gear when a replay opens.**

### Screen behavior

- **Desktop.** Add a Skins group within the existing Supporter shop layout, with cards beside one another where space allows. On Looks, show owned skin choices together and mark the selected choice with text and pressed state. Keep the shop’s modal and Escape behavior. Returning from shop or Showoff restores focus to its opener.
- **Phone.** Use the existing sheet and one scroll region with single-column shop cards at 360 px. Wrap skin names and choices, keep price and buy action in view together, use targets of at least 44 px, and allow bottom safe-area space. Avoid hover-only information and nested sheets. Reuse the Showoff portrait and existing scroll behavior.
- **Both.** Give each preview an accessible name that includes its skin name. Treat duplicate art as decorative. Announce confirmation, save errors and verified fallback once, preserve focus when the selected option disappears, and avoid layout jumps as preview art loads. A pending buy or save retains the current rendered look. An unknown skin or missing frame resolves to the normal appearance.

## Data and trust

Use the [SQL36 payments source](../../../supabase/sql/36-payments.sql), [Supporter shop](../../../src/features/supporter/SupporterShop.tsx), [Looks](../../../src/features/character/LooksBlock.tsx), [Showoff card](../../../src/features/showoff/ShowoffCard.tsx) and [replay look loader](../../../src/game/replay-looks.ts) as the implementation entry points.

| Area | Proposed contract |
| --- | --- |
| Catalog | Reuse `public.paid_catalog` with stable seeded `skin:<id>` SKUs, price `299` minor units in `USD`, `max_per_account=1` and no Renown price. Keep a typed skin definition mapping with one stable skin ID, its matching catalog SKU, a released art key and eligibility metadata. Keep checkout SKU acceptance bounded to configured products and match them against actual catalog rows and known art at publication. Widen the SQL36 hard-coded SKU constraint, wire types, product copy and catalog filters deliberately. Keep amount and currency server-sourced and snapshotted on the order. |
| Order and ownership | Reuse `payment_orders`, the current checkout and provider verification, `entitlements` with slot 1, and its one-active-row uniqueness. Use the current account lock before any gladiator row lock. Full refund, reversal and operator revocation use the established monotonic entitlement transition. Offer direct USD checkout for launch and gate skin SKUs out of coupon creation and redemption, which currently use the catalog. Preserve current banner, pet and bag-slot orders, coupons and Renown behavior. |
| Looks write | Store a nullable `look_skin` referencing a configured skin ID. The updated `set_looks` accepts a skin slot update with `skin: <id>` or `skin: null` for the normal look, authenticated through the existing Edge path. Validate the command strictly, including at least one recognized slot field and no extra keys. Merge present slot fields under the account/character lock and preserve omitted slots. Continue accepting existing banner+pet payloads without a skin field. Validate requested selections against the current owner entitlement and the same wearable rule as public reads. Preserve receipt semantics and free-change budgeting, with no charge for a no-op. Include skin in client retry identity. Refresh after receipt replay so an old success can’t reapply a revoked skin. |
| Owner read | Add resolved `skin` and include active skin SKUs in the existing private Looks `owned` list. Use a named allowlist in client parsing and known art checks. Change the paint layers only after confirmation and authoritative refresh. Preserve default handling for older rows and clients that lack the field. |
| Public read | Return only effective `looks.skin`, an allowlisted ID or null. Resolve it with a current active entitlement for that exact SKU belonging to the gladiator’s owner and a wearable definition. Use the same effective result for the world actor, profile and replay look batch. Never expose orders, owner IDs, purchase history or the private Looks ownership list. Use authoritative actor refreshes to replace cached data, including an explicit null. User selection and Shop previews supply no authority to public surfaces. |
| Revocation | Serialize with equipping under the existing lock order. Revoke the entitlement and clear the exact worn skin in the same transaction when no qualifying grant remains. Rebuild the public projection through the deferred entitlement/projector path, widening its existing SKU filter to skins. Recheck active ownership during public projection even if a stale selected field survives. A refund affecting one skin must not affect a different skin, banner, pet or the normal appearance. Partial refunds and open disputes follow M42 review behavior. |

The old Supporter shop reader rejects unknown SKUs in the catalog and order list. Keep old direct reads on their existing product set through authenticated read policy. Use a new authenticated shop read for published catalog items and the requesting owner’s sanitized orders, with the same response fields and bounded list. Bind the owner to the verified session. Reuse the existing checkout backend and legacy direct reads for existing returns. Deploy compatible reads and the client before publishing skin products. Check the prior client against the new schema with a new skin order present. Coordinate the versioned read and rollout with the season pass, which adds SKUs too. [Current shop reader](../../../src/lib/api/payments.ts)

### Licensed crossover slot (later)

**Superseded 2026-11-25: Avi chose to seek lasting wear rights for purchasers after licensed events end.** This is a future licensing requirement. Crossover metadata, event windows, titles and licensing enforcement are outside this implementation.

Use the same Skin equip slot and SKU flow when a licensed partner (game, creator or brand) joins. Reserve a metadata shape with a nullable public **partner name**, a stable event ID, a sale/event window in UTC (`starts_at`, `ends_at`) and an optional earned title ID. Originals have no partner or event. Keep proof of license and contract terms private and require approval of the art, partner name, display scope and window before offering the product or using any partner identity. Allow licensed names, marks and art only within that scope.

Treat the event window as starting inclusively and ending exclusively. Check server time after taking the account lock for new checkout and any title claim. Define how already-started orders may finish under the agreement before enabling sale. Enforce the licensed capture cutoff and route an out-of-window verified capture to operator review or verified refund under the agreed policy. Reconciliation stays available after sale closes. Keep established purchases wearable after sales close when the agreement allows it. If a license also has a wearable cutoff, model that separately, filter it at read time across public views, and set customer handling before enabling the sale. A deferred projection alone has no clock event to clear the cached look. The earned title is a separate event achievement with an explicit earning rule and one award through the existing title system. It carries no bonus, and buying a skin never earns it. No partner listings, art or crossover event are part of the launch catalog.

### SQL source and migration after approval

**Superseded 2026-11-25: Avi chose SQL41** (`supabase/sql/41-skins.sql`). The progression caps use SQL39 and the season pass uses SQL40 on their own branches. Generate a fresh migration after merging and verifying the final source sequence. Coordinate with the season pass’s proposed shared entitlement catalog so skin SKUs remain in the purchasable `paid_catalog` subset and effective banner/pet checks stay intact regardless of merge order. Patch the latest merged projector, `owner_state`, `set_looks` and payment/revocation functions. Preserve ACLs, RLS, service-only writes and existing read shapes. Existing rows start with a null skin and require no gameplay backfill. Seed original catalog data with checkout/publication controls respected. [Progression caps](2026-11-25-progression-cap-design.md) · [Season pass](2026-11-25-season-pass-design.md) · [Migration guide](../../operations/migrations.md)

Implementation verification will cover legacy Looks commands and purchase rows, all three original SKUs, unknown/unowned IDs, per-account uniqueness, payment retry and partial refund cases, equip versus refund races, current ownership on public reads and replay reopens, mixed banner/pet/skin selection, invalid art and null fallbacks, and absence of gameplay writes or stat changes. Classify any new durable table in the capacity model. Run source lint before generation, compare the generated migration to tested source, and verify clean migration-only replay, fingerprint, ACL/access audit and affected payment/Looks paths. Check 360 px and desktop on camp, Arena, replay and both Showoff entry points. Add public Wiki guidance when the feature ships.

## Player text for review

The mockup marks new product copy. Its demo controls and fixtures have separate markings. Reuse established labels and payment states where they already fit.

| Surface | Proposed new text |
| --- | --- |
| Shop | `Skins` · `Looks only. No combat bonuses.` · `Preview` · `View in Looks` · `PayPal is still checking this payment. Your skin arrives when PayPal confirms it.` |
| Looks | `Skin` · `Normal look` |
| Gladiator card | `Show gear` (NEW, pressed-state viewer toggle) |
| Refund fallback | `Skin refunded. Your normal look is back.` |
| Accessible names | `Preview {skin name}` · `Buy {skin name} for $2.99` · `Skin` (group label) |
| Catalog and Showoff | The three skin names, their short shop descriptions above, and `$2.99` per skin in the existing price template. Reuse the ownership, checkout and Showoff Looks-line patterns. Remove the old future-skins teaser. |

## Avi’s decisions on 2026-11-25

1. Approved all three mockup skins, their copy and the one-time $2.99 USD price for each in the Supporter shop. Equip under Looks.
2. “skins shows over gear, a toggle to see gear can be showen in the gladiator card”. The toggle defaults to the skin and remembers the viewer’s preference on the device.
3. Use the current owned skin when a replay opens. It covers recorded gear and stays fixed for that playback.
4. Seek lasting wear rights for buyers after licensed crossover events end. Record this for future partners.

## Superseded choices

- Superseded 2026-11-25: Avi chose $2.99 USD account-bound original skins in the 2.0 Supporter shop. Earlier proposals used Renown or deferred the entire skin system beyond the initial paid catalog.
- Superseded 2026-11-25: Avi chose original anime-style designs for launch and licensed partner crossovers later. A partner’s art or identity requires the approved license and the crossover slot.
