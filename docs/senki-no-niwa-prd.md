# Senki no Niwa (戦記の庭): PRD

**The Garden of War Chronicles.** A Sengoku-era sandbox × strategy roguelite on a living pixel-art diorama.

- Status: draft v1, written 2026-11-20 at the end of the brainstorm in the Niwa repo
- Engine baseline: Niwa (Three.js + TypeScript), copied at a pinned tag (see §16)
- This document is the product spec and milestone plan for the new project. Like Niwa's `docs/DESIGN.md`, it should be kept current as decisions change.

---

## 1. Pitch

You are a low-born commander in Sengoku Japan, rising from a captain of a few hundred men to a lord who can unite the realm. Every battle is fought on a small floating island that looks like a garden diorama. Before the enemy arrives you **read the land and reshape it**: dig moats, raise ramparts, dam a river, plant a wood to hide your cavalry, stake out palisades. Then you deploy your bands, spring your prepared tricks, and command the battle in real time, by day, re-planning at night.

You are almost always outnumbered. You can't kill 10,000 men with 5,000, but you **can make 10,000 men run.**

### Pillars
1. **The terrain is the move.** Shaping the land is the main strategic act, not decoration. Every change is a bet, never a guaranteed solution.
2. **Break them, don't grind them.** Morale decides battles. Floods, ambushes, fire, flanks and a fallen commander beat raw numbers.
3. **The rise.** A run is the story of one commander and their comrades growing from nothing (the Sengoku idea of *gekokujō*). Losses are permanent and they matter.
4. **Readable, fair, hard.** The enemy behaves consistently and shows what it intends. Defeat teaches you something. Nothing feels random or cheap.
5. **A living diorama.** Niwa's look and its systems (water, seasons, weather, day and night) carry over and become strategic factors.

### Inspirations (mechanics only, nothing copied)
- *Kingdom* (the anime/manga): terrain-driven battles, generals with instinct vs intellect, a commander rising with their comrades, battles narrated as they unfold.
- Roguelites (route maps, reward drafts, meta-progression) and soulslikes (boss patterns and tells, checkpoints, recovering what you lost).
- Sand tables (沙盤): the commander's terrain model. The diorama look *is* the planning table.
- Real Sengoku battles: Okehazama, Nagashino, Takamatsu, Kawagoe, Sekigahara and others (§11).

---

## 2. Setting

- **Sengoku Japan, about 1540–1600.** The history is public domain. The art direction Niwa already has (ishigaki, tanada, lacquered bridges, lanterns) fits it directly.
- Real clans and battles are used as scenario sources. Fictional clans and commanders are allowed in runs.
- **Tone:** dignified and grounded rather than gory. Harsh acts (executions, burning) exist as mechanics with consequences (§9). They are shown with restraint.

---

## 3. Player role

