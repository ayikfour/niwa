import { BridgeKind, DECK } from '../world/bridges';
import * as THREE from 'three';
import { ITEMS, type ItemId } from '../objects/catalog';
import { glassMat, lanternPaper } from '../objects/build';
import type { WorldTool } from '../tools/tools';
import { SEASONS, type Season } from '../world/seasons';
import { Terrain } from '../world/terrain';
import { Water } from '../world/water';
import { Features } from '../world/features';
import { Plants } from '../world/plants';
import { CANAL, CANAL_STONE, HALF, LH, N, PLANT_FLOWER, PLANT_GRASS, Surface, World } from '../world/world';
import { applyLook, createPost, type Look } from './post';
import { makeRng, U } from './shared';

export type ThumbId = ItemId | WorldTool;

/** Thumbnail size in art pixels (shown at a whole multiple, pixel-perfect). */
export const THUMB = 40;
/** How much of the cliff shows below the diorama's ground. */
const SKIRT = 0.28;
const PATCH: readonly [number, number, number, number] = [N - 9, N - 9, N - 1, N - 1];
/** Tools whose previews stand on the larger, raised land patch. */
const LAND_TOOLS = new Set<ThumbId>(['lower', 'flatten', 'removeLand', 'restoreLand', 'bareRock']);
type ThumbCanvas = HTMLCanvasElement | OffscreenCanvas;
interface PendingRead { id: ThumbId; canvas: ThumbCanvas; buffer: WebGLBuffer; sync: WebGLSync; generation: number }

