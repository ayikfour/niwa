# Freeform landscape study

Open `/freeform.html` from the Vite development server (`npm run dev`). The production build also includes this page.

For the alternative based on overlapping editable shapes, see the [organic stamps study](STAMP_STUDY.md).

This is a separate, interactive study of Niwa's visual direction. It uses the Japanese scenery branch's actual object models, spring palette, toon lighting, shadows, palette lock, and pixel rendering. The main editor and its autosave are untouched.

## What to try

- **Move house:** drag the house across the terrain. Its earthen foundation is blended into the continuous surface. The angle slider rotates it freely; nearby planting clears as the house moves.
- **Shape path:** drag the gold control points. A Catmull–Rom ribbon follows them and drapes over the terrain, without tile-center routing.
- **Explore:** drag empty ground to pan, use the wheel to zoom, and press Q / E to turn the view. **Reset study** restores the original composition.

The island edge is an asymmetric outline sampled into a mesh. The path points and house transform are world-space data. Mesh rings and ribbon vertices are rendering samples, not editable tiles.

## Scope

The study is deliberately separate from the main world state. It does not save edits, solve water, place additional objects, or enforce full building collision rules. It is meant to test whether organic silhouette, spline paths, and free building placement change the scenery's feel before those ideas are integrated into the editor.
