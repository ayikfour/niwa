import type { Objects, Rec } from '../world/objects';
import type { Snap, World } from '../world/world';

/** One undoable step: records that appeared and disappeared, and the land before/after (if it changed). */
export interface Cmd { add: Rec[]; remove: Rec[]; world?: { before: Snap; after: Snap } }

const LIMIT = 100;

export class History {
  private past: Cmd[] = [];
  private future: Cmd[] = [];
  onChange?: () => void;

  /** `onWorld` is called whenever a step changes the land (to rebuild terrain, water, …). */
  constructor(private objects: Objects, private world: World, private onWorld: () => void) {}

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  private apply(c: Cmd) {
    if (c.world) { this.world.restore(c.world.after); this.onWorld(); }
    for (const r of c.remove) this.objects.remove(r.id);
    for (const r of c.add) this.objects.add(r);
  }
  private inverse(c: Cmd): Cmd {
    return { add: c.remove, remove: c.add, world: c.world && { before: c.world.after, after: c.world.before } };
  }

  /** Apply a step and remember it. */
  do(c: Cmd) { this.apply(c); this.record(c); }

  /** Remember a step that has already been applied (e.g. a finished brush stroke). */
  record(c: Cmd) {
    if (!c.add.length && !c.remove.length && !c.world) return;
    this.past.push(c);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
    this.onChange?.();
  }

  undo() {
    const c = this.past.pop();
    if (!c) return;
    this.apply(this.inverse(c));
    this.future.push(c);
    this.onChange?.();
  }

  redo() {
    const c = this.future.pop();
    if (!c) return;
    this.apply(c);
    this.past.push(c);
    this.onChange?.();
  }

  clear() { this.past = []; this.future = []; this.onChange?.(); }
}
