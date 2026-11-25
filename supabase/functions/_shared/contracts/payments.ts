import type { ApiErrorCode } from './commands.ts';
import { SKINS, type SkinSku } from '../domain/skins.ts';

/** Wire contracts shared by the server and static client. No provider credentials or buyer data. */
const LEGACY_SKU_NAMES = { 'supporter-banner': 'Supporter Banner', 'camp-dog': 'Camp dog', 'bag-slots': '+10 bag slots' };
export type LegacySku = keyof typeof LEGACY_SKU_NAMES;
export type Sku = LegacySku | SkinSku;
export type PayEnv = 'fake' | 'sandbox' | 'live';
export type OrderStatus = 'created' | 'open' | 'capturing' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' | 'reversed' | 'review';
const skinNames = Object.fromEntries(Object.values(SKINS).map(skin => [skin.sku, skin.name])) as Record<SkinSku, string>;
export const SKU_NAMES: Record<Sku, string> = { ...LEGACY_SKU_NAMES, ...skinNames };
export const ORDER_STATUSES: readonly OrderStatus[] = ['created', 'open', 'capturing', 'pending', 'paid', 'failed', 'cancelled', 'refunded', 'reversed', 'review'];
export type OrderFacts = { orderId: string; ownerId: string; sku: Sku; status: OrderStatus; amountMinor: number; currency: 'USD';
  environment: PayEnv; providerOrderId: string | null; captureId: string | null };
/** Mismatch may review only an ungranted order; conflict is audit-only and can never change state or revoke a grant.
 * SQL must recheck the grant under its lock, including a completion that raced a pre-grant mismatch observation. */
export type OutcomeKind = 'completed' | 'pending' | 'declined' | 'not-approved' | 'cancelled' | 'full-refund' | 'partial-refund' | 'reversal' | 'dispute' | 'mismatch' | 'conflict';
export type PaymentOutcome = { environment: PayEnv; orderId: string; providerOrderId: string | null; captureId: string | null;
  eventId: string | null; eventType: string | null; kind: OutcomeKind; amountMinor: number | null; currency: string | null };
export type CheckoutRequest = { action: 'create'; sku: Sku } | { action: 'capture' | 'cancel'; orderId: string };
export type SupporterShopReadRequest = { kind: 'read-supporter-shop' };
export type SupporterShopReadResult = { ok: true; value: unknown } | { ok: false; code: 'not-found' };
export type CheckoutResult = { ok: true; orderId: string; status: OrderStatus; approvalUrl?: string }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
export type LocalOrder = { id: string; sku: Sku; amountMinor: number; currency: 'USD'; createKey: string };
export type CaptureFacts = { captureId: string; providerOrderId: string; status: string; customId: string; invoiceId: string;
  amountMinor: number; currency: string; payeeMerchantId: string };

export const isPaymentUuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const isSku = (value: unknown): value is Sku => typeof value === 'string' && Object.hasOwn(SKU_NAMES, value);
export const isLegacySku = (value: unknown): value is LegacySku => typeof value === 'string' && Object.hasOwn(LEGACY_SKU_NAMES, value);
/** Reject additional authority, including price, owner and provider references. */
export function parseCheckoutRequest(value: unknown): CheckoutRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2) return null;
  if ('action' in value && value.action === 'create' && 'sku' in value && isSku(value.sku)) return { action: 'create', sku: value.sku };
  if ('action' in value && (value.action === 'capture' || value.action === 'cancel') && 'orderId' in value && isPaymentUuid(value.orderId)) {
    return { action: value.action, orderId: value.orderId };
  }
  return null;
}
