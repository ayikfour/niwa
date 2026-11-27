import { BridgeKind } from './bridges';
import { Editor } from './edit';
import type { Objects } from './objects';
import { HALF, HN, K, Surface, type World } from './world';

/** Development-only comparison (`?bridges`): real editing rules and a pond shared by wood and stone. */
export function bridgeStudy(W: World, objects: Objects, wide = false, raised = false, underpass = false, offCenter = false, junction = false, mode = '') {
  objects.clear(); W.h.fill(0); W.hill.fill(0); W.land.fill(1); W.surf.fill(Surface.Grass);
  W.bridge.fill(0); W.bridgeKind.fill(0); W.fence.fill(0); W.hint.fill(-1);
  if (mode === 'staggered' || mode === 'staggered-raised' || mode === 'staggered-ends') {
    const raisedMouth = mode !== 'staggered';
    const staggerBoth = mode === 'staggered-ends';
    const editor = new Editor(W, objects);
    for (const [row, kind] of [[21, BridgeKind.Stone], [26, BridgeKind.Wood]] as const) {
      for (let lane = 0; lane < 2; lane++) {
        const finish = raisedMouth && !staggerBoth ? 27 : 27 + lane;
        if (!raisedMouth) for (let x = 21 + lane; x < finish; x++) W.surf[W.idx(x, row + lane)] = Surface.Water;
        else {
          for (const x of [18+lane,19+lane,20+lane,finish,finish+1,finish+2]) W.h[W.idx(x,row+lane)] = 4;
          if(lane) for(let z=(row+lane)*K;z<=(row+lane+1)*K;z++)for(let x=(20+lane)*K;x<=(21+lane)*K;x++)W.hill[z*HN+x]=0.12;
        }
      }
      W.solveWater();
      for (let lane = 0; lane < 2; lane++) {
        const finish = raisedMouth && !staggerBoth ? 27 : 27 + lane;
        const route = Array.from({length: finish - 20 - lane + 1}, (_, i): [number, number] => [20 + lane + i, row + lane]);
        if (!editor.bridge(route, false, kind)) throw new Error(editor.bridgeProblem ?? 'Staggered study failed');
        for (const x of [18 + lane,19 + lane,20 + lane,finish,finish+1,finish+2]) editor.path(x,row + lane,kind === BridgeKind.Stone);
        W.updatePlateau();
      }
    }
    W.solveWater(); W.updatePlateau(); return;
  }
  if (!underpass) for (let x = 21; x <= 26; x++) for (let z = 18; z <= 28; z++) W.surf[W.idx(x, z)] = Surface.Water;
  if (offCenter) for (let x = 21; x <= 26; x++) for (let z = 16; z <= 30; z++) W.h[W.idx(x, z)] = -1;
  if (raised || underpass || junction) for(let z=17;z<=29;z++) for(const x of [18,19,20,27,28,29]) W.h[W.idx(x,z)]=offCenter||junction?4:underpass?2:x<=20?3:4;
  if (junction) for (const x of [22,23,24,25]) for (const z of [29,30]) W.h[W.idx(x,z)] = 4;
  W.solveWater();
  const editor = new Editor(W, objects);
  const junctionKind = mode === 'junction-wood' ? BridgeKind.Wood : BridgeKind.Stone;
  const crossings: [number, BridgeKind][] = junction ? [[21, junctionKind], [22, junctionKind]] : wide ? [[21, BridgeKind.Stone], [22, BridgeKind.Stone], [25, BridgeKind.Wood]] : [[21, BridgeKind.Stone], [25, BridgeKind.Wood]];
  for (const [row, kind] of crossings) {
    const route = Array.from({ length: 8 }, (_, i): [number, number] => [20 + i, row]);
    if (!editor.bridge(route, false, kind)) throw new Error(editor.bridgeProblem ?? 'Bridge study failed');
    for (const x of [18, 19, 20, 27, 28, 29]) editor.path(x, row, kind === BridgeKind.Stone);
    W.updatePlateau();
  }
  if (junction) for (const x of [23,24]) {
    const route = Array.from({ length: 8 }, (_, i): [number, number] => [x, 22+i]);
    if (!editor.bridge(route, false, junctionKind)) throw new Error(editor.bridgeProblem ?? 'Junction study failed');
    for (const z of [29,30]) editor.path(x,z,true);
    W.updatePlateau();
  }
  if (underpass) for (let z = 16; z <= 30; z++) for (const x of wide ? [23, 24] : [offCenter ? 22 : 23]) {
    if (!editor.path(x, z, false)) throw new Error(editor.pathProblem ?? 'Underpass study failed');
    W.updatePlateau();
  }
  W.solveWater(); W.updatePlateau();
  for (const [item, x, z, seed] of [['bush', 19, 18, 411], ['bush', 28, 23, 412], ['rock', 20, 27, 413], ['flowers', 28, 20, 414]] as const)
    objects.add(objects.rec(item, x - HALF + 0.5, z - HALF + 0.5, 0, seed));
}
