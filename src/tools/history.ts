import type { Objects, Rec } from '../world/objects';

/** One undoable step: records that appeared and records that disappeared. */
export interface Cmd { add: Rec[]; remove: Rec[] }

const LIMIT = 100;

export class History {
  private past: Cmd[] = [];
  private future: Cmd[] = [];
  onChange?: () => void;

  constructor(private objects: Objects) {}

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  private apply(c: Cmd) {
    for (const r of c.remove) this.objects.remove(r.id);
    for (const r of c.add) this.objects.add(r);
  }

  /** Apply a step and remember it. */
  do(c: Cmd) { this.apply(c); this.record(c); }

  /** Remember a step that has already been applied (e.g. a finished brush stroke). */
  record(c: Cmd) {
    if (!c.add.length && !c.remove.length) return;
    this.past.push(c);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
    this.onChange?.();
  }

  undo() {
    const c = this.past.pop();
    if (!c) return;
    this.apply({ add: c.remove, remove: c.add });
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
