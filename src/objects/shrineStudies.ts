import * as THREE from 'three';
import { TEX } from '../render/textures';
import { cloneStatic, mergeStatic } from './mergeStatic';

type Roof = 'swept' | 'flowing' | 'front-gable' | 'layered' | 'hipped';
type Facade = 'lattice' | 'shoji' | 'slats' | 'open';
type Finish = 'charcoal' | 'copper' | 'cedar';

export interface ShrineStudy {
  number: number;
  name: string;
  family: string;
  description: string;
  roof: Roof;
  facade: Facade;
  finish: Finish;
  width: number;
  depth: number;
  height: number;
  platform: number;
  rise: number;
  eave: number;
  lift: number;
  porch: number;
  ridge: 'caps' | 'forks' | 'plain';
  red: boolean;
  lanterns: boolean;
}

type StudyInput = Omit<ShrineStudy, 'number' | 'family' | 'roof'>;
function family(family: string, roof: Roof, inputs: StudyInput[]): ShrineStudy[] {
  return inputs.map((input, i) => ({ ...input, number: STUDY_GROUP_START[roof] + i, family, roof }));
}
const STUDY_GROUP_START: Record<Roof, number> = { swept: 1, flowing: 5, 'front-gable': 9, layered: 13, hipped: 17 };
const base = {
  facade: 'lattice' as Facade, finish: 'charcoal' as Finish,
  width: 3.35, depth: 2.35, height: 1.42, platform: 0.55,
  rise: 0.88, eave: 0.62, lift: 0.23, porch: 0.58,
  ridge: 'caps' as const, red: false, lanterns: false,
};
const variation = (name: string, description: string, changes: Partial<StudyInput> = {}): StudyInput =>
  ({ ...base, name, description, ...changes });

/** The original exploration set keeps its numbers so selected studies remain easy to identify. */
const ALL_SHRINE_STUDIES: ShrineStudy[] = [
  ...family('Swept tile', 'swept', [
    variation('Broad shelter', 'Deep eaves and a low, protective tiled roof.', { width: 3.7, eave: 0.84, lift: 0.3, porch: 0.7 }),
    variation('High ridge', 'A taller roof over a tighter timber body.', { width: 3.1, rise: 1.27, lift: 0.34, ridge: 'forks' }),
    variation('Open forecourt', 'Wide stairs, paired lanterns, and an exposed veranda.', { platform: 0.78, porch: 0.9, width: 3.65, lanterns: true }),
    variation('Dark lattice', 'A close timber screen beneath heavy gray tiles.', { facade: 'slats', finish: 'charcoal', height: 1.65, eave: 0.74 }),
  ]),
  ...family('Flowing eave', 'flowing', [
    variation('Long front slope', 'The front roof reaches down toward the worship platform.', { eave: 0.7, porch: 0.75, rise: 0.93 }),
    variation('Copper canopy', 'A green copper roof and pale side walls.', { finish: 'copper', facade: 'shoji', lift: 0.34, ridge: 'plain' }),
    variation('Cedar threshold', 'Warm roof boards, red columns, and a low entrance.', { finish: 'cedar', red: true, rise: 0.69, height: 1.25 }),
    variation('Uplifted corners', 'A long, low roof with pronounced upward corners.', { width: 3.9, rise: 0.7, lift: 0.5, eave: 0.9 }),
  ]),
  ...family('Front gable', 'front-gable', [
    variation('Exposed gable', 'The roof peak faces the approach, with a framed plaster end.', { ridge: 'forks', rise: 1.07, facade: 'shoji' }),
    variation('Cedar peak', 'Plain cedar boards and tall crossed ridge ends.', { finish: 'cedar', ridge: 'forks', rise: 1.27, width: 2.9 }),
    variation('Vermilion frame', 'Red columns draw attention to an open central doorway.', { facade: 'open', red: true, rise: 0.98, platform: 0.72 }),
    variation('Compact sanctuary', 'A steep roof and small raised doorway on a narrow footprint.', { width: 2.65, depth: 2.15, height: 1.7, rise: 1.25, porch: 0.42 }),
  ]),
  ...family('Layered roof', 'layered', [
    variation('Two eaves', 'A lower tiled canopy gives the entrance its own silhouette.', { porch: 0.87, eave: 0.66 }),
    variation('Deep worship porch', 'A long projecting canopy is held by four front posts.', { porch: 1.12, platform: 0.72, width: 3.6, lanterns: true }),
    variation('Pale and dark', 'White side walls sit between black timber and blue gray roofs.', { facade: 'shoji', finish: 'charcoal', height: 1.58, rise: 1.03 }),
    variation('Copper layers', 'Two green roofs above a warm timber entrance.', { finish: 'copper', facade: 'slats', red: true, porch: 0.91 }),
  ]),
  ...family('Hipped roof', 'hipped', [
    variation('Quiet hipped', 'A low four sided roof keeps the building close to the ground.', { rise: 0.63, eave: 0.74, ridge: 'plain' }),
    variation('Wide pavilion', 'The broad roof and open doorway make the porch the focus.', { width: 3.95, depth: 2.6, facade: 'open', porch: 0.94, platform: 0.68 }),
    variation('Raised cedar', 'A higher timber body and cedar roof on a tall platform.', { finish: 'cedar', height: 1.7, platform: 0.88, ridge: 'plain' }),
    variation('Lantern approach', 'Dark tile, wide stairs, red posts, and paired stone lanterns.', { finish: 'charcoal', red: true, lanterns: true, porch: 0.85, eave: 0.88 }),
  ]),
];

