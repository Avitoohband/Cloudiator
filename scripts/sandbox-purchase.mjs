import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { paypalConfig } from '../supabase/functions/_shared/backend/paypal.ts';
import { isLegacySku, isPaymentUuid, isSeasonPassSku, isSku, ORDER_STATUSES } from '../supabase/functions/_shared/contracts/payments.ts';
import { isSkinSku } from '../supabase/functions/_shared/domain/skins.ts';
import { localFixtureEnv, localTestStatus, readLocalEdgeEnv } from './local-test-backend.mjs';
import { operatorTarget } from './operator-db.mjs';

const usage = 'Usage: node scripts/sandbox-purchase.mjs [--target staging|fake] buy <supporter-banner|camp-dog|bag-slots|season-pass>'
  + ' | buy skin <ashroad-ronin|threadstep-ninja|bellgrove-guardian> | cancel | abandon | refund-check <orderId>\n'
  + '       node scripts/sandbox-purchase.mjs --target staging forged-webhook | readback <orderId>';
const root = fileURLToPath(new URL('../', import.meta.url));
const stagingRef = 'zfjmhzhpzmfomedkxbhl';
const stagingUrl = `https://${stagingRef}.supabase.co`;
const stagingWorkdir = 'C:\\Avi\\Studies\\Projects\\Cloudiator\\staging-workdir';
const stagingOrigin = 'https://example.com';
const checkoutOrigin = 'https://www.sandbox.paypal.com';
// `staging` is the hosted Sandbox project; `fake` is the local stack with the loopback fake PayPal; no target is the
// local stack with the PayPal Sandbox API (Part A).
const TARGETS = ['staging', 'fake'];
const WINTER_PASS_SKU = 'season-pass-winter';
// The three one-time $2.99 skins SQL41 seeds. The timed event skin needs an open event and stays out of the harness.
const STANDALONE_SKINS = ['ashroad-ronin', 'threadstep-ninja', 'bellgrove-guardian'];
const PASS_ACCESS = ['active', 'revoked', 'none'];
const providerReference = /^[A-Za-z0-9_-]{1,128}$/;
const instructions = {
  buy: 'Open the URL in one tab. Sign in as the sandbox buyer and approve, or try “Pay with Debit or Credit Card” if offered. Press Enter here after PayPal redirects.',
  cancel: 'Open the URL and choose PayPal’s cancel or return option before approving. Press Enter here after PayPal redirects.',
  abandon: 'Open the URL, sign in as the sandbox buyer and approve. Close that tab after approval, then press Enter here to run reconciliation.',
};

export function parseArgs(args) {
  const targetIndex = args.indexOf('--target');
  const targetName = targetIndex === -1 ? undefined : args[targetIndex + 1];
  if (targetIndex !== -1 && !TARGETS.includes(targetName)) throw new Error(usage);
  const target = targetName ? { target: targetName } : {};
  const [mode, value, ...extra] = targetIndex === -1 ? args : [...args.slice(0, targetIndex), ...args.slice(targetIndex + 2)];
  if (mode === 'buy' && !extra.length && isLegacySku(value)) return { ...target, case: mode, sku: value };
  if (mode === 'buy' && !extra.length && value === 'season-pass') return { ...target, case: mode, sku: WINTER_PASS_SKU };
  if (mode === 'buy' && value === 'skin' && extra.length === 1 && STANDALONE_SKINS.includes(extra[0])) {
    return { ...target, case: mode, sku: `skin:${extra[0]}` };
  }
  if (!extra.length && mode === 'refund-check' && isPaymentUuid(value)) return { ...target, case: mode, orderId: value.toLowerCase() };
  if (value === undefined && !extra.length && (mode === 'cancel' || mode === 'abandon')) return { ...target, case: mode, sku: 'supporter-banner' };
  if (targetName === 'staging' && mode === 'forged-webhook' && value === undefined) return { ...target, case: mode };
  if (targetName === 'staging' && mode === 'readback' && !extra.length && isPaymentUuid(value)) {
    return { ...target, case: mode, orderId: value.toLowerCase() };
  }
  throw new Error(usage);
}

/** The order's verified webhook settlements (payments.md Part B step 6), for the resend check. */
export function eventsQuery(orderId) {
  if (!isPaymentUuid(orderId)) throw new Error('Invalid readback.');
  const events = (type, outcome) => `(select count(*)::int from private.payment_events e where e.order_id='${orderId.toLowerCase()}'::uuid`
    + ` and e.environment='sandbox' and e.event_type='${type}' and e.outcome_kind='${outcome}')`;
  return `select ${events('PAYMENT.CAPTURE.COMPLETED', 'completed')} as completed, ${events('PAYMENT.CAPTURE.REFUNDED', 'full-refund')} as refunded`;
}

