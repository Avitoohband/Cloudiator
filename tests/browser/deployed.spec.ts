import { expect, test, type APIRequestContext, type APIResponse, type Page } from './fixtures';
import { inlineScriptHashes, scriptPolicyHashes } from '../../scripts/csp-scripts.mjs';
import {
  ANON_PROBES, ATTESTED, FOREIGN_ORIGIN, M30_PRIVATE_PROBES, ROUTES, attested, attestedProblems, authSettingsProblems, chunkReferences,
  compressionProblem, connectSrcProblems, consoleError, denialProblem, deployedOrigin, dungeonFightCount, dungeonFightProbes,
  expectedHeaders, foreignPreflightProblems, headerMismatches, maskKeys, policyOrigin, preflightProblems, publishableKey,
  shippedProblems, statusProblem, supabaseOrigin, workerProblems, type AnonProbe, type AttestedCheck,
} from './deployed-checks';

// Task 24.2: the deployed acceptance checks (plan Decisions 1, 8 and 9; Tasks 24.5, 24.6 and 24.8). They run only with
// tests/browser/playwright.deployed.config.ts against the public origin in CLOUDIATOR_DEPLOYED_ORIGIN; the release gate's
// config ignores this file, and under any other config every check skips. No check signs in, uses an account, or sends a
// credential: the worker is asked without its secret, and the Data API and Auth are asked anonymously with the publishable
// key the deployed bundle itself carries (public by design), kept in memory and never printed.
// - Automatic (@automatic): fixedRoutesReload (also on the phone, @browser), securityHeaders, connectSrc, compression, cors,
//   anonDenied, dungeonAnonymousAccess (M30), authProvidersGoogleOnly, shippedAssetsClean. CLOUDIATOR_SUPABASE_ORIGIN is
//   required by connectSrc, cors, anonDenied, dungeonAnonymousAccess and authProvidersGoogleOnly.
// - Attested (@attested): values Avi reads from scripts/hosted-checks.sql after the real journey, set as CLOUDIATOR_ATTEST_*.
//   Each fails, naming its variable and row, until it is set.
// Every page runs under the CSP-violation listener (tests/browser/fixtures.ts; the config sets `listenForCsp`).
// Task 24.2b: each check records one `evidence` annotation before its verdict, passing or failing, which the config's
// evidence reporter (tests/browser/deployed-reporter.ts) prints after the run as `deployed evidence | <project> | <check> | …`.
// It holds counts, statuses, codes, origins and our own header values only, with any publishable key masked; the spec itself
// prints nothing.

const origin = process.env.CLOUDIATOR_DEPLOYED_ORIGIN ? deployedOrigin(process.env) : null;
test.skip(({ baseURL }) => !origin || baseURL !== origin,
  'The deployed checks run only with tests/browser/playwright.deployed.config.ts (docs/operations/runbook.md).');

const AUTOMATIC = { tag: '@automatic' };

/** Records the check's evidence (masked) for the evidence reporter. */
function evidence(description: string) {
  test.info().annotations.push({ type: 'evidence', description: maskKeys(description) });
}

/** The site's assets: the fixed routes' HTML and every chunk they reference, transitively; crawled once per worker. */
let shipped: Promise<Map<string, string>> | null = null;
function shippedAssets(request: APIRequestContext) {
  shipped ??= crawl(request).catch((error: unknown) => { shipped = null; throw error; });
  return shipped;
}
async function crawl(request: APIRequestContext) {
  const assets = new Map<string, string>();
  const queue = [...ROUTES];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (assets.has(path)) continue;
    const response = await request.get(path);
    if (response.status() !== 200) throw new Error(`${path}: status ${response.status()} while crawling the shipped assets`);
    const text = await response.text();
    assets.set(path, text);
    queue.push(...chunkReferences(text).filter(ref => !assets.has(ref)));
  }
  return assets;
}

/** The bundle's publishable key (publishableKey); a bundle without exactly one is the check's evidence line, then its failure. */
async function bundleKey(request: APIRequestContext) {
  try { return publishableKey(await shippedAssets(request)); } catch (error) { evidence(String(error instanceof Error ? error.message : error)); throw error; }
}

