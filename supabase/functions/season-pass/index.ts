import { createClient } from '@supabase/supabase-js';
import { makeVerifier } from '../_shared/backend/auth.ts';
import { authFetch } from '../_shared/backend/auth-admission.ts';
import { createSeasonPassHandler } from '../_shared/backend/season-pass.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw Error(`Missing backend configuration: ${name}`);
  return value;
}

const allowedOrigins = required('GAME_ALLOWED_ORIGINS').split(',').map(origin => origin.trim());
if (allowedOrigins.some(origin => !origin || new URL(origin).origin !== origin)) throw Error('Origins must be exact origins');
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const url = required('SUPABASE_URL');
const database = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), options);
const verifyActor = makeVerifier(createClient(url, required('SUPABASE_ANON_KEY'), { ...options, global: { fetch: authFetch } }));

Deno.serve(createSeasonPassHandler({
  allowedOrigins,
  verifyActor,
  async read(actorId) {
    const { data, error } = await database.rpc('season_pass_state', { actor_id: actorId });
    if (error || !data) throw Error('season-pass-unavailable');
    return data;
  },
}));
