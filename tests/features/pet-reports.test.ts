import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportedPet } from '@contracts/owner-pets';

// Patch 2.0.7 (SQL74 C, M64): the client of a Game Info editor's Reported pets. List, Clear words and Keep through the `game-info` Edge
// function with exactly the contract's keys (Clear and Keep with the words version the list gave); answers read through the contract
// (unknown keys dropped, a pet this client cannot read left out, a malformed answer unavailable); a refusal named by its HTTP status.
const invoke = vi.hoisted(() => ({ answer: null as null | (() => Promise<{ data: unknown; error: unknown }>), calls: [] as unknown[][] }));
vi.mock('../../src/lib/api/client', () => ({
  getBrowserClient: () => invoke.answer ? { functions: { invoke: (...args: unknown[]) => { invoke.calls.push(args); return invoke.answer!(); } } } : null,
}));

const { clearPetWords, keepPetWords, listReportedPets } = await import('../../src/features/game-info/pet-reports');

const pet = (over: Partial<ReportedPet> = {}): ReportedPet => ({ gladiatorId: '55555555-5555-4555-8555-555555555555', pet: 'winged-cat',
  ownerName: 'Talia', name: 'Mochi', lines: ['Mrrow.', 'I could fly. I choose to nap.'], version: '0123456789abcdef'.repeat(4), reports: 3, ...over });
const ok = (data: unknown) => async () => ({ data, error: null });
const refused = (status: number, body: unknown) => async () => ({ data: null,
  error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: new Response(JSON.stringify(body), { status }) }) });

afterEach(() => { invoke.answer = null; invoke.calls = []; });

describe('listReportedPets', () => {
  it('asks for the list and keeps the server order, without unknown keys', async () => {
    const owl = pet({ gladiatorId: '66666666-6666-4666-8666-666666666666', pet: 'owl', name: null, lines: [], reports: 1 });
    invoke.answer = ok({ ok: true, pets: [{ ...pet(), audit: 'x' }, owl], extra: 1 });
    expect(await listReportedPets()).toEqual({ ok: true, pets: [pet(), owl] });
    expect(invoke.calls).toEqual([['game-info', { body: { tab: 'pets', action: 'list' }, timeout: 20_000 }]]);
    invoke.answer = ok({ ok: true, pets: [] });
    expect(await listReportedPets()).toEqual({ ok: true, pets: [] });
  });

  it('leaves out a pet it cannot read (a newer server\'s pet) and keeps the others', async () => {
    invoke.answer = ok({ ok: true, pets: [pet({ pet: 'fox' as ReportedPet['pet'] }), pet(), pet({ reports: 0 }), null] });
    expect(await listReportedPets()).toEqual({ ok: true, pets: [pet()] });
  });

  it('is unavailable for a malformed answer or no client, and names a refusal by its status', async () => {
    for (const data of [{ ok: true }, { ok: true, pets: 'many' }, { ok: false }, null]) {
      invoke.answer = ok(data);
      expect(await listReportedPets(), JSON.stringify(data)).toEqual({ ok: false, code: 'unavailable' });
    }
    for (const [status, code] of [[403, 'forbidden'], [400, 'invalid'], [404, 'not-found'], [409, 'conflict'], [429, 'rate-limited'], [503, 'unavailable'], [500, 'unavailable']] as const) {
      invoke.answer = refused(status, { ok: false, code });
      expect(await listReportedPets(), String(status)).toEqual({ ok: false, code });
    }
    invoke.answer = async () => ({ data: null, error: new Error('Failed to send a request to the Edge Function') });
    expect(await listReportedPets()).toEqual({ ok: false, code: 'unavailable' });
    invoke.answer = async () => { throw new Error('network'); };
    expect(await listReportedPets()).toEqual({ ok: false, code: 'unavailable' });
    invoke.answer = null;
    expect(await listReportedPets()).toEqual({ ok: false, code: 'unavailable' });
  });
});

describe('clearPetWords and keepPetWords', () => {
  it('send the pet and the version the list gave, and read how many reports closed', async () => {
    invoke.answer = ok({ ok: true, outcome: 'cleared', reports: 3, words: ['Mrrow.'] });
    expect(await clearPetWords(pet())).toEqual({ ok: true, reports: 3 });
    invoke.answer = ok({ ok: true, outcome: 'kept', reports: 1 });
    expect(await keepPetWords(pet({ pet: 'owl' }))).toEqual({ ok: true, reports: 1 });
    const { gladiatorId, version } = pet();
    expect(invoke.calls).toEqual([['game-info', { body: { tab: 'pets', action: 'clear', gladiatorId, pet: 'winged-cat', version }, timeout: 20_000 }],
      ['game-info', { body: { tab: 'pets', action: 'keep', gladiatorId, pet: 'owl', version }, timeout: 20_000 }]]);
  });

  it('are unavailable for another action\'s answer, and pass a conflict on', async () => {
    invoke.answer = ok({ ok: true, outcome: 'kept', reports: 3 });
    expect(await clearPetWords(pet())).toEqual({ ok: false, code: 'unavailable' });
    invoke.answer = ok({ ok: true, outcome: 'cleared', reports: 0 });
    expect(await clearPetWords(pet())).toEqual({ ok: false, code: 'unavailable' });
    invoke.answer = ok({ ok: true, pets: [] });
    expect(await keepPetWords(pet())).toEqual({ ok: false, code: 'unavailable' });
    invoke.answer = refused(409, { ok: false, code: 'conflict' });
    expect(await keepPetWords(pet())).toEqual({ ok: false, code: 'conflict' });
    invoke.answer = refused(429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 });
    expect(await clearPetWords(pet())).toEqual({ ok: false, code: 'rate-limited' });
  });
});
