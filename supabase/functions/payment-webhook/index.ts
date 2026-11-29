import { createClient } from '@supabase/supabase-js';
import { createPaymentStore, createWebhookHandler } from '../_shared/backend/payments.ts';
import { makePayPalClient, paypalConfig } from '../_shared/backend/paypal.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw Error(`Missing backend configuration: ${name}`);
  return value;
}
// The configured return origin is validated even for a webhook; it does not grant CORS access here.
const allowedOrigins = required('GAME_ALLOWED_ORIGINS').split(',').map(origin => origin.trim());
if (allowedOrigins.some(origin => !origin || new URL(origin).origin !== origin)) throw Error('Origins must be exact origins');
const config = paypalConfig(name => Deno.env.get(name), allowedOrigins);
const database = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
// The private callback URL admits verification. Settlement still requires the configured PayPal app and verified capture facts.
Deno.serve(createWebhookHandler({ paypal: makePayPalClient(config, fetch), store: createPaymentStore(database), env: config.env,
  callbackSecret: Deno.env.get('PAYMENT_WEBHOOK_SECRET'), nextCallbackSecret: Deno.env.get('PAYMENT_WEBHOOK_SECRET_NEXT') }));
