import * as THREE from 'three';
import type { Model } from '../objects/build';
import { ITEMS } from '../objects/catalog';
import { connected, type Block } from '../objects/house/blocks';
import { STOREY_RISE } from '../objects/house/town';
import { sideAxes } from '../objects/house/site';
import type { CameraRig } from '../render/camera';
import { TUNE } from '../tune';
import type { Objects, Rec } from '../world/objects';
import { frameOf, toWorld, withBlocks } from './houseShape';
import { EDGES, el, gizmoHandle, LEFT_RIGHT, UP_DOWN } from './treeGizmo';

interface Drag { kind: 'h' | 'side'; side: number; rec: Rec; x0: number; y0: number; per: number; v: THREE.Vector2 }

/**
 * Handles on a selected house, on the block of it that was clicked (a house merged from several has one block
 * per house put down): a dashed box around that block, a handle on top that adds or takes away a storey, and one
 * on each side that pulls that side out or in a tile at a time (frontage and depth, 2 to 6; the far side stays
 * put). While a handle is held the house is shown as it would be; it only grows onto free, flat tiles (stopping at
 * the last that fits) and never comes apart in two. Letting go keeps the change as one undoable step (the seed
 * stays: the same house, resized).
 */
export class HouseGizmo {
  private svg = el('svg', { class: 'tree-gizmo' });
  private front = el('path', { class: 'edge' });
  private back = el('path', { class: 'edge back' });
  private hHandle = gizmoHandle(UP_DOWN, 'Drag up or down: more or fewer storeys');
  private sHandles = [0, 1, 2, 3].map((d) => gizmoHandle(LEFT_RIGHT, d % 2 ? 'Drag to widen or narrow the frontage' : 'Drag to deepen or shorten the house'));
  private label = document.createElement('div');
  private rec: Rec | null = null;
  private drag: Drag | null = null;
  /** The block the handles are on (the one clicked). */
  block = 0;
  /** While a handle is held: the house as it would be, and the plants it would sweep away. */
  candidate: { rec: Rec; clears: Rec[] } | null = null;

  constructor(private rig: CameraRig, canvas: HTMLElement, private objects: Objects,
    private commit: (from: Rec, to: Rec, clears: Rec[]) => void) {
    this.svg.append(this.back, this.front, this.hHandle, ...this.sHandles);
    this.label.className = 'tree-gizmo-label';
    this.label.hidden = true;
    canvas.insertAdjacentElement('afterend', this.svg);
    this.svg.insertAdjacentElement('afterend', this.label);
    this.svg.style.display = 'none';
    this.listen(this.hHandle, 'h', -1);
    this.sHandles.forEach((h, d) => this.listen(h, 'side', d));
  }

  get active() { return !!this.drag; }
  /** The house just clicked, and the block of it the click was on. */
  pick(rec: Rec, block: number) { if (!this.drag) { this.rec = rec; this.block = block; } }

