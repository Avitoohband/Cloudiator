import postgres from 'postgres';
import type { Sql } from 'postgres';
import { createClient } from '@supabase/supabase-js';
import { createHmac, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';

if (process.env.LOCAL_DB_TEST !== 'Cloudiator') throw new Error('Run through npm run test:db');
const url = process.env.LOCAL_API_URL!;
const dbUrl = process.env.LOCAL_DB_URL!;
const anonKey = process.env.LOCAL_ANON_KEY!;
const jwtSecret = process.env.LOCAL_JWT_SECRET!;
for (const value of [url, dbUrl]) if (!['127.0.0.1', 'localhost'].includes(new URL(value).hostname)) throw new Error('Local tests only');
export const sql = postgres(dbUrl, { max: 12, onnotice: () => {} });
export const admin = createClient(url, process.env.LOCAL_SERVICE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
export const anonymous = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
export function tokenFor(id: string, expired = false) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id, aud: 'authenticated', role: 'authenticated', iss: `${url}/auth/v1`, iat: now - 60, exp: expired ? now - 1 : now + 3600 })}`;
  return `${body}.${createHmac('sha256', jwtSecret).update(body).digest('base64url')}`;
}
export async function account(provider = 'google', label?: string) {
  // Use real Auth account creation so GoTrue's internal defaults stay valid.
  // Only the trusted local operator installs a Google identity in this isolated test project.
  const email = randomUUID() + '@example.test';
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true,
    app_metadata: { provider, providers: [provider] }, ...(label ? { user_metadata: { label } } : {}) });
  if (error || !data.user) throw new Error(`Local account setup failed: ${error?.message}`);
  const id = data.user.id;
  if (provider !== 'email') await sql`insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
    values (${randomUUID()}, ${id}, ${id}, ${provider}, ${sql.json({ sub: id, email: id + '@example.test' })}, now(), now())`;
  const token = tokenFor(id);
  const client = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  return { id, token, client, email };
}
/**
 * A test-only stand-in for the server time a read samples (Task 22 final fix wave). `public.world_revision` computes
 * `server_now_ms` and `slot_index` from `statement_timestamp()` in the view itself, so no database function can stand in for
 * them; this fetch rewrites only those two fields of that view's response to `serverNowMs`. The database, its due-time RLS
 * (`clock_timestamp()`) and every other response stay real, and nothing in the database changes, so nothing needs restoring.
 * Without `serverNowMs` it is plain `fetch`.
 */
export function serverClockFetch(serverNowMs?: number): typeof fetch {
  if (serverNowMs === undefined) return fetch;
  return async (input, init) => {
    const response = await fetch(input, init);
    const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
    if (!response.ok || !path.endsWith('/rest/v1/world_revision')) return response;
    const body = await response.json();
    const at = (row: Record<string, unknown>) => ({ ...row, server_now_ms: serverNowMs, slot_index: Math.floor(serverNowMs / RULES_V1.clock.slotMs) });
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(at) : at(body)), { status: response.status, statusText: response.statusText, headers });
  };
}
/** A Data API client signed in with `token` (anonymous when null) whose reads sample `serverNowMs` as the server time. */
export function clockedClient(token: string | null, serverNowMs: number) {
  return createClient(url, anonKey, { global: { ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
    fetch: serverClockFetch(serverNowMs) }, auth: { persistSession: false, autoRefreshToken: false } });
}
/**
 * A Data API client signed in with `token` that records every response body it receives (decoded JSON text and its
 * UTF-8 size), so a test can measure what a read transfers. Bodies stay in memory; nothing is logged here. With
 * `serverNowMs`, its reads sample that server time (`serverClockFetch`).
 */
export function recordingClient(token: string, options: { serverNowMs?: number } = {}) {
  const responses: { path: string; bytes: number; text: string }[] = [];
  const base = serverClockFetch(options.serverNowMs);
  const client = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` }, fetch: async (input, init) => {
    const response = await base(input, init);
    const text = await response.clone().text();
    responses.push({ path: new URL(String(input instanceof Request ? input.url : input)).pathname, bytes: Buffer.byteLength(text, 'utf8'), text });
    return response;
  } }, auth: { persistSession: false, autoRefreshToken: false } });
  return { client, responses };
}
export async function resetIdentity() {
  // No schema creation here: missing schema must produce an honest RED result.
  // The cascade also empties the three title tables (M28), which reference public.gladiators. Never truncate
  // public.gladiator_titles with cascade on its own: the worn-title foreign key would cascade back into public.gladiators.
  await sql`truncate public.gladiators cascade`;
  // The weekly raid limit belongs to the account and survives deleting its gladiator.
  if ((await sql`select to_regclass('private.raid_weeks') is not null as present`)[0].present) await sql`truncate private.raid_weeks`;
  await sql`truncate private.command_attempts`;
  // M28: the release back-fill's singleton record (no foreign key to characters, so the cascade does not reach it).
  await sql`truncate private.title_backfills`;
  // Task 23.8: owners' activity signals are keyed by the account, outside the gladiators cascade.
  await sql`truncate private.owner_signals`;
  // SQL51 weekly dungeon claims belong to accounts and survive a gladiator reset.
  if ((await sql`select to_regclass('private.hard_mode_dungeon_claims') is not null as present`)[0].present) {
    await sql`truncate private.hard_mode_dungeon_claims`;
  }
  // S-01 (2.0, M38): each account's free-change budget (its game day and count), also keyed by the account.
  await sql`truncate private.free_changes`;
  // The action cap (2.0, SQL34 A1, M40): each account's receipted commands of its game day, also keyed by the account.
  await sql`truncate private.command_days`;
  // S-03 (2.0, M38): the Game Info MCP credential's own rate budget (its attempts of the last minute; no account).
  await sql`truncate private.mcp_attempts`;
  // 2.0 balance (SQL35 section 5, M41): the season demotions and each gladiator's league state. Both reference public.gladiators
  // on delete cascade, so the cascade above already empties them; emptied here by name too, so a missing table is an honest RED.
  await sql`truncate private.league_demotions, private.league_state`;
  // 2.0 balance (SQL35 section 6, M41): each gladiator's free attribute reset (on delete cascade too; by name for an honest RED).
  await sql`truncate public.attribute_resets`;
  // Task 16 fix round 1 (SQL35 section 7): each owner's demotion notice (on delete cascade; by name for an honest RED).
  await sql`truncate public.league_demotion_notices`;
  // 2.0 payments (SQL36 section 1): the orders (the cascade empties their PayPal records and the entitlements that name an order),
  // the entitlements and the provider events and reversals, all keyed by the account or the environment, outside the gladiators cascade.
  await sql`truncate public.payment_orders cascade`;
  // SQL40 links each seasonal reward claim to its initial access entitlement and its reward grant back to that claim.
  await sql`truncate public.entitlements, private.season_pass_reward_claims, private.payment_events, private.payment_reversals`;
  // SQL36 section 6: redemption and failure records are keyed by the account, outside the gladiators cascade.
  // 2.0.4 (SQL70): each account's dye units (which reference their order or redemption, so they are emptied with the redemptions)
  // and its running colors, both keyed by the account.
  await sql`truncate public.dye_stock, public.dye_colors, private.coupon_redemptions, private.coupon_failures`;
  // 2.0.7 (SQL74): each gladiator's pet words and each trip's pet. Both reference public.gladiators (a trip's pet its activity too),
  // so the truncate cascade above already empties them; emptied here by name too, so a missing table is an honest RED.
  await sql`truncate public.pet_words, public.trip_pets`;
  // 2.0.7 (SQL74 C): the pet reports (keyed by the reporting account and the reported gladiator) and each gladiator's fox finds.
  await sql`truncate private.pet_reports, private.fox_finds`;
  // Season rows and the standings archive have no foreign key to characters (Task 21), so the cascade does not reach them.
  await sql`truncate public.seasons, public.season_standings, public.season_demotions, private.season_awards`;
  // Game messages (M25) and each account's read marks (keyed by the account, outside the gladiators cascade): both emptied together,
  // restarting the identity, so the first message of a test is 1. Likewise each account's notifications mark (M25, also keyed by the account).
  // Patch 1.9 (M34): each account's feedback (keyed by the account; its answer references a team-reply message, so it is emptied
  // with the messages) and the NPC sale snapshots (also reached by the gladiators cascade), both restarting their identities.
  await sql`truncate public.game_messages, public.message_reads, public.notification_marks, public.feedback_follow_ups, public.feedback, public.npc_sales restart identity`;
  // Retention state (Task 22): the operations log and wallet checkpoints start empty, and the singleton is reseeded (recreated
  // if it was ever deleted) with every watermark at its seed (-1), Task 23.7's job-payload watermark included.
  await sql`truncate private.operations_events, private.wallet_checkpoints`;
  await sql`insert into private.retention_state(singleton,detail_through_slot,summary_through_slot,jobs_compacted_through_slot,last_run_at_ms,last_result)
    values(true,-1,-1,-1,null,null) on conflict (singleton) do update set detail_through_slot=-1, summary_through_slot=-1,
    jobs_compacted_through_slot=-1, last_run_at_ms=null, last_result=null`;
  // Local and test databases set the launch season epoch explicitly (Task 16). It is immutable once set, so a local
  // database with any other epoch would place historical test slots outside a season.
  await sql`insert into private.season_epoch(singleton,epoch_slot) values(true,0) on conflict(singleton) do nothing`;
  const [{ epoch }] = await sql`select epoch_slot::int as epoch from private.season_epoch`;
  if (epoch !== 0) throw new Error('Local tests require the season epoch at slot 0');
}
export const creation = (name = 'Avi Fighter', operationId: string = randomUUID()) => ({ kind: 'create-character' as const, operationId, name, classId: 'guardian' as const,
  allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } });
