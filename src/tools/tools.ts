import * as THREE from 'three';
import type { Model } from '../objects/build';
import { ITEMS, type ItemId } from '../objects/catalog';
import type { CameraRig } from '../render/camera';
import { makeRng, U } from '../render/shared';
import type { Aim } from '../render/see';
import { BridgeKind, bridgeUnderpass, deckCode, linkBit, pickDeck, straightDeck, type BridgeTile, type DeckProfile } from '../world/bridges';
import { pickStoneDeck } from '../world/stoneBridge';
import { Editor, WATER_R } from '../world/edit';
import type { Features } from '../world/features';
import { GridStroke } from './gridStroke';
import { keyOf, newSeed, Objects, type Rec } from '../world/objects';
import { TreeGizmo } from './treeGizmo';
import { HouseGizmo } from './houseGizmo';
import { blockAt } from './houseShape';
import { dedicationOf } from '../objects/house/shrine';
import { feel } from '../ui/feel';
import type { Season } from '../world/seasons';
import { DIRS, dirIndex, HALF, LH, MAX_LEVEL, MIN_LEVEL, N, PLANT_FLOWER, PLANT_GRASS, plantIn, Surface, World, type Snap } from '../world/world';

/** Tall grass and flowers: the brush's radius (world units) at each size; it plants the half-tile quarters under it. */
export const PLANT_BRUSH = [0.4, 0.8, 1.3, 2];
/** The quarters (on the half-tile grid, 0 to 2N each way) whose middles lie within r of (x, z); at least the one under it. */
function quartersIn(x: number, z: number, r: number): [number, number][] {
  const u = (x + HALF) * 2, v = (z + HALF) * 2, R = r * 2, out: [number, number][] = [];
  for (let j = Math.floor(v - R - 0.5); j <= Math.ceil(v + R); j++) for (let i = Math.floor(u - R - 0.5); i <= Math.ceil(u + R); i++) {
    if (i < 0 || j < 0 || i >= 2 * N || j >= 2 * N) continue;
    if (Math.hypot(i + 0.5 - u, j + 0.5 - v) <= R) out.push([i, j]);
  }
  if (!out.length && u >= 0 && v >= 0 && u < 2 * N && v < 2 * N) out.push([Math.floor(u), Math.floor(v)]);
  return out;
}
import type { History } from './history';
import { MERGED_LAYER } from '../world/batch';

export type WorldTool = 'dirtPath' | 'stonePath' | 'gravel' | 'meadow' | 'bareRock' | 'paddy' | 'aze' | 'canal' | 'stoneCanal' | 'bridge' | 'stoneBridge' | 'fence' | 'water' | 'raise' | 'lower' | 'flatten' | 'removeLand' | 'restoreLand' | 'susuki' | 'wildflowers';
/** null = the default hand: click to select, drag an object to move it, drag the ground to pan. */
export type ToolId = ItemId | WorldTool | 'delete' | null;
/** A Build tab of land tools (Nature also holds the trees, after them). */
export type WorldCategory = 'Paths' | 'Terrain' | 'Nature';
export const WORLD_TOOLS: { id: WorldTool; label: string; category: WorldCategory; hint: string }[] = [
  { id: 'dirtPath', label: 'Dirt path', category: 'Paths', hint: 'Drag: lay path · crossing water makes a bridge · hold Shift: lock to one axis' },
  { id: 'stonePath', label: 'Stone path', category: 'Paths', hint: 'Drag: lay path · crossing water makes stone slabs · hold Shift: lock to one axis' },
  { id: 'gravel', label: 'Raked gravel', category: 'Paths', hint: 'Click or drag: lay raked gravel · rocks and lanterns in it get raked rings · [ ]: brush size' },
  { id: 'bridge', label: 'Wooden bridge', category: 'Paths', hint: 'Drag between banks or decks · Click waypoints for bends · Shift: add a waypoint on land' },
  { id: 'stoneBridge', label: 'Stone slab bridge', category: 'Paths', hint: 'Drag between gentle banks · Click waypoints for bends · Stone piers need ground or a riverbed' },
  { id: 'fence', label: 'Fence', category: 'Paths', hint: 'Drag across tiles: posts, joined by rails · hold Shift: lock to one axis' },
  // the grounds: each is changed only by painting another over it (Erase leaves them)
  { id: 'meadow', label: 'Meadow', category: 'Terrain', hint: 'Click or drag: turn water and rock back to meadow · paths, gravel and fields stay · [ ]: brush size' },
  { id: 'water', label: 'Water', category: 'Terrain', hint: 'Click or drag: paint water · it runs downhill and pours over drops · [ ]: width' },
  { id: 'bareRock', label: 'Rock', category: 'Terrain', hint: 'Click or drag: lay bare rock · raised, it stands in sheer bedded faces · nothing grows in it · [ ]: brush size' },
  { id: 'raise', label: 'Raise', category: 'Terrain', hint: 'Click or drag: raise the ground one step · [ ]: brush size' },
  { id: 'lower', label: 'Lower', category: 'Terrain', hint: 'Click or drag: dig the ground down one step · [ ]: brush size' },
  { id: 'flatten', label: 'Flatten', category: 'Terrain', hint: 'Click or drag: return ground to the default level · [ ]: brush size' },
  { id: 'removeLand', label: 'Remove land', category: 'Terrain', hint: 'Click or drag: cut away the island · [ ]: brush size' },
  { id: 'restoreLand', label: 'Restore land', category: 'Terrain', hint: 'Click or drag: restore removed land within the 48×48 canvas · [ ]: brush size' },
  { id: 'susuki', label: 'Tall grass', category: 'Nature', hint: 'Click or drag: grow a stand of tall grass (susuki) on the meadow · plumes in autumn, straw in winter · a path through it cuts it · Shift: pull it up · [ ]: brush size' },
  { id: 'wildflowers', label: 'Flowers', category: 'Nature', hint: 'Click or drag: sow clumps of tall flowers on the meadow · irises, spider lilies in autumn · Shift: pull them up · [ ]: brush size' },
  { id: 'paddy', label: 'Rice terrace', category: 'Nature', hint: 'Click or drag: lay rice paddies · on stepped ground each step gets a stone wall · [ ]: brush size' },
  { id: 'aze', label: 'Rice bund', category: 'Nature', hint: 'Drag along the grid lines in a rice field: raise a bund (aze) to divide it · start on a bund to take it away · hold Shift: lock to one axis' },
  { id: 'canal', label: 'Irrigation canal', category: 'Nature', hint: 'Drag from a river or pond: dig a canal · where it ends at a rice field it gets a gate · a path across it gets a plank bridge · hold Shift: lock to one axis' },
  { id: 'stoneCanal', label: 'Stone canal', category: 'Nature', hint: 'Drag from a river or pond: dig a stone-lined canal · where it ends at a rice field it gets a gate · a path across it gets a plank bridge · hold Shift: lock to one axis' },
];
const isBridgeTool = (t: ToolId): t is 'bridge' | 'stoneBridge' => t === 'bridge' || t === 'stoneBridge';
const isWorldTool = (t: ToolId): t is WorldTool => WORLD_TOOLS.some((w) => w.id === t);
/** Brush radii in world units; 0 = place exactly one at the cursor. */
export const BRUSH = [0, 1, 1.75, 2.5];

const VALID = new THREE.Color('#ffffff'), INVALID = new THREE.Color('#ff4a3d'), SELECT = new THREE.Color('#ffe08a'), WATER = new THREE.Color('#7fd0ff');
const GHOST_BAD = new THREE.Color(1.7, 0.42, 0.36);
/** Pixels the pointer must travel before a press on an object becomes a move. */
const DRAG_PX = 4;

