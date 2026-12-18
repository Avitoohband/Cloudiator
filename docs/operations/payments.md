# Payments runbook

Use a private database-owner session against the intended project. Confirm the environment before acting and get Avi's explicit
go for hosted writes or live money. Follow the [deployment roles and safety rules](deployment.md#roles-and-safety-rules).
Keep incident notes to order references, statuses, times and corrective actions. Keep raw provider responses, webhook bodies,
buyer details, approval links, request keys and credentials out of incident evidence.

## Checkout and prices

Checkout starts closed. Pausing stops new PayPal orders. Capture, webhook handling, reconciliation and refunds continue
for existing orders. The selected database environment must match Edge `PAYPAL_ENV`. Before switching environments, pause
checkout, settle in-flight orders and review outstanding cases in the old environment. The payment functions only act on
the configured environment. Avi opens live checkout only after the seller checks and release approval.

Keep test payments in the separate sandbox or local project. Before switching to `live` or reopening a restored live
project, keep the game and payment traffic closed and run the owner-only provenance audit:

```sql
select private.live_payment_provenance_violations() as violations;
```

The count must be zero. It covers active PayPal grants without a live order and unresolved fake or Sandbox orders.
Document remediation with Avi before proceeding if the count is positive. Use the correct payment environment to settle
open test orders and the existing audited revocation workflow for test grants. After approval, set `environment = 'live'`
while checkout is paused, configure Edge to match and open checkout using the statements below. SQL53 checks provenance
when switching to `live` and opening checkout, and the restore report checks it for backups configured for live payments.

```sql
select environment, checkout_enabled from public.payment_settings where singleton;

-- Pause checkout in the confirmed project.
update public.payment_settings set checkout_enabled = false
where singleton returning environment, checkout_enabled;

-- Open after approval. Match the confirmed target to the Edge PAYPAL_ENV.
update public.payment_settings set checkout_enabled = true
where singleton and environment = '<confirmed-environment>' returning environment, checkout_enabled;
```

The catalog owns the USD price in cents. For example, an approved change from $2.99 to $3.49 would use the following
comparison against the expected old price. An empty result calls for a readback before any retry. Order snapshots retain
the recorded price and currency for settlement. Seasonal orders awaiting buyer approval are superseded when their
terms differ from the current catalog. New reservations use the current price, so coordinate public price copy with the change.

```sql
update public.paid_catalog set amount_minor = 349
where sku = 'supporter-banner' and currency = 'USD' and amount_minor = 299
returning sku, amount_minor, currency;
```

## Order states

Read `status` for the current state. The order can retain payment or close times from an earlier state. Repeated deliveries
for the same settled event and capture cannot grant twice.

| State | What it means |
|---|---|
| `created` | Cloudiator reserved the order and froze its price. The PayPal order has yet to be attached. |
| `open` | The PayPal order is attached and can be approved or cancelled. |
| `capturing` | A capture has started. Reconcile using the stored PayPal order and stable request key. |
| `pending` | PayPal reported a pending capture. Wait for the provider outcome. |
| `paid` | The verified capture granted one entitlement. |
| `failed` | PayPal declined the attempt. A later confirmed capture can require review. |
| `cancelled` | An unpaid order was closed. A later confirmed capture can require review. |
| `review` | Investigate the PayPal outcome. A previously granted entitlement stays active on a partial refund or dispute. A new payable reservation for the same account, SKU and environment is blocked. |
| `refunded` | PayPal confirmed a full refund. Any active entitlement from that order was revoked. |
| `reversed` | PayPal confirmed a reversal. Any active entitlement from that order was revoked. |

The transition rules below follow the settled implementation, including the ledger's early-refund decision.

| Verified outcome | From | Result |
|---|---|---|
| Completed capture | `created`, `open`, `capturing`, `pending` | `paid` and one grant in the lowest free slot. A refund or reversal tombstone takes precedence and prevents a grant. An existing grant for the order or a full SKU allowance sends it to `review` without a new grant. |
| Completed capture | `cancelled`, `failed` | `review` without a grant, or `refunded` / `reversed` if the capture has a matching tombstone. |
| Completed capture | `paid`, `review`, `refunded`, `reversed` | Unchanged for a matching capture. |
| Pending | `created`, `open`, `capturing` | `pending`. |
| Declined | `open`, `capturing`, `pending` | `failed`. |
| Buyer has yet to approve | `capturing` | `open`. |
| Cancelled | `created`, `open` | `cancelled`. |
| Full refund or reversal | `created`, `open`, `capturing`, `pending`, `paid`, `review` | `refunded` / `reversed`. Record a tombstone and revoke the order's active entitlement, if any. |
| Full refund or reversal | `cancelled`, `failed`, `refunded`, `reversed` | Status stays as it was. Record the tombstone and keep a newly reported capture linked for accounting. |
| Partial refund or dispute | `created`, `open`, `capturing`, `pending`, `paid` | `review`. An existing grant stays active. |
| Partial refund or dispute | `cancelled`, `failed` | Status and grants stay as they were. A verified webhook leaves event metadata for investigation. |
| Mismatch requiring review | `created`, `open`, `capturing`, `pending`, with no entitlement | `review` without a grant. A mismatch on an already granted or other-state order is audit-only. |

Other valid outcomes leave status unchanged. A usable conflict with a verified event ID can leave an audit-only event.
Without an event ID it can stamp `first_conflict_at_ms`. A valid later delivery can still settle an audit-only event.
The settlement function rejects facts that fail its environment, order, capture or price checks.

## Review and incidents

Find open review cases and check the exact order's events and entitlement. Use `environment` to choose the correct PayPal
dashboard. Compare the stored order, invoice reference (the Cloudiator order UUID), capture ID, payee, currency and original
amount with PayPal. Read only the columns needed for the case.

```sql
select o.id, o.sku, o.amount_minor, o.currency, o.environment, o.status, o.updated_at_ms,
       p.provider_order_id, p.capture_id, p.checked_at_ms, p.first_conflict_at_ms,
       e.id as entitlement_id, e.status as entitlement_status
from public.payment_orders o
left join private.payment_provider_orders p on p.order_id = o.id
left join public.entitlements e on e.order_id = o.id
where o.status = 'review' and o.environment = '<confirmed-environment>'
order by o.updated_at_ms, o.id limit 50;

select event_id, event_type, outcome_kind, received_at_ms, audit_at_ms
from private.payment_events
where environment = '<confirmed-environment>' and order_id = '<order-id>'::uuid
order by received_at_ms desc limit 50;
```

Use an order recheck whenever PayPal has new facts. The function queues a request after commit and returns its `pg_net`
request ID. `NULL` means the Vault pair is unconfigured. A queued request or successful HTTP response alone proves neither
a status change nor a refund. Check the reconciler's result counts, then read back the exact order and entitlement. Use the
provider-backed transition and leave the order and entitlement guards enabled.

```sql
select private.recheck_payment_order('<order-id>'::uuid) as request_id;

-- After commit, read the HTTP status and only the reconciler's result fields.
with response as (
  select status_code, timed_out,
         case when status_code = 200 and content is json object then content::jsonb end as result
  from net._http_response where id = <request-id>
)
select status_code, timed_out, result->>'checked' as checked, result->>'changed' as changed,
       result->>'failed' as failed, result->>'cleanupOk' as cleanup_ok
from response;

select o.status, p.capture_id, p.checked_at_ms, e.status as entitlement_status, e.revoke_reason
from public.payment_orders o
left join private.payment_provider_orders p on p.order_id = o.id
left join public.entitlements e on e.order_id = o.id
where o.id = '<order-id>'::uuid and o.environment = '<confirmed-environment>';
```

- **Bag-slot order stuck in `review`.** Check the capture, the order's entitlement and the account's active `bag-slots`
  grants across PayPal, renown and coupons. If PayPal collected an extra charge and the seller approves the refund, refund
  the extra capture in PayPal. If the capture was partially refunded, refund the approved remaining balance and verify that
  PayPal reports a full refund. Recheck the order. A verified full refund or reversal closes the reviewed order and frees
  its checkout block. A partial refund keeps it in review. If the operator cannot verify the charge or the appropriate
  outcome, leave it in review and escalate to Avi. Keep other valid grants in place. A slot taken back lowers capacity by ten
  and existing items stay in the bag. New rows can be added once there is room.
- **Partial refund or dispute on a `cancelled` or `failed` order.** Expect the verified webhook's event metadata and an
  unchanged order, with no grant from that outcome. Check PayPal using the provider order and event IDs if the local
  capture field is empty. Record the PayPal case reference and disposition in the restricted accounting record. Recheck
  after the provider resolves it. A subsequent verified full refund or reversal records and links a tombstone even if
  the terminal status stays the same.
- **Dye orders (2.0.4, M61).** Never move a granted dye order (one with `public.dye_stock` rows) to `cancelled` or `failed`, by
  hand or by script. `cleanup_payment_records` (`supabase/sql/36-payments.sql`) deletes old cancelled and failed orders with a
  not-exists guard for entitlements but none for `dye_stock`, so its delete would hit the `dye_stock.order_id` foreign key and that
  cleanup run would fail. A dye comes back only through a verified full refund or reversal.
- **Seller wins a dispute.** Avi decided on 2026-11-25 to keep these orders in `review`. Record the PayPal case result,
  recheck the capture and verify whether an entitlement is already active. The same-SKU checkout hold stays in place.
  There is no operator “resolve as paid” path.
- **Refunds and chargebacks.** Issue approved refunds in the matching PayPal account and environment. Manage disputes
  and chargebacks in PayPal. Recheck or verify delivery of the relevant webhook. A full refund or reversal revokes the
  affected order's active grant and clears its equipped Supporter Banner or camp dog if present. Partial refunds and open
  disputes can hold the order for review while a prior grant remains active. Revoking a grant in Cloudiator moves no money.
- **Webhook failures.** Check the registered callback and events in the PayPal app, confirm `PAYPAL_WEBHOOK_ID` and
  callback admission, and compare PayPal's delivery status with the Edge response code. Structural/header failures
  give `400`. A missing or incorrect callback credential or signature gives `401`. The shared verified limit gives
  `429`. Retryable verification or reconciliation failures can give `503`.
  After correcting the cause, use PayPal redelivery and recheck the affected order if needed. The sweep is a fallback
  for recent captures. Use actual sandbox events to check signature handling.
- **Stuck `capturing` order.** Look up the PayPal order before retrying anything, then request `recheck_payment_order`.
  The reconciler looks for a matching capture first and retries an approved order with the same capture key. If PayPal
  reports that approval never occurred, the reconciler can restore `open` and close an expired or voided order. If it
  stays stuck, check the cron, Vault/Edge match, reconciler `failed` count and PayPal status. Escalate with the order
  reference and timestamps. Keep the buyer on the original case until it resolves.
- **Duplicate charge.** Confirm that PayPal shows two distinct captures that moved money. Identify the legitimate
  capture and the duplicate, and check any grants by exact order ID. Pause new checkout if more than one order is
  affected or the cause is still active. If both captures appear under a single provider order, escalate the case to
  Avi before refunding. The ledger expects one capture per order. For separate orders, refund the verified duplicate
  in PayPal with Avi's approval, then recheck and confirm that the legitimate grant remains active.
- **Season pass capture after claims close.** Reconciliation sends a newly confirmed capture to `review` with no season grant.
  Compare the season claim deadline, the local order and the verified PayPal capture. Escalate the order to Avi for refund
  approval, then refund the full capture in the matching PayPal environment. Recheck and confirm the order's refunded status
  and absence of a grant. A full refund or reversal of a previously granted pass removes effective ownership of the season's
  paid Looks and clears any equipped paid reward from that pass. Free rewards and claim history remain available.

## Publishing the Winter pass

SQL40 seeds a dormant **Winter pass** with the `season-pass-winter` SKU at 499 USD minor units. After Avi gives the production go
and supplies the UTC start date and the sale end, keep checkout paused and publish the draft using the approved values in place of
the placeholders.

Since M48 and M50 (Patch 2.0.2) the pass has seven rewards: on the free track the Oak banner (7 claimed days) and the Pine banner
(21), and on the cosmetic track the Winter Supporter title (1), the Ember banner (7), the Frostbell Legionary skin (14), the Ember
hound (21) and the Christmas deer (25). Winter Supporter and a Frostbell Legionary claimed from the pass follow the pass like its
other cosmetic rewards: a full refund or a revoked pass takes them off the gladiator and out of the owner read, and a confirmed
repurchase gives them back. A Frostbell Legionary bought in the Supporter shop stays the player's; claiming it from the pass
records the claim and adds no second grant. Play never grants Winter Supporter.

The pass's sale may end before the pass does: `sales_end_at` must be after `starts_at` and at the latest 48 hours before
`ends_at`, and it must be a UTC midnight (`T00:00:00Z`). The database checks the bounds but not the midnight; the client reads each
of the four boundaries only as a UTC midnight and shows any other value as unavailable. Since M53 (Patch 2.0.2) a pass lasts 28
to 92 days (672 to 2,208 hours) and ends at a UTC midnight; claims still end 168 hours after it. The 2.0.2 client accepts that
range; the clients before it accept exactly 28 days. The 2026 Winter pass was published with a start on 2026-12-06, a sale end on
`2027-01-01T00:00:00Z`, an end on 2027-01-03 and claims to 2027-01-10; Avi then chose to extend it (2026-12-08, "Sale to 1 Jan,
run to 31 Jan"), as in [Extending a published Season pass](#extending-a-published-season-pass).

**Publish only after the 2.0.2 client is live.** The 2.0.1 client accepts exactly four rewards and a sale that ends exactly 2
days before the pass, so it shows a published pass with the deer, or with an early sale end, as unavailable. Pushing M48 and M50 is
safe while the pass is a draft: the Season pass read then answers `phase: 'empty'` with no season, which the 2.0.1 client accepts. In
this order, each step with Avi's go:
1. Push M48 and M50 while the pass is a draft (on a published pass their milestone inserts are refused, and publishing needs all
   seven milestones), and deploy `game-command`, whose reward-claim, Looks and wear-title checks read the shared contracts and
   title catalog.
2. Deploy the 2.0.2 client, which must accept seven rewards and a sale end earlier than 2 days before the end, and check that it
   is the live client. It shows a pass with any other reward count as unavailable.
3. Only then publish, as below.

```sql
with launch as (select date '<approved UTC date>'::timestamp at time zone 'UTC' as starts_at,
  timestamptz '<approved UTC sale end, for example 2027-01-01T00:00:00Z>' as sales_end_at)
update private.season_passes pass
set starts_at=launch.starts_at, sales_end_at=launch.sales_end_at,
  ends_at=launch.starts_at+interval '672 hours', claims_end_at=launch.starts_at+interval '840 hours', status='published'
from launch
where pass.access_sku='season-pass-winter' and pass.status='draft'
returning pass.id, pass.access_sku, pass.status, pass.starts_at, pass.sales_end_at, pass.ends_at, pass.claims_end_at;
```

Require one returned row and verify the four UTC boundaries, then confirm the Season pass reads and the separate Daily reward
before enabling checkout through the approved payments procedure. A sale end outside its bounds is refused with 23514
(`season_passes_check`) and nothing changes. Track definitions and reward IDs are fixed once published; the dates can only be
extended, as below.
The ended pass remains readable after grace. Removing that preview is an operator change to `status='hidden'` after `claims_end_at`.
A future pass needs its own approved name, product and unique reward variants.

### Extending a published Season pass

Since M53 (`private.guard_season_pass`) an operator can move a published pass's sale end, end and claims end later, never earlier,
and only while its sale still runs (`now() < sales_end_at`); every other column stays fixed. The new values must still pass
`season_passes_check`: the end at most 92 days after the start and at a UTC midnight, the sale end after the start and at the latest
48 hours before the end, and claims ending 168 hours after the end. Anything else is refused (23514 for the check, P0001 "a published
Season pass can only be extended, while its sale runs" for the guard) and nothing changes. Players keep their claimed days; the
Season pass read shows the new days left, and the client counts the pass's days from its start and end.

**Deploy the 2.0.2 client that accepts 28 to 92 days and push M53 first**: a client before it shows any pass that is not exactly
28 days long as unavailable. For the 2026 Winter pass (Avi, 2026-12-08): on sale through 1 January, the pass through 31 January,
claims through 7 February, so a player who buys on 1 January can still reach the deer at 25 claimed days. With Avi's go, as the
database owner, before `2027-01-01T00:00:00Z`:

```sql
update private.season_passes pass
set sales_end_at=timestamptz '2027-01-02T00:00:00Z', ends_at=timestamptz '2027-02-01T00:00:00Z',
  claims_end_at=timestamptz '2027-02-08T00:00:00Z'
where pass.access_sku='season-pass-winter' and pass.status='published'
returning pass.id, pass.status, pass.starts_at, pass.sales_end_at, pass.ends_at, pass.claims_end_at;
```

Require one returned row with the start unchanged (2026-12-06 00:00 UTC) and the three new boundaries, then read the Season pass in
the game: the days left and "N of 57 days claimed" follow the new end. Update the Wiki's dates in the same release.

### Known limits of the Winter pass and their operator remedies

- **A pass claim of an already bought Frostbell Legionary adds no entitlement.** The unique active index allows one per SKU, so the claim is recorded and nothing is added. If that $2.99 purchase is later refunded, the player loses the skin although the pass claimed it. Remedy: insert the pass entitlement for the existing claim.
- **A pass refunded first leaves an unowned skin entitlement active.** Buying the skin then answers `owned`. Remedy: run `private.revoke_entitlement` on that row.
- **After a pass refund, the public profile may still list `winter-supporter` among held titles.** The row is never deleted. The title can no longer be worn or shown in the owner read.

## Christmas skins each December

Since M49 (Patch 2.0.2) three event skins, the Saturnalia Reveler, the Frostbell Legionary and the Yule Night Watch
(`skin:saturnalia-reveler`, `skin:frostbell-legionary`, `skin:yule-night-watch`), sell at 299 USD minor units, one per account,
only while that year's `christmas-<year>` event is published and on sale: 1 December 00:00 to 1 January 00:00 UTC, 31 days
(2,678,400 s, the longest window `cosmetic_events_window_check` allows). Owners keep them and can wear them all year. M49 ships
`christmas-2026` as an unstaged draft, checkout paused, with the three offers; nothing is on sale until it is published. Each
order is bound to the event it was reserved under (`private.event_offer_for`), so an order from an earlier December settles
against that year's event.

**Never publish a Christmas event while a 2.0.1 client is live:** its event parser rejects the new SKUs. Lantern Vigil and any
other cosmetic event stay outside December: `publish_cosmetic_event` refuses a publication that overlaps another published event,
so one event is on sale at a time. From 2027 on, stage and publish before 1 December: staging needs a start that has not passed, and
publishing one that has not been reached. 2026 is different, as below.

### First year (2026): christmas-2026 opens late

M49's `christmas-2026` draft already has its three offers. Its 1 December start has passed, so `stage_cosmetic_event` would refuse that start
(22023). Follow the plan's Release steps instead, with Avi's go, as the database owner:

1. Before staging, confirm the 2.0.2 client is live, live checkout is open, and Avi has said go.
2. Stage it with a start a few minutes ahead and the end `2027-01-01T00:00:00Z`:
   `select private.stage_cosmetic_event('christmas-2026', date_trunc('minute', now()) + interval '6 minutes', '2027-01-01T00:00:00Z', '<approval>');`
   Round the start: `cosmetic_events_window_check` requires whole milliseconds, so a bare `now() + interval '5 minutes'` is refused
   (23514) with its microseconds. Found on 2026-12-05 in a rolled-back local run before the production step, which then
   used the rounded form (start 14:41:00 UTC).
   Opening late shortens the 2026 sale: it runs from that start
   to 1 January 00:00 UTC, less than 31 days.
3. Publish at once, before the start passes: `select private.publish_cosmetic_event('christmas-2026');` This posts the Messages
   announcement. If the start passes first, the publish is refused (55000); stage again with a later start (the event is still a
   draft), then publish.
4. Unpause its checkout: `select private.set_cosmetic_event_checkout_paused('christmas-2026', false);`
5. Read it back through `crossovers_read` as in step 5 of the yearly steps below: the phase reads `announced`, then `active` at the start.

### Each year from 2027, with Avi's go, as the database owner:

1. Insert the year's draft and copy the three offers from the previous year (for 2026, M49's draft already has them):

   ```sql
   insert into private.cosmetic_events(id,title,preview)
     select 'christmas-<year>',title,preview from private.cosmetic_events where id='christmas-<year-1>'
     returning id,status,checkout_paused;
   insert into private.cosmetic_event_offers(event_id,sku)
     select 'christmas-<year>',sku from private.cosmetic_event_offers where event_id='christmas-<year-1>'
     returning event_id,sku;
   ```

   Require one event row (`draft`, checkout paused, no title rule) and three offers. Offers can be added only to a draft.
2. Stage the window with the approval reference:
   `select private.stage_cosmetic_event('christmas-<year>', '<year>-12-01T00:00:00Z', '<year+1>-01-01T00:00:00Z', '<approval>');`
   A window longer than 31 days is refused with 23514 and nothing changes.
3. Publish before 1 December (from 2027), on Avi's go: `select private.publish_cosmetic_event('christmas-<year>');` posts the Messages
   announcement (title Christmas, the event's preview) and returns its id.
4. Open the event's checkout: `select private.set_cosmetic_event_checkout_paused('christmas-<year>', false);` The global switch
   (`payment_settings.checkout_enabled`) still applies.
5. Read back through `crossovers_read`, as `service_role`: `select public.crossovers_read(null, null, null, null);` must show the
   event `christmas-<year>` with the announcement's `messageId`, title Christmas, `titleId` null and the three offers at 299 USD;
   until 1 December `phase: 'announced'` and `checkoutOpen: false`, from 1 December `phase: 'active'` and `checkoutOpen: true`
   (with the global switch on). After 1 January it reads `'ended'` through its announcement, and a reservation answers `expired`
   until the next year's event starts.

## Coupon operations

### Making a code in the game (Game Info › Codes, patch 2.0.3, M54)

Make codes in the game: open Game Info while signed in as a Game Info editor (`private.game_info_editors`, the same check as
the Feedback tab) and choose **Codes**. Pick the item, the number of uses (1 to 1,000), how many days the code stays valid
(1 to 90) and a note only editors see, then press **Make code**. The code shows once, with **Copy**: copy it straight to the
player or the post it is for. Leaving the tab, closing Game Info or making another code clears it, and the database keeps only
its fingerprint. A Season pass can be picked only while its published pass runs, and its code must end by the pass's end (the
tab shows the date). **Your codes** lists the 50 newest, the tab's and the script's ("made by script"), with their uses, end
date, note and state; **Cancel** on an active code closes it to further redemptions (players who redeemed it keep the item).
The tab makes at most 50 codes a UTC day across all editors, and shows how many it has made today under **Make code**. Claude's Game Info connection cannot make, list or cancel codes.

The script below stays as the fallback, for a code the tab cannot make (more than 1,000 uses or 90 days) or when the tab is
unavailable.

### Making a code by script (fallback)

Run issuance from a private terminal with the intended database owner's `CLOUDIATOR_DB_URL` set as in
[Entering a connection string](runbook.md#entering-a-connection-string). Use `--remote` only for an approved hosted write.
For hosted connections, follow the certificate verification steps in [Connections and TLS](runbook.md#connections-and-tls).

`--sku` takes any item the Supporter shop sells (`public.paid_catalog`): since M53 (Patch 2.0.2) that includes a Season pass
such as `season-pass-winter` and the skins (`skin:<id>`), beside `supporter-banner`, `camp-dog` and `bag-slots`. A Season pass
reward (the banners, the Ember hound, the Christmas deer, Winter Supporter) is not sold, so a code for one is refused with 23503;
those are earned only by claiming days. A pass, a skin, the banner or the dog is one per account: a player who already has it gets
`owned` and the code stays unused. Give a pass code an expiry before the pass ends; a later redemption is no use. `--max-redemptions` is the total
cap (1–100,000), and one account can redeem a code once. `--expires-at-ms` is the UTC expiry in Unix milliseconds. Use a short operator
note (1–200 characters) without a code in it. A distinct note lets you find the coupon's ID later. The following
issues a generated code that expires in seven days:

```powershell
$couponExpiry = [DateTimeOffset]::UtcNow.AddDays(7).ToUnixTimeMilliseconds()
node scripts/issue-coupon.mjs --sku camp-dog --max-redemptions 25 --expires-at-ms $couponExpiry --note 'Event giveaway'
```

The script calls this operator-only SQL with bound parameters. Passing `NULL` generates a code and the query returns it
once. Use the script for issuance so the generated output stays in the private terminal.

```sql
select coupon_id, code from private.create_coupon(
  null::text, 'camp-dog', 25,
  floor(extract(epoch from (clock_timestamp() + interval '7 days')) * 1000)::bigint,
  'Event giveaway'
);
```

Prefer generated codes, which contain 80 random bits. A custom code must have at least 16 randomly generated
alphanumeric characters. Issuance counts characters after removing spaces and hyphens. Enter a custom code at
PowerShell's hidden prompt and pass it over stdin:

```powershell
$couponInput = Read-Host -AsSecureString 'Coupon code'
$couponPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($couponInput)
try {
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($couponPointer) |
        node scripts/issue-coupon.mjs --sku camp-dog --max-redemptions 25 --expires-at-ms $couponExpiry --note 'Event giveaway' --code-stdin
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($couponPointer)
    $couponInput.Dispose()
    Remove-Variable couponInput, couponPointer
}
```

The command prints the canonical code once. Copy the code only to its intended distribution channel. PostgreSQL retains
its SHA-256 digest. The issuer binds input as query parameters and
turns off PostgreSQL parameter logging for its transaction. Use a session without terminal transcription or external audit
or proxy logging that captures parameter values or query results. Enter custom codes through the hidden prompt, outside
SQL editors, command arguments, notes, and saved scripts. Clear the clipboard and remove `Env:CLOUDIATOR_DB_URL` when done.

On failure the script exits `2` with a generic message. If the connection was interrupted around commit, check issuance
metadata before trying again. To find a coupon's ID, query the non-secret note and verify its SKU and creation time:

```sql
select id, sku, note, created_at_ms, expires_at_ms, revoked_at_ms
from private.coupons
where note = 'Event giveaway'
order by created_at_ms desc;
```

A committed code whose output was lost cannot be recovered from its digest. Revoke that coupon by ID and issue a new one if needed.

To close a code to future redemptions, run the following as the database owner with its recorded coupon ID:

```sql
select private.revoke_coupon('<coupon-id>'::uuid);
```

Previously granted entitlements remain active. To revoke a specific grant, use the entitlement ID. This can clear an
equipped look or lower bag capacity. Items already in an over-capacity bag stay there.

```sql
select private.revoke_entitlement('<entitlement-id>'::uuid);
```

Verify the entitlement status and revoke reason against that ID. Use PayPal separately for any approved money refund.

## Reconciliation and webhook budgets

- `cloudiator-payments-reconcile` runs every ten minutes. It calls `private.dispatch_payment_reconcile()`, which dispatches
  nothing until Vault `payment_reconcile_url` and `payment_reconcile_secret` are set. `pg_net` allows 75 seconds. The Edge
  gives order checks a 60-second deadline and still attempts cleanup. Each PayPal request has at most 15 seconds and also
  observes the run deadline. The response exposes `checked`, `changed`, `failed` and `cleanupOk`.
- A scheduled run selects up to 20 orders in the current environment. Unfinished orders become due after ten minutes.
  Oldest eligible checks go first in each group. Up to ten places are reserved for `paid` or `review` captures within
  180 days of the last order status change. Successful sweeps wait a day. A failed or interrupted paid/review sweep
  schedules a ten-minute retry that can cross the cutoff. The retry write has a two-second deadline. Orders skipped
  before checking keep their place. The first scheduled tick each hour can run only the sweep if its oldest capture
  is already at least an hour overdue. A sustained delay calls for checking the backlog, cron and Edge results.
- In Sandbox and live, a request must present the private callback credential before the handler reads its body.
  Structurally valid, supported requests that pass admission reach a per-isolate PayPal verification bucket
  of 30 admissions, with one token returned every two seconds. Exhaustion returns `503` with a retry delay. Only a
  verified signature reaches the shared database budget of 120 verified requests per rolling minute. Exhaustion there
  returns `429` with a retry delay. The independent capture sweep can catch missed refunds and reversals.

### Webhook callback admission

Set `PAYMENT_WEBHOOK_SECRET` for the webhook in Sandbox and live to 32 independently generated random bytes in
lowercase hexadecimal. Use a different value for each deployment environment. Register the private callback as
`https://<project>.supabase.co/functions/v1/payment-webhook?callback=<64-lowercase-hex-characters>` in the matching
PayPal app. Set `PAYPAL_WEBHOOK_ID` to that registration's ID. The callback query has a single exact parameter. PayPal
signature verification still checks the original event against the configured app and webhook before any settlement
work. The loopback fake continues to verify its fixture signatures without a callback credential.

With checkout disabled, submit a disposable callback value through the intended ingress and verify query redaction
in access logs, traces, error reporting and exported telemetry before registering the real credential. If an ingress
surface retains the query, keep hosted activation paused until query redaction is verified. In Sandbox, verify that
PayPal accepts the registered URL and delivers its query unchanged. Use a real completed payment and a refund to verify
signature acceptance and settlement, then resend the same event and check that it creates no additional transition.
Check that traffic without the credential receives `401` while valid deliveries continue settling across instances.
Keep the registered URL and secret values in the restricted operator and PayPal settings. Saved evidence may record
timestamps, delivery status and counts.

For 2.0 verification, use the reviewed migration set through SQL53 and matching Edge sources in the isolated Sandbox
project. Validate and install the callback credential before deploying the webhook. The Task 15 staging script below
pins the historical M01–M42 migration set.

To rotate the callback, add a fresh `PAYMENT_WEBHOOK_SECRET_NEXT` to the webhook's Edge configuration. Then edit the
URL on the existing PayPal webhook registration, preserving its ID. Verify a signed delivery to the new URL and review
any deliveries still retrying. When the new route is confirmed, set `PAYMENT_WEBHOOK_SECRET` to the new value and remove
`PAYMENT_WEBHOOK_SECRET_NEXT`. Confirm the retired URL returns `401`. For the first cutover of an existing registration,
pause checkout, prepare the new secret and callback together, and verify a signed delivery before reopening. Monitor
recent orders and PayPal's retry queue during the change.

## Fake and sandbox environments

Use the Design worktree that serves the local Cloudiator stack. For the fake, `node scripts/make-fake-payment-env.mjs`
copies non-payment Edge settings in memory and writes `.env.edge.fake.local` with fake payment settings. It prints names
only and preserves `.env.edge.local`. Both files are git-ignored. Use the same generated file for the fake server, Edge
and test harness. Regenerating it creates fresh fake credentials, so restart both servers if it changes.

1. Start `node tests/fixtures/fake-paypal.mjs --fake-env` on port 54399 and verify `/health` is reachable from the local
   database container via `host.docker.internal:54399`. For `npm run test:db` alone this step is optional: with the fake
   env selected the runner starts and stops the fake server itself (2026-12-05).
2. Serve Edge with `--env-file .env.edge.fake.local` and use database `payment_settings.environment = 'fake'`.
   In the DB test shell set `$env:CLOUDIATOR_EDGE_ENV = '.env.edge.fake.local'` before `npm run test:db`.
3. With both running, `node scripts/sandbox-purchase.mjs --target fake <case>` runs any harness case end to end with no
   pause: the fake checkout page approves (or cancels), and for `refund-check` the fake refunds the capture in full before
   reconciliation. A pass case publishes the local Winter pass draft for that case and restores the draft afterwards.

### Task 15 Part A — PayPal Sandbox against the local stack

1. Avi enters the sandbox REST app values for `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` and `PAYPAL_MERCHANT_ID`
   into `.env.edge.local` privately and prepares a sandbox personal buyer. Use the Design checkout and its local stack
   with the merged payments migration applied. Stop the fake PayPal server and the existing Edge serve process.
2. Generate `.env.edge.sandbox.local` with `node scripts/make-sandbox-payment-env.mjs <https-return-origin>`, replacing
   `<https-return-origin>` with the exact HTTPS test origin chosen with Avi. The merged payment Edge configuration
   requires HTTPS in sandbox and requires the origin in `GAME_ALLOWED_ORIGINS`. The generator's default HTTP loopback
   is rejected during Edge initialization, before PayPal receives an order. Have Avi add the HTTPS origin to the base
   file's `GAME_ALLOWED_ORIGINS` if needed, then generate the sandbox file. The generator prints setting names only.
3. Serve Edge from Design with `node node_modules/supabase/dist/supabase.js functions serve --env-file .env.edge.sandbox.local`
   using the existing [local runtime guidance](local-runtime.md#managed-windows-cli-and-edge-launch). Verify the Edge
   bind points to Design. Keep Edge on the generated file throughout the cases. Regenerating it creates a new
   `PAYMENT_RECONCILE_SECRET`, so restart Edge if it changes. The placeholder webhook ID suffices for Part A.

Claude runs one command at a time from the Design root in a private terminal with Node 22.19 or later. The harness uses local test Auth
and the real checkout and reconciliation Edge functions, so Avi only needs to sign in on PayPal. The harness temporarily
sets local checkout to sandbox and restores the previous `payment_settings` values on exit. Use Ctrl+C at a pause to
stop a case and let it restore the settings. Each new checkout uses a fresh local account and gladiator. The account
label uses `sandbox-YYYYMMDD-HHMM` in UTC. The gladiator name omits the date/time hyphen to fit the 20-character limit.
`refund-check` targets the existing order by its Cloudiator UUID.

| Claude runs | Avi does at the pause | Expected local result |
| --- | --- | --- |
| `node scripts/sandbox-purchase.mjs buy supporter-banner` | Open the printed approval URL, use the sandbox buyer and approve. When PayPal redirects, return to the terminal and press Enter. | `paid`, one active entitlement |
| `node scripts/sandbox-purchase.mjs buy camp-dog` | Approve in PayPal and press Enter after the redirect. | `paid`, one active entitlement |
| `node scripts/sandbox-purchase.mjs buy bag-slots` | Approve in PayPal and press Enter after the redirect. | `paid`, one active entitlement |
| `node scripts/sandbox-purchase.mjs cancel` | Open the Supporter Banner checkout, choose PayPal's cancel/return option before approval, and press Enter. | `cancelled`, zero entitlements |
| `node scripts/sandbox-purchase.mjs abandon` | Approve the Supporter Banner checkout, close the tab and press Enter. The harness asks reconciliation to capture the approved order. | `paid`, one active entitlement |
| `node scripts/sandbox-purchase.mjs refund-check <orderId>` | Before Claude runs the command, issue a full refund in the sandbox **seller** dashboard for a successful purchase. Match the invoice reference to the printed Cloudiator order UUID and use that UUID as `<orderId>`. | `refunded`, one revoked entitlement and zero active entitlements |

On the buy cases, note whether PayPal shows **Pay with Debit or Credit Card**. Avi can try that option with sandbox
test data when offered. The redirect signals that Avi can return to the terminal. The harness sends the checkout
return action with the local test session. Keep approval URLs and buyer or card details out of saved evidence.

The harness appends each case to `C:\Avi\Studies\Projects\Cloudiator\logs\p20-payments-sandbox-20261125\results.jsonl`
when writable, with fallback to `codex-evidence/payments-sandbox/results.jsonl` in Design. Keep the order UUID for the
refund step and record the guest card option separately.

### Task 15 Part B (staging)

This procedure records the M01–M42 staging exercise. For the 2.0 fixes, use a reviewed Sandbox deployment through
SQL53 and the [current callback checks](#webhook-callback-admission).

Use Avi's free Frankfurt project `zfjmhzhpzmfomedkxbhl` and the same **PayPal Sandbox REST app** as Part A. The isolated
Supabase workdir is `C:\Avi\Studies\Projects\Cloudiator\staging-workdir`. `cloudiator` is production. Never link Design
or use the `claude` worktree for this run. Keep passwords, keys, approval URLs and webhook payloads out of chat and saved
terminal logs.

1. Claude prepares the workspace from Design (`claude/2.0`, `6c33959` or later with the M01–M42 migration set), using
   the installed CLI 2.120.0. Run these in the same PowerShell session and stop if any step fails.

   ```powershell
   $Design = 'C:\Avi\Studies\Projects\Cloudiator\design'
   $Stage = 'C:\Avi\Studies\Projects\Cloudiator\staging-workdir'
   $StageRef = 'zfjmhzhpzmfomedkxbhl'
   $Cli = Join-Path $Design 'node_modules\@supabase\cli-windows-x64\bin\supabase.exe'
   Set-Location -LiteralPath $Design
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\staging\prepare.ps1
   ```

2. Claude runs the printed link command. Avi enters the **staging** database password at the CLI prompt if prompted.
   Leave the password out of the command and environment.

   ```powershell
   & $Cli link --project-ref zfjmhzhpzmfomedkxbhl --workdir $Stage --profile supabase
   ```

3. Verify ingress query redaction as described under [Webhook callback admission](#webhook-callback-admission). Avi opens
   the PayPal Developer Dashboard, switches to **Sandbox**, and opens the Part A REST app. Register
   `https://zfjmhzhpzmfomedkxbhl.supabase.co/functions/v1/payment-webhook?callback=<callback-secret>` with the
   `PAYMENT_WEBHOOK_SECRET` value that the Part A generator saved privately in `.env.edge.sandbox.local`. If the file
   predates callback admission, generate it again before registration. Keep the value out of the terminal and evidence.
   The merged handler accepts these events. Subscribe to the matching entries offered by PayPal for that app.

   - `CHECKOUT.ORDER.APPROVED`
   - `PAYMENT.CAPTURE.COMPLETED`
   - `PAYMENT.CAPTURE.PENDING`
   - `PAYMENT.CAPTURE.DENIED`
   - `PAYMENT.CAPTURE.DECLINED`
   - `PAYMENT.CAPTURE.REFUNDED`
   - `PAYMENT.CAPTURE.REVERSED`
   - `CUSTOMER.DISPUTE.CREATED`

   Avi copies the new webhook ID and enters it privately. Node 22.19 or later is required. The generator reads the
   Part A `.env.edge.sandbox.local` in memory, writes the nine staging settings and prints their names. Supabase
   supplies the hosted URL and keys. Keep the generated file for the reconcile step. Its bearer is fresh on each generation.

   ```powershell
   $WebhookId = Read-Host 'PayPal Sandbox webhook ID'
   node .\scripts\staging\make-staging-secrets.mjs $WebhookId
   Remove-Variable WebhookId
   ```

4. Claude deploys from the linked staging workdir with Docker Desktop running for Edge bundling. The script checks the
   staging link, requires all 42 exact migration filenames and empty seeds and roles in the structured dry run, pushes
   the migrations, sets the Edge secrets, then deploys the four staged functions using `verify_jwt = false` from
   `config.toml`. A non-pristine or partially applied project stops the migration gate. Keep the reconcile Vault URL and
   secret unset so the signed webhook proof runs independently of scheduled reconciliation.

   ```powershell
   Set-Location -LiteralPath $Stage
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Design\scripts\staging\deploy.ps1"
   ```

5. Repeat the query-redaction probe against the deployed webhook. Claude opens checkout on staging when the probe
   passes. Expect one row with `sandbox` and `checkout_enabled: true`. The harness uses
   staging's legacy `anon` and `service_role` API keys and hosted email Auth. It creates its disposable test user
   through Auth Admin, installs its Google test identity through the linked Management API, and creates the test
   gladiator through `game-command`.

   ```powershell
   & $Cli db query --linked --workdir $Stage --project-ref $StageRef --profile supabase --agent no --output-format json "update public.payment_settings set checkout_enabled=true, environment='sandbox' where singleton and environment='fake' and not checkout_enabled returning environment, checkout_enabled"
   Set-Location -LiteralPath $Design
   node .\scripts\sandbox-purchase.mjs --target staging buy supporter-banner
   ```

6. Avi approves the purchase as the sandbox buyer. When redirected to `https://example.com`, leave the harness paused.
   A placeholder or missing page at the return URL is fine.
   In the **staging** Supabase SQL Editor, Claude or Avi runs the following readback with the printed Cloudiator order
   UUID. Wait for `paid`, one active grant and one `completed_events` before pressing Enter. In PayPal Sandbox Webhook
   Events, Avi checks the `PAYMENT.CAPTURE.COMPLETED` delivery to staging returned 2xx, resends **that same event**, and
   checks for another 2xx. Rerun the readback and require the same single completed event and single active grant.
   Press Enter to finish the buy. Use real sandbox deliveries for this check.

   ```sql
   select o.status,
     (select count(*) from public.entitlements e where e.order_id=o.id and e.status='active') as active_grants,
     (select count(*) from public.entitlements e where e.order_id=o.id and e.status='revoked'
        and e.revoke_reason='refund') as refunded_grants,
     (select count(*) from private.payment_events e where e.order_id=o.id and e.environment=o.environment
        and e.event_type='PAYMENT.CAPTURE.COMPLETED' and e.outcome_kind='completed') as completed_events,
     (select count(*) from private.payment_events e where e.order_id=o.id and e.environment=o.environment
        and e.event_type='PAYMENT.CAPTURE.REFUNDED' and e.outcome_kind='full-refund') as refund_events
   from public.payment_orders o
   where o.environment='sandbox' and o.id='<printed Cloudiator order UUID>'::uuid;
   ```

7. Claude runs the remaining purchases and cancellation one at a time. For each buy, Avi approves and presses Enter
   after the redirect. On `cancel`, Avi cancels before approval. Expect `paid` and one active entitlement for each buy,
   and `cancelled` and zero entitlements for the cancellation.

   ```powershell
   node .\scripts\sandbox-purchase.mjs --target staging buy camp-dog
   node .\scripts\sandbox-purchase.mjs --target staging buy bag-slots
   node .\scripts\sandbox-purchase.mjs --target staging cancel
   ```

8. Avi issues a **full refund** in the PayPal Sandbox seller account for the Supporter Banner purchase. Match PayPal's
   invoice reference to its printed Cloudiator order UUID. Require a 2xx `PAYMENT.CAPTURE.REFUNDED` delivery and rerun
   the staging SQL readback **before** invoking reconciliation. Expect `refunded`, zero active grants, one refunded
   grant and one `refund_events`. Then run the refund-check and forged case. The bare callback probe must receive the handler's
   HTTP `401 unauthenticated` response and leave the payment rows unchanged. Wait for outstanding legitimate deliveries to
   settle before taking the before and after snapshots.

   ```powershell
   $OrderId = Read-Host 'Cloudiator order UUID for the refunded Supporter Banner'
   node .\scripts\sandbox-purchase.mjs --target staging refund-check $OrderId
   node .\scripts\sandbox-purchase.mjs --target staging forged-webhook
   ```

9. Claude closes staging checkout and confirms the returned row is `sandbox` with `checkout_enabled: false`. Record
   the sanitized results with Cloudiator order UUIDs and case outcomes. Remove the temporary secrets file when finished.

   ```powershell
   & $Cli db query --linked --workdir $Stage --project-ref $StageRef --profile supabase --agent no --output-format json "update public.payment_settings set checkout_enabled=false where singleton and environment='sandbox' returning environment, checkout_enabled"
   Remove-Item -LiteralPath (Join-Path $Stage '.env.staging.local')
   ```

10. Avi decides whether to retain staging. If deleting, Avi removes this staging URL from the PayPal Sandbox app and
    opens the Supabase dashboard for `zfjmhzhpzmfomedkxbhl`. In that project's **Settings → General**, confirm the ref
    and choose **Delete project**. Leave the project named `cloudiator` alone. After deletion the isolated local workdir
    can be removed.

### 2.0 Sandbox repeat (staging, M47)

Avi approved on 2026-12-03, before live checkout opens: repeat Part B on staging with production's 2.0.1 backend (commit
`7f52bb81`, M01–M47) and also buy the **Winter pass** ($4.99) and one $2.99 skin, **Ashroad Ronin**. Staging is at M42
with `sandbox` and checkout closed. Every command is pinned to `zfjmhzhpzmfomedkxbhl`; nothing touches production.
Stop at any `STOP` line or error: nothing after it ran. Evidence goes to parent `logs/p20-sandbox-repeat-20261203/` and
the harness's `results.jsonl`.

Before starting: Docker Desktop runs, and the DPAPI vault holds `CLOUDIATOR_STAGING_DB_PASSWORD`. The vault's name list
lacks it: with Avi's go Claude adds `'CLOUDIATOR_STAGING_DB_PASSWORD' = 'Supabase DATABASE password of cloudiator-staging'`
to `VaultNames` in `~\.cloudiator\vault.ps1`, then Avi runs `~\.cloudiator\set-one-secret.ps1 -Name CLOUDIATOR_STAGING_DB_PASSWORD`
and pastes the staging database password (reset it in the staging project's database settings if unknown).

Claude runs each step from the Design root in one PowerShell session. **Go** marks a hosted write that needs Avi's go.

```powershell
Set-Location -LiteralPath 'C:\Avi\Studies\Projects\Cloudiator\design'
function Update-Staging { powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\staging\update-2-0.ps1 @args }
function Invoke-Harness { node .\scripts\sandbox-purchase.mjs --target staging @args }
```

| # | Claude runs | Avi | Expected |
|---|---|---|---|
| 1 | `Update-Staging -Mode check` | | Staging link, CLI 2.120.0, backend identical to `7f52bb81`, vault password saved, Docker version. The 25 Nov `.env.staging.local` likely shows `8 of 9`, missing `PAYMENT_WEBHOOK_SECRET`. |
| 2 | `Update-Staging -Mode stage` | | M01–M47 staged from git blobs (added: the five 2.0 files); Edge export `edge-7f52bb81` (85 files, LF, hashes verified). |
| 3 | `Update-Staging -Mode secrets` | | Names only. Expect `MISSING PAYMENT_WEBHOOK_SECRET (payment-webhook)` and `GAME_WORKER_SECRET` as not needed. Any other `MISSING`: stop and ask Avi. |
| 4 | **Go:** `Update-Staging -Mode set-webhook-secret` | Go | Adds a fresh callback secret to `.env.staging.local` if absent and sets only that name: `Set PAYMENT_WEBHOOK_SECRET on zfjmhzhpzmfomedkxbhl (1 name)`. |
| 5 | `Update-Staging -Mode dryrun` | | `OK dry run:` the five files M43–M47; no seeds or roles. |
| 6 | **Go:** `Update-Staging -Mode push` | Go | Dry run again, `OK push:` the same five, `OK linked history: 47 migrations applied, last 20261202165635.` |
| 7 | **Go:** `Update-Staging -Mode deploy` | Go | Eight bundling and deploying lines, then `OK all eight functions are active and were updated by this deploy.` |
| 8 | `Update-Staging -Mode secrets`, then `Update-Staging -Mode webhook-url` | In the PayPal Developer Dashboard (**Sandbox**, the Part A app, **Webhooks**), edit the staging webhook's URL: paste, keep its ID and eight events, save, clear the clipboard. | `OK every setting …`; the address is copied, never shown. |
| 9 | `Invoke-Harness forged-webhook` | | `Bare webhook refused with HTTP 401. Staging payment rows unchanged.` |
| 10 | **Go:** `Update-Staging -Mode publish-pass -StartDate <today, UTC>`, then `-Mode pass-state` | Go | `OK Winter pass published:` start at 00:00 UTC, sales end +26 days, end +28, claims end +35. Permanent on staging. `phase sale`. |
| 11 | **Go:** `Update-Staging -Mode open-checkout` | Go | `Staging checkout open: environment sandbox, checkout_enabled True.` |
| 12 | `Invoke-Harness buy season-pass` | Open the printed URL, approve $4.99 as the Sandbox buyer (or try the guest card). After the redirect to example.com, wait. | While paused, Claude reruns `Invoke-Harness readback <orderId>` until `Order paid (season-pass-winter) … Winter pass access: active.` and `Webhook events: 1 capture-completed`. Avi resends that `PAYMENT.CAPTURE.COMPLETED` in Sandbox Webhook Events (2xx both times); the readback stays the same. Avi presses Enter; the same line repeats. |
| 13 | `Invoke-Harness buy skin ashroad-ronin` | Approve $2.99, press Enter after the redirect. | `Order paid (skin:ashroad-ronin) … Paid orders for this SKU: 1. Skin owned: yes.` |
| 14 | `Invoke-Harness buy supporter-banner`, `buy camp-dog`, `buy bag-slots`, `cancel` | Approve each and press Enter; on `cancel`, cancel on PayPal first. | Each buy: `paid`, `1 active`, `Paid orders for this SKU: 1`. Cancel: `cancelled`, `0 active`. |
| 15 | `Invoke-Harness readback <pass orderId>`, then `Invoke-Harness refund-check <pass orderId>` | First refund the Winter pass in full in the Sandbox **seller** account (invoice = the pass order UUID); its `PAYMENT.CAPTURE.REFUNDED` shows 2xx. | Readback: `refunded`, `Winter pass access: revoked`, `1 full-refund`. Refund check: `Order refunded (season-pass-winter). Entitlements: 0 active, 1 revoked. Paid orders for this SKU: 0. Winter pass access: revoked.` |
| 16 | **Go:** `Update-Staging -Mode close-checkout` | Go | `Staging checkout closed: environment sandbox, checkout_enabled False.` |

Record the order UUIDs and outcomes under the evidence below. The published staging pass stays (it cannot be unpublished).
Keep `.env.staging.local` until Avi decides on staging (Part B step 10); remove it then.

#### Evidence, 2026-12-03 (Sandbox repeat on staging at M47, passed)

Order references only; no keys, tokens or personal data. Logs: parent `logs/p20-sandbox-repeat-20261203/`.

- **Update:** staging went from M42 to M47 (dry run listed exactly the five 2.0 files; linked history 47) and all eight
  functions deployed from `7f52bb81` (ACTIVE, updated by this deploy). `PAYMENT_WEBHOOK_SECRET` was the one missing
  setting and was set. The bare (forged) webhook was refused with 401 and changed nothing.
- **Webhook address:** after Avi's dashboard edit, the Sandbox webhook (…7455) still had no `?callback=` key, so staging
  refused PayPal's notices and the first approved order stayed open. With Avi's yes it was set through the Sandbox API
  (`webhook-fix.mjs`) and read back as matching. Check the address with `webhook-check.mjs` after any dashboard edit.
- **Winter pass** `e4b5f80b-029d-4ad0-9d61-e6a13c597495`: approved by Avi; captured by `payment-reconcile` (the
  harness could not get its Enter while Avi was away from the terminal); paid, one active grant, pass access active, one
  `capture-completed` notice. A Sandbox API resend of that same event (202) left one notice and one grant. A full refund
  (Avi's yes, Sandbox API, `refund-one.mjs`) gave `refunded`, 0 active and 1 revoked grant, access revoked, one
  `full-refund` notice; `refund-check` agreed.
- **Skin** Ashroad Ronin `304bbcdf-d738-4f4e-89ce-5fc996e2416c`: paid, owned. **Supporter Banner**
  `e70a381f-9b0d-4f85-aa3a-c1a0d56158d4`, **camp dog** `81199282-b56b-4752-bfb4-8caea8ba1adc`, **bag slots**
  `1c8ec499-3422-43e4-bd6a-ef3467208f6e`: each paid with one active grant. **Cancel**
  `c04f3dd1-ce81-4fb7-97fb-56cc3b81f376`: cancelled, nothing granted. Enter came from `gate.mjs` (a flag file Claude
  created after each of Avi's approvals).
- Staging checkout closed afterwards (`sandbox`, `checkout_enabled` false); the staging Winter pass stays published.

## Payment secret rotation

- **PayPal client secret.** Avi creates a new secret on the intended PayPal REST app. Avi installs it as
  `PAYPAL_CLIENT_SECRET` with `npx.cmd --offline --no-install supabase secrets set --env-file <private-file> --project-ref <ref>`
  using the private-file handling in the [worker rotation procedure](runbook.md#secret-rotation). Recheck a known
  capture on a fresh Edge instance so it requests a PayPal access token with the new configuration. Confirm a
  successful check before revoking the old secret. Clear temporary files and clipboard after use. Keep the secret
  out of shell arguments, logs and chat.
- **Reconciler bearer.** Rotate Edge `PAYMENT_RECONCILE_SECRET` and Vault `payment_reconcile_secret` together in the
  same approved window. Avi first installs the new value as `PAYMENT_RECONCILE_SECRET_NEXT` on the Edge (at least 32
  characters). Once Edge accepts both, Avi updates the Vault secret to the same new value. Check a dispatch end to end.
  Then set the current Edge name to the new value, confirm dispatch again and remove the `_NEXT` name. A `401` from
  reconcile calls calls for checking whether the two sides match. Keep `payment_reconcile_url` pointing at the intended
  `/functions/v1/payment-reconcile` endpoint. If restoring to a new project, provision both Vault names before relying
  on cron, since the database export excludes Vault secrets. Verify names and request results without printing values.

## Privacy and retention

Cloudiator stores the following payment records. PayPal is a separate controller for the buyer data it collects.
Confirm the privacy notice and operating procedure against Israel's Privacy Protection Law and the GDPR before launch.

| Record | Stored data |
|---|---|
| Order | Owner account UUID, SKU, amount, currency, environment, status and timestamps. The private provider row holds PayPal order and capture IDs, stable request keys, the approval link and check/audit times. |
| Event | Event ID, type, environment, local order reference, outcome kind and receipt/audit times. |
| Entitlement | Owner account UUID, SKU, slot, source, the order or redemption reference where applicable, status, grant/revoke times and revoke reason. |
| Coupon | A SHA-256 digest of the normalized code, SKU, redemption limits/count and timestamps, plus an operator note. Redemptions link the coupon and the owner account. |

Cloudiator never stores or logs the buyer's PayPal payer name, email, address, payer ID or card data from a payment.
Keep coupon plaintext out of records and logs. Retain only the references needed for accounting and incident follow-up.

| Record | Retention |
|---|---|
| Paid/accounting orders and entitlements | Seven-year accounting policy for Avi to confirm with his accountant. Automatic cleanup has no seven-year purge. |
| Payment events | 180 days from receipt. The reconciler's cleanup removes up to 500 older events per pass. |
| Unpaid orders | 90 days from last update for `cancelled` or `failed` rows without an entitlement or linked refund/reversal tombstone. Cleanup removes up to 500 eligible orders per pass. Their private provider rows cascade. |
| Coupon failure budget | Twenty wrong codes per account per game day, using the same boundary as the action cap. Further wrong codes receive `coupon-wrong-code-limit`. Eligible codes still redeem. The next game day's first miss overwrites the stored day and count. |
| `private.payment_reversals` | Keep indefinitely. Each tombstone records environment, capture ID, full-refund or reversal kind and time. It prevents a late completion from granting after that capture was refunded or reversed, even after event cleanup. Partial refunds and disputes do not make tombstones. |

### Account erasure

Avi approved operator-assisted erasure through Auth soft-delete and pseudonymization on 2026-11-25. Keep `NO ACTION`
on the accounting foreign keys. Retain the owner UUID and payment fields needed for accounting without the player's
name. Auth soft-delete is the approved erasure path, with hard deletion out of scope for now. Verify these steps on a
disposable test account on the deployed Auth version before first use.

1. Verify the requester's identity and account. Review unsettled charges, refunds and disputes. Keep account references
   in the restricted case record and confirm which accounting fields must be retained.
2. Block sign-in and revoke sessions through Auth. Verify how long issued access tokens remain valid. After Avi approves
   the erasure, use Supabase Auth's server-side `auth.admin.deleteUser(accountId, true)` soft-delete option. Verify that
   the identity is pseudonymized, access is disabled and the referenced `auth.users` row and payment records remain.
3. Identify and remove or pseudonymize remaining personal identifiers in game-facing profile data as applicable.
   Verify signed-out public views as well as the Auth and payment records. Track any unresolved profile cleanup with Avi.
   Direct requests about PayPal-held buyer data to PayPal.

## Seller checks before live checkout

- Confirm PayPal Business eligibility for digital goods, the ability to receive USD and that “PayPal Account Optional” is
  enabled. Verify whether a buyer can check out by card without a PayPal account before publishing that promise.
- Confirm PayPal fees and ask about micropayment pricing for sales from $1.99 to $3.99.
- Confirm with the accountant the Israeli tax invoice or receipt for each sale, VAT and income reporting, accounting
  retention and treatment of EU VAT for digital services sold to EU consumers. PayPal's confirmation email is separate
  from the seller's tax invoice or receipt. Confirm UK digital-service sales treatment if offered.
- Confirm the published refund policy, Terms of Use, privacy wording and the support address buyers should use.

### Sandbox end-to-end evidence (Task 15), 2026-11-25

Order references only; no keys, tokens or personal data.

**Part A (local Edge on the sandbox API):** Supporter Banner `bddd09af` (PayPal balance), camp dog `88586026` (test Visa in the buyer's account) and bag slots `fb70ac44` each paid and granted once; a cancel on PayPal (`a00c3c6a`) left the order cancelled with nothing granted; an approval whose tab was closed (`de76c47f`) was captured by `payment-reconcile`; a full refund of that order in the sandbox seller dashboard revoked the item (`refund-check` passed). Result: pass.

**Part B (staging project `zfjmhzhpzmfomedkxbhl`, webhook `6NJ426387B3267455`, 8 event types):** a guest **"Pay with Debit or Credit Card"** payment without a PayPal account (`eb740294`, sandbox test card) was offered and worked; PayPal's `CHECKOUT.ORDER.APPROVED` webhook reached staging and the server captured the order before the buyer's return; the return then changed nothing (one grant); `PAYMENT.CAPTURE.COMPLETED` was recorded; a full dashboard refund delivered `PAYMENT.CAPTURE.REFUNDED`, which set the order to refunded and revoked the banner; an unsigned forged webhook was refused with HTTP 400 and changed no rows. Staging checkout was switched off afterwards. Result: pass.

The PayPal checkout shows the shop name "Cloudiator" on the cancel link.
