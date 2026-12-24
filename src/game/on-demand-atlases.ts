// 2.0.8 (plan Task 5): atlases a scene loads only when something it draws needs them, outside its bootstrap: the camp's owl
// (2.0.7) and her sheet (`actors.gladiator.her`, about 37.7 MB decoded, so the camp asks for it only when a woman in armor is drawn).
// Each atlas is fetched at most once per scene: loading, then in (the texture exists) or failed, and failed stays failed for the
// visit, so a missing sheet never makes the scene ask again on every frame or redraw.

/** Where an on-demand atlas stands: not asked for, being fetched, added to the scene's textures, or failed for this visit. */
export type AtlasState = 'absent' | 'loading' | 'in' | 'failed';

export type AtlasFetcher = {
  /** Whether the scene already has the atlas's texture. */
  exists(key: string): boolean;
  /**
   * Starts fetching `key` and calls `settle` once: true when the texture was added, false when it failed, null when the scene went
   * away first (the load is forgotten, so a new scene asks again). Returns false, without calling `settle`, for an atlas it cannot
   * fetch (not in the manifest).
   */
  fetch(key: string, settle: (added: boolean | null) => void): boolean;
  /** Called once when an atlas comes in, so the scene can redraw what waited for it. */
  arrived?(key: string): void;
};

export type OnDemandAtlases = {
  /** Whether `key` can be drawn now; the first ask for an absent atlas starts its fetch. */
  ready(key: string): boolean;
  /** Where `key` stands, without asking for it. */
  state(key: string): AtlasState;
};

export function onDemandAtlases(fetcher: AtlasFetcher): OnDemandAtlases {
  const loads = new Map<string, 'loading' | 'failed'>();
  const state = (key: string): AtlasState => (fetcher.exists(key) ? 'in' : loads.get(key) ?? 'absent');
  return {
    state,
    ready(key) {
      const now = state(key);
      if (now !== 'absent') return now === 'in';
      loads.set(key, 'loading');
      const started = fetcher.fetch(key, added => {
        if (added === null) loads.delete(key);
        else if (added) {
          loads.delete(key);
          fetcher.arrived?.(key);
        }
        else loads.set(key, 'failed');
      });
      if (!started) loads.delete(key);
      return false;
    },
  };
}
