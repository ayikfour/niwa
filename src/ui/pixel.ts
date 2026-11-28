/**
 * The interface's pixel sprites: drawn on the same art-pixel grid as the island and scaled up crisp, so the
 * toolbar, the weather charm and the sun and moon read as part of the game rather than borrowed icons.
 * Each sprite is rows of palette letters ('.' is empty).
 */
const PALETTE: Record<string, string> = {
  o: '#2b2a24', w: '#f6f2e6', s: '#c9c5b6', r: '#c43f28', R: '#8f2c1c', y: '#f5cf5b', Y: '#e59a45',
  b: '#9cc3e6', B: '#5f86b0', c: '#e9edf0', d: '#a6b0ba', m: '#eef0ff', M: '#b9c0e0', k: '#f2b3c3',
  n: '#9a6a3f', t: '#e3c56f', T: '#b99a45', p: '#d9cfa8',
};

export function sprite(rows: readonly string[], flip = false): HTMLCanvasElement {
  const h = rows.length, w = rows[0].length;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h; cv.className = 'px';
  const x = cv.getContext('2d')!;
  rows.forEach((row, j) => [...row].forEach((ch, i) => {
    const c = PALETTE[ch];
    if (c) { x.fillStyle = c; x.fillRect(i, flip ? h - 1 - j : j, 1, 1); }
  }));
  return cv;
}
const mirror = (rows: readonly string[]) => rows.map((r) => [...r].reverse().join(''));

/** Teru teru bōzu, the weather charm: smiling for clear, hung upside down for rain, a red scarf in snow. */
const BOZU_CLEAR = ['.......oo.......', '.......oo.......', '.....oooooo.....', '....owwwwwwo....', '...owwwwwwwso...', '...owowwwowso...', '...owwwwwwwso...', '...okwoooowko...', '...owwwwwwwso...', '....owwwwwso....', '...orrrrrrrro...', '...owwwwwwwso...', '..owwwwwwwwwso..', '..owwwwwwwwwso..', '.owwwwwwwwwwwso.', '.owwwwwwwwwwwso.', 'owwwwwwwwwwwwwso', 'owwswwwswwwswwso', 'oooooooooooooooo', '................'];
const BOZU_RAIN = ['.......oo.......', '.......oo.......', '.....oooooo.....', '....owwwwwwo....', '...owwwwwwwso...', '...owwwwwwwso...', '...owoowoowso...', '...owwwwwwwso...', '...owwwoowwso...', '....owwwwwso....', '...oBBBBBBBBo...', '...owwwwwwwso...', '..owwwwwwwwwso..', '..owwwwwwwwwso..', '.owwwwwwwwwwwso.', '.owwwwwwwwwwwso.', 'owwwwwwwwwwwwwso', 'owwswwwswwwswwso', 'oooooooooooooooo', '................'];
const BOZU_SNOW = ['.......oo.......', '.....orrrro.....', '....orrrrrro....', '....owwwwwwo....', '...owwwwwwwso...', '...owowwwowso...', '...owwwwwwwso...', '...okwwoowwko...', '...owwwwwwwso...', '..orrrrrrrrrro..', '...orrrRrrrro...', '...owwwRwwwso...', '..owwwwwwwwwso..', '..owwwwwwwwwso..', '.owwwwwwwwwwwso.', '.owwwwwwwwwwwso.', 'owwwwwwwwwwwwwso', 'owwswwwswwwswwso', 'oooooooooooooooo', '................'];
export const bozu = (kind: 'clear' | 'rain' | 'snow') =>
  kind === 'rain' ? sprite(BOZU_RAIN, true) : sprite(kind === 'snow' ? BOZU_SNOW : BOZU_CLEAR);

/** The sun and moon that take the place of the hour sign the incense ember is nearest (10×10). */
export const SUN = ['....YY....', '.Y......Y.', '...oooo...', '..oyyyyo..', 'YoyyyyyyoY', 'YoyyyyyyoY', '..oyyyyo..', '...oooo...', '.Y......Y.', '....YY....'];
export const MOON = ['....ooo...', '..oommo...', '.ommmo....', '.ommo.....', 'ommmo.....', 'ommmo.....', '.ommo.....', '.ommmo....', '..oommo...', '....ooo...'];

