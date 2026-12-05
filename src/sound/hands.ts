import type { Feel } from '../ui/feel';
import type { ItemId } from '../objects/catalog';

/**
 * The player's hand, heard: which touch sound each edit makes, how loud, and from which side. Edits come in bursts (a
 * brush, a drag, a whole island cleared), so what happens within one frame is gathered and played as a few sounds, and
 * a sound repeated quickly gives way to itself.
 */
export interface HandsOut {
  hit(id: string, o: { gain: number; pan: number; delay: number; rate?: number; take?: number }): void;
  loop(id: string): { set(gain: number, pan?: number, dull?: number, glide?: number): void; stop(fade?: number): void } | null;
}
/** What an edit did to an object: `wait` seconds until it lands. */
export interface Edit { how: 'place' | 'move' | 'turn' | 'size' | 'remove' | 'bridge' | 'unbridge'; id: number; item?: ItemId; wait: number; pan: number; wet?: boolean; stone?: boolean }
export type LandTool = 'dirtPath' | 'stonePath' | 'gravel' | 'meadow' | 'bareRock' | 'paddy' | 'aze' | 'canal' | 'stoneCanal' | 'fence' | 'water' | 'raise' | 'lower' | 'flatten' | 'removeLand' | 'restoreLand' | 'bridge' | 'stoneBridge' | 'susuki' | 'wildflowers';

type Voice = readonly [id: string, gain: number];
const T = (s: string) => s.split(' ') as ItemId[];
/** What each thing sounds like set down (a house, where nothing is said: they're most of the catalog). */
const SET_DOWN: [ItemId[], Voice[]][] = [
  [T('oak maple pine cedar plum ginkgo'), [['tree', 1]]],
  [T('bamboo'), [['tree', 0.8]]],
  [T('bush camellia hydrangea sasa reeds'), [['tree', 0.5]]],
  [T('flowers tallGrass chrysanthemum moss'), [['grass', 0.8]]],
  [T('lotus'), [['splash', 0.4]]],
  [T('floatLantern'), [['splash', 0.45], ['small', 0.3]]],
  [T('steppingStone'), [['stone', 0.8], ['splash', 0.4]]],
  [T('rock lantern well tsukubai joyato'), [['stone', 1]]],
  [T('noroshi'), [['stone', 0.8], ['fire', 0.8]]],
  [T('taimatsu kagaribi'), [['small', 0.6], ['fire', 0.8]]],
  [T('takibi'), [['small', 0.4], ['fire', 1]]],
  [T('andon chochin tsujiAndon akiba scarecrow riceRack shishiOdoshi'), [['small', 1]]],
  [T('irrigationWheel pondLanding'), [['small', 1], ['splash', 0.5]]],
  [T('fieldShelter teaStall gardenGate wisteriaArbor'), [['house', 0.75]]],
  [T('mill'), [['house', 1], ['splash', 0.45]]],
  [T('jinja shrine'), [['shrine', 1]]],
  [T('torii toriiGate'), [['shrine', 0.6]]],
];
const VOICES = new Map<string, Voice[]>(SET_DOWN.flatMap(([ids, v]) => ids.map((i) => [i as string, v] as const)));
export const voicesOf = (item: string): readonly Voice[] => VOICES.get(item) ?? (item.startsWith('shrine') ? [['shrine', 1]] : [['house', 1]]);

/** How big a thing is heard to be as a lapse grows it: 0 (a flower) … 1 (a house, and a bridge). */
export function sizeOf(item: string) {
  const [id, g] = voicesOf(item)[0];
  return id === 'house' || id === 'shrine' ? g : id === 'grass' || (id === 'tree' && g <= 0.5) || (id === 'splash' && g < 0.45) ? 0 : id === 'tree' ? 0.4 : 0.6;
}

/** What a stroke sounds like each time it changes the land, and the sound that runs on while it's dragged. */
const LAND: Record<LandTool, { hit?: Voice[]; loop?: string }> = {
  dirtPath: { hit: [['grass', 0.35]], loop: 'gravel' }, stonePath: { hit: [['stone', 0.4]], loop: 'gravel' }, gravel: { hit: [['grass', 0.3]], loop: 'gravel' },
  paddy: { hit: [['grass', 0.5]], loop: 'earth' }, aze: { hit: [['grass', 0.5]], loop: 'earth' },
  canal: { hit: [['lower', 0.35]], loop: 'earth' }, stoneCanal: { hit: [['stone', 0.4]], loop: 'earth' },
  water: { hit: [['splash', 0.3]], loop: 'pour' },
  meadow: { hit: [['grass', 0.6]], loop: 'earth' }, susuki: { hit: [['tree', 0.5]] }, wildflowers: { hit: [['tree', 0.5]] }, bareRock: { hit: [['stone', 0.55]], loop: 'gravel' },
  fence: { hit: [['small', 0.7]] },
  raise: { hit: [['raise', 1]] }, restoreLand: { hit: [['raise', 1]] },
  lower: { hit: [['lower', 1]] }, flatten: { hit: [['lower', 0.7], ['raise', 0.4]] }, removeLand: { hit: [['lower', 1], ['remove', 0.5]] },
  bridge: {}, stoneBridge: {}, // (heard as the bridge comes down)
};

/** When several parts of the interface speak at once (a click that closes a panel and takes up a tool), one is heard. */
const UI: Record<string, number> = { shutter: 9, undo: 8, deny: 7, tool: 6, open: 5, close: 4, pick: 3, step: 2, tick: 1 };
/** Seconds a sound takes to give way to itself less, the least time between two, and how many of one a frame can play. */
const EASE = 0.35, GAP = 0.05, MOST = 3;
/** How long a stroke's sound runs on after it last changed the land (seconds). */
const LINGER = 0.28;

