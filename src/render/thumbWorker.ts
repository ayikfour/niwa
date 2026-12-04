import * as THREE from 'three';
import { Thumbs, THUMB, type ThumbId } from './thumbs';
import type { Look } from './post';
import type { Season } from '../world/seasons';

type Request =
  | { type: 'render'; generation: number; look: Look; season: Season; elev: number; ids: ThumbId[] }
  | { type: 'cancel'; generation: number };
const send = (message: unknown, transfers: Transferable[] = []) =>
  (self as unknown as { postMessage: (message: unknown, transfers: Transferable[]) => void }).postMessage(message, transfers);

let generation = 0;
let thumbs: Thumbs | null = null;
let scheduled = false;
try {
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(THUMB, THUMB), antialias: false });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  thumbs = new Thumbs(renderer, (id, bitmap, px) => send({ type: 'paint', generation, id, bitmap, px }, [bitmap, px.buffer]));
} catch (error) {
  send({ type: 'error', message: String(error) });
}

function pump() {
  scheduled = false;
  if (!thumbs?.busy) return;
  try { thumbs.tick(); }
  catch (error) { send({ type: 'error', message: String(error) }); return; }
  if (thumbs.busy) schedule();
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(pump, 16); // give the visible scene most of the GPU's frame budget
}

self.onmessage = (event: MessageEvent<Request>) => {
  if (!thumbs) return;
  const request = event.data;
  generation = request.generation;
  if (request.type === 'cancel') { thumbs.cancel(); return; }
  const out = new Map<ThumbId, OffscreenCanvas>(request.ids.map(id => [id, new OffscreenCanvas(THUMB, THUMB)]));
  thumbs.render(request.look, request.season, request.elev, out);
  schedule();
};
