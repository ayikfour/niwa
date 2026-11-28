# Bridge support layout options

Research date: 27 November 2026. Scope: explore coherent support rules for wooden and stone crossings when a path passes underneath. This note records the explored game-design choices and the selected rule below; it does not certify structural capacity. The algorithmic rules below are proposals, distinguished from sourced construction precedents.

## Selected rule — 27 November 2026

A lower road selects **one full-span arch** for both materials. Without a lower road, keep the existing pillar system. This supersedes the exploration order below.

Implemented per straight span between banks, bends or junctions, including merged lanes. Stone has a full-width masonry barrel and facing stones; wood has matching laminated ribs, vertical struts and cross ties seated at both ends. Road width and location constrain the actual underside rather than shifting individual support stations. Insufficient headroom or obstructed end seats refuse the edit. Central bend/junction supports remain grounded; lower roads cannot pass through their foundations. Drawing/removing a lower road, previews, movement, undo/redo and save/load derive the same structural mode from the current world; no saved mode flag is needed.


## Implemented finishing rules — 28 November 2026

- **Staggered ends:** neighbouring bank-to-bank lanes share longitudinal heights throughout their overlap, while each original bank face remains an anchor. Wood shares its arch in the overlap and grades the exposed tails to their own landings. Stone entrances follow the bank height, with only the minimum extra threshold needed to clear adjacent water, and retain an individual supported 3/8-tile landing at each mouth. Connected interior profiles gain a bounded, gradual crown only where water or a lower road needs room; high cliff crossings remain flat or follow their bank-to-bank grade. The slab stays 0.16 units thick. Staggered mouths form a half-tile level entrance in the adjacent longer lane, including on naturally uneven banks; grades resume beyond that shared landing. Shared side openings are computed per arm section, including landing pads; a side beside a lower ramp retains its railing. Masonry beds and spandrel roofs follow grade breaks, while bearings keep the existing regular span spacing. Near-shore openings are omitted where the ground leaves no room for an arch. A full-span underpass instead retains one opening and shapes its spandrel roof to the deck.
- **Stone elevation:** bank faces and material seams stay fixed. Shared deck centres and faces keep wide lanes, bends and junction platforms together. Interior clearance adds at most 0.45 units above the bank-to-bank profile and tapers toward entrances at a preferred grade of 0.35; existing steeper grades still obey the 0.5 placement limit. Off-centre roads request a broad crown so the full-span arch remains coherent. Removing the road recalculates the profile; no new save field or terrain-height edit is needed. Actual water clearance, full road headroom and footings still determine whether an edit is allowed.
- **Junction supports:** the slimmer shared-core/shared-frame experiment was reverted at the user's request. Wood again uses its previous four-post tower per junction tile; stone uses its previous full masonry platform piers and arm-end bearings. The repaired wide L/T deck joins remain.
- **Shared approaches and paving:** the staggered bank corner follows the longer lane through its full approach and landing, removing the interior rail and end-post decoration. Overlapping buried seats preserve that walking height. Paving is generated from continuous coplanar beds rather than independently inset at every support station; switching between piers and a full-span arch leaves the paving pattern unchanged. Flat stone junctions pave their connected footprint as one surface: the stone lattice continues through the turn and joined lanes, borders follow only exposed edges, and internal structural rectangles have no inset top bevel.
- **Stone in water:** buried foundations rise into a gently battered shaft with pointed cutwaters across the bridge. A narrow damp band follows the sampled water surface. Water contacts use the actual masonry perimeter, with quiet contact ripples in still water and footprint-sized downstream wakes in flowing water. Expanded-footing validation remains the boundary for all rendered rings; dry foundations and raised bank seats keep their existing obstruction checks. Buried seats can share their own paved approach without treating that approach as a lower road.

Development comparisons: `?bridges=staggered-raised` reproduces the uneven-bank entrance with only one end staggered; `?bridges=staggered`, `?bridges=junction`, and `?bridges=junction-wood`. These use the real editor and do not overwrite the saved island.

## Remaining improvements — 28 November 2026

Proposed priorities after full-span underpasses, water erasure beneath support tiles, smaller stone paving, and repaired L/T deck joins:

1. **Explain blocked placement visually.** Highlight the exact arch section or footing that fails, and show the missing headroom on the preview. Current feedback gives a reason but highlights the route as a whole.
2. **Support lower paths at bends and junctions.** These currently retain solid central supports. A new complete support arrangement is needed before allowing a path through them.

These are backlog proposals, not changes to the selected road/no-road rule. The existing timber pillars on uneven ground were accepted on 28 November; changing their form is no longer on the backlog. Deck/railing joins at existing bends and junctions now preserve the full width, share a common junction height across matched lanes, and remove interior railing/coping fragments. Adding lower-road clearance beneath their solid supports remains separate future work.

## Why the earlier screenshots happened

