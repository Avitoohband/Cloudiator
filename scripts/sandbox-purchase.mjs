import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { paypalConfig } from '../supabase/functions/_shared/backend/paypal.ts';
import { isPaymentUuid, isSku, ORDER_STATUSES } from '../supabase/functions/_shared/contracts/payments.ts';
import { localFixtureEnv, localTestStatus, readLocalEdgeEnv } from './local-test-backend.mjs';
import { operatorTarget } from './operator-db.mjs';

const usage = 'Usage: node scripts/sandbox-purchase.mjs [--target staging] buy <supporter-banner|camp-dog|bag-slots> | cancel | abandon | refund-check <orderId>\n'
  + '       node scripts/sandbox-purchase.mjs --target staging forged-webhook';
const root = fileURLToPath(new URL('../', import.meta.url));
const stagingRef = 'zfjmhzhpzmfomedkxbhl';
const stagingUrl = `https://${stagingRef}.supabase.co`;
const stagingWorkdir = 'C:\\Avi\\Studies\\Projects\\Cloudiator\\staging-workdir';
const stagingOrigin = 'https://example.com';
const checkoutOrigin = 'https://www.sandbox.paypal.com';
const instructions = {
  buy: 'Open the URL in one tab. Sign in as the sandbox buyer and approve, or try “Pay with Debit or Credit Card” if offered. Press Enter here after PayPal redirects.',
  cancel: 'Open the URL and choose PayPal’s cancel or return option before approving. Press Enter here after PayPal redirects.',
  abandon: 'Open the URL, sign in as the sandbox buyer and approve. Close that tab after approval, then press Enter here to run reconciliation.',
};

export function parseArgs(args) {
  const targetIndex = args.indexOf('--target');
  if (targetIndex !== -1 && args[targetIndex + 1] !== 'staging') throw new Error(usage);
  const target = targetIndex === -1 ? {} : { target: 'staging' };
  const [mode, value, ...extra] = targetIndex === -1 ? args : [...args.slice(0, targetIndex), ...args.slice(targetIndex + 2)];
  if (!extra.length && mode === 'buy' && isSku(value)) return { ...target, case: mode, sku: value };
  if (!extra.length && mode === 'refund-check' && isPaymentUuid(value)) return { ...target, case: mode, orderId: value.toLowerCase() };
  if (value === undefined && !extra.length && (mode === 'cancel' || mode === 'abandon')) return { ...target, case: mode, sku: 'supporter-banner' };
  if (target.target === 'staging' && mode === 'forged-webhook' && value === undefined) return { ...target, case: mode };
  throw new Error(usage);
}

