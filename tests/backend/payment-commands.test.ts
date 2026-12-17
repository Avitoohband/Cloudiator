import { expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { makePayPalClient, paypalConfig } from '../../supabase/functions/_shared/backend/paypal.ts';
import { parseCheckoutRequest } from '../../supabase/functions/_shared/contracts/payments.ts';
import { COMMAND_KINDS, RECEIPTED_KINDS, handleCommand, parseCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { statusFor } from '../../supabase/functions/_shared/backend/http.ts';
import type { ApiErrorCode } from '../../supabase/functions/_shared/contracts/commands.ts';

const operationId = '11111111-1111-4111-8111-111111111111';
const commands = [{ kind: 'buy-bag-slots' as const, operationId }, { kind: 'redeem-coupon' as const, operationId, code: ' camp test ' },
  { kind: 'set-looks' as const, operationId, banner: 'supporter' as const, pet: 'camp-dog' as const }];
const rpcNames = ['buy_bag_slots', 'redeem_coupon', 'set_looks'] as const;
const successfulRpcResults = {
  buy_bag_slots: { ok: true, receiptId: operationId, value: { bagSlotsBought: 1, capacity: 70 } },
  redeem_coupon: { ok: true, receiptId: operationId, value: { sku: 'supporter-banner', bagSlotsBought: 1, capacity: 70 } },
  set_looks: { ok: true, receiptId: operationId, value: { banner: 'supporter', pet: 'camp-dog' } },
};

it('adds all three payments commands to the exact parser, served and receipted lists (R4)', () => {
  for (const command of commands) {
    expect(parseCommand(command)).toEqual(command); expect(COMMAND_KINDS).toContain(command.kind); expect(RECEIPTED_KINDS).toContain(command.kind);
    for (const extra of [{ price: 1 }, { ownerId: operationId }, { providerOrderId: 'ORDER1' }]) expect(parseCommand({ ...command, ...extra })).toBeNull();
  }
  expect(parseCommand({ ...commands[2], banner: 'founder' })).toBeNull(); expect(parseCommand({ ...commands[2], pet: 'dragon' })).toBeNull();
  for (const code of ['abc', 'x'.repeat(41), 'invalid!']) expect(parseCommand({ ...commands[1], code })).toBeNull();
});
const paymentRefusals = ['owned', 'redeemed', 'paused', 'coupon-wrong-code-limit'] as const satisfies readonly ApiErrorCode[];
it.each(paymentRefusals)('maps the %s payments refusal to HTTP 409', code => {
  expect(statusFor(code)).toBe(409);
});
function database(capped: boolean) {
  const sent: { name: string; body: unknown }[] = [];
  const client = createClient('http://127.0.0.1:54321', crypto.randomUUID(), { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const name = new URL(String(input)).pathname.split('/').at(-1)!;
    sent.push({ name, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(name === 'consume_command_rate' ? null : capped ? { code: 'CLCAP', message: 'action-limit' }
      : successfulRpcResults[name as keyof typeof successfulRpcResults]), { status: capped && name !== 'consume_command_rate' ? 400 : 200,
      headers: { 'Content-Type': 'application/json' } });
  } } });
  return { store: createDatabase(client), sent };
}
it('routes payment commands only to their actor-scoped RPCs and maps CLCAP to action-limit', async () => {
  for (const capped of [false, true]) {
    const { store, sent } = database(capped);
    for (const [index, command] of commands.entries()) {
      const response = await handleCommand(new Request('https://api.example', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) }),
        { allowedOrigins: [], verifyActor: async () => ({ userId: operationId }), database: store });
      expect(response.status).toBe(capped ? 409 : 200);
      expect(await response.json()).toEqual(capped ? { ok: false, code: 'action-limit' } : successfulRpcResults[rpcNames[index]]);
    }
    expect(sent.map(call => call.name)).toEqual(rpcNames.flatMap(name => ['consume_command_rate', name]));
    for (const [index, command] of commands.entries()) expect(sent[index * 2 + 1].body).toEqual({ actor_id: operationId, operation_id: operationId, input: { command } });
  }
});

it('checkout accepts weapon skin, dye and pack skus and names them for PayPal', async () => {
  const items: Record<string, string> = {};
  const config = paypalConfig((name: string) => ({ PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'secret', PAYPAL_WEBHOOK_ID: 'hook',
    PAYPAL_MERCHANT_ID: 'MERCHANT', PAYMENT_RETURN_ORIGIN: 'https://game.example' } as Record<string, string>)[name], ['https://game.example']);
  const paypal = makePayPalClient(config, async (input, init) => {
    if (String(input).endsWith('/token')) return Response.json({ access_token: crypto.randomUUID(), expires_in: 3600 });
    const unit = JSON.parse(String(init?.body)).purchase_units[0]; items[unit.items[0].sku] = unit.items[0].name;
    return Response.json({ id: 'ORDER1', purchase_units: [{ custom_id: operationId, invoice_id: operationId, amount: { value: '3.99', currency_code: 'USD' },
      payee: { merchant_id: config.merchantId } }], links: [{ rel: 'payer-action', href: config.checkoutOrigin + '/checkoutnow' }] });
  });
  for (const sku of ['weapon-skin:firebird-sword', 'dye:bronze', 'dye-pack:metals']) {
    expect(parseCheckoutRequest({ action: 'create', sku }), sku).toEqual({ action: 'create', sku });
    await paypal.createOrder({ id: operationId, sku: sku as never, amountMinor: 399, currency: 'USD', createKey: crypto.randomUUID() });
  }
  expect(items).toEqual({ 'weapon-skin:firebird-sword': 'Sunflare sword skin', 'dye:bronze': 'Bronze dye', 'dye-pack:metals': 'Metals dye pack' });
  for (const sku of ['weapon-skin:firebird-shield', 'dye:teal', 'dye-pack:none']) expect(parseCheckoutRequest({ action: 'create', sku }), sku).toBeNull();
});
