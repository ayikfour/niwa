import * as THREE from 'three';
import { TUNE } from '../tune';
import { boxGeo, colMat, texMat, type TexName } from '../render/textures';
import { glassMat, type Model } from './build';
import { cloneStatic, disposeStatic, mergeStatic } from './mergeStatic';

type Plan = 'single' | 'two-storey' | 'machiya' | 'raised' | 'wing' | 'front-gable' | 'hipped';
type Front = 'shoji' | 'lattice' | 'plank' | 'open';

export interface HouseVariant {
  number: number;
  name: string;
  plan: Plan;
  front: Front;
  roof: 'tile' | 'thatch' | 'shingle';
  wall: 'plaster' | 'cedar' | 'dark';
  grid: [number, number];
  width: number;
  depth: number;
  height: number;
  base: number;
  rise: number;
  eave: number;
  porch: number;
}

export const HOUSE_VARIANTS: HouseVariant[] = [
  { number: 1, name: 'Village minka', plan: 'single', front: 'shoji', roof: 'tile', wall: 'plaster', grid: [4, 4], width: 3.1, depth: 2.4, height: 1.4, base: 0.25, rise: 0.72, eave: 0.52, porch: 0.62 },
  { number: 2, name: 'Long farmhouse', plan: 'single', front: 'lattice', roof: 'tile', wall: 'cedar', grid: [5, 4], width: 4.15, depth: 2.55, height: 1.43, base: 0.24, rise: 0.66, eave: 0.67, porch: 0.65 },
  { number: 3, name: 'Thatched farmhouse', plan: 'single', front: 'plank', roof: 'thatch', wall: 'dark', grid: [5, 5], width: 3.55, depth: 2.9, height: 1.35, base: 0.22, rise: 1.35, eave: 0.7, porch: 0.48 },
  { number: 4, name: 'Machiya townhouse', plan: 'machiya', front: 'lattice', roof: 'tile', wall: 'cedar', grid: [4, 5], width: 2.45, depth: 3.2, height: 1.4, base: 0.2, rise: 0.56, eave: 0.4, porch: 0.32 },
  { number: 5, name: 'Plaster townhouse', plan: 'two-storey', front: 'shoji', roof: 'tile', wall: 'plaster', grid: [4, 4], width: 3.15, depth: 2.5, height: 1.31, base: 0.24, rise: 0.7, eave: 0.45, porch: 0.57 },
  { number: 6, name: 'Raised veranda', plan: 'raised', front: 'open', roof: 'tile', wall: 'cedar', grid: [5, 5], width: 3.7, depth: 2.35, height: 1.45, base: 0.67, rise: 0.66, eave: 0.73, porch: 0.92 },
  { number: 7, name: 'Courtyard wing', plan: 'wing', front: 'shoji', roof: 'tile', wall: 'plaster', grid: [6, 4], width: 2.95, depth: 2.55, height: 1.37, base: 0.25, rise: 0.66, eave: 0.43, porch: 0.52 },
  { number: 8, name: 'Cedar gable', plan: 'front-gable', front: 'plank', roof: 'shingle', wall: 'cedar', grid: [4, 4], width: 2.9, depth: 2.65, height: 1.48, base: 0.26, rise: 1.05, eave: 0.48, porch: 0.53 },
  { number: 9, name: 'Garden pavilion', plan: 'hipped', front: 'open', roof: 'tile', wall: 'plaster', grid: [5, 5], width: 3.45, depth: 2.55, height: 1.24, base: 0.36, rise: 0.5, eave: 0.86, porch: 0.79 },
];

