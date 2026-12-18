# Weapon Skins and Dyes (2.0.4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players buy, wear and preview the 12 permanent weapon skins and the 11 thirty-day dye colors (single, renown or three-color pack), sold in the Supporter shop and given by codes, drawn on every screen and gone from every screen when a dye ends.

**Architecture:** Weapon skins are permanent paid items in the existing `entitlements` record under the new `weapon-skin:` prefix. Dyes get their own records: `public.dye_stock` (one row per unused, used or revoked unit) and `public.dye_colors` (a running color's end, per account). `set-looks` stores the worn skin, dyes and the two eyes on the gladiator. The public look carries each dye's end time. The client resolves layers in pure functions, repaints dyed frames with the handoff's palette swap into cached generated images (Phaser canvas textures, DOM data URLs), and stops drawing a dye at its end.

**Tech Stack:** Next.js 16.4.6, React 19.3, Phaser 4.2.1, Supabase Postgres (CLI 2.120.0, local stack), Deno Edge function `game-command`, Vitest 5.0.3, Playwright 1.64.

**Spec:** `docs/superpowers/specs/2026-12-17-skins-and-dyes-build-design.md` (binding). Also read `docs/superpowers/specs/2026-12-15-skins-and-dyes-design.md` (what players get) and, after Task 1, `docs/superpowers/specs/2026-12-16-skins-art-handoff.md` plus `assets/source/tools/skin-review.mjs` (the working draw order and palette swap).

## Global Constraints

- Scope: weapon skins and dyes only. Pet coats and the winged cat are the next build: their manifest data merges in Task 1 but no task reads it. Out of scope: permanent colors for full-body skins, 2.1 pets' coats.
- Cosmetics change looks only. Never change stats, hands, attack timing, combat silhouettes, hit areas or outcomes. "Two-handed weapons still hide the shield."
- Do not touch how today's full-body skins, Banner, pets or bag slots are bought.
- Weapon skins: `weapon-skin:<theme>-<kind>`, themes `firebird|frostglass|wildthorn`, kinds `sword|axe|spear|bow`. 249 cents, one each, no renown price. Names: Firebird Sunflare/Firewing/Phoenix Pike/Ember Arc; Frostglass Ice Shard/Frostbite/Prism Lance/Northlight; Wildthorn Briar Blade/Oakheart/Thornspire/Ivy Arc (sword/axe/spear/bow).
- Dyes: `dye:<color>`, 99 cents or 200 renown. The 11 colors in manifest order: bronze, silver, white, black, blue, platinum, gold, crimson, jade, violet, emerald.
- Packs: `dye-pack:<id>`, 199 cents, no renown price. Metals = Bronze, Silver, Gold. Royal = Platinum, Crimson, Violet. Nature = Jade, Emerald, Blue. Night and day = Black, White, Silver.
- A paid dye order may repeat and adds 1 or 3 unused units to the dye stock. The renown dye is its own command (`buy-dye`), like buying bag slots.
- Use (`use-dye`): if that color is running, its end moves 30 days later. Otherwise it starts now and ends 30 days later (2,592,000,000 ms). "Now" is server time from `private.planning_now_ms()` (clock_timestamp), sampled after every lock. A started dye keeps counting down while not worn. A color counts as running only while `ends_at_ms > now`.
- One running color covers armor and weapon: it can be worn on either or both.
- Codes can give a weapon skin, one dye or a pack. Code dyes go into the stock unused.
- Refunds: a refunded dye order revokes its units; each refunded used unit takes its 30 days back off the color, never below now (so a color with only that unit ends now, and days other units added stay). A refunded weapon skin comes off the gladiator.
- `set-looks` gains `weaponSkin`, `armorDye`, `weaponDye`, `showWeapon`, `showShield` and keeps today's daily change limit (`private.charge_free_change`).
- A weapon skin draws only while the equipped weapon is its kind, and it keeps its own palette. The weapon dye colors only the regular weapon. The armor dye colors the worn headpiece, body, boots and shield.
- Eyes (weapon, shield) apply only over a full-body skin. Everyone sees the eyes' choice: camp, profiles, Showoff and replays.
- The public look carries each worn dye's `endsAtMs`, and every screen stops drawing a dye at it. The next look change also clears ended dyes. No clean-up job.
- Dye drawing follows `skin-review.mjs` `applyDye` and `ui/dye-details.json` exactly. A dyed layer gets no tint.
- Supporter shop: Weapon skins and Dyes sections with Codex's icons (`icons` atlas, keys `skin-<theme>-<kind>`, `dye-<id>`, `dye-pack-<id>`). Packs show their three colors.
- Cosmetics: a weapon line (skin, dye, eye), an armor line (dye), a shield line (eye), and the dye stock with Use and days left.
- "Try this look": the approved fitting room (dye hall, camp and expedition backgrounds, Show original, Reset). It spends nothing and changes nothing worn.
- Migrations: the source is `supabase/sql/70-weapon-skins-dyes.sql`, and the migration is M61, generated by `db pull` and completed per AGENTS.md "Generated migration completion". Never edit a committed migration.
- Rollout order (release is not part of this plan): DB, then Edge, then client. Each layer must keep working beside the older next layer. SQL70 keeps `supporter_shop_v2` output parseable by the live 2.0.3 client. The Edge keeps accepting 2.0.3 commands.
- Tests: run `npm run test:db` only while nothing else builds, browses or edits in this worktree, and with Edge settled (AGENTS.md gate rule). Browser cases that open `?mode=fixture` or use the camp harness skip when `process.env.PLAYWRIGHT_STATIC === 'true'`.
- Commits: one or more per task on `claude/2.0`, each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No push.
- Player copy: plain words, no emojis. Days left use `daysLeftText` from `src/features/supporter/shop-tabs.ts`.

## Review Focus

1. **A dye ends while a screen stays open and no world update arrives** (camp open overnight, a profile left open). The dye must vanish at `endsAtMs`, without a reload. Tests: Task 7 `dyeWait`, Task 8 camp re-look, Task 10 Cosmetics clock.
2. **Two packs that share Silver** (Metals plus Night and day). Silver must show 2 unused. Using both must give 60 days. Refunding one pack must revoke only that order's Silver. Test: Task 3.
3. **Changing weapon after choosing a skin** (sword skin, then an axe, a bow, a two-handed spear). The regular weapon must show with the weapon dye. Going back to the sword must show the skin with no new look change. A two-handed weapon must hide the shield. Test: Task 7.
4. **Pressing Use twice quickly, or a network retry.** Only one unit may be used: the button is disabled while pending, and a retry reuses the same operation id. Tests: Task 3 (server replay), Task 10 (UI).
5. **The exact end moment.** Use at `ends_at_ms == now` must start fresh, not extend. A worn dye with `endsAtMs <= nowMs` must not draw. A set-looks after the end must clear it without spending a change. Tests: Task 3, Task 7.

---

## File map

| Area | Create | Modify |
|---|---|---|
| Shared domain/contracts | `supabase/functions/_shared/domain/weapon-skins.ts`, `.../domain/dyes.ts` | `.../contracts/payments.ts`, `.../contracts/commands.ts`, `.../contracts/reads.ts`, `src/game/assets.ts` (manifest types) |
| Database | `supabase/sql/70-weapon-skins-dyes.sql`, `supabase/migrations/<ts>_weapon_skins_dyes.sql`, `tests/db/weapon-skins-dyes.test.ts` | `tests/db/economy.test.ts`, `tests/db/access-matrix.test.ts`, `tests/performance/capacity-model.ts`, `docs/operations/migrations.md` |
| Edge | none | `.../backend/commands.ts`, `.../backend/database.ts` |
| Client API | none | `src/lib/api/payments.ts`, `src/lib/api/looks.ts`, `src/lib/api/gateway.ts`, `src/lib/api/fixture-gateway.ts` |
| Look resolution | `src/game/dye-looks.ts` | `src/game/actors.ts`, `src/game/gear-looks.ts`, `src/game/replay-looks.ts` |
| Drawing | `src/game/dye-swap.ts`, `src/game/dye-textures.ts`, `src/features/character/dyed-frames.ts`, `src/features/character/useDyeClock.ts` | the five scenes, `battle-stage.ts`, `HomeRoomArt.tsx`, `look-picker.ts`, `ActorPortrait.tsx`, `look-atlas.ts`, `ShowoffCard.tsx` |
| Shop | `src/features/supporter/WeaponSkinsSection.tsx`, `src/features/supporter/DyesSection.tsx` | `shop-tabs.ts`, `SupporterShop.tsx`, `useCheckout.ts`, `supporter-text.ts`, `src/features/game-info/owner-codes.ts` |
| Cosmetics | `src/features/character/dye-stock.ts`, `src/features/character/DyeStock.tsx` | `CosmeticsTab.tsx`, `look-catalog.ts`, `looks.ts`, `useWearLook.ts` |
| Fitting room | `src/features/supporter/fitting-room.ts`, `src/features/supporter/FittingRoom.tsx` | the two new shop sections |
| Browser/docs | `tests/browser/weapon-skins-dyes.spec.ts` | `docs/CHANGELOG.md`, `docs/FEATURES.md`, `docs/ROADMAP.md`, ideas log, `docs/game-info/wiki-2.0.4-pending.md` |

---

### Task 1: Merge the art branch

**Files:**
- Merge: `codex/2.0.3-looks`. It brings 21d98c4e (skins and dyes), 7617b7bc (house), 4bc619cb (menus) and 4957921c, onto `claude/2.0` (head 2ed61b76, merge base 6e972fd0).
- Test: `tests/assets/skins-and-dyes.test.ts`, `pet-coats.test.ts`, `house-skins.test.ts`, `menu-icons.test.ts`, `season-looks.test.ts` (all from the branch)

**Interfaces:**
- Produces: `public/assets/manifest.json` with `actors.gladiator.weaponSkins`, `.dyes`, `.skinEquipment`, top-level `fittingRoom`; `public/assets/ui/dye-details.json` (1,814 frame keys); pets atlas 3584×3584; 42 new `icons` frames.

- [ ] **Step 1: Check the tree is clean for tracked files**

Run: `git -C C:/Avi/Studies/Projects/Cloudiator/design status --short --untracked-files=no`
Expected: no output. This plan file is untracked and does not collide.

- [ ] **Step 2: Merge**

```bash
git -C C:/Avi/Studies/Projects/Cloudiator/design merge --no-ff codex/2.0.3-looks -m "Merge codex/2.0.3-looks: weapon skins, dyes, house and menu art" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
Expected: no conflicts. `git merge-tree --write-tree HEAD codex/2.0.3-looks` exited 0 at 2ed61b76. If HEAD moved and a conflict appears, stop and report it.

- [ ] **Step 3: Verify the generated assets**

Run: `node assets/source/build-assets.mjs --check`
Expected: `assets up to date (73 files)` (the handoff's count). Any other count, or `process.exit(1)`, fails the task.

- [ ] **Step 4: Run the asset tests, the full unit suite and the type check**

Run: `npx vitest run tests/assets` → all pass. Then `npm test` → all pass. Then `npm run typecheck` → exit 0.
`src/game/assets.ts` statically imports `pets.json`, which grows from 17,013 to 761,814 bytes. Record the client bundle size before and after (`npm run build`, the reported first-load JS for `/game`) in the task log for the Task 12 phone memory check.

---

### Task 2: Shared names, prices and types

**Files:**
- Create: `supabase/functions/_shared/domain/weapon-skins.ts`, `supabase/functions/_shared/domain/dyes.ts`
- Modify: `supabase/functions/_shared/contracts/payments.ts` (Sku, names, `isSku`), `.../contracts/commands.ts` (set-looks fields, two commands, result types), `.../contracts/reads.ts` (`DyeOn`, `WornExtras`, `DyeStock`), `src/game/assets.ts` (`AssetManifest` gains the new manifest records)
- Test: `tests/domain/weapon-skins-dyes.test.ts`

**Interfaces:**
- Produces (weapon-skins.ts): `WEAPON_SKIN_THEMES = ['firebird','frostglass','wildthorn'] as const`; `WEAPON_KINDS = ['sword','axe','spear','bow'] as const`; `type WeaponKind`; `type WeaponSkinId = \`${Theme}-${WeaponKind}\``; `type WeaponSkinSku = \`weapon-skin:${WeaponSkinId}\``; `WEAPON_SKINS: Readonly<Record<WeaponSkinId, { name: string; kind: WeaponKind }>>`; `isWeaponSkinId(v: unknown): v is WeaponSkinId`; `isWeaponSkinSku(v: unknown): v is WeaponSkinSku`; `weaponSkinOf(sku: WeaponSkinSku): WeaponSkinId`.
- Produces (dyes.ts): `DYE_IDS` (the 11, manifest order); `type DyeId`; `DYE_NAMES: Record<DyeId, string>`; `DYE_PACK_IDS = ['metals','royal','nature','night-and-day'] as const`; `type DyePackId`; `DYE_PACKS: Record<DyePackId, { name: string; dyes: readonly [DyeId, DyeId, DyeId] }>`; `type DyeSku = \`dye:${DyeId}\``; `type DyePackSku = \`dye-pack:${DyePackId}\``; `isDyeId`, `isDyeSku`, `isDyePackSku`; `dyesOfSku(sku: DyeSku | DyePackSku): readonly DyeId[]`; `DYE_MS = 2_592_000_000`; `DYE_RENOWN = 200`.
- Produces (payments.ts): `Sku` adds `WeaponSkinSku | DyeSku | DyePackSku`. `skuName` returns `'Sunflare sword skin'`, `'Bronze dye'`, `'Metals dye pack'` (PayPal item names use it).
- Produces (commands.ts): set-looks gains `weaponSkin?: WeaponSkinId | null; armorDye?: DyeId | null; weaponDye?: DyeId | null; showWeapon?: boolean; showShield?: boolean`. New `{ kind: 'buy-dye'; color: DyeId }` and `{ kind: 'use-dye'; color: DyeId }`. `BuyDyeCommand`, `UseDyeCommand`. `BuyDyeValue = { color: DyeId; unused: number }`. `UseDyeValue = { color: DyeId; endsAtMs: number; unused: number }`.
- Produces (reads.ts): `DyeOn = { color: DyeId; endsAtMs: number }`. `WornExtras = { weaponSkin?: WeaponSkinId | null; armorDye?: DyeOn | null; weaponDye?: DyeOn | null; showWeapon?: boolean; showShield?: boolean }`. `PaidLooks` and `OwnerLooks` each `& WornExtras`. `DyeStock = { unused: Partial<Record<DyeId, number>>; running: Partial<Record<DyeId, number>> }` (running = endsAtMs). `OwnerLooks` gains `dyes?: DyeStock`. Every new field is optional, so older payloads still type-check.
- Produces (assets.ts): `AssetManifest['actors']['gladiator']` gains `weaponSkins`, `dyes`, `skinEquipment`, typed as the handoff describes. `EyeDepth = 'back' | 'front' | 'hide'`. Top-level `fittingRoom: { atlas: string; hall: string; camp: string; expedition: { atlas: string; byLevel: Record<string, string> } }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('names the 12 weapon skins as the manifest does', () => {
  for (const [id, skin] of Object.entries(manifest.actors.gladiator.weaponSkins.items))
    expect(WEAPON_SKINS[id as WeaponSkinId]).toEqual({ name: skin.name, kind: skin.kind });
  expect(Object.keys(WEAPON_SKINS)).toHaveLength(12);
});
it('lists the 11 dyes and 4 packs as the manifest does', () => {
  expect(DYE_IDS).toEqual(Object.keys(manifest.actors.gladiator.dyes.palettes));
  for (const id of DYE_PACK_IDS) expect(DYE_PACKS[id].dyes).toEqual(manifest.actors.gladiator.dyes.packs[id].dyes);
  expect(DYE_PACKS['night-and-day'].dyes).toEqual(['black', 'white', 'silver']);
});
it('reads the new skus', () => {
  expect(isSku('weapon-skin:frostglass-bow')).toBe(true);
  expect(isSku('weapon-skin:frostglass-shield')).toBe(false);
  expect(isSku('dye:violet') && isSku('dye-pack:royal')).toBe(true);
  expect(isSkinSku('weapon-skin:firebird-sword')).toBe(false); // the full-body prefix stays its own
  expect(dyesOfSku('dye:gold')).toEqual(['gold']);
  expect(dyesOfSku('dye-pack:metals')).toEqual(['bronze', 'silver', 'gold']);
  expect([skuName('weapon-skin:firebird-spear'), skuName('dye:jade'), skuName('dye-pack:night-and-day')])
    .toEqual(['Phoenix Pike spear skin', 'Jade dye', 'Night and day dye pack']);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/domain/weapon-skins-dyes.test.ts`
Expected: FAIL. The modules `@domain/weapon-skins` and `@domain/dyes` cannot be resolved.

- [ ] **Step 3: Implement the two domain modules, the contract additions and the manifest types**

Domain modules: constants only, no runtime manifest import. They are shared with Deno.

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run tests/domain/weapon-skins-dyes.test.ts tests/api tests/backend` → PASS. Then `npm run typecheck` → exit 0. The Deno function check needs no download (AGENTS.md offline rule). A cache miss stops for approval.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared src/game/assets.ts tests/domain/weapon-skins-dyes.test.ts
git commit -m "feat(2.0.4): weapon skin and dye names, prices and contracts" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: SQL70 source — catalog, dye stock, Use, looks, payments, codes, shop read

**Files:**
- Create: `supabase/sql/70-weapon-skins-dyes.sql`, `tests/db/weapon-skins-dyes.test.ts`
- Modify: `tests/db/economy.test.ts` (chain and closer), `tests/db/access-matrix.test.ts`, `tests/performance/capacity-model.ts`

**Interfaces:**
- Consumes: Task 2 `Sku`, `DyeId`, `WeaponSkinId` (the test helpers reserve orders through `createPaymentStore(admin)`).
- Produces (database):
  - `public.dye_stock(id uuid pk default gen_random_uuid(), owner_id uuid not null` with the same reference as `entitlements.owner_id`, `color text not null` (one of the 11), `source text not null in ('paypal','renown','coupon'), order_id uuid null references public.payment_orders(id), redemption_id uuid null references private.coupon_redemptions(id), granted_receipt_id uuid null, granted_at_ms bigint not null, status text not null default 'unused' in ('unused','used','revoked'), used_at_ms bigint, used_receipt_id uuid, revoked_at_ms bigint, revoke_reason text in ('refund','reversal'))`.
    - Checks: paypal ⇔ order_id, coupon ⇔ redemption_id, renown ⇔ granted_receipt_id; revoked ⇔ revoked_at_ms ⇔ revoke_reason; status 'used' ⇒ used_at_ms.
    - Index `(owner_id, color, status, granted_at_ms)`. RLS enabled, no policies, no client grants.
  - `public.dye_colors(owner_id uuid, color text, ends_at_ms bigint not null, primary key (owner_id, color))`. RLS enabled, no policies, no client grants.
  - `public.gladiators` gains `look_weapon_skin text` (null or one of the 12 ids), `look_armor_dye text`, `look_weapon_dye text` (null or one of the 11), and `look_show_weapon`, `look_show_shield boolean not null default false`.
  - `private.guard_dye_stock()`: a BEFORE UPDATE OR DELETE trigger function. Delete raises. Identity and provenance columns are frozen. `status` moves only unused→used, unused→revoked or used→revoked. `used_*` and `revoked_*` are set once.
  - `private.grant_dyes(owner uuid, sku text, source text, order_id uuid, redemption_id uuid, receipt_id uuid, at_ms bigint) returns integer`: rows added, 1 or 3. The pack colors live in a private function `private.dye_pack_colors(sku text) returns text[]`.
  - `public.buy_dye(actor_id uuid, operation_id uuid, input jsonb) returns jsonb` → `{ok,receiptId,value:{color,unused}}`. Refusals: `invalid`, `not-found`, `processing` (+`retryAfterMs` 1000), `insufficient-funds`, `conflict`.
  - `public.use_dye(actor_id uuid, operation_id uuid, input jsonb) returns jsonb` → `{ok,receiptId,value:{color,endsAtMs,unused}}`. Refusals: `invalid`, `not-found`, `conflict`.
  - `public.supporter_shop_v3(actor_id uuid) returns jsonb`.
  - `private.clear_revoked_weapon_skin()`: an AFTER UPDATE trigger function on `entitlements`.
  - Both new public functions: `revoke all … from public,anon,authenticated; grant execute … to service_role`.
  - New wallet ledger reason `'dye'`.

The source has the usual header (purpose, sections, Avi's decisions with dates) and `begin; … commit;`. It has two parts.

**Inside `-- BEGIN SQL70 RESTATEMENTS` / `-- END SQL70 RESTATEMENTS`** go the definitions that older sources in the `reapplyEconomy()` chain would undo. Restate each from its latest file and confirm it with `grep -n "<name>" supabase/sql/*.sql` before copying:
- `private.project_changed_character` (latest: 40). The owner branch becomes `tg_table_name in ('entitlements','dye_colors')`.
- `private.project_character` (56). The public `looks` gains `weaponSkin`, `armorDye`/`weaponDye` as `{color,endsAtMs}` (only when that color's `ends_at_ms > private.planning_now_ms()`, else omitted), `showWeapon` and `showShield`.
- `public.set_looks` (57). See the rules below.
- `public.owner_state` view (68). `looks` gains the extras, `dyes: {unused:{color:n}, running:{color:endsAtMs}}` (running only while `ends_at_ms > now`), and active `weapon-skin:` entitlements in `owned`.
- `public.apply_payment_outcome` (49). For a dye or pack SKU, `granted` also counts `dye_stock` rows of the order. A completed grant calls `private.grant_dyes(account,o.sku,'paypal',o.id,null,null,now_ms)` instead of inserting an entitlement. The refund branch is in Step 3.
- `public.redeem_coupon` (65). A dye or pack code calls `grant_dyes(...,'coupon',null,redemption,null,now_ms)` and is never refused as `owned`. A weapon skin uses the existing entitlement path.
- `public.supporter_shop_v2` (49). It now filters out SKUs that start with `weapon-skin:`, `dye:` or `dye-pack:`, from both catalog and orders.
- Constraint restatements, each in the same block position its latest source uses:
  - `entitlement_products_check` (58): add product types `'weapon-skin'`, `'dye'` and `'dye-pack'`, each pinned to its 12, 11 or 4 SKUs.
  - `paid_catalog_product_check` (41):
    - `weapon-skin:` rows: 249, max 1, renown null.
    - `dye:` rows: 99, max 1, renown 200.
    - `dye-pack:` rows: 199, max 1, renown null.
  - `entitlements_skin_source_check` (61): `weapon-skin:` with the same sources as `skin:`.
- `private.receipted_command_kinds()` (68), last in the block. Add `'buy-dye'` and `'use-dye'` in sorted order.

**Outside the block** (additive; historical replay must not re-run them):
- the tables, columns, indexes and RLS;
- the guard and clear triggers;
- `grant_dyes`, `dye_pack_colors`, `buy_dye`, `use_dye` and `supporter_shop_v3`;
- the `constraint trigger project_dye_colors` on `dye_colors`, created as SQL36 creates the entitlements one;
- `entitlements_no_dye_check check (not (starts_with(sku,'dye:') or starts_with(sku,'dye-pack:')))`;
- the registry and `paid_catalog` rows. Sort 30–41 for the weapon skins (theme then kind, table order), 50–60 for the dyes (manifest order) and 61–64 for the packs (metals, royal, nature, night-and-day). Insert them with the same columns SQL41 uses for skins.

Each CHECK goes after any function it calls.

**`set_looks` rules:**
- The allowed keys add `weaponSkin`, `armorDye`, `weaponDye`, `showWeapon` and `showShield`. At least one look key is required.
- Types: `weaponSkin` and the dyes are null or a known id; the eyes are JSON booleans. Anything else is `invalid`.
- An unowned weapon skin (`private.owns_payment_look(actor_id,'weapon-skin:'||id)` false) is `not-found`. A dye color that is not running is `not-found`.
- An ended stored dye counts as null on both sides of the "unchanged?" comparison. When nothing else changes, clearing it writes the column without `charge_free_change` and without a receipt, and returns `ok` with the value. Any real change calls `charge_free_change` once, as today.
- The returned `value` adds the same extras as `owner_state`.

**`buy_dye`:** follows `buy_bag_slots` (36:1421). The command keys are exactly `color, kind, operationId`, with kind `'buy-dye'`. It uses the same processing check and the catalog `renown_price` of `'dye:'||color`. The available renown is the wallet minus held reservations. It inserts one `dye_stock` row (`source 'renown'`, `granted_receipt_id` = the receipt), writes the receipt, takes `-renown_price` from the wallet and adds a `wallet_ledger` row with reason `'dye'`. It never cancels open PayPal orders: dyes repeat.

**`use_dye`:** the transaction is non-obvious, so here is its core. The receipt replay and validation follow `buy_dye`.

```sql
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  -- operation_receipts replay / conflict, then exact keys color, kind ('use-dye'), operationId, color one of the 11
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select * into unit from public.dye_stock s
    where s.owner_id=actor_id and s.color=c->>'color' and s.status='unused'
    order by s.granted_at_ms, s.id limit 1 for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform 1 from public.dye_colors d where d.owner_id=actor_id and d.color=unit.color for update;
  now_ms := private.planning_now_ms();            -- sampled after every lock (AGENTS.md concurrency rule)
  insert into public.dye_colors as d(owner_id,color,ends_at_ms) values(actor_id,unit.color,now_ms+2592000000)
    on conflict (owner_id,color) do update
      set ends_at_ms = case when d.ends_at_ms > now_ms then d.ends_at_ms+2592000000 else now_ms+2592000000 end
    returning d.ends_at_ms into ends;
  update public.dye_stock set status='used', used_at_ms=now_ms, used_receipt_id=receipt where id=unit.id;
  -- result {color, endsAtMs: ends, unused: remaining unused of that color}; receipt row as buy_bag_slots
```

**Refund branch** (inside `apply_payment_outcome`'s `full-refund`/`reversal` branch, beside the entitlement revoke):

```sql
  with gone as (
    update public.dye_stock s set status='revoked', revoked_at_ms=greatest(now_ms,s.granted_at_ms),
        revoke_reason=case fact_kind when 'full-refund' then 'refund' else 'reversal' end
      where s.order_id=o.id and s.status in ('unused','used')
      returning s.color, s.used_at_ms is not null as was_used)
  update public.dye_colors d set ends_at_ms=greatest(now_ms, d.ends_at_ms - 2592000000*n.used)
    from (select color, count(*) filter (where was_used) as used from gone group by color) n
    where d.owner_id=account and d.color=n.color and n.used>0;
```

This moves a running color back 30 days for each refunded used unit, never below now. A color whose only unit was refunded ends now; time that other units added stays. See open question 1.

- [ ] **Step 1: Write the failing DB tests**

Copy the file-local helpers `fighter`, `setLooks`, `capture`, `buy` and `ownerLooks` from `tests/db/skins.test.ts`. Add `refund(outcome)`, which applies `{...outcome, kind: 'full-refund'}` through `store.apply`. Add `rpc(name, owner, command)` for `buy_dye` and `use_dye`. It builds the operation id and `input: { command }` as `setLooks` does, and returns `data`. Add `grantUnits(owner, color, n)`, which redeems `n` fresh `dye:<color>` codes made as `tests/db/coupons.test.ts` makes them. Add `sleep(ms)` and `waitFor(predicate)`. Use `DAY = 86_400_000` and `DYE_MS = 2_592_000_000`.

```ts
it('sells 12 weapon skins at 249, 11 dyes at 99 or 200 renown and 4 packs at 199')      // paid_catalog rows, sorts 30-41, 50-60, 61-64
it('a completed weapon skin order grants it once and a second order is refused as owned') // store.reserve → { ok:false, code:'owned' }
it('a dye order adds one unused dye, a pack adds its three, and the same dye can be bought again')
  // buy dye:silver, dye-pack:metals, dye-pack:night-and-day → looks.dyes.unused = { silver: 3, bronze: 1, gold: 1, black: 1, white: 1 }
it('buy-dye spends 200 renown for one unused dye and refuses below 200 as insufficient-funds')
  // wallet 250 → ok, renown 50, unused { gold: 1 }; second → insufficient-funds; same operationId again → identical result, renown still 50
it('use-dye starts a color for 30 days and the same color again adds 30 days to its end')
  // first.endsAtMs within [before + DYE_MS, after + DYE_MS]; second.endsAtMs === first.endsAtMs + DYE_MS; unused decrements
it('use-dye at or after the end starts the color fresh from now')
  // set dye_colors.ends_at_ms = planning_now_ms() and, separately, now - DAY → result >= before + DYE_MS (not old end + DYE_MS)
it('use-dye with no unused dye of that color is refused as not-found and a retry returns the first result')
  // same operationId twice after a success → same receiptId, unused dropped by exactly 1
it('use-dye samples time after the color lock: a color that ends during the wait starts fresh')   // lock regression, below
it('set-looks wears an owned weapon skin and one running color on armor and weapon, using one change')
  // { weaponSkin:'firebird-sword', armorDye:'gold', weaponDye:'gold' } → ok; owner looks carry both { color:'gold', endsAtMs }
it('set-looks refuses an unowned weapon skin and a color that is not running as not-found')
it('set-looks refuses a non-boolean eye and an unknown color as invalid')
it('set-looks clears a worn dye that has ended, and clearing it alone does not use a change')
  // end gold (ends_at_ms = now - 1); set-looks { armorDye: null } → ok, no receipt row, free-change count unchanged
it('the public look carries each worn dye with its end time and the eyes for everyone')
  // world_actor_reads.actor->looks and public_profile_reads.profile->looks via anonymous: weaponSkin, armorDye{color,endsAtMs}, showWeapon true
it('the public look drops a dye once it has ended at the next projection')
it('a refunded pack revokes only its own units: shared Silver keeps the other pack's unit')       // Review Focus 2
  // metals + night-and-day; use silver twice (60 days); refund metals → silver end moves back 30 days, unused silver 0, bronze/gold revoked
it('a refunded dye order ends a color now when nothing else extended it')                      // ends_at_ms === now (refund time), not running
it('a refunded weapon skin comes off the gladiator')                                            // look_weapon_skin null, public look weaponSkin null
it('a code gives a weapon skin, one dye or a pack, and its dyes go into the stock unused')
  // create codes as tests/db/coupons.test.ts does; dye-pack:nature code → unused { jade:1, emerald:1, blue:1 }, nothing running
it('supporter_shop_v2 hides the new items and supporter_shop_v3 lists them with their orders')
  // v2 catalog/orders contain no weapon-skin:/dye:/dye-pack: sku even after a dye order; v3 has 27 more catalog rows and the order
it('dye stock rows are never deleted, used once and revoked once')                              // guard raises on delete, used→unused, re-use
it('entitlements never hold a dye')                                                             // direct insert of dye:gold → check violation
it('set-looks changes only look columns')                                                       // gladiator row before/after equal except look_*
```

The lock regression is non-obvious, so here it is:

```ts
it('use-dye samples time after the color lock: a color that ends during the wait starts fresh', async () => {
  const owner = await fighter();
  await grantUnits(owner, 'gold', 1);                                   // via a dye:gold code (coupon path)
  const [{ now }] = await sql`select private.planning_now_ms() as now`;
  await sql`insert into public.dye_colors values(${owner.id}, 'gold', ${Number(now) + 1500})`;   // running for 1.5 s
  let release!: () => void;
  const held = sql.begin(async tx => {
    await tx`select 1 from public.dye_colors where owner_id=${owner.id} and color='gold' for update`;
    await new Promise<void>(resolve => { release = resolve; });
  });
  await waitFor(() => release !== undefined);
  const pending = rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });  // valid lease when it starts, then blocks
  await sleep(2500);                                                     // the color ends while use_dye waits
  const [{ now: releasedAt }] = await sql`select private.planning_now_ms() as now`;
  release(); await held;
  const result = await pending;
  expect(result.ok).toBe(true);
  expect(result.value.endsAtMs).toBeGreaterThanOrEqual(Number(releasedAt) + 2_592_000_000); // not (now + 1500) + DYE_MS
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm run test:db -- tests/db/weapon-skins-dyes.test.ts`
Expected: FAIL. The first case finds 0 rows, and `use_dye` and `dye_stock` do not exist.

- [ ] **Step 3: Write `supabase/sql/70-weapon-skins-dyes.sql` as above and apply it to the local stack**

Confirm the container belongs to this stack: `docker inspect supabase_db_Cloudiator --format '{{index .Config.Labels "com.supabase.cli.project"}}'` → `Cloudiator`. Then apply it:
`Get-Content supabase/sql/70-weapon-skins-dyes.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1`, then `echo $LASTEXITCODE`.
Expected: `COMMIT`, exit code 0.

- [ ] **Step 4: Update the replay chain, the access matrix and the capacity model**

- `tests/db/economy.test.ts` `reapplyEconomy()`: append `[70, 'weapon-skins-dyes']` after `[69, 'level-17-armor']`. Replace the SQL68 closer with SQL70's: same regex, reading `70-weapon-skins-dyes.sql` up to `-- END SQL70 RESTATEMENTS`, and require `'use-dye'`. Extend the doc comment with one line on why.
- `tests/db/access-matrix.test.ts`:
  - `function public.buy_dye(uuid,uuid,jsonb): EXECUTE service_role`, the same line for `public.use_dye` and for `public.supporter_shop_v3(uuid)`;
  - the private functions with no grants;
  - `relation public.dye_stock` and `relation public.dye_colors` with no anon or authenticated privilege.
- `tests/performance/capacity-model.ts` `TABLE_CLASSES`: `'public.dye_stock': { retention: 'player' }, 'public.dye_colors': { retention: 'player' }`.

- [ ] **Step 5: Run the owning and affected DB tests**

Run: `npm run test:db -- tests/db/weapon-skins-dyes.test.ts tests/db/skins.test.ts tests/db/payments.test.ts tests/db/coupons.test.ts tests/db/owner-codes.test.ts tests/db/paid-looks.test.ts tests/db/economy.test.ts tests/db/action-cap.test.ts tests/db/access-matrix.test.ts tests/db/capacity.test.ts tests/db/security-2-payment-provenance.test.ts`
Expected: all PASS. `action-cap` fails until Task 5 adds the Edge kinds. Finish the rest here and leave that one red, noted in the task log.

- [ ] **Step 6: Lint the source-applied schema**

Run: `npx supabase db lint --local --schema public,private --fail-on warning`
Expected: exit 0, no warnings. If the CLI fails writing telemetry with EPERM, set `SUPABASE_TELEMETRY_DISABLED=1` for that process.

- [ ] **Step 7: Commit**

```bash
git add supabase/sql/70-weapon-skins-dyes.sql tests/db tests/performance/capacity-model.ts
git commit -m "feat(2.0.4): SQL70 weapon skins, dye stock, use-dye and looks" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: M61, generated and replayed

**Files:**
- Create: `supabase/migrations/<timestamp>_weapon_skins_dyes.sql` and evidence in `C:/Avi/Studies/Projects/Cloudiator/logs/p206-skins-dyes-20261217/m61/`
- Modify: `tests/db/weapon-skins-dyes.test.ts` (the ships test), `docs/operations/migrations.md` (M61 record above M60's)

**Interfaces:**
- Consumes: Task 3 source (tested).
- Produces: M61 as the 61st migration (`all[60]`).

- [ ] **Step 1: Prepare the evidence folder**

Copy `capture.mjs`, `apply-source.mjs` and `complete-m60.mjs` from `logs/p206-level17-20261217/` into `m61/`. Rename `complete-m60.mjs` to `complete-m61.mjs`, point it at SQL70, and write `sha256sum` hashes of all three before first use (audit-reader provenance rule).

- [ ] **Step 2: Write the failing ships test**

Model it on `tests/db/pve30.test.ts` 'ships M60 generated by db pull…' (line 597): `it('ships M61 generated by db pull and completed from 70-weapon-skins-dyes.sql')`. It asserts:
- `all[60]` ends with `_weapon_skins_dyes.sql`;
- the header names `Supabase CLI 2.120.0`, `db pull weapon_skins_dyes --local --schema public,private --diff-engine pg-delta --yes`, `supabase/sql/70-weapon-skins-dyes.sql` and its SHA-256;
- the body after the header equals `"\nSET local check_function_bodies = off;\n\n"`, then the source between `begin;` and `commit;` verbatim, then `"\nnotify pgrst, 'reload schema';\n"`.

Run: `npm run test:db -- tests/db/weapon-skins-dyes.test.ts -t "ships M61"` → FAIL (no 61st migration).

- [ ] **Step 3: Generate**

1. `npx supabase db reset --local` (a clean M01–M60).
2. Apply SQL70 once with `apply-source.mjs`.
3. Lint as in Task 3 Step 6.
4. `npx supabase db pull weapon_skins_dyes --local --schema public,private --diff-engine pg-delta --yes`.

Expected: a new file `supabase/migrations/<ts>_weapon_skins_dyes.sql`. Keep an untouched copy as `m61/as-generated-<ts>_weapon_skins_dyes.sql`.

- [ ] **Step 4: Complete the draft from the source**

Run `complete-m61.mjs`. It writes the provenance header (the completion list, as M60's header does) and replaces the generated statements with SQL70's statements verbatim. Use a replacement callback, not a replacement string, so `$$` survives (dollar-quote rule). Assert the delimiters are intact. Then diff the generated draft against the source for the AGENTS.md checklist, and note each finding in the header:
- grants and revokes;
- RLS;
- trigger and CHECK order after their functions;
- the constraint trigger;
- the catalog and registry rows;
- any re-emitted unchanged function (its body must match the previous migration's).

- [ ] **Step 5: Replay twice and compare**

For each of two runs:
1. `npx supabase db reset --local`.
2. Capture `scripts/schema-fingerprint.sql`, `scripts/access-audit.sql` and the advisors with `capture.mjs` (`--agent no --output-format json` wherever a script parses CLI JSON).
3. Lint.

Expected:
- Both replay fingerprints are byte-equal to the fingerprint of SQL70 applied on a clean M01–M60.
- History has 61 entries, ending in M61.
- Lint passes.
- Advisors show no WARN or ERROR. Name any INFO beyond M60's 129 (two `rls_enabled_no_policy` are expected) in the record.

- [ ] **Step 6: Populated proof**

On an M60 database seeded by the owning tests (players, a paid skin, a pending order, coupons), run `npx supabase migration up --local`. Expected: M61 applies, and the rows and owner looks read the same as before plus the new keys.

- [ ] **Step 7: Run the DB suite**

With Edge settled and nothing else running: `npm run test:db`. Expected: all pass except `action-cap` (Task 5). Then rerun `npm run test:db -- tests/db/weapon-skins-dyes.test.ts -t "ships M61"` → PASS.

- [ ] **Step 8: Record and commit**

Add "## Weapon skins and dyes (M61, patch 2.0.4), verified locally only" above the M60 record. It holds the generator, the completions, the replay and fingerprint results, lint, advisors, the populated proof, and the release order from Task 12. Use the M60 record's layout.

```bash
git add supabase/migrations tests/db/weapon-skins-dyes.test.ts docs/operations/migrations.md
git commit -m "feat(2.0.4): M61 weapon skins and dyes, generated by db pull and completed from SQL70" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Edge — commands, set-looks fields and the v3 shop read

**Files:**
- Modify: `supabase/functions/_shared/backend/commands.ts` (parse at ~128, `SERVED` at ~235, read router at ~338, dispatch), `supabase/functions/_shared/backend/database.ts` (`supporterShopRead` at ~284, next to `buyBagSlots` at ~594)
- Test: `tests/backend/commands.test.ts`, `tests/backend/payment-commands.test.ts`, `tests/db/action-cap.test.ts` (unchanged; it must now pass)

**Interfaces:**
- Consumes: Task 2 commands and values. Task 3/4 RPCs `buy_dye`, `use_dye`, `supporter_shop_v3`.
- Produces: `Database.buyDye(actor: Actor, command: BuyDyeCommand): Promise<CommandResult<BuyDyeValue>>` and `Database.useDye(actor, command: UseDyeCommand): Promise<CommandResult<UseDyeValue>>`, modelled on `buyBagSlots` (`capped` → `ACTION_LIMIT`, retryable aborts → `processing` 1000 ms, otherwise `throw Error('dye-unavailable')`). Also `Database.supporterShopRead(actor: Actor, version: 2 | 3 = 2)`, which calls `supporter_shop_v3` for 3. The router serves `{ kind: 'read-supporter-shop', version: 3 }` (exactly those keys) with version 3, and the bare read with 2.

- [ ] **Step 1: Write the failing tests**

```ts
it('parses set-looks with a weapon skin, both dyes and both eyes')        // { kind:'set-looks', operationId, weaponSkin:'wildthorn-bow', armorDye:'jade', weaponDye:null, showWeapon:true, showShield:false }
it('refuses set-looks with an unknown dye, a non-boolean eye or a weapon skin of a shield kind') // 400 invalid
it('still parses the 2.0.3 set-looks shape')                               // { banner:'none' } alone
it('parses buy-dye and use-dye with a known color only')                   // color:'teal' → 400 invalid
it('serves read-supporter-shop version 3 from supporter_shop_v3 and the bare read from v2')
it('refuses read-supporter-shop with an unknown version')                  // version: 4 → 400 invalid
it('checkout accepts weapon skin, dye and pack skus and names them for PayPal') // item names 'Sunflare sword skin', 'Bronze dye', 'Metals dye pack'
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/backend/commands.test.ts tests/backend/payment-commands.test.ts`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement the parse, `SERVED` and dispatch, the router and the two database methods**

`set-looks`: the allowed slots become `['banner','pet','skin','weaponSkin','armorDye','weaponDye','showWeapon','showShield']`. Check each with `isWeaponSkinId`, `isDyeId` (or null) and `typeof === 'boolean'`. `buy-dye`/`use-dye`: `shape('color') && oneOf(value.color, DYE_IDS)`. Both kinds are receipted, so `RECEIPTED_KINDS` picks them up from `SERVED`.

- [ ] **Step 4: Run the tests, the type check and the kinds parity**

Run: `npx vitest run tests/backend` → PASS. Then `npm run typecheck` → exit 0. Then `npm run test:db -- tests/db/action-cap.test.ts` → PASS: the Edge and DB receipted kinds agree with `buy-dye` and `use-dye`.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/backend tests/backend
git commit -m "feat(2.0.4): game-command serves buy-dye, use-dye, set-looks extras and the v3 shop read" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Client API — shop v3, look extras, dye stock, commands

**Files:**
- Modify: `src/lib/api/payments.ts` (`parseSupporterShop`, lines 27–52), `src/lib/api/looks.ts` (`publicLooksOf`, `ownerLooksOf`), `src/lib/api/gateway.ts` (command allow-list ~429, `supporterShop` ~482), `src/lib/api/fixture-gateway.ts`
- Test: `tests/api/payments.test.ts`, `tests/api/looks-read.test.ts`, the existing fixture-gateway test file

**Interfaces:**
- Consumes: Task 2 types. Task 5 Edge shapes.
- Produces: `wornExtrasOf(raw: unknown): WornExtras` and `dyeStockOf(raw: unknown): DyeStock | undefined` (exported from `looks.ts`), both tolerant: an unknown id becomes null or is dropped, and a bad `endsAtMs` drops that dye. `gateway.supporterShop()` posts the v3 read. On a 400 `invalid` with exactly two keys it posts the bare read, and keeps the existing direct fallback after that. The gateway command allow-list adds `'buy-dye'` and `'use-dye'`. The fixture gateway answers both and the set-looks extras from an in-memory stock: 2 gold, 1 silver.

- [ ] **Step 1: Pin rollout safety on the current code first**

Add `it('the 2.0.3 look parsers ignore the new look keys')`: `ownerLooksOf` and `publicLooksOf` get a payload with `weaponSkin`, `armorDye`, `dyes` and `owned` containing `'weapon-skin:firebird-sword'`. They must return today's fields unchanged and not throw. Run `npx vitest run tests/api/looks-read.test.ts` → PASS before any change. This proves the live client survives the DB-first rollout. If it fails, stop and report: SQL70 would then need to hide those keys too.

- [ ] **Step 2: Write the failing tests**

```ts
it('parses the v3 catalog with weapon skins, dyes with a renown price and packs')  // dye:gold renown 200 accepted
it('still refuses a renown price on a weapon skin or a pack')                     // → GatewayReadError('unavailable')
it('reads the worn weapon skin, dyes with end times and eyes')
it('drops an unknown dye color and keeps the rest')
it('reads the dye stock: unused counts and running ends')
it('falls back to the bare shop read when the handler refuses version 3')
```

- [ ] **Step 3: Run them to see them fail, then implement**

Run: `npx vitest run tests/api` → FAIL on the new cases. In `parseSupporterShop`, a non-legacy row must have `max_per_account === 1`, and its `renown_price` must be null, except a `dye:` row, which may carry a positive integer.

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run tests/api tests/features` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api tests/api
git commit -m "feat(2.0.4): client reads the v3 shop, look extras and the dye stock" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Which layers draw — weapon skins, dye boots, eyes, dyes and expiry

**Files:**
- Create: `src/game/dye-looks.ts`
- Modify: `src/game/actors.ts` (`layersFor` ~180, `sleepLayersFor` ~226, `SLEEP_HIDDEN_LAYERS`, `lookFor` ~291, `planActorRoutine` ~302, `ActorRoutine`, `LayoutOptions`), `src/game/gear-looks.ts` (`layerAtlas`, `actorAtlasKeys`), `src/game/replay-looks.ts`
- Test: `tests/domain/dye-looks.test.ts`, `tests/domain/scene-layout.test.ts`, `tests/domain/gear-looks.test.ts`, `tests/domain/battle-replay-looks.test.ts`

**Interfaces:**
- Consumes: Task 2 `WornExtras`, `WeaponSkinId`, `DyeId`, manifest types.
- Produces (dye-looks.ts):
  - `type ActiveExtras = { weaponSkin: WeaponSkinId | null; armorDye: DyeId | null; weaponDye: DyeId | null; showWeapon: boolean; showShield: boolean }` and `NO_EXTRAS`.
  - `activeExtras(looks: WornExtras | undefined, nowMs: number): ActiveExtras`. It drops a dye with `endsAtMs <= nowMs`.
  - `nextDyeEndMs(looks: readonly (WornExtras | undefined)[], nowMs: number): number | null`: the earliest future end.
  - `DYE_RECHECK_MS = 3_600_000`.
  - `dyeWait(nextEndMs: number | null, nowMs: number): number | null` = `min(nextEndMs - nowMs, DYE_RECHECK_MS)`, so a 30-day timeout never overflows `setTimeout`.
- Produces (actors.ts):
  - `layersFor(silhouettes, appearance = null, skin?, extras: ActiveExtras = NO_EXTRAS): string[]`
  - `sleepLayersFor(…, extras = NO_EXTRAS)`
  - `lookFor(appearance, gladiatorId, silhouettes, skin?, manifest?, extras = NO_EXTRAS): Pick<ActorRoutine, 'layers'|'sleepLayers'|'tint'|'dyes'>`
  - `ActorRoutine.dyes: Readonly<Record<string, DyeId>>`, keyed by atlas layer.
  - `atlasLayer(id: string): string` strips a leading `back:` or `front:`.
  - `eyeShownLayers(layers: readonly string[], frame: string): ReadonlySet<string>`. `frame` is `<action>/<se|ne>/<i>`.
  - `layerTintKey(id: string, dyes: Readonly<Record<string, DyeId>>): 'skin' | 'cloth' | 'hair' | null`. It returns null for a dyed layer, `'skin'` for `grip-*`, otherwise the manifest layer's tint.
  - `planActorRoutine(actor, slotIndex, manifest?, nowMs = Date.now())`.
  - `LayoutOptions.nowMs?: number`.
- Produces (gear-looks.ts): `layerAtlas(id, manifest)` resolves `atlasLayer(id)`. A layer named by `weaponSkins.items[].layer`, `skinEquipment` (`replacements`, `grips`, `sleeves`, `armed`) or `dyes.boots.templates` maps to `'pets'`, cached per manifest. `actorAtlasKeys` adds `'pets'`.
- Produces (replay-looks.ts): `ReplayLook = { appearance; skin; extras?: WornExtras }`.

Rules (from the handoff and `skin-review.mjs`):
- **No full-body skin:** the equipped weapon layer (generic `weapon-<kind>`, or a tier record of that kind) becomes `skin-<theme>-<kind>` when `extras.weaponSkin`'s kind equals the equipped kind. Hands and the shield rule still come from the equipment.
- **Dye boots:** with an armor dye, generic `light-boots`/`heavy-boots` and no tier feet, `dye-boots-light`/`dye-boots-heavy` goes right before `accent` (or before the tier body layer). Add both to `SLEEP_HIDDEN_LAYERS`.
- **`dyes`:** every drawn atlas layer whose `manifest…dyes.layers[layer].target` is `armor` gets `armorDye`, and `weapon` gets `weaponDye`. Skin layers have no entry, so they keep their palette.
- **Full-body skin with eyes:** with `showWeapon` and/or `showShield`, the order is:
  1. `back:` shield, `back:` weapon, `back:` grip;
  2. body, then the costume, or `armed[skin][body]` when the weapon shows;
  3. hair (per `skinHeads`), then the head piece;
  4. `front:` shield, `front:` bow and its grip;
  5. `front:` sleeve (`armed[skin].sleeve` when the belt is used, else `sleeves[skin]`, if any);
  6. `front:` non-bow weapon and its grip;
  7. `held`.

  The weapon is the matching weapon skin, else `replacements[base] ?? base`. A grip follows only a generic weapon (`grips[base]`). The shield is `replacements[base] ?? base`, and none when two-handed. The sleep look is the plain costume.
- **`eyeShownLayers`:** an unprefixed id always shows. `back:X`/`front:X` shows when `poses[frame][role] === side`, where the role is `bow` for bow layers and `grip-bow`, `shield` for shield layers, else `weapon`. A `front:` sleeve shows when a front shield or front bow shows on that frame.

- [ ] **Step 1: Write the failing tests**

```ts
it('a sword skin replaces a sword, regular or tier, and nothing else')            // ['sword'] + firebird-sword → has 'skin-firebird-sword', not 'weapon-sword'
it('switching to an axe shows the regular axe with the weapon dye, and back to the sword shows the skin') // Review Focus 3
it('a two-handed weapon still hides the shield with a skin or eyes')            // 'frostglass-spear' + shield silhouette → no shield layer
it('the weapon dye never colors a weapon skin')                                  // dyes['skin-firebird-sword'] undefined
it('the armor dye colors head, body, boots and shield, and adds dye boots over generic boots') // heavy-armor+heavy-boots+helmet+round-shield, gold
it('a dyed layer takes no tint and a grip takes the skin tint')
it('a full-body skin draws no gear without eyes')                                // unchanged from today
it('eyes put the weapon and shield over a full-body skin in the handoff order')   // yule-night-watch + showWeapon → belt + belt sleeve
it('eyeShownLayers follows the pose table: weights/se/0 back, idle/ne/0 weapon front with bow back, sleep hides both')
it('a dye stops at its end: endsAtMs equal to now is ended')                     // Review Focus 5
it('dyeWait caps a 30-day wait at an hour')                                      // dyeWait(now + 2_592_000_000, now) === 3_600_000
it('nextDyeEndMs picks the earliest future end across actors')
it('pets-atlas layers resolve to the pets atlas, prefixed or not')               // layerAtlas('front:costume-weapon-bow') === 'pets'
it('replay looks carry extras to the stage')
it('cosmetics never change silhouettes, hands or the build')                     // layersFor input untouched; planActorRoutine silhouettes equal
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/domain/dye-looks.test.ts tests/domain/scene-layout.test.ts tests/domain/gear-looks.test.ts tests/domain/battle-replay-looks.test.ts`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement as specified above**

- [ ] **Step 4: Run the domain tests and the full unit suite**

Run: `npx vitest run tests/domain` → PASS. Then `npm test` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/game/dye-looks.ts src/game/actors.ts src/game/gear-looks.ts src/game/replay-looks.ts tests/domain
git commit -m "feat(2.0.4): resolve weapon skins, dye boots, eyes and dye expiry into layers" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Palette swap and generated images on every screen

**Files:**
- Create: `src/game/dye-swap.ts`, `src/game/dye-textures.ts`, `src/features/character/dyed-frames.ts`, `src/features/character/useDyeClock.ts`
- Modify: `src/game/camp-scene.ts` (`playerSprites` ~690, `restyle`, `syncLayers`, `updateFrames` ~1505, `lookKey` ~314, debug state), `src/game/expedition-scene.ts`, `src/game/trip-camp-scene.ts`, `src/game/dungeon-scene.ts`, `src/game/battle-stage.ts` / `battle-scene.ts`, `src/features/homes/HomeRoomArt.tsx`, `src/features/character/look-picker.ts`, `ActorPortrait.tsx`, `look-atlas.ts` (`IMPORTS` adds `pets`), `src/features/showoff/ShowoffCard.tsx` (portrait at ~28)
- Test: `tests/domain/dye-swap.test.ts`, `tests/domain/dye-textures.test.ts`, the existing look-picker and battle-stage tests

**Interfaces:**
- Consumes: Task 7 `ActorRoutine.dyes`, `atlasLayer`, `eyeShownLayers`, `layerTintKey`, `activeExtras`, `nextDyeEndMs`, `dyeWait`.
- Produces:
  - `type DyeTables = AssetManifest['actors']['gladiator']['dyes']`.
  - `type DyeDetails = Record<string, Record<string, number[]>>`.
  - `applyDye(px: Uint8ClampedArray, frameName: string, color: DyeId, tables: DyeTables, details: DyeDetails): void`: one 64×64 RGBA crop, unflipped.
  - `loadDyeDetails(assetBase: string): Promise<DyeDetails>`: memoized, fetches `assetBase + tables.details`.
  - `acquireDyedTexture(scene: Phaser.Scene, atlasKey: string, layer: string, color: DyeId, tables, details): string` returns `dye:${layer}:${color}`. It builds the texture on first use: a canvas texture holding all of the layer's frames (71, untrimmed 64×64), repainted, with every frame added under its atlas name and the source frame's pivot.
  - `releaseDyedTexture(scene: Phaser.Scene, key: string): void` removes the texture when its count reaches 0.
  - `dyedTextureCount(game: Phaser.Game): number`.
  - `dyedFrameUrl(imageUrl: string, frame: { x: number; y: number; w: number; h: number }, frameName: string, color: DyeId, tables, details): Promise<string>`: an LRU of 512 data URLs.
  - `useDyeClock(looks: readonly (WornExtras | undefined)[]): number` returns `nowMs` and re-renders after `dyeWait(...)`.
  - The camp debug actor gains `dyes: Record<string, DyeId>`. The debug hook gains `dyeTextureCount(): number`.

The palette swap is a port of `skin-review.mjs` `applyDye`. Keep it verbatim in behaviour:

```ts
const hex = (r: number, g: number, b: number) => '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
const rgbOf = (value: string) => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
export function applyDye(px: Uint8ClampedArray, frameName: string, color: DyeId, tables: DyeTables, details: DyeDetails): void {
  const layer = tables.layers[frameName.split('/')[0]];
  if (!layer) return;
  const roles: string[] = [];
  for (const [role, offsets] of Object.entries(details[frameName] ?? {})) for (const offset of offsets) roles[offset] = role;
  const palette = tables.palettes[color].colors;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3]) {
    const role = roles[i / 4] ?? layer.colors[hex(px[i], px[i + 1], px[i + 2])];
    if (role && role !== 'keep') { const [r, g, b] = rgbOf(palette[role]); px[i] = r; px[i + 1] = g; px[i + 2] = b; }
  }
}
```

Texture build (one per layer and color, per Phaser game). Cell `i` sits at `(i % 9) * 64, floor(i / 9) * 64`.
1. `drawImage` the source frame (`texture.get(name).cutX/cutY`) into its cell.
2. `getImageData` the cell, run `applyDye`, then `putImageData`.
3. `canvasTexture.add(name, 0, x, y, 64, 64)` and copy the source frame's `customPivot`/`pivotX`/`pivotY`.
4. `refresh()` once at the end.

Sprites with a dyed layer use that key instead of `layerAtlas(...)`. Tint comes from `layerTintKey`. Visibility on every frame change is `shownLayers(look, action) ∩ eyeShownLayers(look.layers, frameSuffix)`. `lookKey` adds the sorted `dyes` entries, so a dye change restyles the actor. Each scene schedules one re-plan at `dyeWait(nextDyeEndMs(visible looks, now), now)` and reschedules after each restyle. The camp, trip camp, expedition and dungeon scenes preload `dye-details` only when a visible look has a running dye.

DOM:
- `look-picker` `actorLayers`/`layerStyle` and `ActorPortrait` use `dyedFrameUrl` for a dyed layer. They draw that layer only once its URL resolves, so there is no undyed flash, and skip multiply tint for it.
- `HomeRoomArt` calls `applyDye` on its canvas crop before tinting.
- Portraits, Showoff and replays pass `activeExtras(looks, useDyeClock([looks]))`.

- [ ] **Step 1: Write the failing tests**

```ts
it('applyDye repaints the frame the review sheet does')
  // decode the atlas pages with decodePng from assets/source/tools/png.mjs (as tests/assets/gear.test.ts does), crop
  // 'armor-heavy/idle/se/0' (gladiators) and 'gear-slatewater-axe/idle/se/0' (looks) at their frame rects;
  // expected pixels = the same crop run through skin-review.mjs applyDye (wrap the crop as { data }); byte-equal for gold and black
it('applyDye leaves keep pixels, transparent pixels and a layer with no dye entry unchanged')
it('acquireDyedTexture builds one texture per layer and color, shares it, and removes it at zero') // Phaser headless (as battle-stage tests do) or a stub texture manager
it('a dyed frame keeps the source pivot')
it('portrait layers use a dyed frame URL and no multiply tint for a dyed layer')   // look-picker test
it('the replay stage draws a fighter with dyes until its end')                    // battle-stage test, fake time across endsAtMs
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/domain/dye-swap.test.ts tests/domain/dye-textures.test.ts tests/domain/look-picker.test.ts tests/domain/battle-stage.test.ts`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement the modules, then wire each scene and DOM surface as above**

- [ ] **Step 4: Run the unit suite and the type check**

Run: `npm test` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/game src/features/character src/features/homes src/features/showoff tests/domain
git commit -m "feat(2.0.4): draw weapon skins, eyes and dyes in every scene and portrait" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Supporter shop — Weapon skins and Dyes sections, renown dye, codes

**Files:**
- Create: `src/features/supporter/WeaponSkinsSection.tsx`, `src/features/supporter/DyesSection.tsx`
- Modify: `src/features/supporter/shop-tabs.ts`, `SupporterShop.tsx` (the buy-bag-slots attempt at ~100 is the pattern for buy-dye), `useCheckout.ts` (`cardState`), `supporter-text.ts`, `supporter.module.css`, `src/features/game-info/owner-codes.ts` (`KIND_WORD`)
- Test: `tests/features/supporter-shop-tabs.test.ts`, `tests/features/supporter-text.test.ts`, `tests/features/owner-codes.test.ts`, the existing useCheckout test

**Interfaces:**
- Consumes: Task 6 shop read and gateway, Task 2 names. `AtlasIcon` from `src/features/shops/ShopArt.tsx` with the `icons` frames.
- Produces:
  - `ShopTab` adds `'weapon-skins' | 'dyes'`.
  - `SHOP_TABS` order: Featured, Skins, Weapon skins, Dyes, Pets, Cosmetics, Bag slots, Redeem a code.
  - `tabForSku`: `weapon-skin:` → `'weapon-skins'`, and `dye:`/`dye-pack:` → `'dyes'`.
  - `cardState` never returns `'owned'` for a dye or pack. A completed dye order returns to `'idle'` and shows `dyeAdded`.
  - `dyeRenownConfirm(available: number, name: string): string`.
  - `dyeAdded(names: readonly string[]): string`.
  - The `onTry(target: { weaponSkin?: WeaponSkinId; dye?: DyeId })` prop on both sections opens the Task 11 fitting room. Until then it is a no-op.

Copy (pinned):
- `pendingText`, weapon skin: `'PayPal is still checking this payment. The weapon skin arrives when PayPal confirms it; a message will tell you.'`
- `pendingText`, dye or pack: `'PayPal is still checking this payment. The dyes arrive in your dye stock when PayPal confirms it; a message will tell you.'`
- `dyeRenownConfirm(320, 'Gold')` → `'200 renown from your available renown (320). Gold dye goes to your dye stock; press Use in My gladiator › Cosmetics.'`
- `dyeAdded(['Bronze','Silver','Gold'])` → `'Added to your dye stock: Bronze, Silver, Gold.'`
- `couponSuccess` for a dye or pack → `` `Coupon redeemed: ${name}. It is in your dye stock: press Use in My gladiator › Cosmetics.` ``. For a weapon skin: the existing `Choose it in My gladiator ›` line.
- `KIND_WORD`: `'Weapon skin'`, `'Dye'`, `'Dye pack'`.

Layout:
- **Weapon skins:** the Collections grid, three theme rows by Sword/Axe/Spear/Bow. Each card has the `skin-<id>` icon, the name, $2.49, Buy or Owned, and Try this look.
- **Dyes:** the Dye chart of 11 swatches with `dye-<id>` icons, each with $0.99 (PayPal) and 200 renown. Below it, four pack cards: the `dye-pack-<id>` icon, the three swatches with names, and $1.99.
- Both use Codex's menu style from 4bc619cb (existing `supporter.module.css` tokens).

- [ ] **Step 1: Write the failing tests**

```ts
it('opens a weapon skin on Weapon skins and a dye or pack on Dyes')
it('lists the pages in order with Weapon skins and Dyes after Skins')
it('a dye card is never owned and returns to idle after a completed order')
it('names the renown dye confirm, the dye pending line and a dye code as pinned')
it('the owner Codes list names weapon skins, dyes and packs')
```

- [ ] **Step 2: Run them to see them fail, then implement**

Run: `npx vitest run tests/features/supporter-shop-tabs.test.ts tests/features/supporter-text.test.ts tests/features/owner-codes.test.ts` → FAIL, then implement.

- [ ] **Step 3: Run the feature tests and the type check**

Run: `npx vitest run tests/features` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 4: Commit**

```bash
git add src/features/supporter src/features/game-info/owner-codes.ts tests/features
git commit -m "feat(2.0.4): Supporter shop Weapon skins and Dyes sections, renown dye and codes" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Cosmetics — weapon, armor and shield lines, dye stock with Use

**Files:**
- Create: `src/features/character/dye-stock.ts`, `src/features/character/DyeStock.tsx`
- Modify: `src/features/character/CosmeticsTab.tsx`, `look-catalog.ts` (`LookKind`, `LooksChoice`), `looks.ts` (`looksFor`, `looksCommand`), `useWearLook.ts` (`wearAttempt`), `CosmeticsTab.module.css`
- Test: `tests/features/cosmetics-tab.test.ts`, `tests/features/look-catalog.test.ts`, `tests/features/wear-look.test.ts`, `tests/features/dye-stock.test.ts`

**Interfaces:**
- Consumes: Task 6 `OwnerLooks` extras and `DyeStock`, the gateway `use-dye`. Task 7/8 `activeExtras` and `useDyeClock`.
- Produces:
  - `LooksChoice` adds the five extras.
  - `dyeStockRows(stock: DyeStock | undefined, nowMs: number): { color: DyeId; name: string; unused: number; left: string | null }[]`. It lists every color with unused units or a running end, in manifest order. `left = daysLeftText(endsAtMs, nowMs)`.
  - `useDyeUse({ send, refresh }): { use(color: DyeId): Promise<void>; pending: DyeId | null; error: string | null }`. It makes one operation id per press, reuses it on a retry after a network failure, and refuses a second press while pending.
  - `wearAttempt` compares the five extras too.

Lines:
- **Weapon:** a skin select (owned weapon skins plus None), a dye select (running colors plus None), and an eye toggle shown only with a full-body skin worn.
- **Armor:** a dye select.
- **Shield:** an eye toggle, only with a full-body skin.
- **Dye stock:** each row shows the swatch, name, "N unused" and the days left, with Use. With nothing in stock: "No dyes yet. Buy one in the Supporter shop." and a link to the Dyes tab.

All look changes go through `saveLooks` (daily limit, existing refusal text).

- [ ] **Step 1: Write the failing tests**

```ts
it('lists the stock with unused counts and days left, in manifest order')      // gold 2 unused + running 13 days → '13 days left'
it('offers only running colors on the weapon and armor lines and one color can be on both')
it('shows the eyes only with a full-body skin worn')
it('Use sends one use-dye per press and is disabled while pending')            // Review Focus 4
it('a retry after a network failure reuses the operation id')
it('a dye that ends while Cosmetics is open drops from the lines at its end')    // fake timers, useDyeClock (Review Focus 1)
it('wearing the same extras again sends nothing')                              // wearAttempt
```

- [ ] **Step 2: Run them to see them fail, then implement**

Run: `npx vitest run tests/features/dye-stock.test.ts tests/features/cosmetics-tab.test.ts tests/features/look-catalog.test.ts tests/features/wear-look.test.ts` → FAIL, then implement.

- [ ] **Step 3: Run the feature tests and the type check**

Run: `npx vitest run tests/features` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 4: Commit**

```bash
git add src/features/character tests/features
git commit -m "feat(2.0.4): Cosmetics weapon, armor and shield lines and the dye stock" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Try this look — the fitting room

**Files:**
- Create: `src/features/supporter/fitting-room.ts`, `src/features/supporter/FittingRoom.tsx`
- Modify: `WeaponSkinsSection.tsx`, `DyesSection.tsx` (wire `onTry`), `supporter.module.css`
- Test: `tests/features/fitting-room.test.ts`

**Interfaces:**
- Consumes: the Task 7 layer functions, the Task 8 portrait drawing (`ActorPortrait`/`look-picker` with extras), `manifest.fittingRoom`.
- Produces:
  - `type FittingState = { weaponKind: WeaponKind; weaponSkin: WeaponSkinId | null; armorDye: DyeId | null; weaponDye: DyeId | null; backdrop: 'hall' | 'camp' | 'expedition'; original: boolean }`.
  - `initialFitting(owner: OwnerState, target?: { weaponSkin?: WeaponSkinId; dye?: DyeId }): FittingState`. The kind is the target skin's kind, else the equipped weapon's kind, else `'sword'`. A target dye fills both dye slots.
  - `fittingReducer(state, action: { type: 'kind'; kind } | { type: 'skin'; id } | { type: 'armor-dye'; color } | { type: 'weapon-dye'; color } | { type: 'backdrop'; backdrop } | { type: 'original'; on: boolean } | { type: 'reset' }): FittingState`. Choosing a skin of another kind switches `weaponKind`.
  - `fittingLook(owner, state): { silhouettes: string[]; skin: null; extras: ActiveExtras }`. It swaps only the weapon silhouette to the chosen kind, keeps the rest of the worn gear, and draws no full-body skin. With `original`, it returns `NO_EXTRAS`.
  - `expeditionBackdrop(level: number, byLevel: Record<string, string>): string`: the highest key at or below the level, else the lowest key (15). It is center-cropped from x=76 on the 320×128 scene.

The room has a kind selector, skin and dye choices (every skin and color, owned or not), the three backdrops, Show original (press and hold, or a toggle) and Reset. It renders the preview only. It never calls the gateway or `saveLooks`.

- [ ] **Step 1: Write the failing tests**

```ts
it('opens on the skin it was asked to try, on that skin\'s weapon kind')
it('Reset returns to the worn look and Show original drops every preview')
it('picks the expedition backdrop for the gladiator level')                    // 14 → slatewater-ford, 22 → ashvault-foundry, 30 → sunbreak-summit
it('trying a look sends no command and changes nothing worn')                   // spy gateway: zero calls; owner looks unchanged after every action
```

- [ ] **Step 2: Run them to see them fail, then implement**

Run: `npx vitest run tests/features/fitting-room.test.ts` → FAIL, then implement.

- [ ] **Step 3: Run the feature tests and the type check**

Run: `npx vitest run tests/features` → PASS. Then `npm run typecheck` → exit 0.

- [ ] **Step 4: Commit**

```bash
git add src/features/supporter tests/features/fitting-room.test.ts
git commit -m "feat(2.0.4): Try this look fitting room" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Browser checks, docs and the release note

**Files:**
- Create: `tests/browser/weapon-skins-dyes.spec.ts`
- Modify: `docs/CHANGELOG.md` (`## 2.0.4 — Next`: move weapon skins and dyes from Planned to Built), `docs/FEATURES.md`, `docs/ROADMAP.md`, `docs/superpowers/specs/2026-10-29-next-patch-ideas.md`, `docs/game-info/future-updates.draft.json`, `docs/game-info/wiki-2.0.4-pending.md`, `docs/operations/migrations.md` (M61 release order)

**Interfaces:**
- Consumes: everything above. Helpers `supporterFlow`/`openShopTab` from `tests/browser/supporter-helpers.ts` and the live-routed reads the existing `skins.spec.ts` uses. The camp debug hook from Task 8.

- [ ] **Step 1: Write the browser cases (desktop and 360 px)**

```ts
test('the shop shows Weapon skins and Dyes with their icons, prices and pack colors')
test('a renown dye goes to the stock and Use shows 30 days left in Cosmetics')
test('a weapon skin and a running color show in camp, on the profile, the Showoff card and a replay')
test('a dye that ends while the camp is open stops drawing without a reload')      // camp harness + clock; skip when PLAYWRIGHT_STATIC
test('a dyed actor that leaves the camp frees its generated textures')             // dyeTextureCount() back to 0
test('trying a look in the fitting room posts no command')                         // route spy on game-command
test('eyes show the weapon and shield over a full-body skin and two hands hide the shield')
```

Cases that use the camp harness or `?mode=fixture` start with `test.skip(process.env.PLAYWRIGHT_STATIC === 'true', …)` in their own describe group.

- [ ] **Step 2: Run them**

Run: `npx playwright test tests/browser/weapon-skins-dyes.spec.ts --config node_modules/.cache/pw-design-tcp.config.mjs --workers 1`
Expected: all pass on desktop and mobile. Then run the affected specs once in production mode, serialized after the isolated build (AGENTS.md fixture rule): the fixture cases skip and the rest pass. Also run `skins.spec.ts`, `paid-looks.spec.ts`, `supporter-shop.spec.ts` and `gear-looks.spec.ts` → pass.

- [ ] **Step 3: Docs**

- **CHANGELOG** (Built), **FEATURES**, **ROADMAP** and the **ideas log** (idea 206): state what shipped in this build and that pet coats plus the winged cat ($3.99, five coats) are the next build. This is the three-place rule. Check that the Future Updates draft still has an entry for the next build's coats and cat. If entry `entry-8bcfd9ed-5000-43de-a959-9c2832006b68` names coats too, plan its split. Keep `entry-17cd9390-…` for 2.1. Keep the draft at no more than 40 entries and 14,000 bytes.
- **`wiki-2.0.4-pending.md`:** the Wiki text for weapon skins, dyes, the dye stock, eyes and Try this look, in player words. It is staged for release.
- **M61 record, "Release order (not executed here)":**
  1. DB: M61 to production with `--db-url`, `--skip-vault`, `--agent no --output-format json`, the dry run gates (`dryRun` true, `upToDate` false, exactly the M61 filename, empty `seeds`/`roles`) and a linked history readback.
  2. Edge, only after M61 is verified in linked history: deploy `game-command`, `payment-checkout`, `payment-webhook` and `payment-reconcile` together (corrected 18 Dec by the final review: the payment functions bundle the shared item list, so a function left on the old bundle refuses the new items at checkout). Then one fake or sandbox checkout `create` for a weapon skin and one for a dye. The [M61 record](../../operations/migrations.md) has the full step.
  3. Client: Pages, with the deployment proof.
  4. At release, remove skins and dyes from the Future Updates entry and publish the Wiki text. Both need Avi's go.
- **Phone memory check:** record the pets atlas (3584×3584, about 51 MB decoded), the bundle growth from Task 1 and the texture count per dyed actor (up to 5 textures of 576×512) as inputs to the phone memory check planned before 2.0.4.

- [ ] **Step 4: Full gate**

Run: `node scripts/verify.mjs --config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4 --results <fresh dir under logs/p206-skins-dyes-20261217/gate> --json <that dir>/gate.json`, with the PC quiet. Recreate the config first if `npm ci` cleared `node_modules/.cache`.
Expected: every stage passes. Rerun infrastructure failures caused by overlapping output, serialized, before reporting them.

- [ ] **Step 5: Commit**

```bash
git add tests/browser/weapon-skins-dyes.spec.ts docs
git commit -m "test(2.0.4): weapon skins and dyes browser checks; docs and M61 release order" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Rulings (Claude, 17 Dec 2026; the spec left these to the builder)

All four are recorded in the spec's Decided section. Each was Claude's call; none changes what players were promised.


1. **Refunding a dye that was used and then extended:** the color moves back 30 days per refunded used unit, never below now. Ending it now would also take days another unit paid for. With a single unit it ends now, as the spec says. Cost if wrong: one SQL branch.
2. **A v3 shop read for the rollout:** the live 2.0.3 client refuses the whole shop on an unknown item or a renown price, so SQL70 hides the new items from `supporter_shop_v2` and the new client reads `supporter_shop_v3`. Required by the spec's anti-goal of not touching today's shop.
3. **One weapon-skin slot:** one worn weapon skin; a sword skin shows the regular weapon while an axe is equipped, and returns with the sword. Cost if wrong: a per-kind map later.
4. **Running colors belong to the account,** like the dye stock (one gladiator per account today).
5. **Phone memory:** `pets.json` (762 KB, statically imported) and up to 5 generated textures per dyed actor go into the phone memory check already planned before 2.0.4.
