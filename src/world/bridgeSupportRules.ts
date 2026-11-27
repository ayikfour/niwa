import { BridgeKind, bridgeProfiles, straightDeck, type DeckProfile } from './bridges';
import { bridgeSupports } from './bridgeSupports';
import { stoneBridgeLayout } from './stoneBridge';
import { N, type World } from './world';

export function nearPath(W: World, x: number, z: number) {
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
    if (W.isPath(x + dx, z + dz)) return true;
  return false;
}

/** Stone always needs validation; timber also validates shared junction frames and lower-road arches. */
export function needsBridgeSupportValidation(W: World) {
  return W.bridge.some((code, i) => {
    if (!code) return false;
    const x = i % N, z = Math.floor(i / N);
    return W.bridgeKind[i] === BridgeKind.Stone || !straightDeck(code) || nearPath(W, x, z);
  });
}
export function bridgeSupportProblem(W: World, profiles: ReadonlyMap<number, DeckProfile> = bridgeProfiles(W)) {
  if (W.bridge.some((code, i) => code && W.bridgeKind[i] === BridgeKind.Stone)) {
    const problem = stoneBridgeLayout(W, profiles).problem;
    if (problem) return problem;
  }
  return bridgeSupports(W, profiles).problem;
}