export function rejectedBareWebhook({ status, body }) {
  return status === 401 && body?.ok === false && body.code === 'unauthenticated';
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
    result({ status, activeEntitlements, revokedEntitlements }) {
      if (!ORDER_STATUSES.includes(status) || ![0, 1].includes(activeEntitlements) || ![0, 1].includes(revokedEntitlements)) {
        throw new Error('Invalid sandbox result.');
      }
      write(`Order ${status}. Entitlements: ${activeEntitlements} active, ${revokedEntitlements} revoked.`);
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

async function snapshot(sql, orderId) {
  const [row] = await sql`select o.status, e.status as entitlement_status, e.revoke_reason = 'refund' as refunded
    from public.payment_orders o left join public.entitlements e on e.order_id = o.id
    where o.id=${orderId} and o.environment='sandbox'`;
  return orderSnapshot(row);
}

function orderSnapshot(row) {
  if (!row || !ORDER_STATUSES.includes(row.status)) throw new Error('Sandbox order unavailable.');
  return { status: row.status, activeEntitlements: Number(row.entitlement_status === 'active'),
    revokedEntitlements: Number(row.entitlement_status === 'revoked'), refunded: row.refunded === true };
}

function stagingSnapshot(orderId) {
  if (!isPaymentUuid(orderId)) throw new Error('Invalid staging order UUID.');
  const [row] = stagingQuery(`select o.status, e.status as entitlement_status, e.revoke_reason = 'refund' as refunded
    from public.payment_orders o left join public.entitlements e on e.order_id = o.id
    where o.id = '${orderId}'::uuid and o.environment = 'sandbox'`);
  return orderSnapshot(row);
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

function matches(state, status) {
  return state.status === status && state.activeEntitlements === Number(status === 'paid')
    && state.revokedEntitlements === Number(status === 'refunded') && (status !== 'refunded' || state.refunded);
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
  const record = { target, case: mode, sku: selection.sku ?? null, orderId: null, startedAt: now(),
    returnedAt: null, before: null, after: null, settingsRestored: null, failures: [] };
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let sql, lock, settings, lockAcquired, readSnapshot;
  let stage = `Reading the ${target} sandbox Edge configuration`;
  try {
    const envPath = target === 'staging' ? resolve(stagingWorkdir, '.env.staging.local') : '.env.edge.sandbox.local';
    if (target === 'staging' && realpathSync(envPath).toLowerCase() !== envPath.toLowerCase()) {
      throw new Error('Staging secrets must be in the staging workdir.');
    }
    const env = readLocalEdgeEnv(envPath);
    if (env.PAYPAL_ENV !== 'sandbox') throw new Error('Sandbox mode required.');
    const origins = (env.GAME_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim());
    stage = 'Validating the sandbox return origin. Use an exact HTTPS origin in GAME_ALLOWED_ORIGINS';
    const returnOrigin = URL.parse(env.PAYMENT_RETURN_ORIGIN);
    if (returnOrigin?.protocol !== 'https:' || returnOrigin.origin !== env.PAYMENT_RETURN_ORIGIN
      || !origins.includes(returnOrigin.origin) || origins.some(origin => URL.parse(origin)?.origin !== origin)
      || (target === 'staging' && (returnOrigin.origin !== stagingOrigin || origins.length !== 1))) {
      throw new Error('Invalid sandbox return origin.');
    }
    stage = 'Validating sandbox PayPal configuration';
    const config = paypalConfig(name => env[name], origins);
    stage = 'Checking the sandbox reconcile bearer';
    if ((env.PAYMENT_RECONCILE_SECRET ?? '').length < 32) throw new Error('Missing reconcile bearer.');
    const credentials = [config.clientId, config.clientSecret, config.webhookId, config.merchantId, env.PAYMENT_RECONCILE_SECRET];
    let edge, createAccount, readProviderOrderId;
    if (target === 'staging') {
      stage = 'Checking the linked staging project and retrieving API keys';
      ({ edge, createAccount } = await stagingBackend(credentials));
      readSnapshot = stagingSnapshot;
      readProviderOrderId = stagingProviderOrderId;
      stage = 'Checking that staging payment_settings is ready for the case';
      const [paymentSettings] = stagingQuery('select checkout_enabled, environment from public.payment_settings where singleton');
      if (paymentSettings?.environment !== 'sandbox'
        || (!['refund-check', 'forged-webhook'].includes(mode) && paymentSettings.checkout_enabled !== true)) {
        throw new Error('Staging payment settings are not ready.');
      }
    } else {
      stage = 'Discovering the local Supabase stack';
      const status = localTestStatus();
      const dbTarget = operatorTarget(status.DB_URL, { remote: false });
      const fixture = await loadFixture(status);
      sql = fixture.sql;
      stage = 'Acquiring the sandbox case lock';
      lock = await sql.reserve();
      const [{ acquired }] = await lock`select pg_try_advisory_lock(20261125, 15) as acquired`;
      if (!acquired) throw new Error('Another sandbox case is running.');
      lockAcquired = true;
      stop.signal.throwIfAborted();

      stage = 'Saving and opening local sandbox checkout';
      const [previousSettings] = await sql`select checkout_enabled, environment from public.payment_settings where singleton`;
      if (!previousSettings) throw new Error('Missing payment settings.');
      stop.signal.throwIfAborted();
      settings = previousSettings;
      await sql`update public.payment_settings set checkout_enabled=true, environment='sandbox' where singleton`;

      credentials.push(status.ANON_KEY, status.SERVICE_ROLE_KEY, status.JWT_SECRET, status.DB_URL, dbTarget.password);
      edge = (token, body, fn) => fixture.directEdge(token, body, config.returnOrigin, fn,
        fn === 'payment-checkout' ? status.ANON_KEY : undefined);
      createAccount = () => createBuyer(fixture);
      readSnapshot = orderId => snapshot(sql, orderId);
      readProviderOrderId = async orderId => {
        const [provider] = await sql`select provider_order_id from private.payment_provider_orders
          where order_id=${orderId} and environment='sandbox'`;
        return provider?.provider_order_id;
      };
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
      stage = 'Finding the paid sandbox order and its entitlement';
      record.before = await readSnapshot(selection.orderId);
      record.orderId = selection.orderId;
      if (!matches(record.before, 'paid') && !matches(record.before, 'refunded')) throw new Error('Order cannot be checked for refund.');
      stop.signal.throwIfAborted();
      stage = 'Reconciling the sandbox refund';
      reconcileReply(await edge(env.PAYMENT_RECONCILE_SECRET, { orderId: record.orderId }, 'payment-reconcile'));
    } else {
      stage = `Creating the ${target} sandbox account and gladiator`;
      const buyer = await createAccount();
      credentials.push(buyer.token);
      stop.signal.throwIfAborted();
      stage = 'Opening checkout through payment-checkout';
      const checkout = body => edge(buyer.token, body, 'payment-checkout');
      const order = checkoutReply(await checkout({ action: 'create', sku: selection.sku }));
      record.before = await readSnapshot(order.orderId);
      record.orderId = order.orderId;
      if (!matches(record.before, 'open') || order.status !== 'open') throw new Error('Order did not open.');
      output.approval(mode, { ...order, providerOrderId: await readProviderOrderId(record.orderId) });
      stage = 'Waiting for Avi to finish on PayPal';
      await waitForEnter(stop);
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
      stage = 'Checking the final sandbox order and entitlement';
      record.after = await readSnapshot(record.orderId);
      const expected = mode === 'cancel' ? 'cancelled' : mode === 'refund-check' ? 'refunded' : 'paid';
      const webhookDeadline = Date.now() + 25_000;
      while (target === 'staging' && expected === 'paid' && Date.now() < webhookDeadline
        && ['open', 'capturing', 'pending'].includes(record.after.status)) {
        await delay(2_000, undefined, { signal: stop.signal });
        record.after = await readSnapshot(record.orderId);
      }
      output.result(record.after);
      if (!matches(record.after, expected)) throw new Error('Sandbox result differed from expected.');
    }
  } catch {
    record.failures.push(stop.signal.aborted ? 'Sandbox case interrupted' : stage);
    if (readSnapshot && record.orderId && record.before && !record.after) {
      try { record.after = await readSnapshot(record.orderId); } catch { /* Preserve the original failure. */ }
    }
  } finally {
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
  record.finishedAt = now();
  record.ok = record.failures.length === 0;
  try { appendEvidence(record); } catch { record.failures.push('Writing sandbox evidence failed at both paths'); }
  for (const failure of record.failures) console.error(`${failure}.`);
  return record.failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = await main(process.argv.slice(2)); } catch {
    console.error('Sandbox harness failed.');
    process.exitCode = 1;
  }
}
