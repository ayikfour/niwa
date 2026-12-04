/**
 * Frame pacing: the island draws at 60 fps while something is happening and 30 fps once it's been left
 * alone, instead of at whatever rate the display refreshes (120 Hz on a ProMotion screen), except while a close
 * view slides (see fullRate). Pixel art at art
 * resolution looks the same at 120 and 60, and most play is watching, so this is most of the battery a frame
 * loop can give back.
 *
 * The sun and moon shadow maps are the biggest single pass, and they redraw at most 30 times a second.
 */
export class Pacer {
  /** Frames a second while the player is doing something or the view is moving. */
  activeFps = 60;
  /** Frames a second once nothing has happened for `idleAfter` ms. */
  idleFps = 30;
  /** Shadow map redraws a second, at most. */
  shadowFps = 30;
  idleAfter = 2500;
  /** Every frame draws its shadows (a moment's film: each frame of the clip gets its own). */
  everyShadow = false;
  /**
   * Draw at every display refresh, not `activeFps`: set while the view slides close in. With big art pixels a step every
   * other refresh of a 120 Hz screen shows as judder (and a close view draws few art pixels, so its frames are cheap).
   */
  fullRate = false;
  private drawnAt = -Infinity;
  private shadowAt = -Infinity;
  private touchedAt = -Infinity;

  constructor() {
    const touch = (e: Event) => { this.touchedAt = e.timeStamp || performance.now(); };
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup']) {
      addEventListener(type, touch, { capture: true, passive: true });
    }
  }

  /** Something on the island is moving on its own (an edit settling, the view turning): keep the full rate. */
  busy(now: number) { this.touchedAt = now; }

  get idle() { return performance.now() - this.touchedAt > this.idleAfter; }

  /**
   * Should this display refresh draw a frame? `now` is the refresh's timestamp (requestAnimationFrame's).
   * A refresh can arrive a little early, so a frame counts as due a few ms before its interval is up:
   * otherwise a 120 Hz display at 60 fps would drop to every third refresh now and then.
   */
  due(now: number) {
    if (this.fullRate) { this.drawnAt = now; return true; }
    const fps = now - this.touchedAt > this.idleAfter ? this.idleFps : this.activeFps;
    if (now - this.drawnAt < 1000 / fps - 4) return false;
    this.drawnAt = now;
    return true;
  }

  /** Should this frame redraw the shadow maps? `force` when a light just started casting (it has no map yet). */
  shadowDue(now: number, force: boolean) {
    if (!force && !this.everyShadow && now - this.shadowAt < 1000 / this.shadowFps - 4) return false;
    this.shadowAt = now;
    return true;
  }
}
