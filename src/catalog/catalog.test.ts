import { describe, expect, it } from 'vitest';
import { createCatalog } from './catalog';
import { DECADES, GENRES } from './types';

describe('createCatalog', () => {
  const catalog = createCatalog();

  it('is the same on every run', () => {
    expect(createCatalog()).toEqual(catalog);
  });

  it('has 150 unique titles, including the demo titles', () => {
    expect(catalog.titles).toHaveLength(150);
    expect(new Set(catalog.titles.map((t) => t.name)).size).toBe(150);
    expect(catalog.titles.some((t) => t.name === 'Night Harbor')).toBe(true);
    expect(catalog.people).toContain('Ana Ruiz');
  });

  it('has at least two titles for every genre and decade', () => {
    for (const g of GENRES) {
      for (const d of DECADES) {
        const count = catalog.titles.filter(
          (t) => t.genres.includes(g) && t.year >= d && t.year < d + 10,
        ).length;
        expect(count, `${g} ${d}s`).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
