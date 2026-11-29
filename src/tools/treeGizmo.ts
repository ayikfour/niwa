import * as THREE from 'three';
import type { Model } from '../objects/build';
import { SHAPE_RANGE, type Shape } from '../objects/sakura';
import type { CameraRig } from '../render/camera';
import type { Rec } from '../world/objects';

const NS = 'http://www.w3.org/2000/svg';
export const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};
/** Box corners by bit: x (1), y (2), z (4); the 12 edges between them. */
export const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
/** A round handle with arrows on it, and a larger invisible ring to catch the pointer. */
export function gizmoHandle(arrows: string, title: string) {
  const g = el('g', { class: 'handle' });
  const t = el('title'); t.textContent = title;
  g.append(t, el('circle', { r: 11, class: 'hit' }), el('circle', { r: 8 }), el('path', { d: arrows }));
  return g;
}
export const UP_DOWN = 'M0 -6 L-4 -1 L4 -1 Z M0 6 L-4 1 L4 1 Z', LEFT_RIGHT = 'M-6 0 L-1 -4 L-1 4 Z M6 0 L1 -4 L1 4 Z';
const clamp = (v: number, k: 'h' | 's') => Math.min(SHAPE_RANGE[k][1], Math.max(SHAPE_RANGE[k][0], v));

interface Drag { kind: 'h' | 's'; side: number; id: number; x0: number; y0: number; h0: number; s0: number; h: number; s: number; per: number; base: number }

/**
 * Handles on a selected grown tree, drawn over the scene: a dashed box around the tree as it grew, a handle on
 * top that drags its height up and down, and one on each side of the crown that drags its spread in and out.
 * The tree stretches live while a handle is held (the same tree, taller or wider: it doesn't regrow); letting
 * go keeps the change as one undoable step. A double-click on a handle gives that measure back to the tree.
 */
export class TreeGizmo {
  private svg = el('svg', { class: 'tree-gizmo' });
  private front = el('path', { class: 'edge' });
  private back = el('path', { class: 'edge back' });
  private hHandle = gizmoHandle(UP_DOWN, 'Drag to change the height · double-click: as it grows');
  private sHandles = [-1, 1].map(() => gizmoHandle(LEFT_RIGHT, 'Drag to change the spread · double-click: as it grows'));
  private label = document.createElement('div');
  private rec: Rec | null = null;
  private drag: Drag | null = null;
  private center = new THREE.Vector3();
  private right = new THREE.Vector3();

  constructor(private rig: CameraRig, canvas: HTMLElement, private modelOf: (id: number) => Model | undefined,
    private commit: (rec: Rec, shape: Shape) => void) {
    this.svg.append(this.back, this.front, this.hHandle, ...this.sHandles);
    this.label.className = 'tree-gizmo-label';
    this.label.hidden = true;
    // just over the scene, under the panels
    canvas.insertAdjacentElement('afterend', this.svg);
    this.svg.insertAdjacentElement('afterend', this.label);
    this.svg.style.display = 'none';
    this.listen(this.hHandle, 'h', 0);
    this.sHandles.forEach((h, k) => this.listen(h, 's', k ? 1 : -1));
  }

  /** Is a handle being dragged (the hand tool leaves the pointer alone meanwhile)? */
  get active() { return !!this.drag; }

