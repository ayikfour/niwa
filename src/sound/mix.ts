import type { Group } from './touch';

/** The four faders. */
export type Bus = 'music' | 'nature' | 'village' | 'touch';
export const BUSES: readonly Bus[] = ['music', 'nature', 'village', 'touch'];
/**
 * The mix (dB), measured against the songs (see audit-sound.ts): the music sits under the hand's sounds, which are
 * short and need to stand out from it; nature is about as loud as the music where there's
 * most of it. The interface's are the quietest as made, so they gain the most.
 */
export const MIX: Record<Bus, number> = { music: -8, nature: -6, village: 0, touch: 0 };
/** The fader each group of sounds is on. */
export const BUS_OF_GROUP: Record<Group, Bus> = {
  Interface: 'touch', Building: 'touch', Land: 'touch', 'Air and weather': 'nature', Water: 'nature', Creatures: 'nature', 'Village and shrine': 'village', Objects: 'village',
};
const GROUP: Partial<Record<Group, number>> = { Interface: 8, Building: 4, Land: 4 };
const OWN: Record<string, number> = { undo: 8, season: 0, shutter: 4, house: 2, shrine: 2, fire: 1, pour: 1,
  // what moves and calls stands out of the beds of leaves, rain and water under it
  forest: -2, bamboo: -3, rainLeaves: -4, snow: -2, paddy: -2, fall: -1, pond: 13, suzumushi: 6, uguisu: 3, kite: 7, higurashi: 7, owl: 3,
  // the village's murmur is mostly quiet between one thing and the next
  villageDay: 10, nightWatch: 7, suikin: 5, fireLoop: -5, mill: 4, wheel: 3 };
export const trimOf = (id: string, group: Group) => OWN[id] ?? GROUP[group] ?? 0;
/** How far the music steps back for something set down or dug (dB). */
export const DIP = 4;
/** What the baked songs are turned down by, to leave room for their peaks (dB): put back as they play. */
export const BAKED = -4;
