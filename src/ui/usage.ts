import { ITEMS, type ItemId } from '../objects/catalog';
import { WORLD_TOOLS, type ToolId } from '../tools/tools';

/** What a press does with each land tool (the keys are added separately). */
const LAND_USE: Record<string, string> = {
  dirtPath: 'Drag to lay a path', stonePath: 'Drag to lay a stone path', gravel: 'Drag to rake gravel',
  bridge: 'Drag between banks to build', stoneBridge: 'Drag between gentle banks', fence: 'Drag to run a fence',
  meadow: 'Drag to turn ground back to meadow', water: 'Drag to paint water', bareRock: 'Drag to lay bare rock', paddy: 'Drag to lay rice terraces', aze: 'Drag along the grid to divide a field', canal: 'Drag to dig a canal', stoneCanal: 'Drag to dig a stone canal', raise: 'Drag to raise the ground',
  lower: 'Drag to dig the ground down', flatten: 'Drag to level the ground', removeLand: 'Drag to cut the island away',
  restoreLand: 'Drag to bring land back',
};

const isLand = (t: ToolId) => WORLD_TOOLS.some((w) => w.id === t);
const item = (t: ToolId) => ITEMS[t as ItemId];

/** Does the tool paint with a brush (and so get a size slider)? */
export function hasSize(t: ToolId): boolean {
  if (!t) return false;
  if (t === 'delete') return true;
  if (isLand(t)) return WORLD_TOOLS.find((w) => w.id === t)!.hint.includes('[ ]');
  const def = item(t);
  return !def.grid && !def.varies;
}
/** Does a press with the tool place one object (a house, a tree, a lantern), rather than paint a stroke? */
export function placesOne(t: ToolId, brush: number): boolean {
  if (!t || t === 'delete' || isLand(t)) return false;
  return !hasSize(t) || brush === 0;
}
/** The slider's name for that size. */
export const sizeWord = (t: ToolId) => (t === 'water' ? 'Width' : 'Size');

export function toolLabel(t: ToolId): string {
  if (!t) return '';
  if (t === 'delete') return 'Erase';
  return isLand(t) ? WORLD_TOOLS.find((w) => w.id === t)!.label : item(t).label;
}

/** One short line: what a press does with the tool now, and (with `keys`) the keys that change it. */
export function useText(t: ToolId, brush: number, keys = true): string {
  if (!t) return '';
  const k = (key: string, what: string) => (keys ? ` · <kbd>${key}</kbd> ${what}` : '');
  if (t === 'delete') return `Click or drag to erase${k('[ ]', 'size')}`;
  if (isLand(t)) return `${LAND_USE[t] ?? 'Drag to shape'}${hasSize(t) ? k('[ ]', sizeWord(t).toLowerCase()) : ''}${k('⌥', 'reach behind')}`;
  const def = item(t);
  if (t === 'toriiGate') return `Click, or drag along a path for a row${k('R', 'rotate')}${k('V', 'another style')}`;
  if (def.grid) return `Click to ${def.category === 'House' ? 'build' : 'place'}${def.rotates ? k('R', 'rotate') : ''}${def.varies ? k('V', 'another design') : ''}${k('⌥', 'reach behind')}`;
  const tree = t === 'oak' || t === 'maple', one = tree ? 'Click to plant one tree' : 'Click to place one', many = tree ? 'Drag to plant a grove' : 'Drag to scatter';
  return `${brush === 0 ? one : many}${k('[ ]', 'size')}${def.rotates && brush === 0 ? k('R', 'rotate') : ''}${k('⌥', 'reach behind')}`;
}