const box = (g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
  const mesh = new THREE.Mesh(boxGeo(w, h, d), mat);
  mesh.position.set(x, y, z); g.add(mesh); return mesh;
};
function surface(g: THREE.Object3D, vertices: number[], uv: number[], indices: number[], mat: THREE.Material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, mat));
}
function roofSlope(g: THREE.Object3D, width: number, length: number, top: number, rise: number, sign: number, lift: number, tile: THREE.Material, trim: THREE.Material) {
  const nx = 10, nz = 6, vertices: number[] = [], uv: number[] = [], indices: number[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const t = j / nz, x = width * (i / nx - 0.5);
    vertices.push(x, top + rise * (1 - t) + lift * Math.pow(Math.abs(2 * x / width), 4) * t * t, sign * length * t);
    uv.push(x / 2, t * length / 2);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1;
    if (sign > 0) indices.push(a, c, b, b, c, c + 1);
    else indices.push(a, b, c, b, c + 1, c);
  }
  surface(g, vertices, uv, indices, tile);
  for (let i = 0; i < nx; i++) {
    const x0 = width * (i / nx - 0.5), x1 = width * ((i + 1) / nx - 0.5);
    const y0 = top + lift * Math.pow(Math.abs(2 * x0 / width), 4), y1 = top + lift * Math.pow(Math.abs(2 * x1 / width), 4);
    box(g, x1 - x0 + 0.015, 0.09, 0.11, (x0 + x1) / 2, (y0 + y1) / 2 - 0.035, sign * length, trim)
      .rotation.z = Math.atan2(y1 - y0, x1 - x0);
  }
}
function gableRoof(g: THREE.Object3D, w: number, d: number, top: number, rise: number, eave: number, tile: THREE.Material, trim: THREE.Material, faceFront = false) {
  const roof = new THREE.Group(); g.add(roof);
  if (faceFront) roof.rotation.y = Math.PI / 2;
  const width = (faceFront ? d : w) + eave * 2, length = (faceFront ? w : d) / 2 + eave;
  for (const side of [-1, 1]) roofSlope(roof, width, length, top, rise, side, eave * 0.23, tile, trim);
  box(roof, width + 0.1, 0.14, 0.2, 0, top + rise + 0.04, 0, trim);
  if (faceFront) {
    const z = d / 2 + eave - 0.04, hx = w / 2 + eave;
    surface(g, [-hx, top, z, hx, top, z, 0, top + rise, z], [0, 0, 1, 0, 0.5, 1], [0, 1, 2], texMat('plaster', '#c9c4b5'));
    for (const side of [-1, 1]) box(g, Math.hypot(hx, rise), 0.09, 0.11, side * hx / 2, top + rise / 2, z + 0.06, trim)
      .rotation.z = -side * Math.atan2(rise, hx);
  }
}
function hippedRoof(g: THREE.Object3D, w: number, d: number, top: number, rise: number, eave: number, tile: THREE.Material, trim: THREE.Material) {
  const hx = w / 2 + eave, hz = d / 2 + eave, ridge = hx * 0.44, high = top + rise;
  surface(g, [-ridge,high,0, ridge,high,0, -hx,top,hz, hx,top,hz, -hx,top,-hz, hx,top,-hz],
    [0,0, 2,0, 0,1, 2,1, 0,1, 2,1], [0,2,1, 1,2,3, 0,1,4, 1,5,4], tile);
  surface(g, [-ridge,high,0, -hx,top,hz, -hx,top,-hz, ridge,high,0, hx,top,-hz, hx,top,hz],
    [0,0, 0,1, 1,1, 0,0, 0,1, 1,1], [0,2,1, 3,5,4], tile);
  for (const z of [-hz, hz]) box(g, 2 * hx, 0.11, 0.11, 0, top - 0.05, z, trim);
  for (const x of [-hx, hx]) box(g, 0.11, 0.11, 2 * hz, x, top - 0.05, 0, trim);
  box(g, 2 * ridge + 0.14, 0.15, 0.2, 0, high + 0.04, 0, trim);
}
function leanTo(g: THREE.Object3D, w: number, z0: number, z1: number, y0: number, y1: number, tile: THREE.Material, trim: THREE.Material) {
  const v = [-w/2,y0,z0, w/2,y0,z0, -w/2,y1,z1, w/2,y1,z1];
  surface(g, v, [0,0, w/2,0, 0,(z1-z0)/2, w/2,(z1-z0)/2], [0,2,1,1,2,3], tile);
  box(g, w + 0.08, 0.1, 0.1, 0, y1 - 0.03, z1, trim);
}
function frontPanel(g: THREE.Object3D, x: number, y: number, z: number, w: number, h: number, style: Front, timber: THREE.Material) {
  const paper = style === 'plank' ? texMat('planks', '#9a7757') : glassMat;
  box(g, w, h, 0.06, x, y, z, paper);
  for (const sx of [-1, 1]) box(g, 0.055, h + 0.04, 0.08, x + sx * w / 2, y, z + 0.04, timber);
  if (style === 'lattice' || style === 'plank') {
    for (let i = 1; i < 5; i++) box(g, 0.04, h, 0.08, x - w / 2 + i * w / 5, y, z + 0.05, timber);
  } else {
    box(g, 0.04, h, 0.08, x, y, z + 0.05, timber);
    for (const sy of [-0.33, 0.33]) box(g, w, 0.04, 0.08, x, y + sy * h, z + 0.05, timber);
  }
}
function frameBody(g: THREE.Object3D, w: number, d: number, bottom: number, h: number, wall: THREE.Material, timber: THREE.Material, front: Front) {
  box(g, w, h, d, 0, bottom + h / 2, 0, wall);
  for (const x of [-w / 2, w / 2]) {
    for (const z of [-d / 2, 0, d / 2]) box(g, 0.09, h + 0.02, 0.1, x, bottom + h / 2, z, timber);
    for (const y of [bottom + 0.13, bottom + h - 0.12]) box(g, 0.1, 0.08, d, x, y, 0, timber);
    box(g, 0.06, h * 0.46, 0.56, x + (x > 0 ? 0.04 : -0.04), bottom + h * 0.53, -d * 0.17, glassMat);
    for (const z of [-d * 0.17 - 0.3, -d * 0.17, -d * 0.17 + 0.3])
      box(g, 0.08, h * 0.49, 0.04, x + (x > 0 ? 0.08 : -0.08), bottom + h * 0.53, z, timber);
  }
  for (const x of [-w / 2, -w / 6, w / 6, w / 2]) box(g, 0.1, h + 0.03, 0.12, x, bottom + h / 2, d / 2 + 0.04, timber);
  for (const y of [bottom + 0.14, bottom + h - 0.12]) box(g, w + 0.08, 0.09, 0.1, 0, y, d / 2 + 0.04, timber);
  if (front === 'open') {
    frontPanel(g, -w * 0.31, bottom + h * 0.53, d/2 + 0.1, w * 0.27, h * 0.68, 'shoji', timber);
    frontPanel(g, w * 0.31, bottom + h * 0.53, d/2 + 0.1, w * 0.27, h * 0.68, 'shoji', timber);
    box(g, w * 0.27, h * 0.8, 0.08, 0, bottom + h * 0.47, d/2 + 0.1, colMat('#342b25'));
  } else {
    for (const x of [-w/3, 0, w/3]) frontPanel(g, x, bottom + h * 0.53, d/2 + 0.1, w * 0.28, h * 0.69, front, timber);
  }
}

