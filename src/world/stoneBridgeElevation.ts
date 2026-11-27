import { BridgeKind, DECK_HALF, STONE_THICKNESS, DECK_THICKNESS, bridgeKind, bridgeLanding, deckCode, linkBit, offsetTile, parallelDeck, sharedLandingSide, type DeckProfile } from './bridges';
import { pathClearance } from './pathClearance';
import { DIRS, HALF, type World } from './world';

const GRADE = 0.35, MAX_CROWN = 0.45;
// Preferred room for masonry openings; the layout checks the actual soffit and
// refuses a site when its pinned entrances cannot accommodate the required clearance.
const WATER_ROOM = 0.6, ROAD_ROOM = 1.1;
/** Minimum air under the slab, including at low riverbank entrances. */
export const STONE_WATER_GAP = 0.04;

/** Entrance height is a bank threshold; only adjacent water can require a small extra rise. */
export function stoneEntranceHeight(W: World, x: number, z: number, d: number, bank: number) {
  const [ax,az] = DIRS[d], sx = Math.abs(az), sz = Math.abs(ax);
  let height = bank;
  for (const u of [0,0.25,0.48]) for (const v of [-DECK_HALF,0,DECK_HALF]) {
    const px = x-HALF+0.5+ax*u+sx*v, pz = z-HALF+0.5+az*u+sz*v, water = W.waterAt(px,pz);
    if (Number.isFinite(water) && W.wetAt(px,pz)>0.3)
      height = Math.max(height,water+STONE_THICKNESS-DECK_THICKNESS/2+STONE_WATER_GAP);
  }
  return height;
}

/** Lift the connected masonry surface, keeping every entrance/material seam pinned.
 * Shared knots make width, bends and staggered mouth plateaus one elevation decision.
 * A bounded crown is propagated at a gentle grade; actual masonry still validates clearance.
 */
