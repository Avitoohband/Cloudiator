import { createClient } from '@supabase/supabase-js';
import { makeVerifier } from '../_shared/backend/auth.ts';
import { createGameInfoHandler, createMcpVerifier } from '../_shared/backend/game-info.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw Error(`Missing backend configuration: ${name}`);
  return value;
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const url = required('SUPABASE_URL');
const verifyOwner = makeVerifier(createClient(url, required('SUPABASE_ANON_KEY'), options));
const database = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), options);
const allowedOrigins = required('GAME_ALLOWED_ORIGINS').split(',').map(origin => origin.trim());
if (allowedOrigins.some(origin => !origin || new URL(origin).origin !== origin)) throw Error('Origins must be exact origins');

Deno.serve(createGameInfoHandler({
  allowedOrigins,
  verifyOwner,
  verifyMcp: await createMcpVerifier(Deno.env.get('CLOUDIATOR_GAME_INFO_MCP_TOKEN')),
  async edit(actorId, mcp, input) {
    const { data, error } = await database.rpc('edit_game_info', { actor_id: actorId, mcp, input });
    if (error) throw Error('Game Info store unavailable');
    return data;
  },
  // Patch 1.9 (M34, M36): the feedback actions, for a verified editor (mcp false) or the MCP credential (no account, mcp true:
  // list, mark read and suggest only; the handler and SQL refuse its answers).
  async feedback(actorId, mcp, input) {
    const { data, error } = await database.rpc('review_feedback', { actor_id: actorId, mcp, input });
    if (error) throw Error('Feedback store unavailable');
    return data;
  },
  // Patch 2.0.3 (SQL62, M54): the owner Codes tab, for a verified editor only (the handler refuses the MCP credential first). Neither
  // the request nor the answer is logged: a create's answer holds the code.
  async codes(actorId, input) {
    const { data, error } = await database.rpc('owner_codes', { actor_id: actorId, mcp: false, input });
    if (error) throw Error('Codes store unavailable');
    return data;
  },
  // Patch 2.0.3 (SQL66, M58): the owner Notices tab, for a verified editor only (the handler refuses the MCP credential first).
  async notices(actorId, input) {
    const { data, error } = await database.rpc('owner_notices', { actor_id: actorId, mcp: false, input });
    if (error) throw Error('Notices store unavailable');
    return data;
  },
  // Patch 2.0.7 (SQL74 C, M64): the owner's Reported pets, for a verified editor only (the handler refuses the MCP credential first).
  async pets(actorId, input) {
    const { data, error } = await database.rpc('owner_pets', { actor_id: actorId, mcp: false, input });
    if (error) throw Error('Pets store unavailable');
    return data;
  },
  // S-03 (2.0): the verified account's shared command budget (60 a rolling minute with game-command) and the MCP credential's own (60 a
  // rolling minute). An error throws: the handler answers unavailable and calls no store.
  async consumeRate(actorId) {
    const { data, error } = await database.rpc('consume_command_rate', { actor_id: actorId, is_creation: false });
    if (error) throw Error('Rate budget unavailable');
    return data as number | null;
  },
  async consumeMcpRate() {
    const { data, error } = await database.rpc('consume_mcp_rate');
    if (error) throw Error('Rate budget unavailable');
    return data as number | null;
  },
}));