function createHouseVariant(spec: HouseVariant): Model {
  const root = new THREE.Group(), w = spec.width, d = spec.depth, b = spec.base, h = spec.height;
  const timber = colMat(spec.wall === 'dark' ? '#3f332b' : '#594632');
  const wall = spec.wall === 'plaster' ? texMat('plaster', '#dad2bb') : texMat('planks', spec.wall === 'dark' ? '#584839' : '#947758');
  const tile = texMat(spec.roof as TexName, spec.roof === 'thatch' ? '#a59b79' : spec.roof === 'shingle' ? '#927556' : '#9daaaa');
  const trim = colMat(spec.roof === 'thatch' ? '#65533b' : '#353d3c'), deck = texMat('planks', '#a88661'), stone = texMat('stone', '#96988d');
  const rise = spec.rise * TUNE.buildings.roofPitch, top = b + h;
  box(root, w + 0.2, 0.18, d + 0.2, 0, 0.09, 0, stone);
  if (spec.plan === 'raised') for (const x of [-w/2 + 0.2, 0, w/2 - 0.2]) for (const z of [-d/2 + 0.18, d/2 - 0.18])
    box(root, 0.14, b - 0.18, 0.14, x, b / 2 + 0.02, z, timber);
  else box(root, w + 0.09, Math.max(0.12, b - 0.1), d + 0.09, 0, b / 2 + 0.05, 0, stone);
  frameBody(root, w, d, b, h, wall, timber, spec.front);
  const porchZ = d/2 + spec.porch/2;
  box(root, w + 0.38, 0.1, spec.porch + 0.2, 0, b + 0.02, porchZ, deck);
  for (const x of [-w/2 - 0.13, w/2 + 0.13]) {
    box(root, 0.1, h + 0.04, 0.1, x, b + h/2, d/2 + spec.porch - 0.09, timber);
    for (const y of [b + 0.24, b + 0.51]) box(root, 0.06, 0.055, spec.porch, x, y, porchZ, timber);
  }
  const stairs = Math.max(1, Math.round(b / 0.22));
  for (let i = 0; i < stairs; i++) box(root, 0.85 + i * 0.11, 0.1, 0.26, 0, b - (i+1) * b / stairs + 0.05, d/2 + spec.porch + i * 0.2, stone);
  if (spec.plan === 'two-storey' || spec.plan === 'machiya') {
    const upper = new THREE.Group(); upper.position.z = spec.plan === 'machiya' ? -0.08 : -0.25; root.add(upper);
    const uw = spec.plan === 'machiya' ? w : w * 0.78, ud = spec.plan === 'machiya' ? d : d * 0.75, uh = spec.plan === 'machiya' ? 1.02 : 0.8;
    frameBody(upper, uw, ud, top, uh, wall, timber, spec.plan === 'machiya' ? 'lattice' : 'shoji');
    gableRoof(upper, uw, ud, top + uh, rise * 0.8, spec.eave, tile, trim);
    leanTo(root, w + spec.eave * 1.3, d/2 - 0.18, d/2 + spec.porch + 0.17, top + 0.14, top - 0.22, tile, trim);
  } else if (spec.plan === 'hipped') hippedRoof(root, w, d, top, rise, spec.eave, tile, trim);
  else gableRoof(root, w, d, top, rise, spec.eave, tile, trim, spec.plan === 'front-gable');
  if (spec.plan === 'wing') {
    const wing = new THREE.Group(); wing.position.set(w/2 + 0.47, 0, -0.2); root.add(wing);
    const ww = 1.52, wd = 1.9, wh = 1.14;
    box(wing, ww + 0.1, b, wd + 0.1, 0, b/2, 0, stone);
    frameBody(wing, ww, wd, b, wh, wall, timber, 'shoji');
    gableRoof(wing, ww, wd, b + wh, rise * 0.76, 0.36, tile, trim);
  }
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [new THREE.Vector3(-w * 0.3, b + h * 0.58, d/2 + 0.14), new THREE.Vector3(w * 0.3, b + h * 0.58, d/2 + 0.14)] };
}

const houseTemplates = new Map<number, { pitch: number; model: Model }>();
export function buildHouseVariant(spec: HouseVariant): Model {
  const pitch = TUNE.buildings.roofPitch;
  let cached = houseTemplates.get(spec.number);
  if (!cached || cached.pitch !== pitch) {
    if (cached) disposeStatic(cached.model.root);
    cached = { pitch, model: createHouseVariant(spec) };
    houseTemplates.set(spec.number, cached);
  }
  return { root: cloneStatic(cached.model.root), recolor: () => {}, lights: cached.model.lights };
}
