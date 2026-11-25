/** Integration checks for house sites, approaches, supports and ecology. No browser/GPU required. */
import * as THREE from 'three';
import type { Rec } from '../src/world/objects';
import type { HouseSite } from '../src/objects/house/site';
import type { TownPlan } from '../src/objects/house/town';
import type { Mats } from '../src/objects/house/houseMesh';
Object.assign(globalThis, {
  location: { search: '' },
  OffscreenCanvas: class {
    constructor(public width: number, public height: number) {}
    getContext() { return { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }; }
  },
});
const { World, Surface, HALF } = await import('../src/world/world');
const { Objects } = await import('../src/world/objects');
const { SEASONS } = await import('../src/world/seasons');
const { makeRng } = await import('../src/render/shared');
const { planTown } = await import('../src/objects/house/town');
const { houseSiteKey, sideAxes } = await import('../src/objects/house/site');
const { foundationCells, groundDrop, localTile, sidePoint, sideTile, verandaSupports } = await import('../src/objects/house/terrain');
const { buildHouseGround, buildVeranda } = await import('../src/objects/house/terrainMesh');
const mat = new THREE.MeshBasicMaterial();
const roof = { top: mat, edge: mat, ridge: mat, gable: mat, slat: mat };
const mats: Mats = { timber: mat, plaster: mat, board: mat, lower: mat, amado: mat, deck: mat, lattice: mat, noren: null, roof, skirt: roof };
const assert = (ok: unknown, label: string) => { if (!ok) throw new Error(label); };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;
let plans = 0, geometry = 0, mixtures = 0, raisedDecks = 0;
function checkMesh(g: THREE.Object3D) {
  g.updateMatrixWorld(true);
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const b = new THREE.Box3().setFromObject(o), p = o.geometry.attributes.position;
    assert([...b.min.toArray(), ...b.max.toArray(), ...Array.from(p.array)].every(Number.isFinite), 'non-finite terrain geometry');
    const size = b.getSize(new THREE.Vector3());
    assert([size.x, size.y, size.z].filter((v) => v > 0).length >= 2, 'collapsed terrain face');
    if (o.geometry instanceof THREE.BoxGeometry) {
      const q = o.geometry.parameters;
      assert(q.width > 0 && q.height > 0 && q.depth > 0, `inverted construction box: ${JSON.stringify(q)}`);
    }
    o.geometry.dispose(); geometry++;
  });
}
function checkPlan(p: TownPlan, site: HouseSite) {
  plans++;
  for (const a of p.accesses) {
    assert(a.w > 0 && a.end > a.landing && a.landing > 0, 'invalid approach dimensions');
    const t = sideTile(p, a.d, a.x), outside = site.sides[a.d].terrain![t];
    assert(outside.clear, 'entrance into water, a fence, another building or off the island');
    assert(outside.height < p.levels[0].floor * p.scale, 'entrance buried in a bank');
    if (a.end > p.inset[a.d]) {
      assert(near(a.ground * p.scale, outside.height), 'stair foot misses outside ground');
      assert(a.end <= p.inset[a.d] + 0.51 / p.scale, 'stairs exceed their clear approach tile');
      const left = sideTile(p, a.d, a.x - a.w / 2), right = sideTile(p, a.d, a.x + a.w / 2);
      for (let k = left; k <= right; k++) assert(site.sides[a.d].terrain![k].clear, 'stair width crosses an obstruction');
    }
    let last = p.levels[0].floor;
    for (const s of a.steps) {
      assert(s.to > s.from && s.top < last && s.top > a.ground, 'stairs do not descend continuously to the ground');
      last = s.top;
    }
  }
  const cells = foundationCells(p);
  if (cells.some((c) => c.kind === 'stone') && cells.some((c) => c.kind === 'timber')) mixtures++;
  for (const c of cells) {
    const x = (c.x0 + c.x1) / 2, z = (c.z0 + c.z1) / 2;
    assert(near(c.bottom, -groundDrop(p, x, z)), 'foundation misses its own terrain cell');
    assert((c.kind === 'timber') === (-c.bottom * p.scale > 0.8), 'foundation material depends on another terrain cell');
  }
  if (p.veranda) {
    const supports = verandaSupports(p);
    if (supports.some((s) => s.rail)) raisedDecks++;
    for (const s of supports) {
      const [x, z] = sidePoint(p, p.veranda.d, s.x, s.z);
      assert(near(s.bottom * p.scale, -(site.under?.[localTile(p, x, z)] ?? 0)), 'veranda post misses local ground');
    }
  }
}

