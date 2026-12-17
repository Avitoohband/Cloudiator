import { describe, expect, it } from 'vitest';
import type { UseDyeCommand } from '../../supabase/functions/_shared/contracts/commands';
import { dyeStockRows, dyeUseController, dyeUseRefusal, runningColors } from '../../src/features/character/dye-stock';

const NOW = 1_800_000_000_000, DAY = 86_400_000;

describe('dyeStockRows', () => {
  it('lists the stock with unused counts and days left, in manifest order', () => {
    const rows = dyeStockRows({ unused: { gold: 2, jade: 1 }, running: { gold: NOW + 13.5 * DAY, bronze: NOW + 2 * DAY } }, NOW);
    expect(rows).toEqual([
      { color: 'bronze', name: 'Bronze', unused: 0, left: '2 days left' },
      { color: 'gold', name: 'Gold', unused: 2, left: '14 days left' },
      { color: 'jade', name: 'Jade', unused: 1, left: null },
    ]);
  });
  it('rounds the time left up, so a dye used just now reads 30 days left and a row never shows less than is left', () => {
    const left = (end: number) => dyeStockRows({ unused: {}, running: { gold: end } }, NOW)[0]?.left;
    expect(left(NOW + 30 * DAY - 2_000)).toBe('30 days left');
    expect(left(NOW + 13.5 * DAY)).toBe('14 days left');
    expect(left(NOW + 2 * DAY)).toBe('2 days left');
    expect(left(NOW + DAY + 1)).toBe('2 days left');
    expect(left(NOW + DAY)).toBe('24 hours left');
    expect(left(NOW + 90 * 60_000)).toBe('2 hours left');
    expect(left(NOW + 1)).toBe('1 hour left');
  });
  it('drops a color with nothing unused whose run has ended, and an empty or missing stock lists nothing', () => {
    expect(dyeStockRows({ unused: { gold: 0 }, running: { gold: NOW } }, NOW)).toEqual([]);
    expect(dyeStockRows(undefined, NOW)).toEqual([]);
  });
  it('counts a color as running only while its end is after now', () => {
    const stock = { unused: {}, running: { gold: NOW + 1, jade: NOW, blue: NOW - 1 } };
    expect(runningColors(stock, NOW)).toEqual(['gold']);
  });
});

describe('Use', () => {
  const setup = (answers: (() => Promise<any>)[]) => {
    const sent: UseDyeCommand[] = [], states: [string | null, string | null][] = [];
    let n = 0;
    const controller = dyeUseController({ send: () => async command => { sent.push(command); return answers.shift()!(); }, refresh: async () => {},
      notify: (pending, error) => states.push([pending, error]), newId: () => `op-${++n}` });
    return { sent, states, controller };
  };
  const ok = async () => ({ ok: true as const, receiptId: 'r', value: { color: 'gold', endsAtMs: 1, unused: 1 } });
  it('sends one use-dye per press and is disabled while pending', async () => {
    let release!: () => void;
    const { sent, states, controller } = setup([() => new Promise(done => { release = () => done(ok()); })]);
    const first = controller.use('gold');
    expect(controller.pending).toBe('gold');
    await controller.use('gold'); await controller.use('jade');
    expect(sent).toHaveLength(1);
    release(); await first;
    expect(sent[0]).toEqual({ kind: 'use-dye', operationId: 'op-1', color: 'gold' });
    expect(controller.pending).toBeNull();
    expect(states.at(-1)).toEqual([null, null]);
  });
  it('a retry after a network failure reuses the operation id', async () => {
    const { sent, states, controller } = setup([async () => { throw new Error('offline'); }, ok, ok]);
    await controller.use('gold');
    expect(states.at(-1)).toEqual([null, 'The dye could not be used. Try again.']);
    await controller.use('gold');
    expect(sent.map(command => command.operationId)).toEqual(['op-1', 'op-1']);
    await controller.use('gold');
    expect(sent[2].operationId).toBe('op-2');
  });
  it('a refusal that decided gets a new operation, and says why', async () => {
    const { sent, states, controller } = setup([async () => ({ ok: false as const, code: 'not-found' as const }), ok]);
    await controller.use('gold'); await controller.use('gold');
    expect(states[1]).toEqual([null, 'You have no unused dye of that color.']);
    expect(sent.map(command => command.operationId)).toEqual(['op-1', 'op-2']);
    expect(dyeUseRefusal('action-limit')).toBe('Too many actions today. Try again tomorrow.');
  });
});