/**
 * A pending build as one queued BEFORE the fixed class and points release (2026-10-28) held it. The server no longer queues a fee,
 * a class change or a lower attribute (every allowed build change is free), but a build already pending at deploy keeps its fee
 * and applies as queued. So a test of that rewrites a free pending build to what the earlier `queue_build` wrote: the held
 * reservation, `reservedMoney`, the build it will apply and the stamina maximum prepared for it. `q` is `sql` or a transaction.
 */
export async function makeLegacyPending(q: Sql, gladiatorId: string, operationId: string,
  legacy: { fee: number; classId?: string; allocations?: Record<string, number>; staminaMaximum?: number }) {
  const { fee, classId, allocations, staminaMaximum } = legacy;
  await q`update public.reservations set money=${fee} where gladiator_id=${gladiatorId} and operation_id=${operationId} and status='held'`;
  await q`update public.builds set pending_build=jsonb_set(jsonb_set(pending_build,'{reservedMoney}',to_jsonb(${fee}::bigint)),'{build}',
    (pending_build->'build')||${q.json({ ...(classId ? { classId } : {}), ...(allocations ? { allocations } : {}) })})
    where gladiator_id=${gladiatorId} and pending_build->>'operationId'=${operationId}`;
  if (staminaMaximum !== undefined) await q`update private.pending_build_preparations set stamina_maximum=${staminaMaximum}
    where gladiator_id=${gladiatorId} and operation_id=${operationId}`;
}
export const request = (token: string, body: unknown) => new Request('http://local/game-command', {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:3000' }, body: JSON.stringify(body),
});
/**
 * HTTP transport directly to the running Edge container; bypasses only local Kong's CORS rewrite.
 */
