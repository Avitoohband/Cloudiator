import { describe, expect, it } from 'vitest';
import type { CommandResult } from '../../supabase/functions/_shared/contracts/commands';
import { READY_RETRY_MS, READY_WAIT_MS, sendUntilReady } from '../../src/lib/api/send-until-ready';

// 2.0.6 Task 14: a command sent while a new slot starts waits for the server and sends the same command again.
type R = CommandResult<string>;
const ok: R = { ok: true, receiptId: 'r', value: 'v' };
const busy = (retryAfterMs?: number): R => ({ ok: false, code: 'processing', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) });

/** A fake clock: sleeping moves it forward, and each sleep is recorded. */
function harness(answers: R[], stopAfterSends = Infinity) {
  let time = 1_000_000;
  const sleeps: number[] = [];
  const sends: number[] = [];
  let waiting = 0;
  const options = {
    onWaiting: () => { waiting += 1; },
    stopped: () => sends.length >= stopAfterSends,
    sleep: async (ms: number) => { sleeps.push(ms); time += ms; },
    now: () => time,
  };
  const send = async (): Promise<R> => { sends.push(time); return answers[Math.min(sends.length - 1, answers.length - 1)]; };
  return { options, send, sends, sleeps, waiting: () => waiting };
}

describe('sendUntilReady', () => {
  it('gives the first answer that is not processing at once', async () => {
    const h = harness([{ ok: false, code: 'inventory-full' }]);
    expect(await sendUntilReady(h.send, h.options)).toEqual({ ok: false, code: 'inventory-full' });
    expect(h.sends).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
    expect(h.waiting()).toBe(0);
  });

  it('retries once after retryAfterMs (at most 5 s) and says nothing of waiting when that answers', async () => {
    const h = harness([busy(60_000), ok]);
    expect(await sendUntilReady(h.send, h.options)).toEqual(ok);
    expect(h.sends).toHaveLength(2);
    expect(h.sleeps).toEqual([5_000]);
    expect(h.waiting()).toBe(0);
  });

  it('uses 1 s when the server gives no gap, and never a negative one', async () => {
    const h = harness([busy(), busy(-5), ok]);
    await sendUntilReady(h.send, h.options);
    expect(h.sleeps).toEqual([1_000, READY_RETRY_MS]);
  });

  it('processing twice then ok: 3 sends, one onWaiting, the later gap is READY_RETRY_MS', async () => {
    const h = harness([busy(300), busy(300), ok]);
    expect(await sendUntilReady(h.send, h.options)).toEqual(ok);
    expect(h.sends).toHaveLength(3);
    expect(h.sleeps).toEqual([300, READY_RETRY_MS]);
    expect(h.waiting()).toBe(1);
  });

  it('always processing: stops within the wait with the last processing answer, at most 14 sends', async () => {
    const last = busy(300);
    const h = harness([last]);
    expect(await sendUntilReady(h.send, h.options)).toBe(last);
    expect(h.sends.length).toBeGreaterThan(2);
    expect(h.sends.length).toBeLessThanOrEqual(14);
    expect(h.sends[h.sends.length - 1] - h.sends[0]).toBeLessThanOrEqual(READY_WAIT_MS);
    expect(h.waiting()).toBe(1);
  });

  it('gives null when stopped after the first wait, with no second send', async () => {
    const h = harness([busy(300), busy(300), ok], 2);
    expect(await sendUntilReady(h.send, h.options)).toBeNull();
    expect(h.sends).toHaveLength(2);
    expect(h.waiting()).toBe(1);
  });

  it('gives null at once when already stopped before the first try', async () => {
    const h = harness([ok], 0);
    expect(await sendUntilReady(h.send, h.options)).toBeNull();
    expect(h.sends).toHaveLength(0);
  });

  it('keeps an answer that arrives after a stop (a send already on its way)', async () => {
    let stop = false;
    const h = harness([ok]);
    const result = await sendUntilReady(async () => { stop = true; return h.send(); }, { ...h.options, stopped: () => stop });
    expect(result).toEqual(ok);
  });
});