/**
 * Build-menu thumbnails, rendered by the game's own pipeline (toon light, outlines, grading, palette lock).
 * Objects (trees, houses, lanterns…) are shown on their own, filling the frame, with nothing under them. The
 * paths and the water and land tools are about the ground itself, so they stand on a little diorama cut from
 * the corner of a scratch island, showing the real cliff edge. Everything outside it comes out transparent.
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
  private gl: WebGL2RenderingContext | null = null;
  private pending: PendingRead[] = [];
  private generation = 0;
  private planes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Plane(new THREE.Vector3(0, 1, 0), 1)];

  constructor(private renderer: THREE.WebGLRenderer, private onPaint?: (id: ThumbId, bitmap: ImageBitmap, px: Uint8ClampedArray) => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function' && typeof gl.getBufferSubData === 'function') this.gl = gl;
    this.rt.depthTexture = new THREE.DepthTexture(THUMB, THUMB);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(512, 512);
    Object.assign(this.sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 100 });
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.02;
    // Only the far corner can appear in a preview (the widest shrine needs seven tiles).
    this.terrain = new Terrain(this.world, '#7aa648', PATCH);
    this.water = new Water(this.world);
    this.features = new Features(this.world);
    this.plants = new Plants(this.world, this.plantGroup);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.terrain.group, this.water.group, this.features.group, this.plantGroup);
  }

  private jobs: [ThumbId, ThumbCanvas][] = [];
  private look!: Look; private season!: Season; private elev = 0;
  private landKey = '';
  private hadWater = false;
  private hadFeatures = false;
  private hadPlants = false;
  private readonly plantGroup = new THREE.Group();
  private readonly plants: Plants;

  /** Queue every thumbnail for redrawing (in the daytime look and the given season); tick() draws them. */
  render(look: Look, season: Season, elev: number, out: ReadonlyMap<ThumbId, ThumbCanvas>) {
    this.look = { ...look }; this.season = season; this.elev = elev;
    this.generation++;
    this.jobs = [...out];
  }

  /** Stop hidden or obsolete category work; completed canvases remain available in the menu. */
  cancel() { this.generation++; this.jobs = []; }
  get busy() { return this.jobs.length > 0 || this.pending.length > 0; }

  /** Draw a few queued thumbnails (call once per frame, before the sky update, so the menu never stalls a frame). */
  tick() {
    this.collectReadbacks();
    if (!this.jobs.length || this.pending.length >= 2) return;
    const r = this.renderer, prev = r.getRenderTarget();
    // daytime, no lamps: the night state is restored by this frame's sky update
    const tint = U.uTint.value.clone(), night = U.uNight.value, lamps = U.uLampCount.value, glass = glassMat.color.clone(), paper = lanternPaper.color.clone();
    const bg = typeof document === 'undefined' ? '' : document.body.style.background;
    U.uTint.value.set(1, 1, 1); U.uNight.value = 0; U.uLampCount.value = 0; glassMat.color.set('#9fb4ba'); lanternPaper.color.set('#e6d8b8');
    // the island's maps stay the island's (the scratch patch's flowers lay their own tint: see one)
    const snowMapOn = U.uSnowMapOn.value;
    U.uSnowMapOn.value = 0;
    r.clippingPlanes = this.planes;
    const [id, canvas] = this.jobs.shift()!;
    this.one(id, this.look, this.season, this.elev, canvas);
    r.clippingPlanes = [];
    U.uSnowMapOn.value = snowMapOn; U.uTint.value.copy(tint); U.uNight.value = night; U.uLampCount.value = lamps; glassMat.color.copy(glass); lanternPaper.color.copy(paper);
    if (typeof document !== 'undefined') document.body.style.background = bg;
    r.setRenderTarget(prev);
  }

  private paint(id: ThumbId, canvas: ThumbCanvas) {
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    const img = ctx.createImageData(THUMB, THUMB);
    for (let y = 0; y < THUMB; y++) img.data.set(this.buf.subarray((THUMB - 1 - y) * THUMB * 4, (THUMB - y) * THUMB * 4), y * THUMB * 4);
    ctx.putImageData(img, 0, 0);
    if ('dataset' in canvas) canvas.dataset.ready = '1';
    else this.onPaint?.(id, canvas.transferToImageBitmap(), img.data);
  }

  /** WebGL2 pixel-pack buffers let the main frame continue while the thumbnail transfers. */
  private queueReadback(id: ThumbId, canvas: ThumbCanvas, art: THREE.WebGLRenderTarget) {
    const gl = this.gl;
    if (gl && this.pending.length < 2) {
      const buffer = gl.createBuffer();
      if (buffer) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, this.buf.byteLength, gl.STREAM_READ);
        gl.readPixels(0, 0, THUMB, THUMB, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        if (sync) { gl.flush(); this.pending.push({ id, canvas, buffer, sync, generation: this.generation }); return; }
        gl.deleteBuffer(buffer);
      }
    }
    this.renderer.readRenderTargetPixels(art, 0, 0, THUMB, THUMB, this.buf);
    this.paint(id, canvas);
  }

  private collectReadbacks() {
    const gl = this.gl;
    if (!gl) return;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const job = this.pending[i], state = gl.clientWaitSync(job.sync, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED) continue;
      if (state !== gl.WAIT_FAILED && job.generation === this.generation) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, job.buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.buf);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        this.paint(job.id, job.canvas);
      }
      gl.deleteSync(job.sync); gl.deleteBuffer(job.buffer);
      this.pending.splice(i, 1);
    }
  }

  private one(id: ThumbId, look: Look, season: Season, elev: number, canvas: ThumbCanvas) {
    const W = this.world, item = id in ITEMS ? ITEMS[id as ItemId] : null;
    // an object stands alone: no ground, water or paths in its picture
    this.terrain.group.visible = this.water.group.visible = this.features.group.visible = this.plantGroup.visible = !item;
    if (item) { this.object(id, item, look, season, elev, canvas); return; }
    // the diorama: an rw × rd patch of tiles in the island's far corner (its +x / +z cliffs face the camera)
    const [rw, rd] = id === 'water' || LAND_TOOLS.has(id) ? [4, 4] : [3, 3];
    const x0 = N - rw, z0 = N - rd;
    W.h.fill(0); W.land.fill(1); W.surf.fill(Surface.Grass); W.fence.fill(0); W.bridge.fill(0); W.bridgeKind.fill(0); W.hint.fill(-1); W.hill.fill(0); W.bund.fill(0); W.canal.fill(0); W.plant.fill(0);
    const set = (lx: number, lz: number, f: (i: number) => void) => f(W.idx(x0 + lx, z0 + lz));
    if (id === 'paddy') {
      // two terraces, the back one a step up, so its stone wall shows
      for (const [lx, lz, lv] of [[0, 0, 1], [1, 0, 1], [2, 0, 1], [0, 1, 0], [1, 1, 0], [2, 1, 0], [0, 2, 0], [1, 2, 0], [2, 2, 0]]) set(lx, lz, (i) => { W.surf[i] = Surface.Paddy; W.h[i] = lv; });
    } else if (id === 'aze') {
      // one field, a bund raised across it from side to side
      for (let lz = 0; lz < 3; lz++) for (let lx = 0; lx < 3; lx++) set(lx, lz, (i) => { W.surf[i] = Surface.Paddy; });
      for (let lx = 0; lx < 3; lx++) set(lx, 0, (i) => { W.bund[i] |= 2; });
    } else if (id === 'canal' || id === 'stoneCanal') {
      // a pond at the back, a field across the front, and the canal between them taking the water down to its gate
      for (const lx of [0, 1]) set(lx, 0, (i) => { W.surf[i] = Surface.Water; });
      for (let lx = 0; lx < 3; lx++) set(lx, 2, (i) => { W.surf[i] = Surface.Paddy; });
      set(1, 1, (i) => { W.canal[i] = CANAL | (id === 'stoneCanal' ? CANAL_STONE : 0); });
    } else if (id === 'gravel') {
      for (const [lx, lz] of [[0, 1], [1, 1], [0, 2], [1, 2], [2, 2]]) set(lx, lz, (i) => { W.surf[i] = Surface.Gravel; });
    } else if (id === 'dirtPath' || id === 'stonePath') {
      const s = id === 'dirtPath' ? Surface.Dirt : Surface.Stone;
      for (const [lx, lz] of [[0, 1], [1, 1], [1, 2]]) set(lx, lz, (i) => { W.surf[i] = s; });
    } else if (id === 'bridge' || id === 'stoneBridge') {
      set(0, 1, (i) => { W.surf[i] = Surface.Stone; });
      set(1, 1, (i) => { W.surf[i] = Surface.Water; W.bridge[i] = DECK | 3; W.bridgeKind[i] = id === 'stoneBridge' ? BridgeKind.Stone : BridgeKind.Wood; });
      set(2, 1, (i) => { W.surf[i] = Surface.Stone; });
    } else if (id === 'fence') {
      for (const [lx, lz] of [[0, 1], [1, 1], [2, 1]]) set(lx, lz, (i) => { W.fence[i] = 1; });
    } else if (id === 'water') {
      for (const [lx, lz] of [[1, 1], [2, 1], [1, 2], [2, 2]]) set(lx, lz, (i) => { W.surf[i] = Surface.Water; });
    } else if (id === 'susuki') { // a stand of tall grass over most of the patch, the meadow open at the front corner
      for (let lz = 0; lz < 3; lz++) for (let lx = 0; lx < 3; lx++) if (lx + lz < 4) set(lx, lz, (i) => { W.plant[i] = PLANT_GRASS; });
    } else if (id === 'wildflowers') { // clumps over most of the patch, the meadow open at the front corner
      for (let lz = 0; lz < 3; lz++) for (let lx = 0; lx < 3; lx++) if (lx + lz < 4) set(lx, lz, (i) => { W.plant[i] = PLANT_FLOWER; });
    } else if (id === 'meadow') { // open meadow, a soft rise at the back
      for (const [lx, lz] of [[0, 0], [1, 0], [0, 1]]) set(lx, lz, (i) => { W.h[i] = 1; });
    } else if (id === 'bareRock') { // a rock shelf a step up at the back, its sheer face, and an outcrop in the meadow before it
      for (let lz = 0; lz < 4; lz++) for (let lx = 0; lx < 4; lx++) set(lx, lz, (i) => { if (lz <= 1) { W.h[i] = 1; W.surf[i] = Surface.Rock; } });
      for (const [lx, lz] of [[0, 2], [1, 2], [0, 3]]) set(lx, lz, (i) => { W.surf[i] = Surface.Rock; });
    } else if (id === 'raise') { // a little two-step hill
      for (const [lx, lz, lv] of [[1, 1, 1], [2, 1, 1], [1, 2, 1], [2, 2, 2]]) set(lx, lz, (i) => { W.h[i] = lv; });
    }
    // The land tools stand on a 4×4 patch raised a step, so a pit or a cut shows real cliff faces.
    // Lower: a square pit dug into the middle.
    else if (id === 'lower') {
      for (let lz = 0; lz < 4; lz++) for (let lx = 0; lx < 4; lx++) set(lx, lz, (i) => { W.h[i] = lx >= 1 && lx <= 2 && lz >= 1 && lz <= 2 ? 0 : 1; });
    }
    // Flatten: wide, even ground with only a low ledge left along the back
    else if (id === 'flatten') {
      for (const [lx, lz] of [[0, 0], [1, 0], [2, 0], [0, 1]]) set(lx, lz, (i) => { W.h[i] = 1; });
    }
    // Remove land: a square bite cut out of the island's corner, its cliffs wrapping round the gap
    else if (id === 'removeLand' || id === 'restoreLand') {
      for (let lz = 0; lz < 4; lz++) for (let lx = 0; lx < 4; lx++) set(lx, lz, (i) => { W.h[i] = 1; });
      // Restore land: the same corner with the bite almost filled back in
      const bite = id === 'removeLand' ? [[2, 2], [3, 2], [2, 3], [3, 3]] : [[3, 3]];
      for (const [lx, lz] of bite) set(lx, lz, (i) => { W.land[i] = 0; });
    }
    // only rebuild the scratch land when it differs from the last one
    const key = `${id}:${season.ground}`;
    if (key !== this.landKey) {
      const wantsWater = id === 'water' || id === 'bridge' || id === 'stoneBridge' || id === 'canal' || id === 'stoneCanal';
      const wantsFeatures = id === 'bareRock' || id === 'dirtPath' || id === 'stonePath' || id === 'gravel' || id === 'paddy' || id === 'aze' || id === 'canal' || id === 'stoneCanal' || id === 'bridge' || id === 'stoneBridge' || id === 'fence';
      this.landKey = key;
      if (wantsWater || this.hadWater) W.solveWater(PATCH);
      this.terrain.build(season.ground);
      if (wantsWater || this.hadWater) this.water.build();
      if (wantsFeatures || this.hadFeatures) this.features.build();
      const wantsPlants = id === 'susuki' || id === 'wildflowers';
      if (wantsPlants) this.plants.season(season);
      if (wantsPlants || this.hadPlants) this.plants.build();
      this.hadWater = wantsWater; this.hadFeatures = wantsFeatures; this.hadPlants = wantsPlants;
    }

    const cx = x0 + rw / 2 - HALF, cz = z0 + rd / 2 - HALF;

    // clip everything outside the patch, and the cliff below a short skirt
    this.planes[0].constant = -(x0 - HALF); this.planes[1].constant = -(z0 - HALF);
    // (dug ground sits below the island's surface: the skirt starts under its floor)
    let lowest = 0;
    for (let lz = 0; lz < rd; lz++) for (let lx = 0; lx < rw; lx++) lowest = Math.min(lowest, W.h[W.idx(x0 + lx, z0 + lz)]);
    this.planes[2].constant = SKIRT - lowest * LH;

    // fit the camera around the patch (default view: looking from +x +z)
    const box = new THREE.Box3(new THREE.Vector3(x0 - HALF, -SKIRT + lowest * LH, z0 - HALF), new THREE.Vector3(N - HALF, Math.max(0, ...W.h) * LH, N - HALF));
    this.shoot(id, canvas, look, elev, new THREE.Vector3(cx, 0, cz), box, 1.01);
  }

  /** An object on its own, filling the frame (only what stands above its ground or its water shows). */
  private object(id: ThumbId, item: (typeof ITEMS)[ItemId], look: Look, season: Season, elev: number, canvas: ThumbCanvas) {
    const m = item.build(makeRng(7), undefined, { seed: 7 });
    const exemplar = id === 'ginkgo' || id === 'chrysanthemum' ? SEASONS.autumn
      : id === 'camellia' ? SEASONS.winter : id === 'lotus' ? SEASONS.summer
      : id === 'plum' || id === 'hydrangea' ? SEASONS.spring : season;
    m.recolor(id === 'flowers' ? { ...season, flowers: true } : exemplar);
    const model = m.root;
    this.scene.add(model);
    // a water plant or stone sits just above the water line (its origin): the rest would be under water
    const floor = item.habitat === 'water' ? -0.025 : 0;
    this.planes[0].constant = 1e4; this.planes[1].constant = 1e4; this.planes[2].constant = -floor;
    const box = new THREE.Box3().setFromObject(model);
    box.min.y = Math.max(box.min.y, floor);
    this.shoot(id, canvas, look, elev, box.getCenter(new THREE.Vector3()), box, 1.08);
    this.scene.remove(model);
    model.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
  }

  /** Frame `box` from the island's default view (from +x +z), light it like midday, render, and read the pixels back. */
  private shoot(id: ThumbId, canvas: ThumbCanvas, look: Look, elev: number, center: THREE.Vector3, box: THREE.Box3, margin: number) {
    const az = Math.PI / 4, dir = new THREE.Vector3(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az));
    this.cam.position.copy(center).addScaledVector(dir, 50); this.cam.up.set(0, 1, 0); this.cam.lookAt(center);
    this.cam.updateMatrixWorld();
    const inv = this.cam.matrixWorldInverse, p = new THREE.Vector3();
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    for (let k = 0; k < 8; k++) {
      p.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
      x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x); y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y);
    }
    const half = Math.max(x2 - x1, y2 - y1) / 2 * margin, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    Object.assign(this.cam, { left: mx - half, right: mx + half, top: my + half, bottom: my - half });
    this.cam.updateProjectionMatrix();

    // light it like the island at midday, then render and read the finished pixels back
    applyLook(look, this.sun, this.hemi, this.post.mat, center);
    const u = this.post.mat.uniforms;
    u.uFogInvVP.value.multiplyMatrices(this.cam.matrixWorld, this.cam.projectionMatrixInverse);
    u.uHazeCamera.value.copy(this.cam.position);
    u.uRes.value.set(THUMB, THUMB); u.uBgAlpha.value = 0;
    u.uTiltBlur.value = 0; u.uVignette.value = 0; u.uVignetteDesat.value = 0; // the lens is the island view's, not the thumbnails'
    // outlines are measured in depth units: keep the same thickness as on the island
    u.uEdge.value = look.edgeThreshold / 300;
    const r = this.renderer;
    r.shadowMap.needsUpdate = true; // the island's loop only asks for its own shadows when they're due
    const see = U.uSeeOn.value; U.uSeeOn.value = 0; // (the island's see-through hole isn't the thumbnails')
    r.setRenderTarget(this.rt); r.setClearColor('#000000', 0); r.clear(); r.render(this.scene, this.cam);
    U.uSeeOn.value = see;
    const art = this.post.renderArt(r);
    this.queueReadback(id, canvas, art);
  }
}
