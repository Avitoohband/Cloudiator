import { afterEach, expect, it, vi } from 'vitest';
import type { DeepRead } from '../../supabase/functions/_shared/contracts/reads';
import { useDeepWeek } from '@/features/schedule/use-deep-week';
import { hooks } from '../fixtures/hook-runtime';

// 2.0.4 part 3 (design Decision 8): the Deep card's weekly state comes from `gateway.deep()`, read once when the picker opens on the
// afternoon; Try again reads it again.
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
afterEach(() => hooks.reset());

const week = (attemptUsed: boolean): DeepRead => ({ slotIndex: 7, weekStartMs: 0, attemptUsed, booking: null });

/** A read the test answers by hand, one answer per call. */
function reads() {
  const calls: { resolve(value: DeepRead): void; reject(error: unknown): void }[] = [];
  const read = vi.fn(() => new Promise<DeepRead>((resolve, reject) => { calls.push({ resolve, reject }); }));
  return { read, calls };
}

function draw(read: (() => Promise<DeepRead>) | undefined, active: boolean) {
  hooks.start();
  const result = useDeepWeek(read, active);
  hooks.flush();
  return result;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

it('gives null and reads nothing while inactive or without a read', () => {
  const { read } = reads();
  expect(draw(read, false).state).toBeNull();
  expect(draw(read, false).state).toBeNull();
  expect(read).not.toHaveBeenCalled();
  hooks.reset();
  expect(draw(undefined, true).state).toBeNull();
});

it('reads once when it becomes active: pending, then the read’s value', async () => {
  const { read, calls } = reads();
  expect(draw(read, false).state).toBeNull();
  expect(draw(read, true).state).toBe('pending');
  expect(read).toHaveBeenCalledTimes(1);
  expect(draw(read, true).state).toBe('pending');
  expect(read).toHaveBeenCalledTimes(1);
  calls[0].resolve(week(true));
  await settle();
  expect(draw(read, true).state).toEqual(week(true));
  expect(read).toHaveBeenCalledTimes(1);
  // Closing the picker forgets it; opening it again reads again.
  expect(draw(read, false).state).toBeNull();
  expect(draw(read, true).state).toBe('pending');
  expect(read).toHaveBeenCalledTimes(2);
});

it('gives failed when the read is refused', async () => {
  const { read, calls } = reads();
  expect(draw(read, true).state).toBe('pending');
  calls[0].reject(new Error('unavailable'));
  await settle();
  expect(draw(read, true).state).toBe('failed');
});

it('retry reads once more, and a late answer from the first read never replaces the retry’s', async () => {
  const { read, calls } = reads();
  draw(read, true);
  const { retry } = draw(read, true);
  retry();
  expect(draw(read, true).state).toBe('pending');
  expect(read).toHaveBeenCalledTimes(2);
  calls[1].resolve(week(false));
  await settle();
  expect(draw(read, true).state).toEqual(week(false));
  calls[0].resolve(week(true));
  await settle();
  expect(draw(read, true).state).toEqual(week(false));
  expect(read).toHaveBeenCalledTimes(2);
});

it('retry after a refused read is pending, then gives the new answer', async () => {
  const { read, calls } = reads();
  const { retry } = draw(read, true);
  calls[0].reject(new Error('unavailable'));
  await settle();
  expect(draw(read, true).state).toBe('failed');
  retry();
  expect(draw(read, true).state).toBe('pending');
  calls[1].resolve(week(true));
  await settle();
  expect(draw(read, true).state).toEqual(week(true));
});
