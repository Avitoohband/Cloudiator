import { createClient } from '@supabase/supabase-js';
import { createPaymentStore, createReconcileHandler } from '../_shared/backend/payments.ts';
import { makePayPalClient, paypalConfig } from '../_shared/backend/paypal.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw Error(`Missing backend configuration: ${name}`);
  return value;
}
const secret = required('PAYMENT_RECONCILE_SECRET');
if (secret.length < 32) throw Error('PAYMENT_RECONCILE_SECRET must contain at least 32 characters');
const nextSecret = Deno.env.get('PAYMENT_RECONCILE_SECRET_NEXT');
if (nextSecret !== undefined && nextSecret.length < 32) throw Error('PAYMENT_RECONCILE_SECRET_NEXT must contain at least 32 characters');
const allowedOrigins = required('GAME_ALLOWED_ORIGINS').split(',').map(origin => origin.trim());
if (allowedOrigins.some(origin => !origin || new URL(origin).origin !== origin)) throw Error('Origins must be exact origins');
const config = paypalConfig(name => Deno.env.get(name), allowedOrigins);
const database = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
Deno.serve(createReconcileHandler({ secret, nextSecret, paypal: makePayPalClient(config, fetch), store: createPaymentStore(database), env: config.env }));
