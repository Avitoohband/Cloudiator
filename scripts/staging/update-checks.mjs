import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Checks behind scripts/staging/update-2-0.ps1 (2.0 Sandbox repeat on staging, M42 -> M47). Each reads the CLI's JSON
// and answers with one line that names only migrations, functions, secret names or dates: never a value or digest.

/** M43-M47, the migrations production received in 2.0 and 2.0.1 after the staging copy's M42. */
export const NEW_MIGRATIONS = ['20261125191248_friends_parties.sql', '20261129105119_content_2_0.sql',
  '20261129131256_security_2.sql', '20261202135417_quality_title.sql', '20261202165635_pve30_in_flight.sql'];
export const FUNCTIONS = ['game-command', 'game-worker', 'game-info', 'season-pass', 'crossovers', 'payment-checkout',
  'payment-webhook', 'payment-reconcile'];
const PAYMENT_FUNCTIONS = ['payment-checkout', 'payment-webhook', 'payment-reconcile'];
/** The Edge settings each function requires at start (`required(...)` in its index.ts and `paypalConfig`). */
const SECRET_USES = {
  GAME_ALLOWED_ORIGINS: FUNCTIONS.filter(name => name !== 'game-worker'),
  PAYPAL_ENV: PAYMENT_FUNCTIONS, PAYPAL_CLIENT_ID: PAYMENT_FUNCTIONS, PAYPAL_CLIENT_SECRET: PAYMENT_FUNCTIONS,
  PAYPAL_MERCHANT_ID: PAYMENT_FUNCTIONS, PAYPAL_WEBHOOK_ID: PAYMENT_FUNCTIONS, PAYMENT_RETURN_ORIGIN: PAYMENT_FUNCTIONS,
  PAYMENT_RECONCILE_SECRET: ['payment-reconcile'],
  PAYMENT_WEBHOOK_SECRET: ['payment-webhook'],
};
/** Supabase supplies these to every function; a listing without them is reported, not treated as a missing setting. */
const PLATFORM_SECRETS = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const NOT_FOR_RUN = { GAME_WORKER_SECRET: ['game-worker'] };
/** In Sandbox these must be absent or equal the Sandbox endpoints; a digest cannot show which, so name them. */
const SANDBOX_FIXED = ['PAYPAL_API_BASE', 'PAYPAL_CHECKOUT_ORIGIN'];
const HOUR_S = 3600;
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const safe = value => typeof value === 'string' && /^[\w.-]{1,80}$/.test(value) ? value : '?';
const emptyList = value => Array.isArray(value) && value.length === 0;

export function checkPushSummary(summary, { dryRun }) {
  const listed = record(summary) && Array.isArray(summary.migrations) ? summary.migrations : [];
  const ok = record(summary) && summary._tag === undefined && summary.dryRun === dryRun && summary.upToDate === false
    && listed.join('\n') === NEW_MIGRATIONS.join('\n') && emptyList(summary.seeds) && emptyList(summary.roles)
    && summary.message === 'Finished supabase db push.';
  const step = dryRun ? 'dry run' : 'push';
  return { ok, message: ok ? `OK ${step}: ${listed.join(', ')}; no seeds or roles.`
    : `STOP ${step} did not list exactly M43-M47 with no seeds or roles (listed: ${listed.map(safe).join(', ') || 'none'}).` };
}

export function checkHistory(list, expectedVersions) {
  const expected = Array.isArray(expectedVersions) ? expectedVersions : [];
  const rows = record(list) && Array.isArray(list.migrations) ? list.migrations : [];
  const newVersions = NEW_MIGRATIONS.map(name => name.slice(0, 14));
  const ok = expected.length === 47 && expected.slice(-5).join() === newVersions.join() && rows.length === expected.length
    && rows.every((row, index) => record(row) && row.local === expected[index] && row.remote === expected[index]);
  const applied = rows.filter(row => record(row) && row.remote).length;
  return { ok, message: ok ? `OK linked history: ${rows.length} migrations applied, last ${expected.at(-1)}.`
    : `STOP linked history differs from the 47 staged migrations (${rows.length} listed, ${applied} applied remotely).` };
}

export function secretNames(value) {
  const rows = Array.isArray(value) ? value : record(value) && Array.isArray(value.secrets) ? value.secrets : null;
  if (!rows) throw new Error('Unexpected secret listing.');
  return rows.map(row => {
    if (!record(row) || typeof row.name !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(row.name)) throw new Error('Unexpected secret listing.');
    return row.name;
  });
}

export function secretReport(names) {
  const present = new Set(names);
  const absent = uses => Object.entries(uses).filter(([name]) => !present.has(name)).map(([name, functions]) => ({ name, functions }));
  return { missing: absent(SECRET_USES), notForRun: absent(NOT_FOR_RUN), unlisted: PLATFORM_SECRETS.filter(name => !present.has(name)),
    warnings: SANDBOX_FIXED.filter(name => present.has(name))
      .map(name => `${name} is set: it must equal the Sandbox endpoint, or the payment functions refuse to start.`) };
}

