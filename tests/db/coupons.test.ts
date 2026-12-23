import { createHash, randomBytes, randomUUID, randomInt } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import type { RedeemCouponCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { Sku } from '../../supabase/functions/_shared/contracts/payments.ts';
import { account, admin, anonymous, creation, directEdge, resetIdentity, sql } from '../fixtures/db.ts';

const database = createDatabase(admin);
const GAME_DAY_MS = 14_400_000;
const notFound = { ok: false, code: 'not-found' };
const redeemed = { ok: false, code: 'redeemed' };
const wrongCodeLimit = { ok: false, code: 'coupon-wrong-code-limit' };
const owned = { ok: false, code: 'owned' };
const invalid = { ok: false, code: 'invalid' };
const testCode = () => 'TEST-' + randomBytes(10).toString('hex').toUpperCase();
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::bigint as now`)[0].now);

async function fighter() {
  const { id } = await account();
  const actor = { userId: id };
  const created = await database.createGladiator(actor, creation('Coupon ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  return { id, actor, gid: created.value.gladiatorId };
}

type Fighter = Awaited<ReturnType<typeof fighter>>;
type Coupon = { id: string; code: string };

async function issue(sku: Sku = 'camp-dog', maxRedemptions = 1): Promise<Coupon> {
  const code = testCode();
  const expiresAt = await dbNow() + 3_600_000;
  const [coupon] = await sql<{ id: string; code: string }[]>`
    select coupon_id as id, code from private.create_coupon(${code},${sku},${maxRedemptions},${expiresAt},'DB coupon fixture')`;
  // A boolean assertion keeps even synthetic code text out of failed diagnostics.
  expect(coupon.code === code).toBe(true);
  return coupon;
}

const redeemCommand = (code: string, operationId: string = randomUUID()): RedeemCouponCommand => ({ kind: 'redeem-coupon', operationId, code });
const redeem = (owner: Fighter, coupon: Coupon, operationId?: string) =>
  database.redeemCoupon(owner.actor, redeemCommand(coupon.code, operationId));
const granted = (sku: Sku, bagSlotsBought = 0, capacity = 60) =>
  ({ ok: true, receiptId: expect.any(String), value: { sku, bagSlotsBought, capacity } });
const uses = (coupon: Coupon) => sql`select redemptions from private.coupons where id=${coupon.id}`;
const receipts = (owner: Pick<Fighter, 'id'>) => sql`select request, request_digest, result from public.operation_receipts
  where owner_id=${owner.id} and request->>'kind'='redeem-coupon'`;
const failures = (owner: Pick<Fighter, 'id'>, q = sql) => q`select game_day::int, failures from private.coupon_failures where owner_id=${owner.id}`;
const seedFailures = (owner: Pick<Fighter, 'id'>, day: number, count: number, q = sql) => q`
  insert into private.coupon_failures(owner_id,game_day,failures) values(${owner.id},${day},${count})`;

async function currentGameDay(minRemainingMs: number) {
  const now = async () => Number((await sql`select private.planning_now_ms() as ms`)[0].ms);
  const remaining = GAME_DAY_MS - (await now()) % GAME_DAY_MS;
  if (remaining < minRemainingMs) await new Promise(resolve => setTimeout(resolve, remaining + 50));
  return Math.floor(await now() / GAME_DAY_MS);
}

async function seedPayPalOrder(owner: Fighter, sku: Sku, status: 'created' | 'open' | 'capturing' | 'pending' | 'paid') {
  const id = randomUUID();
  const now = await dbNow();
  await sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
    select ${id},${owner.id},p.sku,p.amount_minor,p.currency,'fake','created',${now},${now}
    from public.paid_catalog p where p.sku=${sku}`;
  if (status === 'capturing') await sql`update public.payment_orders set status='open' where id=${id}`;
  if (status !== 'created') {
    await sql`update public.payment_orders set status=${status},paid_at_ms=${status === 'paid' ? now : null} where id=${id}`;
  }
  return id;
}

const orderState = (id: string) => sql`select status, closed_at_ms is not null as closed
  from public.payment_orders where id=${id}`;

async function waitForCouponCalls(count: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [{ waiting }] = await sql`select count(*)::int as waiting from pg_stat_activity
      where wait_event_type='Lock' and query ilike '%redeem_coupon%'`;
    if (waiting >= count) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(`fewer than ${count} coupon calls waited for a lock`);
}

