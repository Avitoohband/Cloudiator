import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { homePlacementAction } from '../../supabase/functions/_shared/domain/homes';
import { HomeTrophyArt } from '../../src/features/homes/HomeRoomArt';
import { HOME_TROPHY_TEXT } from '../../src/features/homes/home-text';
import { watchHomeVisit, type HomeVisitState } from '../../src/features/homes/home-visit';

const invitation = {
  hostName: 'Galen', tier: 2 as const, placements: [{ spot: 2, trophyId: 'wanderer' as const }],
  serverTimeMs: 5_000, expiresAtMs: 65_000,
};

it('gives the Aerie rescue trophy its Home label, requirement and art', () => {
  const trophy = 'aerie-rescuer';
  expect(HOME_TROPHY_TEXT[trophy]).toEqual({ name: 'Tavin’s signal lantern', need: 'Save Prince Tavin.', won: 'Saved Prince Tavin.' });
  const icon = renderToStaticMarkup(createElement(HomeTrophyArt, { trophy }));
  expect(icon).toContain('background-image:url(/assets/homes/room.');
});

it('moves an already displayed trophy, swaps into occupied spots, and leaves the same spot alone', () => {
  const positions = [{ spot: 1, trophyId: 'wanderer' as const }, { spot: 2, trophyId: 'victor' as const }];
  expect(homePlacementAction(positions, 1, 'wanderer')).toBeNull();
  expect(homePlacementAction(positions, 2, 'wanderer')).toEqual({ action: 'swap', spot: 2, trophyId: 'wanderer' });
  expect(homePlacementAction(positions, 3, 'wanderer')).toEqual({ action: 'move', spot: 3, trophyId: 'wanderer' });
  expect(homePlacementAction(positions, 2, 'bloodied')).toEqual({ action: 'place', spot: 2, trophyId: 'bloodied' });
});

it('hides the room immediately on resume and discards a stale response after a revocation check', async () => {
  vi.useFakeTimers();
  const visibility = new EventTarget();
  const connection = new EventTarget();
  let finishStale: (value: typeof invitation) => void = () => {};
  let latest: HomeVisitState | undefined;
  const load = vi.fn()
    .mockResolvedValueOnce(invitation)
    .mockImplementationOnce(() => new Promise(resolve => { finishStale = resolve; }))
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'not-found' }));
  const stop = watchHomeVisit(load, state => { latest = state; }, { visibility, connection, visible: () => true });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(latest?.status).toBe('ready');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(latest?.status).toBe('ready');
    connection.dispatchEvent(new Event('online'));
    expect(latest?.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(0);
    expect(latest?.status).toBe('ended');
    finishStale(invitation);
    await vi.advanceTimersByTimeAsync(0);
    expect(latest?.status).toBe('ended');
  } finally { stop(); vi.useRealTimers(); }
});

it('expires the current scene using the server clock interval without waiting for a network read', async () => {
  vi.useFakeTimers();
  let latest: HomeVisitState | undefined;
  const load = vi.fn(async () => ({ ...invitation, expiresAtMs: 5_100 }));
  const stop = watchHomeVisit(load, state => { latest = state; }, {
    visibility: new EventTarget(), connection: new EventTarget(), visible: () => true,
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(latest?.status).toBe('ready');
    await vi.advanceTimersByTimeAsync(100);
    expect(latest?.status).toBe('ended');
    expect(load).toHaveBeenCalledTimes(1);
  } finally { stop(); vi.useRealTimers(); }
});

it('never mounts a visit that was already past expiry when its authorization response arrived', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  const observed: string[] = [];
  const stop = watchHomeVisit(() => new Promise(resolve => {
    setTimeout(() => resolve({ ...invitation, expiresAtMs: 5_050 }), 100);
  }), state => observed.push(state.status), { visibility: new EventTarget(), connection: new EventTarget(), visible: () => true });
  try {
    await vi.advanceTimersByTimeAsync(100);
    expect(observed).toEqual(['loading', 'ended']);
  } finally { stop(); vi.useRealTimers(); }
});