export function formatSecretReport(report) {
  const lines = report.missing.length ? report.missing.map(({ name, functions }) => `MISSING ${name} (${functions.join(', ')})`)
    : [`OK every setting the payment and game functions need is set (${Object.keys(SECRET_USES).length} names).`];
  if (report.notForRun.length) {
    lines.push(`not needed for the Sandbox run: ${report.notForRun.map(({ name, functions }) => `${name} (${functions.join(', ')})`).join(', ')}`);
  }
  if (report.unlisted.length) lines.push(`not listed (Supabase normally supplies them): ${report.unlisted.join(', ')}`);
  return [...lines, ...report.warnings.map(warning => `WARNING ${warning}`)].join('\n');
}

export function checkFunctions(list, sinceMs) {
  const rows = Array.isArray(list) ? list : [];
  const found = FUNCTIONS.map(slug => rows.filter(row => record(row) && row.slug === slug));
  const ok = found.every(matches => matches.length === 1 && matches[0].status === 'ACTIVE' && Number(matches[0].updated_at) >= sinceMs);
  const lines = FUNCTIONS.map((slug, index) => {
    const row = found[index][0];
    return row ? `${slug} v${Number(row.version) || '?'} ${safe(row.status)}${Number(row.updated_at) >= sinceMs ? '' : ' (not updated by this deploy)'}`
      : `${slug} missing`;
  });
  return { ok, message: [ok ? 'OK all eight functions are active and were updated by this deploy.'
    : 'STOP not every function is active and updated by this deploy.', ...lines].join('\n') };
}

/** Staging-only publication boundaries in UTC epoch seconds (payments.md "Publishing the Winter pass"). */
export function passWindow(text, nowMs) {
  const match = typeof text === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : null;
  const startMs = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN;
  if (!match || new Date(startMs).toISOString().slice(0, 10) !== text) throw new Error('Use a UTC start date as YYYY-MM-DD.');
  const startsAt = startMs / 1000;
  const window = { startsAt, salesEndAt: startsAt + 624 * HOUR_S, endsAt: startsAt + 672 * HOUR_S, claimsEndAt: startsAt + 840 * HOUR_S };
  return { ok: startsAt * 1000 <= nowMs && nowMs < window.salesEndAt * 1000, ...window };
}

export function checkPublication(rows, window) {
  const epoch = value => typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
  const row = Array.isArray(rows) && rows.length === 1 && record(rows[0]) ? rows[0] : null;
  const ok = !!row && row.access_sku === 'season-pass-winter' && row.status === 'published'
    && epoch(row.starts_at_s) === window.startsAt && epoch(row.sales_end_at_s) === window.salesEndAt
    && epoch(row.ends_at_s) === window.endsAt && epoch(row.claims_end_at_s) === window.claimsEndAt;
  const iso = seconds => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
  return { ok, message: ok ? `OK Winter pass published: starts ${iso(window.startsAt)}, sales end ${iso(window.salesEndAt)}, `
    + `ends ${iso(window.endsAt)}, claims end ${iso(window.claimsEndAt)}.`
    : `STOP the publication returned ${Array.isArray(rows) ? rows.length : 'no'} row(s), not one published Winter pass with these dates`
      + ' (an already published pass returns none: read it with -Mode pass-state).' };
}

function stdinJson() {
  try { return JSON.parse(readFileSync(0, 'utf8').replace(/^﻿/, '')); } catch { return undefined; }
}

function main([check, argument]) {
  let result;
  if (check === 'push-summary' && ['dry-run', 'push'].includes(argument)) result = checkPushSummary(stdinJson(), { dryRun: argument === 'dry-run' });
  else if (check === 'history' && /^\d{14}(?:,\d{14})*$/.test(argument ?? '')) result = checkHistory(stdinJson(), argument.split(','));
  else if (check === 'functions' && /^\d+$/.test(argument ?? '')) result = checkFunctions(stdinJson(), Number(argument));
  else if (check === 'secrets' && argument === undefined) {
    let names;
    try { names = secretNames(stdinJson()); } catch { return { code: 1, text: 'STOP the secret listing was not a list of names.' }; }
    const report = secretReport(names);
    result = { ok: report.missing.length === 0, message: formatSecretReport(report) };
  } else if (check === 'pass-window' || check === 'publication') {
    let window;
    try { window = passWindow(argument, Date.now()); } catch { return { code: 2, text: 'Use a UTC start date as YYYY-MM-DD.' }; }
    result = check === 'publication' ? checkPublication(stdinJson(), window)
      : { ok: window.ok, message: window.ok ? `OK ${argument} opens the sale now (sales end in ${Math.ceil((window.salesEndAt * 1000 - Date.now()) / 86_400_000)} days).`
        : `STOP ${argument} does not put the Winter pass on sale now: use a UTC date from 25 days ago up to today.` };
  } else {
    return { code: 2, text: 'Usage: node scripts/staging/update-checks.mjs push-summary dry-run|push | history <versions> | functions <sinceMs> | secrets | pass-window <date> | publication <date>' };
  }
  return { code: result.ok ? 0 : 1, text: result.message };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  // stdout only: update-2-0.ps1 drops native stderr, and nothing here can carry a secret.
  const { code, text } = main(process.argv.slice(2));
  console.log(text);
  process.exitCode = code;
}
