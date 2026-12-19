import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { GRID_PAGE } from '../../src/features/paging/paging';
import { gridColumns, readGridPage, rowFill } from '../../src/features/inventory/grid-page';
import { GLADIATOR_SECTIONS } from '../../src/features/character/CharacterPanel';
import { INVENTORY_SECTIONS } from '../../src/features/inventory/InventoryPanel';

// Patch 1.9 Task 33 (menus with Back and Next): the Inventory's and the Shops' grids page whole rows, and My gladiator and Inventory and
// shops open as named sections.

describe('the grid page', () => {
  it('fits whole rows according to the rendered tracks and ignores a hidden grid', () => {
    let columns = '54px 54px 54px 54px 54px 54px 54px 54px';
    let width = 396;
    const grid = { currentCSSZoom: 0.8, getBoundingClientRect: () => ({ width }) } as unknown as HTMLElement;
    vi.stubGlobal('getComputedStyle', () => ({ gridTemplateColumns: columns }));
    try {
      expect(readGridPage(grid)).toBe(32);
      columns = '60px 60px 60px 60px 60px 60px';
      expect(readGridPage(grid)).toBe(24);
      columns = '55px 55px 55px 55px 55px';
      expect(readGridPage(grid)).toBe(15);
      width = 0;
      expect(readGridPage(grid)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('keeps five columns at 370 px and, for the paged grids only, in the touch layout', () => {
    const css = readFileSync('src/features/inventory/InventoryPanel.module.css', 'utf8');
    expect(css).toContain('@container (max-width: 370px) {\n  .grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }');
    // Fix round 1 (review Important 2): the touch layout's five columns and the growing box are the paged grids' (`paged`), never the
    // Marketplace's "Item to list" box, which keeps its fixed 254 / 194 px.
    expect(css).toContain('.grid.paged { grid-template-columns: repeat(5, minmax(0, 1fr)); }');
    expect(css).toContain('.gridScroll.paged { min-height: 194px; }');
    expect(css).toMatch(/\.gridScroll \{\n {2}height: 254px;/);
    expect(css).toContain('.gridScroll { height: 194px; }');
  });

  it('finishes a page\'s last row with empty cells, a whole row when the page has no tile (fix round 1)', () => {
    expect([gridColumns(GRID_PAGE.desktop), gridColumns(GRID_PAGE.phone), gridColumns(GRID_PAGE.wide)]).toEqual([6, 5, 8]);
    expect(rowFill(32, 8)).toBe(0);
    expect(rowFill(29, 8)).toBe(3);
    expect(rowFill(24, 6)).toBe(0);
    expect(rowFill(3, 6)).toBe(3);
    expect(rowFill(12, 5)).toBe(3);
    expect(rowFill(15, 5)).toBe(0);
    expect(rowFill(0, 6)).toBe(6);
  });
});

describe('the named sections', () => {
  it('names My gladiator\'s eight sections and Inventory, Shops, Forge and Supporter shop, in the approved order', () => {
    // 2.0.3: Potions after Level and stamina (the approved Potions place mockup). 2.0.4 part 3: Cosmetics and Plan a build after Worn equipment.
    expect(GLADIATOR_SECTIONS.map(section => section.name)).toEqual(['Overview', 'Level and stamina', 'Potions', 'Attributes and stats', 'Worn equipment', 'Cosmetics',
      'Plan a build', 'History']);
    expect(GLADIATOR_SECTIONS.map(section => section.short ?? section.name)).toEqual(['Overview', 'Level', 'Potions', 'Stats', 'Worn', 'Cosmetics', 'Build', 'History']);
    expect(INVENTORY_SECTIONS.map(section => section.name)).toEqual(['Inventory', 'Shops', 'Forge', 'Supporter shop']);
    expect(new Set([...GLADIATOR_SECTIONS, ...INVENTORY_SECTIONS].map(section => section.id)).size).toBe(12);
  });
});
