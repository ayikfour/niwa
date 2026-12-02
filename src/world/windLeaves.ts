import * as THREE from 'three';
import { NOISE, U } from '../render/shared';
import type { Season, SeasonName } from './seasons';
import { gustAt, WIND_DIR } from './weather';
import { HALF, N, Surface, type World } from './world';

/** How many leaves, petals, puffs of snow and dust can be in the air (or lying) at once. */
const MAX = 1200;
/** Only trees this far from the view's centre shed (what falls further off is out of sight). */
const NEAR = 18;

/** What comes off: a leaf (3 art px), a petal (2 px), a puff of snow (1–2 px), a pine needle (2 px), dust (a puff). */
const enum Kind { Leaf, Petal, Snow, Needle, Dust }
const SIZE = [3, 2, 1, 2, 3];
/** How fast each falls through still air (dust rises), and how quickly the wind takes it (lighter things go sooner). */
const FALL = [0.75, 0.5, 0.45, 1.1, -0.3], CATCH = [1.4, 2.4, 3.2, 0.9, 3.5];
/** How readily the paths give up dust to a gust, by season: dry summers most, none under winter's snow. */
const DUSTY: Record<SeasonName, number> = { spring: 0.4, summer: 1, autumn: 0.75, winter: 0 };

const pal = (...hex: string[]) => hex.map((h) => new THREE.Color(h));
const GREEN = pal('#638d58', '#7a9c5e', '#557a4c'), SAKURA = pal('#f6d3dc', '#eebccb', '#fbe9ee', '#e8a9bd');
const PLUM = pal('#e6c9d1', '#f2e6e9', '#dcb3c0'), SAKURA_AUTUMN = pal('#b7844d', '#c9733f', '#d19b59', '#a8643a');
const MAPLE = pal('#c45d35', '#d4703a', '#a8432c', '#e08a3c'), GINKGO = pal('#d5ae46', '#e3c45a', '#c99a35');
const NEEDLES = pal('#8a7a4e', '#6f6a45'), BAMBOO = pal('#6f8f55', '#8f9a5a', '#a5a564');
const AZALEA = pal('#d395a7', '#e2b0bf'), CAMELLIA = pal('#d25b50', '#b9443c'), SNOW = pal('#f4f6f9', '#e2e8ef');
const DIRT_DUST = pal('#c2ae8a', '#b19b77'), GRAVEL_DUST = pal('#d6d0c0', '#c8c1ae');

/** What a kind of tree lets go of in a season: how much (at full gale, per second), what, and its colours. */
type Shed = [rate: number, kind: Kind, colors: THREE.Color[]] | null;
const SHED: Record<string, Record<SeasonName, Shed>> = {
  oak: { spring: [4, Kind.Petal, SAKURA], summer: [0.4, Kind.Leaf, GREEN], autumn: [3, Kind.Leaf, SAKURA_AUTUMN], winter: null },
  plum: { spring: [2.5, Kind.Petal, PLUM], summer: [0.3, Kind.Leaf, GREEN], autumn: null, winter: [1, Kind.Petal, PLUM] },
  maple: { spring: [0.3, Kind.Leaf, GREEN], summer: [0.3, Kind.Leaf, GREEN], autumn: [3.5, Kind.Leaf, MAPLE], winter: null },
  ginkgo: { spring: [0.2, Kind.Leaf, GREEN], summer: [0.3, Kind.Leaf, GREEN], autumn: [3.5, Kind.Leaf, GINKGO], winter: null },
  pine: { spring: [0.2, Kind.Needle, NEEDLES], summer: [0.2, Kind.Needle, NEEDLES], autumn: [0.3, Kind.Needle, NEEDLES], winter: [0.15, Kind.Needle, NEEDLES] },
  cedar: { spring: [0.2, Kind.Needle, NEEDLES], summer: [0.2, Kind.Needle, NEEDLES], autumn: [0.3, Kind.Needle, NEEDLES], winter: [0.15, Kind.Needle, NEEDLES] },
  bamboo: { spring: [0.8, Kind.Leaf, BAMBOO], summer: [0.5, Kind.Leaf, BAMBOO], autumn: [0.5, Kind.Leaf, BAMBOO], winter: [0.3, Kind.Leaf, BAMBOO] },
  bush: { spring: [0.5, Kind.Petal, AZALEA], summer: [0.1, Kind.Leaf, GREEN], autumn: [0.2, Kind.Leaf, SAKURA_AUTUMN], winter: null },
  camellia: { spring: [0.3, Kind.Petal, CAMELLIA], summer: [0.1, Kind.Leaf, GREEN], autumn: [0.1, Kind.Leaf, GREEN], winter: [0.3, Kind.Petal, CAMELLIA] },
};
/** Every palette, so a patch of litter can remember which one its leaves came from. */
const PALETTES = [GREEN, SAKURA, PLUM, SAKURA_AUTUMN, MAPLE, GINKGO, NEEDLES, BAMBOO, AZALEA, CAMELLIA];

