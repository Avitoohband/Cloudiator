/** Keep late or failed optional art independent of the base scene. */
export function createOptionalCampLayer<T>(load: (id: string) => Promise<T>, attach: (id: string, value: T) => void, detach: () => void) {
  const loads = new Map<string, Promise<T>>();
  let selected: string | null = null;
  let attached: { id: string; value: T } | null = null;
  let selection = 0;
  let disposed = false;

  function remove() {
    if (!attached) return;
    attached = null;
    detach();
  }

  function show(id: string, value: T) {
    try {
      attach(id, value);
      attached = { id, value };
    } catch {
      detach();
      loads.delete(id);
    }
  }

  function select(id: string | null) {
    if (disposed || id === selected) return;
    selected = id;
    const revision = ++selection;
    remove();
    if (id === null) return;
    let pending = loads.get(id);
    if (!pending) {
      try { pending = load(id); } catch { return; }
      loads.set(id, pending);
    }
    const request = pending;
    void request.then(value => {
      if (revision === selection) show(id, value);
    }, () => {
      if (loads.get(id) === request) loads.delete(id);
    });
  }

  return {
    select,
    restore() {
      if (!attached) return;
      const { id, value } = attached;
      remove();
      show(id, value);
    },
    dispose() {
      select(null);
      disposed = true;
      loads.clear();
    },
  };
}