export function fitStoneElevations(W: World, profiles: Map<number,DeckProfile>, nodes: ReadonlySet<number>, platforms: readonly DeckProfile[][]) {
  const stone = [...profiles.values()].filter(p=>bridgeKind(W,...p.tile)===BridgeKind.Stone);
  if (!stone.length) return;
  const parent: number[] = [], base: number[] = [], fixed = new Map<number,number>();
  const knots = new Map<number,number[]>(), edges: [number,number,number][] = [];
  const add = (y: number) => { const i=parent.length; parent.push(i);base.push(y);return i; };
  const root = (i: number): number => parent[i]===i ? i : parent[i]=root(parent[i]);
  const join = (a: number,b: number) => { a=root(a);b=root(b);if(a!==b)parent[b]=a; };
  for (const p of stone) knots.set(W.idx(...p.tile),[add(p.center),...p.faces.map(add)]);
  for (const p of stone) {
    const id=W.idx(...p.tile), k=knots.get(id)!;
    DIRS.forEach((_,d)=>{
      if (!(deckCode(W,...p.tile)&linkBit(d))) return;
      const tile=offsetTile(p.tile,d), other=knots.get(W.idx(...tile));
      if (other) join(k[d+1],other[(d^1)+1]);
      else fixed.set(k[d+1],p.faces[d]);
      edges.push([k[0],k[d+1],nodes.has(id)?0.5-DECK_HALF:0.5]);
    });
    for (const side of [0,2]) {
      const other=profiles.get(W.idx(...offsetTile(p.tile,side))), q=other&&knots.get(W.idx(...other.tile));
      if (!other||!q||!parallelDeck(W,p.tile,side)) continue;
      const axis=side<2?2:0;
      if ([0,axis+1,(axis^1)+1].every(i=>Math.abs(base[k[i]]-base[q[i]])<0.035))
        for(const i of [0,axis+1,(axis^1)+1])join(k[i],q[i]);
    }
    DIRS.forEach((_,d)=>{
      if (!bridgeLanding(W,...p.tile,d)) return;
      for (const side of d<2?[2,3]:[0,1]) if (sharedLandingSide(W,p.tile,d,side)) {
        const q=knots.get(W.idx(...offsetTile(offsetTile(p.tile,d),side)));
        if(q&&Math.abs(base[q[0]]-p.faces[d])<0.035)join(k[d+1],q[0]);
      }
    });
  }
  for (const platform of platforms) {
    const group=platform.map(p=>knots.get(W.idx(...p.tile))).filter((p):p is number[]=>!!p);
    for(const k of group.slice(1))join(group[0][0],k[0]);
  }
  // Collapse shared points before solving heights; every lane uses the same
  // starting profile and the same fixed bank/material-boundary anchors.
  const b=new Map<number,number>(), pins=new Map<number,number>();
  base.forEach((y,i)=>b.set(root(i),Math.max(b.get(root(i))??-Infinity,y)));
  for(const [i,y] of fixed)pins.set(root(i),Math.max(pins.get(root(i))??-Infinity,y));
  const graph=new Map([...b.keys()].map(i=>[i,[] as [number,number][]]));
  for(const [a,c,distance] of edges) {
    const i=root(a),j=root(c);if(i===j)continue;
    const limit=Math.max(GRADE*distance,Math.abs(b.get(i)!-b.get(j)!));
    graph.get(i)!.push([j,limit]);graph.get(j)!.push([i,limit]);
  }
  const upper=new Map([...b].map(([i,y])=>[i,pins.get(i)??y+MAX_CROWN]));
  // Propagate bank limits inward so a clearance request cannot create a steep
  // final half-tile or lift an entrance. Preserve the site's original grade.
  for(let pass=0;pass<parent.length;pass++) {
    let changed=false;
    for(const [i,links] of graph)for(const [j,limit] of links) {
      const cap=upper.get(i)!+limit;
      if(cap<upper.get(j)!-1e-6){upper.set(j,cap);changed=true;}
    }
    if(!changed)break;
  }
  const target=new Map(b), pathAt=pathClearance(W);
  const demand=(i:number,x:number,z:number)=>{
    const r=root(i), water=W.waterAt(x,z), tile=W.tileAt(x,z);
    let wanted=b.get(r)!;
    if(Number.isFinite(water)&&W.wetAt(x,z)>0.3)wanted=Math.max(wanted,water+WATER_ROOM);
    if(W.bridge[W.idx(...tile)]&&pathAt(x,z,0.04))
      wanted=Math.max(wanted,W.visibleSurface(...tile,x,z)+ROAD_ROOM);
    target.set(r,Math.max(target.get(r)!,Math.min(upper.get(r)!,wanted)));
  };
  for(const p of stone) {
    const k=knots.get(W.idx(...p.tile))!, x=p.tile[0]-HALF+0.5,z=p.tile[1]-HALF+0.5;
    for(const a of [-DECK_HALF,0,DECK_HALF])for(const c of [-DECK_HALF,0,DECK_HALF])demand(k[0],x+a,z+c);
    DIRS.forEach(([dx,dz],d)=>{
      if(!(deckCode(W,...p.tile)&linkBit(d)))return;
      for(const v of [-DECK_HALF,0,DECK_HALF])demand(k[d+1],x+dx*0.5+Math.abs(dz)*v,z+dz*0.5+Math.abs(dx)*v);
    });
  }
  // A full-span arch needs a broad crown, including when the road is off-centre.
  // Share the requested rise through each connected surface, then taper it to its
  // pinned entrances using the bank-distance caps computed above.
  const seen = new Set<number>();
  for (const start of graph.keys()) {
    if (seen.has(start)) continue;
    const component = [start]; seen.add(start);
    let rise = 0;
    for (let at = 0; at < component.length; at++) {
      const i = component[at]; rise = Math.max(rise,target.get(i)!-b.get(i)!);
      for (const [j] of graph.get(i)!) if (!seen.has(j)) { seen.add(j);component.push(j); }
    }
    for (const i of component) target.set(i,Math.min(upper.get(i)!,b.get(i)!+rise));
  }
  for(let pass=0;pass<parent.length;pass++) {
    let changed=false;
    for(const [i,links] of graph)for(const [j,limit] of links) {
      const y=Math.min(upper.get(j)!,target.get(i)!-limit);
      if(y>target.get(j)!+1e-6){target.set(j,y);changed=true;}
    }
    if(!changed)break;
  }
  for(const p of stone) {
    const k=knots.get(W.idx(...p.tile))!;p.center=target.get(root(k[0]))!;
    p.faces=DIRS.map((_,d)=>deckCode(W,...p.tile)&linkBit(d)?target.get(root(k[d+1]))!:p.center) as DeckProfile['faces'];
  }
}
