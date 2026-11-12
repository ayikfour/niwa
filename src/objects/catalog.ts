import * as B from './build';
import type { Model, Rng } from './build';

export type ItemId = 'oak' | 'pine' | 'bush' | 'flowers' | 'tallGrass' | 'rock' | 'cottage' | 'barn' | 'well' | 'lantern';
export type Category = 'Nature' | 'Buildings' | 'Decor';

export interface ItemDef {
  label: string;
  category: Category;
  /** Grid items snap to tiles: footprint [w, d] in tiles before rotation. Others are free scatter. */
  grid?: [number, number];
  /** Scatter items: personal space (world units) used for spacing and picking. */
  radius: number;
  /** Trees: how far the crown reaches (world units); buildings must stay at least this far from the trunk. */
  canopy?: number;
  /** Brush: placements per square unit of brush area per dab. */
  density: number;
  /** Must stand on grass. */
  grass?: boolean;
  /** R turns it in 90° steps. Foliage never turns (its leaf cards always face the camera). */
  rotates?: boolean;
  build(rng: Rng): Model;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  oak:       { label: 'Oak',        category: 'Nature',    radius: 0.75, canopy: 1.3, density: 0.1,  grass: true, build: B.oak },
  pine:      { label: 'Pine',       category: 'Nature',    radius: 0.6,  canopy: 0.95, density: 0.14, grass: true, build: B.pine },
  bush:      { label: 'Bush',       category: 'Nature',    radius: 0.42, density: 0.3,  grass: true, build: B.bush },
  flowers:   { label: 'Flowers',    category: 'Nature',    radius: 0.36, density: 0.8,  grass: true, build: B.flowers },
  tallGrass: { label: 'Tall grass', category: 'Nature',    radius: 0.3,  density: 1.1,  grass: true, build: B.tallGrass },
  rock:      { label: 'Rock',       category: 'Nature',    radius: 0.36, density: 0.2,  build: B.rock },
  cottage:   { label: 'Cottage',    category: 'Buildings', grid: [3, 3], radius: 1.5, density: 0, rotates: true, build: B.cottage },
  barn:      { label: 'Barn',       category: 'Buildings', grid: [3, 4], radius: 1.8, density: 0, rotates: true, build: B.barn },
  well:      { label: 'Well',       category: 'Buildings', grid: [1, 1], radius: 0.5, density: 0, rotates: true, build: B.well },
  lantern:   { label: 'Lantern',    category: 'Decor',     radius: 0.3,  density: 0.08, rotates: true, build: B.lantern },
};
export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
