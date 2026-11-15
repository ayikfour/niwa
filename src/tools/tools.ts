import * as THREE from 'three';
import type { Model } from '../objects/build';
import { ITEMS, type ItemId } from '../objects/catalog';
import type { CameraRig } from '../render/camera';
import { makeRng } from '../render/shared';
import { Editor } from '../world/edit';
import { GridStroke } from './gridStroke';
import { newSeed, Objects, type Rec } from '../world/objects';
import type { Season } from '../world/seasons';
import { dirIndex, HALF, LH, MAX_LEVEL, MIN_LEVEL, N, World, type Snap } from '../world/world';
import type { History } from './history';

export type WorldTool = 'dirtPath' | 'stonePath' | 'fence' | 'water' | 'raise' | 'lower' | 'hill' | 'valley' | 'flatten';
/** null = the default hand: click to select, drag an object to move it, drag the ground to pan. */
export type ToolId = ItemId | WorldTool | 'delete' | null;
export const WORLD_TOOLS: { id: WorldTool; label: string; category: 'Paths' | 'Water & land'; hint: string }[] = [
  { id: 'dirtPath', label: 'Dirt path', category: 'Paths', hint: 'Drag: lay path · runs stay straight until you turn · Shift: force straight · over water: bridge' },
  { id: 'stonePath', label: 'Stone path', category: 'Paths', hint: 'Drag: lay path · runs stay straight until you turn · Shift: force straight · over water: bridge' },
  { id: 'fence', label: 'Fence', category: 'Paths', hint: 'Drag across tiles: posts, joined by rails · Shift: force straight' },
  { id: 'water', label: 'Water', category: 'Water & land', hint: 'Click or drag: paint water · it runs downhill and pours over drops · [ ]: width' },
  { id: 'raise', label: 'Raise', category: 'Water & land', hint: 'Click or drag: raise the ground one step' },
  { id: 'lower', label: 'Lower', category: 'Water & land', hint: 'Click or drag: dig the ground down one step (down to 2 below the meadow)' },
  { id: 'hill', label: 'Hill', category: 'Water & land', hint: 'Hold: the ground rises under the brush, the longer the higher · [ ]: brush size' },
  { id: 'valley', label: 'Valley', category: 'Water & land', hint: 'Hold: the ground sinks under the brush, the longer the deeper · [ ]: brush size' },
  { id: 'flatten', label: 'Flatten', category: 'Water & land', hint: 'Hold and drag: smooth hills and valleys back to flat ground · makes room for buildings · [ ]: brush size' },
];
/** Hill, valley and flatten: soft round brushes that keep working while held. */
const SCULPT = (t: ToolId): t is 'hill' | 'valley' | 'flatten' => t === 'hill' || t === 'valley' || t === 'flatten';
/** Sculpt brush radii (world units) per size step, and how fast hills grow at the brush centre (units / s). */
export const SCULPT_R = [1, 1.6, 2.4, 3.4];
const SCULPT_SPEED = 0.9, FLATTEN_RATE = 6;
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

interface Spot { item: ItemId; x: number; z: number; rot: number }
interface Grab { rec: Rec; offX: number; offZ: number; sx: number; sy: number; moving: boolean; rot: number }

/**
 * Hand (select / move), placement, brush and delete tools. The ghost under the cursor is the exact
 * variant you'll get and turns red where it can't go. Every action is one undo step.
 */
export class Tools {
  tool: ToolId = null;
  rot = 0;
  brush = 0;
  selected: Rec | null = null;
  onChange?: () => void;

  private seed = newSeed();
  private pointer: { x: number; y: number } | null = null;
  private down = false;
  private stroke: { add: Rec[]; remove: Rec[] } | null = null;
  private lastDab: THREE.Vector2 | null = null;
  private grab: Grab | null = null;
  /** A land edit in progress: the land before it, plants it swept away, and per-tool state. */
  private wstroke: { before: Snap; removed: Rec[]; grid: GridStroke; prev?: [number, number]; target?: number; y0?: number; t?: number } | null = null;
  /** Hills changed mid-stroke: cheap in-place update (the full land rebuild waits for the stroke to end). */
  onHeights?: (area: readonly [number, number, number, number]) => void;
  /** A hill / valley / flatten stroke ended (no full land rebuild: levels, water and surfaces can't have changed). */
  onSculptEnd?: () => void;
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private shift = false;
  private readonly editor: Editor;
  /** Called whenever the land changes (terrain, water, paths, fences need rebuilding). */
  onWorld?: () => void;
  private ghost: { model: Model; key: string; mats: { m: THREE.MeshBasicMaterial; base: THREE.Color }[] } | null = null;
  private season: Season;