- **A rising commander who is also their own strategist** (modelled on Toyotomi Hideyoshi's rise from sandal bearer to unifier).
- You plan the earthworks, deploy the generals and send orders. Your **comrades** (named retainers) lead the bands and carry out your orders with their own personalities.
- You give orders from your **honjin** (command camp). Where you place it matters for vision and command delay (§6.4).

---

## 4. Structure overview

```
RUN (roguelite, 2–4 h)
 └─ Act I → Act II → Act III        (branching route map per act, boss at the end of each)
     └─ Nodes: battle · village · temple · merchant · shinobi · event
         └─ BATTLE (10–20 min, 1–3 in-game days)
             Briefing → Scouting → Preparation → Deployment
               → Day 1 battle → Night 1 → Day 2 battle → … → Aftermath
```

- **The run is the core mode** (§12). A **Chronicle (story) mode** that follows the historical path with checkpoints comes later.
- **Scenario editor:** the Niwa sandbox, kept as the tool for building (and later sharing) battles.

---

## 5. The battle

### 5.1 Phases
1. **Briefing.** Objective, both armies, labour budget, the enemy's **arrival window** (day N ± uncertainty), the possible approach routes, and a weather forecast (which may be wrong).
2. **Scouting (optional).** Spend men and days to narrow the arrival window, reveal which route the enemy takes and what its army is made of, or firm up the forecast.
3. **Preparation.** Terrain edits and fortifications go into a **costed build queue** (§7). Days pass, and works get built in priority order. If the enemy arrives early, unfinished works stay half built.
4. **Deployment.** Place bands in your deployment zone. Set **triggers** (break the dam, burn the bridge, light the fire, spring the ambush). Give each commander an opening order.
5. **Battle days.** Real time with **tactical pause** and slow motion (§6). Terrain is **locked**, except for prepared triggers and slow engineer work.
6. **Nights.** A limited re-plan (§5.5).
7. **Aftermath.** Battle report, casualty and morale timeline, replay, grade, what to do with prisoners (§9), and how you did compared with history.

### 5.2 Win rule: the enemy army breaks
One rule underlies everything, with several ways to reach it:

| Route | Effect | Grade |
|---|---|---|
| **Take the enemy honjin** | The whole army routs at once | Decisive |
| **Kill the enemy commander** | Huge morale shock; most bands rout | Decisive |
| **Rout every band** | Cohesion collapses band by band | Costly |

- Each **band** has **morale**. The **army** has **cohesion**: once enough bands break, the rest follow.
- Big morale hits: floods, ambushes, fire, flanking, fire from high ground, arquebus volleys, a commander falling, seeing neighbouring bands rout. Steady frontal fighting barely moves morale.
- **Pursuit** after a rout: fleeing troops can be cut down (more kills, toward Terror) or allowed to surrender (prisoners, toward Mercy). Historically most casualties happened during the chase.

### 5.3 Lose conditions
Your commander dies, your honjin falls, your army's cohesion collapses, or (when attacking) you run out of days or supply.

### 5.4 Objective types (chosen per scenario)

| Type | Win | Historical model |
|---|---|---|
| Field battle | Enemy army breaks | Anegawa, a sector of Sekigahara |
| Decapitation | Kill the enemy commander before he escapes | Okehazama |
| Hold | Keep the castle until relief arrives on day N | Nagashino castle |
| Siege | Take the castle: assault, starve or flood it | Takamatsu |
| Rearguard | Get your lord off the map alive | Kanegasaki retreat |
| Ambush / intercept | Stop a column before it reaches its goal | Kawanakajima |

Hold, Rearguard and Siege replace the primary goal, but the morale rule still runs underneath.

**Secondary objectives** (optional; they feed the run): protect the village and rice fields, keep casualties under X%, finish before day N, capture a named general alive.

### 5.5 Day and night
- A battle lasts **1–3 in-game days** and uses Niwa's day/night clock. Battles are fought by day.
- **At night:** move bands only a short distance and only within ground you hold; do small works with tired men (a ditch, a palisade, a gate repair); rest (morale and fatigue recover, the wounded are treated); hold a **war council** (comrades give advice, which is where the commentary lives); scout; or launch a **night raid** (yo-uchi) as a high-risk option, like Kawagoe in 1545.
- **The enemy re-plans at night too.** This is when its general reacts to what you did on day 1.
- Movement limits, fatigue and a small labour budget keep the night a **correction, not a do-over.**

---

## 6. Armies

### 6.1 Representation
- **The simulation works on bands, the renderer draws figures.** A band is ~500 men and tracks strength, morale, discipline, fatigue, experience and formation.
- **Fixed ratio for the whole game: 1 figure ≈ 25 men.** 10K is ~400 figures and 5K is ~200. Never change this ratio between scenarios, so strength can always be judged at a glance.
- Figures fill formation slots, jostle a little, and **drop out as casualties come in.** There is no per-figure combat.
- A band's **footprint scales with its men.**
- Every band carries **nobori banners** with its clan crest (generated) and has a **mounted commander figure**. Clicking the banner selects the band. The banner falls when the band routs.
- **Battles too big for the scale** (Sekigahara at ~160K) are played as **one sector**, with the rest of the battle shown as off-map events ("Kobayakawa has turned!"). The scale never changes.

### 6.2 Band types

| Type | Strong | Weak |
|---|---|---|
| Yari ashigaru (spears) | Holding chokepoints, stopping cavalry | Slow; lose morale under fire |
| Yumi (archers) | Shooting over walls and from high ground | Weak in melee |
| Teppō (arquebus) | Heavy damage and morale shock | **Useless in rain**; slow reload |
| Kiba (mounted samurai) | Speed, charges, flanking, pursuit | Mud, forest, stairs, spear walls |
| Engineers | Building and breaking during battle; filling moats | Hardly fight |
| Shinobi | Scouting, sabotage, setting fires | Tiny numbers |

**Stats, shown as 1–5 pips rather than raw numbers:** Men, Morale, Discipline (keeps formation, resists rout), Speed, and one combat rating: **Shock** (melee bands) or **Range** (archers and arquebus). **Fatigue** and **Experience** are states, not stats. Each type has a **terrain profile** (movement cost and combat modifiers per surface, slope and wetness).

### 6.3 Commanders (comrades)
- Traits: *Inspiring* (morale aura), *Fierce* (charge bonus, may charge without orders), *Steady* (their band won't rout), *Cunning* (better ambushes, harder to spot), *Swift*, *Engineer*.
- **Instinct vs intellect.** An instinct commander acts on their own initiative when the battle shifts. An intellect commander keeps to their last order. Both are right or wrong depending on the moment, and this interacts with command delay.
- Comrades gain experience, form bonds and **can die for good.**

### 6.4 Command
- **Real time, with tactical pause and slow motion.**
- **Command delay:** orders travel from the honjin by runner, flag, drum or conch (horagai). A band far away or out of sight of the honjin acts on its orders late. Placing the honjin (high ground, line of sight) is part of the plan.
- **Triggers set during preparation fire instantly** when ordered. Planning ahead beats clicking fast.
- Orders: move, hold, attack, charge, change formation, withdraw, pursue or accept surrender, fire a trigger.

---

## 7. Terrain as strategy

### 7.1 How Niwa's systems become strategy

| System | Strategic meaning |
|---|---|
| Plateau levels −2…4 | High ground: range, charge momentum, vision |
| Cliffs (2+ levels) | Impassable; natural walls and chokepoints |
| Stairs, bridges | Chokepoints; bridges can be burnt |
| Paths | March speed, supply lines |
| Water (hydro solve) | Crossing penalties; **damming and flooding** (Takamatsu, 1582) |
| Rice paddies | Supply (food), but mud for cavalry |
| Trees and woods | Concealment, ambush, fuel for fire, wood |
| Ecology (moisture, exposure) | Damp ground becomes mud; dry exposed ground spreads fire |
| Rain, snow, wind | Rain spoils fire and arquebus; wind carries fire and arrows |
| Winter, frozen ponds | Ice crossings open surprise routes |
| Snow map | Footprints reveal troop movements |
| Day/night, light pools | Night raids; lit lanterns give positions away |
| Island rim | Fighting with your back to the edge; a rout means falling off |
| Mist from falls | Concealment |
| Height ray tracing (`reflectMap` idea) | Line of sight and fog of war |
| Ecology "wear" | Armies wear their own dirt roads into the grass |

### 7.2 Balance rule: a bet, not a solution
Freely building terrain would be overpowered. Three things keep it a gamble:

**Cost.** Building spends what you also need to fight.
- **Your soldiers do the labour.** Men digging are not resting, drilling or scouting, and they arrive at the battle tired.
- **Earth is conserved (cut and fill).** Digging a moat gives you the soil for a rampart. Raising a hill means lowering ground somewhere else.
- **Soil types:** soft ×1, wet ×1.5, rocky ×3, bedrock can't be dug.
- **Materials come from the map:** wood from felling trees (which removes your own cover), stone from rocky ground.
- **Diminishing returns per site:** 500 men on one tile don't work 10× faster than 50.
- **A deadline with uncertainty:** the enemy arrives on day N ± a few days.

**Uncertainty.**
- Several possible approach routes. Fortify the wrong one and the work is wasted.
- Scouting costs men and days. Height-based fog of war makes watchtowers worth building.
- The weather forecast can be wrong.

**Counterplay.**
- The enemy AI reads your terrain and looks for the weak point: ladders over low walls, engineers filling moats, fire arrows against wooden towers, flanking detachments.
- **Physics cuts both ways.** A flood hits whoever is downstream, including you. Walls block your own counter-charges. A single-stair fortress becomes a trap once surrounded.
- **Morale in a siege:** troops behind walls slowly lose heart (food, isolation), so turtling alone loses.

**Plus:**
- **Generated or authored landscapes, never an empty island.** You *adapt* a river, ridge, forest and villages that are already there.
- **Build zones:** you can only build near ground you hold.
- **Terrain locks when battle starts**, except triggers and slow engineer work.
- **Objectives push you out of the castle:** take the enemy honjin, protect villages, beat the reinforcement timer.

### 7.3 Labour and time engine
- **One currency (man-days), two materials (wood, stone), one clock.**
- Each action has a cost formula: earthworks = volume moved × soil factor; palisades per edge; walls per tile per level; towers, gates and the honjin at fixed costs.
- **Fatigue:** men who dig all week fight worse on the day.
- **Prioritised queue, simulated day by day.** Works are partly built at any point (shown as scaffolding stages). Whatever isn't done when the enemy arrives stays unfinished.
- **UI:** while painting, a ghost shows cost and finish day. A **timeline strip** shows the days until the enemy's arrival window, filled with your queue.
- Numbers start from approximate historical digging rates and are tuned in playtesting. The player mostly sees **days**, not formulas.

### 7.4 Fortifications and triggers (build catalogue)
- Palisade (saku), bamboo shield wall (takegaki), earthen rampart (dorui), dry moat (karabori), wet moat (mizubori), stone wall (ishigaki), gate (mon, with HP), watchtower (yagura), honjin (maku curtains), dam (seki), fire pits and brush piles. A castle keep (tenshu) comes later as an unlock.
- **Triggers** link a prepared action to a structure: break the dam, burn the bridge, light the fire, spring the ambush.
- Unlocks follow history over a run: palisades and earth forts first, then the arquebus (it reached Japan in 1543), then ishigaki, then the tenshu.

---

## 8. AI

### 8.1 Target: readable, not genius
Players quit when the AI **looks** stupid (walks into the same killzone, ignores a flood, stands still), not when it isn't brilliant. The goal is AI that clearly **reacts** and **shows what it intends**.

### 8.2 Shared analysis maps
The AI never needs to know what a "moat" is. Terrain, buildings, weather and reputation all write into a few grid maps, and the AI decides only from those:

| Map | Written by |
|---|---|
| **Movement cost** (per band type) | Levels, cliffs, water depth, mud, walls, bridges, forest |
| **Danger** | Tower and arquebus coverage, enemy-held high ground, known traps, the player's Cunning reputation |
| **Vision / cover** | Height line of sight, forest, mist, night |
| **Control** | Who holds what; supply routes |

On a 48–96 tile grid these are cheap, and they update locally after edits (Niwa's local-refresh approach). The same maps drive the **player overlays** (§14).

### 8.3 Three layers
1. **General (strategy).** Picks a plan every so often: frontal assault, flank by route B, siege and starve, feint plus the real attack, or retreat. Scores routes by length × danger × cost, weighted by personality. **Knows only what its scouts have seen.** Re-plans at night and when new information arrives.
2. **Commanders (operations).** Carry out their part of the plan with a role and formation (engineers fill the moat, ashigaru carry ladders, arquebusiers hold back in rain, cavalry wait for open ground). Utility scoring.
3. **Bands (tactics).** Steering, keeping formation, combat resolution, morale. A band that breaks and runs when flanked looks intelligent for free.

### 8.4 Looking smart
- **Show intent:** dust clouds over marching columns, signal flags, drums, a short commentary feed ("Their cavalry is swinging east toward the ford…").
- **Scripted opening, then reactions:** historical scenarios give the AI its real opening plan (at Okehazama, Imagawa marches by the road and rests in the gorge). The reactive layers take over once the player disrupts it.
- **Boss generals** (§12.3) have distinct patterns, tells and phases.

### 8.5 Test harness
A **deterministic, headless simulation** (fixed timestep, seeded RNG) that can run AI-vs-AI battles in bulk overnight to find degenerate behaviour. Determinism also gives **replays** for free.

---

## 9. Reputation: how you win shapes your path

Two axes, with costs at both ends:

| Axis | One end | Other end |
|---|---|---|
| **Mercy ↔ Terror** (仁 / 鬼) | Spare, ransom, release | Pursue, execute, burn |
| **Honour ↔ Cunning** | Open battle, fair fights, duels | Floods, fire, night raids, ambushes |

| Pole | Benefit | Cost |
|---|---|---|
| Merciful | Routed bands may **surrender and join you**; villages give more labour and intel | Recruits start with low loyalty and may waver or defect; enemies fear you less |
| Terrible | Enemies start the next battle with **lower morale**; some waverers defect out of fear | Enemies stop surrendering and **fight to the death**; villages flee (less labour); honourable comrades may leave |
| Honourable | Allies more likely to join; duel challenges (morale swings) | Enemies don't fear your tricks |
| Cunning | Tricks hit harder | **Enemy generals adapt:** they scout more, avoid forests and stay off river lines |

**Where it moves:**
1. **During battle:** when an enemy band breaks, choose *Pursue* or *Accept surrender*. Surrender only happens if they're broken **and** your nearby band's morale is high.
2. **After battle:** what to do with prisoners: recruit, ransom, release, or execute (including the head-viewing ceremony, *kubi-jikken*, for named commanders).
3. **How you won:** flood or fire victories push toward Cunning; decisive open charges toward Honour.

**Readability:** meters with clear thresholds (for example *"Benevolent: surrendered bands join at 50% loyalty"*). Reputation also **filters reward drafts**.

---

## 10. Progression within a run

- **Rank ladder:** kumigashira → samurai-taishō → busho → daimyo. Each rank unlocks more labour, more bands and bigger battles. The scale of the game grows with the story.
- **Comrades:** named retainers who join through battles and events, gain traits and bonds, and **die permanently**.
- **Veteran bands:** survivors improve, so heavy losses carry into the next battle.
- **Banners:** a routed band drops its banner and its veteran experience on the field. Retake that ground in the same battle to recover them, or lose them for good.
- **Reputation** (§9).
- **Historical unlocks** (§7.4).

---

## 11. Content: historical battles as scenarios

### 11.1 Why
- Hand-made maps balance far better than generated ones, and each brings its story and objective.
- **Niwa's sandbox is the level editor**, so the existing tools author every scenario.
- It's a marketing hook: *"Fight Sengoku's great battles on a living diorama."*

### 11.2 Candidate pool
Kawagoe night battle (1545), Itsukushima (1555, an actual island), Okehazama (1560), 4th Kawanakajima (1561), Kanegasaki retreat (1570), Anegawa (1570), Mikatagahara (1572), Nagashino (1575), Tedorigawa (1577), Takamatsu siege (1582), Yamazaki (1582), Shizugatake (1583), Komaki–Nagakute (1584), Odawara and the "one-night castle" (1590), Sekigahara (1600, as sectors), Osaka (1614–15).

### 11.3 Rules for adapting them
- **Dioramas, not surveys.** Keep what made the battle that battle (the gorge, the river, the castle on the hill), compressed onto an island.
- **Variation per run** (§12): weather, the enemy general's personality, the approach route and force composition are rolled, so a known battle is never quite the same. This answers the "known solution" problem.
- **What-if variants:** the losing side, the reverse matchup, different weather.
- **Procedural generation is deferred.** A later skirmish generator could build maps from templates (river valley, mountain pass, coastal plain, castle town). Until then, procedural work is only dressing (tree scatter, rocks, grass), which Niwa already does.

### 11.4 Scenario format v1 (versioned JSON)
- **Land:** size, levels, surfaces, water hints, bridges, fences, objects (Niwa's save is the starting point)
- **Soil layer** and **editability mask** (diggable, rock, bedrock, sacred / no-build)
- **Zones:** deployment zones for each side, build zones, the enemy honjin
- **Routes:** possible enemy approaches with weights
- **Forces:** bands, commanders, traits, the arrival window
- **Objectives:** primary and secondary
- **Weather schedule and season**
- **AI script:** the scripted opening plan, boss phases
- **Run hooks:** which parts can be varied, and how

---

## 12. The run (roguelite core)

### 12.1 Shape
- **Start:** choose a clan (starting perks) and your commander: a band of ~500 men and 1–2 comrades.
- **Act I, provincial war:** small battles; rise from captain to commander.
- **Act II, the rival daimyo:** bigger armies, sieges, a boss general.
- **Act III, unification:** a large battle played by sectors, against the final boss.
- **Node types:** battle, village (recruit, labour), temple (rest, heal comrades), merchant (arquebus, materials), shinobi (intel on the next battle), event (a betrayal offer, a marriage alliance, an omen).
- **The run ends** if your commander dies or your army is destroyed.
- **Targets:** 10–20 min per battle, 2–4 h per run.

### 12.2 Roguelike elements
- Branching route map per act.
- **Reward draft** after a battle: pick 1 of 3 (a comrade, a technique such as hidden fire pits, a faster dam or floating bridges, or a band upgrade). Runs develop an identity: "flood specialist", "arquebus wall", "cavalry raider".
- **Omens** on the map (bad omen: rain on day 1; good omen: a waverer may defect).
- **Meta-progression between runs:** unlock clans, comrades, techniques and scenario variants, and add entries to the **Chronicle** of legendary deeds.

### 12.3 Soulslike elements
- **Hard but fair:** consistent, readable enemy behaviour, so each defeat teaches something.
- **Boss generals:** legendary commanders (a Takeda-style cavalry master, an Uesugi-style war god) with distinct patterns, **tells** (war drums, shifting banners: "his cavalry is forming up") and **phases** (wounded, he goes berserk).
- **The night camp is the bonfire:** you recover, the enemy recovers and re-plans. In a run, retries from a night camp are limited. In Chronicle mode they're free.
- **Banner recovery** (§10) works like recovering what you lost on death.
- **Fatigue ≈ stamina, discipline ≈ poise.**
- **Minimal hand-holding:** the land gives hints (scouting turns up clues; a village elder mentions the old flood line).

---

## 13. Map size and scale

- **Size is set per scenario,** not global: 48 (a tight pass defence), **64 (standard)**, 96 (a large field battle).
- Going from 48 to 64 is 1.78× the area. Whole-island work (first build, season changes, hydro fine grid ~148K → ~263K samples, grass, snow, reflections) scales with it. **Edits don't, thanks to local refresh.** The path image goes from 1536² to 2048² (96 → 3072², fine; ~128 hits 4096 texture limits on some GPUs).
- **You can't see the whole battlefield at once.** At 1× pixel scale a 64-tile island is ~2,900 px wide, and the integer pixel zoom can't go below 1×. So a **minimap and a stylised tactical overview** (a 2D "war map" drawn like a commander's sketch, separate from the pixel render) are **required**.
- Gameplay cost of bigger maps: longer marches, more to fortify, more authoring work. Tune labour budgets and battle length per size.

---

## 14. UI (full rework, flagged)

Niwa's UI was built for a cozy builder. Senki needs a new UI shell:
- **Phase-aware UI:** briefing → scouting → preparation → deployment → battle → night → aftermath, each with its own tools.
- **Run UI:** route map, nodes, reward drafts, reputation meters, comrade roster, Chronicle.
- **Preparation:** labour budget, **days-until-arrival timeline**, cost and finish-day ghosts while building, the build queue.
- **Overlays:** movement cost per band type ("where can cavalry go"), vision ("what does my tower see"), danger, control. They come from the AI maps (§8.2).
- **Battle:** band roster, order bar (move, hold, charge, formation, withdraw, pursue or accept surrender, fire a trigger), tactical pause and speed, command delay shown on each order.
- **Minimap and tactical overview** (§13).
- **Commentary and battle-report feed.**
- **Scenario briefing** with objectives, forces, routes and forecast.
- Go through Niwa's panels (sky card, Build menu, dock) and decide what stays, changes or goes. DialKit tuning stays for development.

## 15. Audio
Out of scope for Niwa, **essential here**: taiko drums, conch shells, arquebus volleys, cavalry, the battle din rising and falling with morale, banners in the wind, rain. Web Audio, with buses for music, ambience, battle and UI.

---

## 16. Technology and the Niwa baseline

### 16.1 Stack
- **Three.js + TypeScript + Vite,** as in Niwa. Godot was considered and declined for now. If reconsidered, the gate is a 1–2 week **look spike** (port the render pipeline and the terrain mesh, compare screenshots).
- **Desktop and Steam later** via Tauri + steamworks.js. Web builds stay for playtests (itch.io, links for testers).

### 16.2 Relationship to Niwa
- **Niwa stays a standalone cozy game.** It is not turned into a library and not changed for this project.
- **Before the copy:** finish Niwa's tree and plant refinement, then tag a release (for example `niwa-v1.0`). Things to consider during the tree work that help Senki: dense forests that perform well, Sengoku species (sugi cedar, **bamboo groves**), models that could later take felled or burnt states.
- **Copy, strip, then adapt.** Clone Niwa at the tag (keep its git history), strip what isn't needed with the game still running after every step, then adapt in place.

### 16.3 Known state of Niwa's code (at the time of writing)
- The grid size is one constant, `N = 48` (`src/world/world.ts`), with fine grids derived from it (`HN`, `GN`). `STREAM_MAX = 48` in `hydro.ts` and the old-save centring code assume it too.
- `world.ts` and `hydro.ts` hold the data and the water solve, but `world.ts` imports `hash3` from `render/shared.ts`, which imports Three.js. `world/objects.ts` mixes object data with mesh building. **The simulation isn't headless yet.**
- `Math.random` appears ~30 times across 7 files (including `newSeed` in `objects.ts`). Some of that is visual only and can stay; anything the simulation touches must be seeded.
- One frame loop in `main.ts` drives everything; there's no fixed-timestep simulation clock.
- `hydro.settle` jumps straight to the settled state. There's no water that changes over time (needed for floods).
- No test setup. `src/prototype/` exists as a home for prototypes.

### 16.4 Keep / adapt / strip

| Keep | Adapt | Strip |
|---|---|---|
| Terrain levels and cliffs, local refresh, paths and stairs, bridges, paddies, seasons, weather and wind, day/night, snow, ecology, render pipeline (Calm look), trees, DialKit (dev) | Water (floods over time), fences (→ palisades), buildings (→ military), save (→ scenario format), tools (→ costed build queue), UI (→ rework) | `waterLife` (koi, petals, lily pads), garden decor (tsukubai, shishi-odoshi, stepping stones, karesansui), build-menu thumbnails, starter scene, shrine studies, old prototypes |

---

## 17. Milestones

Each milestone ends with the game running. "Done" is what makes the milestone complete.

### Pre-M0 (in the Niwa repo)
- Refine the tree and plant models (§16.2), then tag the Niwa release.

### M0a: Copy and strip
- Clone Niwa at the tag into the new project; rename it.
- Remove everything in the Strip column (§16.4), checking it still runs after each removal.
- **Done:** it builds and runs, it looks like Niwa without the garden extras, and typecheck passes.

### M0b: Foundations (in place)
- **Behaviour tests first** (Vitest): terrain heights, the hydro solve, local refresh. They pin down current behaviour before refactoring.
- **Size per world** (scenario property); profile 64×64.
- **Simulation/render split:** move hashing and noise out of `render/shared`; split `Objects` into data and meshes; the simulation runs in Node with no Three.js.
- **Fixed-timestep simulation clock,** with the renderer interpolating.
- **Seeded RNG** everywhere the simulation touches.
- **Headless runner:** load a scenario and step the simulation.
- **Scenario format v1** (§11.4).
- **Done:** a scenario loads both headless and rendered; tests pass; 64×64 performance measured.

### P1: Grey-box battle prototype (`src/prototype/`)
Grey blobs as bands, a flat map with a single hill and a single river, crude morale and cohesion, command delay, tactical pause, a simple AI. **One to two weeks.**
- **Done:** we can answer *"Is breaking an outnumbering army with terrain fun?"*, and we know which engine features matter most. **Re-prioritise M1–M5 based on what we learn.**

### M4-lite: Analysis maps (moved early: the AI and overlays depend on them)
- Movement cost per band type; rules for crossing levels (soft one-level slope passable but slow, two levels or more impassable, stairs and ramps fast).
- Pathfinding: A* and flow fields on a half-tile grid.
- Line of sight and fog of war (raycast over the height map).
- Danger and control maps.
- Player overlays during preparation.
- **Done:** overlays show where cavalry can go and what a tower sees, and they update locally after edits.

### M1: Terrain for war
- Soil layer; editability mask and build zones; cut-and-fill accounting.
- Wetness that changes over time (rain, paddies, moisture → mud).
- **Floods over time:** a dam break spreads over seconds (a flood-fill front between settled states, not full fluid simulation).
- **Fire:** fuel map (trees, dry grass, wooden structures), spread by wind, stopped by rain and moisture; burns bridges and palisades.
- Damage states (HP, burnt, broken, breached).
- **Done:** breaking a dam floods a valley visibly and the AI maps update; a fire spreads with the wind and rain puts it out.

### M2: Fortifications and triggers
- The build catalogue (§7.4) with military model styles (reusing Niwa's lacquer, timber and stone generators).
- The trigger system.
- **Done:** every catalogue item can be built, damaged and destroyed; triggers can be set and fired.

### M3: Labour and time engine
- Costed build queue (man-days, wood and stone, diminishing returns, fatigue), days passing during preparation, partly built states, the arrival window and scouting.
- **Done:** a full preparation phase plays out against a deadline, with cost and finish-day ghosts and the timeline strip.

### M5: Army display
- Band data model, instanced figures (1 figure ≈ 25 men), formation slots, nobori with generated crests, commander figures, marching columns, the deployment tool.
- **Done:** two armies of 10K and 5K deploy and march across a scenario at 60 fps.

### M6: Battle engine
- Combat resolution, morale and cohesion, command delay, triggers in battle, surrender and pursuit, day/night cycle with re-planning, the three AI layers, boss generals, the commentary feed.
- **Done:** one historical scenario (Okehazama is the suggested first) can be played from briefing to aftermath, won and lost.

### In parallel (once M0b exists)
- **Run layer:** route map, nodes, events, reward drafts, reputation, rank, comrades, meta-progression, Chronicle.
- **UI shell rework** (§14), including the minimap and tactical overview.
- **Audio** (§15).
- **AI-vs-AI harness** (§8.5).

### First playable target
**Act I of a run:** 3–4 battles from historical scenarios with variation, villages and events between them, reputation and comrades working, one boss general.

---

## 18. Risks and open questions

| Risk / question | Note |
|---|---|
| The battle isn't fun | P1 exists to test this early. Don't build all of M1–M5 first |
| The AI looks stupid | Readability first (§8.4); shared maps; scripted openings; the AI-vs-AI harness |
| Terrain is overpowered | Cost + uncertainty + counterplay (§7.2); tune in P1 and M3 |
| Battles run too long | Target 10–20 min; tune days per battle, map size and march speed |
| Command delay feels bad | Prototype in P1 before committing to the final rules |
| Map size | 64 as the default is an assumption; confirm by profiling in M0b |
| 1 figure = 25 men | Confirm visually in M5 against the 32 px tile |
| Night re-plan too strong | Movement limits, fatigue, small labour budget |
| Portraying real people and atrocities | Restrained tone (§2); consequences are mechanical, not graphic |
| Name collisions | No game titled Senki no Niwa / 戦記の庭 found in Steam and itch.io searches; still needs a trademark and domain check. "Senki" is common in anime titles (*Youjo Senki*, *Eiyu\*Senki*) |
| Subtitle | Working title: *Senki no Niwa: A Sengoku War Diorama* |

## 19. Out of scope (for now)
Multiplayer (including the rival-strategists idea), province map campaign (Total War-like), procedural skirmish generator, consoles, naval battles, mobile and touch.

---

## 20. Glossary

| Term | Meaning |
|---|---|
| Honjin (本陣) | Command camp; the army's head |
| Gunshi (軍師) | Strategist |
| Gekokujō (下克上) | "The low overthrowing the high"; rising from below |
| Ashigaru (足軽) | Foot soldiers |
| Yari / yumi / teppō | Spear / bow / arquebus |
| Kiba (騎馬) | Mounted troops |
| Shinobi (忍) | Scouts, saboteurs |
| Nobori (幟) | Tall banner flags |
| Sashimono (指物) | Back banners worn by soldiers |
| Saihai (采配) | The commander's signal baton |
| Horagai (法螺貝) | Conch shell trumpet for signals |
| Yo-uchi (夜討ち) | Night raid |
| Saku (柵) | Palisade |
| Takegaki (竹垣) | Bamboo fence or shield wall |
| Dorui (土塁) | Earthen rampart |
| Karabori / mizubori (空堀 / 水堀) | Dry moat / wet moat |
| Ishigaki (石垣) | Dry-stone wall |
| Yagura (櫓) | Watchtower |
| Mon (門) | Gate |
| Tenshu (天守) | Castle keep |
| Seki (堰) | Dam or weir |
| Maku (幕) | Curtains around the honjin |
| Nawabari (縄張り) | Castle layout, staked with ropes; also "territory" |
| Fushin (普請) | Construction works, especially earthworks |
| Kubi-jikken (首実検) | Head-viewing ceremony after a battle |
| Kumigashira → samurai-taishō → busho → daimyo | Rank ladder used in a run |
| Tanada (棚田) | Rice terraces |
