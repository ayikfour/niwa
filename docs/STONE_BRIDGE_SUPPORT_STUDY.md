# Stone bridge supports — reference study

Research date: 27 November 2026. Scope: the user's supplied masonry-arch reference and Niwa's stone bridge, whose low deck currently hides most of its supports. The findings guide procedural game geometry.

## What the supplied images show

The game screenshot shows a broad, low slab almost touching the water. Its vertical supports are difficult to see. At the near landing, an exposed grass wedge interrupts the transition from bridge to bank; the far landing also has an abrupt paving boundary. These are visual observations, not a diagnosis of the code.

The reference photograph shows three masonry openings, broad intermediate piers, visibly curved arch undersides, and substantial stone at each bank. The top crossing is relatively level even though the underside is arched. Its identity is a masonry arch bridge rather than a slab simply resting on posts. The photograph alone does not establish the bridge's identity or geographic origin.

## Source findings

1. **A flat slab on stone piers is a legitimate, distinct construction.** Historic England describes clapper bridges as large flat slabs bearing on banks or dry-stone piers. Its Postbridge record specifically documents two riverbed piers, three granite slabs, two end abutments, and steps onto those abutments. This supports a simple slab-and-pier alternative, but does not establish it as a Japanese historical type. [Historic England — Postbridge scheduled monument, Details and Reasons for Designation](https://historicengland.org.uk/listing/the-list/list-entry/1002508?section=official-list-entry).

2. **The reference's visual vocabulary has well-documented masonry examples.** Maryland Historical Trust's Burnside Bridge survey describes three segmental arches, coursed limestone, rounded projections on both sides of the piers, and radiating cut stones around the openings. These are useful construction cues: separate supporting piers, an articulated arch ring, and stonework joining the ring to the deck. This is a comparison, not an identification of the supplied photograph. [Maryland Historical Trust — Burnside Bridge architectural survey, PDF page 3](https://apps.mht.maryland.gov/medusa/PDF/Washington/WA-II-132.pdf#page=3).

3. **Arch ends need substantial abutments.** Rochester Bridge Trust's own educational material explains how the arch's wedge stones transfer compression toward abutments built into the ground. Consequently, a visually plausible game arch should terminate in bank masonry, not in a thin slab tip or a grass lip. [Rochester Bridge Trust — Arch bridge terminology and forces, PDF page 2](https://rochesterbridgetrust.org.uk/wp-content/uploads/2023/10/LAB1-Handouts-Chapter-D-DIGITAL.pdf#page=2).

4. **Shallow arches suit a relatively level crossing, but still imply a substantial substructure.** TxDOT's official bridge survey explains the deck above the arch crown, the arch ring, and the masonry sidewalls retaining the fill. It describes segmental openings as shallower than semicircular forms and suitable for lower embankments; it also notes the increased horizontal thrust that can require substantial piers and abutments. This supports a shallow underside with continuous stonework above it, rather than a curved strip hanging below an unrelated floating slab. [TxDOT — Non-truss Bridge Survey Historic Context, Masonry Arch, printed pp. 73–74 / PDF pp. 76–77](https://www.txdot.gov/content/dam/docs/division/brg/non-truss-bridge-survey-context.pdf#page=76).

5. **A stone arch can fit a Japanese garden setting.** Tokyo Metropolitan Park Association documents Engetsu-kyo in Koishikawa Korakuen and explains its full-circle reflection. Tokyo Metropolitan Government's garden description explicitly identifies it as a stone arch. This establishes garden compatibility; Niwa's proposed shallow repeated arches are an adaptation, not a reconstruction of Engetsu-kyo. [Tokyo Metropolitan Park Association — Engetsu-kyo](https://www.tokyo-park.or.jp/teien/en/koishikawa/view.html), [Tokyo Metropolitan Government — Koishikawa Korakuen](https://edolegacytravel.metro.tokyo.lg.jp/spots/koishikawa-korakuen-gardens/).

## Recommendation for Niwa

**Use shallow masonry arch supports for this revision, following the supplied reference.** Keep the existing quiet stone palette and uncluttered walking surface. Spend geometry on the underside, intermediate piers, and bank seats. A taller slab with visible piers remains a valid fallback for a very short crossing, but merely adding more blocks at the present height will leave them mostly submerged.

The following dimensions are proposed game-scale starting values, inferred for Niwa's tile scale and pixel camera rather than taken from historical engineering specifications:

| Element | Initial visual target |
|---|---|
| Opening rise | Roughly 0.4–0.6 tile from springing to crown, adjusted to the available opening |
| Arch ring | 0.14–0.20 tile thick, readable as several wedge stones from either side |
| Pier thickness along crossing | Roughly 0.28–0.40 tile, with a wider bed footing |
| Pier projection outside deck side | 0.08–0.12 tile so the support silhouette remains visible |
| Crown clearance above water | At least 0.3–0.45 tile at normal water level, with some visible pier above water where terrain allows |
| Bank connection | A full-width buried stone abutment with a visible face; a stone approach or short steps meets the deck's actual walking height |

The main readability requirement is a continuous band of visible water and shadow beneath each crown. That is an art-direction requirement: sources establish the structural components, while the exact clearance and exaggerated proportions must be checked in Niwa's rendered view.

## Procedural constraints

- **Solve height before placing supports.** Make enough room for an arch opening, arch-ring thickness, and deck thickness. All helpers—picking, preview, landings, and underpass clearance—must use the resulting heights. A pier cannot create clearance by itself.
- **Use one shared layout.** Record both arch spring points and every pier/abutment in the structural layout. The mesh builder should consume that data instead of independently guessing support positions.
- **Close the masonry above the arch.** Render curved soffits through the bridge's full width, side spandrel faces between the opening and deck, and end faces. A decorative curved line on each side would expose an empty shell when the camera rotates.
- **Anchor both ends.** Abutments should extend into the dry bank and down to firm terrain. Align the end paving, bank shelf, approach, and grass exclusion with the same footprint; do not let grass emerge through the landing.
- **Keep supports legible.** Slightly wider piers and dark arch undersides make the load path visible at pixel scale. Reserve lighter stones for the arch ring, with restrained variation in the sidewall masonry.
- **Fit the site rather than stretching an arch arbitrarily.** Short spans need fewer openings. Bends and junctions need a supported masonry platform. Very shallow sites can use a raised slab on visible seats; steep water, invalid footing, or inadequate approach space should produce a specific placement refusal rather than missing support geometry.
- **Do not turn piers into simulated dams unintentionally.** Existing water reflections and wakes may reflect the new geometry; changing the hydrological solver to obstruct flow is a separate feature.
- **Verify all four camera quarters.** Check the negative space, pier continuity into the bed, end seating, reflections, selection, mixed-material joins, wide decks, move/delete re-layout, preview cancellation, save loading, and terrain edits. The reported end defect deserves a regression using an actual multi-tile approach, including both axes and unequal banks.
