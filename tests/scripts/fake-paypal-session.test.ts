import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fakePayPalPort, withFakePayPal } from '../../scripts/fake-paypal-session.mjs';
import { startFakePayPal } from '../fixtures/fake-paypal.mjs';

// The database gate's payment tests need the fake PayPal server when the selected Edge env is the fake one (5 Dec 2026 gate:
// ECONNREFUSED on 54399 because nobody had started it). These tests use real sockets on a free port.
const apiUrl = 'http://127.0.0.1:54321';
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

async function freePort() {
  const server = createServer();
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise(done => server.close(done));
  return port;
}
async function health(port: number) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) });
    return response.status === 200 && (await response.json())?.ok === true;
  } catch { return false; }
}
const fakeEnv = (port: number) => ({ PAYPAL_ENV: 'fake', PAYPAL_CHECKOUT_ORIGIN: `http://127.0.0.1:${port}`, PAYPAL_CLIENT_SECRET: 'test-secret' });
const quiet = () => {};

describe('fakePayPalPort', () => {
  it('reads the port of the checkout origin and defaults to 54399', () => {
    expect(fakePayPalPort({ PAYPAL_CHECKOUT_ORIGIN: 'http://127.0.0.1:54500' })).toBe(54500);
    expect(fakePayPalPort({})).toBe(54399);
  });
});

describe('withFakePayPal', () => {
  it('starts no server when the Edge env is not the fake one', async () => {
    const port = await freePort();
    const result = await withFakePayPal({ edgeEnv: { PAYPAL_CHECKOUT_ORIGIN: `http://127.0.0.1:${port}` }, apiUrl, log: quiet },
      async () => health(port));
    expect(result).toBe(false);
  });

  it('serves /health while the tests run and stops afterwards', async () => {
    const port = await freePort();
    const during = await withFakePayPal({ edgeEnv: fakeEnv(port), apiUrl, log: quiet }, async () => health(port));
    expect(during).toBe(true);
    expect(await health(port)).toBe(false);
  });

  it('stops the server when the run throws', async () => {
    const port = await freePort();
    await expect(withFakePayPal({ edgeEnv: fakeEnv(port), apiUrl, log: quiet }, async () => { throw Error('tests crashed'); }))
      .rejects.toThrow('tests crashed');
    expect(await health(port)).toBe(false);
  });

  it('reuses a fake PayPal already serving the port and leaves it running', async () => {
    const port = await freePort();
    const existing = await startFakePayPal({ port, get: () => undefined });
    closers.push(() => existing.close());
    const lines: string[] = [];
    const during = await withFakePayPal({ edgeEnv: fakeEnv(port), apiUrl, log: (line: string) => lines.push(line) }, async () => health(port));
    expect(during).toBe(true);
    expect(await health(port)).toBe(true);
    expect(lines.join('\n')).toMatch(/already/);
  });

  it('refuses a port held by something else and does not run the tests', async () => {
    const port = await freePort();
    const other: Server = createServer((_, response) => response.writeHead(404).end());
    await new Promise<void>(done => other.listen(port, '127.0.0.1', done));
    closers.push(() => new Promise(done => other.close(done)));
    let ran = false;
    await expect(withFakePayPal({ edgeEnv: fakeEnv(port), apiUrl, log: quiet }, async () => { ran = true; }))
      .rejects.toThrow(new RegExp(`port ${port}`));
    expect(ran).toBe(false);
  });
});
