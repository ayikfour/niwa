import * as THREE from 'three';
import { TUNE } from '../tune';
import { HALF, N, type World } from '../world/world';
import { U } from './shared';

/**
 * What the cursor works on, for the see-through hole: a spot (on the ground, or a bridge deck), or an object, by
 * its box. Around it, whatever stands nearer the camera and higher up is cut away in the toon shader (render/shared
 * SEE_BODY), so work behind a house, a tree or a rise needs no turn of the island. An object is never cut by its
 * own hole: the hole starts past its front and above its foot. The hole is cut clean over what the work covers (a
 * brush's reach, the thing being placed) and thins out in a soft rim past that.
 */
export type Aim = { at: THREE.Vector3; reach?: number } | { box: THREE.Box3 };

const STORE = 'niwa:seeThrough';
/** The player's switch for the hole (More menu), remembered. */
export const seeThrough = (() => {
  let on = true;
  try { on = localStorage.getItem(STORE) !== '0'; } catch { /* storage unavailable */ }
  return {
    get on() { return on; },
    set on(v: boolean) { on = v; try { localStorage.setItem(STORE, v ? '1' : '0'); } catch { /* ignore */ } },
  };
})();

const view = new THREE.Vector3(), mid = new THREE.Vector3(), corner = new THREE.Vector3();

/** Ground samples per tile in the height map (cliff outlines wander inside tiles: a tile's own level won't do). */
const GK = 4, GG = N * GK + 1;
/**
 * The ground's height over the island, for the hole to tell open ground from a rise's inside: (h + 2) / 10 in a
 * byte (about 4 cm steps); off the island it reads as high as it goes, so the hole never opens onto the void there.
 */
const ground = (() => {
  const data = new Uint8Array(GG * GG), texture = new THREE.DataTexture(data, GG, GG, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  U.uSeeGround.value = texture;
  // world x, z → texture coordinates: sample g sits at g / GK - HALF
  U.uSeeGroundXf.value.set(GK / GG, (HALF * GK + 0.5) / GG);
  return { data, texture, version: -1 };
})();

/** Sample the ground again (only while the hole's in use, and only after the ground changed shape). */
/**
 * Sample the ground again (only while the hole's in use, and only after the ground changed shape). Each sample
 * keeps the highest ground within one sample of it: between samples the drawn ground is finer than the map (a
 * cliff's lip is sharper than a straight line from its top to its foot), and a map that read it low would let the
 * hole open onto a rise's inside in a thin strip along its edge. Read high, the edge just stays drawn.
 */
const raw = new Uint8Array(GG * GG);
function readGround(W: World, version: number) {
  if (version === ground.version) return;
  ground.version = version;
  for (let gz = 0; gz < GG; gz++) for (let gx = 0; gx < GG; gx++) {
    const y = W.surfaceY(gx / GK - HALF, gz / GK - HALF);
    raw[gz * GG + gx] = y === -Infinity ? 255 : Math.max(0, Math.min(255, Math.round((y + 2) * 25.5)));
  }
  const d = ground.data;
  for (let gz = 0; gz < GG; gz++) for (let gx = 0; gx < GG; gx++) {
    let m = 0;
    for (let z = Math.max(0, gz - 1); z <= Math.min(GG - 1, gz + 1); z++)
      for (let x = Math.max(0, gx - 1); x <= Math.min(GG - 1, gx + 1); x++) m = Math.max(m, raw[z * GG + x]);
    d[gz * GG + gx] = m;
  }
  ground.texture.needsUpdate = true;
}

/**
 * Aims the hole and eases it in and out (`off`: a shot is being framed or filmed, so no hole at all). True while
 * it's still fading, so the frame rate should stay up.
 */
export function updateSee(dt: number, aim: Aim | null, cam: THREE.Camera, off: boolean, land: { world: World; version: number }): boolean {
  const S = TUNE.see;
  cam.getWorldDirection(view);
  U.uSeeView.value.copy(view);
  U.uSeeEdge.value = S.edge;
  if (off || !S.on || !seeThrough.on) { U.uSeeOn.value = 0; return false; }
  if (aim || U.uSeeOn.value > 0) readGround(land.world, land.version);
  if (aim && 'at' in aim) {
    U.uSeeAt.value.copy(aim.at); U.uSeeNear.value = 0; U.uSeeFloor.value = aim.at.y; U.uSeeCore.value = aim.reach ?? 0;
  } else if (aim) {
    // from the object's middle: how far it reaches toward the camera, and across the view
    const b = aim.box;
    b.getCenter(mid);
    let near = 0, across = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(mid);
      const toward = -corner.dot(view);
      near = Math.max(near, toward);
      across = Math.max(across, corner.addScaledVector(view, toward).length());
    }
    U.uSeeAt.value.copy(mid); U.uSeeNear.value = near; U.uSeeFloor.value = b.min.y; U.uSeeCore.value = across;
  }
  U.uSeeR.value = S.radius;
  const to = aim ? 1 : 0, now = U.uSeeOn.value;
  if (now === to) return false;
  U.uSeeOn.value = to > now ? Math.min(to, now + dt / S.fadeIn) : Math.max(to, now - dt / S.fadeOut);
  return true;
}
