import { startFakePayPal } from '../tests/fixtures/fake-paypal.mjs';

// The database tests reach the fake PayPal server when the selected Edge env is the fake one. The 5 Dec 2026 gate failed
// payments-edge.test.ts with ECONNREFUSED on 54399 because nobody had started it, so `npm run test:db` (and the gate's
// database stage) now starts it with the same Edge env, checks /health, and stops it after the tests.

/** The fake server's port: the port of the checkout origin the Edge functions send buyers to. */
export function fakePayPalPort(edgeEnv) {
  const origin = URL.parse(edgeEnv.PAYPAL_CHECKOUT_ORIGIN ?? '');
  return origin?.port ? Number(origin.port) : 54399;
}

async function healthy(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5_000) });
    return response.status === 200 && (await response.json())?.ok === true;
  } catch { return false; }
}

/**
 * Runs `run` with the fake PayPal server up when `edgeEnv.PAYPAL_ENV` is `fake`; otherwise runs it as it is.
 * A fake already serving the port (a manual `node tests/fixtures/fake-paypal.mjs --fake-env`) is reused and left running.
 * Anything else on the port stops the run before the tests start.
 */
export async function withFakePayPal({ edgeEnv, apiUrl, log = console.log }, run) {
  if (edgeEnv.PAYPAL_ENV !== 'fake') return run();
  const port = fakePayPalPort(edgeEnv);
  let server;
  try {
    server = await startFakePayPal({ port, get: name => edgeEnv[name], webhookUrl: `${apiUrl}/functions/v1/payment-webhook` });
  } catch (error) {
    if (error?.code !== 'EADDRINUSE') throw error;
    if (!await healthy(port)) throw Error(`The fake PayPal port ${port} is in use by another program; stop it and run again.`);
    log(`Fake PayPal already running on port ${port}; using it.`);
    return run();
  }
  try {
    if (!await healthy(port)) throw Error(`The fake PayPal server on port ${port} did not answer /health.`);
    log(`Fake PayPal started on port ${port} for the database tests.`);
    return await run();
  } finally {
    await server.close();
  }
}
