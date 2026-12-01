import * as THREE from 'three';
import { PPU } from './shared';

const ZOOM_MIN = 1, ZOOM_MAX = 4; // screen pixels per art pixel (32 art px per tile)
/** Room the viewfinder leaves around a shot: the label strip above it, the dock below, a margin each side (client px). */
export const FRAME_TOP = 64, FRAME_BOTTOM = 124, FRAME_SIDE = 56;
/** How far a shot zooms: the share of the game's art density, out and in. */
export const SHOT_ZOOM = [0.6, 1.6] as const;

/**
 * Orthographic 2:1 camera with 90° rotation steps, pixel-snapped rendering and
 * sub-pixel smooth panning (the snapped remainder is applied to the upscaled image).
 */
export class CameraRig {
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  readonly renderCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  readonly target = new THREE.Vector3();
  elev = Math.PI / 6; // 30° → 2:1 tiles
  zoom = 2;
  az = Math.PI / 4;
  private azTarget = Math.PI / 4;
  private azFrom = Math.PI / 4; private rotT = 1;
  /** Seconds a 90° turn takes. */
  rotateTime = 0.35;
  /** Render the turn at screen resolution (smooth) instead of art pixels, then settle back. */
  smoothRotate = false;
  /** Supersampling factor: 1 = art pixels (16 per unit); higher = finer, used during a smooth turn. */
  /** Render pixels per art pixel (above 1 only while a smooth rotation supersamples). */
  k = 1;
  private dispScale = 2; private zoomFrom = 2; private zoomT = 1; private rtPixel = 2;
  /**
   * The viewfinder: a shot of exactly `w` × `h` art pixels, to be scaled up `lens` times on export. While it's set,
   * only the shot is rendered (plus the usual 2-pixel margin), shown at `show` screen pixels per art pixel and
   * centred on `center`; the lens (tilt-shift, vignette) is framed on the shot as the export will see it.
   */
  private frame: { w: number; h: number; lens: number } | null = null;
  /** Screen pixels per art pixel the shot is shown at, and where its middle is (client pixels). */
  show = 1;
  /** More room kept below the shot (a moment's clip tray sits there), client pixels. */
  frameRoom = 0;
  readonly center = new THREE.Vector2();
  /**
   * How close the shot is: art pixels per world unit as a share of the game's own (1 = as the island is drawn in
   * play). Zooming a shot changes how much island the camera takes in, never the pixels, so it can glide.
   */
  shotZoom = 1;
  private shotZoomTo = 1;
  /** The shot's zoom was set (the wheel, a pinch, + −). */
  onShotZoom?: (z: number) => void;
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
    const f = this.frame;
    const rw = f ? f.w * this.k + 4 : Math.ceil(innerWidth * this.k / this.rtPixel) + 4, rh = f ? f.h * this.k + 4 : Math.ceil(innerHeight * this.k / this.rtPixel) + 4;
    this.rt.setSize(rw, rh);
    const u = this.post.uniforms, dpr = this.renderer.getPixelRatio();
    u.uRes.value.set(rw, rh); u.uScreen.value.set(innerWidth, innerHeight); u.uDpr.value = dpr;
    if (f) {
      // the shot fills the room between a strip at the top (its label) and the dock, as large as fits: every
      // format as tall as the screen allows (the preview may round its pixels unevenly; the export never does)
      const top = FRAME_TOP, bottom = FRAME_BOTTOM + this.frameRoom, aw = innerWidth - 2 * FRAME_SIDE, ah = innerHeight - top - bottom;
      this.show = Math.min(aw / f.w, ah / f.h);
      this.center.set(Math.round(innerWidth / 2), Math.round(top + ah / 2));
    } else this.center.set(innerWidth / 2, innerHeight / 2);
    u.uCenter.value.set(this.center.x, innerHeight - this.center.y);
    this.fitCamera();
  }

  /** Art pixels per world unit, as rendered now (the shot's zoom changes it while framing). */
  get ppu() { return PPU * this.k * (this.frame ? this.shotZoom : 1); }

  /** The camera spans the render target at the current art density. */
  private fitCamera() {
    const c = this.camera, rw = this.rt.width, rh = this.rt.height, ppu = this.ppu;
    c.left = -rw / (2 * ppu); c.right = rw / (2 * ppu); c.top = rh / (2 * ppu); c.bottom = -rh / (2 * ppu);
    c.updateProjectionMatrix();
  }

  /** Zoom the shot by `factor`, or to `to`; it glides there unless `instant`. */
  zoomShot(factor: number, to?: number, instant = false) {
    const z = Math.max(SHOT_ZOOM[0], Math.min(SHOT_ZOOM[1], to ?? this.shotZoomTo * factor));
    if (z === this.shotZoomTo && !instant) return;
    this.shotZoomTo = z;
    if (instant) { this.shotZoom = z; this.fitCamera(); }
    this.onShotZoom?.(z);
  }

  /** Frame a shot of `w` × `h` art pixels (null: back to the full view). */
  setFrame(f: { w: number; h: number; lens: number } | null) {
    this.frame = f;
    this.resize();
  }
  /** The shot being framed (null: the full view). */
  get shot() { return this.frame; }

  setZoom(z: number) {
    if (this.frame) { if (z !== this.zoom) this.zoomShot(z > this.zoom ? 1.15 : 1 / 1.15); return; }
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (z === this.zoom) return;
    this.zoomFrom = this.dispScale; this.zoom = z; this.zoomT = 0;
    this.rtPixel = Math.min(this.zoomFrom, z); // render big enough for the whole animation
    this.resize();
    this.onZoom?.(z);
  }
  onZoom?: (z: number) => void;

  rotate(dir: 1 | -1) {
    this.azFrom = this.az; this.azTarget += dir * Math.PI / 2; this.rotT = 0;
    if (this.smoothRotate && this.k === 1) { this.k = Math.max(1, Math.round(this.dispScale)); this.resize(); }
  }
  get rotating() { return this.rotT < 1; }

  panBy(dxPx: number, dyPx: number) {
    const wpp = 1 / (this.frame ? PPU * this.shotZoom * this.show : PPU * this.dispScale);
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
      if (this.frame && e.ctrlKey) { this.zoomShot(Math.exp(-e.deltaY * 0.012)); return; } // a pinch zooms a shot smoothly
      if (this.frame && (e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY)))) {
        this.zoomShot(Math.pow(1.12, -Math.sign(e.deltaY))); return; // and a mouse wheel in small notches
      }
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
    // fixed-length ease-in-out turn: starts and settles cleanly instead of crawling the last degrees
    if (this.rotT < 1) {
      this.rotT = Math.min(1, this.rotT + dt / this.rotateTime);
      const t = this.rotT, e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.az = this.azFrom + (this.azTarget - this.azFrom) * e;
      if (this.rotT === 1) { this.az = this.azTarget; if (this.k !== 1) { this.k = 1; this.resize(); } }
    }
    if (this.zoomT < 1) {
      this.zoomT = Math.min(1, this.zoomT + dt / 0.22);
      const e = 1 - Math.pow(1 - this.zoomT, 3);
      this.dispScale = this.zoomFrom + (this.zoom - this.zoomFrom) * e;
      if (this.zoomT === 1) { this.dispScale = this.zoom; this.rtPixel = this.zoom; this.resize(); }
    }
    if (this.frame && this.shotZoom !== this.shotZoomTo) {
      // the shot's zoom glides (by ratio, so zooming in and out feel the same), then lands exactly
      const k = 1 - Math.exp(-dt * 12), r = Math.log(this.shotZoomTo / this.shotZoom);
      this.shotZoom = Math.abs(r) < 0.002 ? this.shotZoomTo : this.shotZoom * Math.exp(r * k);
      this.fitCamera();
    }
    const u = this.post.uniforms, f = this.frame;
    // the lens is set in output pixels: screen pixels normally, the export's pixels while framing a shot
    u.uScale.value = (f ? f.lens : this.dispScale) / this.k;
    u.uShow.value = (f ? this.show : this.dispScale) / this.k;
    if (f) u.uView.value.set(f.w * this.k / 2, f.h * this.k / 2);
    else u.uView.value.set(innerWidth / 2 / u.uShow.value, innerHeight / 2 / u.uShow.value);

    const c = this.camera, R = 60, t = this.target;
    c.position.set(t.x + Math.cos(this.elev) * Math.sin(this.az) * R, t.y + Math.sin(this.elev) * R, t.z + Math.cos(this.elev) * Math.cos(this.az) * R);
    c.lookAt(t); c.updateMatrixWorld();

    // Snap the render camera to the art-pixel grid; hand the remainder to the upscale pass.
    // Not while turning: the view axes themselves move, and snapping them makes the turn jitter.
    const rc = this.renderCam;
    rc.copy(c); rc.updateMatrixWorld();
    if (this.rotating) { u.uOffset.value.set(0, 0); return; }
    const cr = this.R.setFromMatrixColumn(rc.matrixWorld, 0), dr = rc.position.dot(cr);
    const cu = this.F.setFromMatrixColumn(rc.matrixWorld, 1), du = rc.position.dot(cu);
    const tex = 1 / this.ppu, sr = Math.round(dr / tex) * tex - dr, su = Math.round(du / tex) * tex - du;
    rc.position.addScaledVector(cr, sr).addScaledVector(cu, su); rc.updateMatrixWorld();
    u.uOffset.value.set(sr / tex, su / tex);
  }

  /** Screen point → ray, using the un-snapped camera (what the user sees after the offset). */
  /** Where a world point shows on screen (client pixels): the inverse of `ray`. */
  toScreen(p: THREE.Vector3, out = new THREE.Vector2()) {
    const rw = this.post.uniforms.uRes.value.x, rh = this.post.uniforms.uRes.value.y, s = this.post.uniforms.uShow.value;
    const n = p.clone().project(this.camera);
    return out.set(this.center.x + n.x * (rw / 2) * s, this.center.y - n.y * (rh / 2) * s);
  }
  ray(clientX: number, clientY: number, out = new THREE.Raycaster()) {
    // The frustum spans the render target (slightly larger than the screen), shown at dispScale.
    const rw = this.post.uniforms.uRes.value.x, rh = this.post.uniforms.uRes.value.y;
    const s = this.post.uniforms.uShow.value; // screen px per render-target px
    const ndc = new THREE.Vector2(((clientX - this.center.x) / s) / (rw / 2), -((clientY - this.center.y) / s) / (rh / 2));
    out.setFromCamera(ndc, this.camera);
    return out;
  }
}
