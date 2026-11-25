'use client';

import { useCallback, useLayoutEffect, useState } from 'react';
import { GRID_PAGE } from '../paging/paging';
import { useCompactLayout } from '../paging/useCompactLayout';
import { menuZoom } from '../shell/menu-zoom';

/** Follow the tracks drawn by the stylesheet, including the space actually left beside the detail card. */
export function readGridPage(grid: HTMLElement): number | null {
  const width = grid.getBoundingClientRect().width / menuZoom(grid);
  if (width <= 0) return null;
  switch (getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length) {
    case 5: return GRID_PAGE.phone;
    case 6: return GRID_PAGE.desktop;
    case 8: return GRID_PAGE.wide;
    default: return null;
  }
}

/** A hidden section keeps its last measured capacity until its grid is laid out again. */
export function useGridPage() {
  const compact = useCompactLayout();
  const [grid, gridRef] = useState<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const readSize = useCallback(() => grid ? readGridPage(grid) : null, [grid]);
  useLayoutEffect(() => {
    if (!grid) return;
    const update = () => {
      const next = readSize();
      if (next !== null) setMeasured(next);
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(grid);
    return () => observer?.disconnect();
  }, [grid, readSize, compact]);
  return { size: compact ? GRID_PAGE.phone : measured ?? GRID_PAGE.desktop, grid, gridRef, readSize, canReflow: measured !== null };
}

/** Columns in one full row of a grid page. */
export const gridColumns = (size: number): number => size === GRID_PAGE.wide ? 8 : size === GRID_PAGE.desktop ? 6 : 5;

/** Empty cells that finish a page's last row, or a whole row when there are no tiles. */
export const rowFill = (count: number, columns: number): number => (count === 0 ? columns : (columns - (count % columns)) % columns);
