/** Bridge topology, stone bearings, picking, previews and save migration; runs without a browser/GPU. */
import * as THREE from 'three';
Object.assign(globalThis, {
  location: { search: '' },
  OffscreenCanvas: class {
    constructor(public width: number, public height: number) {}
    getContext() { return { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }; }
  },
});
const { World, Surface, N, HN, K, HALF: WORLD_HALF, DIRS } = await import('../src/world/world');
const { Editor } = await import('../src/world/edit');
const { Objects } = await import('../src/world/objects');
const { SEASONS } = await import('../src/world/seasons');
const { BridgeKind, DECK, LANDING, bankHeight, bankMouths, bridgeProfiles, bridgeArmSections, armHeight, joinedDeck, straightDeck, deckSurface, pickDeck, bridgeUnderpass } = await import('../src/world/bridges');
const { stoneBridgeLayout, pickStoneDeck, STONE_MAX_GRADE } = await import('../src/world/stoneBridge');
const { stoneSlabGeometry, stoneArchGeometry, stoneArchRingGeometry, stoneParapetGeometry, stoneCopingGeometry, ARCH_STONES } = await import('../src/world/stoneBridgeMesh');
const { Features } = await import('../src/world/features');
const { stonePierGeometry, stonePierOutline } = await import('../src/world/stonePierMesh');
const { bridgeSupports } = await import('../src/world/bridgeSupports');
const { timberArchGeometry } = await import('../src/world/timberBridgeArch');
const { archSoffit } = await import('../src/world/bridgeArch');
const { WaterLife } = await import('../src/world/waterLife');
const { TUNE } = await import('../src/tune');
const { writeSave, readSave } = await import('../src/world/save');
const { History } = await import('../src/tools/history');
const { Tools } = await import('../src/tools/tools');
const { GridStroke } = await import('../src/tools/gridStroke');
type Tile = [number, number];
const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const close = (a: number, b: number) => Math.abs(a - b) < 1e-5;
let layouts = 0, meshes = 0, archMeshes = 0, landings = 0, detailChecks = 0;
function fixture(length: number, axis = 0, lanes = 1) {
  const W = new World(), O = new Objects(W, SEASONS.spring), E = new Editor(W, O);
  const tile = (i: number, j = 0): Tile => axis === 0 ? [12 + i, 20 + j] : [20 + j, 12 + i];
  for (let i = 1; i <= length; i++) for (let j = 0; j < lanes; j++) W.surf[W.idx(...tile(i, j))] = Surface.Water;
  W.solveWater();
  return { W, O, E, tile, route: (j = 0) => Array.from({ length: length + 2 }, (_, i) => tile(i, j)) };
}
// Stone entrances follow banks; only low crossings need an interior crown.
let elevationLayouts=0;
for(const axis of [0,1])for(const length of [1,2,6])for(const raised of [0,4])for(const lanes of [1,2]) {
  const {W,E,route,tile}=fixture(length,axis,lanes);
  if(raised)for(const i of [-1,0,length+1,length+2])for(let lane=-1;lane<=lanes;lane++)W.h[W.idx(...tile(i,lane))]=raised;
  W.solveWater();
  for(let lane=0;lane<lanes;lane++){assert(E.bridge(route(lane),false,BridgeKind.Stone),`elevation ${axis}/${length}/${raised}/${lanes}: ${E.bridgeProblem}`);W.updatePlateau();}
  W.resettle();W.updatePlateau();
  const profiles=bridgeProfiles(W),layout=stoneBridgeLayout(W,profiles),d=axis?2:0;
  assert(!layout.problem,`elevation layout ${axis}/${length}/${raised}/${lanes}: ${layout.problem}`);
  const bank=bankHeight(W,...tile(0));
  for(let lane=0;lane<lanes;lane++) {
    const first=profiles.get(W.idx(...tile(1,lane)))!,last=profiles.get(W.idx(...tile(length,lane)))!;
    assert(first.faces[d^1]-bank<0.15&&last.faces[d]-bank<0.15,'stone entrance still has the blanket masonry lift');
    if(raised)assert([...profiles.values()].every(p=>close(p.center,bank)),'high-cliff stone crossing gains an unnecessary crown');
    else assert(Math.max(...[...profiles.values()].map(p=>p.center))>first.faces[d^1]+0.1,`low river crossing has no interior clearance ${axis}/${length}/${lanes}: ${JSON.stringify([...profiles.values()])} water=${W.waterAt(tile(1)[0]-WORLD_HALF+0.5,tile(1)[1]-WORLD_HALF+0.5)}`);
    for(const p of profiles.values())for(const side of [d,d^1])assert(Math.abs(p.center-p.faces[side])*2<=STONE_MAX_GRADE+1e-5,'clearance crown exceeds stone grade');
    if(lane)for(let i=1;i<=length;i++)assert(joinedDeck(W,profiles,profiles.get(W.idx(...tile(i,0)))!,axis?0:2),'clearance crown separates wide lanes');
  }
  for(const s of layout.slabs) {
    const [ax,az]=DIRS[s.direction];
    for(let i=0;i<=20;i++) {
      const u=(i/20-0.5)*s.length,x=s.x+ax*u,z=s.z+az*u,water=W.waterAt(x,z);
      if(Number.isFinite(water)&&W.wetAt(x,z)>0.3)assert(s.top+s.rise*u/s.length-0.16>=water+0.025-1e-5,'lowered stone slab touches water');
    }
  }
  elevationLayouts++;
}
console.log(`${elevationLayouts} bank-height stone layouts · short/long, low water/high cliffs, both axes and widths.`);
// A road can request a crown without raising either entrance; erasure restores the flat profile.
for (const axis of [0,1]) for (const lanes of [1,2]) {
  const {W,E,route,tile}=fixture(6,axis,lanes);
  W.surf.fill(Surface.Grass);
  for(const i of [-1,0,7,8])for(let j=-2;j<=lanes+1;j++)W.h[W.idx(...tile(i,j))]=1;
  W.solveWater();
  for(let lane=0;lane<lanes;lane++){assert(E.bridge(route(lane),false,BridgeKind.Stone),E.bridgeProblem??'low road crown fixture');W.updatePlateau();}
  const before=JSON.stringify([...bridgeProfiles(W)]), bank=bankHeight(W,...tile(0));
  for(let lane=-2;lane<=lanes+1;lane++)assert(E.path(...tile(3,lane),false),E.pathProblem??'low road crown refused');
  W.updatePlateau();W.resettle();W.updatePlateau();
  const profiles=bridgeProfiles(W), layout=stoneBridgeLayout(W,profiles), d=axis?2:0;
  assert(!layout.problem&&layout.arches.length===1&&layout.arches[0].fullSpan,'road crown has no complete opening');
  assert([...profiles.values()].some(p=>p.center>bank+0.1),'lower road did not request an interior crown');
  for(let lane=0;lane<lanes;lane++)for(const [i,side] of [[1,d^1],[6,d]])
    assert(close(profiles.get(W.idx(...tile(i,lane)))!.faces[side],bank),'road crown raises an entrance');
  for(let lane=-2;lane<=lanes+1;lane++)assert(E.erasePath(...tile(3,lane)),E.pathProblem??'road crown erasure refused');
  W.updatePlateau();W.resettle();W.updatePlateau();
  assert(JSON.stringify([...bridgeProfiles(W)])===before,'removing the lower road leaves a permanent crown');
}
if(process.argv.includes('--elevation'))process.exit(0);
// Paving is identical over pillars and a full-span arch: bearing stations are not surface panels.
for (const axis of [0,1]) {
  const {W,E,tile,route}=fixture(6,axis);
  W.surf.fill(Surface.Grass);
  for(const i of [-1,0,7,8])for(let lane=-1;lane<=1;lane++)W.h[W.idx(...tile(i,lane))]=3;
  W.solveWater();assert(E.bridge(route(),false,BridgeKind.Stone),E.bridgeProblem??'paving fixture');W.updatePlateau();
  const before=stoneBridgeLayout(W,bridgeProfiles(W));assert(before.piers.length>0&&!before.problem,'paving fixture has no piers');
  const paving=(layout:typeof before)=>JSON.stringify(layout.paving.map(p=>[p.x,p.z,p.top,p.length,p.width,p.rise,p.seed].map(n=>Math.round(n*1e5)/1e5)));
  for(let lane=-2;lane<=2;lane++){assert(E.path(...tile(3,lane),false),E.pathProblem??'paving underpass');W.updatePlateau();}
  const after=stoneBridgeLayout(W,bridgeProfiles(W));
  assert(!after.problem&&after.arches.some(a=>a.fullSpan),'paving underpass missing');
  assert(paving(before)===paving(after),'support stations introduce panel borders or reset the paving pattern');
}
if(process.argv.includes('--paving')){console.log('Continuous paving matches across pillar and full-span-arch layouts on both axes.');process.exit(0);}
// Both masonry axes must face outwards, and contact effects must work in still and flowing water.
for (const direction of [0, 2]) {
  const pier = {x: 0, z: 0, direction, length: 0.36, width: 1, base: -0.8, top: 2, wet: true, footing: 0.12, water: 0};
  const g = stonePierGeometry(pier), position = g.getAttribute('position'), normal = g.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    assert(Number.isFinite(nx + ny + nz) && Math.hypot(nx, ny, nz) > 0.9, 'masonry has an invalid face normal');
    if (Math.abs(ny) < 0.8) assert(nx * position.getX(i) + nz * position.getZ(i) > 0, 'masonry shaft faces inward');
    else assert(ny * (position.getY(i) - (pier.top + pier.base) / 2) > 0, 'masonry cap faces inward');
  }
  g.dispose();
  const W = new World(); W.surf.fill(Surface.Water); W.solveWater();
  const life = new WaterLife(W), contact = {x: 0, z: 0, outline: stonePierOutline(pier, 0)};
  for (const flow of [0, 0.5]) {
    W.wfx.fill(flow); W.wfz.fill(0); life.setPosts([contact]);
    const mesh = life.group.children.find(c => c instanceof THREE.Mesh && c.geometry.getAttribute('aRadius')) as THREE.Mesh;
    assert(mesh && mesh.geometry.getAttribute('aRadius'), 'masonry has no water contact');
    const speed = mesh.geometry.getAttribute('aSpeed');
    assert(Array.from(speed.array).some(v => v < 0), 'still-water masonry contact is absent');
    if (flow) assert(Array.from(speed.array).some(v => v > 0), 'flowing masonry wake is absent');
  }
  life.setPosts([]);
}
if (process.argv.includes('--piers')) { console.log('Pier winding, still-water contact and flowing wakes pass on both axes.'); process.exit(0); }
// Joining a wide branch must preserve the original wide deck and remove all interior rail/cap pieces.
let junctionLayouts = 0;
for (const shape of (process.argv.includes('--staggered') || process.argv.includes('--mouths')) ? [] : ['T', 'L']) for (const uneven of [false, true]) for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) for (let rotation = 0; rotation < 4; rotation++) for (const branchWidth of [1, 2]) {
  const W = new World(), O = new Objects(W, SEASONS.spring), E = new Editor(W, O);
  const tile = (u: number, v: number): Tile => {
    for (let turn = 0; turn < rotation; turn++) [u, v] = [-v, u];
    return [18 + u, 18 + v];
  };
  for (const u of [-1, 0, 9, 10]) for (let v = -2; v <= 9; v++) W.h[W.idx(...tile(u, v))] = 4;
  for (const v of [8, 9]) for (let u = 3; u <= 6; u++) W.h[W.idx(...tile(u, v))] = 4;
  if (uneven) for (const u of shape === 'T' ? [9, 10] : [-1, 0]) for (let v = -2; v <= 9; v++) W.h[W.idx(...tile(u, v))] = 3;
  W.solveWater();
  if (shape === 'T') for (const lane of rotation % 2 ? [1, 0] : [0, 1]) {
    assert(E.bridge(E.bridgeRoute([tile(0, lane), tile(9, lane)]), false, kind), E.bridgeProblem ?? 'wide main fixture'); W.updatePlateau();
  }
  const before = W.snapshot();
  for (let lane = 0; lane < branchWidth; lane++) {
    const route = E.bridgeRoute(shape === 'T' ? [tile(4 + lane, 1), tile(4 + lane, 8)] : [tile(0, lane), tile(4 + lane, lane), tile(4 + lane, 8)]);
    const original = W.snapshot(), plan = E.bridgePlan(route, false, undefined, kind);
    assert(plan && World.same(original, W.snapshot()), 'junction preview changes terrain or refuses the branch');
    assert(E.bridge(rotation % 2 ? route.reverse() : route, false, kind), E.bridgeProblem ?? 'junction refused'); W.updatePlateau();
  }
  W.resettle(); W.updatePlateau();
  const profiles = bridgeProfiles(W), layout = stoneBridgeLayout(W, profiles);
  assert(!layout.problem, layout.problem ?? 'wide junction support invalid');
  if (shape === 'T' || branchWidth === 2) for (let u = 1; u <= (shape === 'T' ? 8 : 3); u++) {
    const a = profiles.get(W.idx(...tile(u, 0)))!, side = DIRS.findIndex(([dx, dz]) => tile(u, 0)[0] + dx === tile(u, 1)[0] && tile(u, 0)[1] + dz === tile(u, 1)[1]);
    assert(joinedDeck(W, profiles, a, side), `main lane separates at ${shape} junction ${kind}/${rotation}/${branchWidth}/${u}/${uneven}`);
  }
  // The core of the expected tile union must be walkable, including four-tile meeting points.
  let pavingSamples=0,pavedSamples=0;
  for (let u = 3.045; u < 6; u += 0.125) for (let v = 0.045; v < 3; v += 0.125) {
    const p = tile(u, v), x = p[0] - WORLD_HALF + 0.5, z = p[1] - WORLD_HALF + 0.5;
    if (![[-1,-1],[-1,1],[1,-1],[1,1],[0,0]].every(([a,b]) => W.bridge[W.idx(...W.tileAt(x+a*0.24,z+b*0.24))])) continue;
    const deck = profiles.get(W.idx(...W.tileAt(x,z)))!;
    if (kind === BridgeKind.Stone) {
      const hit = pickStoneDeck(W, layout, x, deck.center + 2, z, 0, -1, 0);
      const code = W.bridge[W.idx(...deck.tile)], axis = code & 3 ? 0 : 2, [ax, az] = DIRS[axis];
      const along = (x - deck.tile[0] + WORLD_HALF - 0.5) * ax + (z - deck.tile[1] + WORLD_HALF - 0.5) * az;
      const expected = straightDeck(code) ? deck.center + 2 * along * (along >= 0 ? deck.faces[axis] - deck.center : deck.center - deck.faces[axis ^ 1]) : deck.center;
      assert(hit && Math.abs(hit.y - expected - 0.035) < 0.025, `${shape} junction has an interior wall, cap or deck gap ${rotation}/${branchWidth}/${u.toFixed(3)}/${v.toFixed(3)}: ${hit?.y}, deck ${expected}`);
      // A normal grout joint may be bare; broad unpaved borders between junction
      // rectangles must not take over the walking surface.
      const beneath=(s:{x:number;z:number;direction:number;length:number;width:number},margin=0)=>{
        const [ax,az]=DIRS[s.direction];
        return Math.abs((x-s.x)*ax+(z-s.z)*az)<s.length/2+margin&&Math.abs((x-s.x)*az+(z-s.z)*ax)<s.width/2+margin;
      };
      if(layout.slabs.some(s=>s.seamless&&beneath(s))&&!layout.blocks.some(b=>b.role==='wall'&&beneath(b,0.08))) {
        pavingSamples++;if(layout.paving.some(s=>beneath(s,0.025)))pavedSamples++;
      }
    } else {
      const surface = deckSurface(W, profiles, deck, x, z);
      assert(surface?.plank && !surface.rail, `wood ${shape} junction has an interior rail or deck gap ${rotation}/${branchWidth}/${u}/${v}/${uneven}`);
    }
  }
  if(kind===BridgeKind.Stone)assert(pavingSamples>0&&pavedSamples===pavingSamples,`${shape} junction has broad segment borders in its paving ${rotation}/${branchWidth}/${uneven}: ${pavedSamples}/${pavingSamples}`);
  const after = W.snapshot(), h = new History(O, W, () => {});
  h.record({ add: [], remove: [], world: { before, after } }); h.undo();
  assert(World.same(before, W.snapshot()), 'wide junction undo loses original lanes'); h.redo();
  assert(World.same(after, W.snapshot()), 'wide junction redo changes links');
  junctionLayouts++;
}
console.log(`${junctionLayouts} L/T junctions · both materials, all rotations, one/two-tile branches, unequal banks and interior walkability.`);
if (process.argv.includes('--junctions')) process.exit(0);
// Staggered mouths share the overlap but retain their own original bank faces and raised seats.
let staggeredLayouts = 0;
for (const kind of process.argv.includes('--mouths') ? [] : [BridgeKind.Wood, BridgeKind.Stone]) for (const axis of [0, 1]) for (const raised of [false, true]) for (const unequal of [false, true]) for (const offset of [1, 2]) {
  const { W, E, tile } = fixture(8, axis, 2);
  W.surf.fill(Surface.Grass);
  for (let lane = 0; lane < 2; lane++) {
    const start = lane * offset, end = 7 + lane * offset;
    for (let i = start + 1; i < end; i++) W.surf[W.idx(...tile(i, lane))] = Surface.Water;
    if (raised) for (let i = start - 2; i <= end + 2; i++) if (i <= start || i >= end) W.h[W.idx(...tile(i, lane))] = unequal && i >= end ? 3 : 4;
  }
  W.solveWater();
  for (let lane = 0; lane < 2; lane++) {
    assert(E.bridge(Array.from({length: 8}, (_, i) => tile(i + lane * offset, lane)), false, kind), `staggered ${kind}/${axis}/${raised}/${unequal}/${offset}/${lane}: ${E.bridgeProblem}`); W.updatePlateau();
    if (offset === 1) for (const i of [lane * offset - 1, lane * offset, 7 + lane * offset, 8 + lane * offset]) assert(E.path(...tile(i,lane),kind === BridgeKind.Stone), E.pathProblem ?? 'staggered approach refused');
    W.updatePlateau();
  }
  W.resettle(); W.updatePlateau();
  const profiles = bridgeProfiles(W), layout = stoneBridgeLayout(W, profiles), side = axis === 0 ? 2 : 0;
  assert(!layout.problem, `staggered support invalid ${kind}/${axis}/${raised}/${unequal}/${offset}: ${layout.problem}`);
  for (let i = offset + 1; i <= 6; i++) {
    const a = profiles.get(W.idx(...tile(i, 0)))!, b = profiles.get(W.idx(...tile(i, 1)))!;
    assert(joinedDeck(W, profiles, a, side), `staggered overlap separates ${kind}/${axis}/${raised}/${unequal}/${offset}/${i}`);
    assert(close(a.center, b.center), 'staggered lanes disagree at the centre');
    for (const u of [0.13, 0.31]) {
      const d = axis === 0 ? 0 : 2, p = tile(i + u, 0.5), x = p[0] - WORLD_HALF + 0.5, z = p[1] - WORLD_HALF + 0.5;
      if (kind === BridgeKind.Stone) {
        const hit = pickStoneDeck(W, layout, x, a.center + 3, z, 0, -1, 0);
        assert(hit && Math.abs(hit.y - armHeight(a, d, u) - 0.035) < 0.025, 'staggered masonry has a seam wall or wrong grade');
      } else assert(deckSurface(W, profiles, a, x, z)?.plank && !deckSurface(W, profiles, a, x, z)?.rail, 'staggered wood seam has railing');
    }
  }
  // Each short lane's landing meets its longer neighbour only at equal walking height.
  const end = profiles.get(W.idx(...tile(6, 0)))!, d = axis === 0 ? 0 : 2;
  const landing = bridgeArmSections(W, profiles, end, d).filter(s => s.from >= 0.5);
  assert(landing.length > 0 && landing.some(s => s.hi), 'shared raised landing keeps an interior railing');
  if (kind === BridgeKind.Stone) assert(layout.abutments.length >= 4, 'staggered stone mouth lacks its bank seat');
  if (kind === BridgeKind.Stone && raised && unequal && offset === 1) {
    W.surf.forEach((surface, i) => { if (surface === Surface.Water) W.surf[i] = Surface.Grass; });
    W.solveWater(); W.updatePlateau();
    for (let lane = -2; lane <= 3; lane++) { assert(E.path(...tile(4,lane),false), E.pathProblem ?? 'staggered underpass refused'); W.updatePlateau(); }
    const underpass = stoneBridgeLayout(W, bridgeProfiles(W));
    assert(!underpass.problem && underpass.arches.length === 2 && underpass.arches.every(a => a.fullSpan), 'staggered underpass loses its full openings');
    for (const arch of underpass.arches) {
      const g = stoneArchGeometry(arch);
      assert(Array.from(g.getAttribute('position').array).every(Number.isFinite), 'graded spandrel roof is invalid'); g.dispose();
    }
  }

  staggeredLayouts++;
}
console.log(`${staggeredLayouts} staggered layouts · both axes/materials, level/raised/unequal banks and one/two-tile offsets.`);
if (process.argv.includes('--staggered')) process.exit(0);

