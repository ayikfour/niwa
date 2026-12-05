import * as B from './build';
import type { Model, Rng } from './build';
import { buildHouseVariant, HOUSE_VARIANTS } from './houseModels';
import { buildFromPlan, buildHouse } from './house/houseMesh';
import { buildTownHouse } from './house/townMesh';
import { buildKura } from './house/kuraMesh';
import { buildMill } from './house/millMesh';
import { MILL_DEFAULTS, MILL_DEPTH, MILL_FRONT } from './house/mill';
import { buildShrine } from './house/shrineMesh';
import { SHRINE_DEFAULTS, SHRINE_DEPTH, SHRINE_FRONT } from './house/shrine';
import { KURA_DEFAULTS, KURA_LENGTH, KURA_STOREYS } from './house/kura';
import { blocksOf, SIDE, STOREYS, type BlockDefaults } from './house/blocks';
import { isHouseSites, type HouseSite } from './house/site';
import { HOME_SIZES, MODEL, planModel } from './house/plan';
import * as V from './buildingModels';
import * as N from './natureModels';
import * as GM from './gardenModels';
import * as FM from './fieldModels';
import * as LM from './lampModels';
import { sakura } from './sakura';
import { bush, isBushSite, type BushSite } from './bush';
import { maple } from './maple';
import type { Shape, Site } from './grown';
import { GATE_DEFAULTS, GATE_WIDTH, toriiGate, toriiWide, type GateSite } from './torii';
import { buildShrineStudy, SELECTED_SHRINE_NUMBERS, SHRINE_STUDIES } from './shrineStudies';

