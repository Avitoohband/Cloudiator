import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

export const FAKE_PAYER_EMAIL = 'fake-paypal-buyer@example.test';

/** Unsigned CRC32, as used in PayPal's transmission signature message. */
function crc32(body) {
  let crc = 0xffffffff;
  for (const byte of Buffer.from(body)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const issue = name => json({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: name }] }, 422);
const same = (a, b) => { const first = Buffer.from(a), second = Buffer.from(b); return first.length === second.length && timingSafeEqual(first, second); };
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Socket-free transport used by unit tests. All credentials and signing material are generated in memory.
 * `deliver`, when provided, is the webhook transport. The socket server below opts into real delivery separately.
 * @param {{ publicOrigin?: string, webhookUrl?: string, deliver?: typeof fetch, get?: (name: string) => string | undefined, idPrefix?: string }} options
 */
export function createFakePayPal({ publicOrigin = 'http://127.0.0.1:54399', webhookUrl, deliver, get = () => undefined, idPrefix = '' } = {}) {
  const publicUrl = new URL(publicOrigin);
  if (publicUrl.origin !== publicOrigin || publicUrl.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', 'host.docker.internal'].includes(publicUrl.hostname)) throw Error('fake-configuration');
  /** @type {import('../../supabase/functions/_shared/backend/paypal.ts').PayPalConfig} */
  const config = { env: 'fake', apiBase: publicOrigin, checkoutOrigin: publicOrigin, returnOrigin: get('PAYMENT_RETURN_ORIGIN') ?? 'http://127.0.0.1:3000',
    clientId: get('PAYPAL_CLIENT_ID') ?? randomUUID(), clientSecret: get('PAYPAL_CLIENT_SECRET') ?? randomBytes(32).toString('hex'),
    webhookId: get('PAYPAL_WEBHOOK_ID') ?? randomUUID(), merchantId: get('PAYPAL_MERCHANT_ID') ?? randomUUID() };
  const token = randomBytes(32).toString('hex'), signatureKey = randomBytes(32);
  const orders = new Map(), captures = new Map(), invoices = new Set(), replays = new Map();
  /** @type {{method: string, path: string, requestId: string | null}[]} */
  const log = [];
  let next = 'completed', orderSequence = 0, captureSequence = 0, eventSequence = 0;
  function signature(id, time, webhook, rawEvent) {
    return createHmac('sha256', signatureKey).update(`${id}|${time}|${webhook}|${crc32(rawEvent)}`).digest('base64');
  }
  function snapshot(order) {
    return { id: order.id, status: order.status, payer: { email_address: FAKE_PAYER_EMAIL },
      purchase_units: [{ ...order.unit, payee: { merchant_id: config.merchantId },
      ...(order.captureId ? { payments: { captures: [captures.get(order.captureId)] } } : {}) }],
      links: [{ rel: 'payer-action', href: `${publicOrigin}/checkoutnow?token=${order.id}` }] };
  }
  /** @type {typeof fetch} */
  const transport = async (input, init) => {
    const request = input instanceof Request && !init ? input : new Request(input, init);
    const url = new URL(request.url), path = url.pathname;
    log.push({ method: request.method, path, requestId: request.headers.get('PayPal-Request-Id') });
    if (url.origin !== publicOrigin) return json({ code: 'invalid' }, 400);
    if (path === '/health' && request.method === 'GET') return json({ ok: true });
    if (path === '/checkoutnow' && request.method === 'GET') {
      const order = orders.get(url.searchParams.get('token'));
      if (!order) return json({ code: 'not-found' }, 404);
      const action = url.searchParams.get('action');
      if (action === 'approve' || action === 'cancel') {
        if (action === 'approve' && order.status === 'CREATED') order.status = 'APPROVED';
        const location = new URL(action === 'approve' ? order.context.return_url : order.context.cancel_url);
        location.searchParams.set('token', order.id); location.searchParams.set('PayerID', 'FAKEPAYER');
        return new Response(null, { status: 302, headers: { Location: location.toString() } });
      }
      const link = `${publicOrigin}/checkoutnow?token=${encodeURIComponent(order.id)}`;
      return new Response(`<!doctype html><html><body><h1>Fake PayPal</h1><a href="${escapeHtml(link + '&action=approve')}">Approve</a> <a href="${escapeHtml(link + '&action=cancel')}">Cancel</a></body></html>`,
        { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' } });
    }
    if (path === '/v1/oauth2/token' && request.method === 'POST') {
      if (!same(request.headers.get('Authorization') ?? '', `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`)
        || await request.text() !== 'grant_type=client_credentials') return json({ code: 'unauthenticated' }, 401);
      return json({ access_token: token, expires_in: 3600, token_type: 'Bearer' });
    }
    if (!same(request.headers.get('Authorization') ?? '', `Bearer ${token}`)) return json({ code: 'unauthenticated' }, 401);
    if (path === '/v1/notifications/verify-webhook-signature' && request.method === 'POST') {
      const rawVerification = await request.text(), body = JSON.parse(rawVerification);
      // The client appends this member last. Extract that literal slice, including its original event whitespace;
      // parsing webhook_event and stringifying it again would change the signed CRC for escapes and decimal spelling.
      const marker = ',"webhook_event":', start = rawVerification.indexOf(marker);
      const rawEvent = start < 0 ? null : rawVerification.slice(start + marker.length, -1);
      const valid = body.webhook_id === config.webhookId && body.auth_algo === 'SHA256withRSA'
        && body.cert_url === `${publicOrigin}/cert/fake` && typeof body.transmission_id === 'string' && typeof body.transmission_time === 'string'
        && typeof body.transmission_sig === 'string' && body.webhook_event && rawEvent !== null && same(body.transmission_sig,
          signature(body.transmission_id, body.transmission_time, body.webhook_id, rawEvent));
      return json({ verification_status: valid ? 'SUCCESS' : 'FAILURE' });
    }
    const key = request.headers.get('PayPal-Request-Id');
    const replayKey = `${path}:${key}`;
    if (request.method === 'POST' && key && replays.has(replayKey)) {
      const replay = replays.get(replayKey); return json(replay.body, replay.status);
    }
    if (path === '/v2/checkout/orders' && request.method === 'POST') {
      const body = await request.json(), unit = body.purchase_units?.[0], context = body.payment_source?.paypal?.experience_context;
      if (!key || body.intent !== 'CAPTURE' || body.purchase_units?.length !== 1 || !unit?.invoice_id || !context) return json({ code: 'invalid' }, 400);
      for (const value of [context.return_url, context.cancel_url]) {
        if (new URL(value).origin !== config.returnOrigin) return json({ code: 'invalid' }, 400);
      }
      if (invoices.has(unit.invoice_id)) return issue('DUPLICATE_INVOICE_ID');
      invoices.add(unit.invoice_id);
      const order = { id: `ORDER${idPrefix}${++orderSequence}`, status: 'CREATED', unit, context, captureId: null };
      orders.set(order.id, order); const answer = snapshot(order);
      replays.set(replayKey, { body: structuredClone(answer), status: 201 }); return json(answer, 201);
    }
    const orderPath = /^\/v2\/checkout\/orders\/([A-Za-z0-9_-]+)(\/capture)?$/.exec(path);
    if (orderPath) {
      const order = orders.get(orderPath[1]);
      if (!order) return json({ code: 'not-found' }, 404);
      if (!orderPath[2] && request.method === 'GET') return json(snapshot(order));
      if (orderPath[2] && request.method === 'POST') {
        if (!key) return json({ code: 'invalid' }, 400);
        if (order.captureId) return issue('ORDER_ALREADY_CAPTURED');
        if (order.status !== 'APPROVED') return issue('ORDER_NOT_APPROVED');
        const scenario = next; next = 'completed';
        if (scenario === 'declined') {
          const body = { details: [{ issue: 'INSTRUMENT_DECLINED' }] }; replays.set(replayKey, { body, status: 422 }); return json(body, 422);
        }
        const id = `CAPTURE${idPrefix}${++captureSequence}`;
        captures.set(id, { id, status: scenario === 'pending' ? 'PENDING' : 'COMPLETED', amount: { currency_code: order.unit.amount.currency_code, value: order.unit.amount.value },
          custom_id: order.unit.custom_id, invoice_id: order.unit.invoice_id, payee: { merchant_id: config.merchantId },
          supplementary_data: { related_ids: { order_id: order.id } } });
        order.captureId = id; order.status = 'COMPLETED'; const answer = snapshot(order);
        replays.set(replayKey, { body: structuredClone(answer), status: 201 }); return json(answer, 201);
      }
    }
    const capturePath = /^\/v2\/payments\/captures\/([A-Za-z0-9_-]+)$/.exec(path);
    if (capturePath && request.method === 'GET') return captures.has(capturePath[1]) ? json(captures.get(capturePath[1])) : json({ code: 'not-found' }, 404);
    return json({ code: 'not-found' }, 404);
  };
  /** @param {string} eventType @param {Record<string, unknown>} resource @param {{badSignature?: boolean, rawBody?: string, deliver?: boolean}} options */
  async function send(eventType, resource, { badSignature = false, rawBody, deliver: shouldDeliver = true } = {}) {
    const generated = { id: `EVENT${idPrefix}${++eventSequence}`, event_type: eventType, create_time: new Date().toISOString(), resource };
    const eventText = rawBody ?? JSON.stringify(generated), event = JSON.parse(eventText);
    const id = randomUUID(), time = new Date().toISOString();
    const headers = new Headers({ 'Content-Type': 'application/json', 'paypal-transmission-id': id, 'paypal-transmission-time': time,
      'paypal-transmission-sig': badSignature ? randomBytes(32).toString('base64') : signature(id, time, config.webhookId, eventText),
      'paypal-cert-url': `${publicOrigin}/cert/fake`, 'paypal-auth-algo': 'SHA256withRSA' });
    const response = shouldDeliver && webhookUrl && deliver ? await deliver(webhookUrl, { method: 'POST', headers, body: eventText,
      redirect: 'error', signal: AbortSignal.timeout(15_000) }) : undefined;
    return { event, rawBody: eventText, headers, response };
  }
  function knownCapture(id) { const capture = captures.get(id); if (!capture) throw Error('fake-capture-not-found'); return capture; }
  return { config, fetch: transport, requests: () => structuredClone(log),
    scenario(value) { if (!['completed', 'pending', 'declined'].includes(value)) throw Error('fake-scenario'); next = value; },
    async refund(id, { partial = false, deliver = true } = {}) {
      knownCapture(id).status = partial ? 'PARTIALLY_REFUNDED' : 'REFUNDED';
      return send('PAYMENT.CAPTURE.REFUNDED', { id: `REFUND${id}`, links: [{ rel: 'up', href: `${publicOrigin}/v2/payments/captures/${id}` }] }, { deliver });
    },
    async reverse(id, { deliver = true } = {}) {
      knownCapture(id).status = 'REVERSED';
      return send('PAYMENT.CAPTURE.REVERSED', { id, links: [{ rel: 'up', href: `${publicOrigin}/v2/payments/captures/${id}` }] }, { deliver });
    },
    async complete(id, { deliver = true } = {}) {
      const capture = knownCapture(id); capture.status = 'COMPLETED';
      return send('PAYMENT.CAPTURE.COMPLETED', { ...structuredClone(capture), payer: { email_address: FAKE_PAYER_EMAIL } }, { deliver });
    },
    patchCapture(id, { amount, merchantId }) {
      const capture = knownCapture(id);
      if (amount !== undefined) capture.amount.value = amount;
      if (merchantId !== undefined) capture.payee.merchant_id = merchantId;
    },
    send,
  };
}

/** Optional local-stack/CLI adapter. Unit tests use createFakePayPal and never start a listener. */
export async function startFakePayPal({ port = 54399, publicOrigin, webhookUrl, get = name => process.env[name] } = {}) {
  const fake = createFakePayPal({ publicOrigin: publicOrigin ?? `http://127.0.0.1:${port}`, webhookUrl, get, deliver: fetch,
    idPrefix: randomUUID().replaceAll('-', '') + '-' });
  // Serve fixture controls only to the host's test client. Browser navigation has no mutation route.
  async function control(request, body) {
    if (request.socket.remoteAddress !== '127.0.0.1' || request.headers.host !== `127.0.0.1:${port}`) return json({ code: 'not-found' }, 404);
    if (request.url === '/__test/requests' && request.method === 'GET') return json(fake.requests());
    if (request.url !== '/__test/control' || request.method !== 'POST' || request.headers['content-type'] !== 'application/json') {
      return json({ code: 'invalid' }, 400);
    }
    const { action, value, captureId, amount, merchantId, eventType, resource, partial, deliver, badSignature, rawBody } = JSON.parse(body.toString());
    if (action === 'scenario') fake.scenario(value);
    else if (action === 'patch-capture') fake.patchCapture(captureId, { amount, merchantId });
    else {
      let delivery;
      if (action === 'send') delivery = await fake.send(eventType, resource, { badSignature, rawBody, deliver });
      else if (action === 'refund') delivery = await fake.refund(captureId, { partial, deliver });
      else if (action === 'complete') delivery = await fake.complete(captureId, { deliver });
      else if (action === 'reverse') delivery = await fake.reverse(captureId, { deliver });
      else return json({ code: 'invalid' }, 400);
      if (delivery.response) return json({ status: delivery.response.status, body: await delivery.response.json() });
      if (deliver !== false) throw Error('fake-webhook-transport');
    }
    return json({ ok: true });
  }
  const server = createServer(async (request, response) => {
    try {
      const chunks = []; let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 65_536) { response.writeHead(413).end(); return; } chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      const result = request.url?.startsWith('/__test/') ? await control(request, body) :
        await fake.fetch(fake.config.apiBase + request.url, { method: request.method, headers: request.headers,
          ...(['GET', 'HEAD'].includes(request.method ?? '') ? {} : { body }) });
      response.writeHead(result.status, Object.fromEntries(result.headers)); response.end(Buffer.from(await result.arrayBuffer()));
    } catch { response.writeHead(503, { 'Content-Type': 'application/json' }).end('{"ok":false,"code":"unavailable"}'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { ...fake, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const position = process.argv.indexOf('--port'), port = position < 0 ? 54399 : Number(process.argv[position + 1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('fake-port');
  const useFakeEnv = process.argv.includes('--fake-env');
  let env = {};
  if (useFakeEnv) {
    try { env = parseEnv(readFileSync('.env.edge.fake.local', 'utf8').replace(/^\uFEFF/, '')); }
    catch { throw Error('fake-env-unavailable'); }
    if (env.PAYPAL_ENV !== 'fake' || !env.PAYPAL_CLIENT_SECRET) throw Error('fake-env-invalid');
  }
  // An unconfigured launch is for the container reachability probe and always uses random credentials.
  await startFakePayPal({ port, get: name => env[name], ...(useFakeEnv && { webhookUrl: 'http://127.0.0.1:54321/functions/v1/payment-webhook' }) });
  console.log(`Fake PayPal listening on port ${port}`);
}
