// Writes .env.edge.sandbox.local for the PayPal sandbox test (payments Task 15) from .env.edge.local, in memory only.
// Keeps every non-payment line and Avi's sandbox PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET and PAYPAL_MERCHANT_ID; replaces
// the other PAYPAL_* / PAYMENT_* lines with the sandbox settings and fresh callback and reconcile secrets. Prints variable NAMES only,
// never values, and never changes .env.edge.local. Usage: node scripts/make-sandbox-payment-env.mjs [returnOrigin] [webhookId]
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const source = '.env.edge.local';
const target = '.env.edge.sandbox.local';
const kept = new Set(['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID']);
const assignment = /^[\t ]*(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_]*)[\t ]*=/;
const returnOrigin = process.argv[2] ?? 'http://127.0.0.1:3000';
const webhookId = process.argv[3] ?? 'pending-part-b';

try {
  const contents = readFileSync(source, 'utf8').replace(/^﻿/, '');
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  const lines = contents.split(/\r?\n/);
  const out = [];
  const found = new Set();
  for (const line of lines) {
    const name = assignment.exec(line)?.[1];
    if (name === 'GAME_ALLOWED_ORIGINS') {
      // The sandbox return must be an allowed HTTPS origin; add it to this copy only (the source file is unchanged).
      const value = line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
      const origins = value.split(/[,\s]+/).filter(Boolean);
      if (!origins.includes(returnOrigin)) origins.push(returnOrigin);
      out.push(`GAME_ALLOWED_ORIGINS=${origins.join(',')}`);
      continue;
    }
    if (name && /^(?:PAYPAL|PAYMENT)_/.test(name)) {
      if (kept.has(name) && !found.has(name)) { out.push(line); found.add(name); }
      continue;
    }
    out.push(line);
  }
  const missing = [...kept].filter(name => !found.has(name));
  if (missing.length) throw Error(`missing in ${source}: ${missing.join(', ')}`);
  const added = {
    PAYPAL_ENV: 'sandbox',
    PAYPAL_WEBHOOK_ID: webhookId,
    PAYMENT_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
    PAYMENT_RETURN_ORIGIN: returnOrigin,
    PAYMENT_RECONCILE_SECRET: randomBytes(24).toString('hex'),
  };
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [name, value] of Object.entries(added)) out.push(`${name}=${value}`);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, out.join(newline) + newline, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(['kept: ' + [...kept].join(', '), 'set: ' + Object.keys(added).join(', ')].join('\n'));
} catch (error) {
  console.error('Could not write the sandbox payment environment: ' + (error instanceof Error && error.message.startsWith('missing') ? error.message : 'read or write failed'));
  process.exitCode = 1;
}