// A single staggered mouth on natural uneven banks must not leave a divider beside its pad.
for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) for (const axis of [0, 1]) for (const end of [false, true]) {
  const {W,E,tile} = fixture(8,axis,2);
  W.surf.fill(Surface.Grass);
  for (let lane=0;lane<2;lane++) {
    const start=end?0:lane, finish=end?7+lane:7;
    for(let i=start-2;i<=finish+2;i++) if(i<=start||i>=finish) W.h[W.idx(...tile(i,lane))]=4;
    // Slight natural bank variation is independent of the integer raised-ground level.
    const [hx,hz]=tile(end?finish:start,lane);
    for(let z=hz*K;z<=(hz+1)*K;z++)for(let x=hx*K;x<=(hx+1)*K;x++) W.hill[z*HN+x]=lane?0.12:0;
  }
  W.solveWater();
  for(let lane=0;lane<2;lane++) {
    const start=end?0:lane, finish=end?7+lane:7;
    assert(E.bridge(Array.from({length:finish-start+1},(_,i)=>tile(start+i,lane)),false,kind),E.bridgeProblem??'single stagger fixture');W.updatePlateau();
  }
  const profiles=bridgeProfiles(W), layout=stoneBridgeLayout(W,profiles), d=axis===0?(end?0:1):(end?2:3), across=axis===0?2:0;
  const short=profiles.get(W.idx(...tile(end?6:2,end?0:1)))!;
  const sections=bridgeArmSections(W,profiles,short,d).filter(s=>s.from>=0.5);
  assert(sections.every(s=>end?s.hi:s.lo),`staggered pad has an interior railing ${kind}/${axis}/${end}: ${JSON.stringify(sections)}`);
  const long=profiles.get(W.idx(...tile(end?7:1,end?1:0)))!;
  const approach=bridgeArmSections(W,profiles,long,d);
  assert(approach.every(s=>end?s.lo:s.hi),`staggered bank approach retains a divider ${kind}/${axis}/${end}: ${JSON.stringify(approach)}`);

  for (const u of [0.55,0.7,0.84,0.94,0.99]) for (const acrossOffset of [0.44,0.56]) {
    const local = (end?6:2) + (end?u:-u), p = tile(local,acrossOffset), x=p[0]-WORLD_HALF+0.5,z=p[1]-WORLD_HALF+0.5;
    if (kind===BridgeKind.Stone) {
      const hit=pickStoneDeck(W,layout,x,short.faces[d]+2,z,0,-1,0);
      assert(hit&&Math.abs(hit.y-short.faces[d]-0.035)<0.025,`staggered stone entrance ${axis}/${end}/${u}/${acrossOffset}: ${hit?.y} expected ${short.faces[d]+0.035}`);
    } else {
      const candidates=[...profiles.values()].map(p=>deckSurface(W,profiles,p,x,z)).filter(p=>p?.plank);
      assert((candidates.length>0 || u>0.875 && Math.abs(W.groundAt(x,z)-short.faces[d]-0.029)<0.05)&&candidates.every(p=>!p!.rail&&close(p!.y,short.faces[d])),`staggered entrance retains a timber divider or step ${axis}/${end}/${u}/${acrossOffset}: ${JSON.stringify(candidates)} expected ${short.faces[d]}`);
    }
  }
  assert(!layout.problem,layout.problem??'single stagger support');
}
console.log('Single-end staggered mouths on uneven banks leave no interior landing divider.');
if (process.argv.includes('--mouths')) process.exit(0);
// Water can be erased on every underlying tile, including the pillar tiles, without deleting decks.
for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) for (const axis of [0, 1]) for (const raised of [false, true]) {
  const { W, O, E, route, tile } = fixture(6, axis);
  if (raised) for (const i of [-1, 0, 7, 8]) for (let j = -1; j <= 1; j++) W.h[W.idx(...tile(i, j))] = 4;
  W.solveWater(); assert(E.bridge(route(), false, kind), E.bridgeProblem ?? 'water erasure fixture');
  W.updatePlateau(); W.resettle(); W.updatePlateau();
  const before = W.snapshot(), worldPoint = (i: number) => tile(i).map(v => v - WORLD_HALF + 0.5) as Tile;
  if (raised) {
    // Exercise the actual multi-tile eraser routing with only its drawing layer stubbed.
    const history = new History(O, W, () => {});
    const tools = Object.assign(Object.create(Tools.prototype), {
      world: W, objects: O, editor: E, features: { bridgeElevations: bridgeProfiles(W) }, history, tool: 'delete', brush: 1, down: true,
      wstroke: { before, removed: [], grid: new GridStroke(false), erasedTiles: new Set<number>() },
      ring: { visible: false }, tiles: [], drawTiles() {}, showTip() {},
    });
    tools.eraseWithBrush(tile(2), undefined, true); tools.eraseWithBrush(tile(5), undefined, true); tools.endWorld();
    for (let i = 1; i <= 6; i++) assert(!W.isPainted(...tile(i)), 'brush skips water beneath a support');
    history.undo(); assert(World.same(before, W.snapshot()), 'undo does not restore water beneath the bridge');
    history.redo();
  } else {
    for (const i of [2, 5, 1, 3, 4, 6]) {
      const [x, z] = worldPoint(i), peek = W.snapshot();
      assert(E.erase(x, z, true, true) === 'water' && World.same(peek, W.snapshot()), 'water preview is missing or mutates terrain');
      assert(E.erase(x, z, false, true) === 'water', E.pathProblem ?? 'water under bridge cannot be erased');
    }
  }
  assert(W.bridge.every((v, i) => v === before.bridge[i]) && W.bridgeKind.every((v, i) => v === before.bridgeKind[i]), 'ground erasure deletes a bridge');
  W.updatePlateau(); W.resettle(); W.updatePlateau();
  for (let i = 1; i <= 6; i++) assert(!W.isPainted(...tile(i)) && !W.isWater(...tile(i)), 'water remains around a pillar after erasing');
  assert(!E.supportProblem(), 'erasing water strands the bridge');
  assert(!E.erase(...worldPoint(2), false, true), 'empty ground falls through to bridge deletion');
  assert(E.erase(...worldPoint(2)) === 'bridge', 'deck erasure stopped working');
}
function checkGeometry(slab: Parameters<typeof stoneSlabGeometry>[0]) {
  const g = stoneSlabGeometry(slab), pos = g.attributes.position;
  assert(Array.from(pos.array).every(Number.isFinite), 'non-finite stone vertices');
  assert(Math.abs(slab.rise / slab.length) <= STONE_MAX_GRADE + 1e-5, 'steep stone slab');
  // A downward ray must hit the front face of the top, for both span axes.
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial()); mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(slab.x, slab.top + 2, slab.z), new THREE.Vector3(0, -1, 0));
  assert(close(ray.intersectObject(mesh)[0]?.point.y ?? NaN, slab.top), 'stone top is wound backwards');
  mesh.material.dispose(); g.dispose(); meshes++;
}
for (const axis of [0, 1]) for (const length of [1, 2, 3, 4, 6, 9]) for (const reverse of [false, true]) {
  const { W, E, route } = fixture(length, axis);
  const before = W.snapshot(), points = reverse ? route().reverse() : route();
  const plan = E.bridgePlan(points, false, undefined, BridgeKind.Stone);
  assert(plan, `stone placement ${length}/${axis}: ${E.bridgeProblem}`);
  assert(World.same(before, W.snapshot()), 'planning mutates the world');
  assert(E.bridge(points, false, BridgeKind.Stone), `commit failed: ${E.bridgeProblem}`);
  W.updatePlateau(); W.resettle(); W.updatePlateau();
  const profiles = bridgeProfiles(W), layout = stoneBridgeLayout(W, profiles);
  assert(!layout.problem, `committed layout invalid: ${length}/${axis}: ${layout.problem}, water=${W.waterAt(layout.slabs[0].x,layout.slabs[0].z)}, top=${layout.slabs[0].top}`);
  assert(layout.slabs.filter(s=>s.landing).length===2 && close(layout.slabs.filter(s=>!s.landing).reduce((sum,s)=>sum+s.length,0),length), 'stone profile has a gap or duplicated deck coverage');
  assert(layout.piers.length === Math.ceil(length / 2) - 1, `structural joint is missing its pier: length=${length}, axis=${axis}, count=${layout.piers.length}`);
  assert([...profiles.values()].every(p => p.center >= Math.min(p.faces[axis === 0 ? 0 : 2],p.faces[axis === 0 ? 1 : 3])-1e-5), 'stone profile dips below its banks');
  const slab = layout.slabs.find(s => !s.landing)!;
  const hit = pickStoneDeck(W, layout, slab.x, slab.top + 3, slab.z, 0, -1, 0);
  assert(hit && close(hit.y, slab.top), 'stone top cannot be selected');
  assert(layout.blocks.filter(b=>b.role==='wall').every(b=>Math.abs((axis===0?b.z:b.x)-(axis===0?slab.z:slab.x))>0.39),'straight crossing has an interior parapet');
  assert(layout.paving.length>layout.slabs.length,'deck is missing its individual paving stones');
  assert(layout.paving.every(p => p.length < 0.55 && p.width < 0.42), 'bridge paving still uses large slabs');
  if (length >= 3) assert(new Set(layout.paving.filter(p => !p.landing).map(p => (axis === 0 ? p.z : p.x).toFixed(4))).size >= 2, 'narrow bridge needs staggered paving courses');
  const acrossSide=axis===0?[0,1]:[1,0], sideX=slab.x+acrossSide[0]*0.415, sideZ=slab.z+acrossSide[1]*0.415;
  const railHit=pickStoneDeck(W,layout,sideX,slab.top+2,sideZ,0,-1,0);
  assert(railHit && railHit.y>slab.top+0.25 && railHit.y<slab.top+0.35,'low stone parapet is not selectable at its visible height');
  const gap=pickStoneDeck(W,layout,slab.x+acrossSide[0]*2,slab.top+0.18,slab.z+acrossSide[1]*2,-acrossSide[0],0,-acrossSide[1]);
  assert(gap,'solid parapet has an unintended opening');
  for(const block of layout.blocks) {
    const g=block.role==='wall'?stoneParapetGeometry(block):block.rounded?stoneCopingGeometry(block):
      stoneSlabGeometry({x:block.x,z:block.z,direction:block.direction,length:block.length,width:block.width,
        top:block.y+block.height/2,rise:block.grade*block.length,seed:block.seed,tiles:block.tiles,landing:false},block.height);
    assert(Array.from(g.attributes.position.array).every(Number.isFinite),'trim has non-finite vertices');
    // New solid wall/crown faces must be visible from outside on either axis, including graded ends.
    const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial());mesh.updateMatrixWorld(true);
    const [ax,az]=DIRS[block.direction];
    for(const [u,v,y] of [[0,0,2],[0,0,-2],[0,2,0],[0,-2,0],[block.length/2+1,0,0],[-block.length/2-1,0,0]]) {
      const offset=new THREE.Vector3(ax*u+az*v,y+block.grade*u,az*u+ax*v);
      const ray=new THREE.Raycaster(new THREE.Vector3(block.x,block.y,block.z).add(offset),offset.clone().negate().normalize());
      assert(ray.intersectObject(mesh).length>0,'parapet or coping has an open or reversed face');
    }
    mesh.material.dispose();g.dispose();detailChecks++;
  }
  assert(!pickDeck(W, profiles, slab.x, slab.top + 3, slab.z, 0, -1, 0), 'wood picker sees phantom stone rails');
  for (const s of layout.slabs) checkGeometry(s);
  assert(layout.abutments.length === 2, 'stone ends have no bank abutments');
  if(length>=6)assert(layout.arches.length>0, `water crossing is missing visible openings ${length}/${axis}`);
  for (const arch of layout.arches) {
    const body=stoneArchGeometry(arch), mesh=new THREE.Mesh(body,new THREE.MeshBasicMaterial()); mesh.updateMatrixWorld(true);
    assert(Array.from(body.attributes.position.array).every(Number.isFinite),'non-finite arch body');
    const crown=arch.top-0.14, water=W.waterAt(arch.x,arch.z);
    assert(crown-water>0.025,'arch crown still sits on the water');
    // An upward ray hits a real soffit; a horizontal ray beneath it passes through the opening.
    const up=new THREE.Raycaster(new THREE.Vector3(arch.x,crown-0.1,arch.z),new THREE.Vector3(0,1,0));
    assert(close(up.intersectObject(mesh)[0]?.point.y??NaN,crown),'arch soffit is open or wound backwards');
    const across=axis===0?new THREE.Vector3(0,0,-1):new THREE.Vector3(-1,0,0);
    const origin=new THREE.Vector3(arch.x,water+Math.min(0.12,(crown-water)/2),arch.z).addScaledVector(across,-2);
    assert(new THREE.Raycaster(origin,across).intersectObject(mesh).length===0,'masonry fills the arch opening');
    mesh.material.dispose();body.dispose();archMeshes++;
    for(let i=0;i<ARCH_STONES;i++) { const g=stoneArchRingGeometry(arch,i); assert(Array.from(g.attributes.position.array).every(Number.isFinite),'non-finite arch ring');g.dispose();archMeshes++; }
  }
  E.eraseBridge(...points[1]);
  assert(W.bridge.every(v => v === 0) && W.bridgeKind.every(v => v === 0), 'erasing leaves material behind');
  layouts++;
}
// Landings stay square on the shared ground sample, with the path and turf below the bevel.
for(const axis of [0,1]) for(const wide of [1,2]) for(const uneven of [false,true]) {
  const {W,E,route,tile}=fixture(6,axis,wide);
  if(uneven)for(let lane=0;lane<wide;lane++)W.h[W.idx(...tile(7,lane))]=1;
  W.solveWater();
  for(let lane=0;lane<wide;lane++) {
    assert(E.bridge(route(lane),false,BridgeKind.Stone),E.bridgeProblem??'landing fixture');W.updatePlateau();
    for(const i of [-1,0,7,8])E.path(...tile(i,lane),true);
  }
  W.updatePlateau();W.resettle();W.updatePlateau();
  const features=new Features(W,true,true), layout=features.stoneLayout;
  for(const landing of layout.slabs.filter(s=>s.landing)) {
    assert(close(landing.length,LANDING),'landing shrinks short of the bank shelf');
    assert(layout.abutments.some(p=>Math.hypot(p.x-landing.x,p.z-landing.z)<0.2),'landing has no buried stone seat');
  }
  for(let lane=0;lane<wide;lane++)for(const end of [0,7]) {
    const [tx,tz]=tile(end,lane), mouths=bankMouths(W,tx,tz);
    assert(mouths.length>0,'landing mouth lost');
    for(const mouth of mouths)for(const along of [0.25,LANDING-1/32])for(const side of [-0.3,0,0.3]) {
      const x=mouth.x+mouth.dx*along+Math.abs(mouth.dz)*side, z=mouth.z+mouth.dz*along+Math.abs(mouth.dx)*side;
      const picked=pickStoneDeck(W,layout,x,5,z,0,-1,0);
      assert(picked,'stone ends have a missing corner');
      assert(W.groundAt(x,z)<picked!.y-0.028,'turf intersects the landing bevel');
      assert(!features.onPath(x,z),'path paint overlaps the stone landing');landings++;
    }
  }
}
// Existing wooden arches remain unchanged.
{
  const { W, E, route } = fixture(6);
  assert(E.bridge(route()), 'wood crossing refused'); W.updatePlateau();
  const p = [...bridgeProfiles(W).values()];
  assert(p[2].center > p[0].center + 0.3, 'wood lost its arch');
}
// Parallel decks merge only within a material; moving carries both geometry and material.
for (const axis of [0, 1]) {
  const { W, E, route, tile } = fixture(4, axis, 3);
  assert(E.bridge(route(), false, BridgeKind.Stone), E.bridgeProblem ?? 'first lane');
  W.updatePlateau();
  assert(E.bridge(route(1), false, BridgeKind.Stone), E.bridgeProblem ?? 'second lane'); W.updatePlateau();
  const p = bridgeProfiles(W), layout = stoneBridgeLayout(W, p);
  assert(joinedDeck(W, p, p.get(W.idx(...tile(1)))!, axis === 0 ? 2 : 0), 'stone lanes do not join');
  assert(layout.slabs.every(s => close(s.width, 1.88)) && close(layout.slabs.filter(s=>!s.landing).reduce((sum,s)=>sum+s.length,0),4), 'wide deck duplicated or cracked');
  const groupCross=(axis===0?tile(2)[1]:tile(2)[0])+1-WORLD_HALF;
  assert(layout.blocks.filter(b=>b.role==='wall').every(b=>Math.abs((axis===0?b.z:b.x)-groupCross)>0.8),'railing divides a merged wide deck');
  for(const side of [-1,1])assert(close(layout.blocks.filter(b=>b.role==='wall'&&Math.sign((axis===0?b.z:b.x)-groupCross)===side).reduce((sum,b)=>sum+b.length,0),4+2*LANDING), 'wide bridge duplicates or loses an exterior wall');
  assert(layout.paving.some(p=>(axis===0?p.z:p.x)<groupCross-0.1) && layout.paving.some(p=>(axis===0?p.z:p.x)>groupCross+0.1),'wide paving has no staggered courses');
  const before = W.snapshot();
  const move = E.moveBridgePlan(...tile(2), axis === 0 ? 0 : 1, axis === 0 ? 1 : 0);
  assert(move, E.bridgeProblem ?? 'move refused'); assert(World.same(before, W.snapshot()), 'move preview mutates world');
  assert(E.moveBridge(...tile(2), axis === 0 ? 0 : 1, axis === 0 ? 1 : 0), 'move commit failed');
  assert(W.bridgeKind[W.idx(...tile(2, 2))] === BridgeKind.Stone, 'move loses stone material');
}
// Both materials stop at the bank lip; the extra masonry clearance cannot bridge over its top.
for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) for (const axis of [0, 1]) for (const level of [0, 3]) {
  const { W, E, route, tile } = fixture(6, axis);
  for (let j = -1; j <= 1; j++) for (const i of [-2, -1, 0, 7, 8, 9]) W.h[W.idx(...tile(i, j))] = level;
  W.solveWater(); W.updatePlateau();
  const before = W.snapshot();
  // Raised cliff shoulders roll down within the lip tile; include the next flat tile
  // to exercise the bank top rather than that traversable shoulder.
  const extra = level ? 2 : 1;
  for (const points of [E.bridgeRoute([tile(-extra), tile(7)]), E.bridgeRoute([tile(0), tile(7 + extra)])]) {
    assert(!E.bridgePlan(points, false, undefined, kind), `bridge continues past the cliff lip: kind=${kind}, axis=${axis}, level=${level}, start=${points[0]}`);
    assert(E.bridgeProblem === 'the ground is in the way', 'bank overrun has the wrong refusal');
    assert(World.same(before, W.snapshot()), 'refused bank overrun mutates terrain');
  }
  assert(E.bridge(route(), false, kind), E.bridgeProblem ?? 'lip-to-lip crossing refused'); W.updatePlateau();
  assert(!E.bridgePlan(E.bridgeRoute([tile(5), tile(7 + extra)]), false, undefined, kind), 'existing deck can extend past the cliff lip');
}
// Raised banks share the endpoint grading mechanism with wood; tall masonry reaches the real valley floor.
for(const axis of [0,1])for(const reverse of [false,true])for(const [a,b] of [[2,2],[4,4],[3,4],[4,2]]) {
  const {W,E,route,tile}=fixture(6,axis);
  for(let j=-1;j<=1;j++)for(const i of [-1,0,7,8])W.h[W.idx(...tile(i,j))]=i<=0?a:b;
  W.solveWater();const before=W.snapshot(),points=reverse?route().reverse():route();
  const plan=E.bridgePlan(points,false,undefined,BridgeKind.Stone);
  assert(plan,`raised-bank crossing ${a}/${b}/${axis}: ${E.bridgeProblem}`);
  assert(World.same(before,W.snapshot()),'raised bridge preview mutates the live terrain');
  assert(E.bridge(points,false,BridgeKind.Stone),E.bridgeProblem??'raised bridge commit');W.updatePlateau();W.resettle();W.updatePlateau();
  const layout=stoneBridgeLayout(W,bridgeProfiles(W));
  assert(!layout.problem,'raised bridge becomes invalid after settling');
  assert(layout.piers.length===2&&layout.abutments.length===2,'raised bridge has missing support');
  assert(layout.piers.every(p=>p.top>p.base&&p.footing>=0.08),'tall foundation is inverted');
  if(a===4&&b===4)assert(layout.piers.some(p=>p.top-p.base>2.5),'fixture never exercises the old pier height limit');
  for(const p of layout.piers){const water=W.waterAt(p.x,p.z),ground=Number.isFinite(water)&&W.wetAt(p.x,p.z)>0.3?W.heightAt(p.x,p.z):W.groundAt(p.x,p.z);assert(p.base<ground,'tall pier floats above the valley floor');}
  const saved=W.snapshot();W.restore(before);W.restore(saved);assert(World.same(saved,W.snapshot()),'raised bridge undo/restore loses material');
}
// A stepped dry valley can bury a masonry footing across different local heights.
{
  const W=new World(),O=new Objects(W,SEASONS.spring),E=new Editor(W,O);
  for(let z=18;z<=22;z++)for(const x of [11,12,19,20])W.h[W.idx(x,z)]=4;
  for(let x=13;x<=18;x++)for(let z=19;z<=21;z++)W.h[W.idx(x,z)]=z===19?-2:0;
  W.solveWater();assert(E.bridge(E.bridgeRoute([[12,20],[19,20]]),false,BridgeKind.Stone),E.bridgeProblem??'stepped valley refused');W.updatePlateau();
  const layout=stoneBridgeLayout(W,bridgeProfiles(W));assert(!layout.problem&&layout.piers.length===2,'stepped valley lost a pier');
}
// A ground ribbon can be drawn before or after the bridge; supports and arches adapt together.
for (const axis of [0, 1]) for (const stone of [false, true]) for (const pathFirst of [false, true]) for (const lanes of [1, 2]) for (const cross of [2, 3, 4, 5]) {
  const { W, E, route, tile } = fixture(6, axis, lanes);
  for (let i = 1; i <= 6; i++) for (let j = -3; j <= lanes + 2; j++) {
    W.surf[W.idx(...tile(i, j))] = Surface.Grass; W.h[W.idx(...tile(i, j))] = -1;
  }
  for (const i of [-1, 0, 7, 8]) for (let j = -3; j <= lanes + 2; j++) W.h[W.idx(...tile(i, j))] = 4;
  W.solveWater(); W.updatePlateau();
  const path = () => {
    const rows = Array.from({ length: lanes + 6 }, (_, i) => i - 3);
    if (cross % 2) rows.reverse();
    for (const j of rows) assert(E.path(...tile(cross, j), stone), `underpass ${axis}/${cross}/${lanes}/${pathFirst}: ${E.pathProblem}`);
    W.updatePlateau();
  };
  if (pathFirst) path();
  for (let lane = 0; lane < lanes; lane++) { assert(E.bridge(route(lane), false, BridgeKind.Stone), E.bridgeProblem ?? 'bridge above path refused'); W.updatePlateau(); }
  const old = W.snapshot();
  if (!pathFirst) path();
  const layout = stoneBridgeLayout(W, bridgeProfiles(W));
  assert(!layout.problem, layout.problem ?? 'adaptive underpass invalid');
  assert(layout.piers.length === 0 && layout.arches.length === 1 && layout.arches[0].fullSpan, 'road crossing must use one full-span stone arch');
  assert(layout.slabs.filter(s => !s.landing).length === 1, 'full-span arch still has intermediate slab bearings');
  for (const arch of layout.arches) {
    const [ax, az] = DIRS[arch.direction];
    for (const end of [-1, 1]) {
      const x = arch.x + ax * end * arch.length / 2, z = arch.z + az * end * arch.length / 2;
      assert([...layout.piers, ...layout.abutments].some(p => Math.hypot(p.x - ax * end * p.length / 2 - x, p.z - az * end * p.length / 2 - z) < 0.025), 'adaptive arch no longer meets its bearing');
    }
  }
  const again = stoneBridgeLayout(W, bridgeProfiles(W));
  assert(JSON.stringify(layout) === JSON.stringify(again), 'adaptive supports are not deterministic');
  if (!pathFirst) {
    const after = W.snapshot(); W.restore(old); W.restore(after);
    assert(JSON.stringify(stoneBridgeLayout(W, bridgeProfiles(W))) === JSON.stringify(layout), 'underpass restore changes its bearings');
  }
}
// Both materials switch complete structural families for wide roads, regardless of editing order.
let roadLayouts = 0;
for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) for (const axis of [0, 1]) for (const lanes of [1, 2]) for (const roadWidth of [1, 2, 3]) {
  const { W, O, E, route, tile } = fixture(6, axis, lanes);
  for (let i = 1; i <= 6; i++) for (let j = -3; j <= lanes + 2; j++) {
    W.surf[W.idx(...tile(i, j))] = Surface.Grass; W.h[W.idx(...tile(i, j))] = -1;
  }
  for (const i of [-1, 0, 7, 8]) for (let j = -3; j <= lanes + 2; j++) W.h[W.idx(...tile(i, j))] = 4;
  W.solveWater(); W.updatePlateau();
  const road: Tile[] = [];
  for (let i = 0; i < roadWidth; i++) for (let j = -3; j <= lanes + 2; j++) road.push(tile(2 + i, j));
  const pathFirst = (axis + lanes + roadWidth) % 2 === 0, beforeRoad = W.snapshot();
  const drawRoad = () => {
    for (const p of road) assert(E.path(...p, roadWidth % 2 === 0), `${kind}/${axis}/${lanes}/${roadWidth}: ${E.pathProblem}`);
    W.updatePlateau();
  };
  if (pathFirst) drawRoad();
  for (let lane = 0; lane < lanes; lane++) {
    const points = axis ? route(lane).reverse() : route(lane);
    const before = W.snapshot(), plan = E.bridgePlan(points, false, undefined, kind);
    assert(plan, E.bridgeProblem ?? 'wide-road bridge refused');
    if (!lane && roadWidth === 3 && lanes === 2) {
      const features = new Features(W, true, false);
      features.previewBridge(plan!); features.clearBridgePreview();
    }
    assert(World.same(before, W.snapshot()), 'arch preview mutates live state');
    assert(E.bridge(points, false, kind), E.bridgeProblem ?? 'wide-road bridge commit'); W.updatePlateau();
  }
  if (!pathFirst) drawRoad();
  W.resettle(); W.updatePlateau();
  const active = () => kind === BridgeKind.Stone ? stoneBridgeLayout(W, bridgeProfiles(W)) : bridgeSupports(W, bridgeProfiles(W));
  const layout = active();
  assert(!layout.problem && layout.arches.length === 1, `full-span selection failed ${kind}/${axis}/${lanes}/${roadWidth}: ${layout.problem}`);
  if ('piers' in layout) assert(!layout.piers.length && layout.arches[0].fullSpan, 'wide road still has masonry piers');
  else {
    assert(!layout.towers.length && layout.arches[0].ribs.length === lanes + 1, 'wide road still has timber towers or unmatched ribs');
    const arch = layout.arches[0], [ax, az] = DIRS[arch.direction];
    assert(arch.seats.length === 2 && arch.seats.every(s => s.top > s.base), 'timber arch missing complete end seats');
    for (const rib of arch.ribs) {
      const g = timberArchGeometry(arch, rib, 1), mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial()); mesh.updateMatrixWorld(true);
      assert(Array.from(g.attributes.position.array).every(Number.isFinite), 'non-finite timber arch');
      const x = arch.x + az * rib, z = arch.z + ax * rib;
      const ray = new THREE.Raycaster(new THREE.Vector3(x, archSoffit(arch, 0) - 0.1, z), new THREE.Vector3(0, 1, 0));
      assert(close(ray.intersectObject(mesh)[0]?.point.y ?? NaN, archSoffit(arch, 0)), 'timber soffit has an open or reversed face');
      mesh.material.dispose(); g.dispose();
    }
  }
  // A wider rendered ribbon must fit too, even when the number of painted tiles stays unchanged.
  const oldWidth = TUNE.paths.width;
  TUNE.paths.width = 0.46;
  assert(!active().problem && active().arches.length === 1, 'path-width setting breaks the full arch');
  TUNE.paths.width = oldWidth;
  if (!axis && lanes === 1 && roadWidth === 3) {
    let raw = '';
    Object.assign(globalThis, { localStorage: { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } } });
    assert(writeSave(W, [], { hour: 9, day: 1, speed: 1, playing: false, season: 'spring', letChange: false, weather: 'clear', autoWeather: false }), 'arch save failed');
    const saved = readSave(); assert(saved, 'arch save cannot be read'); W.restore(saved!.land);
    assert(JSON.stringify(active()) === JSON.stringify(layout), 'save/load changes the derived arch');
  }
  const withRoad = W.snapshot(), bridgeLinks = W.bridge.slice();
  // Ground picking removes the lower path while preserving the bridge above it.
  const target = tile(3, 0), [wx, wz] = target.map(c => c - WORLD_HALF + 0.5);
  if (W.isPath(...target)) assert(E.erase(wx, wz, false, true) === 'path', E.pathProblem ?? 'cannot erase lower road');
  for (const p of road) if (W.isPath(...p)) assert(E.erasePath(...p), E.pathProblem ?? 'cannot remove road');
  W.updatePlateau();
  const withoutRoad = W.snapshot(), baseline = active();
  assert(!E.erase(wx, wz, false, true) && World.same(withoutRoad, W.snapshot()), 'ground eraser deletes an overhead deck on an empty tile');
  assert(W.bridge.every((code, i) => code === bridgeLinks[i]), 'lower road erasure removes the bridge');
  assert(!baseline.problem, baseline.problem ?? 'restored pillars invalid');
  if ('piers' in baseline) assert(baseline.piers.length === 2 && baseline.arches.every(a => !a.fullSpan), 'stone pillars did not return');
  else assert(baseline.towers.length > 0 && !baseline.arches.length, 'wood pillars did not return');
  const history = new History(O, W, () => {});
  history.record({ add: [], remove: [], world: { before: withRoad, after: withoutRoad } });
  history.undo(); assert(active().arches.length === 1 && !active().problem, 'undo does not restore the full arch');
  history.redo(); assert(JSON.stringify(active()) === JSON.stringify(baseline), 'redo does not restore the same pillars');
  // Compare with a world that never had the road: no hidden structural mode persists.
  W.restore(beforeRoad);
  for (let lane = 0; lane < lanes; lane++) { assert(E.bridge(route(lane), false, kind), 'baseline rebuild'); W.updatePlateau(); }
  W.resettle(); W.updatePlateau();
  assert(JSON.stringify(active()) === JSON.stringify(baseline), 'road removal changes the no-road support rules');
  roadLayouts++;
}
// A path close to a bank can move the buried seat without moving the landing past the cliff lip.
for (const axis of [0, 1]) for (const cross of [1, 6]) {
  const { W, E, route, tile } = fixture(6, axis);
  for (let i = 1; i <= 6; i++) for (let j = -3; j <= 3; j++) {
    W.surf[W.idx(...tile(i, j))] = Surface.Grass; W.h[W.idx(...tile(i, j))] = -1;
  }
  for (const i of [-1, 0, 7, 8]) for (let j = -3; j <= 3; j++) W.h[W.idx(...tile(i, j))] = 4;
  W.solveWater(); W.updatePlateau(); assert(E.bridge(route(), false, BridgeKind.Stone), 'bank-seat fixture'); W.updatePlateau();
  for (let j = -3; j <= 0; j++) assert(E.path(...tile(cross, j), false), E.pathProblem ?? 'bank-seat path refused');
  W.updatePlateau(); const layout = stoneBridgeLayout(W, bridgeProfiles(W));
  assert(!layout.problem && layout.abutments.some(p => p.length < LANDING + 0.18 - 0.01), 'bank seat did not recede');
  assert(layout.slabs.filter(s => s.landing).every(s => close(s.length, LANDING)), 'receding seat moved the landing edge');
}
// Slab clearance alone is insufficient: the actual arch must also clear a lower path.
for (const kind of [BridgeKind.Wood, BridgeKind.Stone]) {
  const { W, E, route, tile } = fixture(6);
  assert(E.bridge(route(), false, kind), 'low headroom fixture');
  for (let i = 1; i <= 6; i++) W.surf[W.idx(...tile(i))] = Surface.Grass;
  W.solveWater(); W.updatePlateau(); const before = W.snapshot();
  assert(!E.path(...tile(3), true) && E.pathProblem?.includes('headroom'), 'low arch entombs a new path');
  assert(World.same(before, W.snapshot()), 'refused path changes the island');
}
// No support may disappear when the entire lower corridor is occupied.
{
  const { W, E, route, tile } = fixture(6);
  for (let i = 1; i <= 6; i++) W.surf[W.idx(...tile(i))] = Surface.Stone;
  for (const i of [-1, 0, 7, 8]) for (let j = -1; j <= 1; j++) W.h[W.idx(...tile(i, j))] = 2;
  W.solveWater(); W.updatePlateau(); const before = W.snapshot();
  assert(!E.bridgePlan(route(), false, undefined, BridgeKind.Stone) && E.bridgeProblem?.includes('headroom'), 'low bank shoulders entomb the road beneath the full arch');
  assert(World.same(before, W.snapshot()), 'blocked support preview mutates island');
}
// A bank-side corner platform is still solid beneath its deck; its approach exemption is not an underpass.
{
  const W = new World(), O = new Objects(W, SEASONS.spring), E = new Editor(W, O);
  for (const [x, z] of [[17, 20], [18, 20], [19, 24], [19, 25]]) W.h[W.idx(x, z)] = 2;
  W.solveWater(); W.updatePlateau();
  assert(E.bridge(E.bridgeRoute([[18, 20], [19, 20], [19, 24]]), false, BridgeKind.Stone), E.bridgeProblem ?? 'bank-side corner fixture');
  W.updatePlateau(); const before = W.snapshot();
  assert(!E.path(19, 20, false) && E.pathProblem?.includes('pier'), 'path goes through a bank-side platform');
  assert(World.same(before, W.snapshot()), 'blocked corner path changes terrain');
}
// Failures are atomic and explain the missing bearing, grade or clearance.
{
  const { W, E, route, tile } = fixture(4);
  W.fence[W.idx(...tile(2))] = 1; W.fence[W.idx(...tile(3))] = 1;
  const before = W.snapshot();
  assert(!E.bridgePlan(route(), false, undefined, BridgeKind.Stone) && E.bridgeProblem?.includes('pier'), 'blocked pier accepted');
  assert(World.same(before, W.snapshot()), 'failed plan changes world');
}
{
  const { W, E, route, tile } = fixture(3);
  for (let i = 1; i <= 3; i++) { W.land[W.idx(...tile(i))] = 0; W.surf[W.idx(...tile(i))] = Surface.Grass; }
  W.h[W.idx(...tile(4))] = 4; W.solveWater();
  assert(!E.bridgePlan(route(), false, undefined, BridgeKind.Stone), 'stone accepts steep void crossing');
  assert(E.bridgePlan(route()), 'wood unexpectedly refuses its existing steep-gap rule');
}
// Bends and T-junctions receive central stone platforms and bearings.
{
  const W = new World(), O = new Objects(W, SEASONS.spring), E = new Editor(W, O);
  for (let x=16;x<=21;x++) for (let z=18;z<=23;z++) W.surf[W.idx(x,z)] = Surface.Water;
  W.solveWater();
  const route = E.bridgeRoute([[15,20],[19,20],[19,24]]);
  assert(E.bridge(route, false, BridgeKind.Stone), E.bridgeProblem ?? 'bend refused'); W.updatePlateau();
  assert(E.bridge(E.bridgeRoute([[19,20],[22,20]]), false, BridgeKind.Stone), E.bridgeProblem ?? 'junction refused'); W.updatePlateau();
  const layout = stoneBridgeLayout(W,bridgeProfiles(W));
  assert(!layout.problem && layout.piers.length > 0, 'junction is unsupported');
  const centre=bridgeProfiles(W).get(W.idx(19,20))!;
  DIRS.forEach(([dx,dz],d)=>{if(!(W.bridge[W.idx(19,20)]&(1<<d)))return;
    const x=19-WORLD_HALF+0.5+dx*0.47,z=20-WORLD_HALF+0.5+dz*0.47;
    const h=pickStoneDeck(W,layout,x,centre.center+2,z,0,-1,0);
    assert(!h||h.y<centre.center+0.12,'railing blocks a connected junction arm');
  });
  layout.slabs.forEach(checkGeometry);
}
// A one-tile L over water may touch two raised bank approaches; its platform is a buried bank footing.
for(const dx of [-1,1])for(const dz of [-1,1]) {
  const W=new World(),O=new Objects(W,SEASONS.spring),E=new Editor(W,O);
  W.surf[W.idx(19,20)]=Surface.Water;W.solveWater();
  assert(E.bridge([[19+dx,20],[19,20],[19,20+dz]],false,BridgeKind.Stone),E.bridgeProblem??'short bank bend refused');
  W.updatePlateau();W.resettle();W.updatePlateau();
  const layout=stoneBridgeLayout(W,bridgeProfiles(W));
  assert(!layout.problem && layout.abutments.length===2 && layout.piers.length===1,'short bend misses its two bank seats or central platform');
}
// Existing paths obey the same masonry headroom rule as paths painted after bridge placement.
{
  const W=new World(),O=new Objects(W,SEASONS.spring),E=new Editor(W,O);
  W.surf[W.idx(19,20)]=Surface.Stone;W.solveWater();const before=W.snapshot();
  assert(!E.bridge([[18,20],[19,20],[20,20],[21,20]],false,BridgeKind.Stone) && E.bridgeProblem==='the ground is in the way','stone entombs an existing dry path');
  assert(World.same(before,W.snapshot()),'refused low crossing changes terrain');
}
// A straight material seam shares height but remains a selection boundary; mixed junctions are refused.
{
  const {W,E,route,tile}=fixture(6);
  for(let i=1;i<=6;i++) { W.bridge[W.idx(...tile(i))]=DECK|3; W.bridgeKind[W.idx(...tile(i))]=i<=3?BridgeKind.Wood:BridgeKind.Stone; }
  W.updatePlateau(); W.resettle(); W.updatePlateau();
  const profiles=bridgeProfiles(W), a=profiles.get(W.idx(...tile(3)))!, b=profiles.get(W.idx(...tile(4)))!;
  assert(close(a.faces[0],b.faces[1]),'material boundary has a step');
  assert(!stoneBridgeLayout(W,profiles).problem,'material boundary lacks bearing');
  assert(E.bridgeTiles(...tile(5)).every(p=>W.bridgeKind[W.idx(...p)]===BridgeKind.Stone),'selection crosses material boundary');
  E.eraseBridge(...tile(5));
  assert(W.bridge[W.idx(...tile(2))] && W.bridgeKind[W.idx(...tile(2))]===BridgeKind.Wood,'stone erase removes wood');
  // Rebuild a wood span and approach its side using stone.
  W.bridge.fill(0);W.bridgeKind.fill(0);W.solveWater();E.bridge(route());
  for(let z=18;z<20;z++)W.surf[W.idx(15,z)]=Surface.Water;
  W.solveWater();
  assert(!E.bridgePlan([[15,17],[15,18],[15,19],[15,20]],false,undefined,BridgeKind.Stone) && E.bridgeProblem?.includes('end to end'),'mixed junction accepted');
}
// Gentle grades are planar and supported; later ground edits cannot quietly strand a pier.
{
  const {W,E,route,tile}=fixture(6);
  W.h[W.idx(...tile(7))]=1;W.solveWater();
  assert(E.bridge(route(),false,BridgeKind.Stone),E.bridgeProblem??'gentle grade rejected');W.updatePlateau();W.resettle();W.updatePlateau();
  const layout=stoneBridgeLayout(W,bridgeProfiles(W));assert(!layout.problem,'gentle grade invalid');
  layout.slabs.forEach(checkGeometry);
  const pier=layout.piers[0], [px,pz]=W.tileAt(pier.x,pier.z);W.land[W.idx(px,pz)]=0;W.updatePlateau();
  assert(stoneBridgeLayout(W,bridgeProfiles(W)).problem,'terrain edit leaves unsupported stone');
}
// Deleting a branch can relocate the surviving piers; find a clear bearing around an existing fence.
{
  const W=new World(), O=new Objects(W,SEASONS.spring), E=new Editor(W,O);
  for(let x=13;x<=22;x++)for(let z=20;z<=22;z++)W.h[W.idx(x,z)]=-1;
  W.solveWater();
  assert(E.bridge(E.bridgeRoute([[12,20],[23,20]]),false,BridgeKind.Stone),E.bridgeProblem??'main span');W.updatePlateau();
  assert(E.bridge(E.bridgeRoute([[17,20],[17,23]]),false,BridgeKind.Stone),E.bridgeProblem??'stone branch');W.updatePlateau();
  W.fence[W.idx(20,20)]=1;
  assert(!stoneBridgeLayout(W,bridgeProfiles(W)).problem,'branch fixture already invalid');
  const before=W.snapshot();
  assert(E.eraseBridge(17,21),'adaptive branch deletion refused');
  assert(!stoneBridgeLayout(W,bridgeProfiles(W)).problem,'branch deletion strands surviving slabs');
  W.restore(before);
  W.fence[W.idx(20,20)]=0;
  assert(E.eraseBridge(17,21),'valid branch deletion refused');W.updatePlateau();
  assert(!stoneBridgeLayout(W,bridgeProfiles(W)).problem,'remaining span unsupported after deletion');
}
// Render and preview use the same layout and dispose their temporary geometry cleanly.
{
  const { W, E, route } = fixture(4);
  const before=W.snapshot(), plan=E.bridgePlan(route(),false,undefined,BridgeKind.Stone);
  assert(plan,'preview fixture');
  const features = new Features(W, true, false);
  features.previewBridge(plan!);
  assert(World.same(before,W.snapshot()),'rendered preview changes live world');
  assert(!features.bridgeGroup.visible && !features.stoneBridgeGroup.visible,'preview does not hide live decks');
  features.clearBridgePreview();
  E.bridge(route(),false,BridgeKind.Stone); W.updatePlateau(); features.rebuildBridges();
  assert(features.stoneBridgeGroup.children.length > 0 && features.bridgeGroup.children.length === 0,'stone rendered as wood');
  assert(features.wetPosts.length === [...features.stoneLayout.piers,...features.stoneLayout.abutments].filter(p=>p.wet && p.water !== undefined && p.top > p.water).length,'stone wakes missing');
  for (const p of features.stoneLayout.piers.filter(p => p.wet)) {
    assert(p.water !== undefined && p.base < p.water && p.top > p.water, 'pier contact ignores actual water level');
    const g = stonePierGeometry(p), pos = g.getAttribute('position'), normal = g.getAttribute('normal');
    assert(Array.from(pos.array).every(Number.isFinite) && Array.from(normal.array).every(Number.isFinite), 'invalid tapered pier geometry');
    for (const q of stonePierOutline(p, p.water!)) {
      const [ax, az] = DIRS[p.direction], u = (q.x-p.x)*ax+(q.z-p.z)*az, v = (q.x-p.x)*az+(q.z-p.z)*ax;
      assert(Math.abs(u) <= (p.length+p.footing)/2+1e-6 && Math.abs(v) <= (p.width+p.footing)/2+1e-6, 'cutwater escapes validated footing');
    }
    g.dispose();
  }
  const livePosts=features.wetPosts; features.previewBridge(new Map()); features.clearBridgePreview();
  assert(features.wetPosts===livePosts && livePosts.length>0,'cancelled preview loses live pier wakes');
  const h = new History(new Objects(W,SEASONS.spring),W,()=>{}), after=W.snapshot();
  h.record({add:[],remove:[],world:{before,after}}); h.undo(); assert(World.same(before,W.snapshot()),'undo loses material');
  h.redo(); assert(World.same(after,W.snapshot()),'redo loses material');
  assert(!bridgeUnderpass(W,[...bridgeProfiles(W).values()][0]),'low stone has underpass');
}
// Version 3 round trip, older wooden saves, and legacy smaller islands.
{
  let raw=''; Object.assign(globalThis,{localStorage:{getItem:()=>raw,setItem:(_k:string,v:string)=>{raw=v;}}});
  const { W,E,route }=fixture(3); E.bridge(route(),false,BridgeKind.Stone);
  const meta={hour:9,day:1,speed:1 as const,playing:true,season:'spring' as const,letChange:false,weather:'clear' as const,autoWeather:false};
  assert(writeSave(W,[],meta),'save write failed');
  const save=readSave(); assert(save && World.same(W.snapshot(),save.land),'stone save round trip failed');
  const current=JSON.parse(raw);
  // (versions 1 and 2 were from before stone bridges, rice bunds and canals: they hold none of them)
  const older=(version:number)=>{ const old=structuredClone(current); old.v=version; for(const key of ['bridgeKind','bund','canal']) delete old.land[key]; return old; };
  for(const version of [1,2]) { raw=JSON.stringify(older(version));
    const loaded=readSave(); assert(loaded && loaded.land.bridgeKind.every(k=>k===0),'old save fails to default to wood'); }
  // a 32-tile island: set in the middle of this one, its own tiles kept, a flat meadow round it
  const small=older(2), SZ=32, o=(N-SZ)/2, levels=new Uint8Array(SZ*SZ); levels[0]=2; levels[SZ*SZ-1]=3;
  for(const key of ['h','land','surf','hint','bridge','fence']) small.land[key]=btoa(String.fromCharCode(...(key==='h' ? levels : new Uint8Array(SZ*SZ).fill(key==='land'?1:key==='hint'?255:0))));
  delete small.land.hill; small.objects=[['rock',1.5,-2.5,0,7]]; raw=JSON.stringify(small);
  const moved=readSave(); assert(moved,'small save migration failed');
  const L=moved!.land;
  for(const key of ['h','land','surf','hint','bridge','bridgeKind','fence','bund','canal'] as const) assert(L[key]?.length===N*N,`small save's ${key} has the wrong size`);
  assert(L.h[o*N+o]===2 && L.h[(o+SZ-1)*N+o+SZ-1]===3 && L.h.reduce((n,v)=>n+(v?1:0),0)===2,'small island not set in the middle');
  assert(L.land.every(v=>v===1) && L.hint.every(v=>v===-1) && L.bund!.every(v=>!v) && L.canal!.every(v=>!v),'small island\'s rim is not plain meadow');
  assert(moved!.objects.length===1 && moved!.objects[0].x===1.5 && moved!.objects[0].z===-2.5,'small save moved its objects');
}
console.log(`${layouts} stone layouts · ${meshes} slab meshes · ${archMeshes} arch meshes · ${landings} landing samples · ${detailChecks} parapet and coping blocks · both axes and directions`);
console.log(`${roadLayouts} wide-road arch/pillar transitions · both materials, axes, joined decks, previews, ground erasure and undo/redo.`);
console.log('Wood arches, wide decks, movement, rejection, junctions, picking, previews, undo and save migrations pass.');
