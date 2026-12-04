/** The game's songs as they're listed to be chosen from, in the day's order (the music itself loads later), and when each is at home. */
export const SONG_LIST: readonly { id: string; label: string; about: string }[] = [
  { id: 'firstLight', label: 'First light', about: 'Morning · bamboo flute' },
  { id: 'plantingSong', label: 'Planting song', about: 'Midday · shamisen' },
  { id: 'terraces', label: 'Terraces', about: 'Harvest · koto waltz' },
  { id: 'homeward', label: 'Homeward', about: 'Dusk · kokyū and piano' },
  { id: 'lanterns', label: 'Lantern road', about: 'Summer evening · koto' },
  { id: 'moonWell', label: 'Moon well', about: 'Night · koto and shakuhachi' },
  { id: 'veranda', label: 'Veranda', about: 'Rain · piano and koto' },
  { id: 'drifting', label: 'Drifting', about: 'Snow · koto and strings' },
];
