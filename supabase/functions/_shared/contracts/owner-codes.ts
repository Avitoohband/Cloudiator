/**
 * Patch 2.0.3 (SQL62, M54): the owner Codes tab in Game Info. A Game Info editor lists the shop's items and the 50 newest redeem codes,
 * makes a code (shown once, in the create answer only) and cancels an active one. The MCP credential never. Shared by the game-info
 * Edge function, which parses requests and rebuilds answers with exactly these keys, and the client's tab.
 */
export type CodesRequest = { tab: 'codes'; action: 'list' }
  | { tab: 'codes'; action: 'create'; sku: string; maxRedemptions: number; validDays: number; note: string }
  | { tab: 'codes'; action: 'cancel'; id: string };

/** A shop item: on sale now or not (an item off sale can still be given), and whether a code can hold it (a Season pass only while it runs). */
export type OwnerCodeItem = { sku: string; onSale: boolean; pickable: boolean; passEndsAtMs: number | null };

/** A code as the tab lists it: never the code or its digest. `byScript`: made by the operator script, not in the tab. */
export type OwnerCode = { id: string; sku: string; maxRedemptions: number; redemptions: number; expiresAtMs: number;
  revokedAtMs: number | null; createdAtMs: number; note: string; byScript: boolean };

export type CodesListAnswer = { ok: true; items: OwnerCodeItem[]; codes: OwnerCode[]; madeToday: number };
export type CodesCreateAnswer = { ok: true; code: string; coupon: OwnerCode };
export type CodesCancelAnswer = { ok: true; coupon: OwnerCode };

/** The field (or the day's cap) a refusal names: `invalid` for a field, `rate-limited` for `daily-cap`. */
export type CodesRefusalReason = 'uses' | 'days' | 'note' | 'note-code' | 'sku' | 'no-pass' | 'after-pass-end' | 'daily-cap';
export const CODES_REFUSAL_REASONS: readonly CodesRefusalReason[] = ['uses', 'days', 'note', 'note-code', 'sku', 'no-pass', 'after-pass-end', 'daily-cap'];

/** The limits public.owner_codes enforces: uses 1 to 1,000 (default 1), days valid 1 to 90 (default 7), a note of 1 to 200 characters once trimmed, 50 tab-made codes a UTC day. */
export const OWNER_CODE_LIMITS = { maxUses: 1000, defaultUses: 1, maxDays: 90, defaultDays: 7, maxNote: 200, perDay: 50 } as const;