/** Toolbar objects from a garden shed (16×16). */
const UNDO = ['................', '....o...........', '...owo..........', '..owwwooooo.....', '.owwwwwwwwwoo...', '..owwwooooowwo..', '...owo.....owwo.', '....o.......owo.', '............owo.', '...........owwo.', '..........owwo..', '......oooooowo..', '.....owwwwwoo...', '......ooooo.....', '................', '................'];
export const TOOL = {
  build: ['................', '.......oo.......', '......orro......', '.....orrrro.....', '....orrRrrro....', '...orrrrrRrro...', '..orrRrrrrrrro..', '.oooooooooooooo.', '..owwwwwwwwwwo..', '..owsswwwwsswo..', '..owsswwwwsswo..', '..owwwwnnwwwwo..', '..owwwwnnwwwwo..', '..owwwwnnwwwwo..', '..oooooooooooo..', '................'],
  select: ['......oo........', '.....owwo.......', '.....owwo.......', '.....owwo.......', '.....owwooo.....', '.....owwowwoo...', '..oo.owwowwowo..', '.owwoowwwwwowwo.', '.owwwwwwwwwwwwo.', '..owwwwwwwwwwwo.', '..owwwwwwwwwwso.', '...owwwwwwwwso..', '...owwwwwwwsso..', '....owwwwwsso...', '....oooooooo....', '................'],
  erase: ['.............oo.', '............ono.', '...........ono..', '..........ono...', '.........ono....', '........ono.....', '.......orro.....', '.....ottttoo....', '....ottTtttto...', '...ottTtTttto...', '..ottTtttTto....', '.otTttTtto......', 'ottTtTtto.......', 'otTttto.........', '.oooooo.........', '................'],
  undo: UNDO,
  redo: mirror(UNDO),
  /** a garden rake: start the garden over */
  reset: ['.............oo.', '............ono.', '...........ono..', '..........ono...', '.........ono....', '........ono.....', '.......ono......', '......ono.......', '.....ono........', '..ooonooooo.....', '..onnnnnnno.....', '..ooooooooo.....', '..o.o.o.o.o.....', '..o.o.o.o.o.....', '................', '................'],
  keys: ['................', '..oooooooooooo..', '.onnnnnnnnnnnno.', '..oppppppppppo..', '..opoooooooopo..', '..oppppppppppo..', '..opoooooopppo..', '..oppppppppppo..', '..opooooooopo...', '..oppppppppppo..', '..oppppprrppo...', '..oppppprrppo...', '.onnnnnnnnnnnno.', '..oooooooooooo..', '................', '................'],
  auto: mirror(UNDO),
} as const;

/** Play and pause for the incense clock (8×8). */
export const PLAY = ['oo......', 'owoo....', 'owwwoo..', 'owwwwwo.', 'owwwwwo.', 'owwwoo..', 'owoo....', 'oo......'];
export const PAUSE = ['ooo..ooo', 'owo..owo', 'owo..owo', 'owo..owo', 'owo..owo', 'owo..owo', 'owo..owo', 'ooo..ooo'];

