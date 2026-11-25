# Payments runbook

## Coupon operations

Run issuance from a private terminal with the intended database owner's `CLOUDIATOR_DB_URL` set as in
[Entering a connection string](runbook.md#entering-a-connection-string). Use `--remote` only for an approved hosted write.
For hosted connections, follow the certificate verification steps in [Connections and TLS](runbook.md#connections-and-tls).

`--sku` takes `supporter-banner`, `camp-dog`, or `bag-slots`. `--max-redemptions` is the total cap (1–100,000),
and one account can redeem a code once. `--expires-at-ms` is the UTC expiry in Unix milliseconds. Use a short operator
note (1–200 characters) without a code in it. A distinct note lets you find the coupon's ID later. The following
issues a generated code that expires in seven days:

```powershell
$couponExpiry = [DateTimeOffset]::UtcNow.AddDays(7).ToUnixTimeMilliseconds()
node scripts/issue-coupon.mjs --sku camp-dog --max-redemptions 25 --expires-at-ms $couponExpiry --note 'Event giveaway'
```

For an existing code, enter it at PowerShell's hidden prompt and pass it over stdin:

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