export const SELECTED_SHRINE_NUMBERS = [2, 3, 6, 7, 10, 12, 18, 19, 20] as const;
export const SHRINE_STUDIES = ALL_SHRINE_STUDIES.filter(study =>
  (SELECTED_SHRINE_NUMBERS as readonly number[]).includes(study.number));

const matCache = new Map<string, THREE.MeshLambertMaterial>();
function material(color: string, texture?: keyof typeof TEX) {
  const key = `${color}/${texture ?? ''}`;
  let mat = matCache.get(key);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({ color, map: texture ? TEX[texture] : null, side: THREE.DoubleSide });
    matCache.set(key, mat);
  }
  return mat;
}
const box = (g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z); g.add(mesh); return mesh;
};
function plane(g: THREE.Group, points: number[], uv: number[], indices: number[], m: THREE.Material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, m));
}
function slope(g: THREE.Group, width: number, top: number, rise: number, depth: number, lift: number, sign: number, roofMat: THREE.Material, trim: THREE.Material) {
  const nx = 12, nz = 7, points: number[] = [], uv: number[] = [], indices: number[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const t = j / nz, x = (i / nx - 0.5) * width;
    const corner = lift * Math.pow(Math.abs(x) / (width / 2), 4) * t * t;
    points.push(x, top + rise * (1 - t) + corner, sign * depth * t);
    uv.push(i * width / nx / 2, j * depth / nz / 2);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1;
    indices.push(a, c, b, b, c, c + 1);
  }
  plane(g, points, uv, indices, roofMat);
  for (let i = 0; i < nx; i++) {
    const x0 = (i / nx - 0.5) * width, x1 = ((i + 1) / nx - 0.5) * width;
    const y0 = top + lift * Math.pow(Math.abs(x0) / (width / 2), 4);
    const y1 = top + lift * Math.pow(Math.abs(x1) / (width / 2), 4);
    box(g, x1 - x0 + 0.02, 0.11, 0.13, (x0 + x1) / 2, (y0 + y1) / 2 - 0.035, sign * depth, trim)
      .rotation.z = Math.atan2(y1 - y0, x1 - x0);
  }
}
function makeRoof(g: THREE.Group, s: ShrineStudy, top: number, roofMat: THREE.Material, trim: THREE.Material) {
  if (s.roof === 'hipped') {
    const hx = s.width / 2 + s.eave, hz = s.depth / 2 + s.eave, ridge = hx * 0.48;
    const y = top + s.rise, edge = top + s.lift * 0.55;
    plane(g, [-ridge,y,0, ridge,y,0, -hx,edge,hz, hx,edge,hz, -hx,edge,-hz, hx,edge,-hz],
      [0,0, 2,0, 0,1, 2,1, 0,1, 2,1], [0,2,1,1,2,3, 0,1,4,1,5,4], roofMat);
    plane(g, [-ridge,y,0, -hx,edge,hz, -hx,edge,-hz, ridge,y,0, hx,edge,-hz, hx,edge,hz],
      [0,0, 0,1, 1,1, 0,0, 0,1, 1,1], [0,1,2, 3,4,5], roofMat);
    for (const z of [-hz, hz]) box(g, 2 * hx, 0.12, 0.13, 0, edge - 0.05, z, trim);
    for (const x of [-hx, hx]) box(g, 0.13, 0.12, 2 * hz, x, edge - 0.05, 0, trim);
    box(g, ridge * 2 + 0.18, 0.16, 0.2, 0, y + 0.04, 0, trim);
    return;
  }
  const roofGroup = new THREE.Group(); g.add(roofGroup);
  const frontGable = s.roof === 'front-gable';
  if (frontGable) roofGroup.rotation.y = Math.PI / 2;
  const eave = frontGable ? s.eave * 0.58 : s.eave;
  const width = (frontGable ? s.depth : s.width) + 2 * eave;
  const front = (frontGable ? s.width : s.depth) / 2 + eave + (s.roof === 'flowing' ? 0.55 : 0);
  const back = (frontGable ? s.width : s.depth) / 2 + eave - (s.roof === 'flowing' ? 0.24 : 0);
  slope(roofGroup, width, top, s.rise, front, s.lift, 1, roofMat, trim);
  slope(roofGroup, width, top, s.rise, back, s.lift, -1, roofMat, trim);
  box(roofGroup, width + 0.12, 0.16, 0.22, 0, top + s.rise + 0.05, 0, trim);
  if (frontGable) {
    const hz = s.depth / 2 + eave - 0.04, hx = s.width / 2 + eave;
    const pts = [-hx,top,hz, hx,top,hz, 0,top+s.rise,hz];
    plane(g, pts, [0,0,1,0,0.5,1], [0,1,2], material(s.red ? '#a1735c' : '#c2baa4'));
    box(g, 0.1, s.rise * 0.82, 0.09, 0, top + s.rise * 0.43, hz + 0.05, trim);
    for (const side of [-1, 1]) {
      const beam = box(g, Math.hypot(hx, s.rise), 0.1, 0.12, side * hx / 2, top + s.rise / 2, hz + 0.07, trim);
      beam.rotation.z = side * -Math.atan2(s.rise, hx);
    }
  }
}
function lantern(g: THREE.Group, x: number, z: number, stone: THREE.Material, dark: THREE.Material) {
  box(g, 0.18, 0.16, 0.18, x, 0.08, z, stone);
  box(g, 0.13, 0.47, 0.13, x, 0.38, z, stone);
  box(g, 0.29, 0.08, 0.29, x, 0.65, z, dark);
  box(g, 0.21, 0.25, 0.21, x, 0.8, z, material('#d7c8a0'));
  box(g, 0.33, 0.09, 0.33, x, 0.96, z, dark);
}

