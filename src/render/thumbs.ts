import * as THREE from 'three';
import { ITEMS, type ItemId } from '../objects/catalog';
import { glassMat } from '../objects/build';
import type { WorldTool } from '../tools/tools';
import type { Season } from '../world/seasons';
import { Terrain } from '../world/terrain';
import { Water } from '../world/water';
import { Features } from '../world/features';
import { HALF, HN, K, LH, N, Surface, World } from '../world/world';
import { applyLook, createPost, type Look } from './post';
import { makeRng, U } from './shared';

export type ThumbId = ItemId | WorldTool;

/** Thumbnail size in art pixels (shown at a whole multiple, pixel-perfect). */
export const THUMB = 40;
/** How much of the cliff shows below the diorama's ground. */
const SKIRT = 0.28;

/**
 * Build-menu thumbnails, rendered by the game's own pipeline (toon light, outlines, grading, palette lock):
 * each item stands on a little diorama cut from the corner of a scratch island, so it shows the real cliff
 * edge. Everything outside the diorama is clipped away and comes out transparent.
 */
export class Thumbs {
  private scene = new THREE.Scene();
  private sun = new THREE.DirectionalLight('#ffffff', 1);
  private hemi = new THREE.HemisphereLight('#ffffff', '#8a8f7a', 1);
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  private rt = new THREE.WebGLRenderTarget(THUMB, THUMB, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  private post = createPost(this.rt);
  private world = new World();
  private terrain: Terrain;
  private water: Water;
  private features: Features;
  private buf = new Uint8Array(THUMB * THUMB * 4);
  private planes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Plane(new THREE.Vector3(0, 1, 0), 1)];

