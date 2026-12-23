import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { account, admin, anonymous, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { command, equip, settle } from '../fixtures/season-pass-db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { SetLooksCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { PaymentOutcome, Sku } from '../../supabase/functions/_shared/contracts/payments.ts';
import type { PaidLooks } from '../../supabase/functions/_shared/contracts/reads.ts';
import { readOwner } from '../../src/lib/api/reads.ts';
import { PET_IDS } from '../../supabase/functions/_shared/domain/pets.ts';

const database = createDatabase(admin);
const store = createPaymentStore(admin);
const invalid = { ok: false, code: 'invalid' };
const owned = { ok: false, code: 'owned' };
const SLOT_MS = 4_800_000;
/** 2.0.4 (SQL70): every look also carries the weapon skin and the two eyes; none are worn in these cases (dyes appear only while they run). */
const NO_EXTRAS = { weaponSkin: null, showWeapon: false, showShield: false };

async function fighter(renown = 0) {
  const user = await account();
  const actor = { userId: user.id };
  const created = await database.createGladiator(actor, creation('Looks ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  const gid = created.value.gladiatorId;
  await sql`update public.wallets set renown=${renown} where gladiator_id=${gid}`;
  await sql`update public.gladiators set processed_slot_index=private.planning_now_ms()/4800000 where id=${gid}`;
  return { ...user, actor, gid };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

const bagCommand = (operationId = randomUUID()) => ({ kind: 'buy-bag-slots' as const, operationId });
const looksCommand = (banner: SetLooksCommand['banner'], pet: SetLooksCommand['pet']): SetLooksCommand =>
  ({ kind: 'set-looks', operationId: randomUUID(), banner, pet });
const receipt = (owner: Fighter, operationId: string) => sql`select receipt_id, result from public.operation_receipts
  where owner_id=${owner.id} and operation_id=${operationId}`;
const storedLooks = (owner: Fighter) => sql`select look_banner, look_pet, xmin::text as row_version
  from public.gladiators where id=${owner.gid}`;
const budget = (owner: Fighter) => sql`select used from private.free_changes where owner_id=${owner.id}`;

async function reserve(owner: Fighter, sku: Sku) {
  const reserved = await store.reserve(owner.id, sku);
  if (!reserved.ok) throw Error(`reservation refused: ${reserved.code}`);
  return reserved.order;
}

async function open(owner: Fighter, sku: Sku) {
  const order = await reserve(owner, sku);
  const providerOrderId = randomUUID();
  expect(await store.attach(order.id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`))
    .toEqual({ ok: true });
  return { ...order, providerOrderId };
}

async function capture(owner: Fighter, sku: Sku): Promise<PaymentOutcome> {
  const { id, environment, providerOrderId, amountMinor, currency } = await open(owner, sku);
  expect(await store.beginCapture(id, owner.id)).toMatchObject({ status: 'capturing' });
  return { orderId: id, environment, providerOrderId, captureId: randomUUID(), amountMinor, currency,
    eventId: null, eventType: null, kind: 'completed' };
}

async function pay(owner: Fighter, sku: Sku) {
  const completed = await capture(owner, sku);
  expect(await store.apply(completed)).toEqual({ ok: true, orderId: completed.orderId, status: 'paid' });
  return completed;
}

async function expectPublicLooks(gid: string, looks: PaidLooks) {
  const [world, profile] = await Promise.all([
    anonymous.from('world_actor_reads').select('actor').eq('gladiator_id', gid).single(),
    anonymous.from('public_profile_reads').select('profile').eq('gladiator_id', gid).single(),
  ]);
  expect(world.error).toBeNull();
  expect(world.data?.actor.looks).toEqual({ ...looks, skin: null, ...NO_EXTRAS });
  expect(profile.error).toBeNull();
  expect(profile.data?.profile.actor.looks).toEqual({ ...looks, skin: null, ...NO_EXTRAS });
}

describe('renown bag slots and public looks (SQL36 sections 4–5)', () => {
  let settings: { checkout_enabled: boolean; environment: string } | undefined;
  beforeAll(async () => {
    [settings] = await sql<{ checkout_enabled: boolean; environment: string }[]>`
      select checkout_enabled,environment from public.payment_settings where singleton`;
    // Bag purchases require the current slot. The shared free-change budget also resets at a slot boundary.
    const [{ remaining }] = await sql<{ remaining: number }[]>`
      select (${SLOT_MS}::int-private.planning_now_ms()%${SLOT_MS}::int)::int as remaining`;
    if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
  }, 151_000);
  beforeEach(async () => {
    await resetIdentity();
    await sql`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
  });
  afterAll(async () => {
    try {
      if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled},
        environment=${settings.environment} where singleton`;
    } finally {
      await sql.end();
    }
  });

  it('refuses malformed RPC wrappers and command payloads', async () => {
    const owner = await fighter(300);
    const operationId = randomUUID();
    for (const [rpc, command] of [
      ['buy_bag_slots', bagCommand(operationId)],
      ['set_looks', { ...looksCommand('none', 'none'), operationId }],
    ] as const) {
      for (const input of ['scalar', { command: null }, { command, extra: true }, { command: { ...command, ownerId: owner.id } }]) {
        const { error, data } = await admin.rpc(rpc, { actor_id: owner.id, operation_id: operationId, input });
        expect(error).toBeNull();
        expect(data).toEqual(invalid);
      }
    }
    expect(await receipt(owner, operationId)).toEqual([]);
    expect(await budget(owner)).toEqual([]);
  });

  it('buys +10 bag slots for 300 available renown, up to 3 across renown, PayPal and coupons', async () => {
    const owner = await fighter(600);
    const command = bagCommand();
    const buy = (request = bagCommand()) => database.buyBagSlots(owner.actor, request);
    await sql`insert into public.reservations(gladiator_id,operation_id,money,renown,status)
      values(${owner.gid},${randomUUID()},0,301,'held')`;
    const openOrder = await open(owner, 'bag-slots');
    expect(await buy(command)).toEqual({ ok: false, code: 'insufficient-funds' });
    expect(await store.facts(openOrder.id)).toMatchObject({ status: 'open' });
    expect(await receipt(owner, command.operationId)).toEqual([]);
    expect(await readOwner(owner.client)).toMatchObject({ inventoryCapacity: 60, wallets: { renown: 600 } });
    await sql`update public.reservations set renown=300 where gladiator_id=${owner.gid}`;

    const bought = await buy(command);
    expect(bought).toEqual({ ok: true, receiptId: expect.any(String), value: { bagSlotsBought: 1, capacity: 70 } });
    if (!bought.ok) throw Error('renown purchase refused');
    expect(await receipt(owner, command.operationId)).toEqual([{ receipt_id: bought.receiptId, result: bought }]);
    expect(await store.beginCapture(openOrder.id, owner.id)).toEqual({ status: 'cancelled' });
    expect(await sql`select o.paid_at_ms,p.capture_id,o.closed_at_ms is not null as closed
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id where o.id=${openOrder.id}`)
      .toEqual([{ paid_at_ms: null, capture_id: null, closed: true }]);
    expect(await readOwner(owner.client)).toMatchObject({ inventoryCapacity: 70, wallets: { renown: 300 },
      reservedFees: { renown: 300 }, looks: { bagSlotsBought: 1 } });
    await sql`update public.reservations set status='refunded' where gladiator_id=${owner.gid}`;

    const paypal = await pay(owner, 'bag-slots');
    expect(await readOwner(owner.client)).toMatchObject({ inventoryCapacity: 80, looks: { bagSlotsBought: 2 } });
    const inFlight = await capture(owner, 'bag-slots');
    const blocked = bagCommand();
    expect(await buy(blocked)).toEqual(owned);
    expect(await store.facts(inFlight.orderId)).toMatchObject({ status: 'capturing' });
    expect(await store.apply({ ...inFlight, kind: 'pending' })).toMatchObject({ ok: true, status: 'pending' });
    expect(await buy(blocked)).toEqual(owned);
    expect(await store.facts(inFlight.orderId)).toMatchObject({ status: 'pending' });
    expect(await receipt(owner, blocked.operationId)).toEqual([]);
    expect(await store.apply({ ...inFlight, kind: 'declined' })).toMatchObject({ ok: true, status: 'failed' });

    // An order opened while a slot was available must close once the renown command sees all three slots owned.
    const nowFullOrder = await open(owner, 'bag-slots');
    const redemptionId = randomUUID();
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
      values(${owner.id},'bag-slots',3,'coupon',${redemptionId},private.planning_now_ms())`;
    expect(await buy(blocked)).toEqual(owned);
    expect(await store.beginCapture(nowFullOrder.id, owner.id)).toEqual({ status: 'cancelled' });
    expect(await receipt(owner, blocked.operationId)).toEqual([]);
    expect(await buy(command)).toEqual(bought);
    expect(await readOwner(owner.client)).toMatchObject({ inventoryCapacity: 90, wallets: { renown: 300 }, looks: { bagSlotsBought: 3 } });
    expect(await sql`select slot,source,order_id,redemption_id from public.entitlements
      where owner_id=${owner.id} and sku='bag-slots' and status='active' order by slot`).toEqual([
      { slot: 1, source: 'renown', order_id: null, redemption_id: null },
      { slot: 2, source: 'paypal', order_id: paypal.orderId, redemption_id: null },
      { slot: 3, source: 'coupon', order_id: null, redemption_id: redemptionId },
    ]);
    expect(await sql`select receipt_id,money_delta::int,renown_delta::int from public.wallet_ledger
      where gladiator_id=${owner.gid} and reason='bag-slots'`)
      .toEqual([{ receipt_id: bought.receiptId, money_delta: 0, renown_delta: -300 }]);

    const other = await fighter(300);
    const createdOrder = await reserve(other, 'bag-slots');
    expect(await database.buyBagSlots(other.actor, bagCommand())).toMatchObject({ ok: true, value: { bagSlotsBought: 1, capacity: 70 } });
    expect(await store.beginCapture(createdOrder.id, other.id)).toEqual({ status: 'cancelled' });
  });

  it('wears only owned looks, writes nothing for the current choice and counts as a free change', async () => {
    const owner = await fighter();
    const set = (command: SetLooksCommand) => database.setLooks(owner.actor, command);
    const before = await storedLooks(owner);
    for (const command of [looksCommand('arena', 'none'), looksCommand('supporter', 'none'), looksCommand('none', 'camp-dog')]) {
      expect(await set(command)).toEqual(invalid);
      expect(await receipt(owner, command.operationId)).toEqual([]);
    }
    expect(await storedLooks(owner)).toEqual(before);
    expect(await budget(owner)).toEqual([]);

    await sql`insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version) values(${owner.gid},'banner','v1')`;
    await pay(owner, 'camp-dog');
    await sql`insert into private.free_changes(owner_id,game_day,used) values(${owner.id},private.planning_now_ms()/14400000,199)`;
    const equip = looksCommand('arena', 'camp-dog');
    const equipped = await set(equip);
    expect(equipped).toEqual({ ok: true, receiptId: expect.any(String), value: { banner: 'arena', pet: 'camp-dog', ...NO_EXTRAS } });
    expect(await receipt(owner, equip.operationId)).toEqual([{ receipt_id: expect.any(String), result: equipped }]);
    const after = await storedLooks(owner);
    expect(after).toEqual([{ look_banner: 'arena', look_pet: 'camp-dog', row_version: expect.any(String) }]);
    expect(await budget(owner)).toEqual([{ used: 200 }]);

    const same = looksCommand('arena', 'camp-dog');
    expect(await set(same)).toEqual({ ok: true, value: { banner: 'arena', pet: 'camp-dog', ...NO_EXTRAS } });
    expect(await receipt(owner, same.operationId)).toEqual([]);
    const over = looksCommand('none', 'none');
    expect(await set(over)).toEqual({ ok: false, code: 'daily-limit' });
    expect(await receipt(owner, over.operationId)).toEqual([]);
    expect(await set(equip)).toEqual(equipped);
    expect(await set({ ...equip, pet: 'none' })).toEqual({ ok: false, code: 'conflict' });
    expect(await storedLooks(owner)).toEqual(after);
    expect(await budget(owner)).toEqual([{ used: 200 }]);
  });

  it('republishes the Arena banner after purchase without changing the gladiator or awarding a title', async () => {
    const owner = await fighter(100);
    // Seed Bannerman so a title insert cannot publish the banner on behalf of the owned_cosmetics trigger.
    await sql`insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source)
      values(${owner.gid},'bannerman',private.planning_now_ms(),'history')`;
    await sql`select private.award_titles(${owner.gid},private.planning_now_ms(),null,'history',null)`;
    const titleRows = () => sql`select title_id from public.gladiator_titles where gladiator_id=${owner.gid} order by title_id`;
    const titles = await titleRows();
    const look = await storedLooks(owner);
    expect(look).toEqual([{ look_banner: null, look_pet: null, row_version: expect.any(String) }]);
    await expectPublicLooks(owner.gid, { banner: null, pet: null });

    expect(await database.inventory(owner.actor, { kind: 'buy-shop', operationId: randomUUID(), catalogId: 'banner',
      catalogVersion: 'v1', quantity: 1 })).toMatchObject({ ok: true, value: { cosmeticId: 'banner' } });
    expect(await titleRows()).toEqual(titles);
    expect(await storedLooks(owner)).toEqual(look);
    await expectPublicLooks(owner.gid, { banner: 'arena', pet: null });
  });

  it('shows the Arena banner until its owner chooses, then the chosen banner and pet, and None after a refund', async () => {
    const owner = await fighter(100);
    const see = (looks: PaidLooks) => expectPublicLooks(owner.gid, looks);
    const set = (banner: SetLooksCommand['banner'], pet: SetLooksCommand['pet']) =>
      database.setLooks(owner.actor, looksCommand(banner, pet));
    const none = { banner: null, pet: null };
    await see(none);
    // Operator fixtures simulate pre-existing invalid choices and exercise the projector independently of set_looks.
    await sql`update public.gladiators set look_banner='arena',look_pet='camp-dog' where id=${owner.gid}`;
    await see(none);
    await sql`update public.gladiators set look_banner='supporter' where id=${owner.gid}`;
    await see(none);
    await sql`update public.gladiators set look_banner=null,look_pet=null where id=${owner.gid}`;

    // A fighter who already earned a title will not get an automatic worn-title update on Arena banner purchase.
    await sql`select private.set_title_count(${owner.gid},'trainings',10)`;
    await sql`select private.award_titles(${owner.gid},private.planning_now_ms(),null,'result',null)`;
    expect(await database.inventory(owner.actor, { kind: 'buy-shop', operationId: randomUUID(), catalogId: 'banner',
      catalogVersion: 'v1', quantity: 1 })).toMatchObject({ ok: true, value: { cosmeticId: 'banner' } });
    await see({ banner: 'arena', pet: null });
    expect(await set('none', 'none')).toMatchObject({ ok: true, receiptId: expect.any(String), value: { banner: 'none', pet: 'none' } });
    await see(none);

    const banner = await pay(owner, 'supporter-banner');
    const dog = await pay(owner, 'camp-dog');
    await see(none);
    expect(await set('supporter', 'camp-dog')).toMatchObject({ ok: true, value: { banner: 'supporter', pet: 'camp-dog' } });
    await see({ banner: 'supporter', pet: 'camp-dog' });
    expect(await store.apply({ ...banner, kind: 'full-refund' })).toMatchObject({ ok: true, status: 'refunded' });
    await see({ banner: null, pet: 'camp-dog' });
    expect(await store.apply({ ...dog, kind: 'full-refund' })).toMatchObject({ ok: true, status: 'refunded' });
    await see(none);
    expect(await storedLooks(owner)).toMatchObject([{ look_banner: 'none', look_pet: null }]);
    expect(await set('supporter', 'none')).toEqual(invalid);
    expect(await set('none', 'camp-dog')).toEqual(invalid);
    await see(none);

    const nextBanner = await pay(owner, 'supporter-banner');
    expect(await set('supporter', 'none')).toMatchObject({ ok: true });
    await see({ banner: 'supporter', pet: null });
    // An operator revocation changes only the entitlement. It must immediately hide the retained look in both public reads.
    await sql`update public.entitlements set status='revoked', revoked_at_ms=greatest(granted_at_ms,private.planning_now_ms()),
      revoke_reason='operator' where order_id=${nextBanner.orderId}`;
    const retained = await storedLooks(owner);
    expect(retained).toMatchObject([{ look_banner: 'supporter', look_pet: null }]);
    await see(none);
    await pay(owner, 'supporter-banner');
    expect(await storedLooks(owner)).toEqual(retained);
    await see({ banner: 'supporter', pet: null });
  });

  // Patch 2.0.2 (SQL56, M48): the Christmas deer, the Winter pass's reward at 25 claimed days.
  it('wears_deer_only_when_owned: the Christmas deer is worn and shown only while its owner holds it', async () => {
    const owner = await fighter(), other = await fighter();
    const rollbackOnly = new Error('roll back the local season and test clock');
    try {
      await sql.begin(async q => {
        // The stand-in is installed only inside this rollback transaction. No other database session observes it.
        await q`create or replace function private.season_pass_now() returns timestamptz
          language sql volatile security invoker set search_path='' as
          $$ select current_setting('cloudiator.test_season_pass_now')::timestamptz $$`;
        const day = (offset: number) => q`select set_config('cloudiator.test_season_pass_now',
          ${new Date(Date.UTC(2040, 0, 1 + offset)).toISOString()},true)`;
        await day(0);
        const [season] = await q`update private.season_passes set starts_at='2040-01-01T00:00:00Z', sales_end_at='2040-01-27T00:00:00Z',
          ends_at='2040-01-29T00:00:00Z', claims_end_at='2040-02-05T00:00:00Z', status='published'
          where access_sku='season-pass-winter' and status='draft' returning id`;
        const seasonId = season.id as string;
        const claim = (who: Fighter, milestoneId?: string) => command(q, who.id, { kind: milestoneId ? 'claim-season-reward' : 'claim-season-day',
          operationId: randomUUID(), seasonId, gladiatorId: who.gid, ...(milestoneId ? { milestoneId } : {}) });
        const wearer = async () => (await q`select look_pet from public.gladiators where id=${owner.gid}`)[0].look_pet;
        expect(await equip(q, owner, 'none', 'christmas-deer')).toEqual(invalid);
        expect(await wearer()).toBeNull();
        for (let offset = 0; offset < 25; offset++) {
          await day(offset);
          expect(await claim(owner)).toMatchObject({ ok: true });
        }
        expect(await claim(owner, 'christmas-deer')).toEqual(invalid);
        const [{ result: reserved }] = await q`select public.reserve_payment_order(${owner.id}::uuid,'season-pass-winter') as result`;
        expect(reserved).toMatchObject({ ok: true, order: { status: 'created' } });
        const order = { orderId: reserved.order.id as string, providerOrderId: `ORDER-${randomUUID()}`, captureId: `CAPTURE-${randomUUID()}` };
        expect((await q`select public.attach_payment_order(${order.orderId}::uuid,${order.providerOrderId},
          'http://127.0.0.1/checkoutnow') as result`)[0].result).toEqual({ ok: true });
        expect((await q`select public.begin_payment_capture(${order.orderId}::uuid,${owner.id}::uuid) as result`)[0].result)
          .toMatchObject({ captureKey: expect.any(String) });
        expect(await settle(q, order, 'completed')).toMatchObject({ status: 'paid' });
        expect(await claim(owner, 'christmas-deer')).toMatchObject({ ok: true, value: { seasonId, milestoneId: 'christmas-deer' } });

        const worn = await equip(q, owner, 'none', 'christmas-deer');
        expect(worn).toEqual({ ok: true, receiptId: expect.any(String), value: { banner: 'none', pet: 'christmas-deer', ...NO_EXTRAS } });
        expect(await wearer()).toBe('christmas-deer');
        expect((await q`select state->'looks' as looks from public.owner_state where owner_id=${owner.id}::uuid`)[0].looks)
          .toMatchObject({ pet: 'christmas-deer', owned: ['christmas-deer'] });
        await q`set constraints all immediate`;
        expect((await q`select actor->'looks' as looks from public.world_actor_reads where gladiator_id=${owner.gid}`)[0].looks)
          .toEqual({ banner: null, pet: 'christmas-deer', skin: null, ...NO_EXTRAS });
        expect((await q`select profile->'actor'->'looks' as looks from public.public_profile_reads where gladiator_id=${owner.gid}`)[0].looks)
          .toEqual({ banner: null, pet: 'christmas-deer', skin: null, ...NO_EXTRAS });
        // Someone who does not hold the deer cannot wear it, and an unknown pet is refused.
        expect(await equip(q, other, 'none', 'christmas-deer')).toEqual(invalid);
        expect(await equip(q, owner, 'none', 'christmas-reindeer')).toEqual(invalid);
        expect(await wearer()).toBe('christmas-deer');
        throw rollbackOnly;
      });
    } catch (error) {
      if (error !== rollbackOnly) throw error;
    }
  });

  it('no_installed_list_names_hound_without_deer: every installed definition that lists the Ember hound also lists the deer, and every pet list all six pets', async () => {
    // Would catch: a function, CHECK or view that admits the Ember hound but not the Christmas deer (a new category's live lists).
    // 2.0.7 (SQL74 A): the restated look rules (project_character, set_looks, set_pet, the trip trigger) read the one list of pets,
    // private.pet_coats(); the CHECKs and the owner read (a signed-in reader cannot call a private function) name all six. SQL74 C: the
    // pet reports and the audit line of a Clear or Keep name all six in their CHECKs; report-pet and the owner's tab read the one list.
    const definitions = await sql<{ name: string; definition: string }[]>`
      select 'function '||n.nspname||'.'||p.proname as name, pg_get_functiondef(p.oid) as definition
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind in ('f','p')
      union all
      select 'constraint '||n.nspname||'.'||t.relname||'.'||c.conname, pg_get_constraintdef(c.oid)
        from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace
        where n.nspname in ('public','private')
      union all
      select 'view '||n.nspname||'.'||v.relname, pg_get_viewdef(v.oid)
        from pg_class v join pg_namespace n on n.oid=v.relnamespace where n.nspname in ('public','private') and v.relkind in ('v','m')`;
    const hound = definitions.filter(row => row.definition.includes('ember-hound'));
    expect(hound.map(row => row.name).sort()).toEqual([
      'constraint private.entitlement_products.entitlement_products_check',
      'constraint private.game_info_audit.game_info_audit_pet_check',
      'constraint private.pet_reports.pet_reports_pet_check',
      'constraint private.season_pass_milestones.season_pass_milestones_check',
      'constraint public.entitlements.entitlements_season_origin_check',
      'constraint public.gladiators.gladiators_look_pet_check',
      'constraint public.pet_words.pet_words_coat_check',
      'constraint public.pet_words.pet_words_pet_check',
      'constraint public.trip_pets.trip_pets_coat_check',
      'constraint public.trip_pets.trip_pets_pet_check',
      'function private.clear_unowned_season_looks',
      'function private.pet_coats',
      'function private.revoke_entitlement',
      // SQL65 (M57, idea 190): the Codes tab lists and makes codes for the six season rewards, the deer among them.
      'function public.owner_codes',
      'view public.owner_state',
    ]);
    expect(hound.filter(row => !row.definition.includes('christmas-deer')).map(row => row.name)).toEqual([]);
    // Every list of pets (not of season rewards) names all six. 2.0.7 (SQL74 B): the price list's products name them all too, the coats
    // of all six among them.
    const petLists = ['constraint private.entitlement_products.entitlement_products_check',
      'constraint private.game_info_audit.game_info_audit_pet_check', 'constraint private.pet_reports.pet_reports_pet_check',
      'constraint public.gladiators.gladiators_look_pet_check', 'constraint public.pet_words.pet_words_coat_check',
      'constraint public.pet_words.pet_words_pet_check', 'constraint public.trip_pets.trip_pets_coat_check',
      'constraint public.trip_pets.trip_pets_pet_check', 'function private.pet_coats', 'view public.owner_state'];
    for (const name of petLists) {
      const { definition } = hound.find(row => row.name === name)!;
      expect(PET_IDS.filter(pet => !definition.includes(pet)), name).toEqual([]);
    }
    // The look rules read that one list, and so do report-pet and the owner's pets tab (SQL74 C).
    for (const name of ['private.project_character', 'public.set_looks', 'public.set_pet', 'private.record_trip_pet', 'public.report_pet',
      'public.owner_pets']) {
      expect(definitions.find(row => row.name === `function ${name}`)?.definition, name).toContain('private.pet_coats()');
    }
  });
});
