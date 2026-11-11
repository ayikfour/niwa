import * as THREE from 'three';

/** A batch of camera-facing quads sharing one material (leaf cards, grass tufts, flowers). */
export class Billboards<M = unknown> {
  private p: number[] = []; private c: number[] = []; private uv: number[] = []; private n: number[] = [];
  private col: number[] = []; private s: number[] = []; private i: number[] = [];
  readonly meta: M[] = [];

  get count() { return this.meta.length; }

  add(pos: THREE.Vector3, w: number, h: number, rect: [number, number, number, number], normal: THREE.Vector3, color: THREE.Color, bottom = false, sway = 0, meta: M = null as M) {
    const i0 = this.p.length / 3, [u0, v0, u1, v1] = rect;
    const xs = [-w / 2, w / 2, w / 2, -w / 2], ys = bottom ? [0, 0, h, h] : [-h / 2, -h / 2, h / 2, h / 2];
    const us = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let k = 0; k < 4; k++) {
      this.p.push(pos.x, pos.y, pos.z); this.c.push(xs[k], ys[k]); this.uv.push(us[k][0], us[k][1]);
      this.n.push(normal.x, normal.y, normal.z); this.col.push(color.r, color.g, color.b); this.s.push(k >= 2 ? sway : 0);
    }
    this.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    this.meta.push(meta);
  }

  build(mat: THREE.Material, depthMat?: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aCorner', new THREE.Float32BufferAttribute(this.c, 2));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.s, 1));
    g.setIndex(this.i);
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false; m.receiveShadow = true;
    if (depthMat) { m.castShadow = true; m.customDepthMaterial = depthMat; }
    return m;
  }

  /** Recolour every quad of a built mesh from its metadata. */
  recolor(mesh: THREE.Mesh, fn: (meta: M, out: THREE.Color) => void) {
    const col = mesh.geometry.attributes.color as THREE.BufferAttribute, c = new THREE.Color();
    this.meta.forEach((m, q) => { fn(m, c); for (let k = 0; k < 4; k++) col.setXYZ(q * 4 + k, c.r, c.g, c.b); });
    col.needsUpdate = true;
  }
}