- In [the stone layout](../src/world/stoneBridge.ts), a clear site keeps evenly spaced bearings. Its fallback prioritizes fewer piers and then the sum of squared gaps. It finds physically clear positions, but does not require equal side groups or distinguish one intentional road opening from incidental small gaps.
- In [the timber layout](../src/world/bridgeSupports.ts), every support station independently tries a bent, tower, or fallback bent. Footing heights and failed probes can select different families at adjacent stations. A station that never fits is omitted. Bracing also clips independently against each face's path clearance. These rules explain how the supports can lose a shared silhouette even when they are part of one crossing.
- The next planner should compare complete span candidates: clearance and complete bearings are hard requirements; a coherent structural family, a deliberate bay pattern, and stability under edits should precede the preference for fewer supports. Foundation depths may follow actual terrain without requiring every visible frame to have identical height.

## Relevant construction precedents

- **A deliberate enlarged opening can coexist with a repeated masonry rhythm.** Historic England records nineteen bays in the listed London Bridge Station viaduct frontage, plus two larger openings for the roads beneath it. The road openings are elliptical. This is a direct precedent for treating a crossing as an intentional portal instead of nudging several supports individually. [Historic England — Railway viaduct arches, List Entry 1400290, Details](https://historicengland.org.uk/listing/the-list/list-entry/1400290).
- **Masonry arch shape and end restraint belong together.** TxDOT describes masonry arch rings, the deck above their crowns, and the spandrel walls holding fill. Its survey explains that shallow segmental arches suit lower embankments but generate greater horizontal thrust as spans lengthen and flatten, potentially requiring substantial abutments and piers. A full-span stone arch therefore needs a complete arch-and-bank composition rather than an unsupported enlarged hole. [Texas Department of Transportation — Non-truss Bridge Survey Historic Context, Masonry Arch, printed pp. 73–74 / PDF pp. 76–77](https://www.txdot.gov/content/dam/docs/division/brg/non-truss-bridge-survey-context.pdf#page=76).
- **Timber arches have a strong Japanese precedent and their own construction language.** Iwakuni City's Kintaikyo documentation distinguishes the three central timber arch spans from the two arched-girder end spans. Its structural description identifies restrained arch ends and the resulting horizontal reactions. These are not stone voussoirs painted brown: a timber adaptation should show timber ribs or assembled beams and their connections to the supporting seats. [Iwakuni City — Kintaikyo Bridge: Dimensions](https://kintaikyo.iwakuni-city.net/en/dimensions.html), [Iwakuni City — Kintaikyo Bridge: Structural Characteristics](https://kintaikyo.iwakuni-city.net/en/architech.html).
- **Timber beam bridges are a separate structural family.** Minnesota's inspection manual describes longitudinal timber beams carrying the deck. Longer beam crossings can use successive simple spans with intermediate piers; the manual separately lists truss and arch superstructures. This supports a restrained beam option for shorter clear openings without pretending the current thin stringers can span any distance. [Minnesota Department of Transportation / USDA Forest Service contributors — Advanced Timber Bridge Inspection: Field Manual for Inspection of Minnesota Timber Bridges, Primary Types of Minnesota Timber Bridges](https://dot.mn.gov/bridge/pdf/insp/timber-bridge-inspection-manual.pdf).
- **A truss provides a visible end-to-end supporting system.** FHWA describes kingpost trusses with compression diagonals, a tension bottom chord, and a central tension member supporting the floor. A queenpost extends that vocabulary with a central rectangular panel. Its Burr arch combines a multiple-kingpost truss with an arch; conventional Burr arch ends bear against abutments. These documented North American forms are structural precedents, not claims about historical Japanese garden bridges. [Federal Highway Administration — Covered Bridge Manual, Chapter 4: Types of Longitudinal Trusses](https://www.fhwa.dot.gov/publications/research/infrastructure/structures/04098/04.cfm).

## Four procedural options

Everything in this section is a proposed Niwa rule inferred from the precedents and the editing problem.

| Option | Whole-crossing rule | Stone expression | Wooden expression | Main tradeoff |
|---|---|---|---|---|
| **1. Reflow equal bays** | Enumerate a small set of support counts and solve the complete run at once. Choose a fully valid layout with a clean repeated rhythm and clear path envelope. | Repeated masonry arches and matched pier forms. | Repeated timber bents; choose a consistent bent/tower vocabulary for the run. | Least visual change, but not every underpass position admits an equal-bay solution. |
| **2. One intentional portal bay** | Reserve a clear opening around the path, then divide each remaining side into an orderly group of bays. | One clearly larger arch, with smaller repeated side arches. | One longer framed bay or timber arch between matching supporting frames. | Makes the reason for uneven widths legible, but creates a hierarchy rather than strict repetition. |
| **3. One full-span arch** | Remove all intermediate supports from that run and carry one continuous arch between bank abutments. | Continuous masonry barrel, spandrels, and substantial bank seats. | Paired timber arch ribs or an assembled-beam arch system with deck support members. | Strongest uninterrupted opening and silhouette; requires enough depth, bank restraint, and clearance near the ends. |
| **4. Timber beam or truss clear span** | Choose an end-to-end wood supporting frame instead of relocating intermediate posts. Keep the path envelope free. | No direct stone equivalent; use a masonry arch or repeated supported slabs. | Deeper longitudinal beams for a short opening, or a recognizable kingpost/queenpost/other truss family for a longer one. | Works well when the opening must stay low and rectangular, but a visible truss changes the bridge's character and can obscure garden views. |

### 1. Reflow equal bays

Start with the two bank-bearing stations and a count `n`; equal bay width is `L / n`. Test the resulting support footprints and full clearance envelope, not merely their centers. Compare entire candidates rather than sliding one failed support and leaving its neighbors untouched.

**A phase caveat:** with fixed end bearings and every bay equal, there is no separate phase freedom: `L / n` determines the layout. Shifting the interior supports together preserves repeated *interior* spacing but changes the two end bays. If that is an allowed design, call it repeated interior bays with adjusted end bays; do not present it as all bays remaining equal.

For wood, coherence concerns more than stations. One bent should not become a large tower while a similar neighboring support remains a delicate frame without a clear terrain reason. A run-level choice of frame depth, post rows, cap detail, and brace vocabulary can hold the composition together while each foot still follows its actual ground height. Different support heights can be appropriate; identical silhouettes everywhere are not a sourced structural requirement.

### 2. One intentional portal bay

Project the path's actual footprint into distance along the bridge. Include its shoulders, any required headroom, support thickness, and corner/bracing intrusion. Choose the portal around this envelope, then solve the left and right side groups independently.

If the path is centered and the banks are comparable, a balanced left/right arrangement is a useful visual preference. If the path is off-center, the portal can be off-center too. Equal-width side bays within each side group, common pier details, and a clear large-versus-small hierarchy can look intentional without bilateral symmetry. Neither the sources nor the site's geometry require every underpass to sit beneath the bridge midpoint.

If a side remainder is too short for a readable bay, absorb it into the bank abutment rather than squeezing in a tiny extra arch. Timber frames should share their member vocabulary, depth, caps, and bracing datum; the planner should adjust a whole frame or select another complete layout instead of dropping one support or changing just one face.

For stone, the larger arch must remain deep enough to read as masonry. For wood, reserve a matching pair of frames around the opening and use a deliberate longer-span member family; do not merely delete an obstructing bent while leaving the same thin beams.

### 3. One full-span arch

This is a change of bridge form. In stone, draw the complete barrel through the bridge width, spandrel faces, and abutments. In wood, use a visibly timber-specific construction: repeated ribs, assembled straight beam segments where appropriate, cross ties, and seated ends. Kintaikyo is an especially useful Japanese visual precedent, but its distinctive construction should be acknowledged as inspiration rather than reproduced casually as a universal wooden bridge rule.

The absence of middle piers does **not** guarantee an underpass fits. A path near one bank may intersect the arch where it descends toward its springing. Test the entire arch underside against the required clear volume. If it fails, raise the crossing, change the form, or refuse that candidate explicitly; flattening the arch until it is a thin curve is not a coherent visual solution.

### 4. Timber beam or truss clear span

A short clear opening can retain quiet railings and expose a deeper pair of longitudinal beams underneath. A longer opening can move the supporting depth to side trusses, leaving a more rectangular clear region below. The truss needs visible top/bottom chords, diagonals, and credible seats; decorative diagonals between railing posts are insufficient to communicate the form.

This should be a named wooden variant or a deliberate span-level transition. It should not silently appear on one bay of an otherwise identical ornamental bridge. A full covered-bridge shell is not required to explain a truss, but borrowing a covered-bridge truss does not make the resulting hybrid historically Japanese.

## Recommended exploration order

1. **Compare equal-bay reflow and the intentional portal first.** They directly address the layout defect while preserving the existing identities of wood and stone. Show the same centered and off-center paths in both options.
2. **Offer full-span arches as an explicit alternative for each material.** Masonry and timber can share the abstract “clear arch between banks” idea while retaining different silhouettes and member construction. Test a low-bank crossing and a taller ravine so the clearance limitation is visible.
3. **Keep timber beam/truss as a separate design choice.** A quiet deeper beam is the least intrusive wood alternative; a truss is useful when the user wants a more structural or infrastructural character.

The shared system should choose **support stations and clearance envelopes** before the material-specific mesh. Material determines what spans and forms are visually plausible; it should not force both materials to use the same members. Candidate scoring can prefer rhythm, stable stations, fewer special cases, and a consistent family, but its priorities are product decisions rather than engineering facts.

For a useful comparison, hold banks, deck width, camera, path width, and path location constant; vary only the support layout/form. Include “no valid candidate” rather than hiding collisions. A valid layout should never depend on silently omitting a required support, and a formally symmetric layout that blocks the path is still invalid.
