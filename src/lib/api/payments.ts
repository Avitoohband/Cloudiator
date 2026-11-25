import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderStatus, Sku } from '@contracts/payments';
import { isLegacySku, isPaymentUuid, isSku, ORDER_STATUSES } from '@contracts/payments';
import { isSkinSku } from '@domain/skins';
import { GatewayReadError } from './reads';

export type SupporterShopRead = {
  catalog: { sku: Sku; amountMinor: number; currency: 'USD'; renownPrice: number | null; maxPerAccount: number }[];
  checkoutOpen: boolean;
  orders: { id: string; sku: Sku; amountMinor: number; currency: string; status: OrderStatus; createdAtMs: number; paidAtMs: number | null; closedAtMs: number | null }[];
};
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
function timestamp(value: unknown): number {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d{1,16}$/.test(value))) throw new GatewayReadError('unavailable');
  const number = Number(value); if (!integer(number)) throw new GatewayReadError('unavailable'); return number;
}
export function parseSupporterShop(value: unknown, knownSku: (sku: unknown) => sku is Sku = isSku): SupporterShopRead {
  if (!record(value) || typeof value.checkout_enabled !== 'boolean' || !Array.isArray(value.catalog) || !Array.isArray(value.orders)) {
    throw new GatewayReadError('unavailable');
  }
  return { checkoutOpen: value.checkout_enabled,
    catalog: value.catalog.map((value: unknown) => {
      if (!record(value) || !knownSku(value.sku) || !integer(value.amount_minor) || value.amount_minor < 1 || value.currency !== 'USD'
        || (value.renown_price !== null && (!integer(value.renown_price) || value.renown_price < 1))
        || !integer(value.max_per_account) || value.max_per_account < 1 || value.max_per_account > 3
        || (isSkinSku(value.sku) && (value.renown_price !== null || value.max_per_account !== 1))) throw new GatewayReadError('unavailable');
      return { sku: value.sku, amountMinor: value.amount_minor, currency: 'USD', renownPrice: value.renown_price as number | null, maxPerAccount: value.max_per_account };
    }),
    orders: value.orders.slice(0, 20).map((value: unknown) => {
      if (!record(value) || !isPaymentUuid(value.id) || !knownSku(value.sku) || !integer(value.amount_minor) || value.amount_minor < 1 || value.currency !== 'USD'
        || !ORDER_STATUSES.includes(value.status as OrderStatus)) throw new GatewayReadError('unavailable');
      return { id: value.id, sku: value.sku, amountMinor: value.amount_minor, currency: value.currency, status: value.status as OrderStatus,
        createdAtMs: timestamp(value.created_at_ms), paidAtMs: value.paid_at_ms === null ? null : timestamp(value.paid_at_ms),
        closedAtMs: value.closed_at_ms === null ? null : timestamp(value.closed_at_ms) };
    }),
  };
}
/** Compatibility for pre-Skins servers. Legacy RLS keeps the data on the three original catalog items. */
export async function readSupporterShop(client: SupabaseClient): Promise<SupporterShopRead> {
  const [catalog, settings, orders] = await Promise.all([
    client.from('paid_catalog').select('sku,amount_minor,currency,renown_price,max_per_account').order('sort', { ascending: true }),
    client.from('payment_settings').select('checkout_enabled').single(),
    client.from('payment_orders').select('id,sku,amount_minor,currency,status,created_at_ms,paid_at_ms,closed_at_ms')
      .order('created_at_ms', { ascending: false }).order('id', { ascending: false }).limit(20),
  ]);
  if (catalog.error || settings.error || orders.error || !record(settings.data)) throw new GatewayReadError('unavailable');
  return parseSupporterShop({ checkout_enabled: settings.data.checkout_enabled, catalog: catalog.data, orders: orders.data }, isLegacySku);
}
/** Display only. The backend catalog and order snapshot always determine the charged price. */
export function formatPrice(amountMinor: number, currency: 'USD'): string {
  if (!integer(amountMinor) || currency !== 'USD') throw Error('invalid-price');
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amountMinor / 100);
}
/** A top-level navigation needs no new CSP sources. Fake checkout is available only with a local backend. */
export function isApprovalUrl(value: string, supabaseUrl: string): boolean {
  try {
    if (value !== value.trim() || /[\x00-\x20\x7f]/.test(value) || value.length > 512) return false;
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:' && ['https://www.paypal.com', 'https://www.sandbox.paypal.com'].includes(url.origin)) return true;
    const backend = new URL(supabaseUrl), local = ['127.0.0.1', 'localhost'];
    return url.protocol === 'http:' && local.includes(url.hostname) && backend.protocol === 'http:' && local.includes(backend.hostname) && !backend.username && !backend.password;
  } catch { return false; }
}
