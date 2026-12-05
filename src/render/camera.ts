import * as THREE from 'three';
import { TUNE } from '../tune';
import { PPU } from './shared';

const ZOOM_MIN = 1, ZOOM_MAX = 4; // screen pixels per art pixel (32 art px per tile)
/** Room the viewfinder leaves around a shot: the label strip above it, the dock below, a margin each side (client px). */
export const FRAME_TOP = 64, FRAME_BOTTOM = 124, FRAME_SIDE = 56;
/** How far a shot zooms: the share of the game's art density, out and in (closer than this, the models and paint show how coarse they are). */
export const SHOT_ZOOM = [0.6, 3] as const;

/** Seconds the viewfinder takes to change shape, and whether it's to jump there instead. */
const MORPH_S = 0.42;
const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** A view of the island on screen: `w` × `h` art pixels, each `show` screen pixels, centred on (x, y) in client pixels. */
interface View { w: number; h: number; show: number; x: number; y: number }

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
  /**
   * What shows now, and what it's on its way to: the viewfinder glides from one shape to the next (and from the full
   * view and back), its edge and the picture within it moving together; the picture is rendered large enough for both.
   */
  private view: View = { w: 1, h: 1, show: 1, x: 0, y: 0 };
  private rest: View = { w: 1, h: 1, show: 1, x: 0, y: 0 };
  private morph: { from: View; zoom: number; t: number } | null = null;
  /** The viewfinder is being put away (the frame stays until the picture fills the screen again). */
  private leaving = false;
  /** Screen pixels per art pixel as shown now, and where the picture's middle is (client pixels). */
  get show() { return this.view.show; }
  /** More room kept below the shot (a moment's clip tray sits there), client pixels. */
  private frameRoom = 0;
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
  /**
   * Looking down (Alt held): the view tilts steeper (TUNE.look), so what a rise, a house or a tree hides behind it
   * shows. 0 at the usual tilt, 1 looking down; it eases about `lookAt` (the ground under the cursor), which stays
   * where it is on screen.
   */
  private look = 0; private lookTo = 0; private lookAt: THREE.Vector3 | null = null;
  lookDown(on: boolean, at: THREE.Vector3 | null) { this.lookTo = on ? 1 : 0; this.lookAt = at; }
  get tilting() { return this.look !== this.lookTo; }
  /** The tilt shown now (radians): `elev` (the island's own, which thumbnails keep) eased toward looking down. */
  get elevNow() {
    const t = this.look, e = t * t * (3 - 2 * t);
    return this.elev + (THREE.MathUtils.degToRad(TUNE.look.tilt) - this.elev) * e;
  }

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
    // (setting the canvas's size reallocates it, even to the same)
    const el = this.renderer.domElement, px = this.renderer.getPixelRatio();
    if (el.width !== Math.floor(innerWidth * px) || el.height !== Math.floor(innerHeight * px)) this.renderer.setSize(innerWidth, innerHeight);
    const f = this.frame, g = this.rest = this.restNow();
    if (!this.morph) this.view = g;
    const m = this.morph ? this.morph.from : g, even = (v: number) => Math.ceil(v / 2) * 2;
    const rw = f ? even(Math.max(m.w, g.w)) * this.k + 4 : Math.ceil(innerWidth * this.k / this.rtPixel) + 4;
    const rh = f ? even(Math.max(m.h, g.h)) * this.k + 4 : Math.ceil(innerHeight * this.k / this.rtPixel) + 4;
    this.rt.setSize(rw, rh);
    const u = this.post.uniforms, dpr = this.renderer.getPixelRatio();
    u.uRes.value.set(rw, rh); u.uScreen.value.set(innerWidth, innerHeight); u.uDpr.value = dpr;
    this.center.set(this.view.x, this.view.y);
    u.uCenter.value.set(this.center.x, innerHeight - this.center.y);
    this.fitCamera();
  }

  /** The view as it is once nothing's moving: the shot in its place, or the whole screen. */
  private restNow(): View {
    const f = this.leaving ? null : this.frame, full = this.dispScale;
    if (!f) return { w: innerWidth / full, h: innerHeight / full, show: full, x: innerWidth / 2, y: innerHeight / 2 };
    // the shot fills the room between a strip at the top (its label) and the dock, as large as fits: every
    // format as tall as the screen allows (the preview may round its pixels unevenly; the export never does)
    const top = FRAME_TOP, bottom = FRAME_BOTTOM + this.frameRoom, aw = innerWidth - 2 * FRAME_SIDE, ah = innerHeight - top - bottom;
    return { w: f.w, h: f.h, show: Math.min(aw / f.w, ah / f.h), x: Math.round(innerWidth / 2), y: Math.round(top + ah / 2) };
  }
  /** Set off for the new resting view from what shows now. */
  private setOff() {
    this.morph = still?.matches ? null : { from: { ...this.view }, zoom: this.shotZoom, t: 0 };
    if (!this.morph) this.arrive(); else this.resize();
  }
  private arrive() {
    this.morph = null;
    if (this.leaving) { this.leaving = false; this.frame = null; }
    if (this.frame) this.shotZoom = this.shotZoomTo;
    this.resize();
  }
  /** The viewfinder is changing shape. */
  get morphing() { return this.morph !== null; }
  /** Get to the resting view at once (a film is about to start). */
  endMorph() { if (this.morph) this.arrive(); }
  /** Where the shot shows on screen (client pixels): now, or (`rest`) once it's still. */
  shotRect(rest = false) {
    const v = rest ? this.rest : this.view, w = v.w * v.show, h = v.h * v.show;
    return { x: v.x - w / 2, y: v.y - h / 2, w, h };
  }
  /** Keep `px` more room below the shot. */
  setRoom(px: number) {
    if (px === this.frameRoom) return;
    this.frameRoom = px;
    if (this.shot) this.setOff();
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
    if (this.leaving) return;
    const z = Math.max(SHOT_ZOOM[0], Math.min(SHOT_ZOOM[1], to ?? this.shotZoomTo * factor));
    if (z === this.shotZoomTo && !instant) return;
    this.shotZoomTo = z;
    if (instant) { this.shotZoom = z; this.fitCamera(); }
    this.onShotZoom?.(z);
  }

  /** Frame a shot of `w` × `h` art pixels (null: back to the full view), gliding there from what shows now. */
  setFrame(f: { w: number; h: number; lens: number } | null, zoom?: number) {
    if (!f) {
      if (!this.shot) return;
      this.leaving = true; this.shotZoomTo = 1;
    } else {
      const was = this.frame;
      if (!was) this.view = this.restNow();
      if (was && !this.leaving && was.w === f.w && was.h === f.h && was.lens === f.lens) return;
      if (!was) this.shotZoom = this.shotZoomTo = 1; // (from the full view, as close as it is)
      this.frame = f; this.leaving = false;
      if (zoom !== undefined) this.shotZoomTo = Math.max(SHOT_ZOOM[0], Math.min(SHOT_ZOOM[1], zoom));
    }
    this.setOff();
  }
  /** The shot being framed (null: the full view, or on the way back to it). */
  get shot() { return this.leaving ? null : this.frame; }

  setZoom(z: number) {
    if (this.leaving) return;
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
  /** How close the view is, as it's heard (1 far … 4 close): as it shows now, a shot's own zoom too. */
  get hearZoom() { return Math.max(1, Math.min(4, this.frame ? this.shotZoom * this.view.show : this.dispScale)); }
  get rotating() { return this.rotT < 1; }

  /** When the view was last panned (ms, performance.now()). */
  private pannedAt = -Infinity;
  /** The picture is sliding: panned within the last few frames, turning, zooming or reframing. */
  get moving() { return performance.now() - this.pannedAt < 120 || this.rotating || this.tilting || this.zoomT < 1 || this.morph !== null; }

  panBy(dxPx: number, dyPx: number) {
    if (dxPx || dyPx) this.pannedAt = performance.now();
    const wpp = 1 / (this.frame ? PPU * this.shotZoom * this.show : PPU * this.dispScale);
    this.R.setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    this.F.setFromMatrixColumn(this.camera.matrixWorld, 1).setY(0).normalize();
    this.target.addScaledVector(this.R, -dxPx * wpp).addScaledVector(this.F, dyPx * wpp / Math.sin(this.elevNow));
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
    if (this.morph) {
      const m = this.morph, g = this.rest;
      m.t = Math.min(1, m.t + dt / MORPH_S);
      if (m.t === 1) this.arrive();
      else {
        const e = 1 - Math.pow(1 - m.t, 4), mix = (a: number, b: number) => a + (b - a) * e;
        const show = mix(m.from.show, g.show); // (the shot's size in art pixels then stays between the two, within what's rendered)
        this.view = { w: mix(m.from.w * m.from.show, g.w * g.show) / show, h: mix(m.from.h * m.from.show, g.h * g.show) / show, show, x: mix(m.from.x, g.x), y: mix(m.from.y, g.y) };
        this.shotZoom = m.zoom * Math.pow(this.shotZoomTo / m.zoom, e);
        this.center.set(this.view.x, this.view.y);
        this.post.uniforms.uCenter.value.set(this.center.x, innerHeight - this.center.y);
        this.fitCamera();
      }
    } else if (this.frame && this.shotZoom !== this.shotZoomTo) {
      // the shot's zoom glides (by ratio, so zooming in and out feel the same), then lands exactly
      const k = 1 - Math.exp(-dt * 12), r = Math.log(this.shotZoomTo / this.shotZoom);
      this.shotZoom = Math.abs(r) < 0.002 ? this.shotZoomTo : this.shotZoom * Math.exp(r * k);
      this.fitCamera();
    }
    const u = this.post.uniforms, f = this.frame, v = this.view;
    // the lens is set in output pixels: screen pixels normally, the export's pixels while framing a shot
    u.uScale.value = (this.shot ? this.shot.lens : this.dispScale) / this.k;
    u.uShow.value = (f ? v.show : this.dispScale) / this.k;
    if (f) u.uClip.value.set(v.w * v.show / 2, v.h * v.show / 2); else u.uClip.value.set(1e6, 1e6);
    if (f) u.uView.value.set(v.w * this.k / 2, v.h * this.k / 2);
    else u.uView.value.set(innerWidth / 2 / u.uShow.value, innerHeight / 2 / u.uShow.value);

    if (this.look !== this.lookTo) {
      const was = this.elevNow;
      this.look = this.lookTo > this.look ? Math.min(1, this.look + dt / TUNE.look.time) : Math.max(0, this.look - dt / TUNE.look.time);
      const now = this.elevNow, p = this.lookAt;
      if (p) {
        // keep the point under the cursor where it shows: the camera's up is cos(e)·Y + sin(e)·forward (level), so
        // its height on screen above the target is (p − t)·up; slide the target along the level forward to keep it
        const fx = -Math.sin(this.az), fz = -Math.cos(this.az), dx = p.x - this.target.x, dy = p.y - this.target.y, dz = p.z - this.target.z;
        const up = (e: number) => Math.cos(e) * dy + Math.sin(e) * (dx * fx + dz * fz);
        const s = (up(now) - up(was)) / Math.sin(now);
        this.target.x += fx * s; this.target.z += fz * s;
      }
    }
    const c = this.camera, R = 60, t = this.target, el = this.elevNow;
    c.position.set(t.x + Math.cos(el) * Math.sin(this.az) * R, t.y + Math.sin(el) * R, t.z + Math.cos(el) * Math.cos(this.az) * R);
    c.lookAt(t); c.updateMatrixWorld();

    // Snap the render camera to the art-pixel grid; hand the remainder to the upscale pass.
    // Not while turning or tilting: the view axes themselves move, and snapping them makes the turn jitter.
    const rc = this.renderCam;
    rc.copy(c); rc.updateMatrixWorld();
    if (this.rotating || this.tilting) { u.uOffset.value.set(0, 0); return; }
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
