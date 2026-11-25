import { spawnSync } from 'node:child_process';
import { localFixtureEnv, localTestStatus, readLocalEdgeEnv } from './local-test-backend.mjs';

// Discover only this checkout's local stack. Never accept a hosted database override.
const status = localTestStatus();
// Read the same ignored file as the local Edge runtime and pass only the test credentials in memory.
const edgeEnvPath = process.env.CLOUDIATOR_EDGE_ENV ?? '.env.edge.local';
const edgeEnv = readLocalEdgeEnv(edgeEnvPath, { optional: process.env.CLOUDIATOR_EDGE_ENV === undefined });
const fakePayments = edgeEnv.PAYPAL_ENV === 'fake';
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.db.config.ts', ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, ...localFixtureEnv(status),
    LOCAL_WORKER_SECRET: edgeEnv.GAME_WORKER_SECRET ?? '',
    LOCAL_PAYMENT_RECONCILE_SECRET: edgeEnv.PAYMENT_RECONCILE_SECRET ?? '',
    LOCAL_FAKE_PAYPAL: fakePayments ? 'true' : '',
    LOCAL_FAKE_PAYPAL_CLIENT_SECRET: fakePayments ? (edgeEnv.PAYPAL_CLIENT_SECRET ?? '') : '' },
});
process.exit(result.status ?? 1);
