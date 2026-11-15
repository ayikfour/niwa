# Organic shapes and stamps study

Open `/stamps.html` from the Vite development server (`npm run dev`). The production build includes this page. It sits beside the [freeform study](FREEFORM_STUDY.md) so the two approaches can be compared with the same Japanese scenery models and pixel rendering.

## Try it

- Select a stamp in the bottom panel. Its outline shows the region it affects.
- Drag its pin to reposition it. Land stamps change the island silhouette; the hill, terrace, clearing, and pond change the ground within their outline. A grove stamp carries its planting with it.
- Change **Size** and, for hill, terrace, or pond, **Height/Depth**. Use **Add** and click the scene to place a new stamp. Remove or reset to revise the composition.

The authored state is a short list of ellipses with position, rotation, size, type, and height. The island boundary comes from a smooth union of land ellipses. Terrain height and ground color come from layered hill, terrace, clearing, pond, and grove stamps. The surface mesh is regenerated from those shapes; its vertices are rendering samples, not editing cells.

## Scope

This is a visual and interaction prototype. It does not save edits, run the main world's water simulation, or expose the full object catalogue. Building placement and vegetation are arranged for this study; the house follows the terrace, and trees follow grove stamps. The main tile editor and its autosave are unchanged.
