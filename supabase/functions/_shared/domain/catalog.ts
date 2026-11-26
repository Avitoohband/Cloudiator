import { CATALOG_V1 } from './catalog-v1.ts';
import { CATALOG_V2 } from './catalog-v2.ts';
import { isRulesV4 } from './rules.ts';
import type { Catalog, CatalogItem, Rules } from './types.ts';

export function retainedCatalog(version: string): Catalog {
  if (version === CATALOG_V1.version) return CATALOG_V1;
  if (version === CATALOG_V2.version) return CATALOG_V2;
  throw new RangeError('Unsupported catalog version');
}

export function catalogForRules(rules: Rules): Catalog {
  return isRulesV4(rules) ? CATALOG_V2 : CATALOG_V1;
}

/** Catalog version belongs to the item instance. Legacy entries and the Salvage stack keep v1 identity. */
export function catalogItem(version: string, id: string): CatalogItem | undefined {
  if (version === 'v1') return Object.hasOwn(CATALOG_V1.items, id) ? CATALOG_V1.items[id] : undefined;
  if (version === 'v2' && Object.hasOwn(CATALOG_V2.items, id) && !Object.hasOwn(CATALOG_V1.items, id)) return CATALOG_V2.items[id];
  return undefined;
}