export type ShrineVariantId = `shrine${typeof SELECTED_SHRINE_NUMBERS[number]}`;
export type HouseVariantId = `house${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
export { HOME_SIZES };
export type HomeId = `home${typeof HOME_SIZES[number][0]}x${typeof HOME_SIZES[number][1]}`;
export type ItemId = 'oak' | 'pine' | 'maple' | 'bamboo' | 'bush' | 'flowers' | 'tallGrass' | 'rock' | 'plum' | 'ginkgo' | 'cedar' | 'camellia' | 'hydrangea' | 'chrysanthemum' | 'lotus' | 'reeds' | 'moss' | 'sasa' | 'cottage' | 'minka' | 'mill' | 'jinja' | 'townhouse' | 'kura' | HouseVariantId | HomeId | 'barn' | 'well' | 'shrine' | ShrineVariantId | 'torii' | 'toriiGate' | 'lantern' | 'andon' | 'chochin' | 'tsujiAndon' | 'floatLantern' | 'taimatsu' | 'takibi' | 'kagaribi' | 'joyato' | 'akiba' | 'noroshi' | 'gardenGate' | 'wisteriaArbor' | 'teaStall' | 'fieldShelter' | 'riceRack' | 'pondLanding' | 'tsukubai' | 'shishiOdoshi' | 'steppingStone' | 'scarecrow' | 'irrigationWheel';
export type Category = 'Nature' | 'Buildings' | 'House' | 'Shrine' | 'Decor';

export interface ItemDef {
  label: string;
  category: Category;
  /** Grid items snap to tiles: footprint [w, d] in tiles before rotation. Others are free scatter. */
  grid?: [number, number];
  /**
   * A house (or a kura): its footprint is its blocks (house/blocks.ts); handles set a block's storeys, frontage and
   * depth in whole steps, each within its range (a range of one value: not set by hand). `dflt`: its size before
   * it has blocks (absent: the townhouse's); `word`: what its frontage is called (absent: that).
   */
  sized?: { storeys: readonly [number, number]; frontage: readonly [number, number]; depth: readonly [number, number]; dflt?: BlockDefaults; word?: string };
  /** Scatter items: personal space (world units) used for spacing and picking. */
  radius: number;
  /** Trees: how far the crown reaches (world units); buildings must stay at least this far from the trunk. */
  canopy?: number;
  /** Brush: placements per square unit of brush area per dab. */
  density: number;
  /** Must stand on grass. */
  grass?: boolean;
  /** Where free-scatter plants may grow; omitted means dry ground. */
  habitat?: 'water' | 'shore';
  /** R turns it in 90° steps. Foliage never turns (its leaf cards always face the camera). */
  rotates?: boolean;
  /** A dry footprint needs water ahead: the landing's full front edge, or (wheel) a waterwheel's reach of water off the bank, its surface near the bank's height; (mill) the same along any side of it. */
  shore?: 'landing' | 'wheel' | 'mill';
  /** Every placement is a new design (procedural): V rolls another before placing. */
  varies?: boolean;
  /** Grows to suit where it stands (its neighbours, slope, water and the rim): built with a Site, regrown when that changes. */
  adapts?: boolean;
  /** The player sets its height and spread with the handles a grown tree has (a tree that `adapts` has them anyway). */
  shaped?: boolean;
  /** A gate: paths, water and a path's steps pass under it. */
  gate?: boolean;
  /**
   * A lamp: how far its pool of light reaches at night (world units), the glow in the air round it
   * (size and strength, as a share of the full halo: a small lamp's full halo would swamp it), and whether it burns
   * an open flame (its pool flickers). Lamps list in the Build menu's Lights tab.
   */
  light?: { radius: number; halo: number; flame?: boolean };
  /** `shape`: a tree's height and spread, or a house's size (its storeys, frontage, blocks) and seed. */
  build(rng: Rng, site?: Site | HouseSite[] | GateSite | BushSite, shape?: Shape & { b?: number[]; seed?: number }): Model;
}

const studyByNumber = new Map(SHRINE_STUDIES.map(study => [study.number, study]));
const houseByNumber = new Map(HOUSE_VARIANTS.map(house => [house.number, house]));
function houseVariant(number: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9): ItemDef {
  const house = houseByNumber.get(number)!;
  return {
    label: `${String(number).padStart(2, '0')} · ${house.name}`,
    category: 'House', grid: house.grid, radius: house.width / 2, density: 0, rotates: true,
    build: () => buildHouseVariant(house),
  };
}
function home(fw: number, fd: number): ItemDef {
  return {
    label: `House ${fw}×${fd}`, category: 'House', grid: [fw, fd], radius: Math.max(fw, fd) / 2, density: 0, rotates: true, varies: true,
    build: (rng) => buildHouse(fw, fd, rng),
  };
}
const HOMES = Object.fromEntries(HOME_SIZES.map(([w, d]) => [`home${w}x${d}`, home(w, d)])) as Record<HomeId, ItemDef>;
function shrineVariant(number: typeof SELECTED_SHRINE_NUMBERS[number]): ItemDef {
  const study = studyByNumber.get(number)!;
  const wide = study.lanterns || study.width > 3.8;
  return {
    label: `${String(number).padStart(2, '0')} · ${study.name}`,
    category: 'Shrine', grid: study.width < 2.8 ? [4, 4] : wide ? [6, 6] : [5, 5],
    radius: study.width / 2, density: 0, rotates: true,
    build: () => ({ root: buildShrineStudy(study), recolor: () => {}, lights: [] }),
  };
}

export const ITEMS: Record<ItemId, ItemDef> = {
  oak:       { label: 'Sakura',     category: 'Nature',    radius: 0.75, canopy: 1.3, density: 0.1,  grass: true, adapts: true, build: sakura },
  pine:      { label: 'Black pine', category: 'Nature',   radius: 0.6,  canopy: 0.95, density: 0.14, grass: true, build: B.pine },
  maple:     { label: 'Maple',      category: 'Nature',    radius: 0.72, canopy: 1.25, density: 0.1, grass: true, adapts: true, build: maple },
  bamboo:    { label: 'Bamboo',     category: 'Nature',    radius: 0.45, canopy: 0.55, density: 0.23, grass: true, build: B.bamboo },
  bush:      { label: 'Bush',       category: 'Nature',    radius: 0.42, density: 0.9,  grass: true, adapts: true, shaped: true, build: (rng, site, shape) => bush(rng, isBushSite(site) ? site : undefined, shape) },
  flowers:   { label: 'Japanese iris', category: 'Nature', radius: 0.36, density: 0.8, grass: true, build: B.flowers },
  tallGrass: { label: 'Susuki grass', category: 'Nature', radius: 0.3,  density: 1.1,  grass: true, build: B.tallGrass },
  rock:      { label: 'Mossy stone', category: 'Nature',  radius: 0.36, density: 0.2,  build: B.rock },
  plum:      { label: 'Ume plum', category: 'Nature', radius: 0.7, canopy: 1.15, density: 0.09, grass: true, build: N.plum },
  ginkgo:    { label: 'Ginkgo', category: 'Nature', radius: 0.68, canopy: 1.18, density: 0.09, grass: true, build: N.ginkgo },
  cedar:     { label: 'Sugi cedar', category: 'Nature', radius: 0.58, canopy: 0.9, density: 0.13, grass: true, build: N.cedar },
  camellia:  { label: 'Camellia', category: 'Nature', radius: 0.48, density: 0.27, grass: true, build: N.camellia },
  hydrangea: { label: 'Hydrangea', category: 'Nature', radius: 0.48, density: 0.28, grass: true, build: N.hydrangea },
  chrysanthemum: { label: 'Chrysanthemum', category: 'Nature', radius: 0.34, density: 0.55, grass: true, build: N.chrysanthemum },
  lotus:     { label: 'Lotus', category: 'Nature', radius: 0.43, density: 0.36, habitat: 'water', build: N.lotus },
  reeds:     { label: 'Shore reeds', category: 'Nature', radius: 0.35, density: 0.62, habitat: 'shore', build: N.reeds },
  moss:      { label: 'Moss patch', category: 'Nature', radius: 0.38, density: 1.0, build: N.moss },
  sasa:      { label: 'Dwarf bamboo', category: 'Nature', radius: 0.43, density: 0.48, grass: true, build: N.sasa },
  cottage:   { label: 'Minka house (legacy)', category: 'House', grid: [3, 3], radius: 1.5, density: 0, rotates: true, build: B.cottage },
  barn:      { label: 'Kura storehouse (legacy)', category: 'Buildings', grid: [3, 4], radius: 1.8, density: 0, rotates: true, build: B.barn },
  well:      { label: 'Stone basin', category: 'Buildings', grid: [1, 1], radius: 0.5, density: 0, rotates: true, build: B.well },
  shrine:    { label: 'Shrine (legacy)', category: 'Shrine', grid: [4, 3], radius: 2, density: 0, rotates: true, build: B.shrine },
  torii:     { label: 'Torii (wide)', category: 'Buildings', grid: [2, 1], radius: 0.8, density: 0, rotates: true, gate: true, build: toriiWide },
  /** The torii (torii.ts): over a path, 1–5 tiles wide; closes up in a row along it. */
  toriiGate: { label: 'Torii', category: 'Buildings', grid: [1, 1], radius: 0.6, density: 0, rotates: true, varies: true, gate: true, adapts: true,
    sized: { storeys: [1, 1], frontage: GATE_WIDTH, depth: [1, 1], dflt: GATE_DEFAULTS, word: 'Width' }, build: toriiGate },
  gardenGate: { label: 'Tiled garden gate', category: 'Buildings', grid: [3, 1], radius: 1.55, density: 0, rotates: true, build: V.gardenGate },
  wisteriaArbor: { label: 'Wisteria arbor', category: 'Buildings', grid: [3, 2], radius: 1.55, density: 0, rotates: true, build: V.wisteriaArbor },
  teaStall: { label: 'Roadside tea stall', category: 'Buildings', grid: [3, 2], radius: 1.45, density: 0, rotates: true, build: V.teaStall },
  fieldShelter: { label: 'Thatched field shelter', category: 'Buildings', grid: [3, 2], radius: 1.3, density: 0, rotates: true, build: V.fieldShelter },
  riceRack: { label: 'Rice drying rack', category: 'Buildings', grid: [3, 1], radius: 1.5, density: 0, rotates: true, build: V.riceRack },
  pondLanding: { label: 'Pond landing', category: 'Buildings', grid: [2, 2], radius: 1.2, density: 0, rotates: true, shore: 'landing', build: V.pondLanding },
  // lamps: a row of stone lanterns joins into one lit way; floating lanterns and the andon are the smallest lights
  lantern:   { label: 'Stone lantern', category: 'Decor', radius: 0.18, density: 0.08, rotates: true, light: { radius: 3.2, halo: 0.65 }, build: B.lantern },
  andon:     { label: 'Andon lamp', category: 'Decor', radius: 0.14, density: 0.08, rotates: true, light: { radius: 2.2, halo: 0.5 }, build: LM.andon },
  chochin:   { label: 'Chōchin post', category: 'Decor', radius: 0.15, density: 0.06, rotates: true, light: { radius: 2.9, halo: 0.55 }, build: LM.chochin },
  tsujiAndon: { label: 'Tsuji-andon', category: 'Decor', radius: 0.18, density: 0.06, rotates: true, light: { radius: 3.0, halo: 0.55 }, build: LM.tsujiAndon },
  floatLantern: { label: 'Floating lanterns', category: 'Decor', radius: 0.32, density: 0.12, habitat: 'water', rotates: true, light: { radius: 1.3, halo: 0.32 }, build: LM.floatLanterns },
  taimatsu:  { label: 'Taimatsu torch', category: 'Decor', radius: 0.13, density: 0.06, rotates: true, light: { radius: 3.1, halo: 0.4, flame: true }, build: LM.taimatsu },
  takibi:    { label: 'Takibi fire', category: 'Decor', radius: 0.32, density: 0.04, rotates: true, light: { radius: 3.8, halo: 0.55, flame: true }, build: LM.takibi },
  kagaribi:  { label: 'Kagaribi fire', category: 'Decor', radius: 0.2, density: 0.05, rotates: true, light: { radius: 3.8, halo: 0.5, flame: true }, build: LM.kagaribi },
  // the large ones take a whole tile, so paths and plants keep off them
  joyato:    { label: 'Jōyatō lamp', category: 'Decor', grid: [1, 1], radius: 0.5, density: 0, rotates: true, light: { radius: 4.8, halo: 0.75 }, build: LM.joyato },
  akiba:     { label: 'Akiba lantern', category: 'Decor', grid: [1, 1], radius: 0.5, density: 0, rotates: true, light: { radius: 3.4, halo: 0.6 }, build: LM.akiba },
  noroshi:   { label: 'Noroshi beacon', category: 'Decor', grid: [1, 1], radius: 0.5, density: 0, rotates: true, light: { radius: 5.2, halo: 0.5, flame: true }, build: LM.noroshi },
  tsukubai:  { label: 'Tsukubai basin', category: 'Decor', radius: 0.5, density: 0.05, rotates: true, build: GM.tsukubai },
  shishiOdoshi: { label: 'Shishi-odoshi', category: 'Decor', radius: 0.55, density: 0.05, rotates: true, build: GM.shishiOdoshi },
  scarecrow: { label: 'Scarecrow', category: 'Decor', radius: 0.3, density: 0.04, rotates: true, varies: true, build: FM.scarecrow },
  irrigationWheel: { label: 'Waterwheel', category: 'Decor', grid: [1, 1], radius: 0.5, density: 0, rotates: true, shore: 'wheel', build: FM.irrigationWheel },
  steppingStone: { label: 'Stepping stones', category: 'Decor', radius: 0.27, density: 0.6, habitat: 'water', build: GM.steppingStone },
  shrine2: shrineVariant(2),
  shrine3: shrineVariant(3),
  shrine6: shrineVariant(6),
  shrine7: shrineVariant(7),
  shrine10: shrineVariant(10),
  shrine12: shrineVariant(12),
  shrine18: shrineVariant(18),
  shrine19: shrineVariant(19),
  shrine20: shrineVariant(20),
  house1: houseVariant(1),
  house2: houseVariant(2),
  house3: houseVariant(3),
  house4: houseVariant(4),
  house5: houseVariant(5),
  house6: houseVariant(6),
  house7: houseVariant(7),
  house8: houseVariant(8),
  house9: houseVariant(9),
  ...HOMES,
  /**
   * The townhouse: the menu's house (house/town.ts). Its storeys come from the record's `h` (default 2) and its
   * frontage in tiles from `s` (default 3); it is always 3 tiles deep.
   */
  townhouse: {
    label: 'House', category: 'House', grid: [3, 3], radius: 1.5, density: 0, rotates: true, varies: true,
    sized: { storeys: STOREYS, frontage: SIDE, depth: SIDE },
    adapts: true,
    build: (rng, site, shape) => buildTownHouse(shape?.seed, rng, blocksOf(shape ?? {}), isHouseSites(site) ? site : undefined),
  },
  /**
   * The kura storehouse (house/kura.ts): a new design each placement, two tiles across its gable front; its length
   * (2–4 tiles) and height (low or tall: storeys 1–2) set by handles. Reads its place like a house: its door to a
   * path, a party wall against the next kura in a row, steps down to water, a stone base across a level step.
   */
  kura: {
    label: 'Kura storehouse', category: 'Buildings', grid: [KURA_DEFAULTS.w, KURA_DEFAULTS.d], radius: 1.4, density: 0, rotates: true, varies: true,
    sized: { storeys: KURA_STOREYS, frontage: [KURA_DEFAULTS.w, KURA_DEFAULTS.w], depth: KURA_LENGTH, dflt: KURA_DEFAULTS },
    adapts: true,
    build: (rng, site, shape) => buildKura(rng, blocksOf(shape ?? {}, KURA_DEFAULTS)[0], isHouseSites(site) ? site[0] : undefined),
  },
  /**
   * The watermill (house/mill.ts): a new design each placement, 2–6 tiles across and 2–3 deep, one storey. It needs
   * water along one side (a wheel's width of it, see Objects.wheelSpots), and puts its wheel there: more wheels along
   * a longer run, a flume from a fall just upstream; the rest it reads like a house.
   */
  mill: {
    label: 'Watermill', category: 'Buildings', grid: [MILL_DEFAULTS.w, MILL_DEFAULTS.d], radius: 1.5, density: 0, rotates: true, varies: true,
    sized: { storeys: [1, 1], frontage: MILL_FRONT, depth: MILL_DEPTH, dflt: MILL_DEFAULTS }, shore: 'mill',
    adapts: true,
    build: (rng, site, shape) => buildMill(rng, blocksOf(shape ?? {}, MILL_DEFAULTS)[0], isHouseSites(site) ? site[0] : undefined),
  },
  /**
   * The shrine (house/shrine.ts): a new design each placement, 2 tiles across (a wayside shrine) to 5, its hall at the
   * back of the lot, the steps before it. The land round it decides whom it is for. (`shrine` and `shrine<n>` are the
   * earlier models, out of the menu.)
   */
  jinja: {
    label: 'Shrine', category: 'Buildings', grid: [SHRINE_DEFAULTS.w, SHRINE_DEFAULTS.d], radius: 1.5, density: 0, rotates: true, varies: true,
    sized: { storeys: [1, 1], frontage: SHRINE_FRONT, depth: SHRINE_DEPTH, dflt: SHRINE_DEFAULTS },
    adapts: true,
    build: (rng, site, shape) => buildShrine(rng, blocksOf(shape ?? {}, SHRINE_DEFAULTS)[0], isHouseSites(site) ? site[0] : undefined),
  },
  /** The farmhouse model tried before the townhouse (house/plan.ts MODEL): loadable, out of the menu. */
  minka: {
    label: 'Farmhouse', category: 'House', grid: MODEL.tiles, radius: Math.max(...MODEL.tiles) / 2, density: 0, rotates: true, varies: true,
    build: (rng) => buildFromPlan(planModel(rng), rng),
  },
};
/** A sized item's blocks (its record's, or its default size's). */
export const itemBlocks = (item: ItemId, r: { h?: number; s?: number; b?: number[] }) => blocksOf(r, ITEMS[item].sized?.dflt);
/** Legacy IDs remain loadable without appearing beside the new model choices. */
export const ITEM_IDS = (Object.keys(ITEMS) as ItemId[]).filter(id => id !== 'shrine' && id !== 'cottage');