export function directEdge(token: string, body: unknown, origin = 'http://127.0.0.1:3000',
  fn: 'game-command' | 'game-info' | 'payment-checkout' | 'payment-webhook' | 'payment-reconcile' = 'game-command', apiKey?: string) {
  const config = [
    `url = "http://supabase_edge_runtime_Cloudiator:8081/${fn}"`, 'request = "POST"', 'dump-header = "-"', 'silent', 'show-error',
    `header = ${JSON.stringify(`Authorization: Bearer ${token}`)}`, 'header = "Content-Type: application/json"',
    ...(apiKey ? [`header = ${JSON.stringify(`apikey: ${apiKey}`)}`] : []),
    `header = ${JSON.stringify(`Origin: ${origin}`)}`, `data-binary = ${JSON.stringify(JSON.stringify(body))}`,
  ].join('\n');
  // Credentials travel on stdin, never in command arguments or diagnostics.
  const output = execFileSync('docker', ['exec', '-i', 'supabase_db_Cloudiator', 'curl', '--config', '-'], {
    input: config, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 80_000,
  });
  const [head, ...rest] = output.split('\r\n\r\n');
  return { status: Number(head.split(' ')[1]), origin: /^access-control-allow-origin:\s*(.+)$/im.exec(head)?.[1].trim(), body: JSON.parse(rest.join('\r\n\r\n')) };
}