describe('coupon redemptions and operator SQL (SQL36 section 6)', () => {
  beforeEach(resetIdentity);
  afterAll(() => sql.end());

  it('redeems a code once per account up to its cap, until expiry or revocation', async () => {
    const [first, second, third] = await Promise.all([fighter(), fighter(), fighter()]);
    const coupon = await issue('camp-dog', 2);
    const operationId = randomUUID();
    const firstResult = await redeem(first, coupon, operationId);
    expect(firstResult).toEqual(granted('camp-dog'));
    expect(await redeem(first, coupon, operationId)).toEqual(firstResult);
    expect(await failures(first)).toEqual([]);
    expect(await redeem(first, coupon)).toEqual(redeemed);
    const retryFailures = await failures(first);
    expect(retryFailures).toEqual([{ game_day: expect.any(Number), failures: 1 }]);
    const sameSku = await issue('camp-dog');
    expect(await redeem(first, sameSku)).toEqual(owned);
    expect(await uses(sameSku)).toEqual([{ redemptions: 0 }]);
    expect(await failures(first)).toEqual(retryFailures);
    expect(await redeem(second, coupon)).toEqual(granted('camp-dog'));
    expect(await redeem(third, coupon)).toEqual(notFound);
    expect(await redeem(first, coupon, operationId)).toEqual(firstResult);
    expect(await uses(coupon)).toEqual([{ redemptions: 2 }]);
    const entitlements = await sql`select e.owner_id,e.sku,e.slot,e.source,e.order_id from public.entitlements e
      join private.coupon_redemptions r on r.id=e.redemption_id and r.owner_id=e.owner_id
      where r.coupon_id=${coupon.id} and e.status='active'`;
    expect(entitlements).toHaveLength(2);
    expect(entitlements).toEqual(expect.arrayContaining(
      [first, second].map(({ id }) => ({ owner_id: id, sku: 'camp-dog', slot: 1, source: 'coupon', order_id: null })),
    ));
    expect(await receipts(first)).toHaveLength(1);
    expect(await receipts(third)).toEqual([]);

    const expiring = await issue('supporter-banner', 2);
    expect(await redeem(first, expiring)).toEqual(granted('supporter-banner'));
    await sql`update private.coupons set expires_at_ms=${await dbNow() - 1} where id=${expiring.id}`;
    expect(await redeem(second, expiring)).toEqual(notFound);
    const revocable = await issue('supporter-banner', 2);
    expect(await redeem(second, revocable)).toEqual(granted('supporter-banner'));
    await sql`select private.revoke_coupon(${revocable.id})`;
    expect(await redeem(third, revocable)).toEqual(notFound);
    expect(await uses(expiring)).toEqual([{ redemptions: 1 }]);
    expect(await uses(revocable)).toEqual([{ redemptions: 1 }]);
  });

  it('gives each season reward by code, as a coupon grant; Winter Supporter also gives its title once (SQL65, idea 190)', async () => {
    const owner = await fighter();
    const rewards = ['oak-banner', 'pine-banner', 'ember-banner', 'ember-hound', 'christmas-deer', 'winter-supporter'] as unknown as Sku[];
    for (const sku of rewards) expect(await redeem(owner, await issue(sku))).toEqual(granted(sku));
    expect(await sql`select sku, source from public.entitlements where owner_id=${owner.id} and status='active' order by sku`)
      .toEqual([...rewards].sort().map(sku => ({ sku, source: 'coupon' })));
    expect(await sql`select title_id, source from public.gladiator_titles where gladiator_id=${owner.gid}`)
      .toEqual([{ title_id: 'winter-supporter', source: 'season-pass' }]);
    expect(await redeem(owner, await issue('winter-supporter' as Sku))).toEqual(owned);
  });

  it('redeems a code typed in lower case with spaces', async () => {
    const owner = await fighter();
    const normalized = 'TEST-' + randomBytes(6).toString('hex').toUpperCase();
    const provided = ' '.repeat(40) + normalized.toLowerCase();
    const [coupon] = await sql<{ id: string; code: string }[]>`
      select coupon_id as id, code from private.create_coupon(${provided},'supporter-banner',1,${await dbNow() + 3_600_000},'DB coupon fixture')`;
    expect(coupon.code === normalized).toBe(true);
    const spaced = '  ' + coupon.code.toLowerCase().replace('-', ' - ') + '  ';
    const operationId = randomUUID();
    const result = await database.redeemCoupon(owner.actor, redeemCommand(spaced, operationId.toUpperCase()));
    expect(result).toEqual(granted('supporter-banner'));
    expect(await redeem(owner, coupon, operationId)).toEqual(result);
    expect(await redeem(owner, await issue('camp-dog'), operationId)).toEqual({ ok: false, code: 'conflict' });
    expect(await uses(coupon)).toEqual([{ redemptions: 1 }]);
  });

  it('refuses new custom codes with fewer than 16 normalized alphanumeric characters', async () => {
    const expiresAt = await dbNow() + 3_600_000;
    for (const code of ['ABCD', ' A - B ----------------- C - D ', 'ABCD-EFGH-IJKL-MNO']) {
      await expect(sql`select 1 from private.create_coupon(${code},'camp-dog',1,${expiresAt},'Short coupon fixture')`)
        .rejects.toMatchObject({ message: 'custom coupon codes require at least 16 alphanumeric characters' });
      expect(await sql`select 1 from private.coupons where code_digest=private.coupon_code_digest(${code})`).toEqual([]);
    }
  });

  it('redeems generated codes and replays their original receipt', async () => {
    const owner = await fighter();
    const [coupon] = await sql<{ id: string; code: string }[]>`select coupon_id as id,code
      from private.create_coupon(null,'camp-dog',1,${await dbNow() + 3_600_000},'Generated coupon fixture')`;
    const operationId = randomUUID();
    const result = await redeem(owner, coupon, operationId);
    expect(result).toEqual(granted('camp-dog'));
    expect(await redeem(owner, coupon, operationId)).toEqual(result);
    expect(await uses(coupon)).toEqual([{ redemptions: 1 }]);
  });

  it('continues to redeem an already-issued short coupon', async () => {
    const owner = await fighter();
    const issuedAt = await dbNow();
    // A fresh short code each run: a fixed one collides with the row an earlier run of this file left behind.
    const code = `A${randomInt(36 ** 5).toString(36).toUpperCase().padStart(5, '0')}`;
    const digest = createHash('sha256').update(code).digest();
    const [{ id }] = await sql<{ id: string }[]>`insert into private.coupons(code_digest,sku,max_redemptions,created_at_ms,expires_at_ms,note)
      values(${digest},'camp-dog',1,${issuedAt},${issuedAt + 3_600_000},'Legacy coupon fixture') returning id`;
    expect(await redeem(owner, { id, code })).toEqual(granted('camp-dog'));
  });

  it('counts unknown, expired, revoked, used-up and already-redeemed coupons toward 20 misses per game day', async () => {
    const owner = await fighter();
    const other = await fighter();
    const expired = await issue();
    const revoked = await issue();
    const used = await issue();
    const alreadyRedeemed = await issue('supporter-banner', 2);
    await sql`update private.coupons set expires_at_ms=${await dbNow() - 1} where id=${expired.id}`;
    await sql`select private.revoke_coupon(${revoked.id})`;
    expect(await redeem(other, used)).toEqual(granted('camp-dog'));
    expect(await redeem(owner, alreadyRedeemed)).toEqual(granted('supporter-banner'));
    const misses = [testCode(), expired.code, revoked.code, used.code].map(code => ({ command: redeemCommand(code), refusal: notFound }));
    misses.push({ command: redeemCommand(alreadyRedeemed.code), refusal: redeemed });
    // A repeated miss still costs an attempt because a miss never writes a receipt.
    const today = await currentGameDay(10_000);
    for (let i = 0; i < 20; i++) {
      const { command, refusal } = misses[i % misses.length];
      expect(await database.redeemCoupon(owner.actor, command)).toEqual(refusal);
      expect(await failures(owner)).toEqual([{ game_day: today, failures: i + 1 }]);
    }
    for (const { command } of misses) {
      expect(await database.redeemCoupon(owner.actor, command)).toEqual(wrongCodeLimit);
    }
    expect(await failures(owner)).toEqual([{ game_day: today, failures: 20 }]);
    expect(await receipts(owner)).toHaveLength(1);
    expect(await failures(other)).toEqual([]);
    expect(await database.redeemCoupon(other.actor, misses[0].command)).toEqual(notFound);
    expect(await failures(other)).toEqual([{ game_day: today, failures: 1 }]);
  }, 20_000);

  it('redeems and replays a valid coupon with the wrong-code budget exhausted', async () => {
    const owner = await fighter();
    const valid = await issue('supporter-banner');
    const day = await currentGameDay(5000);
    await seedFailures(owner, day, 20);
    const operationId = randomUUID();
    const result = await redeem(owner, valid, operationId);
    expect(result).toEqual(granted('supporter-banner'));
    expect(await redeem(owner, valid, operationId)).toEqual(result);
    expect(await database.redeemCoupon(owner.actor, redeemCommand(testCode()))).toEqual(wrongCodeLimit);
    expect(await failures(owner)).toEqual([{ game_day: day, failures: 20 }]);
    expect(await uses(valid)).toEqual([{ redemptions: 1 }]);
    expect(await receipts(owner)).toHaveLength(1);
  }, 15_000);

  it('starts a new budget at the next game-day boundary within the same UTC date', async () => {
    const owner = await fighter();
    const command = redeemCommand(testCode());
    const boundary = Date.UTC(2027, 0, 4, 4);
    const day = boundary / GAME_DAY_MS;
    // Roll back the planning clock override and all failure-counter writes.
    const rollback = Error('discard coupon clock fixture');
    await expect(sql.begin(async tx => {
      const setClock = (ms: number) => tx.unsafe(`create or replace function private.planning_now_ms() returns bigint
        language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
      const tryCode = async () => (await tx`select public.redeem_coupon(${owner.id},${command.operationId},
        ${tx.json({ command })}) as result`)[0].result;
      await seedFailures(owner, day - 1, 20, tx);
      await setClock(boundary - 1);
      expect(await tryCode()).toEqual(wrongCodeLimit);
      await setClock(boundary);
      expect(await tryCode()).toEqual(notFound);
      expect(await failures(owner, tx)).toEqual([{ game_day: day, failures: 1 }]);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('enforces the coupon failure budget through authenticated game-command before gladiator creation', async () => {
    const owner = await account();
    const valid = await issue();
    const today = await currentGameDay(12_000);
    const tryCode = (code: string) => directEdge(owner.token, redeemCommand(code));
    // The Edge parser admits this string, although its normalized form is invalid.
    const malformedCode = '- A B C -';
    const attempts = [valid.code, testCode(), malformedCode];

    expect(await sql`select id from public.gladiators where owner_id=${owner.id}`).toEqual([]);
    await seedFailures(owner, today, 17);
    for (const [index, code] of attempts.entries()) {
      expect(tryCode(code)).toEqual({ status: 404, origin: expect.any(String), body: notFound });
      expect(await failures(owner)).toEqual([{ game_day: today, failures: index + 18 }]);
    }
    for (const code of [testCode(), valid.code, malformedCode]) {
      expect(tryCode(code)).toEqual({ status: 409, origin: expect.any(String), body: wrongCodeLimit });
    }
    expect(await failures(owner)).toEqual([{ game_day: today, failures: 20 }]);
    expect(await uses(valid)).toEqual([{ redemptions: 0 }]);
    expect(await receipts(owner)).toEqual([]);
  }, 35_000);

  it.each([
    { before: 18, codes: ['not-found', 'not-found'] },
    { before: 19, codes: ['coupon-wrong-code-limit', 'not-found'] },
  ])('serializes two concurrent misses for an account with $before previous misses', async ({ before, codes }) => {
    const owner = await fighter();
    const day = await currentGameDay(10_000);
    await seedFailures(owner, day, before);
    const attempts: ReturnType<typeof database.redeemCoupon>[] = [];
    try {
      await sql.begin(async tx => {
        await tx`select id from public.gladiators where id=${owner.gid} for no key update`;
        attempts.push(database.redeemCoupon(owner.actor, redeemCommand(testCode())),
          database.redeemCoupon(owner.actor, redeemCommand(testCode())));
        await waitForCouponCalls(2);
      });
    } finally {
      await Promise.allSettled(attempts);
    }
    const results = await Promise.all(attempts);
    expect(results.map(result => result.ok ? 'ok' : result.code).sort()).toEqual(codes);
    expect(await failures(owner)).toEqual([{ game_day: day, failures: 20 }]);
    expect(await receipts(owner)).toEqual([]);
  }, 20_000);

  it('grants one redemption of a one-use code to two concurrent accounts', async () => {
    const [first, second] = await Promise.all([fighter(), fighter()]);
    const coupon = await issue('bag-slots');
    const attempts: ReturnType<typeof redeem>[] = [];
    try {
      await sql.begin(async tx => {
        await tx`select id from private.coupons where id=${coupon.id} for update`;
        attempts.push(redeem(first, coupon), redeem(second, coupon));
        await waitForCouponCalls(2);
      });
    } finally {
      await Promise.allSettled(attempts);
    }
    const results = await Promise.all(attempts);
    expect(results.filter(result => result.ok)).toEqual([granted('bag-slots', 1, 70)]);
    expect(results.filter(result => !result.ok)).toEqual([notFound]);
    expect(await uses(coupon)).toEqual([{ redemptions: 1 }]);
    expect(await sql`select count(*)::int as grants from private.coupon_redemptions r
      join public.entitlements e on e.redemption_id=r.id where r.coupon_id=${coupon.id}`).toEqual([{ grants: 1 }]);
    expect([...await receipts(first), ...await receipts(second)]).toHaveLength(1);
  });

  it('refuses a coupon that expires while waiting for its row lock', async () => {
    const owner = await fighter();
    const coupon = await issue();
    let attempt: ReturnType<typeof redeem> | undefined;
    try {
      await sql.begin(async tx => {
        await tx`select id from private.coupons where id=${coupon.id} for update`;
        attempt = redeem(owner, coupon);
        await waitForCouponCalls(1);
        // Give the locked row a deadline after the waiter started, then wait using the database clock.
        // A decision with a time captured before waiting would still consider that deadline in the future.
        await tx`update private.coupons set expires_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint+100
          where id=${coupon.id}`;
        await tx`select pg_sleep(greatest(0,(expires_at_ms+10)/1000.0-extract(epoch from clock_timestamp()))::double precision)
          from private.coupons where id=${coupon.id}`;
      });
    } finally {
      if (attempt) await Promise.allSettled([attempt]);
    }
    expect(await attempt).toEqual(notFound);
    expect(await uses(coupon)).toEqual([{ redemptions: 0 }]);
    expect(await receipts(owner)).toEqual([]);
  });

  it('keeps the code text out of every table and receipt', async () => {
    const owner = await fighter();
    const coupon = await issue();
    const typed = coupon.code.toLowerCase().replace('-', ' - ');
    const operationId = randomUUID();
    const result = await database.redeemCoupon(owner.actor, redeemCommand(typed, operationId));
    expect(result).toEqual(granted('camp-dog'));
    const digest = createHash('sha256').update(coupon.code, 'utf8').digest();
    const rows = await receipts(owner);
    // Compare booleans before asserting on any structures which might include the test code on failure.
    expect(rows.length === 1 && Object.keys(rows[0].request).length === 2
      && rows[0].request.kind === 'redeem-coupon' && rows[0].request.operationId === operationId).toBe(true);
    expect(digest.equals(rows[0].request_digest)).toBe(true);
    expect(isDeepStrictEqual(rows[0].result, result)).toBe(true);
    const [{ code_digest: storedDigest }] = await sql`select code_digest from private.coupons where id=${coupon.id}`;
    expect(digest.equals(storedDigest)).toBe(true);

    const rejectedCode = testCode();
    const note = 'Accidentally copied ' + rejectedCode.toLowerCase().replace('-', ' - ');
    const rejected = await sql`select 1 from private.create_coupon(${rejectedCode},'camp-dog',1,${await dbNow() + 3_600_000},${note})`
      .then(() => false, (error: unknown) => error instanceof Error && error.message === 'coupon note contains its code');
    expect(rejected).toBe(true);

    const tables = await sql<{ schemaname: string; tablename: string }[]>`
      select schemaname,tablename from pg_catalog.pg_tables where schemaname in ('public','private') order by 1,2`;
    // Row JSON includes all text/jsonb columns, including nested JSON strings, without returning any row contents.
    const leaked = await Promise.all(tables.map(async ({ schemaname, tablename }) => {
      const [{ found }] = await sql`select exists(
        select 1 from ${sql(schemaname)}.${sql(tablename)} t
        where position(${coupon.code.toLowerCase()} in lower(to_jsonb(t)::text))>0
          or position(${typed} in lower(to_jsonb(t)::text))>0
      ) as found`;
      return found ? `${schemaname}.${tablename}` : null;
    }));
    expect(leaked.filter(Boolean)).toEqual([]);
  });

  it('refuses a note token matching a different stored coupon digest', async () => {
    const existing = await issue();
    await sql`select private.revoke_coupon(${existing.id})`;
    const newCode = testCode();
    const note = `Copied from a prior campaign (${existing.code.toLowerCase()}).`;
    const expiresAt = await dbNow() + 3_600_000;
    const rollback = Error('discard operator note fixture');
    const error: unknown = await sql.begin(async tx => {
      await tx`select 1 from private.create_coupon(${newCode},'camp-dog',1,${expiresAt},${note})`;
      // Keep the fixture out of committed rows even if the implementation incorrectly accepts it.
      throw rollback;
    }).catch((reason: unknown) => reason);
    expect(error instanceof Error && error.message === 'coupon note contains a stored code').toBe(true);
    const digest = createHash('sha256').update(newCode, 'utf8').digest();
    expect(await sql`select id from private.coupons where code_digest=${digest}`).toEqual([]);
  });

  it('generates 1,000 distinct codes matching ^CAMP(-[0-9A-HJKMNP-TV-Z]{4}){4}$', async () => {
    // The 1,000 fixtures are never committed or returned to the caller of this test.
    const rollback = Error('discard generated coupon fixtures');
    const expiresAt = await dbNow() + 3_600_000;
    await expect(sql.begin(async tx => {
      const [counts] = await tx`select count(*)::int as total, count(distinct c.code)::int as distinct_codes,
          count(*) filter (where c.code ~ '^CAMP(-[0-9A-HJKMNP-TV-Z]{4}){4}$')::int as matching
        from generate_series(1,1000) n
        cross join lateral private.create_coupon(null,'camp-dog',1,${expiresAt},'DB coupon fixture ' || n) c`;
      expect(counts).toEqual({ total: 1000, distinct_codes: 1000, matching: 1000 });
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('counts active renown and PayPal bag slots and a pending PayPal slot against coupon grants', async () => {
    const owner = await fighter();
    const paidOrder = await seedPayPalOrder(owner, 'bag-slots', 'paid');
    const pendingOrder = await seedPayPalOrder(owner, 'bag-slots', 'pending');
    const now = await dbNow();
    await sql`insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms)
      values(${owner.id},'bag-slots',1,'renown',null,${now}),(${owner.id},'bag-slots',2,'paypal',${paidOrder},${now})`;
    const third = await issue('bag-slots');
    const fourth = await issue('bag-slots');
    expect(await redeem(owner, third)).toEqual(owned);
    expect(await uses(third)).toEqual([{ redemptions: 0 }]);
    expect(await receipts(owner)).toEqual([]);
    expect(await failures(owner)).toEqual([]);
    expect(await orderState(pendingOrder)).toEqual([{ status: 'pending', closed: false }]);

    await sql`update public.payment_orders set status='failed',closed_at_ms=${now} where id=${pendingOrder}`;
    expect(await redeem(owner, third)).toEqual(granted('bag-slots', 3, 90));
    expect(await redeem(owner, fourth)).toEqual(owned);
    expect(await uses(fourth)).toEqual([{ redemptions: 0 }]);
    expect(await sql`select slot,source from public.entitlements where owner_id=${owner.id} and sku='bag-slots' order by slot`)
      .toEqual([{ slot: 1, source: 'renown' }, { slot: 2, source: 'paypal' }, { slot: 3, source: 'coupon' }]);
  });

  it('cancels a same-SKU created or open PayPal order only when a cosmetic coupon grants the item', async () => {
    const [owner, other] = await Promise.all([fighter(), fighter()]);
    const created = await seedPayPalOrder(owner, 'supporter-banner', 'created');
    const open = await seedPayPalOrder(owner, 'camp-dog', 'open');
    const otherOrder = await seedPayPalOrder(other, 'camp-dog', 'open');
    const revoked = await issue('camp-dog');
    await sql`select private.revoke_coupon(${revoked.id})`;

    expect(await redeem(owner, revoked)).toEqual(notFound);
    expect(await orderState(open)).toEqual([{ status: 'open', closed: false }]);

    expect(await redeem(owner, await issue('supporter-banner'))).toEqual(granted('supporter-banner'));
    expect(await orderState(created)).toEqual([{ status: 'cancelled', closed: true }]);
    expect(await orderState(open)).toEqual([{ status: 'open', closed: false }]);

    expect(await redeem(owner, await issue('camp-dog'))).toEqual(granted('camp-dog'));
    expect(await orderState(open)).toEqual([{ status: 'cancelled', closed: true }]);
    expect(await orderState(otherOrder)).toEqual([{ status: 'open', closed: false }]);
  });

  it('keeps an open PayPal bag-slot order until a coupon fills the last slot', async () => {
    const owner = await fighter();
    const order = await seedPayPalOrder(owner, 'bag-slots', 'open');
    for (const [count, capacity] of [[1, 70], [2, 80]]) {
      expect(await redeem(owner, await issue('bag-slots'))).toEqual(granted('bag-slots', count, capacity));
      expect(await orderState(order)).toEqual([{ status: 'open', closed: false }]);
    }
    expect(await redeem(owner, await issue('bag-slots'))).toEqual(granted('bag-slots', 3, 90));
    expect(await orderState(order)).toEqual([{ status: 'cancelled', closed: true }]);
  });

  it('preserves capturing and pending PayPal orders when cosmetic coupons grant their SKUs', async () => {
    const owner = await fighter();
    const capturing = await seedPayPalOrder(owner, 'camp-dog', 'capturing');
    const pending = await seedPayPalOrder(owner, 'supporter-banner', 'pending');

    expect(await redeem(owner, await issue('camp-dog'))).toEqual(granted('camp-dog'));
    expect(await redeem(owner, await issue('supporter-banner'))).toEqual(granted('supporter-banner'));
    expect(await orderState(capturing)).toEqual([{ status: 'capturing', closed: false }]);
    expect(await orderState(pending)).toEqual([{ status: 'pending', closed: false }]);
  });

  it('refuses malformed RPC requests without counting code guesses', async () => {
    const owner = await fighter();
    const coupon = await issue();
    const command = redeemCommand(coupon.code);
    for (const input of [command, { command, extra: true }, { command: { ...command, sku: 'camp-dog' } },
      { command: { ...command, operationId: randomUUID() } }, { command: { ...command, code: null } },
      { command: { ...command, code: '- A B C -' } }]) {
      const { data, error } = await admin.rpc('redeem_coupon', { actor_id: owner.id, operation_id: command.operationId, input });
      expect(error === null).toBe(true);
      expect(data).toEqual(invalid);
    }
    expect(await failures(owner)).toEqual([]);
    expect(await uses(coupon)).toEqual([{ redemptions: 0 }]);
    expect(await receipts(owner)).toEqual([]);
  });

  // SQL61 (2.0.2) refused a code for a Season pass reward; SQL65 (2.0.3, idea 190, Avi: "should be able to generate everythin, lilke
  // the dear it self") allows it. A code still holds only a known product.
  it('refuses a code for something that is not a product (SQL65; season rewards are allowed since idea 190)', async () => {
    for (const sku of ['dragon-egg', 'season-reward', 'skin:no-such-skin']) {
      await expect(sql`select private.create_coupon(null,${sku},1,
        floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Reward code test')`, sku).rejects.toMatchObject({ code: '23503' });
    }
  });

  it('answers owned for a Winter pass code when the account already holds the pass (2.0.2, SQL61)', async () => {
    const owner = await fighter();
    const first = await issue('season-pass-winter'), second = await issue('season-pass-winter');
    expect(await redeem(owner, first)).toEqual(granted('season-pass-winter'));
    expect(await redeem(owner, second)).toEqual(owned);
    expect(await uses(second)).toEqual([{ redemptions: 0 }]);
  });

  it('needs the pet for a coat code: pet-needed uses nothing and counts no miss; with the pet, a cat, the owl or a season pet, it redeems (2.0.7, SQL74 B)', async () => {
    const owner = await fighter();
    const petNeeded = { ok: false, code: 'pet-needed' };
    const rose = await issue('coat:owl:rose' as Sku);
    expect(await redeem(owner, rose)).toEqual(petNeeded);
    expect(await uses(rose)).toEqual([{ redemptions: 0 }]);
    expect(await failures(owner)).toEqual([]);
    expect(await receipts(owner)).toEqual([]);
    expect(await sql`select sku from public.entitlements where owner_id=${owner.id}`).toEqual([]);
    // Another pet does not count: the owl's coat needs the owl.
    expect(await redeem(owner, await issue('tabby-cat' as Sku))).toEqual(granted('tabby-cat' as Sku));
    expect(await redeem(owner, rose)).toEqual(petNeeded);
    expect(await redeem(owner, await issue('owl' as Sku))).toEqual(granted('owl' as Sku));
    expect(await redeem(owner, rose)).toEqual(granted('coat:owl:rose' as Sku));
    expect(await uses(rose)).toEqual([{ redemptions: 1 }]);
    // A season pet by code is a pet too, as the camp dog is.
    expect(await redeem(owner, await issue('coat:ember-hound:plum' as Sku))).toEqual(petNeeded);
    expect(await redeem(owner, await issue('ember-hound' as Sku))).toEqual(granted('ember-hound' as Sku));
    expect(await redeem(owner, await issue('coat:ember-hound:plum' as Sku))).toEqual(granted('coat:ember-hound:plum' as Sku));
    // The owl taken back: its coat stays owned (a second code for it is owned), and a new owl coat needs the owl again.
    const [{ id }] = await sql`select id from public.entitlements where owner_id=${owner.id} and sku='owl' and status='active'`;
    await sql`select private.revoke_entitlement(${id})`;
    expect(await redeem(owner, await issue('coat:owl:rose' as Sku))).toEqual(owned);
    expect(await redeem(owner, await issue('coat:owl:snowy' as Sku))).toEqual(petNeeded);
    expect(await failures(owner)).toEqual([]);
    expect(await sql`select sku, status from public.entitlements where owner_id=${owner.id} order by sku collate "C"`).toEqual([
      { sku: 'coat:ember-hound:plum', status: 'active' }, { sku: 'coat:owl:rose', status: 'active' }, { sku: 'ember-hound', status: 'active' },
      { sku: 'owl', status: 'revoked' }, { sku: 'tabby-cat', status: 'active' }]);
  });

  it('takes an item back with revoke_entitlement', async () => {
    const owner = await fighter();
    const banner = await issue('supporter-banner');
    const dog = await issue('camp-dog');
    expect(await redeem(owner, banner)).toEqual(granted('supporter-banner'));
    expect(await redeem(owner, dog)).toEqual(granted('camp-dog'));
    expect(await database.setLooks(owner.actor, { kind: 'set-looks', operationId: randomUUID(), banner: 'supporter', pet: 'camp-dog' }))
      .toMatchObject({ ok: true });
    const active = async (sku: Sku) => (await sql<{ id: string }[]>`
      select id from public.entitlements where owner_id=${owner.id} and sku=${sku} and status='active'`)[0].id;
    const bannerId = await active('supporter-banner');
    const dogId = await active('camp-dog');
    const looks = () => sql`select look_banner,look_pet from public.gladiators where id=${owner.gid}`;
    const revoked = () => sql`select sku,status,revoke_reason,revoked_at_ms>=granted_at_ms as ordered_time
      from public.entitlements where owner_id=${owner.id} and status='revoked' order by sku`;

    await sql`select private.revoke_entitlement(${bannerId})`;
    expect(await looks()).toEqual([{ look_banner: 'none', look_pet: 'camp-dog' }]);
    const { data, error } = await anonymous.from('public_profile_reads').select('profile').eq('gladiator_id', owner.gid).single();
    expect(error).toBeNull();
    // 2.0.4 (SQL70): the look also carries the weapon skin and the two eyes (none worn).
    expect(data?.profile.actor.looks).toEqual({ banner: null, pet: 'camp-dog', skin: null, weaponSkin: null, showWeapon: false, showShield: false });
    await sql`select private.revoke_entitlement(${dogId})`;
    await sql`select private.revoke_entitlement(${dogId})`;
    expect(await looks()).toEqual([{ look_banner: 'none', look_pet: null }]);
    expect(await revoked()).toEqual(['camp-dog', 'supporter-banner'].map(sku =>
      ({ sku, status: 'revoked', revoke_reason: 'operator', ordered_time: true })));
    expect(await uses(banner)).toEqual([{ redemptions: 1 }]);
    expect(await uses(dog)).toEqual([{ redemptions: 1 }]);
  });
});
