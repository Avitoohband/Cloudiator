import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/make-fake-payment-env.mjs', import.meta.url));
const fakeValues = {
  PAYPAL_ENV: 'fake',
  PAYPAL_API_BASE: 'http://host.docker.internal:54399',
  PAYPAL_CHECKOUT_ORIGIN: 'http://127.0.0.1:54399',
  PAYPAL_CLIENT_ID: 'fake-client',
  PAYPAL_WEBHOOK_ID: 'fake-webhook',
  PAYPAL_MERCHANT_ID: 'FAKEMERCHANT01',
  PAYMENT_RETURN_ORIGIN: 'http://127.0.0.1:3000',
};

describe('make-fake-payment-env', () => {
  let cwd: string;
  const run = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  const local = () => join(cwd, '.env.edge.local');
  const fake = () => join(cwd, '.env.edge.fake.local');

  beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'fake-payment-env-')); });
  afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

  it('copies non-payment lines verbatim and replaces every payment setting without reporting values', () => {
    const kept = '# Local Edge sample\r\n\r\nGAME_ALLOWED_ORIGINS=http://127.0.0.1:3000\r\nOTHER="first line\r\nPAYPAL is plain text"\r\nGAME_WORKER_SECRET=worker-fixture-value';
    const sample = '\uFEFFexport   PAYPAL_ENV = sandbox\r\nPAYPAL_CLIENT_ID=old-fixture-id\r\n'
      + 'PAYPAL_CLIENT_ID=old-duplicate-id\r\nPAYPAL_CLIENT_SECRET="old-fixture-first\r\nold-fixture-second"\r\n'
      + '# PAYPAL_MERCHANT_ID=old-fixture-merchant\r\nPAYMENT_RECONCILE_SECRET_NEXT=old-fixture-next\r\n' + kept;
    writeFileSync(local(), sample);

    const first = run();
    expect(first.status).toBe(0);
    expect(first.stderr).toBe('');
    expect(first.stdout.trim().split(/\r?\n/).sort()).toEqual([
      ...Object.keys(fakeValues), 'PAYPAL_CLIENT_SECRET', 'PAYMENT_RECONCILE_SECRET',
    ].sort());
    const written = readFileSync(fake(), 'utf8');
    expect(written.startsWith('\uFEFF' + kept + '\r\n')).toBe(true);
    expect(written.includes('old-')).toBe(false);
    const values = parseEnv(written.slice(1));
    expect(values).toMatchObject(fakeValues);
    expect(values.PAYPAL_CLIENT_SECRET).toMatch(/^[\da-f]{64}$/);
    expect(values.PAYMENT_RECONCILE_SECRET).toMatch(/^[\da-f]{48}$/);
    expect(readFileSync(local(), 'utf8')).toBe(sample);

    expect(run().status).toBe(0);
    const regenerated = parseEnv(readFileSync(fake(), 'utf8').slice(1));
    expect(regenerated.PAYPAL_CLIENT_SECRET).not.toBe(values.PAYPAL_CLIENT_SECRET);
    expect(regenerated.PAYMENT_RECONCILE_SECRET).not.toBe(values.PAYMENT_RECONCILE_SECRET);
    expect(readFileSync(local(), 'utf8')).toBe(sample);
  });

  it('fails without creating a fake file or echoing a malformed payment value', () => {
    writeFileSync(local(), 'PAYPAL_CLIENT_SECRET="synthetic-unclosed-value');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('Could not generate the local fake payment environment.');
    expect(existsSync(fake())).toBe(false);
  });
});