  constructor(private renderer: THREE.WebGLRenderer) {
    this.rt.depthTexture = new THREE.DepthTexture(THUMB, THUMB);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(512, 512);
    Object.assign(this.sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 100 });
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.02;
    this.terrain = new Terrain(this.world, '#7aa648');
    this.water = new Water(this.world);
    this.features = new Features(this.world);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.terrain.group, this.water.group, this.features.group);
  }

  private jobs: [ThumbId, HTMLCanvasElement][] = [];
  private look!: Look; private season!: Season; private elev = 0;
  private landKey = '';

  /** Queue every thumbnail for redrawing (in the daytime look and the given season); tick() draws them. */
  render(look: Look, season: Season, elev: number, out: Map<ThumbId, HTMLCanvasElement>) {
    this.look = { ...look }; this.season = season; this.elev = elev;
    this.jobs = [...out];
  }

  /** Draw a few queued thumbnails (call once per frame, before the sky update, so the menu never stalls a frame). */
  tick(n = 2) {
    if (!this.jobs.length) return;
    const r = this.renderer, prev = r.getRenderTarget();
    // daytime, no lamps: the night state is restored by this frame's sky update
    const tint = U.uTint.value.clone(), night = U.uNight.value, lamps = U.uLampCount.value, glass = glassMat.color.clone(), bg = document.body.style.background;
    U.uTint.value.set(1, 1, 1); U.uNight.value = 0; U.uLampCount.value = 0; glassMat.color.set('#9fb4ba');
    const snowMapOn = U.uSnowMapOn.value; U.uSnowMapOn.value = 0; // the map belongs to the real island
    r.clippingPlanes = this.planes;
    for (const [id, canvas] of this.jobs.splice(0, n)) this.one(id, this.look, this.season, this.elev, canvas);
    r.clippingPlanes = [];
    U.uSnowMapOn.value = snowMapOn; U.uTint.value.copy(tint); U.uNight.value = night; U.uLampCount.value = lamps; glassMat.color.copy(glass);
    document.body.style.background = bg;
    r.setRenderTarget(prev);
  }

  private one(id: ThumbId, look: Look, season: Season, elev: number, canvas: HTMLCanvasElement) {
    const W = this.world, item = id in ITEMS ? ITEMS[id as ItemId] : null;
    // the diorama: an rw × rd patch of tiles in the island's far corner (its +x / +z cliffs face the camera)
    const [rw, rd] = item ? (item.grid ? (item.grid[0] > 1 ? [item.grid[0] + 1, item.grid[1] + 1] : [2, 2]) : item.canopy ? [2, 2] : [1, 1]) : id === 'water' ? [4, 4] : [3, 3];
    const x0 = N - rw, z0 = N - rd;
    W.h.fill(0); W.surf.fill(Surface.Grass); W.fence.fill(0); W.bridge.fill(0); W.hint.fill(-1); W.hill.fill(0);
    const set = (lx: number, lz: number, f: (i: number) => void) => f(W.idx(x0 + lx, z0 + lz));
    if (id === 'dirtPath' || id === 'stonePath') {
      const s = id === 'dirtPath' ? Surface.Dirt : Surface.Stone;
      for (const [lx, lz] of [[0, 1], [1, 1], [1, 2]]) set(lx, lz, (i) => { W.surf[i] = s; });
    } else if (id === 'fence') {
      for (const [lx, lz] of [[0, 1], [1, 1], [2, 1]]) set(lx, lz, (i) => { W.fence[i] = 1; });
    } else if (id === 'water') {
      for (const [lx, lz] of [[1, 1], [2, 1], [1, 2], [2, 2]]) set(lx, lz, (i) => { W.surf[i] = Surface.Water; });
    } else if (id === 'raise') { // a little two-step hill
      for (const [lx, lz, lv] of [[1, 1, 1], [2, 1, 1], [1, 2, 1], [2, 2, 2]]) set(lx, lz, (i) => { W.h[i] = lv; });
    }
    else if (id === 'lower') set(1, 1, (i) => { W.h[i] = -1; });
    else if (id === 'hill' || id === 'valley' || id === 'flatten') {
      // a soft mound, a dip, or a mound with its top levelled off, in the middle of the patch
      const cx = (x0 + rw / 2) * K, cz = (z0 + rd / 2) * K, r = 1.45 * K;
      for (let gz = z0 * K; gz <= (z0 + rd) * K; gz++) for (let gx = x0 * K; gx <= (x0 + rw) * K; gx++) {
        const d = Math.hypot(gx - cx, gz - cz) / r, b = d < 1 ? (1 - d * d) ** 2 : 0;
        W.hill[gz * HN + gx] = id === 'hill' ? b * 0.95 : id === 'valley' ? -b * 0.6 : Math.min(b * 1.1, 0.45);
      }
    }
    // items share the same plain patch: only rebuild the scratch land when it differs from the last one
    const key = `${item ? 'item' : id}:${rw}x${rd}:${season.ground}`;
    if (key !== this.landKey) {
      this.landKey = key;
      W.solveWater();
      this.terrain.build(season.ground);
      this.water.build();
      this.features.build();
    }

    // the item, standing in the middle of the patch
    const cx = x0 + rw / 2 - HALF, cz = z0 + rd / 2 - HALF;
    let model: THREE.Object3D | null = null;
    if (item) {
      const m = item.build(makeRng(7));
      m.recolor(id === 'flowers' ? { ...season, flowers: true } : season);
      m.root.position.set(cx, 0, cz);
      model = m.root;
      this.scene.add(model);
    }

    // clip everything outside the patch, and the cliff below a short skirt
    this.planes[0].constant = -(x0 - HALF); this.planes[1].constant = -(z0 - HALF);
    this.planes[2].constant = SKIRT;

    // fit the camera around the patch and the item (default view: looking from +x +z)
    const az = Math.PI / 4, dir = new THREE.Vector3(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az));
    const center = new THREE.Vector3(cx, 0, cz);
    this.cam.position.copy(center).addScaledVector(dir, 50); this.cam.up.set(0, 1, 0); this.cam.lookAt(center);
    this.cam.updateMatrixWorld();
    const box = new THREE.Box3(new THREE.Vector3(x0 - HALF, -SKIRT, z0 - HALF), new THREE.Vector3(N - HALF, Math.max(0, ...W.h) * LH, N - HALF));
    if (model) box.union(new THREE.Box3().setFromObject(model));
    const inv = this.cam.matrixWorldInverse, p = new THREE.Vector3();
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    for (let k = 0; k < 8; k++) {
      p.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
      x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x); y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y);
    }
    const half = Math.max(x2 - x1, y2 - y1) / 2 * 1.01, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    Object.assign(this.cam, { left: mx - half, right: mx + half, top: my + half, bottom: my - half });
    this.cam.updateProjectionMatrix();

    // light it like the island at midday, then render and read the finished pixels back
    applyLook(look, this.sun, this.hemi, this.post.mat, center);
    const u = this.post.mat.uniforms;
    u.uRes.value.set(THUMB, THUMB); u.uBgAlpha.value = 0;
    // outlines are measured in depth units: keep the same thickness as on the island
    u.uEdge.value = look.edgeThreshold / 300;
    const r = this.renderer;
    r.setRenderTarget(this.rt); r.setClearColor('#000000', 0); r.clear(); r.render(this.scene, this.cam);
    const art = this.post.renderArt(r);
    r.readRenderTargetPixels(art, 0, 0, THUMB, THUMB, this.buf);
    if (model) this.scene.remove(model);

    const ctx = canvas.getContext('2d')!, img = ctx.createImageData(THUMB, THUMB);
    for (let y = 0; y < THUMB; y++) img.data.set(this.buf.subarray((THUMB - 1 - y) * THUMB * 4, (THUMB - y) * THUMB * 4), y * THUMB * 4);
    ctx.putImageData(img, 0, 0);
  }
}
