import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../scripts/build-headers.mjs';
import { FORBIDDEN, forbiddenMaterial } from '../scripts/release-scan.mjs';

describe('static payment security boundary', () => {
  it('rejects a generated PayPal access-token-shaped value without printing or retaining the value (6)', () => {
    const token = 'A21AA' + crypto.randomUUID().replaceAll('-', '');
    expect(FORBIDDEN.some(pattern => pattern.test(token))).toBe(true);
    expect(forbiddenMaterial(token)).toEqual(['backend']);
    expect(FORBIDDEN.some(pattern => pattern.test('A21AAshort'))).toBe(false);
  });
  it('keeps the existing CSP with no PayPal script, connect or form allowance', () => {
    const policy = contentSecurityPolicy('https://cloudiator.supabase.co');
    expect(policy).not.toMatch(/paypal/i); expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("connect-src 'self' https://cloudiator.supabase.co");
  });
  it.each(['PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'PAYPAL_MERCHANT_ID', 'PAYMENT_RECONCILE_SECRET', 'PAYMENT_WEBHOOK_SECRET',
    'PAYMENT_WEBHOOK_SECRET_NEXT'])('rejects the server-only name %s in an exported asset', name => {
    expect(FORBIDDEN.some(pattern => pattern.test(name))).toBe(true);
    expect(FORBIDDEN.some(pattern => pattern.test(name.toLowerCase()))).toBe(true);
    expect(forbiddenMaterial(name)).toEqual(['backend']);
  });
});