/**
 * A request that carries the publishable key. Playwright's call log for a failed request lists its headers (observed: it
 * prints `apikey: …`), so a failure is rethrown with the first line of its message only, and the key masked as well.
 * Each keyed request times out after 10 s.
 */
async function keyed(request: APIRequestContext, url: string, options: Parameters<APIRequestContext['fetch']>[1] & { method: string }, key: string): Promise<APIResponse> {
  try { return await request.fetch(url, { ...options, timeout: 10_000 }); } catch (error) {
    const first = maskKeys(String(error instanceof Error ? error.message : error).split('\n')[0].replaceAll(key, '<publishable key>'));
    throw new Error(`${options.method} ${new URL(url).pathname}: ${first}`);
  }
}

async function anonymousDenial(request: APIRequestContext, supabase: string, key: string, probe: AnonProbe) {
  const headers: Record<string, string> = { apikey: key, Prefer: 'return=minimal' };
  if (probe.body) headers['Content-Type'] = 'application/json';
  if (probe.profile) headers[probe.method === 'GET' ? 'Accept-Profile' : 'Content-Profile'] = probe.profile;
  const response = await keyed(request, `${supabase}${probe.path}`, { method: probe.method, headers, maxRedirects: 0,
    data: probe.body ? JSON.stringify(probe.body) : undefined }, key);
  const status = response.status();
  // Only inspect a refusal's error code. An unexpectedly successful request's body is never read into evidence.
  return denialProblem(probe, status, status >= 400 ? await response.text() : '');
}

/**
 * Console errors and uncaught exceptions of `page`, each named with the path it happened on (consoleError), any publishable
 * key masked. The browser's request for the missing site icon is recorded as an annotation instead.
 */
function watchErrors(page: Page) {
  const errors: string[] = [], recorded: string[] = [];
  const where = () => { try { return new URL(page.url()).pathname; } catch { return page.url(); } };
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const problem = consoleError(where(), message.text(), message.location().url, origin!);
    if (problem) errors.push(problem); else recorded.push(`${where()}: /favicon.ico answered 404 (the site has no icon)`);
  });
  page.on('pageerror', error => errors.push(maskKeys(`${where()}: uncaught ${error.name}: ${error.message}`)));
  return { errors, recorded };
}
/** Waits until a route's page has rendered past its loading fallback, and its requests have settled where they do. */
async function rendered(page: Page, path: string) {
  await expect(page.locator('main#main'), `${path}: the page's main landmark`).toBeVisible();
  await expect(page.locator('main#main.loading'), `${path}: past the loading fallback`).toHaveCount(0);
  // A page that keeps a connection open never goes idle; its errors so far are still collected.
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
}