  private listen(h: SVGGElement, kind: 'h' | 's', side: number) {
    h.addEventListener('pointerdown', (e) => {
      const rec = this.rec, model = rec && this.modelOf(rec.id);
      if (!rec || !model?.box || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const box = model.box, root = model.root.position;
      // screen pixels per world unit, up the tree and out across it (the camera is orthographic: the same everywhere)
      const a = this.rig.toScreen(root), up = this.rig.toScreen(root.clone().setY(root.y + 1)), out = this.rig.toScreen(root.clone().addScaledVector(this.right, 1));
      const per = kind === 'h' ? a.y - up.y : out.x - a.x;
      const size = kind === 'h' ? box.max.y : this.halfAcross(box);
      this.drag = { kind, side, id: rec.id, x0: e.clientX, y0: e.clientY, h0: rec.h ?? 1, s0: rec.s ?? 1, h: rec.h ?? 1, s: rec.s ?? 1, per, base: size };
      h.classList.add('held');
    });
    h.addEventListener('pointermove', (e) => {
      const d = this.drag, model = d && this.modelOf(d.id);
      if (!d || !model?.reshape) return;
      if (d.kind === 'h') d.h = clamp(d.h0 * Math.max(0.1, d.base + (d.y0 - e.clientY) / d.per) / d.base, 'h');
      else d.s = clamp(d.s0 * Math.max(0.1, d.base + d.side * (e.clientX - d.x0) / d.per) / d.base, 's');
      model.reshape({ h: d.h, s: d.s });
      this.showLabel(d.kind === 'h' ? `Height ${Math.round(d.h * 100)}%` : `Spread ${Math.round(d.s * 100)}%`, e.clientX, e.clientY);
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      h.classList.remove('held');
      if (h.hasPointerCapture(e.pointerId)) h.releasePointerCapture(e.pointerId);
      this.label.hidden = true;
      const rec = this.rec, changed = d.h !== d.h0 || d.s !== d.s0;
      if (cancel || !rec || rec.id !== d.id || !changed) { this.modelOf(d.id)?.reshape?.({ h: d.h0, s: d.s0 }); return; }
      this.commit(rec, { h: d.kind === 'h' ? d.h : rec.h, s: d.kind === 's' ? d.s : rec.s });
    };
    h.addEventListener('pointerup', (e) => end(e, false));
    h.addEventListener('pointercancel', (e) => end(e, true));
    h.addEventListener('dblclick', (e) => {
      const rec = this.rec;
      if (!rec) return;
      e.stopPropagation();
      if (kind === 'h' && rec.h !== undefined) this.commit(rec, { h: undefined, s: rec.s });
      if (kind === 's' && rec.s !== undefined) this.commit(rec, { h: rec.h, s: undefined });
    });
  }

  /** Stretch the tree live without keeping it (a slider being dragged). */
  preview(rec: Rec, shape: Shape) { this.modelOf(rec.id)?.reshape?.({ h: shape.h ?? 1, s: shape.s ?? 1 }); }
  /** Keep a new height and spread as one undoable step. */
  commitShape(rec: Rec, shape: Shape) {
    if ((shape.h ?? 1) === (rec.h ?? 1) && (shape.s ?? 1) === (rec.s ?? 1)) return;
    this.commit(rec, shape);
  }

  /** Let go of a held handle without keeping the change (Escape). */
  cancel() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.label.hidden = true;
    for (const h of [this.hHandle, ...this.sHandles]) h.classList.remove('held');
    this.modelOf(d.id)?.reshape?.({ h: d.h0, s: d.s0 });
  }

  private showLabel(text: string, x: number, y: number) {
    this.label.textContent = text;
    this.label.hidden = false;
    this.label.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y - 30)}px)`;
  }

  /**
   * The box is square to the world (it reads as a box), sized so its outline on screen just wraps the round crown:
   * half its side, and how far its corners reach across the screen (where the spread handles sit).
   */
  private side(b: THREE.Box3) { return Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 * 0.8; }
  private halfAcross(b: THREE.Box3) { return this.side(b) * (Math.abs(this.right.x) + Math.abs(this.right.z)); }

  /** Each frame: the tree to show handles on (or none), drawn where it is now. */
  update(rec: Rec | null) {
    if (!this.drag) this.rec = rec;
    const model = this.rec && this.modelOf(this.rec.id);
    if (!this.rec || !model?.box) { this.svg.style.display = 'none'; return; }
    this.svg.style.display = '';
    const cam = this.rig.camera, box = model.box, o = model.root.position;
    this.right.setFromMatrixColumn(cam.matrixWorld, 0).setY(0).normalize();
    const view = new THREE.Vector3(); cam.getWorldDirection(view);
    const hs = this.side(box), half = this.halfAcross(box);
    const cx = o.x + (box.min.x + box.max.x) / 2, cz = o.z + (box.min.z + box.max.z) / 2, y0 = o.y + Math.max(0, box.min.y), y1 = o.y + box.max.y;
    // from the ground up to the crown's top; the edges meeting at the corner furthest from the camera are behind
    // the tree (fainter)
    const corners = Array.from({ length: 8 }, (_, k) => new THREE.Vector3(cx + (k & 1 ? hs : -hs), k & 2 ? y1 : y0, cz + (k & 4 ? hs : -hs)));
    let far = 0;
    corners.forEach((c, k) => { if (c.dot(view) > corners[far].dot(view)) far = k; });
    const pts = corners.map(c => this.rig.toScreen(c));
    let front = '', back = '';
    for (const [a, b] of EDGES) {
      const seg = `M${pts[a].x.toFixed(1)} ${pts[a].y.toFixed(1)}L${pts[b].x.toFixed(1)} ${pts[b].y.toFixed(1)}`;
      if (a === far || b === far) back += seg; else front += seg;
    }
    this.front.setAttribute('d', front);
    this.back.setAttribute('d', back);
    // height on top of the box; spread either side of the crown, a third of the way down from the top
    this.center.set(cx, y1, cz);
    const top = this.rig.toScreen(this.center);
    this.hHandle.setAttribute('transform', `translate(${top.x.toFixed(1)} ${(top.y - 16).toFixed(1)})`);
    const y = y1 - (y1 - y0) * 0.3;
    this.sHandles.forEach((h, k) => {
      const p = this.rig.toScreen(new THREE.Vector3(this.center.x, y, this.center.z).addScaledVector(this.right, (k ? 1 : -1) * half));
      h.setAttribute('transform', `translate(${(p.x + (k ? 14 : -14)).toFixed(1)} ${p.y.toFixed(1)})`);
    });
  }
}
