import { createClient } from '@supabase/supabase-js';
import { makeVerifier } from '../_shared/backend/auth.ts';
import { authFetch } from '../_shared/backend/auth-admission.ts';
import { createCheckoutHandler, createPaymentStore } from '../_shared/backend/payments.ts';
import { makePayPalClient, paypalConfig } from '../_shared/backend/paypal.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw Error(`Missing backend configuration: ${name}`);
  return value;
}
const allowedOrigins = required('GAME_ALLOWED_ORIGINS').split(',').map(origin => origin.trim());
if (allowedOrigins.some(origin => !origin || new URL(origin).origin !== origin)) throw Error('Origins must be exact origins');
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const url = required('SUPABASE_URL');
const verifyActor = makeVerifier(createClient(url, required('SUPABASE_ANON_KEY'), { ...options, global: { fetch: authFetch } }));
const database = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), options);
const config = paypalConfig(name => Deno.env.get(name), allowedOrigins);
Deno.serve(createCheckoutHandler({ allowedOrigins, verifyActor, paypal: makePayPalClient(config, fetch), store: createPaymentStore(database), env: config.env,
  async consumeRate(actorId) {
    const { data, error } = await database.rpc('consume_command_rate', { actor_id: actorId, is_creation: false });
    if (error) throw Error('Rate budget unavailable');
    return data as number | null;
  },
}));