/** Translucent ground overlay (footprints, brush ring) that leaves the render target's alpha alone (alpha 0 = sky). */
function overlayMat() {
  return new THREE.MeshBasicMaterial({
    color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

/** `h`, `s`: a house's storeys and frontage (see Rec). */
interface Spot { item: ItemId; x: number; z: number; rot: number; h?: number; s?: number; b?: number[] }
/** The placement ghost: its model, what it was built for, and its tintable copies of the model's materials (by original). */
interface Ghost { model: Model; key: string; mats: { m: THREE.MeshBasicMaterial; base: THREE.Color }[]; copies: Map<THREE.Material, THREE.MeshBasicMaterial> }
interface Grab { rec: Rec; offX: number; offZ: number; sx: number; sy: number; moving: boolean; rot: number }
interface BridgeGrab {
  tile: BridgeTile; side?: number; x: number; z: number; y: number; sx: number; sy: number; dx: number; dz: number; moving: boolean;
  /** The offset last checked, whether the span fits there, and why not. */
  checked?: string; fits?: boolean; problem?: string | null;
}
interface BridgePreview {
  key: string;
  source: ReadonlyMap<number, DeckProfile>;
  elevations?: ReadonlyMap<number, DeckProfile>;
  canTurn: boolean;
  problem?: string | null;
}

/** What a shrine's land makes it (a plain village shrine says nothing). */
const SHRINE_TIP = { village: '', inari: 'Rice fields near: an Inari shrine, a row of torii', benten: 'By the water: a Benten shrine', forest: 'Among trees: a forest shrine' } as const;
/** The tiles round a cursor a mill looks for its bank from, nearest first (up to two away). */
const BANK_STEPS = Array.from({ length: 25 }, (_, k) => [(k % 5) - 2, Math.floor(k / 5) - 2]).filter(([x, z]) => x || z).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
/**
 * Hand (select / move), placement, brush and delete tools. The ghost under the cursor is the exact
 * variant you'll get and turns red where it can't go. Every action is one undo step.
 */
export class Tools {
  tool: ToolId = null;
  rot = 0;
  brush = 0;
  selected: Rec | null = null;
  private gizmo: TreeGizmo;
  private houseGizmo: HouseGizmo;
  selectedBridge: BridgeTile | null = null;
  private selectedBridgeSide?: number;
  /** What the cursor is over (for the hint by the cursor): an object, or a bridge. */
  hovered: Rec | null = null;
  hoveredBridge = false;
  /** What the cursor works on, for the see-through hole (render/see.ts); null when it's on nothing. */
  aim: Aim | null = null;
  /** This frame's ground under the cursor, and the bridge deck it's over. */
  private aimGround: THREE.Vector3 | null = null;
  private aimDeck: THREE.Vector3 | null = null;
  private readonly aimBox = new THREE.Box3();
  onChange?: () => void;

  private seed = newSeed();
  private pointer: { x: number; y: number } | null = null;
  private down = false;
  private stroke: { add: Rec[]; remove: Rec[] } | null = null;
  private lastDab: THREE.Vector2 | null = null;
  private grab: Grab | null = null;
  private bridgeWaypoints: BridgeTile[] = [];
  private bridgePreview?: BridgePreview;
  private bridgeGrab: BridgeGrab | null = null;
  /** A land edit in progress: the land before it, plants it swept away, and per-tool state. */
  private wstroke: { before: Snap; removed: Rec[]; grid: GridStroke; prev?: [number, number]; target?: number;
    bridgeStart?: BridgeTile; bridgeEnd?: BridgeTile; pathBridge?: BridgeTile[]; pathGround?: number;
    emptyLevel?: number; erasedTiles?: Set<number>;
    /** (planting) where the last dab went down. */
    dab?: [number, number];
    /** Rice bund strokes: raising bunds, or (begun on one) taking them away. */
    azeOn?: boolean } | null = null;
  private shift = false;
  /**
   * Alt (⌥) held with a tool in hand: the cursor sinks through the first ground it meets, a rise's top or face, to
   * the lower ground behind it that the rise hides (the see-through hole opens there, render/see.ts).
   */
  private alt = false;
  private get sink() { return this.alt && this.tool !== null; }
  private readonly editor: Editor;
  /** Called whenever the land changes (terrain, water, paths, fences need rebuilding). */
  onWorld?: () => void;
  /** What the hand just did, to be heard (objects and bridges coming and going are told by their effects). */
  onHand?: (what: { kind: 'land'; tool: WorldTool; big: number } | { kind: 'erase'; of: string } | { kind: 'pick' } | { kind: 'deny' }) => void;
  private deny() { this.onHand?.({ kind: 'deny' }); }
  private ghost: Ghost | null = null;
  private season: Season;

  private readonly overlay = new THREE.Group();
  private readonly tip: HTMLDivElement;
  private readonly tiles: THREE.Mesh[] = [];
  private readonly ring: THREE.Mesh;
  // (merged objects' own meshes are out of sight on their layer, but still picked: see world/batch.ts)
  private readonly ray = (() => { const r = new THREE.Raycaster(); r.layers.enable(MERGED_LAYER); return r; })();

  constructor(
    private scene: THREE.Scene, private world: World,
    private objects: Objects, private history: History, private rig: CameraRig, readonly el: HTMLElement, season: Season,
    private features: Features,
  ) {
    this.season = season;
    const tileGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 64; i++) { const m = new THREE.Mesh(tileGeo, overlayMat()); m.renderOrder = 5; this.tiles.push(m); this.overlay.add(m); }
    this.tip = document.createElement('div');
    this.tip.className = 'cursor-tip';
    this.tip.hidden = true;
    document.body.append(this.tip);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), overlayMat());
    (this.ring.material as THREE.Material).depthTest = false; // stays visible where it cuts into a slope
    this.ring.renderOrder = 5;
    this.overlay.add(this.ring);
    this.editor = new Editor(world, objects);
    scene.add(this.overlay);
    // a selected grown tree's height and spread handles; a change is one undoable step (the tree regrows to it)
    this.gizmo = new TreeGizmo(rig, el, (id) => objects.modelOf(id), (rec, shape) => {
      const next: Rec = { ...rec, h: shape.h, s: shape.s };
      if (shape.h === undefined) delete next.h;
      if (shape.s === undefined) delete next.s;
      this.history.do({ add: [next], remove: [rec] });
      this.selected = next;
      this.onChange?.();
    });
    // a selected house's storey and frontage handles: one undoable step, sweeping away plants on new ground
    this.houseGizmo = new HouseGizmo(rig, el, objects, (from, to, clears) => {
      this.history.do({ add: [to], remove: [from, ...clears] });
      this.selected = to;
      this.onChange?.();
    });
    this.hideOverlay();

    // Registered before the camera's listeners, so a press on an object can claim the drag.
    el.addEventListener('pointermove', (e) => { if (this.paused) return; this.pointer = { x: e.clientX, y: e.clientY }; this.shift = e.shiftKey; this.alt = e.altKey; });
    el.addEventListener('pointerleave', () => { if (!this.down && !this.grab && !this.bridgeGrab) this.pointer = null; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // Shift held (straight strokes: a path, fence or bund locks to one axis): read on the press and as the key goes
    // down or up, not only when the pointer moves, so it holds from a stroke's first step and can be pressed mid-drag
    // (Alt too, to sink through a rise; kept from focusing the browser's menu bar)
    const shiftKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') this.shift = e.type === 'keydown';
      if (e.key === 'Alt') { this.alt = e.type === 'keydown'; if (this.tool !== null) e.preventDefault(); }
    };
    addEventListener('keydown', shiftKey); addEventListener('keyup', shiftKey);
    addEventListener('blur', () => { this.shift = false; this.alt = false; });
    el.addEventListener('pointerdown', (e) => {
      if (this.paused) return;
      this.pointer = { x: e.clientX, y: e.clientY }; this.shift = e.shiftKey; this.alt = e.altKey;
      if (e.button === 2) { this.deleteOnce(); return; }
      if (e.button !== 0) return;
      if (!this.tool) { this.press(e); return; }
      el.setPointerCapture(e.pointerId);
      this.down = true;
      this.begin();
    });
    const up = () => {
      if (this.grab) this.release();
      if (this.bridgeGrab) this.releaseBridge();
      if (this.down) { this.down = false; this.end(); }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => {
      if (isBridgeTool(this.tool)) this.cancelBridgeDraft();
      else up();
    });
  }

  /**
   * The island is being looked at, not edited (a viewfinder is framing a shot): no tool, no selection, nothing
   * hovered or outlined, and presses only pan the view.
   */
  get paused() { return this._paused; }
  set paused(on: boolean) {
    if (on === this._paused) return;
    if (on) { this.setTool(null); this.selected = null; this.selectedBridge = null; this.hovered = null; this.hoveredBridge = false; this.pointer = null; this.onChange?.(); }
    this._paused = on;
  }
  private _paused = false;

  /** Left-drag pans the camera only with the hand tool, and not while holding an object. */
  get panning() { return this.tool === null && !this.grab && !this.bridgeGrab; }
  /** The button is held with a tool (a stroke of any kind: land, a brush of objects, erasing). */
  get pressing() { return this.down; }
  /** A land stroke is being dragged. */
  get stroking() { return this.down && this.wstroke !== null; }
  /** The tile a land stroke is on now (null between strokes). */
  get strokeTile() { return this.wstroke?.grid.tile ?? null; }

  /** Get ready ahead, in idle time, for the next edit's checks (see Editor.prepareChecks). */
  prepare() { this.editor.prepareChecks(); }

  setTool(t: ToolId) {
    if (isBridgeTool(this.tool)) this.cancelBridgeDraft();
    if (this.down) { this.down = false; this.end(); }
    if (this.grab) this.release(true);
    if (this.bridgeGrab) this.releaseBridge(true);
    this.bridgeWaypoints = [];
    const had = this.tool;
    this.tool = this.tool === t ? null : t;
    if (this.tool !== had) feel(this.tool ? 'tool' : 'tick');
    this.showTip('');
    if (this.tool) { this.selected = null; this.selectedBridge = null; }
    this.seed = newSeed();
    this.onChange?.();
  }

  setSeason(s: Season) { this.season = s; this.ghost?.model.recolor(s); }

  /** Keyboard shortcuts for the tools. Returns true when the key was used. */
  key(e: KeyboardEvent) {
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.history.redo(); else this.history.undo(); this.validateSelection(); return true; }
    if (mod && k === 'y') { e.preventDefault(); this.history.redo(); this.validateSelection(); return true; }
    if (mod) return false;
    if (k === 'r') { if (!this.tool && this.selected) this.rotateSelected(); else { this.rot = (this.rot + 1) % 4; feel('tick'); this.onChange?.(); } return true; }
    if (k === 'x') { this.setTool('delete'); return true; }
    // another roll of the dice for a procedural house about to be placed
    if (k === 'v' && this.tool && this.tool in ITEMS && ITEMS[this.tool as keyof typeof ITEMS].varies) { this.seed = newSeed(); feel('tool'); return true; }
    if ((k === 'delete' || k === 'backspace') && (this.selected || this.selectedBridge)) { this.deleteSelected(); return true; }
    if (k === 'escape') {
      if (this.gizmo.active) this.gizmo.cancel();
      else if (this.houseGizmo.active) this.houseGizmo.cancel();
      else if (this.grab) this.release(true);
      else if (this.bridgeGrab) this.releaseBridge(true);
      else if (isBridgeTool(this.tool) && (this.bridgeWaypoints.length || this.down)) this.cancelBridgeDraft();
      else if (this.tool) this.setTool(null);
      else if (this.selected) { this.selected = null; this.onChange?.(); }
      else if (this.selectedBridge) { this.selectedBridge = null; this.onChange?.(); }
      return true;
    }
    if (k === '[' || k === ']') { const had = this.brush; this.brush = Math.max(0, Math.min(BRUSH.length - 1, this.brush + (k === ']' ? 1 : -1))); if (this.brush !== had) feel('step', this.brush / (BRUSH.length - 1)); this.onChange?.(); return true; }
    return false;
  }

  // ---------- per frame ----------
  update() {
    this.aimGround = this.aimDeck = null;
    this.step();
    this.aim = this.aimNow();
  }

  /**
   * The hole opens only while there's work in hand (a tool, or an object being carried), never just looking around
   * with the hand. It goes where that work lands: the ground (or deck) a tool would act on, whatever's in front;
   * for the eraser, the object it's over (what's in front of that, never the object itself).
   */
  private aimNow(): Aim | null {
    if (this._paused || !this.pointer || (this.tool === null && !this.grab?.moving)) return null;
    const t = this.tool, erase = t === 'delete', on = erase && this.brush === 0 && this.hovered && this.objects.modelOf(this.hovered.id);
    if (on) return { box: this.aimBox.setFromObject(on.root) };
    // the thing being placed (or carried): the hole clears all of it, from its foot (it's never cut itself, and
    // whatever stands in its way is what most wants seeing through)
    if (this.ghost) {
      const b = this.aimBox.setFromObject(this.ghost.model.root), at = b.getCenter(new THREE.Vector3()).setY(b.min.y);
      return { at, reach: Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) / 2 };
    }
    const at = erase ? this.aimDeck ?? this.aimGround : this.aimGround;
    if (!at) return null;
    // a brush: the hole clears all it reaches (land brushes count whole tiles, round from the one under the cursor)
    const reach = t === 'susuki' || t === 'wildflowers' ? PLANT_BRUSH[this.brush]
      : isWorldTool(t) || erase ? (WATER_R[this.brush] ?? 0) + (this.brush ? 0.5 : 0.7) : t ? BRUSH[this.brush] : 0;
    return { at, reach };
  }

  private step() {
    const sel = this.selected, held = this.grab?.moving || this.bridgeGrab;
    this.gizmo.update(!this.tool && sel && (ITEMS[sel.item].adapts || ITEMS[sel.item].shaped) && !ITEMS[sel.item].grid && !held && this.objects.has(sel.id) ? sel : null);
    const house = !this.tool && sel && ITEMS[sel.item].sized && !held && this.objects.has(sel.id) ? sel : null, resized = this.houseGizmo.candidate;
    if (resized) {
      // a size handle held: the house as it would be, in place of the one standing
      const r = resized.rec;
      this.preview({ item: r.item, x: r.x, z: r.z, rot: r.rot, h: r.h, s: r.s, b: r.b }, r.seed, r.id);
      this.houseGizmo.update(r, this.ghost?.model);
      return;
    }
    this.houseGizmo.update(house, house ? this.objects.modelOf(house.id) : undefined);
    const t = this.tool, hit = this.pointer ? this.groundHit() : null;
    this.aimGround = hit;
    if (!t) { this.updateHand(hit); return; }
    if (!hit) { this.hovered = null; this.hoveredBridge = false; this.clearPreview(); return; }
    // what a placement would land on (the hint says it's in the way)
    if (t !== 'delete') { this.hovered = isWorldTool(t) ? null : this.objects.pick(this.ray, hit); this.hoveredBridge = false; }

    if (t === 'delete') { this.updateDelete(hit); return; }

    if (isWorldTool(t)) { this.updateWorld(t, hit); return; }

    const def = ITEMS[t];
    if (this.down && this.gateTrail) { this.gateStep(hit); this.showGhost(null); this.objects.setHidden([]); this.hideOverlay(); return; }
    if (def.grid) {
      const [tx, tz] = this.world.tileAt(hit.x, hit.z), spot = this.gridSpot(t, tx, tz), { x, z } = spot;
      const c = this.preview(spot, this.seed);
      // a kura says when it will build wall to wall with the kura beside it (a side wholly against it, lined up)
      const joins = c.ok && t === 'kura' && this.objects.houseSitesFor({ id: Number.MAX_SAFE_INTEGER, item: t, x, z, rot: spot.rot, seed: this.seed })[0].sides.some((d) => d.party);
      // a mill says what its wheel is missing
      const water = t === 'mill' ? this.objects.millWater({ id: Number.MAX_SAFE_INTEGER, item: t, x, z, rot: spot.rot }) : null;
      // a shrine says whom the land there makes it for
      const whose = c.ok && t === 'jinja' ? SHRINE_TIP[dedicationOf(this.objects.houseSitesFor({ id: Number.MAX_SAFE_INTEGER, item: t, x, z, rot: spot.rot })[0])] : '';
      this.showTip(whose || (joins ? 'Joins the kura beside it, wall to wall' : water && !water.any ? 'A watermill needs water along one side'
        : water && c.ok && water.still ? 'Still water: the wheel will hardly turn' : ''), !!whose);
      return;
    }

    // scatter: single placement or brush
    const r = BRUSH[this.brush];
    if (this.down && this.stroke && this.lastDab && this.lastDab.distanceTo(new THREE.Vector2(hit.x, hit.z)) > this.spacing()) this.dab(hit.x, hit.z);
    if (r === 0) this.preview({ item: t, x: hit.x, z: hit.z, rot: this.rot }, this.seed);
    else { this.showGhost(null); this.drawTiles([], VALID); this.drawRing(hit, r, VALID); }
  }

  /** Where a grid item goes, and which way round, with the cursor on a tile: a shrine turns its front to a path beside its lot, if its front as turned has none. */
  private gridSpot(t: ItemId, tx: number, tz: number): Spot {
    // (a torii fits the path it stands on)
    if (t === 'toriiGate') return { item: t, ...this.objects.gateSpot(tx, tz, this.rot) };
    if (t === 'jinja') for (let k = 0; k < 4; k++) {
      const rot = (this.rot + k) % 4, [x, z] = Objects.snap(t, tx, tz, rot), front = Objects.frontWaterTiles(t, x, z, rot), n = front.length;
      if (![Math.floor((n - 1) / 2), Math.ceil((n - 1) / 2)].some((i) => this.world.inBounds(...front[i]) && this.world.isPath(...front[i]))) continue;
      if (this.objects.check(t, x, z, rot).ok) return { item: t, x, z, rot };
    }
    const [x, z] = this.snapSpot(t, tx, tz);
    return { item: t, x, z, rot: this.facing(t, x, z) };
  }
  /** Where a grid item goes with the cursor on a tile: a mill moves up to the bank, if there's one within two tiles. */
  private snapSpot(t: ItemId, tx: number, tz: number): [number, number] {
    const at = Objects.snap(t, tx, tz, this.rot);
    if (ITEMS[t].shore !== 'mill' || this.objects.check(t, at[0], at[1], this.rot).ok) return at;
    for (const [dx, dz] of BANK_STEPS) if (this.objects.check(t, at[0] + dx, at[1] + dz, this.rot).ok) return [at[0] + dx, at[1] + dz];
    return at;
  }
  /** The turn to place a grid item at: a waterwheel turns to face the water beside its tile (keeping the chosen turn when that works). */
  private facing(t: ItemId, x: number, z: number) {
    if (ITEMS[t].shore !== 'wheel') return this.rot;
    for (let k = 0; k < 4; k++) if (this.objects.check(t, x, z, (this.rot + k) % 4).ok) return (this.rot + k) % 4;
    return this.rot;
  }

  /** Ghost + footprint for a spot; hides the plants a building there would sweep away. Returns validity. */
  private preview(s: Spot, seed: number, ignore = 0) {
    const c = this.objects.check(s.item, s.x, s.z, s.rot, ignore, s);
    this.showGhost(s, seed, c.ok, ignore);
    const hide = c.ok ? c.clears.map((r) => r.id) : [];
    if (ignore) hide.push(ignore);
    this.objects.setHidden(hide);
    if (ITEMS[s.item].grid) { this.drawTiles(Objects.footprint(s.item, s.x, s.z, s.rot, s), c.ok ? VALID : INVALID); this.ring.visible = false; }
    else { this.drawTiles([], VALID); this.drawRing(new THREE.Vector3(s.x, 0, s.z), ITEMS[s.item].radius * 0.7, c.ok ? VALID : INVALID); }
    return c;
  }

  // ---------- land tools ----------
  private updateWorld(t: WorldTool, hit: THREE.Vector3) {
    this.showGhost(null);
    this.objects.setHidden([]);
    this.hideOverlay();
    if (this.down && this.wstroke) this.strokeWorld(t, hit);
    const [tx, tz] = this.wstroke?.grid.tile ?? this.world.tileAt(hit.x, hit.z);
    const W = this.world;
    if (isBridgeTool(t)) {
      const points = this.bridgeWaypoints;
      const start = points.at(-1) ?? this.wstroke?.bridgeStart ?? [tx, tz];
      const end = this.bridgeTarget(start, hit);
      const route = this.editor.bridgeRoute([...(points.length ? points : [start]), end]);
      const key = `${t}:${Number(this.shift)}:${route.join(';')}`, source = this.features.bridgeElevations;
      if (this.bridgePreview?.key !== key || this.bridgePreview.source !== source) {
        this.clearBridgePreview();
        const canTurn = this.canAddBridgeWaypoint(route);
        const plan = !(this.shift && canTurn) && this.editor.bridgePlan(route, false, source, t === 'stoneBridge' ? BridgeKind.Stone : BridgeKind.Wood);
        this.bridgePreview = { key, source, canTurn, problem: this.editor.bridgeProblem, elevations: plan ? this.features.previewBridge(plan) : undefined };
      }
      const { canTurn, elevations } = this.bridgePreview;
      const canStart = route.length === 1 && this.editor.bridgeAnchor(...start);
      if (elevations) {
        const anchors = [route[0], route.at(-1)!];
        this.drawTiles(anchors, SELECT);
        anchors.forEach(([x, z], i) => {
          const tile = this.tiles[i], profile = elevations.get(W.idx(x, z));
          tile.position.y = Math.max(tile.position.y, profile?.center ?? -Infinity) + 0.04;
          tile.scale.setScalar(0.34);
        });
      } else this.drawTiles(route, canTurn || canStart ? VALID : INVALID);
      if (points.length || this.wstroke) {
        this.showTip(elevations ? this.down ? 'Release to build' : 'Click to build' :
          canTurn ? 'Add a waypoint' : this.bridgePreview.problem ? `Can't build here: ${this.bridgePreview.problem}` : 'Choose a destination or waypoint');
      }
      return;
    }
    if (t === 'aze') {
      // the stretch of grid line under the cursor: white where a bund can rise, red where one would be taken away,
      // nothing outside a field
      const u = hit.x + HALF, v = hit.z + HALF, iu = Math.round(u), iv = Math.round(v);
      const [a, b]: [number, number][] = Math.abs(u - iu) < Math.abs(v - iv) ? [[iu, Math.floor(v)], [iu, Math.floor(v) + 1]] : [[Math.floor(u), iv], [Math.floor(u) + 1, iv]];
      const has = this.editor.hasBund(a, b);
      this.drawEdges(has || this.editor.canBund(a, b) ? [[a, b, has && !this.wstroke?.azeOn ? INVALID : VALID]] : []);
      return;
    }
    if (t === 'susuki' || t === 'wildflowers') {
      // a round brush at the cursor: red where nothing would take (not bare meadow, or under a building)
      const ok = W.inBounds(tx, tz) && !this.objects.blocksLand(tx, tz) && W.hasLand(tx, tz) && W.surface(tx, tz) === Surface.Grass && !W.isCanal(tx, tz);
      this.tiles.forEach((m) => (m.visible = false));
      this.drawRing(hit, PLANT_BRUSH[this.brush], ok && !this.shift ? VALID : INVALID);
      return;
    }
    if (t === 'water' || t === 'gravel' || t === 'meadow' || t === 'bareRock' || t === 'paddy' || t === 'raise' || t === 'lower' || t === 'flatten' || t === 'removeLand' || t === 'restoreLand') {
      // the brush footprint: blue where water goes, red on buildings
      const tiles = t === 'water' ? this.editor.brushTiles(tx, tz, this.brush)
        : t === 'restoreLand' ? this.editor.emptyTiles(tx, tz, this.brush) : this.editor.landTiles(tx, tz, this.brush);
      this.drawTileList(tiles.map(([x, z]) => [x, z, this.objects.blocksLand(x, z) ? INVALID : t === 'water' ? WATER : VALID]));
      return;
    }
    const canal = t === 'canal' || t === 'stoneCanal';
    const ok = W.inBounds(tx, tz) && !this.objects.blocksLand(tx, tz) && !(t === 'fence' && W.isWater(tx, tz)) &&
      !(canal && (W.isWater(tx, tz) || W.isPainted(tx, tz) || W.isPaddy(tx, tz) || W.isGravel(tx, tz) || !!W.bridge[W.idx(tx, tz)]));
    const trail = this.wstroke?.pathBridge;
    this.drawTiles(trail && trail.length > 1 ? trail : [[tx, tz]], ok ? VALID : INVALID);
  }

  private canAddBridgeWaypoint(route: BridgeTile[]) {
    const end = route.at(-1);
    if (!end || route.length < 2 || deckCode(this.world, ...end) ||
        (!this.shift && this.editor.bridgeAnchor(...end))) return false;
    const seen = new Set<number>();
    return route.every(([x, z]) => {
      const id = this.world.idx(x, z);
      if (!this.world.inBounds(x, z) || seen.has(id) || this.objects.blocksLand(x, z)) return false;
      seen.add(id);
      return true;
    });
  }

  private bridgeTarget(start: [number, number], hit: THREE.Vector3): [number, number] {
    const [x, z] = this.world.tileAt(hit.x, hit.z);
    return Math.abs(x - start[0]) >= Math.abs(z - start[1]) ? [x, start[1]] : [start[0], z];
  }

  private beginWorld(t: WorldTool, hit: THREE.Vector3) {
    const [tx, tz] = this.world.tileAt(hit.x, hit.z), before = this.world.snapshot();
    // paths and fences lock onto straight runs; water and terrain follow the trail freely
    this.wstroke = { before, removed: [], grid: new GridStroke(t === 'dirtPath' || t === 'stonePath' || t === 'fence' || t === 'aze' || t === 'canal' || t === 'stoneCanal'),
      bridgeStart: isBridgeTool(t) ? this.bridgeWaypoints.at(-1) ?? [tx, tz] : undefined,
      pathBridge: t === 'dirtPath' || t === 'stonePath' ? [] : undefined,
      emptyLevel: isBridgeTool(t) ? this.world.level(tx, tz) : undefined };
    if (t === 'raise' || t === 'lower') this.wstroke.target = this.world.level(tx, tz) + (t === 'raise' ? 1 : -1);
    this.strokeWorld(t, hit);
    // (a press that can't change anything, because a building stands there)
    if (!isBridgeTool(t) && this.world.inBounds(tx, tz) && this.objects.blocksLand(tx, tz)) this.deny();
  }

  /** Apply the current land tool to every tile the cursor's trail entered since last frame. */
  private strokeWorld(t: WorldTool, hit: THREE.Vector3) {
    const w = this.wstroke!, E = this.editor;
    if (isBridgeTool(t)) { w.bridgeEnd = this.bridgeTarget(w.bridgeStart!, hit); return; }
    let changed = false;
    const sweep = (r: Rec[] | null) => { if (r) { changed = true; w.removed.push(...r); } };
    // the tiles this step reached (objects about them are re-seated at once; the game's refresh does the rest)
    const box = [N, N, -1, -1];
    const mark = (x: number, z: number) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); };
    if (t === 'aze') {
      // the stroke walks the grid's corners (a cell of the shifted grid is the corner nearest the cursor); each step
      // from one corner to the next is a stretch of grid line, between two tiles
      for (const { x, z } of w.grid.feed(hit.x + 0.5, hit.z + 0.5, this.shift)) {
        mark(x, z); mark(x - 1, z - 1);
        const p = w.prev;
        w.prev = [x, z];
        if (!p) continue;
        for (const [a, b] of [[p, [x, p[1]]], [[x, p[1]], [x, z]]] as [[number, number], [number, number]][]) {
          if (a[0] === b[0] && a[1] === b[1]) continue;
          w.azeOn ??= !E.hasBund(a, b);
          if (E.bund(a, b, w.azeOn)) changed = true;
        }
      }
    } else if (t === 'susuki' || t === 'wildflowers') {
      // dabs along the trail, a little closer than the brush is wide (so a drag leaves no gaps)
      const kind = t === 'susuki' ? PLANT_GRASS : PLANT_FLOWER, r = PLANT_BRUSH[this.brush], step = Math.max(0.2, r * 0.6);
      const dabs: [number, number][] = [];
      if (!w.dab) dabs.push([hit.x, hit.z]);
      else {
        const [x0, z0] = w.dab, d = Math.hypot(hit.x - x0, hit.z - z0);
        for (let k = 1; k * step <= d; k++) dabs.push([x0 + (hit.x - x0) * k * step / d, z0 + (hit.z - z0) * k * step / d]);
      }
      if (dabs.length) w.dab = dabs[dabs.length - 1];
      // (Shift: pull this kind back up where the brush passes, half a tile at a time)
      const thin = this.shift, W = this.world;
      for (const [px, pz] of dabs) for (const [qx, qz] of quartersIn(px, pz, r)) {
        const bx = qx >> 1, bz = qz >> 1, q = (qx & 1) + 2 * (qz & 1);
        mark(bx, bz);
        if (thin && plantIn(W.plant[W.idx(bx, bz)], q) !== kind) continue;
        sweep(E.plant(bx, bz, q, thin ? 0 : kind));
      }
    } else {
      for (const { x, z } of w.grid.feed(hit.x, hit.z, this.shift)) {
        mark(x, z);
        if (t === 'water') {
          // the drag direction is remembered on both tiles of the step: it settles flat-ground ties
          const hint = w.prev ? dirIndex(x - w.prev[0], z - w.prev[1]) : -1;
          if (w.prev && hint >= 0) E.water(w.prev[0], w.prev[1], hint);
          sweep(E.paint(x, z, this.brush, hint));
          w.prev = [x, z];
        }
        else if (t === 'dirtPath' || t === 'stonePath') {
          sweep(E.path(x, z, t === 'stonePath', this.features.bridgeElevations));
          if (E.pathProblem) this.showTip(`Can't build here: ${E.pathProblem}`);
          sweep(this.pathBridgeStep([x, z]));
          // steps climb one level at a time: across a taller drop the path doesn't join (say so, or it looks broken)
          const W = this.world, p = w.prev;
          if (p && Math.abs(p[0] - x) + Math.abs(p[1] - z) === 1 && W.isPath(x, z) && W.isPath(p[0], p[1]) && Math.abs(W.level(x, z) - W.level(p[0], p[1])) >= 2)
            this.showTip('Too steep for steps: climb one level at a time');
          w.prev = [x, z];
        }
        else if (t === 'canal' || t === 'stoneCanal') {
          // each tile joins the one the stroke came from (when that's a canal too)
          sweep(E.canal(x, z, t === 'stoneCanal', w.prev));
          w.prev = [x, z];
        }
        else if (t === 'fence') sweep(E.fence(x, z));
        else if (t === 'gravel') { for (const [bx, bz] of E.landTiles(x, z, this.brush)) sweep(E.gravel(bx, bz)); }
        else if (t === 'paddy') { for (const [bx, bz] of E.landTiles(x, z, this.brush)) sweep(E.paddy(bx, bz)); }
        else if (t === 'meadow' || t === 'bareRock') {
          for (const [bx, bz] of E.landTiles(x, z, this.brush)) {
            sweep(t === 'bareRock' ? E.rock(bx, bz) : E.meadow(bx, bz));
            if (E.pathProblem) this.showTip(`Can't change here: ${E.pathProblem}`);
          }
        }
        else for (const [bx, bz] of (t === 'restoreLand' ? E.emptyTiles(x, z, this.brush) : E.landTiles(x, z, this.brush))) {
          if (t === 'removeLand') sweep(E.removeLand(bx, bz));
          else if (t === 'restoreLand') { if (E.restoreLand(bx, bz)) changed = true; }
          else if (t === 'flatten') { if (E.flattenLevel(bx, bz)) changed = true; }
          else {
            const lv = this.world.level(bx, bz), target = w.target!;
            if (((t === 'raise' && lv < target) || (t === 'lower' && lv > target)) && E.setLevel(bx, bz, target)) changed = true;
          }
        }
      }
    }
    if (changed) {
      // Only the objects about this step's tiles, not every one on the island (each re-seated object also leaves its
      // merged batch until it's quiet again); a bank or a settling pool further off is the game's refresh's to follow.
      const r = this.brush + 3;
      this.objects.reposition(box[2] < 0 ? undefined : [[box[0] - r - HALF, box[1] - r - HALF, box[2] + r + 1 - HALF, box[3] + r + 1 - HALF]]);
      this.onWorld?.();
      const problem = E.supportProblem();
      if (problem) {
        // Keep the whole stroke atomic, including swept plants, if it invalidates bridge supports.
        this.world.restore(w.before);
        for (const rec of w.removed) this.objects.add(rec);
        w.removed.length = 0;
        this.objects.reposition(); this.onWorld?.();
        this.showTip(`Can't change here: ${problem}`);
        this.deny();
      } else if ((t === 'susuki' || t === 'wildflowers') && this.shift) this.onHand?.({ kind: 'erase', of: 'plants' });
      else this.onHand?.({ kind: 'land', tool: t, big: this.brush });
    }
  }

  /** Accumulate the wet part of a path stroke until it reaches another bank or deck. */
  private pathBridgeStep(tile: BridgeTile): Rec[] | null {
    const W = this.world, E = this.editor;
    const stroke = this.wstroke!, trail = stroke.pathBridge!;
    const deck = W.inBounds(...tile) ? this.features.bridgeElevations.get(W.idx(...tile)) : undefined;
    if (deck && bridgeUnderpass(W, deck)) {
      // The ground ribbon and the deck above it are independent at this tile.
      stroke.pathGround = W.topY(...tile);
      trail.length = 0;
      return null;
    }
    stroke.pathGround = W.hasLand(...tile) && !W.isWater(...tile) && !deckCode(W, ...tile) ?
      W.topY(...tile) : undefined;
    if (!E.bridgeAnchor(...tile)) {
      if (!W.isWater(...tile) || this.objects.blocksLand(...tile)) { trail.length = 0; return null; }
      if (trail.length) {
        const previous = trail.findIndex(([x, z]) => x === tile[0] && z === tile[1]);
        if (previous >= 0) trail.length = previous + 1;
        else trail.push(tile);
      }
      return null;
    }
    const joinsWetDecks = trail.length === 1 && W.isWater(...trail[0]) && W.isWater(...tile) &&
      deckCode(W, ...trail[0]) && deckCode(W, ...tile);
    const placed = trail.length > 1 || joinsWetDecks ?
      E.bridge([...trail, tile], true, this.tool === 'stonePath' ? BridgeKind.Stone : BridgeKind.Wood) : null;
    if (!placed && E.bridgeProblem && trail.length > 1) this.showTip(`Can't build here: ${E.bridgeProblem}`);
    trail.length = 0;
    trail.push(tile);
    return placed;
  }

  private endWorld() {
    const w = this.wstroke!;
    if (isBridgeTool(this.tool) && w.bridgeStart) {
      this.clearBridgePreview();
      const hit = this.groundHit(), start = w.bridgeStart;
      const end = hit ? this.bridgeTarget(start, hit) : w.bridgeEnd;
      if (end) {
        const first = this.bridgeWaypoints[0] ?? start;
        if (this.editor.bridgeAnchor(...first)) {
          const points = this.bridgeWaypoints.length ? this.bridgeWaypoints : [first];
          const route = this.editor.bridgeRoute([...points, end]);
          const waypoint = this.canAddBridgeWaypoint(route);
          const removed = this.shift && waypoint ? null : this.editor.bridge(route, false, this.tool === 'stoneBridge' ? BridgeKind.Stone : BridgeKind.Wood);
          if (removed) {
            this.bridgeWaypoints = [];
            w.removed.push(...removed);
            this.onWorld?.();
          } else if (route.length === 1 || waypoint) {
            this.bridgeWaypoints = route.length === 1 ? [first] : [...points, end];
            feel('tick');
          } else this.deny();
        } else this.deny();
      }
    }
    this.wstroke = null;
    this.showTip('');
    if (this.tool === 'raise' || this.tool === 'lower' || this.tool === 'flatten' || this.tool === 'removeLand' || this.tool === 'restoreLand') {
      this.world.updatePlateau();
      for (const rec of [...this.objects.records]) if (ITEMS[rec.item].canopy && !this.objects.treeSupported(rec.item, rec.x, rec.z)) {
        this.objects.remove(rec.id); w.removed.push(rec);
      }
    }
    const after = this.world.snapshot();
    if (World.same(w.before, after) && !w.removed.length) return;
    this.history.record({ add: [], remove: w.removed, world: { before: w.before, after } });
  }

  private clearBridgePreview() {
    if (!this.bridgePreview) return;
    this.bridgePreview = undefined;
    this.features.clearBridgePreview();
  }

  private cancelBridgeDraft() {
    this.wstroke = null;
    this.down = false;
    this.bridgeWaypoints = [];
    this.clearBridgePreview();
    this.hideOverlay();
    this.showTip('');
  }

  private clearPreview() {
    this.clearBridgePreview();
    this.hideOverlay();
    this.showTip('');
    this.showGhost(null);
    this.objects.setHidden([]);
  }

  private canEraseTile(x: number, z: number) {
    if (!this.down || !this.wstroke || !this.world.inBounds(x, z)) return false;
    const i = this.world.idx(x, z), seen = this.wstroke.erasedTiles;
    if (seen?.has(i)) return false;
    seen?.add(i);
    return true;
  }

  // ---------- hand: select & move ----------
  private press(e: PointerEvent) {
    const bridge = this.pickBridge();
    if (bridge) {
      if (!this.selectedBridge) this.onHand?.({ kind: 'pick' });
      this.selected = null;
      this.selectedBridge = bridge.tile;
      this.selectedBridgeSide = bridge.side;
      this.bridgeGrab = { tile: bridge.tile, side: bridge.side, x: bridge.point.x, z: bridge.point.z, y: bridge.point.y,
        sx: e.clientX, sy: e.clientY, dx: 0, dz: 0, moving: false };
      this.el.setPointerCapture(e.pointerId);
      this.onChange?.();
      return;
    }
    const hit = this.groundHit(), target = this.objects.pick(this.ray, hit);
    if (!target) { if (this.selected || this.selectedBridge) { this.selected = null; this.selectedBridge = null; this.onChange?.(); } return; } // the camera pans
    if (this.selected?.id !== target.id) this.onHand?.({ kind: 'pick' });
    this.selectedBridge = null;
    this.selected = target;
    // a house's handles go on the block of it that was clicked (where the cursor meets the house, not the ground behind it)
    if (ITEMS[target.item].sized) {
      const on = this.ray.intersectObject(this.objects.group, true)[0]?.point ?? hit;
      this.houseGizmo.pick(target, on ? Math.max(0, blockAt(target, on.x, on.z)) : 0);
    }
    const at = hit ?? new THREE.Vector3(target.x, 0, target.z);
    this.grab = { rec: target, offX: target.x - at.x, offZ: target.z - at.z, sx: e.clientX, sy: e.clientY, moving: false, rot: target.rot };
    this.el.setPointerCapture(e.pointerId);
    this.onChange?.();
  }

  private grabSpot(g: Grab, hit: THREE.Vector3): Spot {
    const item = g.rec.item;
    let x = hit.x + g.offX, z = hit.z + g.offZ;
    if (ITEMS[item].grid) [x, z] = Objects.snapCenter(item, x, z, g.rot, g.rec);
    return { item, x, z, rot: g.rot, h: g.rec.h, s: g.rec.s, b: g.rec.b };
  }

  private updateHand(hit: THREE.Vector3 | null) {
    if (this.bridgeGrab) {
      const g = this.bridgeGrab;
      if (this.pointer && !g.moving && Math.hypot(this.pointer.x - g.sx, this.pointer.y - g.sy) > DRAG_PX) g.moving = true;
      const point = this.bridgePlane(g.y);
      if (g.moving && point) { g.dx = Math.round(point.x - g.x); g.dz = Math.round(point.z - g.z); }
      const moved = g.moving && (g.dx !== 0 || g.dz !== 0), key = `${g.dx},${g.dz}`;
      if (moved && g.checked !== key) {
        // Check each new offset once. Where the span fits, draw it there in place of the live bridge.
        g.checked = key;
        const plan = this.editor.moveBridgePlan(...g.tile, g.dx, g.dz, g.side);
        g.fits = !!plan; g.problem = this.editor.bridgeProblem;
        if (plan) this.features.previewBridge(plan); else this.features.clearBridgePreview();
      } else if (!moved && g.checked) {
        g.checked = undefined;
        this.features.clearBridgePreview();
      }
      const tiles = this.editor.bridgeTiles(...g.tile, g.side);
      this.drawBridgeTiles(tiles.map(([x, z]) => [x + g.dx, z + g.dz]), moved && !g.fits ? INVALID : VALID);
      this.showTip(!moved ? '' : g.fits ? 'Release to move' : `Can't move here: ${g.problem ?? 'the span doesn’t fit'}`);
      this.el.classList.toggle('grabbing', g.moving);
      return;
    }
    const g = this.grab;
    if (g && this.pointer && !g.moving && Math.hypot(this.pointer.x - g.sx, this.pointer.y - g.sy) > DRAG_PX) g.moving = true;
    if (g?.moving && hit) { this.preview(this.grabSpot(g, hit), g.rec.seed, g.rec.id); this.el.classList.add('grabbing'); return; }
    this.showGhost(null);
    this.objects.setHidden([]);
    this.el.classList.remove('grabbing');
    // selection outline, else a soft hint on whatever the cursor is over
    const bridge = this.pickBridge();
    const hover = !this.selected && !this.selectedBridge && hit ? this.objects.pick(this.ray, hit) : null;
    this.hovered = bridge ? null : hover ?? (hit && (this.selected || this.selectedBridge) ? this.objects.pick(this.ray, hit) : null);
    this.hoveredBridge = !!bridge;
    this.el.classList.toggle('over-object', !!hover || !!bridge);
    if (this.selected) this.highlight(this.selected, SELECT);
    else if (this.selectedBridge) this.drawBridgeTiles(this.editor.bridgeTiles(...this.selectedBridge, this.selectedBridgeSide), SELECT);
    else if (bridge) this.drawBridgeTiles(this.editor.bridgeTiles(...bridge.tile, bridge.side), VALID);
    else if (hover) this.highlight(hover, VALID);
    else this.hideOverlay();
  }

  private bridgePlane(y: number) {
    if (!this.pointer) return null;
    this.rig.ray(this.pointer.x, this.pointer.y, this.ray);
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
  }

  private pickBridge(): { tile: BridgeTile; point: THREE.Vector3; side?: number } | null {
    if (!this.pointer) return null;
    this.rig.ray(this.pointer.x, this.pointer.y, this.ray);
    const { origin: o, direction: d } = this.ray.ray;
    const wood = pickDeck(this.world, this.features.bridgeElevations, o.x, o.y, o.z, d.x, d.y, d.z);
    const stone = pickStoneDeck(this.world, this.features.stoneLayout, o.x, o.y, o.z, d.x, d.y, d.z);
    const hit = stone && (!wood || o.distanceToSquared(new THREE.Vector3(stone.x, stone.y, stone.z)) < o.distanceToSquared(new THREE.Vector3(wood.x, wood.y, wood.z))) ? stone : wood;
    if (!hit) return null;
    this.aimDeck = new THREE.Vector3(hit.x, hit.y, hit.z);
    const { tile } = hit, code = deckCode(this.world, ...tile);
    const x = hit.x - (tile[0] - HALF + 0.5), z = hit.z - (tile[1] - HALF + 0.5);
    // At a bend or junction, the arm under the cursor picks which span is meant.
    let side: number | undefined, nearest = -Infinity;
    if (!straightDeck(code)) DIRS.forEach(([dx, dz], direction) => {
      const toward = x * dx + z * dz;
      if ((code & linkBit(direction)) && toward > nearest) { nearest = toward; side = direction; }
    });
    return { tile, point: new THREE.Vector3(hit.x, hit.y, hit.z), side };
  }

  private drawBridgeTiles(tiles: [number, number][], color: THREE.Color) {
    this.drawTiles(tiles, color);
    this.ring.visible = false;
    const level = Math.max(0, ...tiles.flatMap(([x, z]) => [[x, z], [x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]
      .filter(([tx, tz]) => this.world.hasLand(tx, tz)).map(([tx, tz]) => this.world.topY(tx, tz)))) + 0.7;
    for (let i = 0; i < Math.min(tiles.length, this.tiles.length); i++) this.tiles[i].position.y = level;
  }

  private releaseBridge(cancel = false) {
    const g = this.bridgeGrab!;
    this.bridgeGrab = null;
    this.features.clearBridgePreview();
    this.showTip('');
    if (!cancel && g.moving && (g.dx || g.dz)) {
      const before = this.world.snapshot();
      const removed = this.editor.moveBridge(...g.tile, g.dx, g.dz, g.side);
      if (removed) {
        this.selectedBridge = [g.tile[0] + g.dx, g.tile[1] + g.dz];
        this.history.record({ add: [], remove: removed, world: { before, after: this.world.snapshot() } });
        this.onWorld?.();
      } else this.deny();
    }
    this.el.classList.remove('grabbing');
    this.onChange?.();
  }

  /** Drop a held object: commit the move if the spot is valid, otherwise it snaps back. */
  private release(cancel = false) {
    const g = this.grab!;
    this.grab = null;
    const hit = this.groundHit();
    if (!cancel && g.moving && hit) {
      const s = this.grabSpot(g, hit);
      const c = this.objects.check(s.item, s.x, s.z, s.rot, g.rec.id, s);
      if (c.ok && (s.x !== g.rec.x || s.z !== g.rec.z || s.rot !== g.rec.rot)) {
        const moved: Rec = { ...g.rec, x: s.x, z: s.z, rot: s.rot };
        this.history.do({ add: [moved], remove: [g.rec, ...c.clears] });
        this.selected = moved;
      } else if (!c.ok) this.deny();
    }
    this.objects.setHidden([]);
    this.showGhost(null);
    this.onChange?.();
  }

  /** Turn the selected thing a quarter (a building that no longer fits tries its other turns). */
  rotateSelected() {
    const r = this.selected!;
    if (!ITEMS[r.item].rotates) return;
    if (this.grab) { this.grab.rot = (this.grab.rot + 1) % 4; return; }
    // Turn in place; a building that no longer fits after turning tries its other orientations.
    for (let k = 1; k < 4; k++) {
      const rot = (r.rot + k) % 4;
      let [x, z] = [r.x, r.z];
      if (ITEMS[r.item].grid) [x, z] = Objects.snapCenter(r.item, x, z, rot, r);
      const c = this.objects.check(r.item, x, z, rot, r.id, r);
      if (!c.ok) continue;
      const turned: Rec = { ...r, x, z, rot };
      this.history.do({ add: [turned], remove: [r, ...c.clears] });
      this.selected = turned;
      this.onChange?.();
      return;
    }
    this.deny();
  }

  /** Erase the selected object or bridge (one undo step). */
  deleteSelected() {
    if (this.selectedBridge) {
      const [x, z] = this.selectedBridge, before = this.world.snapshot();
      if (!this.editor.eraseBridge(x, z, this.selectedBridgeSide)) { this.showTip(`Can't remove here: ${this.editor.bridgeProblem}`); this.deny(); return; }
      this.history.record({ add: [], remove: [], world: { before, after: this.world.snapshot() } });
      this.selectedBridge = null; this.onWorld?.(); this.onChange?.();
      return;
    }
    this.history.do({ add: [], remove: [this.selected!] });
    this.selected = null;
    this.onChange?.();
  }

  /** What's selected, for the dock: a resizable house or tree, a plain object, or a bridge. */
  get selection(): { kind: 'house' | 'tree' | 'plain' | 'bridge'; label: string; item: ItemId | null; rotates: boolean } | null {
    if (this.selectedBridge) {
      const stone = this.world.bridgeKind[this.world.idx(...this.selectedBridge)] === BridgeKind.Stone;
      return { kind: 'bridge', label: stone ? 'Stone slab bridge' : 'Wooden bridge', item: null, rotates: false };
    }
    const r = this.selected;
    if (!r) return null;
    const def = ITEMS[r.item];
    return { kind: def.sized ? 'house' : (def.adapts || def.shaped) && !def.grid ? 'tree' : 'plain', label: def.label, item: r.item, rotates: !!def.rotates };
  }
  /** The selected house's handled block: storeys, frontage and depth, and their ranges. */
  houseSize() { return this.selected && ITEMS[this.selected.item].sized ? this.houseGizmo.size(this.selected) : null; }
  /** Show the selected house resized (as far as it fits); `commit` keeps it as one undo step. Returns the size it got. */
  resizeHouse(kind: 'h' | 'w' | 'd', n: number, commit = false) {
    const r = this.selected;
    if (!r || !ITEMS[r.item].sized) return null;
    const got = this.houseGizmo.previewSize(r, kind, n);
    if (commit) this.houseGizmo.commitPreview();
    return got;
  }
  /** Stretch the selected tree live; `commit` keeps it as one undo step. */
  reshapeTree(shape: { h?: number; s?: number }, commit = false) {
    const r = this.selected;
    if (!r || !(ITEMS[r.item].adapts || ITEMS[r.item].shaped) || ITEMS[r.item].grid) return;
    const next = { h: shape.h ?? r.h, s: shape.s ?? r.s };
    if (commit) this.gizmo.commitShape(r, next); else this.gizmo.preview(r, next);
  }

  /** After undo/redo the selected record may be gone or replaced. */
  validateSelection() {
    if (this.selectedBridge && !this.editor.bridgeTiles(...this.selectedBridge, this.selectedBridgeSide).length) { this.selectedBridge = null; this.onChange?.(); }
    if (this.selected && !this.objects.has(this.selected.id)) { this.selected = null; this.onChange?.(); }
    else if (this.selected) this.selected = this.objects.get(this.selected.id) ?? null;
  }

  // ---------- place / paint / delete ----------
  /** Larger eraser sizes follow the same rounded tile footprint as the terrain brushes. */
  private eraseWithBrush(center: BridgeTile, bridgeSide?: number, preferGround = false) {
    const W = this.world, E = this.editor, stroke = this.wstroke;
    const tiles = E.eraseTiles(...center, this.brush);
    this.ring.visible = false;
    this.drawTiles(tiles, INVALID);
    tiles.forEach(([x, z], i) => {
      const deck = this.features.bridgeElevations.get(W.idx(x, z));
      if (deck && !preferGround && i < this.tiles.length) this.tiles[i].position.y = deck.center + 0.05;
    });
    if (!this.down || !stroke) return;

    const [cx, cz] = center;
    const pending = new Map<number, BridgeTile>();
    for (const { x, z } of stroke.grid.feed(cx - HALF + 0.5, cz - HALF + 0.5)) {
      for (const tile of E.eraseTiles(x, z, this.brush)) {
        const id = W.idx(...tile);
        if (!stroke.erasedTiles?.has(id)) pending.set(id, tile);
      }
    }
    // A size change can expose more tiles even when the cursor hasn't moved.
    for (const tile of tiles) {
      const id = W.idx(...tile);
      if (!stroke.erasedTiles?.has(id)) pending.set(id, tile);
    }
    if (!pending.size) return;

    const objects = new Map<number, Rec[]>();
    for (const rec of this.objects.records) {
      const footprint = ITEMS[rec.item].grid ? Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec) : [W.tileAt(rec.x, rec.z)];
      for (const [x, z] of footprint) {
        if (!W.inBounds(x, z)) continue;
        const id = W.idx(x, z);
        if (!pending.has(id)) continue;
        const occupants = objects.get(id);
        if (occupants) occupants.push(rec);
        else objects.set(id, [rec]);
      }
    }

    let changed = false;
    // the bridges are checked once for every surface this move takes, not tile by tile (see Editor.checkHeld)
    const taken: [number, string][] = [];
    E.holdChecks();
    let refused = new Set<number>();
    // Give a deck junction's raycast direction priority over the other tiles in the brush.
    try { for (const [x, z] of [center, ...pending.values()]) {
      const id = W.idx(x, z);
      if (!pending.has(id) || !this.canEraseTile(x, z)) continue;
      if (deckCode(W, x, z) && !preferGround) {
        const side = x === cx && z === cz ? bridgeSide : undefined;
        const span = E.bridgeTiles(x, z, side);
        if (!E.eraseBridge(x, z, side)) { this.showTip(`Can't remove here: ${E.bridgeProblem}`); continue; }
        for (const tile of span) stroke.erasedTiles?.add(W.idx(...tile));
        changed = true;
        continue;
      }
      const occupants = objects.get(id);
      if (occupants?.length) {
        for (const rec of occupants) {
          if (!this.objects.has(rec.id)) continue;
          this.objects.remove(rec.id);
          stroke.removed.push(rec);
          changed = true;
        }
        continue;
      }
      const of = E.erase(x - HALF + 0.5, z - HALF + 0.5, false, preferGround);
      if (of) taken.push([id, of]);
      else if (E.pathProblem) this.showTip(`Can't remove here: ${E.pathProblem}`);
    } } finally { refused = E.checkHeld(); }
    for (const [id, of] of taken) if (!refused.has(id)) { changed = true; this.onHand?.({ kind: 'erase', of }); }
    if (refused.size) this.showTip(`Can't remove here: ${E.pathProblem}`);
    if (changed) this.onWorld?.();
  }

  private updateDelete(hit: THREE.Vector3) {
    this.showGhost(null);
    const bridge = this.pickBridge();
    this.hoveredBridge = !!bridge; if (bridge) this.hovered = null;
    if (this.brush > 0) {
      this.eraseWithBrush(bridge?.tile ?? [...this.world.tileAt(hit.x, hit.z)], bridge?.side, !bridge);
      return;
    }

    if (bridge) {
      const tiles = this.editor.bridgeTiles(...bridge.tile, bridge.side);
      if (this.canEraseTile(...bridge.tile)) {
        if (this.editor.eraseBridge(...bridge.tile, bridge.side)) {
          for (const [x, z] of tiles) this.wstroke?.erasedTiles?.add(this.world.idx(x, z));
          this.onWorld?.();
        } else this.showTip(`Can't remove here: ${this.editor.bridgeProblem}`);
      }
      this.drawBridgeTiles(tiles, INVALID);
      return;
    }
    const target = this.objects.pick(this.ray, hit);
    this.hovered = target; this.hoveredBridge = false;
    if (target && this.stroke && this.canEraseTile(...this.world.tileAt(hit.x, hit.z))) {
      this.objects.remove(target.id); this.stroke.remove.push(target); this.hideOverlay(); return;
    }
    if (target) { this.highlight(target, INVALID); return; }
    // no object: a land feature (fence, bridge, path, water)
    const kind = this.editor.erase(hit.x, hit.z, true, true);
    if (kind && this.canEraseTile(...this.world.tileAt(hit.x, hit.z))) {
      const of = this.editor.erase(hit.x, hit.z, false, true);
      if (of) { this.onWorld?.(); this.onHand?.({ kind: 'erase', of }); }
      else if (this.editor.pathProblem) this.showTip(`Can't remove here: ${this.editor.pathProblem}`);
    }
    this.hideOverlay();
    if (kind) this.drawTiles([this.world.tileAt(hit.x, hit.z) as [number, number]], INVALID);
  }

  private begin() {
    const t = this.tool, hit = this.groundHit();
    if (!t || !hit) return;
    if (t === 'delete') {
      this.stroke = { add: [], remove: [] };
      this.wstroke = { before: this.world.snapshot(), removed: [], grid: new GridStroke(false), erasedTiles: new Set() };
      this.updateDelete(hit);
      return;
    }
    if (isWorldTool(t)) { this.beginWorld(t, hit); return; }
    const def = ITEMS[t];
    if (t === 'toriiGate') { this.stroke = { add: [], remove: [] }; this.gateTrail = new GridStroke(true); this.gateStep(hit); if (!this.stroke.add.length) this.deny(); return; }
    if (def.grid) {
      const [tx, tz] = this.world.tileAt(hit.x, hit.z), { x, z, rot } = this.gridSpot(t, tx, tz);
      const c = this.objects.check(t, x, z, rot);
      if (!c.ok) { this.deny(); return; }
      this.history.do({ add: [this.objects.rec(t, x, z, rot, this.seed)], remove: c.clears });
      this.seed = newSeed();
      return;
    }
    this.stroke = { add: [], remove: [] };
    this.dab(hit.x, hit.z);
    if (!this.stroke.add.length) this.deny();
  }

  private end() {
    if (this.wstroke) {
      const w = this.wstroke;
      if (this.stroke) { w.removed.push(...this.stroke.remove); this.stroke = null; } // delete stroke: objects + land in one step
      this.endWorld();
    }
    if (this.stroke) this.history.record(this.stroke);
    this.stroke = null; this.lastDab = null;
    if (this.gateTrail) { this.gateTrail = null; this.seed = newSeed(); }
  }

  /** Torii go up on every tile the press is dragged over, in one style and one undoable step. */
  private gateTrail: GridStroke | null = null;
  private gateStep(hit: THREE.Vector3) {
    for (const { x: tx, z: tz } of this.gateTrail!.feed(hit.x, hit.z, this.shift)) {
      const s = this.gridSpot('toriiGate', tx, tz), c = this.objects.check('toriiGate', s.x, s.z, s.rot, 0, s);
      if (!c.ok) continue;
      for (const r of c.clears) { this.objects.remove(r.id); this.stroke!.remove.push(r); }
      const rec: Rec = { ...this.objects.rec('toriiGate', s.x, s.z, s.rot, this.seed), ...(s.b ? { b: s.b } : {}) };
      this.objects.add(rec); this.stroke!.add.push(rec);
    }
  }

  private spacing() { const r = BRUSH[this.brush]; return r === 0 ? ITEMS[this.tool as ItemId].radius * 1.3 : r * 0.6; }

  private dab(x: number, z: number) {
    const t = this.tool as ItemId, def = ITEMS[t], r = BRUSH[this.brush];
    this.lastDab = new THREE.Vector2(x, z);
    const tryAt = (px: number, pz: number, seed: number) => {
      if (!this.objects.check(t, px, pz, this.rot).ok) return false;
      const rec = this.objects.rec(t, px, pz, this.rot, seed);
      this.objects.add(rec); this.stroke!.add.push(rec);
      return true;
    };
    if (r === 0) { if (tryAt(x, z, this.seed)) this.seed = newSeed(); return; }
    const k = Math.max(1, Math.round(Math.PI * r * r * def.density));
    for (let i = 0; i < k; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
      tryAt(x + Math.cos(a) * d, z + Math.sin(a) * d, newSeed());
    }
  }

  private deleteOnce() {
    if (this.grab || this.bridgeGrab) return;
    const bridge = this.pickBridge();
    if (bridge) {
      const before = this.world.snapshot();
      if (!this.editor.eraseBridge(...bridge.tile, bridge.side)) { this.showTip(`Can't remove here: ${this.editor.bridgeProblem}`); this.deny(); return; }
      this.history.record({ add: [], remove: [], world: { before, after: this.world.snapshot() } });
      this.selectedBridge = null; this.onWorld?.(); this.onChange?.();
      return;
    }
    const hit = this.groundHit(), target = this.objects.pick(this.ray, hit);
    if (!target) {
      if (!hit) return;
      const before = this.world.snapshot();
      const of = this.editor.erase(hit.x, hit.z, false, true);
      if (of) { this.history.record({ add: [], remove: [], world: { before, after: this.world.snapshot() } }); this.onWorld?.(); this.onHand?.({ kind: 'erase', of }); }
      else if (this.editor.pathProblem) this.showTip(`Can't remove here: ${this.editor.pathProblem}`);
      return;
    }
    this.history.do({ add: [], remove: [target] });
    if (this.selected?.id === target.id) { this.selected = null; this.onChange?.(); }
  }

  // ---------- picking & preview ----------
  /** Ground point under the cursor (nudged into the tile whose top or side was hit). Also aims this.ray. */
  /** The ground under the pointer, or null off the island. */
  get pointerGround() { return this.groundHit(); }

  private groundHit() {
    if (!this.pointer) return null;
    this.rig.ray(this.pointer.x, this.pointer.y, this.ray);
    if (isBridgeTool(this.tool)) {
      const deck = this.pickBridge();
      if (deck) return new THREE.Vector3(deck.tile[0] - HALF + 0.5, deck.point.y, deck.tile[1] - HALF + 0.5);
    }
    // Aim at the land as it was when the drag began, so removing tiles cannot lose the cursor.
    if (isWorldTool(this.tool)) {
      const ground = this.fieldHit(this.wstroke?.before.h ?? this.world.h, this.wstroke?.before.land ?? this.world.land,
        this.tool === 'restoreLand' || isBridgeTool(this.tool), this.wstroke?.emptyLevel, this.sink);
      return this.tool === 'dirtPath' || this.tool === 'stonePath' ? this.pathHit(ground) : ground;
    }
    if (this.tool === 'delete') {
      const bridge = this.fieldHit(this.world.h, this.world.land, true);
      if (bridge) {
        const [bx, bz] = this.world.tileAt(bridge.x, bridge.z);
        if (deckCode(this.world, bx, bz)) return bridge;
      }
    }
    const { origin: o, direction: d } = this.ray.ray, h = this.world.rayHit(o.x, o.y, o.z, d.x, d.y, d.z, this.sink);
    return h ? new THREE.Vector3(h[0], h[1] - 0.02, h[2]) :
      this.tool === 'delete' ? this.fieldHit(this.world.h, this.world.land, true, undefined, this.sink) : null;
  }

  private pathHit(ground: THREE.Vector3 | null) {
    const W = this.world, picked = this.pickBridge();
    const profile = picked && this.features.bridgeElevations.get(W.idx(...picked.tile));
    const dry = ground && !W.isWater(...W.tileAt(ground.x, ground.z));
    const underpass = profile && bridgeUnderpass(W, profile);
    // Continue an established lower stroke past the visible railings, even when a
    // railing lies over the neighbouring void rather than over the ground hit.
    const followsGround = dry && profile && this.wstroke?.pathGround === ground.y && profile.center - ground.y >= LH;
    if (picked && !underpass && !followsGround && (!ground || ground.y <= picked.point.y)) {
      return new THREE.Vector3(picked.tile[0] - HALF + 0.5, picked.point.y, picked.tile[1] - HALF + 0.5);
    }
    return ground;
  }

  /**
   * March the cursor ray over a heightfield of tile levels; the first tile it dips into (top or side). `sink`: it
   * goes on through the first ground it meets to the ground behind, where it comes out (see World.rayHit).
   */
  private fieldHit(h: Int8Array, land: Uint8Array, includeEmpty = false, emptyLevel?: number, sink = false) {
    const { origin: o, direction: d } = this.ray.ray;
    if (d.y >= -1e-4) return null;
    const t0 = (MAX_LEVEL * LH + 0.01 - o.y) / d.y, t1 = (MIN_LEVEL * LH - 0.01 - o.y) / d.y;
    const n = Math.ceil((t1 - t0) / 0.03);
    let first: THREE.Vector3 | null = null, inside = false;
    for (let i = 0; i <= n; i++) {
      const t = t0 + (t1 - t0) * i / n, x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      const tx = Math.floor(x + HALF), tz = Math.floor(z + HALF);
      if (tx < 0 || tz < 0 || tx >= N || tz >= N || (!includeEmpty && !land[tz * N + tx])) { inside = false; continue; }
      const index = tz * N + tx;
      const top = (!land[index] && emptyLevel !== undefined ? emptyLevel : h[index]) * LH;
      if (y > top) { inside = false; continue; }
      if (inside) continue; // (still within the rise it went in through)
      if (!sink || first) return new THREE.Vector3(x, top, z);
      first = new THREE.Vector3(x, top, z); inside = true;
    }
    return first;
  }



  /**
   * The ghost is a solid copy of the exact variant (a see-through ghost let the void show through
   * wherever it overlapped the sky). Invalid spots tint it red.
   */
  private showGhost(r: Spot | null, seed = this.seed, ok = true, ignore = 0) {
    // a house is shown as it would be built there (its door to the path, its party walls; a new one ranks as the newest)
    const site = r && ITEMS[r.item].sized ? this.objects.siteOf({ id: ignore || Number.MAX_SAFE_INTEGER, item: r.item, x: r.x, z: r.z, rot: r.rot, s: r.s, h: r.h, b: r.b, seed }) : undefined;
    const key = r ? `${r.item}:${seed}:${ITEMS[r.item].rotates ? r.rot : 0}:${r.h ?? ''}:${r.s ?? ''}:${r.b?.join(',') ?? ''}:${site ? keyOf(site) : ''}` : '';
    if (this.ghost && this.ghost.key !== key) {
      this.scene.remove(this.ghost.model.root);
      this.ghost.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
      this.ghost.mats.forEach(({ m }) => m.dispose());
      this.ghost = null;
    }
    if (!r) return;
    if (!this.ghost) {
      const model = ITEMS[r.item].build(makeRng(seed), site, { h: r.h, s: r.s, b: r.b, seed });
      model.recolor(this.season);
      this.scene.add(model.root);
      this.ghost = { model, key, mats: [], copies: new Map() };
    }
    // (placing it may rebuild parts of it to suit the spot, a waterwheel's frame to the water: ghost those too)
    this.objects.place(this.ghost.model.root, r);
    // (and its moving parts show as they are now: a fire basket is unlit by day, or in the rain)
    this.ghost.model.animate?.(U.uTime.value, this.objects.kindled);
    this.ghostify(this.ghost);
    for (const { m, base } of this.ghost.mats) { m.color.copy(base); if (!ok) m.color.multiply(GHOST_BAD); }
  }
  /**
   * Make a ghost's parts a ghost's: no shadows, never picked, each material a copy it can tint (red where it can't
   * go). A material with no colour of its own (a shader's water) is left shared and untinted.
   */
  private ghostify(g: Ghost) {
    const own = new Set<THREE.Material>(g.copies.values());
    g.model.root.traverse((o) => {
      o.castShadow = false; o.raycast = () => {};
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshBasicMaterial;
      if (own.has(src) || !(src.color instanceof THREE.Color)) return;
      let c = g.copies.get(src);
      if (!c) {
        c = src.clone();
        c.onBeforeCompile = src.onBeforeCompile; c.customProgramCacheKey = src.customProgramCacheKey;
        c.defines = { ...c.defines, NO_SEE: '' }; // (never cut by the see-through hole: it's what's being placed)
        g.copies.set(src, c); g.mats.push({ m: c, base: c.color.clone() }); own.add(c);
      }
      mesh.material = c;
    });
  }

  private highlight(rec: Rec, color: THREE.Color) {
    if (ITEMS[rec.item].grid) { this.drawTiles(Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec), color); this.ring.visible = false; }
    else { this.drawTiles([], color); this.drawRing(new THREE.Vector3(rec.x, 0, rec.z), ITEMS[rec.item].radius * 0.7, color); }
  }

  private drawTiles(tiles: [number, number][], color: THREE.Color) { this.drawTileList(tiles.map(([x, z]) => [x, z, color])); }

  /** Tile highlights, each in its own colour. */
  private drawTileList(list: [number, number, THREE.Color][]) {
    this.tiles.forEach((m, i) => {
      const t = list[i];
      m.visible = !!t && this.world.inBounds(t[0], t[1]);
      if (!m.visible) return;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.copy(t[2]); mat.opacity = t[2] === INVALID ? 0.45 : t[2] === WATER ? 0.42 : 0.32;
      const inside = this.world.inBounds(t[0], t[1]);
      m.scale.setScalar(1);
      m.position.set(t[0] - HALF + 0.5, inside ? this.world.topY(t[0], t[1]) + this.world.hillRange(t[0], t[1], t[0], t[1])[1] + 0.01 : 0.01, t[1] - HALF + 0.5);
    });
  }

  /** Stretches of grid line (between two neighbouring corners), as thin bars over the ground beside them. */
  private drawEdges(list: [[number, number], [number, number], THREE.Color][]) {
    this.tiles.forEach((m, i) => {
      const e = list[i];
      m.visible = !!e;
      if (!e) return;
      const [[ax, az], [bx, bz], color] = e, mat = m.material as THREE.MeshBasicMaterial, along = ax !== bx;
      mat.color.copy(color); mat.opacity = color === INVALID ? 0.6 : 0.5;
      const tx = Math.min(ax, bx), tz = Math.min(az, bz), y = this.world.inBounds(tx, tz) ? this.world.topY(tx, tz) + this.world.hillRange(tx, tz, tx, tz)[1] + 0.02 : 0.02;
      m.scale.set(along ? 1 : 0.14, 1, along ? 0.14 : 1);
      m.position.set((ax + bx) / 2 - HALF, y, (az + bz) / 2 - HALF);
    });
  }

  /** A short note next to the cursor. */
  private showTip(text: string, note = false) {
    this.tip.classList.toggle('note', note); // (news, not a warning: no warning dot)
    this.tip.hidden = !text || !this.pointer;
    if (this.tip.hidden) return;
    this.tip.textContent = text;
    this.tip.style.transform = `translate(${this.pointer!.x + 16}px, ${this.pointer!.y + 18}px)`;
  }

  private drawRing(at: THREE.Vector3, r: number, color: THREE.Color) {
    const [tx, tz] = this.world.tileAt(at.x, at.z);
    const m = this.ring.material as THREE.MeshBasicMaterial;
    m.color.copy(color); m.opacity = color === INVALID ? 0.75 : 0.6;
    this.ring.visible = true;
    this.ring.scale.setScalar(r);
    this.ring.position.set(at.x, (this.world.inBounds(tx, tz) ? this.world.groundAt(at.x, at.z) : 0) + 0.02, at.z);
  }

  private hideOverlay() { this.tiles.forEach((m) => (m.visible = false)); this.ring.visible = false }
}
