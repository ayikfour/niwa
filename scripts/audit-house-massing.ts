/** Seeded silhouettes, fitted garden ranges and actual model geometry. No browser or GPU needed. */
import * as THREE from 'three';
import { houseMassing, upperPoint } from '../src/objects/house/massing';
import { blocksOf, connected, partition, type Block } from '../src/objects/house/blocks';
import { planTown } from '../src/objects/house/town';
import { isDoor } from '../src/objects/house/openings';
import type { HouseSite } from '../src/objects/house/site';
Object.assign(globalThis, {
  location: { search: '' },
  OffscreenCanvas: class {
    constructor(public width: number, public height: number) {}
    getContext() { return { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }; }
  },
});
const { makeRng } = await import('../src/render/shared');
const { buildTownHouse, buildTownFromPlan } = await import('../src/objects/house/townMesh');
const { World } = await import('../src/world/world');
const { Objects } = await import('../src/world/objects');
const { SEASONS } = await import('../src/world/seasons');
const { disposeStatic } = await import('../src/objects/mergeStatic');
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;
let plans = 0, models = 0, vertices = 0, gardenEntries = 0;
const styles = new Set<string>();

for (let seed = 0; seed < 80; seed++) for (let w = 2; w <= 6; w++) for (let d = 2; d <= 6; d++) for (let h = 1; h <= 3; h++) {
  const blocks = [{ i: 0, j: 0, w, d, h }], shape = houseMassing(blocks, seed), identity = houseMassing([{ ...blocks[0], w: 6, d: 6 }], seed);
  styles.add(`${shape.kind}/${shape.hand}`);
  assert(shape.kind === identity.kind && shape.hand === identity.hand, 'resize changes the seed identity');
  const cells = new Uint8Array(w * d);
  for (const p of shape.parts) {
    assert(p.w > 0 && p.d > 0 && p.i >= 0 && p.j >= 0 && p.i + p.w <= w && p.j + p.d <= d, 'part outside reserved lot');
    for (let j = p.j; j < p.j + p.d; j++) for (let i = p.i; i < p.i + p.w; i++) cells[j * w + i]++;
  }
  assert(cells.every((v) => v === 1), 'garden and body overlap or leave unplanned lot cells');
  assert(connected(shape.parts.filter((p) => !p.court)), 'rooms become disconnected');
  if (shape.parts.length > 1) {
    const [rear, wing, garden] = shape.parts;
    assert(garden.court && garden.h === 0 && wing.h <= rear.h, 'invalid garden range');
    assert(garden.j + garden.d === d && (garden.i === 0 || garden.i + garden.w === w), 'notch is enclosed instead of opening at a corner');
  } else {
    const p = planTown(makeRng(seed), h, w, d, undefined, undefined, 'main', shape.hand), u = p.upper;
    assert(!!u === (h > 1), 'upper range does not follow storey count');
    if (u) {
      assert(u.hw < p.hw && u.hd < p.hd, 'upper range has not stepped back');
      assert(Math.abs(u.cx - p.cx) + u.hw <= p.hw + 1e-8 && Math.abs(u.cz - p.cz) + u.hd <= p.hd + 1e-8, 'unsupported upper floor');
      assert(u.collarY < p.levels[1].head - 0.18, 'collar consumes the upper windows');
      assert(!p.balcony, 'balcony buried by lower roof');
      for (const wall of p.levels[1].sides) for (const bay of wall) if (bay.hole)
        assert(bay.hole.y0 > u.collarY && bay.hole.y1 - bay.hole.y0 >= 0.179, 'window buried by collar');
      const [x, z] = upperPoint(p, p.cx + p.hw, p.cz + p.hd);
      assert(near(x, u.cx + u.hw) && near(z, u.cz + u.hd), 'upper lights use another frame');
    }
  }
  plans++;
}
assert(styles.size === 4, 'both silhouettes and both orientations must occur');

