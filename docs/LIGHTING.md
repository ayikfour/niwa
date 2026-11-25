# Day and night lighting

The normal game now uses the two approved looks. Sun & shadow at 100% supplies daylight; Lantern evening's approved 30% result is stored as a complete night profile, independent of the daylight baseline. The authored endpoints live in `src/render/lighting.ts`.

At **16:36**, clear-weather lighting matches the approved Sun & shadow frame. At **21:00**, it matches the approved Lantern evening frame, including its moon direction, hemisphere colours, grading, lantern pools, and soft warm bloom. `scripts/fixtures/lighting-anchors.json` records the experiment before integration; `npm run audit:lighting` checks these endpoints against that capture.

The existing clock drives the cycle. Full night lasts through 04:36, dawn blends toward day around 06:12, daylight is established by 08:00, warm dusk is centered at 18:12, and night is established by 19:48. Sun and moon move continuously, with shorter shadows at noon. Their directions blend through twilight instead of switching at a fixed hour. The sky sampler blends all lighting properties together: light bands, grading, shadow softness, atmosphere, foliage transmission, lamp falloff and colour, and bloom. Window activation and fireflies follow the same night amount.

High sun has a neutral colour treatment: from 08:00 it eases toward near-white highlights, neutral surface tint and gain, and a lighter, neutral highlight split tone. This is fully established from 11:00–13:00 and eases back to the approved warm afternoon by 16:36. It prevents the afternoon's stacked amber filters from turning midday water, stone and roofs yellow-green. Light bands, contrast, material and seasonal colours stay unchanged. `MIDDAY_LIGHTING` contains these colour overrides; the approved afternoon and evening endpoints remain exact.

Rain and snow keep their existing behavior: more ambient fill, dimmer direct light, cooler/desaturated colours, no shafts or cloud shadows at full overcast, and reduced foliage transmission. Wet surfaces, precipitation, snow cover, reflections and seasonal material colours remain driven by the existing world systems.

Bloom is the retained evening Gaussian effect: radius 12 art pixels, soft threshold 0.38, warm-source mask, final strength 0.126 at full night (the approved 30% result). Both half-resolution blur passes are skipped during daylight. The final palette pass keeps the pixel-art colour lock. Build-menu thumbnails always use the approved daylight and restore shared window/paper materials after rendering, including in the main-thread fallback.

The experiment UI, forced pauses, weather overrides, separate save slot, Dreamy profile, and dappled shadow material have been removed. Normal `niwa:save` loading and autosaving resume without overwriting that save from the old experiment slot. Existing `?lighting=...` URLs have no effect. Start normally with `npm run dev` and use the existing time, season, and weather controls.

The developer Look panel still tunes the daytime look. Its persistence namespace has been versioned so old light settings do not silently override the approved defaults; old stored settings are retained in the previous namespace. Lamp pools and foliage transmission remain artistic approximations, not local shadow-casting lights or physically simulated translucency.
