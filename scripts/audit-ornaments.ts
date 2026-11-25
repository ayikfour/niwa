/** Actual ornament mesh bounds and appearance, without a WebGL renderer. npm run audit:ornaments. */
import * as THREE from 'three';
import { planTown } from '../src/objects/house/town';
import { isGroundProp, planProps, propBounds, propCost, type Prop, type PropCtx } from '../src/objects/house/props';
import type { Mats } from '../src/objects/house/houseMesh';
import type { HouseSite } from '../src/objects/house/site';

// Texture generation only needs an image buffer; no canvas drawing or GPU is used by this geometry audit.
Object.assign(globalThis, {
  location: { search: '' },
  OffscreenCanvas: class {
    constructor(public width: number, public height: number) {}
    getContext() { return { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }; }
  },
});
const { drawProp } = await import('../src/objects/house/propsMesh');
const { makeRng } = await import('../src/render/shared');
const material = new THREE.MeshBasicMaterial({ color: '#888888' });
const roof = { top: material, edge: material, ridge: material, gable: material, slat: material };
const mats: Mats = { timber: material, plaster: material, board: material, lower: material, amado: material, deck: material, lattice: material, noren: null, roof, skirt: roof };
let meshes = 0, ornaments = 0;
const kinds = new Set<string>();
const fail = (message: string) => { throw new Error(message); };
const dispose = (root: THREE.Object3D) => root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
function draw(p: Prop, L = { floor: 0.16, head: 1.16, plate: 1.6 }, roofY = 1.5) {
  const root = new THREE.Group();
  const lights = drawProp(root, p, L, mats, roofY);
  if (lights.some((v) => ![v.x, v.y, v.z].every(Number.isFinite))) fail('non-finite ornament light');
  root.updateMatrixWorld(true);
  return root;
}

for (let seed = 0; seed < 500; seed++) for (const [w, d, h] of [[2, 2, 1], [3, 4, 2], [6, 6, 3]]) {
  const site: HouseSite = { sides: [w, d, w, d].map((n, side) => ({ party: false, tiles: Array.from({ length: n }, (_, k) => side === 2 && k > 0 && k < n - 1 ? 'garden' : 'open') })) as HouseSite['sides'] };
  const plan = planTown(makeRng(seed), h, w, d, undefined, site);
  const tier = plan.levels[0].tier, roofY = tier ? tier.y - tier.slope * 0.4 : plan.levels[0].plate;
  for (const p of plan.props) {
    kinds.add(p.kind); ornaments++;
    const root = draw(p, plan.levels[p.level], roofY), bounds = propBounds(p, plan.levels[p.level], roofY);
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      meshes++;
      const b = new THREE.Box3().setFromObject(o), eps = 1e-5;
      if (!bounds.some((a) => b.min.x >= a.x0 - eps && b.max.x <= a.x1 + eps && b.min.y >= a.y0 - eps && b.max.y <= a.y1 + eps && b.min.z >= a.z0 - eps && b.max.z <= a.z1 + eps)) {
        fail(`${p.kind} exceeds reserved bounds: seed ${seed}, ${w}×${d}, mesh ${JSON.stringify({ min: b.min, max: b.max })}`);
      }
    });
    dispose(root);
  }
}
if (kinds.size !== 12) fail(`missing ornament mesh coverage: ${[...kinds].join(', ')}`);

// Reflowing a collection keeps each existing item's shape and colour, even when its neighbour count changes.
function detail(root: THREE.Object3D) {
  const parts: unknown[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const color = (o.material as THREE.MeshBasicMaterial).color?.getHexString();
    parts.push([Array.from(o.geometry.attributes.position.array), o.rotation.toArray(), o.position.y, o.position.z, color]);
  });
  return parts;
}
for (let seed = 0; seed < 100; seed++) for (const kind of ['pots', 'laundry'] as const) {
  const p: Prop = { kind, seed, d: 0, level: kind === 'pots' ? 0 : 1, x: 0, w: 0.4, n: 1, tone: '#2f5b47' };
  const one = draw(p), many = draw({ ...p, w: 1.25, n: 4 });
  const skip = kind === 'laundry' ? 3 : 0, a = detail(one).slice(skip), b = detail(many).slice(skip, skip + a.length);
  if (JSON.stringify(a) !== JSON.stringify(b)) fail(`${kind} changes its first item's appearance when reflowed: seed ${seed}`);
  dispose(one); dispose(many);
}

// A level part of a wall remains usable when a different part drops away; every entrance stays clear.
const c: PropCtx = {
  levels: [{ floor: 0.16, head: 1.16, plate: 1.6, sides: Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => ({ fill: 'board' as const }))) }],
  lens: [4, 4, 4, 4], room: [0.7, 0.7, 0.7, 0.7], entry: { d: 0, bay: 0 }, shop: false, role: 'main',
  balcony: null, veranda: null, sidePent: null, free: () => true, supported: () => true, roofY: 1.5,
};
c.levels[0].sides[0][0] = { fill: 'board', hole: { type: 'koshido', w: 0.6, dx: 0, y0: 0, y1: 1.1 } };
let retained = 0;
const spent = { sparse: 0, normal: 0, busy: 0 };
for (let seed = 0; seed < 300; seed++) {
  const rng = makeRng(seed), rolls = Array.from({ length: 14 }, () => rng());
  for (const [density, value] of [['sparse', 0.1], ['normal', 0.5], ['busy', 0.9]] as const) {
    const r = [...rolls]; r[2] = value;
    spent[density] += planProps(c, r).props.reduce((sum, p) => sum + propCost(p), 0);
  }
  const partial = planProps({ ...c, supported: (d, x0) => d !== 0 || x0 >= 0 }, rolls);
  for (const p of partial.props.filter((p) => isGroundProp(p) && p.d === 0)) {
    if (p.x - p.w / 2 < 0) fail('ornament placed on the unsupported half of a wall');
    retained++;
  }
  const none = planProps({ ...c, supported: () => false }, rolls);
  if (none.props.some(isGroundProp)) fail('ground ornaments remain on a wholly unsupported site');
}
if (!retained) fail('no ornaments retained on the level half of a wall');
if (!(spent.sparse < spent.normal && spent.normal < spent.busy)) fail('density does not produce progressively fuller arrangements');
console.log(`${ornaments} ornaments · ${meshes} meshes · all 12 kinds fit their reserved bounds`);
console.log(`200 collection reflows preserve appearance · ${retained} props retained on partly level walls`);
console.log('Sparse, normal and busy arrangements use progressively more decoration.');