export function rejectedBareWebhook({ status, body }) {
  return status === 401 && body?.ok === false && body.code === 'unauthenticated';
}

/**
 * One row per order: its status and SKU, the owner's paid orders for that SKU, the order's grants, the owner's active
 * grants for that SKU, and the access the game reads (Winter pass access through season_pass_state, a skin through
 * owns_payment_look, the check set_looks uses). Only a validated UUID and a test environment are interpolated.
 */
export function readbackQuery(orderId, environment) {
  if (!isPaymentUuid(orderId) || !['fake', 'sandbox'].includes(environment)) throw new Error('Invalid readback.');
  return `select o.status, o.sku,
  (select count(*)::int from public.payment_orders x where x.owner_id=o.owner_id and x.sku=o.sku
    and x.environment=o.environment and x.status='paid') as paid_orders,
  (select count(*)::int from public.entitlements e where e.order_id=o.id) as order_grants,
  (select count(*)::int from public.entitlements e where e.order_id=o.id and e.sku=o.sku and e.source='paypal'
    and e.status='active') as active_grants,
  (select count(*)::int from public.entitlements e where e.order_id=o.id and e.sku=o.sku and e.status='revoked'
    and e.revoke_reason='refund') as refunded_grants,
  (select count(*)::int from public.entitlements e where e.owner_id=o.owner_id and e.sku=o.sku
    and e.status='active') as owner_active,
  case when left(o.sku,12)='season-pass-' then (select case when s.state->'season'->>'sku'=o.sku
    then s.state->'progress'->>'access' end from (select public.season_pass_state(o.owner_id) as state) s) end as pass_access,
  case when starts_with(o.sku,'skin:') then private.owns_payment_look(o.owner_id,o.sku) end as owns_skin
from public.payment_orders o
where o.id='${orderId.toLowerCase()}'::uuid and o.environment='${environment}'`;
}

const grantKind = sku => isSeasonPassSku(sku) ? 'pass' : isSkinSku(sku) ? 'skin' : 'item';
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 999;

/** Expected `paid`, `refunded`, `open` or `cancelled`. Throws on a row that is not plain ledger data. */
export function assessReadback(row, expected) {
  if (!row || !ORDER_STATUSES.includes(row.status) || !isSku(row.sku)) throw new Error('Sandbox order unavailable.');
  const { paid_orders: paidOrders, order_grants: orderGrants, active_grants: activeGrants, refunded_grants: refundedGrants,
    owner_active: ownerActive } = row;
  if (![paidOrders, orderGrants, activeGrants, refundedGrants, ownerActive].every(count)) throw new Error('Invalid sandbox readback.');
  const kind = grantKind(row.sku);
  const passAccess = row.pass_access ?? null, skinOwned = row.owns_skin ?? null;
  if ((passAccess !== null && (kind !== 'pass' || !PASS_ACCESS.includes(passAccess)))
    || (skinOwned !== null && (kind !== 'skin' || typeof skinOwned !== 'boolean'))) throw new Error('Invalid sandbox readback.');
  const state = { status: row.status, sku: row.sku, paidOrders, activeEntitlements: activeGrants,
    revokedEntitlements: refundedGrants, ownerActive, passAccess, skinOwned };
  const access = { paid: ['active', true], refunded: ['revoked', false], open: ['none', false], cancelled: ['none', false] }[expected];
  if (!access) throw new Error('Invalid expected sandbox result.');
  const granted = expected === 'paid', refunded = expected === 'refunded';
  const ok = row.status === expected && paidOrders === Number(granted) && orderGrants === Number(granted || refunded)
    && activeGrants === Number(granted) && refundedGrants === Number(refunded) && ownerActive === Number(granted)
    && (kind !== 'pass' || passAccess === access[0]) && (kind !== 'skin' || skinOwned === access[1]);
  return { ok, state };
}

/** A pass case starts only while the season read shows that exact pass on sale with checkout open. */
export function saleOpen(state, sku) {
  return state?.phase === 'sale' && state.checkoutOpen === true && state.season?.sku === sku;
}

/** SQL40's published boundaries (see payments.md "Publishing the Winter pass") from the current UTC day. */
export function winterPassWindow(nowMs) {
  const hour = 3_600_000, start = Math.floor(nowMs / (24 * hour)) * 24 * hour;
  const at = hours => new Date(start + hours * hour).toISOString();
  return { startsAt: at(0), salesEndAt: at(624), endsAt: at(672), claimsEndAt: at(840) };
}

