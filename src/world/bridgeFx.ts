import * as THREE from 'three';
import { bridgeDepthMaterial, U } from '../render/shared';
import { TUNE } from '../tune';
import { BridgeKind, linkBit, type DeckProfile } from './bridges';
import type { Fx } from './fx';
import { HALF, N, type World } from './world';

/**
 * Bridges coming and going the way buildings do (world/fx): a new bridge drops in and settles, a removed one dithers
 * away from the top down, with a splash where it meets water and a little dust where it rests on a bank. Bridges are
 * drawn from the world grid in a few shared meshes (see Features), so they can't be moved one by one: instead each
 * tile a bridge came or went on gets a row in two small textures (uBuildA, uBuildB) and the bridge shaders do the
 * moving (BUILD_VS_BODY in render/shared). A removed bridge's old meshes stay a moment as a ghost that draws only the
 * tiles that went.
 */

const F = TUNE.fx;

const ghostDepth = bridgeDepthMaterial(true);
type Patchable = THREE.Material & { onBeforeCompile: (s: THREE.WebGLProgramParametersWithUniforms, r: THREE.WebGLRenderer) => void };
/** A copy of a bridge material that draws only what's going (BRIDGE_GHOST). */
function ghostOf(src: THREE.Material) {
  const c = src.clone() as Patchable, base = (src as Patchable).onBeforeCompile.bind(src), key = src.customProgramCacheKey.bind(src);
  c.onBeforeCompile = (s, r) => { base(s, r); s.vertexShader = '#define BRIDGE_GHOST\n' + s.vertexShader; };
  c.customProgramCacheKey = () => key() + '|ghost';
  return c;
}

export class BridgeFx {
  /** The ghosts of bridges going away. */
  readonly group = new THREE.Group();
  /** The shadow pass for live bridge meshes (it comes and goes with them). */
  readonly depth = bridgeDepthMaterial(false);
  private readonly A = new Float32Array(N * N * 4);
  private readonly B = new Float32Array(N * N * 4);
  private readonly texA = new THREE.DataTexture(this.A, N, N, THREE.RGBAFormat, THREE.FloatType);
  private readonly texB = new THREE.DataTexture(this.B, N, N, THREE.RGBAFormat, THREE.FloatType);
  /** The effects' own clock (slowed with TUNE.fx.slowMotion, so the shaders can be watched frame by frame). */
  private clock = 0;
  /** Per tile with a bridge coming or going: when it's over. */
  private ends = new Map<number, number>();
  private ghosts: { group: THREE.Group; end: number; dispose: () => void }[] = [];
  private events: { at: number; fire: () => void }[] = [];
  /** Called when the last bridge has finished (what's derived from the bridges, like reflections, can look again). */
  onIdle?: () => void;
  /** Goes up when a ghost comes or goes (the water mirrors a bridge going away until it's gone). */
  version = 0;

  constructor(private world: World, private fx: Fx) {
    U.uBuildA.value = this.texA; U.uBuildB.value = this.texB;
  }

  /** A bridge is coming or going (its final shape isn't what shows yet). */
  get busy() { return this.ends.size > 0; }

  /**
   * The bridges were rebuilt. `added`/`removed`: deck tiles that came or went since the last rebuild (with the old
   * profiles for those that went). Returns true when it keeps `old` (the previous meshes) as the ghost of what went;
   * else the caller frees them.
   */
  changed(added: Set<number>, removed: Set<number>, profiles: ReadonlyMap<number, DeckProfile>,
    old: { bridge: Uint8Array; profiles: ReadonlyMap<number, DeckProfile>; meshes: THREE.Mesh[] }) {
    if (!this.fx.playing || (!added.size && !removed.size)) return false;
    const { in: tin, out: tout } = this.fx.timing, t0 = this.clock;
    if (!this.fx.quiet) this.tell(added.size ? added : removed, !added.size, added.size ? profiles : old.profiles, this.fx.calm ? 0 : tin * 0.5);
    U.uBuildIn.value = tin; U.uBuildOut.value = tout; U.uBuildDrop.value = F.buildingDrop; U.uBuildSquash.value = F.buildingSquash;
    U.uBuildBand.value = Math.max(0.05, F.dissolveBand); U.uBuildCalm.value = this.fx.calm ? 1 : 0; U.uBuildDamp.value = F.damping;
    if (added.size) this.mark(added, this.world.bridge, profiles, t0, false, tin);
    const kept = removed.size ? this.haunt(old.meshes, tout) : false;
    if (removed.size) this.mark(removed, old.bridge, old.profiles, t0, true, tout);
    this.texA.needsUpdate = this.texB.needsUpdate = true;
    U.uBuildOn.value = 1;
    return kept;
  }

  /** Told of each of the player's bridges as it comes or goes, to be heard (see Fx.onEdit). */
  onEdit?: (how: 'bridge' | 'unbridge', x: number, y: number, z: number, wet: boolean, stone: boolean, wait: number) => void;
  private tell(decks: Set<number>, gone: boolean, profiles: ReadonlyMap<number, DeckProfile>, wait: number) {
    const all = [...decks], t = all[all.length >> 1], x = t % N - HALF + 0.5, z = Math.floor(t / N) - HALF + 0.5;
    const wet = all.some((k) => Number.isFinite(this.world.waterAt(k % N - HALF + 0.5, Math.floor(k / N) - HALF + 0.5)));
    this.onEdit?.(gone ? 'unbridge' : 'bridge', x, profiles.get(t)?.center ?? 0, z, wet, !gone && this.world.bridgeKind[t] === BridgeKind.Stone, wait);
  }

