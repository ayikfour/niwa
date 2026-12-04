/** The sounds the interface can ask for (see sound/touch.ts). */
export type Feel = 'tick' | 'tool' | 'open' | 'close' | 'step' | 'shutter';
/**
 * Where the interface's pieces say what was just done with them, to be heard. Nothing listens until the game's sound
 * does (and nothing at all in the sound desk). `at` (0..1): where along a slider a step is.
 */
let heard: ((what: Feel, at?: number) => void) | null = null;
export const feel = (what: Feel, at?: number) => heard?.(what, at);
export const onFeel = (f: (what: Feel, at?: number) => void) => { heard = f; };