test.describe('deployedChecks (automatic)', () => {
  test('fixedRoutesReload', { tag: ['@automatic', '@browser'] }, async ({ page }) => {
    const { errors, recorded } = watchErrors(page);
    // A route that does not answer 200, or does not render, is a problem like a console error, so the evidence line prints.
    const visit = async (label: string, path: string, go: () => Promise<{ status(): number } | null>) => {
      let status: number | undefined;
      try { status = (await go())?.status(); } catch { status = undefined; }
      const problem = statusProblem(label, status);
      if (problem) { errors.push(problem); return false; }
      try { await rendered(page, path); return true; } catch (error) {
        errors.push(maskKeys(`${label}: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`));
        return false;
      }
    };
    let loaded = 0;
    for (const path of ROUTES) {
      if (await visit(path, path, () => page.goto(path)) && await visit(`${path} after a reload`, path, () => page.reload())) loaded++;
    }
    for (const note of recorded) test.info().annotations.push({ type: 'recorded', description: note });
    evidence(`${loaded} of ${ROUTES.length} routes loaded and reloaded with 200; problems ${errors.length}; favicon: `
      + (recorded.length ? `/favicon.ico answered 404 on ${recorded.length} ${recorded.length === 1 ? 'load' : 'loads'} (recorded, not failed)`
        : 'no /favicon.ico 404'));
    expect(errors).toEqual([]);
  });

  test('securityHeaders', AUTOMATIC, async ({ request }) => {
    // A failed crawl, a missing chunk or a status other than 200 is a problem, so the evidence line prints (fix round 1).
    const problems: string[] = [];
    let assets = new Map<string, string>();
    try { assets = await shippedAssets(request); } catch (error) { problems.push(maskKeys(`crawl: ${(error as Error).message}`)); }
    const chunk = [...assets.keys()].find(path => path.startsWith('/_next/static/'));
    if (!chunk) problems.push('no /_next/static/ chunk among the routes\' references');
    // The expected headers are those the generated `_headers` gives each path, for the origin the served policy names
    // (connectSrc checks that origin).
    let connect: string | null = null;
    let hashes: string[] = [];
    try {
      const policy = (await request.get('/')).headers()['content-security-policy'] ?? '';
      connect = policyOrigin(policy);
      hashes = scriptPolicyHashes(policy);
    } catch (error) { problems.push(`/: ${(error as Error).message}`); }
    test.info().annotations.push({ type: 'connect-src', description: connect ?? "'self' only" });
    const paths = chunk ? [...ROUTES, chunk] : [...ROUTES];
    for (const path of paths) {
      const response = await request.get(path);
      const status = statusProblem(path, response.status());
      if (status) problems.push(status);
      else {
        problems.push(...headerMismatches(path, expectedHeaders(connect, path, hashes), response.headers()));
        if (ROUTES.includes(path)) {
          try {
            for (const hash of inlineScriptHashes(await response.text(), path)) {
              if (!hashes.includes(hash)) problems.push(`${path}: missing inline script hash ${hash}`);
            }
          } catch (error) { problems.push((error as Error).message); }
        }
      }
    }
    evidence(`connect-src origin ${connect ?? "none ('self' only)"}; ${paths.length} paths checked against _headers; ${problems.length} problems`);
    expect(problems).toEqual([]);
  });

  test('connectSrc', AUTOMATIC, async ({ request }) => {
    const required = supabaseOrigin(process.env);
    const problems: string[] = [];
    for (const path of ROUTES) problems.push(...connectSrcProblems(path, (await request.get(path)).headers()['content-security-policy'] ?? '', required));
    // connectSrcProblems names at most one problem per route.
    evidence(`connect-src exactly 'self' ${required} on ${ROUTES.length - problems.length} of ${ROUTES.length} routes`);
    expect(problems).toEqual([]);
  });

  test('compression', AUTOMATIC, async ({ request }) => {
    const assets = await shippedAssets(request);
    const paths = [...ROUTES, ...[...assets.keys()].filter(path => path.endsWith('.js'))];
    const problems: string[] = [];
    for (const path of paths) {
      const problem = compressionProblem(path, (await request.get(path, { headers: { 'Accept-Encoding': 'br, gzip' } })).headers());
      if (problem) problems.push(problem);
    }
    const summary = `${paths.length - problems.length} of ${paths.length} responses br or gzip`;
    test.info().annotations.push({ type: 'compression', description: summary });
    evidence(summary);
    expect(problems).toEqual([]);
  });

  test('cors', AUTOMATIC, async ({ request }) => {
    const supabase = supabaseOrigin(process.env);
    const preflight = async (from: string) => {
      const response = await request.fetch(`${supabase}/functions/v1/game-command`, { method: 'OPTIONS', timeout: 30_000, headers: {
        Origin: from, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, apikey, content-type, x-client-info' } });
      return { status: response.status(), headers: response.headers() };
    };
    const grant = (answer: { headers: Record<string, string> }, site: string) => {
      const value = answer.headers['access-control-allow-origin'];
      return value === undefined ? 'no grant' : value === '*' ? 'grant *' : value === site ? 'grant the site' : 'grant another origin';
    };
    const site = await preflight(origin!), foreign = await preflight(FOREIGN_ORIGIN);
    // The worker without its secret: no Authorization header at all, and no key.
    const worker = await request.post(`${supabase}/functions/v1/game-worker`, { timeout: 30_000 });
    const workerBody = await worker.text();
    const workerProblem = workerProblems(worker.status(), workerBody);
    evidence(`site preflight ${site.status} (${grant(site, origin!)}, Max-Age ${site.headers['access-control-max-age'] ?? 'none'}); `
      + `foreign preflight ${foreign.status} (${grant(foreign, origin!)}); worker without its secret ${worker.status()}`
      + (workerProblem.length ? ' (not its own refusal)' : ' unauthenticated'));
    expect([...preflightProblems(site, origin!), ...foreignPreflightProblems(foreign), ...workerProblem]).toEqual([]);
  });

  test('anonDenied', AUTOMATIC, async ({ request }) => {
    const supabase = supabaseOrigin(process.env);
    const key = await bundleKey(request);
    const problems: string[] = [];
    for (const probe of ANON_PROBES) {
      const problem = await anonymousDenial(request, supabase, key, probe);
      if (problem) problems.push(problem);
    }
    evidence(`${ANON_PROBES.length - problems.length} of ${ANON_PROBES.length} anonymous probes refused as expected`);
    expect(problems).toEqual([]);
  });

  test('dungeonAnonymousAccess', AUTOMATIC, async ({ request }) => {
    const supabase = supabaseOrigin(process.env);
    const key = await bundleKey(request);
    const problems: string[] = [];
    const counts: string[] = [];
    for (const probe of dungeonFightProbes(Date.now())) {
      const response = await keyed(request, `${supabase}${probe.path}`, { method: probe.method,
        headers: { ...probe.headers, apikey: key }, maxRedirects: 0 }, key);
      const status = response.status();
      const { count, problem } = dungeonFightCount(probe, { status, headers: response.headers() });
      counts.push(`${probe.label}: status ${status}, count ${count ?? 'unavailable'}`);
      if (problem) problems.push(problem);
    }
    let refused = 0;
    for (const probe of M30_PRIVATE_PROBES) {
      const problem = await anonymousDenial(request, supabase, key, probe);
      if (problem) problems.push(problem); else refused += 1;
    }
    evidence(`${counts.join('; ')}; ${refused} of ${M30_PRIVATE_PROBES.length} M30 private probes refused as expected`);
    expect(problems).toEqual([]);
  });

  test('authProvidersGoogleOnly', AUTOMATIC, async ({ request }) => {
    const supabase = supabaseOrigin(process.env);
    const key = await bundleKey(request);
    const response = await keyed(request, `${supabase}/auth/v1/settings`, { method: 'GET', headers: { apikey: key } }, key);
    let settings: unknown = null;
    try { settings = JSON.parse(await response.text()); } catch { /* named below */ }
    const problems = authSettingsProblems(settings);
    evidence(`GET /auth/v1/settings ${response.status()}; ${problems.length ? problems.join('; ') : 'Google only, sign-up open'}`);
    expect(response.status(), 'GET /auth/v1/settings').toBe(200);
    expect(problems).toEqual([]);
  });

  test('shippedAssetsClean', AUTOMATIC, async ({ page, request }) => {
    const assets = new Map(await shippedAssets(request));
    // Beyond the static references: everything of the site's own the routes load in the browser (scripts, data payloads).
    const loaded = new Set<string>();
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === origin && ['document', 'script', 'fetch', 'xhr'].includes(response.request().resourceType())) loaded.add(url.pathname + url.search);
    });
    for (const path of ROUTES) {
      await page.goto(path);
      await rendered(page, path);
    }
    for (const path of loaded) {
      if (assets.has(path)) continue;
      const response = await request.get(path);
      if (response.ok()) assets.set(path, await response.text());
    }
    const scripts = [...assets.keys()].filter(path => /\.js(?:\?|$)/.test(path)).length;
    const problems = [...assets].flatMap(([path, text]) => shippedProblems(path, text));
    test.info().annotations.push({ type: 'scanned', description: `${assets.size} assets, ${scripts} of them JavaScript` });
    evidence(`scanned ${assets.size} assets, ${scripts} of them JavaScript; ${problems.length} problems`);
    expect(problems).toEqual([]);
  });
});

test.describe('deployedChecks (attested by Avi, plan Decision 8)', () => {
  for (const check of Object.keys(ATTESTED) as AttestedCheck[]) {
    const fields = Object.values(ATTESTED[check]) as { env: string; row: string }[];
    test(check, { tag: '@attested', annotation: { type: 'attested', description: fields.map(f => `${f.env} from "${f.row}"`).join('; ') } }, () => {
      const values = attested(check, process.env);
      evidence(Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', '));
      expect(attestedProblems(check, values)).toEqual([]);
    });
  }
});
