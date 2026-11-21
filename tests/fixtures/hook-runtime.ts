// A small hook host for DOM-free unit tests. React's rendering and layout are covered by browser cases.
// Effects keep their dependencies and cleanup so observer/listener lifetimes are exercised here too.
export function createHookRuntime() {
  let slots: unknown[] = [];
  let index = 0;
  let pending: (() => void)[] = [];
  const cleanups = new Map<number, () => void>();
  const effect = (run: () => void | (() => void), deps?: readonly unknown[]) => {
    const at = index++;
    const previous = slots[at] as readonly unknown[] | undefined;
    if (deps && previous && deps.length === previous.length && deps.every((value, i) => Object.is(value, previous[i]))) return;
    slots[at] = deps;
    pending.push(() => {
      cleanups.get(at)?.();
      cleanups.delete(at);
      const cleanup = run();
      if (cleanup) cleanups.set(at, cleanup);
    });
  };
  return {
    start() { index = 0; pending = []; },
    flush() { const work = pending; pending = []; work.forEach(run => run()); },
    reset() { cleanups.forEach(run => run()); cleanups.clear(); slots = []; index = 0; pending = []; },
    api: {
      useState(initial: unknown) {
        const at = index++;
        if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial;
        return [slots[at], (next: unknown) => { slots[at] = typeof next === 'function' ? next(slots[at]) : next; }];
      },
      useRef(current: unknown) { const at = index++; return slots[at] ?? (slots[at] = { current }); },
      useId() { return `test-${index++}`; },
      useCallback(callback: unknown) { return callback; },
      useMemo(factory: () => unknown) { return factory(); },
      useEffect: effect,
      useLayoutEffect: effect,
      useSyncExternalStore(_subscribe: unknown, read: () => unknown) { return read(); },
    },
  };
}

export const hooks = createHookRuntime();