  private listen(h: SVGGElement, kind: 'h' | 'side', side: number) {
    h.addEventListener('pointerdown', (e) => {
      const rec = this.rec;
      if (!rec || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      h.setPointerCapture(e.pointerId);
      // screen pixels per world unit up the house, and the screen step of one world unit out of that side
      const c = new THREE.Vector3(rec.x, this.objects.modelOf(rec.id)?.root.position.y ?? 0, rec.z), o = kind === 'side' ? sideAxes(rec.rot, side as 0 | 1 | 2 | 3).out : [1, 0];
      const a = this.rig.toScreen(c), up = this.rig.toScreen(c.clone().setY(c.y + 1)), out = this.rig.toScreen(c.clone().add(new THREE.Vector3(o[0], 0, o[1])));
      this.drag = { kind, side, rec, x0: e.clientX, y0: e.clientY, per: a.y - up.y, v: new THREE.Vector2(out.x - a.x, out.y - a.y) };
      this.candidate = { rec, clears: [] };
      h.classList.add('held');
    });
    h.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const sized = ITEMS[d.rec.item].sized!, f = frameOf(d.rec), b = f.bs[this.block] ?? f.bs[0];
      if (d.kind === 'h') {
        const rise = STOREY_RISE * TUNE.buildings.houseScale;
        const n = Math.max(sized.storeys[0], Math.min(sized.storeys[1], Math.round(b.h + (d.y0 - e.clientY) / d.per / rise)));
        this.candidate = n === b.h ? { rec: d.rec, clears: [] } : this.resized(d.rec, { ...b, h: n }) ?? { rec: d.rec, clears: [] };
        this.showLabel(`${n} storey${n > 1 ? 's' : ''}`, e.clientX, e.clientY);
      } else {
        // how far the pointer went out of (+) or into (−) that side, in tiles; the block's size that way
        const t = ((e.clientX - d.x0) * d.v.x + (e.clientY - d.y0) * d.v.y) / d.v.lengthSq(), across = d.side % 2 === 0;
        const n0 = across ? b.d : b.w, range = across ? sized.depth : sized.frontage, want = Math.max(range[0], Math.min(range[1], n0 + Math.round(t)));
        const sizeTo = (n: number): Block => {
          const k = n - n0;
          return d.side === 0 ? { ...b, d: n } : d.side === 2 ? { ...b, d: n, j: b.j - k } : d.side === 1 ? { ...b, w: n } : { ...b, w: n, i: b.i - k };
        };
        let best: { rec: Rec; clears: Rec[] } = { rec: d.rec, clears: [] }, got = n0;
        // tile by tile, up to the last that fits (and keeps the house in one piece)
        for (let n = n0 + Math.sign(want - n0); want !== n0; n += Math.sign(want - n0)) {
          const next = this.resized(d.rec, sizeTo(n));
          if (!next) break;
          best = next; got = n;
          if (n === want) break;
        }
        this.candidate = best;
        this.showLabel(`${across ? 'Depth' : sized.word ?? 'Frontage'} ${got} tile${got > 1 ? 's' : ''}${got !== want ? ' · no room' : ''}`, e.clientX, e.clientY);
      }
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      const d = this.drag, c = this.candidate;
      if (!d) return;
      this.drag = null; this.candidate = null;
      h.classList.remove('held');
      if (h.hasPointerCapture(e.pointerId)) h.releasePointerCapture(e.pointerId);
      this.label.hidden = true;
      if (cancel || !c || c.rec === d.rec) return;
      this.commit(d.rec, c.rec, c.clears);
    };
    h.addEventListener('pointerup', (e) => end(e, false));
    h.addEventListener('pointercancel', (e) => end(e, true));
  }

  /** The handled block's storeys, frontage and depth, with the ranges its item allows. */
  size(rec: Rec) {
    const f = frameOf(rec), b = f.bs[this.rec?.id === rec.id ? this.block : 0] ?? f.bs[0], sized = ITEMS[rec.item].sized!;
    return { h: b.h, w: b.w, d: b.d, storeys: sized.storeys, frontage: sized.frontage, depth: sized.depth, word: sized.word };
  }

  /**
   * Show the house with its handled block's storeys (h), frontage (w) or depth (d) set to `want`, as far as it fits
   * (frontage and depth grow tile by tile on the far side and stop at the last that fits). Returns the size it got.
   */
  previewSize(rec: Rec, kind: 'h' | 'w' | 'd', want: number) {
    if (this.drag) return null;
    if (this.rec?.id !== rec.id) { this.rec = rec; this.block = 0; }
    const sized = ITEMS[rec.item].sized!, f = frameOf(rec), b = f.bs[this.block] ?? f.bs[0];
    if (kind === 'h') {
      const n = Math.max(sized.storeys[0], Math.min(sized.storeys[1], want));
      const next = n === b.h ? null : this.resized(rec, { ...b, h: n });
      this.candidate = next ?? null;
      return next ? n : b.h;
    }
    const n0 = kind === 'w' ? b.w : b.d, range = kind === 'w' ? sized.frontage : sized.depth, target = Math.max(range[0], Math.min(range[1], want));
    let best: { rec: Rec; clears: Rec[] } | null = null, got = n0;
    for (let n = n0 + Math.sign(target - n0); target !== n0; n += Math.sign(target - n0)) {
      const next = this.resized(rec, kind === 'w' ? { ...b, w: n } : { ...b, d: n });
      if (!next) break;
      best = next; got = n;
      if (n === target) break;
    }
    this.candidate = best;
    return got;
  }
  /** Keep the previewed size as one undoable step (or drop a preview that changes nothing). */
  commitPreview() {
    const c = this.candidate, from = this.rec;
    this.candidate = null;
    if (c && from && c.rec !== from) this.commit(from, c.rec, c.clears);
  }

