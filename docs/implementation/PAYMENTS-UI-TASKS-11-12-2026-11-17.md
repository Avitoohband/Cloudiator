# Payments UI: Tasks 11 and 12

Implemented in `design-f`, branch `codex/2.0-payments`, starting at `934c239`. No commits, installs, network services, database, Docker, other worktrees, dev server or Playwright execution. Approved dog art is consumed unchanged. Security re-review follow-ups are outside this job.

## Files and validation

Task 11:

- `src/features/supporter/{SupporterShop.tsx,useCheckout.ts,supporter-text.ts,supporter.module.css}`: catalog-priced cards, confirmation, same-tab checkout, return/cancel outcomes, bounded read-only confirmation polling, renown and coupon commands with stable retries, preview and pause states.
- `src/features/inventory/{InventoryPanel.tsx,item-presentation.ts}`: Supporter section, bag shortcut, paid icons, optional Forge slot before Supporter.
- `src/features/shell/CampShell.tsx`: consume and clear the return query, account-bound automatic shop opening, Looks shortcut.
- `supabase/functions/_shared/contracts/reads.ts`: additive optional owner/public Looks types shared with Task 12.
- `tests/features/supporter-text.test.ts`, `tests/domain/grid-page.test.ts`, `tests/browser/{supporter-shop.spec.ts,supporter-helpers.ts,live-routes.ts,sections.spec.ts}`.
- Focused gate: **44/44** (17 shop/controller tests plus 27 existing payment data/redirect tests). Task 11's initial full gate passed **3,411/3,411**, before Task 12 and the final maximum/copy regression. Typecheck included all six Edge entry points and five Deno tests.

Task 12:

- `src/features/character/{LooksBlock.tsx,LooksBlock.module.css,looks.ts,CharacterPanel.tsx,WornEquipment.tsx,ProfileCard.tsx}`: owned chips, None/no-op behavior, legacy Arena fallback, public Supporter pill, optional Showoff callback, immediate owner-read revocation.
- `src/features/messages/{receipts.ts,messages.ts,MessagesButton.tsx,MessagesPanel.tsx}`: owner receipts merged by time, distinct refund/reversal text, no unread count or read-message command.
- `src/game/{pets.ts,assets.ts,camp-scene.ts}`: deterministic safe companion pose, shared walk speed, rest/sleep sitting, atlas loading, rendering/culling/depth/mirroring, removal and disposal.
- `src/lib/api/{looks.ts,reads.ts}` and shared `CampShell.tsx`: validate the small Looks projection, refresh owner/world after a choice, load receipts.
- `tests/domain/{pets.test.ts,profile-card.test.ts}`, `tests/features/{paid-looks.test.ts,receipts.test.ts}`, `tests/api/looks-read.test.ts`, `tests/browser/{paid-looks.spec.ts,camp.spec.ts,profile-card.spec.ts,messages.spec.ts}`.
- Focused gate: **59/59**. Combined final focused gate: **103/103** in seven files.

Final full unit gate: **3,433/3,433** in **209 files**. `npm run typecheck` passed TypeScript, all six Edge entry-point checks and **5/5 Deno tests**, with the project's cached-only no-download commands. Results are recorded in `test-results/payments-ui-20261117/{focused-final.log,full-final.log,typecheck-final.log}`. TDD logs retain the missing-module, lifecycle, icon, projection, pill and integration failures before implementation. `git diff --check` passed; HEAD remains `934c239`.

## Copy for Avi

These strings retain `// new: show Avi` in source. Approved mockup copy is unchanged. The pending banner sentence remains verbatim; dog and bag variants name the actual purchase.