  /**
   * Write the deck tiles (and the tiles around them its approaches and railings reach onto) into the build textures,
   * and time what it kicks up: arriving, where it lands (halfway through); leaving, as it goes (as a building's dust ring).
   */
  private mark(decks: Set<number>, bridge: Uint8Array, profiles: ReadonlyMap<number, DeckProfile>, t0: number, leaving: boolean, dur: number) {
    const W = this.world, tiles = new Set(decks);
    for (const t of decks) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = t % N + dx, z = Math.floor(t / N) + dz;
      if (x >= 0 && z >= 0 && x < N && z < N && !bridge[z * N + x]) tiles.add(z * N + x);
    }
    const deckNear = (t: number) => {
      let best = -1, d = Infinity;
      for (const k of decks) { const e = Math.max(Math.abs(k % N - t % N), Math.abs(Math.floor(k / N) - Math.floor(t / N))); if (e < d) { d = e; best = k; } }
      return profiles.get(best)?.center ?? 0;
    };
    const edge = (deck: number, water: number, u: number) => { // (the dissolve's edge, as the shader has it)
      const band = Math.max(0.05, F.dissolveBand), e = u * u * (3 - 2 * u), top = deck + 0.95;
      const bottom = Math.min(Number.isFinite(water) ? water : deck - 0.3, deck - 0.3);
      return top + band * 1.4 - (top - bottom + 2.8 * band) * e;
    };
    for (const t of tiles) {
      const x = t % N, z = Math.floor(t / N), wx = x - HALF + 0.5, wz = z - HALF + 0.5;
      const deck = profiles.get(t)?.center ?? deckNear(t), water = W.waterAt(wx, wz), wet = Number.isFinite(water);
      this.A.set([t0, leaving ? 11 : 1, 0, 0], t * 4);
      this.B.set([deck, wet ? water : -99, 0, 0], t * 4);
      this.ends.set(t, t0 + dur);
      // where it meets the water, a splash; where it rests on a bank (a deck tile's own, or one it reaches along), dust
      const deckTile = decks.has(t), bank = !deckTile && !wet && W.hasLand(x, z) && [...decks].some((k) => Math.abs(k % N - x) + Math.abs(Math.floor(k / N) - z) === 1);
      const at = t0 + (leaving ? 0.72 : 0.5) * dur;
      if (deckTile && wet) {
        // the deck hides the water under it: the splash shows along both its sides, where the water is open
        const alongX = !!(bridge[t] & (linkBit(0) | linkBit(1))), x0 = x - HALF, z0 = z - HALF;
        this.at(at, () => {
          for (const side of [0, 1]) {
            if (alongX) this.fx.splashOver(x0, z0 + side - 0.2, x0 + 1, z0 + side + 0.2, water);
            else this.fx.splashOver(x0 + side - 0.2, z0, x0 + side + 0.2, z0 + 1, water);
          }
        });
      }
      else if (deckTile || bank) this.at(at, () => this.fx.puffAt(wx, deckTile ? deck : W.groundAt(wx, wz), wz, 3));
      // leaving, pale motes shed where the edge passes over the deck
      if (leaving && deckTile) for (let k = 1; k <= 5; k++) {
        const u = k / 6;
        this.at(t0 + u * dur, () => this.fx.moteAt(wx + Math.random() - 0.5, Math.max(deck - 0.3, edge(deck, water, u) - 0.15), wz + Math.random() - 0.5));
      }
    }
  }

  private at(at: number, fire: () => void) { if (!this.fx.calm) this.events.push({ at, fire }); }

  /** Keep the old meshes as a ghost drawing only what went, for `span` seconds. */
  private haunt(meshes: THREE.Mesh[], span: number) {
    if (!meshes.length) return false;
    const group = new THREE.Group(), copies = new Map<THREE.Material, THREE.Material>();
    const ghost = (m: THREE.Material) => copies.get(m) ?? copies.set(m, ghostOf(m)).get(m)!;
    for (const mesh of meshes) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(ghost) : ghost(mesh.material);
      mesh.customDepthMaterial = ghostDepth;
      group.add(mesh);
    }
    this.group.add(group);
    this.version++;
    this.ghosts.push({ group, end: this.clock + span, dispose: () => {
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const c of copies.values()) c.dispose();
    } });
    return true;
  }

  /** End every bridge's coming and going at once. */
  still() {
    this.events = [];
    const over = Math.max(this.clock, ...this.ends.values(), ...this.ghosts.map((g) => g.end));
    this.clock = over;
    this.update(0);
  }

  /** dt: seconds. */
  update(dt: number) {
    if (!this.ends.size && !this.ghosts.length) { U.uBuildOn.value = 0; return; }
    this.clock += Math.max(0, dt) * F.slowMotion;
    U.uBuildClock.value = this.clock;
    if (this.events.length) this.events = this.events.filter((e) => { if (e.at > this.clock) return true; e.fire(); return false; });
    let cleared = false;
    for (const [t, end] of this.ends) if (end <= this.clock) { this.ends.delete(t); this.A[t * 4 + 1] = 0; cleared = true; }
    if (cleared) { this.texA.needsUpdate = true; if (!this.ends.size) this.onIdle?.(); }
    this.ghosts = this.ghosts.filter((g) => { if (g.end > this.clock) return true; this.group.remove(g.group); g.dispose(); this.version++; this.onIdle?.(); return false; });
    U.uBuildOn.value = this.ends.size || this.ghosts.length ? 1 : 0;
  }
}
