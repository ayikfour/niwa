import * as THREE from 'three';
import { TUNE } from '../tune';
import { U } from './shared';

/**
 * What the cursor works on, for the see-through hole: a spot (on the ground, or a bridge deck), or an object, by
 * its box. Around it, whatever stands nearer the camera and higher up is cut away in the toon shader (render/shared
 * SEE_BODY), so work behind a house, a tree or a rise needs no turn of the island. An object is never cut by its
 * own hole: the hole starts past its front and above its foot.
 */
export type Aim = { at: THREE.Vector3 } | { box: THREE.Box3 };

const view = new THREE.Vector3(), mid = new THREE.Vector3(), corner = new THREE.Vector3();

/**
 * Aims the hole and eases it in and out (`off`: a shot is being framed or filmed, so no hole at all). True while
 * it's still fading, so the frame rate should stay up.
 */
export function updateSee(dt: number, aim: Aim | null, cam: THREE.Camera, off: boolean): boolean {
  const S = TUNE.see;
  cam.getWorldDirection(view);
  U.uSeeView.value.copy(view);
  U.uSeeEdge.value = S.edge;
  if (off || !S.on) { U.uSeeOn.value = 0; return false; }
  if (aim && 'at' in aim) {
    U.uSeeAt.value.copy(aim.at); U.uSeeNear.value = 0; U.uSeeFloor.value = aim.at.y; U.uSeeR.value = S.radius;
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
    U.uSeeAt.value.copy(mid); U.uSeeNear.value = near; U.uSeeFloor.value = b.min.y;
    U.uSeeR.value = Math.max(S.radius, across * 0.8);
  }
  const to = aim ? 1 : 0, now = U.uSeeOn.value;
  if (now === to) return false;
  U.uSeeOn.value = to > now ? Math.min(to, now + dt / S.fadeIn) : Math.max(to, now - dt / S.fadeOut);
  return true;
}