  /** The house `r` with its handled block made `b`, where it fits and stays in one piece. */
  private resized(r: Rec, b: Block) {
    const f = frameOf(r), blocks = f.bs.map((o, k) => (k === this.block ? b : o));
    if (!connected(blocks)) return null;
    const next = withBlocks(r, f, blocks), c = this.objects.check(r.item, next.x, next.z, r.rot, r.id, next);
    return c.ok ? { rec: next, clears: c.clears } : null;
  }

  /** Let go of a held handle without keeping the change (Escape). */
  cancel() {
    if (!this.drag) return;
    this.drag = null; this.candidate = null;
    this.label.hidden = true;
    for (const h of [this.hHandle, ...this.sHandles]) h.classList.remove('held');
  }

  private showLabel(text: string, x: number, y: number) {
    this.label.textContent = text;
    this.label.hidden = false;
    this.label.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y - 30)}px)`;
  }

  /** Each frame: the house to show handles on (or none) and the model it is drawn from (the resized one while held). */
  update(rec: Rec | null, model: Model | undefined) {
    if (!this.drag) { if (rec?.id !== this.rec?.id) this.block = 0; this.rec = rec; }
    const r = this.candidate?.rec ?? this.rec;
    if (!r || !model?.box) { this.svg.style.display = 'none'; return; }
    this.svg.style.display = '';
    const f = frameOf(r), b = f.bs[this.block] ?? f.bs[0], cam = this.rig.camera, y0 = model.root.position.y, y1 = y0 + model.box.max.y;
    const view = new THREE.Vector3(); cam.getWorldDirection(view);
    // the block's corners: k bit 1 along its frontage, bit 4 toward its front, bit 2 up
    const corners = Array.from({ length: 8 }, (_, k) => {
      const [x, z] = toWorld(f, b.i + (k & 1 ? b.w : 0), b.j + (k & 4 ? b.d : 0));
      return new THREE.Vector3(x, k & 2 ? y1 : y0, z);
    });
    let far = 0;
    corners.forEach((c, k) => { if (c.dot(view) > corners[far].dot(view)) far = k; });
    const pts = corners.map((c) => this.rig.toScreen(c));
    let front = '', back = '';
    for (const [a, q] of EDGES) {
      const seg = `M${pts[a].x.toFixed(1)} ${pts[a].y.toFixed(1)}L${pts[q].x.toFixed(1)} ${pts[q].y.toFixed(1)}`;
      if (a === far || q === far) back += seg; else front += seg;
    }
    this.front.setAttribute('d', front);
    this.back.setAttribute('d', back);
    // storeys over the block's middle; a handle at the middle of each side, a third of the way up
    const [mx, mz] = toWorld(f, b.i + b.w / 2, b.j + b.d / 2), top = this.rig.toScreen(new THREE.Vector3(mx, y1, mz));
    this.hHandle.setAttribute('transform', `translate(${top.x.toFixed(1)} ${(top.y - 16).toFixed(1)})`);
    const y = y0 + (y1 - y0) * 0.35, mid = this.rig.toScreen(new THREE.Vector3(mx, y, mz));
    const at = [[b.i + b.w / 2, b.j + b.d], [b.i + b.w, b.j + b.d / 2], [b.i + b.w / 2, b.j], [b.i, b.j + b.d / 2]];
    // (no handle for a measure the item doesn't let the player set)
    const sized = ITEMS[r.item].sized!, fixed = (v: readonly [number, number]) => v[0] === v[1];
    this.hHandle.style.display = fixed(sized.storeys) ? 'none' : '';
    this.sHandles.forEach((h, d) => {
      h.style.display = fixed(d % 2 ? sized.frontage : sized.depth) ? 'none' : '';
      const [x, z] = toWorld(f, at[d][0], at[d][1]), p = this.rig.toScreen(new THREE.Vector3(x, y, z));
      const dx = p.x - mid.x, dy = p.y - mid.y, l = Math.hypot(dx, dy) || 1;
      h.setAttribute('transform', `translate(${(p.x + dx / l * 16).toFixed(1)} ${(p.y + dy / l * 16).toFixed(1)})`);
    });
  }
}