  private readonly overlay = new THREE.Group();
  private readonly tip: HTMLDivElement;
  private readonly tiles: THREE.Mesh[] = [];
  private readonly ring: THREE.Mesh;
  private readonly ray = new THREE.Raycaster();

  constructor(
    private scene: THREE.Scene, private world: World,
    private objects: Objects, private history: History, private rig: CameraRig, private el: HTMLElement, season: Season,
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
    this.hideOverlay();

    // Registered before the camera's listeners, so a press on an object can claim the drag.
    el.addEventListener('pointermove', (e) => { this.pointer = { x: e.clientX, y: e.clientY }; this.shift = e.shiftKey; });
    el.addEventListener('pointerleave', () => { if (!this.down && !this.grab) this.pointer = null; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      this.pointer = { x: e.clientX, y: e.clientY };
      if (e.button === 2) { this.deleteOnce(); return; }
      if (e.button !== 0) return;
      if (!this.tool) { this.press(e); return; }
      el.setPointerCapture(e.pointerId);
      this.down = true;
      this.begin();
    });
    const up = () => {
      if (this.grab) this.release();
      if (this.down) { this.down = false; this.end(); }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** Left-drag pans the camera only with the hand tool, and not while holding an object. */
  get panning() { return this.tool === null && !this.grab; }
  /** A land stroke (water, paths, fences, raise / lower, a hill brush, erase) is being dragged. */
  get stroking() { return this.down && this.wstroke !== null; }

  setTool(t: ToolId) {
    if (this.down) { this.down = false; this.end(); }
    if (this.grab) this.release(true);
    this.tool = this.tool === t ? null : t;
    if (this.tool) this.selected = null;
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
    if (k === 'r') { if (!this.tool && this.selected) this.rotateSelected(); else { this.rot = (this.rot + 1) % 4; this.onChange?.(); } return true; }
    if (k === 'x') { this.setTool('delete'); return true; }
    if ((k === 'delete' || k === 'backspace') && this.selected) { this.deleteSelected(); return true; }
    if (k === 'escape') {
      if (this.grab) this.release(true);
      else if (this.tool) this.setTool(null);
      else if (this.selected) { this.selected = null; this.onChange?.(); }
      return true;
    }
    if (k === '[' || k === ']') { this.brush = Math.max(0, Math.min(BRUSH.length - 1, this.brush + (k === ']' ? 1 : -1))); this.onChange?.(); return true; }
    return false;
  }

  // ---------- per frame ----------
  update() {
    const t = this.tool, hit = this.pointer ? this.groundHit() : null;
    if (!t) { this.updateHand(hit); return; }
    if (!hit) { this.clearPreview(); return; }

    if (t === 'delete') {
      this.showGhost(null);
      const target = this.objects.pick(this.ray, hit);
      if (target && this.down && this.stroke) { this.objects.remove(target.id); this.stroke.remove.push(target); this.hideOverlay(); return; }
      if (target) { this.highlight(target, INVALID); return; }
      // no object: a land feature (fence, bridge, path, water)
      const kind = this.editor.erase(hit.x, hit.z, true);
      if (kind && this.down && this.wstroke) { this.editor.erase(hit.x, hit.z); this.onWorld?.(); }
      this.hideOverlay();
      if (kind) this.drawTiles([this.world.tileAt(hit.x, hit.z) as [number, number]], INVALID);
      return;
    }
    if (isWorldTool(t)) { this.updateWorld(t, hit); return; }

    const def = ITEMS[t];
    if (def.grid) {
      const [tx, tz] = this.world.tileAt(hit.x, hit.z), [x, z] = Objects.snap(t, tx, tz, this.rot);
      this.preview({ item: t, x, z, rot: this.rot }, this.seed);
      return;
    }

    // scatter: single placement or brush
    const r = BRUSH[this.brush];
    if (this.down && this.stroke && this.lastDab && this.lastDab.distanceTo(new THREE.Vector2(hit.x, hit.z)) > this.spacing()) this.dab(hit.x, hit.z);
    if (r === 0) this.preview({ item: t, x: hit.x, z: hit.z, rot: this.rot }, this.seed);
    else { this.showGhost(null); this.drawTiles([], VALID); this.drawRing(hit, r, VALID); }
  }

  /** Ghost + footprint for a spot; hides the plants a building there would sweep away. Returns validity. */
  private preview(s: Spot, seed: number, ignore = 0) {
    const c = this.objects.check(s.item, s.x, s.z, s.rot, ignore);
    this.showGhost(s, seed, c.ok);
    const hide = c.ok ? c.clears.map((r) => r.id) : [];
    if (ignore) hide.push(ignore);
    this.objects.setHidden(hide);
    if (ITEMS[s.item].grid) { this.drawTiles(Objects.footprint(s.item, s.x, s.z, s.rot), c.ok ? VALID : INVALID); this.ring.visible = false; }
    else { this.drawTiles([], VALID); this.drawRing(new THREE.Vector3(s.x, 0, s.z), ITEMS[s.item].radius * 0.7, c.ok ? VALID : INVALID); }
    return c;
  }

  // ---------- land tools ----------
  private updateWorld(t: WorldTool, hit: THREE.Vector3) {
    this.showGhost(null);
    this.objects.setHidden([]);
    this.hideOverlay();
    if (SCULPT(t)) { this.updateSculpt(t, hit); return; }
    if (this.down && this.wstroke) this.strokeWorld(t, hit);
    const [tx, tz] = this.wstroke?.grid.tile ?? this.world.tileAt(hit.x, hit.z);
    const W = this.world;
    if (t === 'water') {
      // the brush footprint: blue where water goes, red on buildings
      this.drawTileList(this.editor.brushTiles(tx, tz, this.brush).map(([x, z]) => [x, z, this.objects.blocksLand(x, z) ? INVALID : WATER]));
      return;
    }
    const ok = W.inBounds(tx, tz) && !this.objects.blocksLand(tx, tz) && !(t === 'fence' && W.isWater(tx, tz));
    this.drawTiles([[tx, tz]], ok ? VALID : INVALID);
  }

  /** Hill / valley / flatten: keep working on the ground under the brush for as long as the button is held. */
  private updateSculpt(t: 'hill' | 'valley' | 'flatten', hit: THREE.Vector3) {
    const r = SCULPT_R[this.brush], w = this.wstroke;
    if (this.down && w && w.t !== undefined) {
      const now = performance.now(), dt = Math.min(0.05, (now - w.t) / 1000);
      w.t = now;
      const E = this.editor;
      const changed = t === 'flatten' ? E.flatten(hit.x, hit.z, r, FLATTEN_RATE * dt) : E.sculpt(hit.x, hit.z, r, (t === 'hill' ? 1 : -1) * SCULPT_SPEED * dt);
      if (changed) this.onHeights?.(E.dirty);
    }
    this.drawRing(hit, r, VALID);
  }

  private beginWorld(t: WorldTool, hit: THREE.Vector3) {
    if (SCULPT(t)) {
      // the brush keeps aiming at the ground height where the stroke starts, so it doesn't ride up a growing hill
      this.wstroke = { before: this.world.snapshot(), removed: [], grid: new GridStroke(false), y0: this.world.heightAt(hit.x, hit.z), t: performance.now() };
      return;
    }
    const [tx, tz] = this.world.tileAt(hit.x, hit.z), before = this.world.snapshot();
    // paths and fences lock onto straight runs; water and terrain follow the trail freely
    this.wstroke = { before, removed: [], grid: new GridStroke(t === 'dirtPath' || t === 'stonePath' || t === 'fence') };
    if (t === 'raise' || t === 'lower') this.wstroke.target = this.world.level(tx, tz) + (t === 'raise' ? 1 : -1);
    this.strokeWorld(t, hit);
  }

  /** Apply the current land tool to every tile the cursor's trail entered since last frame. */
  private strokeWorld(t: WorldTool, hit: THREE.Vector3) {
    const w = this.wstroke!, E = this.editor;
    let changed = false;
    const sweep = (r: Rec[] | null) => { if (r) { changed = true; w.removed.push(...r); } };
    {
      for (const { x, z, axis } of w.grid.feed(hit.x, hit.z, this.shift)) {
        if (t === 'water') {
          // the drag direction is remembered on both tiles of the step: it settles flat-ground ties
          const hint = w.prev ? dirIndex(x - w.prev[0], z - w.prev[1]) : -1;
          if (w.prev && hint >= 0) E.water(w.prev[0], w.prev[1], hint);
          sweep(E.paint(x, z, this.brush, hint));
          w.prev = [x, z];
        }
        else if (t === 'dirtPath' || t === 'stonePath') sweep(E.path(x, z, t === 'stonePath', axis));
        else if (t === 'fence') sweep(E.fence(x, z));
        else {
          const lv = this.world.level(x, z), target = w.target!;
          if (((t === 'raise' && lv < target) || (t === 'lower' && lv > target)) && E.setLevel(x, z, target)) changed = true;
        }
      }
    }
    if (changed) { this.objects.reposition(); this.onWorld?.(); }
  }

  private endWorld() {
    const w = this.wstroke!;
    this.wstroke = null;
    this.showTip('');
    const after = this.world.snapshot();
    if (World.same(w.before, after) && !w.removed.length) return;
    // a sculpt stroke already moved ground, grass and objects in place; only the leftovers need finishing
    if (w.y0 !== undefined) this.onSculptEnd?.();
    this.history.record({ add: [], remove: w.removed, world: { before: w.before, after } });
  }

  private clearPreview() { this.hideOverlay(); this.showGhost(null); this.objects.setHidden([]); }

  // ---------- hand: select & move ----------
  private press(e: PointerEvent) {
    const hit = this.groundHit(), target = this.objects.pick(this.ray, hit);
    if (!target) { if (this.selected) { this.selected = null; this.onChange?.(); } return; } // the camera pans
    this.selected = target;
    const at = hit ?? new THREE.Vector3(target.x, 0, target.z);
    this.grab = { rec: target, offX: target.x - at.x, offZ: target.z - at.z, sx: e.clientX, sy: e.clientY, moving: false, rot: target.rot };
    this.el.setPointerCapture(e.pointerId);
    this.onChange?.();
  }

  private grabSpot(g: Grab, hit: THREE.Vector3): Spot {
    const item = g.rec.item;
    let x = hit.x + g.offX, z = hit.z + g.offZ;
    if (ITEMS[item].grid) [x, z] = Objects.snapCenter(item, x, z, g.rot);
    return { item, x, z, rot: g.rot };
  }

  private updateHand(hit: THREE.Vector3 | null) {
    const g = this.grab;
    if (g && this.pointer && !g.moving && Math.hypot(this.pointer.x - g.sx, this.pointer.y - g.sy) > DRAG_PX) g.moving = true;
    if (g?.moving && hit) { this.preview(this.grabSpot(g, hit), g.rec.seed, g.rec.id); this.el.classList.add('grabbing'); return; }
    this.showGhost(null);
    this.objects.setHidden([]);
    this.el.classList.remove('grabbing');
    // selection outline, else a soft hint on whatever the cursor is over
    const hover = !this.selected && hit ? this.objects.pick(this.ray, hit) : null;
    this.el.classList.toggle('over-object', !!hover);
    if (this.selected) this.highlight(this.selected, SELECT);
    else if (hover) this.highlight(hover, VALID);
    else this.hideOverlay();
  }

  /** Drop a held object: commit the move if the spot is valid, otherwise it snaps back. */
  private release(cancel = false) {
    const g = this.grab!;
    this.grab = null;
    const hit = this.groundHit();
    if (!cancel && g.moving && hit) {
      const s = this.grabSpot(g, hit);
      const c = this.objects.check(s.item, s.x, s.z, s.rot, g.rec.id);
      if (c.ok && (s.x !== g.rec.x || s.z !== g.rec.z || s.rot !== g.rec.rot)) {
        const moved: Rec = { ...g.rec, x: s.x, z: s.z, rot: s.rot };
        this.history.do({ add: [moved], remove: [g.rec, ...c.clears] });
        this.selected = moved;
      }
    }
    this.objects.setHidden([]);
    this.showGhost(null);
    this.onChange?.();
  }

  private rotateSelected() {
    const r = this.selected!;
    if (!ITEMS[r.item].rotates) return;
    if (this.grab) { this.grab.rot = (this.grab.rot + 1) % 4; return; }
    // Turn in place; a building that no longer fits after turning tries its other orientations.
    for (let k = 1; k < 4; k++) {
      const rot = (r.rot + k) % 4;
      let [x, z] = [r.x, r.z];
      if (ITEMS[r.item].grid) [x, z] = Objects.snapCenter(r.item, x, z, rot);
      const c = this.objects.check(r.item, x, z, rot, r.id);
      if (!c.ok) continue;
      const turned: Rec = { ...r, x, z, rot };
      this.history.do({ add: [turned], remove: [r, ...c.clears] });
      this.selected = turned;
      this.onChange?.();
      return;
    }
  }

  private deleteSelected() {
    this.history.do({ add: [], remove: [this.selected!] });
    this.selected = null;
    this.onChange?.();
  }

  /** After undo/redo the selected record may be gone or replaced. */
  private validateSelection() {
    if (this.selected && !this.objects.has(this.selected.id)) { this.selected = null; this.onChange?.(); }
    else if (this.selected) this.selected = this.objects.get(this.selected.id) ?? null;
  }

  // ---------- place / paint / delete ----------
  private begin() {
    const t = this.tool, hit = this.groundHit();
    if (!t || !hit) return;
    if (t === 'delete') { this.stroke = { add: [], remove: [] }; this.wstroke = { before: this.world.snapshot(), removed: [], grid: new GridStroke(false) }; return; }
    if (isWorldTool(t)) { this.beginWorld(t, hit); return; }
    const def = ITEMS[t];
    if (def.grid) {
      const [tx, tz] = this.world.tileAt(hit.x, hit.z), [x, z] = Objects.snap(t, tx, tz, this.rot);
      const c = this.objects.check(t, x, z, this.rot);
      if (!c.ok) return;
      this.history.do({ add: [this.objects.rec(t, x, z, this.rot, this.seed)], remove: c.clears });
      this.seed = newSeed();
      return;
    }
    this.stroke = { add: [], remove: [] };
    this.dab(hit.x, hit.z);
  }

  private end() {
    if (this.wstroke) {
      const w = this.wstroke;
      if (this.stroke) { w.removed.push(...this.stroke.remove); this.stroke = null; } // delete stroke: objects + land in one step
      this.endWorld();
    }
    if (this.stroke) this.history.record(this.stroke);
    this.stroke = null; this.lastDab = null;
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
    if (this.grab) return;
    const hit = this.groundHit(), target = this.objects.pick(this.ray, hit);
    if (!target) {
      if (!hit) return;
      const before = this.world.snapshot();
      if (this.editor.erase(hit.x, hit.z)) { this.history.record({ add: [], remove: [], world: { before, after: this.world.snapshot() } }); this.onWorld?.(); }
      return;
    }
    this.history.do({ add: [], remove: [target] });
    if (this.selected?.id === target.id) { this.selected = null; this.onChange?.(); }
  }

  // ---------- picking & preview ----------
  /** Ground point under the cursor (nudged into the tile whose top or side was hit). Also aims this.ray. */
  private groundHit() {
    if (!this.pointer) return null;
    this.rig.ray(this.pointer.x, this.pointer.y, this.ray);
    // Land tools aim at whole tiles by their ground level, ignoring river beds; mid-stroke they aim at
    // the land as it was when the drag began, so the cursor can't jump as the ground changes under it.
    if (SCULPT(this.tool)) {
      // mid-stroke, aim at the height the stroke began at, so the cursor doesn't ride up the growing hill
      const y0 = this.wstroke?.y0;
      if (y0 !== undefined) { this.plane.constant = -y0; return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3()); }
    } else if (isWorldTool(this.tool)) return this.fieldHit(this.wstroke?.before.h ?? this.world.h);
    const { origin: o, direction: d } = this.ray.ray, h = this.world.rayHit(o.x, o.y, o.z, d.x, d.y, d.z);
    return h ? new THREE.Vector3(h[0], h[1] - 0.02, h[2]) : null;
  }

  /** March the cursor ray over a heightfield of tile levels; the first tile it dips into (top or side). */
  private fieldHit(h: Int8Array) {
    const { origin: o, direction: d } = this.ray.ray;
    if (d.y >= -1e-4) return null;
    const t0 = (MAX_LEVEL * LH + 0.01 - o.y) / d.y, t1 = (MIN_LEVEL * LH - 0.01 - o.y) / d.y;
    const n = Math.ceil((t1 - t0) / 0.03);
    for (let i = 0; i <= n; i++) {
      const t = t0 + (t1 - t0) * i / n, x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      const tx = Math.floor(x + HALF), tz = Math.floor(z + HALF);
      if (tx < 0 || tz < 0 || tx >= N || tz >= N) continue;
      const top = h[tz * N + tx] * LH;
      if (y <= top) return new THREE.Vector3(x, top, z);
    }
    return null;
  }



  /**
   * The ghost is a solid copy of the exact variant (a see-through ghost let the void show through
   * wherever it overlapped the sky). Invalid spots tint it red.
   */
  private showGhost(r: Spot | null, seed = this.seed, ok = true) {
    const key = r ? `${r.item}:${seed}:${ITEMS[r.item].rotates ? r.rot : 0}` : '';
    if (this.ghost && this.ghost.key !== key) {
      this.scene.remove(this.ghost.model.root);
      this.ghost.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
      this.ghost.mats.forEach(({ m }) => m.dispose());
      this.ghost = null;
    }
    if (!r) return;
    if (!this.ghost) {
      const model = ITEMS[r.item].build(makeRng(seed));
      model.recolor(this.season);
      const mats: { m: THREE.MeshBasicMaterial; base: THREE.Color }[] = [], copies = new Map<THREE.Material, THREE.MeshBasicMaterial>();
      model.root.traverse((o) => {
        o.castShadow = false; o.raycast = () => {};
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as THREE.MeshBasicMaterial;
        let c = copies.get(src);
        if (!c) {
          c = src.clone();
          c.onBeforeCompile = src.onBeforeCompile; c.customProgramCacheKey = src.customProgramCacheKey;
          copies.set(src, c); mats.push({ m: c, base: c.color.clone() });
        }
        mesh.material = c;
      });
      this.scene.add(model.root);
      this.ghost = { model, key, mats };
    }
    for (const { m, base } of this.ghost.mats) { m.color.copy(base); if (!ok) m.color.multiply(GHOST_BAD); }
    this.objects.place(this.ghost.model.root, r);
  }

  private highlight(rec: Rec, color: THREE.Color) {
    if (ITEMS[rec.item].grid) { this.drawTiles(Objects.footprint(rec.item, rec.x, rec.z, rec.rot), color); this.ring.visible = false; }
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
      m.position.set(t[0] - HALF + 0.5, inside ? this.world.topY(t[0], t[1]) + this.world.hillRange(t[0], t[1], t[0], t[1])[1] + 0.01 : 0.01, t[1] - HALF + 0.5);
    });
  }

  /** A short note next to the cursor. */
  private showTip(text: string) {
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
    this.ring.position.set(at.x, (this.world.inBounds(tx, tz) ? this.world.heightAt(at.x, at.z) : 0) + 0.02, at.z);
  }

  private hideOverlay() { this.tiles.forEach((m) => (m.visible = false)); this.ring.visible = false }
}