function fakeOrigin(origin) {
  const url = URL.parse(origin);
  if (!url || url.origin !== origin || url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error('The fake checkout must be the loopback fake PayPal.');
  }
  return url.origin;
}

/** The fake PayPal checkout page's approve/cancel links, for a recorded provider order only. */
export function fakeCheckoutUrl(origin, providerOrderId, action) {
  if (typeof providerOrderId !== 'string' || !providerReference.test(providerOrderId) || !['approve', 'cancel'].includes(action)) {
    throw new Error('Invalid fake checkout.');
  }
  return `${fakeOrigin(origin)}/checkoutnow?token=${providerOrderId}&action=${action}`;
}

export function createOutput(write, credentials) {
  return {
    approval(mode, { orderId, approvalUrl, providerOrderId }) {
      if (!Object.hasOwn(instructions, mode) || !isPaymentUuid(orderId)) throw new Error('Invalid sandbox approval.');
      // The only dynamic value allowed in the printed link is PayPal's recorded order reference.
      if (typeof providerOrderId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(providerOrderId)
        || approvalUrl !== `${checkoutOrigin}/checkoutnow?token=${providerOrderId}`
        || credentials.some(value => value && (approvalUrl.includes(value) || orderId.includes(value)))) {
        throw new Error('Unsafe sandbox approval.');
      }
      write(approvalUrl);
      write(`Order ${orderId}`);
      write(instructions[mode]);
    },
    fake(action, orderId) {
      if (!['approve', 'cancel'].includes(action) || !isPaymentUuid(orderId)) throw new Error('Invalid fake checkout.');
      write(`Order ${orderId}`);
      write(`The fake PayPal checkout page ${action === 'approve' ? 'approved' : 'cancelled'} the order.`);
    },
    result({ status, sku, paidOrders, activeEntitlements, revokedEntitlements, ownerActive, passAccess, skinOwned }) {
      if (!ORDER_STATUSES.includes(status) || !isSku(sku)
        || ![paidOrders, activeEntitlements, revokedEntitlements, ownerActive].every(count)
        || !(passAccess === null || PASS_ACCESS.includes(passAccess)) || !(skinOwned === null || typeof skinOwned === 'boolean')) {
        throw new Error('Invalid sandbox result.');
      }
      let line = `Order ${status} (${sku}). Entitlements: ${activeEntitlements} active, ${revokedEntitlements} revoked.`
        + ` Paid orders for this SKU: ${paidOrders}.`;
      if (isSeasonPassSku(sku)) line += ` ${sku === WINTER_PASS_SKU ? 'Winter' : 'Season'} pass access: ${passAccess ?? 'unknown'}.`;
      if (isSkinSku(sku)) line += ` Skin owned: ${skinOwned === null ? 'unknown' : skinOwned ? 'yes' : 'no'}.`;
      write(line);
    },
    events({ completed, refunded }) {
      if (![completed, refunded].every(count)) throw new Error('Invalid sandbox result.');
      write(`Webhook events: ${completed} capture-completed, ${refunded} full-refund.`);
    },
  };
}

