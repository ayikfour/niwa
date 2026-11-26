# Look tuning

Run `npm run dev` and press **T** to open the developer panels. Look settings and named versions persist in this browser; they are separate from the island save. Production builds continue to use the default look and omit DialKit.

## Lighting

**Sun and shadows** controls the Day look: direction, elevation, intensity, sunlight colour, sky fill, ground bounce, cast-shadow strength/softness, and contact shading beneath objects.

- **Follow time** blends Day with the editable Dawn, Dusk, and Night profiles and applies overcast lighting in rain or snow. Sunlight fades out as a separately tuned moon fades in; neither light jumps across the sky at the handoff. Each profile has its own light/fill colours, intensity, scene tint, shadow/highlight colours, light shafts, background, and haze colour. **Night** has independent Moon intensity, colour, azimuth, and peak elevation. Changing the daytime sun's direction or elevation does not change the moon.
- **Manual** holds the chosen sun and colours regardless of time or overcast. Precipitation and wet surfaces still follow the weather. **Time of day → Night effects** controls lamps, windows, and nocturnal effects in this mode.
- **Preview** jumps to a profile's representative hour and pauses the clock; Night previews midnight, at the moon's peak elevation. Day's lighting controls are in Sun and shadows; its band colours are in Light bands. Resume with the sky card's play button or **P**.

The chosen defaults use moon intensity 1.24 and peak elevation 56°, with the daytime sun at intensity 1.25. Moonlight follows its independent orbit and the Night profile's scene tint. Overcast attenuates moonlight without adding daytime ambient fill at night, and inactive sources skip shadow-map rendering.

**Lanterns and windows** provides separate warmth and brightness for each, including their light pools. The Buildings panel's Window glow remains the starting window colour.

## Colour

The main Colour grading controls are exposure, temperature, green/magenta tint, saturation, vibrance, and contrast. **Advanced** contains separate shadow/midtone/highlight brightness, black and white points, split-tone balance, midtone colour/strength, and the existing gain, lift, posterisation, and background.

**Palette** enables the indexed colour palette and controls dither amount, pattern (4 × 4, 2 × 2, or static noise), and scale in art pixels. Pattern and scale also affect light-band and posterisation dithering. At zero palette dither, each pixel uses its nearest palette index without dithering.

**Palette → Advanced** contains hue/saturation/lightness adjustments for foliage, water, earth, stone, and blossoms, plus every colour stop of the 15 existing ramps. Stops run dark to light. These controls change palette output colours, retaining their original index assignments; they apply when Palette is enabled. Edits do not rebuild the GPU colour-matching lookup table.

**Atmosphere** adds haze colour, density, height, and start distance. Haze separates distant low surfaces and is palette-matched with the scene. The existing mist beneath the island remains; Follow time uses each time profile's haze colour.

## Comparing and saving

- **Hold to compare** temporarily shows the look loaded when the page opened. Hold with the pointer, Space, or Enter; release to return to your edits. Leaving the window or hiding the panel also releases the comparison. It compares lighting and colour at the current time, without changing the camera, the world, or stored values.
- **Use current look as reference** replaces the comparison reference for this session.
- **Presets → Save named look** saves the current panel values as a named DialKit version. Use the version gallery to switch, rename, or remove versions; versions include the palette, time profiles, and the panel's camera/drawing controls. The existing Save version button also supports a visual capture.
- Each section and each individual ramp has a local reset. **Reset look to defaults** resets only appearance. **Reset all panels to defaults** retains the existing confirmation and resets Look, Nature, World, and Buildings. Saved versions are kept.

Existing values and saved versions migrate to the new grading and palette folders. A one-time migration replaces the former 0.9 moon-intensity default with the current default in current values, the base version, and saved versions; custom intensities and other edits are preserved. Later deliberate choices of 0.9 are retained. New adjustments default to neutral, haze starts off, and the existing calm palette remains the default.

Run `npm run audit:look` for the look, palette, time-profile, persistence, and shader-hook regression checks, and `npm run build` for TypeScript and production validation.