/**
 * Leaf litter: what has come to rest, kept in cells of a quarter tile (LK per tile) rather than as particles, up
 * to LITTER_OPEN leaves a cell out in the open and LITTER_FULL where it fetches up against something (so it lies
 * sparse on the lawn and drifts along walls and fences), LITTER_MAX drawn in all. Only LITTER_KEEP of what comes
 * to rest stays (the rest is trodden in), and it thins out by half in about LITTER_HALF in-game hours.
 */
const LK = 4, LN = N * LK, LITTER_OPEN = 1, LITTER_FULL = 4, LITTER_MAX = 4000, LITTER_KEEP = 0.4, LITTER_HALF = 16;

/** Something leaves blow up against: a round thing (`r`) or a building's footprint (`w` × `d`), at x, z. */
export type Blocker = { x: number; z: number; r: number } | { x: number; z: number; w: number; d: number };

/** Crown tops above the ground, for kinds that don't say where theirs came out (by tree scale 1). */
const TOP: Record<string, number> = { oak: 2.5, plum: 2.0, pine: 2.5, cedar: 3.1, bamboo: 3.0, maple: 2.3, ginkgo: 2.7, bush: 0.6, camellia: 0.8 };

/** A tree that sheds: its crown's middle (x, z), the ground under it, the crown's radius and top, and its kind. */
export interface Shedder { item: string; x: number; z: number; y: number; r: number; top: number; acc: number }

/**
 * Each leaf is drawn as a few art pixels that tumble: face on it shows its full shape, edge on a thin line, and
 * its underside a shade darker, so a falling leaf twinkles as it turns. Lying on the ground or water it rests
 * face up. `aInfo`: size (art px), how far it faces the view (cos of its turn), fade, and a seed for its shape.
 */
const leafMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute vec4 aInfo; attribute vec3 aCol; uniform float uPx; varying vec4 vInfo; varying vec3 vCol;
    void main(){ vInfo = aInfo; vCol = aCol; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aInfo.x * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying vec4 vInfo; varying vec3 vCol;
    void main(){
      if (vInfo.w < -0.5) {
        // dust: a soft round puff, thin and dithered
        vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0;
        if (r2 > 1.0 || bayer4(gl_FragCoord.xy) >= vInfo.z * (1.0 - 0.7 * r2)) discard;
        gl_FragColor = vec4(vCol * uTint, 1.0); return;
      }
      float n = vInfo.x, face = abs(vInfo.y);
      vec2 c = min(floor(gl_PointCoord * n), vec2(n - 1.0));
      float mid = floor(n * 0.5);
      if (n >= 3.0) {
        // a leaf: edge on, one row; face on, a small diamond (a cross, its corners filling in as it turns flat)
        if (face < 0.35) { if (c.y != mid) discard; }
        else if (c.x != mid && c.y != mid && (face < 0.8 || c.x + c.y * 3.0 != floor(vInfo.w * 4.0) * 2.0)) discard;
      } else if (n >= 2.0) {
        // a petal or needle: edge on, one pixel; face on, two (a needle) or a 2×2 square less one corner
        if (face < 0.35) { if (c.x + c.y > 0.5) discard; }
        else if (vInfo.w < 0.3) { if (c.y != 0.0) discard; }
        else if (c.x + c.y * 2.0 == floor(vInfo.w * 4.0)) discard;
      }
      if (vInfo.z < 1.0 && bayer4(gl_FragCoord.xy) >= vInfo.z) discard;
      gl_FragColor = vec4(vCol * (vInfo.y < 0.0 ? 0.72 : 1.0) * uTint, 1.0);
    }`,
  // drawn after the opaque pass (no depth write), so they pass behind crowns and roofs but over the ground
  transparent: true, depthWrite: false,
});

interface Leaf {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; max: number; kind: Kind; ph: number; turn: number; spin: number;
  /** 0 in the air, 1 lying on the ground, 2 floating. */
  at: 0 | 1 | 2;
  /** It blew up against something (a wall, rock, trunk, fence or rise) and stopped there. */
  stopped: boolean;
  col: THREE.Color;
}

/**
 * Leaves, petals and snow the wind tears from the trees: a gust rolling through a crown pulls a flurry off it,
 * which tumbles away downwind, lifting in the gusts, and settles on the ground (skittering on when the next gust
 * comes) or on the water (drifting), then fades. On a still day a few still come down. What falls is the tree's
 * and the season's: a drift of petals off the sakura in spring, maple reds and ginkgo gold in autumn, snow blown
 * off the boughs in winter. Gusts also raise dust off dry paths.
 */
export class WindLeaves {
  readonly group = new THREE.Group();
  private points: THREE.Points;
  private pool: Leaf[] = [];
  private live = 0;
  private trees: Shedder[] = [];
  private season: SeasonName = 'spring';
  private snow = 0;
  private t = 0;
  /** The litter: leaves per cell, which palette and kind they are, and where buildings, rocks and fences stand. */
  private litter = new Float32Array(LN * LN);
  private lpal = new Uint8Array(LN * LN);
  private lkind = new Uint8Array(LN * LN);
  private block = new Uint8Array(LN * LN);
  /** Cells beside something leaves blow up against: there the litter can pile deeper. */
  private shelter = new Uint8Array(LN * LN);
  private litterPts: THREE.Points;
  /** The litter needs redrawing (and when it last was), and the cells that hold some. */
  private litterDirty = false; private litterDrawn = -1; private filled: number[] = [];
  private thinned = 0;
  /** Dirt-path and gravel tiles (x, z, 1 for gravel), re-read now and then: where the gusts raise dust. */
  private dusty: number[] = [];
  private scanned = -1;

  constructor(private world: World) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(MAX * 4), 4));
    this.points = new THREE.Points(g, leafMat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(LITTER_MAX * 3), 3));
    lg.setAttribute('aCol', new THREE.Float32BufferAttribute(new Float32Array(LITTER_MAX * 3), 3));
    lg.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(LITTER_MAX * 4), 4));
    this.litterPts = new THREE.Points(lg, leafMat);
    this.litterPts.frustumCulled = false; this.litterPts.visible = false;
    this.group.add(this.litterPts);
    for (let i = 0; i < MAX; i++) this.pool.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 0, kind: Kind.Leaf, ph: 0, turn: 0, spin: 0, at: 0, stopped: false, col: GREEN[0] });
  }

  /** The trees that shed, and what the leaves blow up against: buildings, rocks, trunks, fences (after an edit). */
  setGarden(trees: Shedder[], blockers: readonly Blocker[]) {
    this.trees = trees.filter((t) => SHED[t.item]);
    const B = this.block, W = this.world;
    B.fill(0);
    const mark = (x0: number, z0: number, x1: number, z1: number, inside: (x: number, z: number) => boolean) => {
      for (let iz = Math.max(0, Math.floor((z0 + HALF) * LK)); iz <= Math.min(LN - 1, Math.floor((z1 + HALF) * LK)); iz++)
        for (let ix = Math.max(0, Math.floor((x0 + HALF) * LK)); ix <= Math.min(LN - 1, Math.floor((x1 + HALF) * LK)); ix++)
          if (inside((ix + 0.5) / LK - HALF, (iz + 0.5) / LK - HALF)) B[iz * LN + ix] = 1;
    };
    for (const b of blockers) {
      if ('r' in b) mark(b.x - b.r, b.z - b.r, b.x + b.r, b.z + b.r, (x, z) => Math.hypot(x - b.x, z - b.z) <= b.r);
      else mark(b.x - b.w / 2, b.z - b.d / 2, b.x + b.w / 2, b.z + b.d / 2, () => true);
    }
    // fences: a post on each fence tile, and the rails to the next ones
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      if (!W.hasFence(x, z)) continue;
      const cx = x - HALF + 0.5, cz = z - HALF + 0.5;
      mark(cx - 0.1, cz - 0.1, cx + 0.1, cz + 0.1, () => true);
      if (W.hasFence(x + 1, z)) mark(cx, cz - 0.05, cx + 1, cz + 0.05, () => true);
      if (W.hasFence(x, z + 1)) mark(cx - 0.05, cz, cx + 0.05, cz + 1, () => true);
    }
    const S = this.shelter;
    S.fill(0);
    for (let iz = 0; iz < LN; iz++) for (let ix = 0; ix < LN; ix++) {
      if (B[iz * LN + ix]) continue;
      for (let dz = -1; dz <= 1 && !S[iz * LN + ix]; dz++) for (let dx = -1; dx <= 1; dx++) {
        const jx = ix + dx, jz = iz + dz;
        if (jx >= 0 && jz >= 0 && jx < LN && jz < LN && B[jz * LN + jx]) { S[iz * LN + ix] = 1; break; }
      }
    }
    // what's left lying inside something new is gone
    for (let i = 0; i < B.length; i++) if (B[i] && this.litter[i]) { this.litter[i] = 0; this.litterDirty = true; }
  }

  /** The litter cell at a point (-1 off the map). */
  private cellAt(x: number, z: number) {
    const ix = Math.floor((x + HALF) * LK), iz = Math.floor((z + HALF) * LK);
    return ix < 0 || iz < 0 || ix >= LN || iz >= LN ? -1 : iz * LN + ix;
  }
  private blocked(x: number, z: number) { const c = this.cellAt(x, z); return c < 0 || this.block[c] === 1; }

  /**
   * A leaf that has come to rest may join the litter: always where it fetched up against something (`stopped`),
   * otherwise only some, and only a little in the open.
   */
  private settle(l: Leaf, stopped: boolean) {
    const c = this.cellAt(l.x, l.z);
    if (c < 0 || this.block[c]) return;
    if (!stopped && Math.random() > LITTER_KEEP) return;
    if (this.litter[c] >= (this.shelter[c] || stopped ? LITTER_FULL : LITTER_OPEN)) return;
    const n = ++this.litter[c];
    // (a cell keeps one palette: each newcomer has its fair chance of being the one it shows)
    if (Math.random() * n < 1) { this.lpal[c] = Math.max(0, PALETTES.findIndex((p) => p.includes(l.col))); this.lkind[c] = l.kind; }
    this.litterDirty = true;
  }

  /** The season (or a blend of two: the later one's name, and how much snow lies). */
  setSeason(S: Season) { this.season = S.label.toLowerCase() as SeasonName; this.snow = S.snow; }

  /**
   * `center`: the view's centre; `gale` 0..1 how windy a day it is; `wind` its strength; `run` the gust clock;
   * `px` render pixels per art pixel.
   */
  update(dt: number, center: THREE.Vector3, gale: number, wind: number, run: number, px: number, hours = 0) {
    dt = Math.max(0, Math.min(0.05, dt));
    this.t += dt;
    leafMat.uniforms.uPx.value = px;
    this.shed(dt, center, gale, run);
    if (gale > 0.05) { this.raiseDust(dt, center, gale, run); this.stir(dt, center, gale, run); }
    this.move(dt, gale, wind, run);
    this.thin(hours);
    this.draw();
    this.drawLitter();
  }

  /** A strong gust picks leaves up off the litter again: they skitter on downwind until something stops them. */
  private stir(dt: number, center: THREE.Vector3, gale: number, run: number) {
    let lifted = 0;
    const F = this.filled, start = Math.floor(Math.random() * F.length); // (from a different cell each time, so no corner is favoured)
    for (let k = 0; k < F.length; k++) {
      const c = F[(start + k) % F.length];
      if (lifted > 24 || this.live >= MAX * 0.8) break;
      if (this.litter[c] < 1) continue;
      const x = (c % LN + 0.5) / LK - HALF, z = (Math.floor(c / LN) + 0.5) / LK - HALF;
      if (Math.abs(x - center.x) > NEAR || Math.abs(z - center.z) > NEAR) continue;
      const g = gale * gustAt(x, z, run);
      if (g < 0.4 || !(Math.random() < (g - 0.4) * 2.5 * dt * Math.min(4, this.litter[c]))) continue;
      this.litter[c]--; this.litterDirty = true; lifted++;
      const l = this.pool[this.live++], pal = PALETTES[this.lpal[c]];
      l.x = x + (Math.random() - 0.5) / LK; l.z = z + (Math.random() - 0.5) / LK; l.y = this.world.groundAt(l.x, l.z) + 0.012;
      l.vx = l.vy = l.vz = 0; l.kind = this.lkind[c] as Kind; l.col = pal[Math.floor(Math.random() * pal.length)];
      l.life = 0.3; l.max = 6 + Math.random() * 4; l.ph = Math.random(); l.turn = 0; l.spin = (2 + Math.random() * 4) * (Math.random() < 0.5 ? -1 : 1);
      l.at = 1; l.stopped = false;
    }
  }

  /** The litter thins as the in-game hours pass (it rots and is trodden in): half gone in about LITTER_HALF hours. */
  private thin(hours: number) {
    if (hours <= 0) return;
    this.thinned += hours;
    if (this.thinned < 0.25) return;
    const k = Math.pow(0.5, this.thinned / LITTER_HALF), floor = this.thinned * 0.012;
    this.thinned = 0;
    for (const c of this.filled) { const v = this.litter[c] * k - floor; this.litter[c] = v < 0.5 ? 0 : v; }
    this.litterDirty = true;
  }

  /** Redraw the litter (a few times a second at most): each cell's leaves scattered in it, lying flat. */
  private drawLitter() {
    // (snow covers it: it's still there, under, when the snow goes)
    this.litterPts.visible = this.filled.length > 0 && this.snow < 0.5;
    if (!this.litterDirty || this.t - this.litterDrawn < 0.25) return;
    this.litterDirty = false; this.litterDrawn = this.t;
    const g = this.litterPts.geometry, W = this.world;
    const P = g.attributes.position as THREE.BufferAttribute, C = g.attributes.aCol as THREE.BufferAttribute, I = g.attributes.aInfo as THREE.BufferAttribute;
    const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
    let n = 0;
    this.filled = [];
    for (let c = 0; c < this.litter.length; c++) {
      const count = Math.floor(this.litter[c]);
      if (this.litter[c] <= 0) continue;
      this.filled.push(c);
      const ix = c % LN, iz = Math.floor(c / LN), pal = PALETTES[this.lpal[c]], kind = this.lkind[c] as Kind;
      for (let j = 0; j < count && n < LITTER_MAX; j++, n++) {
        const h1 = hash(c, j), h2 = hash(j + 7, c), h3 = hash(c + 3, j * 5);
        const x = (ix + h1) / LK - HALF, z = (iz + h2) / LK - HALF;
        const col = pal[Math.floor(h3 * pal.length)], shade = 0.78 + 0.22 * hash(c * 3, j); // (the older ones browner)
        P.setXYZ(n, x, W.groundAt(x, z) + 0.02, z);
        C.setXYZ(n, col.r * shade, col.g * shade, col.b * shade);
        const size = kind === Kind.Petal ? (h3 > 0.6 ? 3 : 2) : SIZE[kind];
        I.setXYZW(n, size, h1 < 0.3 ? -1 : 1, 1, kind === Kind.Needle ? 0.1 : kind === Kind.Leaf ? h2 : 0.3 + h2 * 0.69);
      }
    }
    g.setDrawRange(0, n);
    P.needsUpdate = C.needsUpdate = I.needsUpdate = true;
  }

  private shed(dt: number, center: THREE.Vector3, gale: number, run: number) {
    for (const t of this.trees) {
      if (Math.abs(t.x - center.x) > NEAR || Math.abs(t.z - center.z) > NEAR) continue;
      // snow lying on the boughs blows off them first; otherwise what the tree wears this season
      const snowy = this.snow > 0.5 && t.item !== 'bamboo';
      const shed: Shed = snowy ? [10, Kind.Snow, SNOW] : SHED[t.item][this.season];
      if (!shed) continue;
      const g = gustAt(t.x, t.z, run);
      // a still day lets a few go (none of the snow); each gust tears a flurry off
      const rate = shed[0] * (0.5 + 0.5 * t.r) * ((snowy ? 0 : 0.02) + gale * (0.12 + 1.6 * g * g));
      t.acc += rate * dt;
      while (t.acc >= 1) {
        t.acc -= 1;
        if (this.live >= MAX) { t.acc = 0; break; }
        const l = this.pool[this.live++];
        const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * t.r * 0.9;
        l.x = t.x + Math.cos(a) * rr; l.z = t.z + Math.sin(a) * rr;
        l.y = t.y + t.top * (0.45 + 0.5 * Math.random());
        l.vx = (Math.random() - 0.5) * 0.3; l.vy = 0; l.vz = (Math.random() - 0.5) * 0.3;
        l.kind = shed[1]; l.col = shed[2][Math.floor(Math.random() * shed[2].length)];
        l.life = 0; l.max = l.kind === Kind.Snow ? 1.2 + Math.random() * 1.6 : 9 + Math.random() * 7;
        l.ph = Math.random(); l.turn = Math.random() * 6.28; l.spin = (2 + Math.random() * 5) * (Math.random() < 0.5 ? -1 : 1);
        l.at = 0; l.stopped = false;
      }
    }
  }

  /** Dust lifting off dry dirt paths and gravel where a strong gust passes, streaming away low and thinning out. */
  private raiseDust(dt: number, center: THREE.Vector3, gale: number, run: number) {
    const dry = DUSTY[this.season] * (1 - Math.min(1, U.uWet.value * 4)) * (this.snow > 0.3 ? 0 : 1);
    if (dry <= 0) return;
    if (this.t - this.scanned > 1 || this.scanned < 0) {
      // (the paths change with edits: a quick look over the island every second keeps up)
      this.scanned = this.t; this.dusty = [];
      const W = this.world;
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        if (!W.hasLand(x, z)) continue;
        const s = W.surface(x, z);
        if (s === Surface.Dirt || s === Surface.Gravel) this.dusty.push(x - HALF + 0.5, z - HALF + 0.5, s === Surface.Gravel ? 1 : 0);
      }
    }
    for (let k = 0; k < this.dusty.length; k += 3) {
      const x = this.dusty[k], z = this.dusty[k + 1];
      if (Math.abs(x - center.x) > NEAR || Math.abs(z - center.z) > NEAR) continue;
      const g = gustAt(x, z, run), rate = 9 * dry * gale * Math.max(0, g - 0.12) * (this.dusty[k + 2] ? 0.4 : 1);
      if (!(Math.random() < rate * dt) || this.live >= MAX) continue;
      const l = this.pool[this.live++], colors = this.dusty[k + 2] ? GRAVEL_DUST : DIRT_DUST;
      l.x = x + Math.random() - 0.5; l.z = z + Math.random() - 0.5; l.y = this.world.groundAt(l.x, l.z) + 0.04;
      l.vx = WIND_DIR[0] * 0.8; l.vy = 0.1; l.vz = WIND_DIR[1] * 0.8;
      l.kind = Kind.Dust; l.col = colors[Math.floor(Math.random() * colors.length)];
      l.life = 0; l.max = 0.9 + Math.random() * 0.9; l.ph = Math.random(); l.turn = 0; l.spin = 0; l.at = 0; l.stopped = false;
    }
  }

  private move(dt: number, gale: number, wind: number, run: number) {
    const W = this.world, [wx, wz] = WIND_DIR, crowded = this.live > MAX * 0.7;
    for (let i = 0; i < this.live; i++) {
      const l = this.pool[i];
      l.life += dt * (l.at && crowded ? 2.5 : 1); // when the air is full, what lies on the ground goes sooner
      if (l.life >= l.max || l.y < -8) {
        if (l.at === 1 && l.kind <= Kind.Needle) this.settle(l, l.stopped); // (what lay still long enough may join the litter)
        this.pool[i] = this.pool[--this.live]; this.pool[this.live] = l; i--; continue;
      }
      const g = gustAt(l.x, l.z, run), blow = 0.25 * wind + gale * (0.5 + 1.9 * g);
      if (l.at === 0) {
        // carried downwind, sideways flutter, falling (or lifted in a gust)
        const k = 1 - Math.exp(-CATCH[l.kind] * dt), side = Math.sin(this.t * 2.2 + l.ph * 40) * 0.35 * (l.kind === Kind.Needle ? 0.3 : 1);
        const lift = l.kind === Kind.Needle ? 0 : gale * g * g * Math.max(0, Math.sin(this.t * 1.3 + l.ph * 23)) * 1.2;
        const flutter = Math.sin(this.t * 3.1 + l.ph * 17) * 0.25;
        l.vx += (wx * blow - wz * side - l.vx) * k;
        l.vz += (wz * blow + wx * side - l.vz) * k;
        l.vy += (-FALL[l.kind] + lift + flutter - l.vy) * k;
        l.x += l.vx * dt; l.y += l.vy * dt; l.z += l.vz * dt;
        l.turn += l.spin * dt * (0.6 + 0.6 * blow);
        if (l.kind === Kind.Snow || l.kind === Kind.Dust) continue;
        const water = W.waterAt(l.x, l.z), [tx, tz] = W.tileAt(l.x, l.z);
        if (Number.isFinite(water) && W.wetAt(l.x, l.z) > 0.6 && l.y <= water + 0.01) {
          l.at = 2; l.y = water + 0.005; l.life = Math.max(l.life, l.max - 8);
        } else if (W.hasLand(tx, tz)) {
          const ground = W.groundAt(l.x, l.z);
          if (l.y <= ground + 0.02) {
            // (landing inside a building, it's gone; otherwise it lies a few seconds, then joins the litter)
            if (this.blocked(l.x, l.z)) { l.life = l.max; continue; }
            l.at = 1; l.y = ground + 0.012; l.life = Math.max(l.life, l.max - 4);
          }
          else l.y = Math.min(l.y, ground + 9);
        } else l.life = Math.max(l.life, l.max - 2.5); // blown out over the edge: gone into the distance
      } else if (l.at === 1) {
        // lying: the next strong gust sends it skittering on in little hops
        const push = gale * g - 0.35;
        if (push > 0 && l.kind !== Kind.Needle) {
          const sp = push * 1.6 * (0.6 + 0.8 * l.ph), nx = l.x + wx * sp * dt, nz = l.z + wz * sp * dt;
          // it fetches up against walls, rocks, trunks and fences, and at the foot of a rise: that's where it piles
          if (this.blocked(nx, nz) || W.groundAt(nx, nz) - W.groundAt(l.x, l.z) > 0.2) { l.life = l.max; l.stopped = true; continue; }
          l.x = nx; l.z = nz; l.turn += l.spin * dt * 0.5;
          const [tx, tz] = W.tileAt(l.x, l.z), water = W.waterAt(l.x, l.z);
          if (Number.isFinite(water) && W.wetAt(l.x, l.z) > 0.6) { l.at = 2; l.y = water + 0.005; }
          else if (!W.hasLand(tx, tz)) { l.at = 0; l.vx = wx * sp; l.vz = wz * sp; l.vy = 0; } // blown off the island's edge
          else l.y = W.groundAt(l.x, l.z) + 0.012 + Math.abs(Math.sin(this.t * 9 + l.ph * 30)) * 0.04 * Math.min(1, push * 3);
        }
      } else {
        // floating: drifts with the current and the wind
        const [fx, fz] = W.flowAt(l.x, l.z), drift = 0.05 + 0.08 * blow;
        const nx = l.x + (fx * 0.55 + wx * drift) * dt, nz = l.z + (fz * 0.55 + wz * drift) * dt, y = W.waterAt(nx, nz);
        if (Number.isFinite(y) && W.wetAt(nx, nz) > 0.6) { l.x = nx; l.z = nz; l.y = y + 0.005; }
        l.turn += dt * 0.4 * Math.sign(l.spin);
      }
    }
  }

  private draw() {
    const g = this.points.geometry;
    const P = g.attributes.position as THREE.BufferAttribute, C = g.attributes.aCol as THREE.BufferAttribute, I = g.attributes.aInfo as THREE.BufferAttribute;
    for (let i = 0; i < this.live; i++) {
      const l = this.pool[i];
      // lying flat it shows its face (a shade darker, out of the light, as it browns at the end)
      const face = l.at ? (l.ph < 0.3 ? -1 : 1) : Math.cos(l.turn);
      const dust = l.kind === Kind.Dust, u = l.life / l.max;
      const fade = dust ? Math.min(1, u * 5, (1 - u) * 1.6) * 0.5
        : l.at === 1 ? 1 : Math.min(1, l.life / 0.25, (l.max - l.life) / (l.kind === Kind.Snow ? 0.8 : 1.5));
      // (some petals come off two together: a 3-px cross; a puff of dust spreads as it goes)
      const size = dust ? 3 + Math.floor(u * 5) : l.kind === Kind.Snow ? (l.ph < 0.4 ? 2 : 1) : l.kind === Kind.Petal && l.ph > 0.6 ? 3 : SIZE[l.kind];
      P.setXYZ(i, l.x, l.y, l.z); C.setXYZ(i, l.col.r, l.col.g, l.col.b);
      // (the shape seed: needles always a line, petals never; dust is drawn as a puff)
      I.setXYZW(i, size, face, Math.max(0, fade), dust ? -1 : l.kind === Kind.Needle ? 0.1 : l.kind === Kind.Leaf ? l.ph : 0.3 + l.ph * 0.69);
    }
    g.setDrawRange(0, this.live);
    this.points.visible = this.live > 0;
    P.needsUpdate = C.needsUpdate = I.needsUpdate = true;
  }
}

/** The trees that can shed, from the placed objects: where each crown is, the ground under it, its size. */
export function shedders(models: readonly { item: string; x: number; z: number; crown?: { x: number; z: number; r: number; top: number } }[],
  canopyOf: (item: string) => number | undefined, world: World, scale: number): Shedder[] {
  const out: Shedder[] = [];
  for (const m of models) {
    if (!SHED[m.item]) continue;
    const size = canopyOf(m.item) ?? 0.5;
    const x = m.x + (m.crown?.x ?? 0), z = m.z + (m.crown?.z ?? 0);
    out.push({ item: m.item, x, z, y: world.groundAt(m.x, m.z), r: m.crown ? m.crown.r * 0.85 : size * 0.8,
      top: m.crown?.top ?? (TOP[m.item] ?? 1.5) * (m.item === 'bush' || m.item === 'camellia' ? 1 : scale), acc: Math.random() });
  }
  return out;
}
