import postgres, { type TransactionSql } from 'postgres';
import { expect, it } from 'vitest';
import { command, equip, settle } from './fixtures/season-pass-db';

const owner = { id: '12222222-2222-4222-8222-222222222222', gladiatorId: '22222222-2222-4222-8222-222222222222' };
const order = { orderId: '33333333-3333-4333-8333-333333333333', providerOrderId: 'ORDER-1', captureId: 'CAPTURE-1' };
const operationId = '44444444-4444-4444-8444-444444444444';
const seasonId = '55555555-5555-4555-8555-555555555555';
const jsonbOid = 3802;
// Construct the lazy driver for its serializer and parameter factory. The query tag below never opens a connection.
const driver = postgres({ host: 'fixture.invalid', database: 'fixture', username: 'fixture', max: 1 });
const serialize = (driver.options as unknown as { serializers: Record<number, (value: unknown) => string> }).serializers[jsonbOid];

function transaction() {
  let parameters: unknown[] = [];
  const tag = (_query: TemplateStringsArray, ...values: unknown[]) => {
    parameters = values;
    const last = values.at(-1);
    // The actual driver serializes a typed q.json parameter's value, or the raw argument after inferring JSONB from the RPC.
    const value = last && typeof last === 'object' && 'type' in last && last.type === jsonbOid && 'value' in last ? last.value : last;
    return Promise.resolve([{ result: JSON.parse(serialize(value)) as unknown }]);
  };
  return { q: Object.assign(tag, { json: driver.json }) as unknown as TransactionSql, parameters: () => parameters };
}

it('binds a Season pass claim command as a JSONB object', async () => {
  const { q } = transaction();
  const claim = { kind: 'claim-season-reward', operationId, gladiatorId: owner.gladiatorId, seasonId, milestoneId: 'oak-banner' };
  expect(await command(q, owner.id, claim)).toEqual({ command: claim });
});

it('binds a payment outcome as the exact nine-field JSONB object', async () => {
  const { q } = transaction();
  expect(await settle(q, order, 'completed')).toEqual({
    currency: 'USD', environment: 'fake', orderId: order.orderId, providerOrderId: order.providerOrderId, captureId: order.captureId,
    kind: 'completed', eventId: null, eventType: null, amountMinor: 499,
  });
});

it('binds equipped Looks as a JSONB object with the same operation ID as the RPC', async () => {
  const { q, parameters } = transaction();
  const result = await equip(q, owner, 'ember-banner', 'ember-hound');
  expect(result).toEqual({ command: { kind: 'set-looks', operationId: parameters()[1], banner: 'ember-banner', pet: 'ember-hound' } });
  expect(parameters()[0]).toBe(owner.id);
});