// World sites and models must use the same seed, ranges, rotations and local terrain cells.
for (const seed of [0, 1, 2, 4]) for (const rot of [0, 1, 2, 3]) for (const [w, d, h] of [[2, 2, 2], [3, 3, 1], [3, 3, 2], [4, 4, 3], [6, 6, 2]]) {
  const W = new World(), objects = new Objects(W, SEASONS.spring);
  const rec = objects.rec('townhouse', 0, 0, rot, seed); rec.b = [0, 0, w, d, h];
  [rec.x, rec.z] = Objects.snapCenter(rec.item, 0, 0, rot, rec);
  const footprint = Objects.footprint(rec.item, rec.x, rec.z, rot, rec);
  for (const [x, z] of footprint) {
    W.pinned[W.idx(x, z)] = 1;
    if (h === 3) W.h[W.idx(x, z)] = x % 2 ? 1 : 0;
  }
  W.updatePlateau();
  const blocks = blocksOf(rec), shape = houseMassing(blocks, seed), sites = objects.houseSitesFor(rec);
  assert(footprint.length === w * d, 'notch releases part of the editable lot');
  assert(sites.length === shape.parts.length, 'world and renderer disagree about massing');
  shape.parts.forEach((part, k) => {
    const site = sites[k];
    assert(site.under?.length === part.w * part.d, 'terrain cells use the whole lot instead of their own range');
    assert(site.sides.every((s, d) => s.tiles.length === (d % 2 ? part.d : part.w)), 'side tiles use the wrong frame');
    if (part.court) { assert(!site.extra, 'garden grows a storey'); return; }
    const p = planTown(makeRng(seed), part.h + (site.extra ?? 0), part.w, part.d, undefined, site, k ? 'wing' : 'main', shape.parts.length === 1 ? shape.hand : undefined);
    if (p.upper) {
      const model = buildTownFromPlan(p, makeRng(seed));
      assert(model.lights.length > 0 && model.lights.every((v) => model.box!.clone().expandByScalar(0.3).containsPoint(v)), 'stepped lights float beyond their house');
      disposeStatic(model.root);
    }
    if (shape.parts.length > 1) {
      assert(site.fitted, 'notched ranges miss their fitted contact');
      assert(site.sides.some((s) => s.tiles.includes('garden')), 'rooms do not recognize their own pocket garden');
      for (const side of site.sides) if (side.join) assert(p.joined[site.sides.indexOf(side)], 'wing lost its fitted contact');
      if (p.entry) {
        const side = p.levels[0].sides[p.entry.d];
        assert(isDoor(side[p.entry.bay].hole), 'main entrance is missing');
        if (p.entry.d === 0 && k === 0) gardenEntries++;
      }
    }
  });
  const m = buildTownHouse(seed, makeRng(seed), blocks, sites);
  assert(!m.box!.isEmpty() && m.lights.every((v) => v.toArray().every(Number.isFinite)), 'invalid model bounds or lights');
  m.root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const a = o.geometry.attributes.position;
    assert(Array.from(a.array).every(Number.isFinite), `non-finite geometry seed ${seed}, ${w}x${d}`);
    assert(new THREE.Box3().setFromObject(o).intersectsBox(m.box!), 'garden absent from selectable bounds');
    vertices += a.count;
  });
  // Save-shaped data and rebuilds reproduce the same complete geometry, without storing generated ranges.
  const copy = JSON.parse(JSON.stringify(rec)), again = houseMassing(blocksOf(copy), copy.seed);
  assert(JSON.stringify(again) === JSON.stringify(shape), 'save round trip changes silhouette');
  assert(rec.b.length === 5, 'generated ranges leaked into editable blocks');
  disposeStatic(m.root); models++;
}
assert(gardenEntries > 0, 'recessed garden entrances are never usable');

// Party boundaries stay flush even when this seed withdraws its upper end elsewhere.
for (const hand of [1, 3] as const) {
  const site: HouseSite = { sides: [0, 1, 2, 3].map((d) => ({ party: d === hand, tiles: Array(3).fill(d === hand ? 'house' : 'open') })) as HouseSite['sides'] };
  const p = planTown(makeRng(0), 2, 3, 3, undefined, site, 'main', hand), u = p.upper!;
  assert(near(hand === 1 ? u.cx + u.hw : u.cx - u.hw, hand === 1 ? p.cx + p.hw : p.cx - p.hw), 'stepped upper wall pulls away from party boundary');
}
const legacy: Block[] = [{ i: 0, j: 0, w: 4, d: 3, h: 2 }, { i: 3, j: 2, w: 2, d: 3, h: 1 }];
assert(JSON.stringify(houseMassing(legacy, 1).parts) === JSON.stringify(partition(legacy)), 'legacy joined save changed');
console.log(`${plans} seeded layouts · ${models} models · ${vertices.toLocaleString()} finite vertices`);
console.log('Both silhouettes and orientations, resizing, reserved gardens, fitted sites, terrain, lights, saves and legacy houses pass.');