export function createHands(out: HandsOut, random: () => number = Math.random) {
  interface Due { gain: number; pan: number; delay: number; rate?: number; take?: number }
  const due = new Map<string, Due[]>(), recent = new Map<string, { at: number; load: number }>();
  const gone = new Map<number, Edit>();
  let arrived = false, ui: { id: string; rate?: number; take?: number } | null = null;
  const loops = new Map<string, { loop: NonNullable<ReturnType<HandsOut['loop']>>; until: number; fresh: boolean; on: boolean; pan: number }>();

  const add = (id: string, gain: number, pan: number, delay = 0, more: { rate?: number; take?: number } = {}) => { const l = due.get(id) ?? []; l.push({ gain, pan, delay, ...more }); due.set(id, l); };
  const say = (id: string, more: { rate?: number; take?: number } = {}) => { if (!ui || UI[id] > UI[ui.id]) ui = { id, ...more }; };
  const voices = (item: string, g: number, pan: number, wait: number) => { for (const [id, k] of voicesOf(item)) add(id, k * g, pan, wait); };

  return {
    /** Something in the interface. */
    ui(what: Feel, at?: number) { say(what, what === 'step' && at !== undefined ? { take: Math.round(Math.max(0, Math.min(1, at)) * 5) } : {}); },
    undo(redo: boolean) { say('undo', redo ? { rate: 1.22 } : {}); },
    /** It can't be done there. */
    deny() { say('deny'); },
    /** Something on the island was selected. */
    pick() { say('pick'); },
    edit(e: Edit) {
      // (moved, turned or resized, a thing leaves and comes back in one step: it's only heard arriving)
      if (e.how === 'remove') { gone.set(e.id, e); return; }
      if (e.how === 'bridge') { arrived = true; add(e.stone ? 'stone' : 'bridge', 1, e.pan, e.wait); if (e.stone) add('bridge', 0.35, e.pan, e.wait); if (e.wet) add('splash', 0.4, e.pan, e.wait + 0.04); return; }
      if (e.how === 'unbridge') { add('remove', 0.9, e.pan); if (e.wet) add('splash', 0.35, e.pan, 0.25); return; }
      gone.delete(e.id); arrived = true;
      voices(e.item!, e.how === 'place' ? 1 : e.how === 'move' ? 0.8 : e.how === 'size' ? 0.6 : 0.4, e.pan, e.wait);
    },
    /** A stroke changed the land. */
    land(tool: LandTool, pan: number, big = 0) {
      const l = LAND[tool];
      for (const [id, g] of l.hit ?? []) add(id, g * (0.85 + 0.05 * big), pan);
      if (l.loop) {
        let r = loops.get(l.loop);
        if (!r) { const loop = out.loop(l.loop); if (!loop) return; loops.set(l.loop, r = { loop, until: 0, fresh: true, on: false, pan }); }
        r.fresh = true; r.pan = pan;
      }
    },
    /** Something laid on the land was taken off it. */
    erase(kind: string, pan: number) {
      if (kind === 'bridge') return; // (heard as it goes)
      if (kind === 'fence') add('remove', 0.4, pan); else if (kind === 'water') { add('splash', 0.3, pan); add('grass', 0.6, pan, 0.06); } else if (kind === 'plants') add('remove', 0.65, pan); else add('grass', 1, pan);
    },
    /** The whole island went back to meadow. */
    reset() { add('lower', 1, 0); add('grass', 0.8, 0, 0.2); },
    season() { add('season', 1, 0); },
    welcome() { add('season', 0.75, 0); },
    /** Once a frame (`t` in seconds): play what was gathered. */
    frame(t: number) {
      // plants a building sweeps away are heard less than it is
      for (const e of gone.values()) { const v = voicesOf(e.item!)[0], soft = v[0] === 'grass' ? 0.35 : v[0] === 'tree' ? 0.4 + 0.5 * v[1] : v[0] === 'house' || v[0] === 'shrine' ? 1 : 0.65; add('remove', soft * (arrived ? 0.35 : 1), e.pan); }
      gone.clear(); arrived = false;
      if (ui) { add(ui.id, 1, 0, 0, { rate: ui.rate, take: ui.take }); ui = null; }
      for (const [id, list] of due) {
        const was = recent.get(id) ?? { at: -9, load: 0 }, load = was.load * Math.exp(-(t - was.at) / EASE);
        if (t - was.at < GAP) continue;
        list.sort((a, b) => b.gain - a.gain);
        const n = Math.min(MOST, list.length), many = 1 + 0.07 * Math.min(6, list.length - 1), less = id === 'step' ? 0.6 : 1 / (1 + 0.4 * load);
        // (a few at once: the loudest, and others a moment after it from where they are)
        for (let k = 0; k < n; k++) { const d = list[k]; out.hit(id, { gain: d.gain * less * (k ? 0.5 : many), pan: d.pan, delay: d.delay + (k ? 0.03 + 0.05 * k * random() + 0.02 * k : 0), rate: d.rate, take: d.take }); }
        recent.set(id, { at: t, load: load + 1 });
      }
      due.clear();
      for (const [id, r] of loops) {
        if (r.fresh) { r.fresh = false; r.until = t + LINGER; }
        const on = t < r.until;
        if (on) { r.loop.set(1, r.pan, 0, r.on ? 0.2 : 0.09); r.on = true; }
        else if (r.on) { r.on = false; r.loop.set(0, r.pan, 0, 0.35); }
        else if (t > r.until + 3) { r.loop.stop(0.2); loops.delete(id); }
      }
    },
  };
}
export type Hands = ReturnType<typeof createHands>;
