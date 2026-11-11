import * as THREE from 'three';
import { PPU } from './shared';

const ZOOM_MIN = 1, ZOOM_MAX = 6;

/**
 * Orthographic 2:1 camera with 90° rotation steps, pixel-snapped rendering and
 * sub-pixel smooth panning (the snapped remainder is applied to the upscaled image).
 */
export class CameraRig {
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  readonly renderCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  readonly target = new THREE.Vector3();
  elev = Math.PI / 6; // 30° → 2:1 tiles
  zoom = 3;
  az = Math.PI / 4;
  private azTarget = Math.PI / 4;
  private dispScale = 3; private zoomFrom = 3; private zoomT = 1; private rtPixel = 3;
  private readonly R = new THREE.Vector3(); private readonly F = new THREE.Vector3();

  constructor(
    private renderer: THREE.WebGLRenderer,
    private rt: THREE.WebGLRenderTarget,
    private post: THREE.ShaderMaterial,
    private half: number,
  ) {
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  /** Index 0–3 of the current 90° view (useful for rotating placement previews). */
  get quarter() { return (((Math.round((this.azTarget - Math.PI / 4) / (Math.PI / 2))) % 4) + 4) % 4; }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    const rw = Math.ceil(innerWidth / this.rtPixel) + 4, rh = Math.ceil(innerHeight / this.rtPixel) + 4;
    this.rt.setSize(rw, rh);
    const u = this.post.uniforms;
    u.uRes.value.set(rw, rh); u.uScreen.value.set(innerWidth, innerHeight); u.uDpr.value = this.renderer.getPixelRatio();
    const c = this.camera;
    c.left = -rw / (2 * PPU); c.right = rw / (2 * PPU); c.top = rh / (2 * PPU); c.bottom = -rh / (2 * PPU);
    c.updateProjectionMatrix();
  }

  setZoom(z: number) {
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (z === this.zoom) return;
    this.zoomFrom = this.dispScale; this.zoom = z; this.zoomT = 0;
    this.rtPixel = Math.min(this.zoomFrom, z); // render big enough for the whole animation
    this.resize();
    this.onZoom?.(z);
  }
  onZoom?: (z: number) => void;

  rotate(dir: 1 | -1) { this.azTarget += dir * Math.PI / 2; }

  panBy(dxPx: number, dyPx: number) {
    const wpp = 1 / (PPU * this.dispScale);
    this.R.setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    this.F.setFromMatrixColumn(this.camera.matrixWorld, 1).setY(0).normalize();
    this.target.addScaledVector(this.R, -dxPx * wpp).addScaledVector(this.F, dyPx * wpp / Math.sin(this.elev));
    this.target.x = Math.max(-this.half, Math.min(this.half, this.target.x));
    this.target.z = Math.max(-this.half, Math.min(this.half, this.target.z));
  }

  /** Mouse drag (when allowed), trackpad scroll = pan; pinch or mouse wheel = zoom. */
  attach(el: HTMLElement, canDragPan: (e: PointerEvent) => boolean = () => true) {
    let drag: { x: number; y: number; id: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 1 || (e.button === 0 && canDragPan(e))) { drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; el.setPointerCapture(e.pointerId); }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      this.panBy(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY;
    });
    const end = () => { drag = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    let pinch = 0, wheel = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) { // trackpad pinch
        pinch -= e.deltaY; if (Math.abs(pinch) > 14) { this.setZoom(this.zoom + Math.sign(pinch)); pinch = 0; }
        return;
      }
      const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
      if (mouseWheel) { wheel += e.deltaY; if (Math.abs(wheel) >= 40) { this.setZoom(this.zoom - Math.sign(wheel)); wheel = 0; } }
      else this.panBy(-e.deltaX, -e.deltaY);
    }, { passive: false });
  }

  update(dt: number) {
    this.az += (this.azTarget - this.az) * Math.min(1, dt * 12);
    if (Math.abs(this.azTarget - this.az) < 1e-4) this.az = this.azTarget;
    if (this.zoomT < 1) {
      this.zoomT = Math.min(1, this.zoomT + dt / 0.22);
      const e = 1 - Math.pow(1 - this.zoomT, 3);
      this.dispScale = this.zoomFrom + (this.zoom - this.zoomFrom) * e;
      if (this.zoomT === 1) { this.dispScale = this.zoom; this.rtPixel = this.zoom; this.resize(); }
    }
    const u = this.post.uniforms;
    u.uScale.value = this.dispScale;

    const c = this.camera, R = 60, t = this.target;
    c.position.set(t.x + Math.cos(this.elev) * Math.sin(this.az) * R, t.y + Math.sin(this.elev) * R, t.z + Math.cos(this.elev) * Math.cos(this.az) * R);
    c.lookAt(t); c.updateMatrixWorld();

    // Snap the render camera to the art-pixel grid; hand the remainder to the upscale pass.
    const rc = this.renderCam;
    rc.copy(c); rc.updateMatrixWorld();
    const cr = this.R.setFromMatrixColumn(rc.matrixWorld, 0), dr = rc.position.dot(cr);
    const cu = this.F.setFromMatrixColumn(rc.matrixWorld, 1), du = rc.position.dot(cu);
    const tex = 1 / PPU, sr = Math.round(dr / tex) * tex - dr, su = Math.round(du / tex) * tex - du;
    rc.position.addScaledVector(cr, sr).addScaledVector(cu, su); rc.updateMatrixWorld();
    u.uOffset.value.set(sr / tex, su / tex);
  }

  /** Screen point → ray, using the un-snapped camera (what the user sees after the offset). */
  ray(clientX: number, clientY: number, out = new THREE.Raycaster()) {
    // The frustum spans the render target (slightly larger than the screen), shown at dispScale.
    const rw = this.post.uniforms.uRes.value.x, rh = this.post.uniforms.uRes.value.y;
    const ndc = new THREE.Vector2(((clientX - innerWidth / 2) / this.dispScale) / (rw / 2), -((clientY - innerHeight / 2) / this.dispScale) / (rh / 2));
    out.setFromCamera(ndc, this.camera);
    return out;
  }
}