| Place | New text |
| --- | --- |
| Paused | PayPal checkout is paused for now. Renown and coupons still work. |
| Create failure | PayPal could not be reached. Nothing was charged. Try again. |
| Preview | Paying is unavailable in this preview. |
| Loading | Loading the Supporter shop… |
| Load failure | The Supporter shop could not be loaded. Try again. |
| Missing return | This payment could not be found for your account. Sign in with the account you used. |
| Review | This payment needs a review. For help, use Send feedback in Messages. |
| Uncertain command/read | This request could not be confirmed. Retry the same request. |
| Renown dialog | Buy +10 bag slots |
| Renown body | 300 renown from your available renown (${n}). Your bag grows from ${c} to ${c + 10} slots. |
| Renown action | Buy for 300 renown |
| Maximum | Bought 3 of 3: your bag has 90 slots. (Other counts follow the approved one-purchase sentence.) |
| Cosmetic coupon | Coupon redeemed: ${name}. Choose it in My gladiator › |
| Legacy coupon response | Coupon redeemed. Your items have been refreshed. |
| Used coupon | You already used this code. |
| Already owned coupon | You already have this, so the code was not used. |
| Coupon limit | Too many tries today. Try again tomorrow. |
| Wrong-code limit (S-2.0-08) | Too many wrong codes today. Try again tomorrow. |
| Owned checkout | You already have this. |
| Checkout limit | Too many checkout attempts today. Try again tomorrow. |
| Signed out | Your session has ended. Sign in again to pay. |
| Pending dog | PayPal is still checking this payment. The camp dog arrives when PayPal confirms it; a message will tell you. |
| Pending slots | PayPal is still checking this payment. The bag slots arrive when PayPal confirms it; a message will tell you. |
| Look revoked | This look is no longer yours. Choose another look. |
| Looks save failure | Your Looks could not be saved. Try again. |
| Receipt tag | Receipt |
| Receipt failure | Receipts could not be loaded. |

Receipt heading: `Receipt: ${name}`. Body:

> You paid ${price} through PayPal on ${date} for the ${name}. Order CL-${first8HexUppercase}. PayPal also emails its own receipt. For help with a payment, use Send feedback in Messages.

Refund heading: `Refund: ${name}`. Body:

> ${price} for the ${name} was refunded on ${date}, so it is no longer yours. Order CL-${first8HexUppercase}.

Reversal heading: `Reversal: ${name}`. Body:

> ${price} for the ${name} was reversed on ${date}, so it is no longer yours. Order CL-${first8HexUppercase}.

## Browser handoff (not executed)

Run desktop and mobile using the existing private development config and intercepted transport; no database or PayPal service is needed. Newly authored cases skip `PLAYWRIGHT_STATIC=true`, as their setup requires development transport or the fixture preview. Check those skips in the later serialized production run. No browser result is claimed here.

Task 11: run `supporter-shop.spec.ts`, `inventory.spec.ts` and `sections.spec.ts`.

- Three circles now; four after Forge integration. Supporter last, with the correct section name, previous label and 3-of-3/4-of-4 footer.
- Routed catalog prices, card stacking at 360px, no sideways scroll, More bag slots shortcut, keyboard reachability, focus containment/restoration and named controls.
- Buy → confirmation → Opening PayPal → intercepted approval in the same tab, with no popup. Capturing return → confirming → Owned/Looks shortcut. Query ends at `/game/`, without provider fields.
- Cancel, pending and failure copy; renown confirmation and insufficient funds; authoritative bag count and maximum; coupon success/invalid/used; paused and preview behavior.
- Failed owner refresh after a renown purchase reuses the operation ID and buys once. The routed fake now replays successful command receipts.

Task 12: run `paid-looks.spec.ts`, `camp.spec.ts`, `profile-card.spec.ts` and `messages.spec.ts`.

- Before/after ownership, Arena fallback until an explicit choice, owned chips only, no command for a no-op, None, the shop links, phone layout/contrast and immediate camp update.
- Refunded dog disappears from Looks and camp after the next owner read. No dog without equipped public Looks. Safe tile, sitting at rest, absent away, correct approved atlas frames and normal/reduced-motion appearance. Inspect following motion, mirroring, depth/occlusion and disposal visually as part of the camp run.
- Own and other profiles show Supporter/icon; None hides the pill; old profiles still use the Arena boolean.
- Receipt and refund sort with announcements, open as plain text with the local reference and order price/date, Back restores focus, no unread dot/badge or read-message RPC.

There are **18 new authored browser cases** across these suites before desktop/mobile expansion. None has been executed in this job.

## Compatibility and remaining contracts

- Forge and Showoff UI are absent at this branch head. The shop renders three sections and accepts a Forge node before Supporter. Looks renders the Showoff action only when the owning UI supplies `openShowoff`.
- A `Placement` has no live walk or occupancy fields. `petPose` accepts additive optional renderer snapshots and returns null when away or no safe neighbour exists. It never changes actor paths, placement, rewards or combat.
- The database tasks still supply `owner.looks` (equipped banner/pet, active owned SKU list, active bag-slot count) and `actor.looks` (only equipped banner/pet). Missing DTOs keep legacy behavior; malformed choices become None. Refund revocation and equipped-choice clearing must agree in the same transaction. A successful coupon should return its SKU for the precise confirmation; older results get the marked fallback.