for (const rot of [0, 1, 2, 3]) for (const [w, d] of [[2, 3], [3, 4], [6, 3]]) {
  for (const kind of ['flat', 'lower-path', 'bank', 'fence', 'water', 'rim', 'mixed'] as const) {
    const W = new World(), objects = new Objects(W, SEASONS.spring);
    const rec: Rec = { id: 1, item: 'townhouse', x: 0, z: 0, rot, seed: 0, b: [0, 0, w, d, 2] };
    [rec.x, rec.z] = Objects.snapCenter(rec.item, 0, 0, rot, rec);
    const { along, out } = sideAxes(rot, 0);
    const tile = (i: number, j: number): [number, number] => [Math.floor(rec.x + along[0] * (i + 0.5 - w / 2) + out[0] * (j + 0.5 - d / 2) + HALF), Math.floor(rec.z + along[1] * (i + 0.5 - w / 2) + out[1] * (j + 0.5 - d / 2) + HALF)];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const at = W.idx(...tile(i, j)); W.pinned[at] = 1;
      if (kind === 'mixed') W.h[at] = i === w - 1 ? 2 : i === 0 ? 0 : 1;
    }
    // Always a garden behind, including a garden on a lower terrace.
    for (let i = 0; i < w; i++) {
      const front = W.idx(...tile(i, d)), back = W.idx(...tile(i, -1));
      W.surf[front] = Surface.Stone; W.surf[back] = Surface.Gravel;
      if (kind === 'lower-path') { W.h[front] = -1; W.h[back] = -1; }
      if (kind === 'bank') W.h[front] = 1;
      if (kind === 'fence') W.fence[front] = 1;
      if (kind === 'water') W.surf[front] = Surface.Water;
      if (kind === 'rim') W.land[front] = 0;
    }
    for (let j = 0; j < d; j++) W.surf[W.idx(...tile(-1, j))] = Surface.Dirt;
    W.solveWater(); W.updatePlateau();
    objects.environmentAt = () => ({ moisture: 0.8, shade: 0.6 });
    // Seed 0 is the stepped preset: its ground floor retains this complete rectangular terrain fixture.
    const site = objects.houseSitesFor(rec)[0];
    if (kind === 'lower-path') {
      assert(site.sides[0].tiles.every((e) => e === 'path'), 'lower path loses its surface identity');
      assert(site.sides[2].tiles.every((e) => e === 'garden'), 'lower garden loses its surface identity');
    }
    for (let seed = 0; seed < 30; seed++) {
      const p = planTown(makeRng(seed), 1 + seed % 3, w, d, undefined, site);
      checkPlan(p, site);
      if (kind === 'lower-path') assert(p.veranda?.d === 2, 'lower garden loses its veranda');
      if (['bank', 'fence', 'water', 'rim'].includes(kind)) assert(p.entry?.d === 3, 'house ignores its reachable side approach');
      if (seed === 0) {
        const g = new THREE.Group(); buildHouseGround(g, p, mats); checkMesh(g);
        if (p.veranda) {
          const deck = new THREE.Group(); buildVeranda(deck, p, mats);
          for (const s of verandaSupports(p)) {
            const foot = deck.children.find((o) => o instanceof THREE.Mesh && o.geometry instanceof THREE.BoxGeometry && near(o.geometry.parameters.width, 0.16) && near(o.geometry.parameters.height, 0.08) && near(o.position.x, s.x));
            assert(foot && near(foot.position.y - 0.04, s.bottom), 'rendered veranda footing floats above the terrain');
          }
          checkMesh(deck);
        }
      }
    }
    if (kind === 'flat') {
      const old = houseSiteKey(site), front = W.idx(...tile(0, d)); W.h[front] = -1; W.updatePlateau();
      assert(houseSiteKey(objects.houseSitesFor(rec)[0]) !== old, 'outside terrain edit does not invalidate the model');
    }
  }
}
assert(mixtures > 0 && raisedDecks > 0, 'mixed foundations or raised verandas never generated');

// Older saved wings still have continuous support beneath the wall extending under the main roof.
{
  const site: HouseSite = { under: [0.75, 0.75, 0.75, 0.75], sides: [0, 1, 2, 3].map((d) => ({ party: false, tiles: Array(2).fill(d === 1 ? 'house' : 'open'), join: d === 1 ? 'wing' : undefined })) as HouseSite['sides'] };
  const p = planTown(makeRng(1), 1, 2, 2, undefined, site, 'wing'), cells = foundationCells(p);
  assert(near(Math.max(...cells.map((c) => c.x1)), p.cx + p.hw), 'legacy wing plinth stops short of its wall');
}

// A live house rebuilds when its approach is fenced or its ecology changes.
{
  const W = new World(), objects = new Objects(W, SEASONS.spring);
  const rec = objects.rec('townhouse', 0.5, 0.5, 0, 1);
  const fp = Objects.footprint(rec.item, rec.x, rec.z, 0);
  for (const [x, z] of fp) W.pinned[W.idx(x, z)] = 1;
  const x0 = Math.min(...fp.map(([x]) => x)), z1 = Math.max(...fp.map(([, z]) => z));
  for (let x = x0; x < x0 + 3; x++) W.surf[W.idx(x, z1 + 1)] = Surface.Dirt;
  W.updatePlateau();
  let damp = 0;
  objects.environmentAt = () => ({ moisture: damp, shade: damp });
  objects.add(rec);
  const old = objects.modelOf(rec.id)!, before = objects.houseSitesFor(rec).map(houseSiteKey).join('/');
  for (let x = x0; x < x0 + 3; x++) W.fence[W.idx(x, z1 + 1)] = 1;
  objects.reconsider([-3, -3, 3, 3]); objects.update(0);
  assert(objects.modelOf(rec.id) !== old, 'live model did not react to a blocked approach');
  assert(objects.houseSitesFor(rec).map(houseSiteKey).join('/') !== before, 'fence is absent from the site cache key');
  const dry = objects.modelOf(rec.id)!; damp = 0.8;
  objects.reconsider([-3, -3, 3, 3]); objects.update(0);
  assert(objects.modelOf(rec.id) !== dry, 'live model did not react to moisture or shade');
  objects.clear();
}
console.log(`${plans} terrain plans · all rotations · ${geometry} meshes checked`);
console.log(`${mixtures} mixed foundations · ${raisedDecks} raised verandas with grounded supports`);
console.log('Lower terraces, clear stair approaches, banks, fences, water, island edges and live updates pass.');