/** The weather list's icons: two frames each, swapped by `animate`. */
const WEATHER_FRAMES: Record<'clear' | 'rain' | 'snow', string[][]> = {
  clear: [['..............', '......Y.......', '..Y.......Y...', '.....oooo.....', '....oyyyyo....', '...oyyyyyyo...', 'Y..oyyyyyyo..Y', '...oyyyyyyo...', '...oyyyyyyo...', '....oyyyyo....', '.....oooo.....', '..Y.......Y...', '......Y.......', '..............'],
    ['......Y.......', '..............', '...Y......Y...', '.....oooo.....', '....oyyyyo....', '...oyyyyyyo...', '...oyyyyyyo..Y', 'Y..oyyyyyyo...', '...oyyyyyyo...', '....oyyyyo....', '.....oooo.....', '...Y......Y...', '..............', '.......Y......']],
  rain: [['..............', '.....oooo.....', '...oocccco....', '..occccccoo...', '.occcccccccoo.', 'occcccccccccco', 'oddddddddddddo', '.oooooooooooo.', '..b...b...b...', '..b...b...b...', '..............', '....b...b...b.', '....b...b...b.', '..............'],
    ['..............', '.....oooo.....', '...oocccco....', '..occccccoo...', '.occcccccccoo.', 'occcccccccccco', 'oddddddddddddo', '.oooooooooooo.', '..............', '....b...b...b.', '....b...b...b.', '..............', '..b...b...b...', '..b...b...b...']],
  snow: [['..............', '.....oooo.....', '...oocccco....', '..occccccoo...', '.occcccccccoo.', 'occcccccccccco', 'oddddddddddddo', '.oooooooooooo.', '..m.....m.....', '.mMm...mMm....', '..m..m..m..m..', '....mMm...mMm.', '.....m.....m..', '..............'],
    ['..............', '.....oooo.....', '...oocccco....', '..occccccoo...', '.occcccccccoo.', 'occcccccccccco', 'oddddddddddddo', '.oooooooooooo.', '..............', '...m.....m....', '..mMm.m.mMm.m.', '...m.mMm.m.mMm', '......m.....m.', '..............']],
};
const animated: HTMLCanvasElement[][] = [];
let ticking = false;
/** A small looping sprite (frames swap every 420 ms; still under reduced motion). */
export function weatherIcon(kind: 'clear' | 'rain' | 'snow'): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'px-anim';
  const frames = WEATHER_FRAMES[kind].map((f) => sprite(f));
  frames.forEach((f, i) => { f.style.opacity = i ? '0' : '1'; wrap.append(f); });
  animated.push(frames);
  if (!ticking && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    ticking = true;
    let n = 0;
    setInterval(() => { n++; animated.forEach((fr) => fr.forEach((f, i) => { f.style.opacity = i === n % fr.length ? '1' : '0'; })); }, 420);
  }
  return wrap;
}

/** Badges for the land cards, so tools whose dioramas look alike read at a glance (9×9; 'w' takes the badge colour). */
const ARROW = ['....o....', '...owo...', '..owwwo..', '.owwwwwo.', 'ooowwwooo', '..owwwo..', '..owwwo..', '..owwwo..', '..ooooo..'];
const LAND_BADGE: Record<string, [readonly string[], string, boolean?]> = {
  raise: [ARROW, '#86a35a'],
  lower: [ARROW, '#c08a4e', true],
  flatten: [['.........', 'ooooooooo', 'owwwwwwwo', 'ooooooooo', '.........', 'ooooooooo', 'owwwwwwwo', 'ooooooooo', '.........'], '#e3c56f'],
  removeLand: [['oo.....oo', 'owo...owo', '.owo.owo.', '..owowo..', '...owo...', '..owowo..', '.owo.owo.', 'owo...owo', 'oo.....oo'], '#d9583e'],
  restoreLand: [['...ooo...', '...owo...', '...owo...', 'oooowoooo', 'owwwwwwwo', 'oooowoooo', '...owo...', '...owo...', '...ooo...'], '#86a35a'],
};
export function landBadge(tool: string): HTMLCanvasElement | null {
  const b = LAND_BADGE[tool];
  if (!b) return null;
  const [rows, colour, flip] = b;
  const cv = sprite(rows, flip);
  const x = cv.getContext('2d')!, img = x.getImageData(0, 0, cv.width, cv.height), d = img.data;
  const [r, g, bl] = [1, 3, 5].map((o) => parseInt(colour.slice(o, o + 2), 16));
  // recolour the white fill to the badge's colour
  for (let i = 0; i < d.length; i += 4) if (d[i] === 0xf6 && d[i + 1] === 0xf2 && d[i + 2] === 0xe6) { d[i] = r; d[i + 1] = g; d[i + 2] = bl; }
  x.putImageData(img, 0, 0);
  return cv;
}