function createShrineStudy(s: ShrineStudy): THREE.Group {
  const g = new THREE.Group();
  const dark = material('#302e29'), timber = material(s.red ? '#a94f38' : '#594536');
  const wall = material(s.finish === 'cedar' ? '#8c6c4c' : s.finish === 'copper' ? '#cec7ae' : '#796655', s.finish === 'cedar' ? 'planks' : 'plaster');
  const roofMat = material(s.finish === 'cedar' ? '#9a7455' : s.finish === 'copper' ? '#819885' : '#afb7b5', s.finish === 'cedar' ? 'shingle' : 'tile');
  const stone = material('#99978b', 'stone'), deck = material('#aa8560', 'planks');
  const p = s.platform, top = p + s.height, front = s.depth / 2;
  box(g, s.width + 0.52, 0.19, s.depth + 0.54, 0, 0.095, 0, stone);
  box(g, s.width + 0.28, p - 0.12, s.depth + 0.32, 0, (p + 0.12) / 2, 0, deck);
  box(g, s.width, s.height, s.depth, 0, p + s.height / 2, 0, wall);
  // The doorway, visible structure and side bays stay legible at the game's small pixel scale.
  box(g, s.width * 0.48, s.height * 0.85, 0.08, 0, p + s.height * 0.47, front + 0.06, dark);
  for (const x of [-s.width / 2, -s.width * 0.27, s.width * 0.27, s.width / 2])
    box(g, 0.13, s.height + 0.07, 0.15, x, p + s.height / 2, front + 0.05, timber);
  for (const y of [p + 0.15, top - 0.14]) box(g, s.width + 0.16, 0.1, 0.12, 0, y, front + 0.08, timber);
  for (const x of [-s.width / 2, s.width / 2]) {
    for (const z of [-s.depth * 0.31, s.depth * 0.31]) box(g, 0.1, s.height, 0.11, x, p + s.height / 2, z, timber);
    box(g, 0.11, 0.09, s.depth, x, p + 0.18, 0, timber);
  }
  if (s.facade === 'lattice' || s.facade === 'slats') {
    const count = s.facade === 'slats' ? 13 : 9;
    for (let i = 0; i <= count; i++) {
      const x = (i / count - 0.5) * (s.width - 0.32);
      box(g, 0.045, s.height * 0.72, 0.055, x, p + s.height * 0.49, front + 0.14, timber);
    }
    if (s.facade === 'lattice') for (let j = 0; j < 4; j++)
      box(g, s.width - 0.32, 0.045, 0.055, 0, p + s.height * (0.23 + j * 0.18), front + 0.15, timber);
  } else if (s.facade === 'shoji') {
    for (const x of [-s.width * 0.31, s.width * 0.31]) {
      box(g, s.width * 0.18, s.height * 0.55, 0.07, x, p + s.height * 0.53, front + 0.13, material('#e3ddc9'));
      for (const y of [p + s.height * 0.34, p + s.height * 0.57, p + s.height * 0.76])
        box(g, s.width * 0.18, 0.035, 0.08, x, y, front + 0.18, timber);
    }
  } else {
    box(g, s.width * 0.36, s.height * 0.79, 0.12, 0, p + s.height * 0.48, front + 0.16, material('#211f1d'));
    for (const x of [-0.65, 0.65]) box(g, 0.11, s.height * 0.88, 0.12, x, p + s.height / 2, front + 0.19, timber);
  }
  box(g, s.width + 0.72, 0.12, s.porch + 0.28, 0, p + 0.03, front + s.porch / 2, deck);
  for (const x of [-s.width / 2 - 0.28, s.width / 2 + 0.28])
    box(g, 0.14, s.height + 0.14, 0.14, x, p + s.height / 2, front + s.porch - 0.07, timber);
  const steps = Math.max(2, Math.round(p / 0.18));
  for (let i = 0; i < steps; i++)
    box(g, 1.28 + i * 0.12, 0.12, 0.28, 0, p - i * (p / steps) - 0.05, front + s.porch + i * 0.23, stone);
  const boxZ = front + Math.min(s.porch * 0.57, 0.56);
  box(g, 0.7, 0.32, 0.39, 0, p + 0.26, boxZ, deck);
  for (const x of [-0.24, -0.12, 0, 0.12, 0.24]) box(g, 0.025, 0.025, 0.34, x, p + 0.43, boxZ, dark);
  makeRoof(g, s, top, roofMat, dark);
  if (s.roof === 'layered') {
    const lowerTop = top - 0.54, canopy = new THREE.Group(); g.add(canopy);
    canopy.position.z = front + s.porch * 0.42;
    slope(canopy, s.width + 0.88, lowerTop, 0.38, s.porch * 0.66 + 0.4, s.lift * 0.5, 1, roofMat, dark);
    slope(canopy, s.width + 0.88, lowerTop, 0.38, 0.36, s.lift * 0.5, -1, roofMat, dark);
    box(canopy, s.width + 1.02, 0.13, 0.16, 0, lowerTop + 0.42, 0, dark);
  }
  if (s.ridge === 'forks') for (const side of [-1, 1]) {
    const peak = s.roof === 'front-gable' ? s.depth * 0.48 : s.width * 0.48;
    const fork = box(g, 0.12, 0.58, 0.15,
      s.roof === 'front-gable' ? 0 : side * peak,
      top + s.rise + 0.22,
      s.roof === 'front-gable' ? side * peak : 0, timber);
    if (s.roof === 'front-gable') fork.rotation.x = side * 0.22;
    else fork.rotation.z = side * 0.22;
  } else if (s.ridge === 'caps') for (const side of [-1, 1]) {
    const peak = s.roof === 'front-gable' ? s.depth * 0.5 : s.width * 0.5;
    box(g, 0.18, 0.22, 0.22,
      s.roof === 'front-gable' ? 0 : side * peak,
      top + s.rise + 0.11,
      s.roof === 'front-gable' ? side * peak : 0, dark);
  }
  // Rope and white shide give the doorway a recognizable shrine marker.
  box(g, s.width * 0.69, 0.055, 0.06, 0, top - 0.3, front + 0.23, material('#bfa977'));
  for (const x of [-0.73, -0.24, 0.24, 0.73]) {
    box(g, 0.07, 0.18, 0.035, x, top - 0.45, front + 0.29, material('#e9e6d9'));
    box(g, 0.13, 0.05, 0.035, x + 0.04, top - 0.56, front + 0.29, material('#e9e6d9'));
  }
  if (s.lanterns) for (const x of [-s.width * 0.75, s.width * 0.75]) lantern(g, x, front + s.porch + 0.72, stone, dark);
  return mergeStatic(g);
}

const shrineTemplates = new Map<number, THREE.Group>();
export function buildShrineStudy(s: ShrineStudy): THREE.Group {
  let template = shrineTemplates.get(s.number);
  if (!template) {
    template = createShrineStudy(s);
    shrineTemplates.set(s.number, template);
  }
  return cloneStatic(template);
}