async function loadFixture(status) {
  const env = localFixtureEnv(status);
  if (Object.values(env).some(value => typeof value !== 'string' || !value)) throw new Error('Incomplete local backend status.');
  const previous = Object.keys(env).map(name => [name, process.env[name]]);
  Object.assign(process.env, env);
  try {
    return await import('../tests/fixtures/db.ts');
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

async function createBuyer({ account, admin, creation, sql }) {
  const { createDatabase } = await import('../supabase/functions/_shared/backend/database.ts');
  const now = Date.now();
  for (let offset = 0; offset < 60; offset++) {
    const [day, time] = new Date(now + offset * 60_000).toISOString().slice(0, 16).split('T');
    const date = day.replaceAll('-', ''), minute = time.replace(':', '');
    const name = `sandbox-${date}${minute}`; // Gladiator names are unique and limited to 20 characters.
    const [taken] = await sql`select 1 from public.gladiators where normalized_name=${name}`;
    if (taken) continue;
    const buyer = await account('google', `sandbox-${date}-${minute}`);
    const created = await createDatabase(admin).createGladiator({ userId: buyer.id }, creation(name));
    if (!created.ok) throw new Error('Gladiator creation failed.');
    return buyer;
  }
  throw new Error('No sandbox gladiator name was available.');
}

function stagingCli(args) {
  const link = resolve(stagingWorkdir, 'supabase/.temp/project-ref');
  const cache = resolve(stagingWorkdir, 'supabase/.temp/linked-project.json');
  const pathsAreLocal = [link, cache].every(path => realpathSync(path).toLowerCase() === path.toLowerCase());
  if (!pathsAreLocal || readFileSync(link, 'utf8').trim() !== stagingRef) {
    throw new Error('Staging workdir is linked to a different project.');
  }
  const project = JSON.parse(readFileSync(cache, 'utf8'));
  if (project?.ref !== stagingRef || project.name?.toLowerCase() === 'cloudiator') {
    throw new Error('The staging project cache does not identify staging.');
  }
  const cli = resolve(root, 'node_modules/@supabase/cli-windows-x64/bin/supabase.exe');
  const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' };
  for (const name of Object.keys(env)) {
    if (/^(?:PG[A-Z_]+|SUPABASE_(?:PROJECT_ID|PROJECT_REF|PROJECT_HOST|API_URL|DB_URL|DB_PASSWORD|POSTGRES_URL|WORKDIR|ENV|DEBUG))$/i.test(name)) {
      delete env[name];
    }
  }
  try {
    return JSON.parse(execFileSync(cli, [...args, '--project-ref', stagingRef, '--workdir', stagingWorkdir, '--profile', 'supabase', '--agent', 'no'], {
      cwd: stagingWorkdir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45_000, windowsHide: true,
    }));
  } catch {
    // Both streams may contain API keys or test account details.
    throw new Error('Staging CLI request failed.');
  }
}

function stagingQuery(sql) {
  const rows = stagingCli(['db', 'query', '--linked', '--output-format', 'json', sql]);
  if (!Array.isArray(rows)) throw new Error('Invalid staging query result.');
  return rows;
}

async function stagingBackend(credentials) {
  const keys = stagingCli(['projects', 'api-keys', '-o', 'json']);
  function key(name) {
    const matches = Array.isArray(keys) ? keys.filter(row => row?.name === name) : [];
    const value = matches.length === 1 && matches[0].api_key;
    if (typeof value === 'string') {
      const parts = value.split('.');
      if (parts.length === 3 && parts.every(part => /^[\w-]+$/.test(part))) {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (claims?.ref === stagingRef && claims.role === name) return value;
      }
    }
    throw new Error('Staging API key unavailable.');
  }
  const serviceKey = key('service_role'), anonKey = key('anon');
  credentials.push(serviceKey, anonKey);
  const { createClient } = await import('@supabase/supabase-js');
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(45_000) }) } };
  const admin = createClient(stagingUrl, serviceKey, options);
  const auth = createClient(stagingUrl, anonKey, options);
  async function edge(token, body, fn) {
    const response = await fetch(`${stagingUrl}/functions/v1/${fn}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(80_000),
      headers: { 'Content-Type': 'application/json', Origin: stagingOrigin,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(['payment-checkout', 'game-command'].includes(fn) ? { apikey: anonKey } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  async function createAccount() {
    const suffix = randomUUID();
    const email = `sandbox-${suffix}@example.com`;
    const password = randomBytes(32).toString('base64url');
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true,
      user_metadata: { label: 'Cloudiator staging payment test' } });
    const id = data?.user?.id;
    if (error || !isPaymentUuid(id)) throw new Error('Staging account creation failed.');
    const { data: session, error: signInError } = await auth.auth.signInWithPassword({ email, password });
    const token = session?.session?.access_token;
    if (signInError || session?.user?.id !== id || !token) throw new Error('Staging account sign-in failed.');
    credentials.push(email, password, token, session.session.refresh_token);

    // Keep the real hosted session. Install the disposable Google identity required by the production verifier,
    // as the local fixture does. Only the newly admin-created, confirmed test user is eligible.
    const [identity] = stagingQuery(`with fixture_user as (
      update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
        || '{"provider":"google","providers":["google","email"]}'::jsonb, updated_at = now()
      where id = '${id}'::uuid and email = '${email}' and email_confirmed_at is not null and not is_anonymous
      returning id, email
    ), fixture_identity as (
      insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
      select gen_random_uuid(), id, id::text, 'google',
        jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now()
      from fixture_user returning user_id
    ) select user_id from fixture_identity`);
    if (identity?.user_id !== id) throw new Error('Staging Google fixture identity was not created.');
    const result = await edge(token, {
      kind: 'create-character', operationId: randomUUID(), name: `sandbox-${suffix.replaceAll('-', '').slice(0, 12)}`,
      classId: 'guardian', allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 },
    }, 'game-command');
    if (result.status !== 200 || result.body?.ok !== true) throw new Error('Staging gladiator creation failed.');
    return { id, token };
  }
  return { edge, createAccount };
}

function waitForEnter(stop) {
  stop.signal.throwIfAborted();
  const prompt = createInterface({ input: stdin, output: stdout });
  return new Promise((accept, reject) => {
    const close = () => prompt.close();
    prompt.on('SIGINT', () => stop.abort());
    prompt.once('close', () => {
      stop.signal.removeEventListener('abort', close);
      reject(new Error('Sandbox prompt closed.'));
    });
    stop.signal.addEventListener('abort', close, { once: true });
    prompt.question('', () => {
      accept();
      close();
    });
  });
}

function seasonState(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

/** Drive the fake checkout page's link as a buyer would; it answers with a redirect to the return URL. */
async function fakeCheckout(origin, providerOrderId, action) {
  const response = await fetch(fakeCheckoutUrl(origin, providerOrderId, action), { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  await response.body?.cancel();
  if (response.status !== 302) throw new Error('Fake checkout failed.');
}

/** The fake stands in for Avi's dashboard refund: a full refund of the capture, with no webhook delivery. */
async function fakeRefund(origin, captureId) {
  if (typeof captureId !== 'string' || !providerReference.test(captureId)) throw new Error('Invalid fake capture.');
  const response = await fetch(`${fakeOrigin(origin)}/__test/control`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'refund', captureId, deliver: false }),
  });
  const body = await response.json();
  if (response.status !== 200 || body?.ok !== true) throw new Error('Fake refund failed.');
}

/**
 * Local fake target only: publish the seeded Winter pass draft for this case. Returns null when it was not a draft,
 * so the harness never restores a publication it did not make.
 */
async function publishLocalWinterPass(sql) {
  const window = winterPassWindow(Date.now());
  const [row] = await sql`update private.season_passes set starts_at=${window.startsAt}::timestamptz,
    sales_end_at=${window.salesEndAt}::timestamptz, ends_at=${window.endsAt}::timestamptz,
    claims_end_at=${window.claimsEndAt}::timestamptz, status='published'
    where access_sku=${WINTER_PASS_SKU} and status='draft' returning id`;
  return row ? { id: row.id, startsAt: window.startsAt } : null;
}

/** Return the pass to its seeded draft. The guard forbids unpublishing, so it is paused inside this one transaction. */
async function restoreLocalWinterPass(sql, publication) {
  await sql.begin(async q => {
    await q`alter table private.season_passes disable trigger guard_season_pass`;
    const restored = await q`update private.season_passes set status='draft', starts_at=null, sales_end_at=null,
      ends_at=null, claims_end_at=null
      where id=${publication.id} and status='published' and starts_at=${publication.startsAt}::timestamptz returning id`;
    await q`alter table private.season_passes enable trigger guard_season_pass`;
    if (restored.length !== 1) throw new Error('The local Winter pass changed during the case.');
  });
  const [row] = await sql`select (select status from private.season_passes where id=${publication.id}) as status,
    (select tgenabled from pg_trigger where tgrelid='private.season_passes'::regclass and tgname='guard_season_pass') as enabled`;
  return row?.status === 'draft' && row.enabled === 'O';
}

function stagingProviderOrderId(orderId) {
  if (!isPaymentUuid(orderId)) throw new Error('Invalid staging order UUID.');
  const [row] = stagingQuery(`select provider_order_id from private.payment_provider_orders
    where order_id = '${orderId}'::uuid and environment = 'sandbox'`);
  return row?.provider_order_id;
}

function stagingPaymentFingerprint() {
  const tables = ['public.payment_settings', 'public.payment_orders', 'private.payment_provider_orders',
    'public.entitlements', 'private.payment_events', 'private.payment_reversals', 'private.webhook_attempts'];
  // Compare complete row states, including timestamps, without returning provider records or keys to the harness.
  const hashes = tables.map(table => `(select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t))::text, '[]')) from ${table} t)`);
  const [row] = stagingQuery(`select md5(concat(${hashes.join(', ')})) as fingerprint`);
  if (!/^[0-9a-f]{32}$/.test(row?.fingerprint ?? '')) throw new Error('Staging payment snapshot unavailable.');
  return row.fingerprint;
}

function checkoutReply({ status, body }, orderId) {
  if (status !== 200 || body?.ok !== true || !isPaymentUuid(body.orderId) || !ORDER_STATUSES.includes(body.status)
    || (orderId && body.orderId !== orderId)) throw new Error('Checkout request failed.');
  return body;
}

function reconcileReply({ status, body }) {
  if (status !== 200 || body?.checked !== 1 || body.failed !== 0 || body.cleanupOk !== true) {
    throw new Error('Targeted reconciliation failed.');
  }
}

function appendEvidence(record) {
  const line = JSON.stringify(record) + '\n';
  for (const path of [resolve(root, '../logs/p20-payments-sandbox-20261125/results.jsonl'),
    resolve(root, 'codex-evidence/payments-sandbox/results.jsonl')]) {
    try {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, line, 'utf8');
      return;
    } catch {
      // Try the worktree evidence path if the parent logs directory is unavailable.
    }
  }
  throw new Error('Both evidence paths were unavailable.');
}

function finish(record, now) {
  record.finishedAt = now();
  record.ok = record.failures.length === 0;
  try { appendEvidence(record); } catch { record.failures.push('Writing sandbox evidence failed at both paths'); }
  for (const failure of record.failures) console.error(`${failure}.`);
  return record.failures.length === 0 ? 0 : 1;
}

/** Read-only: the staging order, its grant and access, and its verified webhook events. No Edge call, no settings change. */
function readbackCase(record, now) {
  try {
    const output = createOutput(line => console.log(line), []);
    record.after = assessReadback(stagingQuery(readbackQuery(record.orderId, 'sandbox'))[0], 'paid').state;
    const [events] = stagingQuery(eventsQuery(record.orderId));
    output.result(record.after);
    output.events(events ?? {});
    record.events = { completed: events.completed, refunded: events.refunded };
  } catch {
    record.failures.push('Reading the staging order, grant, access and webhook events');
  }
  return finish(record, now);
}

async function main(args) {
  let selection;
  try { selection = parseArgs(args); } catch {
    console.error(usage);
    return 2;
  }
  process.chdir(root);
  const now = () => new Date().toISOString();
  const mode = selection.case;
  const target = selection.target ?? 'local';
  const environment = target === 'fake' ? 'fake' : 'sandbox';
  const record = { target, case: mode, sku: selection.sku ?? null, orderId: null, startedAt: now(),
    returnedAt: null, before: null, after: null, settingsRestored: null, failures: [] };
  if (mode === 'readback') return readbackCase({ ...record, orderId: selection.orderId }, now);
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let sql, lock, settings, lockAcquired, readRow, publication;
  let stage = `Reading the ${target} ${environment} Edge configuration`;
  try {
    const envPath = target === 'staging' ? resolve(stagingWorkdir, '.env.staging.local')
      : target === 'fake' ? '.env.edge.fake.local' : '.env.edge.sandbox.local';
    if (target === 'staging' && realpathSync(envPath).toLowerCase() !== envPath.toLowerCase()) {
      throw new Error('Staging secrets must be in the staging workdir.');
    }
    const env = readLocalEdgeEnv(envPath);
    if (env.PAYPAL_ENV !== environment) throw new Error('Payment mode mismatch.');
    const origins = (env.GAME_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim());
    let status;
    if (target !== 'staging') {
      stage = 'Discovering the local Supabase stack';
      status = localTestStatus();
    }
    if (target !== 'fake') {
      stage = 'Validating the sandbox return origin. Use an exact HTTPS origin in GAME_ALLOWED_ORIGINS';
      const returnOrigin = URL.parse(env.PAYMENT_RETURN_ORIGIN);
      if (returnOrigin?.protocol !== 'https:' || returnOrigin.origin !== env.PAYMENT_RETURN_ORIGIN
        || !origins.includes(returnOrigin.origin) || origins.some(origin => URL.parse(origin)?.origin !== origin)
        || (target === 'staging' && (returnOrigin.origin !== stagingOrigin || origins.length !== 1))) {
        throw new Error('Invalid sandbox return origin.');
      }
    }
    stage = `Validating ${environment} PayPal configuration`;
    // Edge receives SUPABASE_URL from the runtime. The fake check needs the same local origin, never a hosted one.
    const config = paypalConfig(name => env[name] ?? (target === 'fake' && name === 'SUPABASE_URL' ? status.API_URL : undefined), origins);
    if (config.env !== environment) throw new Error('Payment mode mismatch.');
    stage = `Checking the ${environment} reconcile bearer`;
    if ((env.PAYMENT_RECONCILE_SECRET ?? '').length < 32) throw new Error('Missing reconcile bearer.');
    const credentials = [config.clientId, config.clientSecret, config.webhookId, config.merchantId, env.PAYMENT_RECONCILE_SECRET];
    let edge, createAccount, readProviderOrderId, readSeasonState;
    if (target === 'staging') {
      stage = 'Checking the linked staging project and retrieving API keys';
      ({ edge, createAccount } = await stagingBackend(credentials));
      readRow = orderId => stagingQuery(readbackQuery(orderId, environment))[0];
      readProviderOrderId = stagingProviderOrderId;
      readSeasonState = () => seasonState(stagingQuery('select public.season_pass_state(null) as state')[0]?.state);
      stage = 'Checking that staging payment_settings is ready for the case';
      const [paymentSettings] = stagingQuery('select checkout_enabled, environment from public.payment_settings where singleton');
      if (paymentSettings?.environment !== 'sandbox'
        || (!['refund-check', 'forged-webhook'].includes(mode) && paymentSettings.checkout_enabled !== true)) {
        throw new Error('Staging payment settings are not ready.');
      }
    } else {
      const dbTarget = operatorTarget(status.DB_URL, { remote: false });
      const fixture = await loadFixture(status);
      sql = fixture.sql;
      stage = 'Acquiring the sandbox case lock';
      lock = await sql.reserve();
      const [{ acquired }] = await lock`select pg_try_advisory_lock(20261125, 15) as acquired`;
      if (!acquired) throw new Error('Another sandbox case is running.');
      lockAcquired = true;
      stop.signal.throwIfAborted();

      stage = `Saving and opening local ${environment} checkout`;
      const [previousSettings] = await sql`select checkout_enabled, environment from public.payment_settings where singleton`;
      if (!previousSettings) throw new Error('Missing payment settings.');
      stop.signal.throwIfAborted();
      settings = previousSettings;
      await sql`update public.payment_settings set checkout_enabled=true, environment=${environment} where singleton`;

      credentials.push(status.ANON_KEY, status.SERVICE_ROLE_KEY, status.JWT_SECRET, status.DB_URL, dbTarget.password);
      edge = (token, body, fn) => fixture.directEdge(token, body, config.returnOrigin, fn,
        fn === 'payment-checkout' ? status.ANON_KEY : undefined);
      createAccount = () => createBuyer(fixture);
      readRow = async orderId => (await sql.unsafe(readbackQuery(orderId, environment)))[0];
      readSeasonState = async () => seasonState((await sql`select public.season_pass_state(null) as state`)[0]?.state);
      readProviderOrderId = async orderId => {
        const [provider] = await sql`select provider_order_id from private.payment_provider_orders
          where order_id=${orderId} and environment=${environment}`;
        return provider?.provider_order_id;
      };
      if (target === 'fake') {
        // The case's own setup: a pass case needs the seeded draft on sale; the finally block restores the draft.
        let passCase = mode === 'buy' && isSeasonPassSku(selection.sku);
        if (mode === 'refund-check') {
          const [order] = await sql`select sku from public.payment_orders where id=${selection.orderId} and environment='fake'`;
          passCase = isSeasonPassSku(order?.sku);
        }
        if (passCase) {
          stage = 'Publishing the local Winter pass draft for this case';
          publication = await publishLocalWinterPass(sql);
        }
      }
    }
    const output = createOutput(line => console.log(line), credentials);
    stop.signal.throwIfAborted();

    if (mode === 'forged-webhook') {
      stage = 'Reading staging payment state before the unsigned webhook';
      const before = stagingPaymentFingerprint();
      stop.signal.throwIfAborted();
      stage = 'Posting the unsigned capture-completed event';
      const { status, body } = await edge(undefined, {
        id: `sandbox-test-${randomUUID()}`, event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: { id: `sandbox-test-${randomUUID()}`, status: 'COMPLETED' },
      }, 'payment-webhook');
      stage = 'Checking that the unsigned webhook left staging payment state unchanged';
      const unchanged = before === stagingPaymentFingerprint();
      const refused = rejectedBareWebhook({ status, body });
      record.webhook = { refused, unchanged };
      if (!refused || !unchanged) throw new Error('Unsigned webhook check failed.');
      console.log('Bare webhook refused with HTTP 401. Staging payment rows unchanged.');
    } else if (mode === 'refund-check') {
      stage = `Finding the paid ${environment} order and its entitlement`;
      record.orderId = selection.orderId;
      const row = await readRow(record.orderId);
      const paid = assessReadback(row, 'paid'), refunded = assessReadback(row, 'refunded');
      record.before = paid.state;
      if (!paid.ok && !refunded.ok) throw new Error('Order cannot be checked for refund.');
      stop.signal.throwIfAborted();
      if (target === 'fake') {
        stage = 'Refunding the capture in full on the fake PayPal server';
        if (!paid.ok) throw new Error('The fake refund needs a paid order.');
        const [provider] = await sql`select capture_id from private.payment_provider_orders
          where order_id=${record.orderId} and environment='fake'`;
        await fakeRefund(config.checkoutOrigin, provider?.capture_id);
      }
      stage = `Reconciling the ${environment} refund`;
      reconcileReply(await edge(env.PAYMENT_RECONCILE_SECRET, { orderId: record.orderId }, 'payment-reconcile'));
    } else {
      if (isSeasonPassSku(selection.sku)) {
        stage = 'Checking that the Winter pass is on sale with checkout open';
        if (!saleOpen(await readSeasonState(), selection.sku)) throw new Error('The Winter pass is not on sale.');
      }
      stage = `Creating the ${target} test account and gladiator`;
      const buyer = await createAccount();
      credentials.push(buyer.token);
      stop.signal.throwIfAborted();
      stage = 'Opening checkout through payment-checkout';
      const checkout = body => edge(buyer.token, body, 'payment-checkout');
      const order = checkoutReply(await checkout({ action: 'create', sku: selection.sku }));
      record.orderId = order.orderId;
      const opened = assessReadback(await readRow(order.orderId), 'open');
      record.before = opened.state;
      if (!opened.ok || order.status !== 'open' || opened.state.sku !== selection.sku) throw new Error('Order did not open.');
      const providerOrderId = await readProviderOrderId(record.orderId);
      if (target === 'fake') {
        stage = 'Using the fake PayPal checkout page';
        const action = mode === 'cancel' ? 'cancel' : 'approve';
        await fakeCheckout(config.checkoutOrigin, providerOrderId, action);
        output.fake(action, record.orderId);
      } else {
        output.approval(mode, { ...order, providerOrderId });
        stage = 'Waiting for Avi to finish on PayPal';
        await waitForEnter(stop);
      }
      stop.signal.throwIfAborted();
      record.returnedAt = now();
      if (mode === 'abandon') {
        stage = 'Reconciling the approved order without a checkout return';
        reconcileReply(await edge(env.PAYMENT_RECONCILE_SECRET, { orderId: record.orderId }, 'payment-reconcile'));
      } else {
        stage = 'Sending the checkout return';
        checkoutReply(await checkout({ action: mode === 'cancel' ? 'cancel' : 'capture', orderId: record.orderId }), record.orderId);
      }
    }

    if (mode !== 'forged-webhook') {
      stage = `Checking the final ${environment} order, grant and access`;
      const expected = mode === 'cancel' ? 'cancelled' : mode === 'refund-check' ? 'refunded' : 'paid';
      let result = assessReadback(await readRow(record.orderId), expected);
      // A server capture from PayPal's approval webhook can still be finishing when the buyer returns.
      const webhookDeadline = Date.now() + 25_000;
      while (expected === 'paid' && Date.now() < webhookDeadline && ['open', 'capturing', 'pending'].includes(result.state.status)) {
        await delay(2_000, undefined, { signal: stop.signal });
        result = assessReadback(await readRow(record.orderId), expected);
      }
      record.after = result.state;
      output.result(result.state);
      if (!result.ok) throw new Error('Sandbox result differed from expected.');
    }
  } catch {
    record.failures.push(stop.signal.aborted ? 'Sandbox case interrupted' : stage);
    if (readRow && record.orderId && !record.after) {
      try { record.after = assessReadback(await readRow(record.orderId), 'paid').state; } catch { /* Preserve the original failure. */ }
    }
  } finally {
    if (publication) {
      record.winterPassRestored = false;
      try { record.winterPassRestored = await restoreLocalWinterPass(sql, publication); } catch { /* Reported below. */ }
      if (!record.winterPassRestored) record.failures.push('Restoring the local Winter pass draft failed. Check private.season_passes');
    }
    if (settings) {
      record.settingsRestored = false;
      try {
        const [{ checkout_enabled, environment }] = await sql`update public.payment_settings
          set checkout_enabled=${settings.checkout_enabled}, environment=${settings.environment} where singleton
          returning checkout_enabled, environment`;
        record.settingsRestored = checkout_enabled === settings.checkout_enabled && environment === settings.environment;
      } catch { /* Report only the failed cleanup stage. */ }
      if (!record.settingsRestored) record.failures.push('Restoring local payment_settings failed. Check the singleton before another case');
    }
    if (sql) {
      if (lock) {
        try {
          if (lockAcquired) await lock`select pg_advisory_unlock(20261125, 15)`;
          lock.release();
        } catch { record.failures.push('Releasing the sandbox case lock failed'); }
      }
      try { await sql.end({ timeout: 5 }); } catch { record.failures.push('Closing local SQL failed'); }
    }
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  return finish(record, now);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = await main(process.argv.slice(2)); } catch {
    console.error('Sandbox harness failed.');
    process.exitCode = 1;
  }
}
