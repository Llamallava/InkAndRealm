# Map Asset Guide

This file defines how art assets for Ink & Realm are designed, built, reviewed and registered. Read all of it before you create or change any asset. The owner has already made the decisions here. Follow them, and don't ask the owner to re-explain anything this file covers. If something is not covered, ask. Don't guess.

Sections 3–8 and 11 say how the art must look. Sections 1, 2, 9, 10 and 12 say how assets are stored, loaded and frozen, and they match the code as of 2026-12-07. If the code and this guide ever disagree, the code wins: tell the owner and propose a fix to this guide.

Adding an asset **may change code** when it has to (for example a new kind of asset the engine can't draw yet). Owner rules for code changes still apply: never delete existing feature code, and don't start performance work unless the owner asks (section 8).

---

## 1. Workflow (every session)

The owner asks for 1–3 assets per session and approves each one before it enters the app. All commands run from `tools/assets/`. The first time on a machine, run `npm install` there. It installs `@resvg/resvg-js`, the SVG rasterizer; nothing else is needed.

1. **Read first.** Read this guide and the **Decisions Log** (section 13). Run `node cli.mjs list` to see every asset version and its status. If any approved assets exist in the same or a nearby type, review 2–3 of them so the new one matches. The v0 placeholders are **not** style references (section 9.4).
2. **Start the asset:** `npm run new -- <type> <style> [variant]`, for example `npm run new -- mountain tall-peak`. This creates the next version folder as a `draft`. If the type is new, it also creates `type.json`; edit it (section 9.2). If an earlier real version exists, the new version starts as a copy of it.
3. **Build** the SVGs and fill in `asset.json` (sections 9.3 and 9.5). Draw them from code in `tools/assets/art/generate.mjs`, not by hand: every approved asset lives there as a drawing function, and `npm run art -- <asset>` writes its files into the asset's newest version folder. The script only writes to a draft and refuses an approved version. For a new asset, add a drawing function and register it in the script's `ASSETS` table. To revise an approved one, run `npm run new` first, then change its function. `--out <dir>` writes a throwaway copy for experiments, such as comparing options side by side. **Draw in the house style, ink and wash, by following the recipe in section 5a** and using the brush kit in `tools/assets/art/ink.mjs`. Start from the reference function closest to the new asset (`oakInk`, `cottageInk` or `plainsInk` in `generate.mjs`) rather than from a blank page.
4. **Render and look at it yourself before showing it:** `npm run review -- <type>/<style>/<variant>/v<N>`. Add `--compare <key>` (repeatable) to put other assets beside it. The sheet is written to `tools/assets/out/<key>_review.png`. Open it (the Read tool shows images), then fix anything that's off: perspective, light direction, scale, blurry or muddy detail, values in the grayscale panel. The sheet contains everything the owner needs:
   - each LOD at the on-screen size where the app uses it, and all LODs side by side at one size
   - (panel 1b) the closest zoom on a 2× screen, from the app's own bitmaps: the most detailed level beside the next one, so you can see that the close-up level is sharp and adds real detail
   - natural size next to a 1.8 m person, a meter ruler and the comparison assets
   - the app's real land textures, snow, and the plain map background
   - shadow layer on and off
   - rotated 0/90/180/270° and mirrored, about the anchor
   - the app's exact Parchment filter and background, plus a pure grayscale value check

   Ground textures (kind `texture`, section 9.6) get a different sheet from the same command: 3 × 3 tiles with the seams marked and unmarked, the texture at 64, 8, 1 and 0.1 px per meter, land polygons beside the other land textures, objects standing on it at natural size, and Parchment and grayscale panels. The sheet can't show generator output (section 10). An asset with a generator must also be checked in the running app.
5. **Present the review sheet** PNG to the owner (give its full path) and **iterate** until they approve it. To try a draft inside the running app, run `npm run build:drafts`, then start the app (section 12). Run `npm run build` again before anything is committed, so drafts don't ship.
6. **After approval:**
   - `npm run approve -- <type>/<style>/<variant>/v<N>` marks the version `approved`, freezes its files in `approved.lock.json` and rebuilds `registry.json`.
   - `npm run check` must print `assets OK`.
   - Add any new rule the owner set to the Decisions Log.

Never approve an asset the owner hasn't approved. Never edit an approved version: `npm run check` fails if one changes. Make a new version with `npm run new` instead (section 10).

---

## 2. Terminology (the owner's words, and what they are in the code)

| Owner's word | Meaning | In the code |
|---|---|---|
| **Asset type** | What an object *is*: tree, house, mountain, well | Registry type id: `tree`, `house`, `mountain`. A folder under `wwwroot/assets/map/` with a `type.json`. |
| **Style** | A visual variant of the same type: oak vs pine; thatched cottage vs stone farmhouse | Registry style id: `oak`, `stone-farmhouse`. Stored on each placed object (`TreeType`, `HouseType`, `CharacterType`, `LandType`, or `Style` for generic assets). |
| **Biome/season variant** | The same style adjusted for snow, autumn, desert, tropical… | Registry variant id: `default`, `snow`, `autumn`. Every style has a `default` variant. Only generic assets store a variant on the placed object today. **Trees, houses, characters, land and water always draw `default`**, so for those types a biome or season version is made as **its own style** named `<style>-<variant>`: `tree/pine-snow/default`, `house/cottage-autumn/default`. Don't make a `snow` variant under a tree, house, character, land or water style; it would pass every check and never appear on the map. |
| **Snowcap variant** | Snow-covered peaks, made as their own variant; never automatic | A variant of a generic asset, for example `mountain/tall-peak/snowcap`. |
| **Version** | A frozen revision of one style + variant | Folder `v0` (third-party placeholder), then `v1`, `v2`, … Each placed object stores the version that draws it (`AssetVersion`). |
| **Macro icon** | A separate, simplified asset for continent scale (a town as a small cluster) | Just its own asset type (for example `town-icon`). There is no special macro support in the code. |
| **Micro asset** | An individual detailed object placed one by one | A placed object (`PointFeatureEntity`). |

**"Style" never means a rendering mode.** The code has a separate setting called `MapStyle` (`FullColor` or `Parchment`, chosen per map). That is the *map mode*, not an asset style. The old Land "Style" field holds the land texture's style id, which fits the definition above.

**Built-in feature types vs generic assets.** The editor has built-in feature types: `Tree`, `House`, `Character`, `Land` (polygon fill), `Water` (polygon fill) and `Title` (text). All but Title draw their look from the registry; `type.json` links them with `legacyFeature`. Water polygons don't save a style yet (their `WaterType` is always `Lake` and the editor offers no choice), so they draw the `water` type's first style. **Any other registry type is a generic asset** (`FeatureType = "Asset"`). It appears in the editor's Library automatically once it has an approved or placeholder style, with the tools its `type.json` allows. It needs no code or database change.

---

## 3. Camera and perspective (most important rule)

Every asset uses **one shared camera**. Assets that break it ruin the map when zoomed out, so check every asset against this section.

- **Ground plane: viewed from directly above.** The map surface is flat and top-down. Ground-level things like fields, swamp patches, roads, rivers and lakes are drawn as if from straight above.
- **Upright objects: drawn from a high front angle,** about 45° down from the horizon, so you see the front face and about half the true depth of the roof or top. Examples: buildings, trees, mountains, towers, ships.
  - "Front" means facing the bottom of the screen (south).
  - Use **parallel projection only: no vanishing points and no foreshortening.** An object must look correct wherever it is placed on the map.
  - **The base footprint sits on the ground plane.** The anchor point is the bottom-center of the footprint, where the object meets the ground. The renderer places the anchor exactly at the object's saved map position (`image.anchor` in `asset.json`).
  - The renderer draws objects **back to front by map Y** (further south = drawn later = in front). Draw so overlaps read correctly in that order.
- The reference for this camera is the classic illustrated fantasy map: a flat, top-down landmass with buildings, trees and mountains drawn upright on it, viewed from above and in front.

**Rotation and mirroring.** Every placed object stores `Rotation` (degrees, about the anchor) and `MirrorX`, and the renderer applies both. The editor has **no control for them yet**; the owner will add it later. That is not a reason to wait. Draw assets for their default orientation only, with no special art for rotated versions. Don't put text or anything else that breaks when mirrored inside an asset (the validator rejects `<text>`).

---

## 4. Lighting and shadows

- **The light comes from the top-left.** Faces turned toward the upper-left are lit; faces turned toward the lower-right are in shade. Keep this the same on every asset.
- **The cast shadow is a separate file** (`shadow.svg`): a soft shape falling toward the lower-right from the base. Don't paint cast shadows into the LOD files. Form shading on the object itself stays in the LOD files.
- **Shadow file rules:**
  - Draw it as one neutral dark shape (black is fine) with alpha.
  - Fake soft edges with layered shapes or a gradient, because filters and blur are not allowed (section 8).
  - It shares the LOD0 canvas size and anchor exactly.
- The app draws every shadow before any object, at opacity `0.35`. The constant is `ASSET_SHADOW_ALPHA` in `mapDemo.js` and is mirrored in `tools/assets/lib/review.mjs`; change both together.

---

## 5. Rendering style

- **The house style is ink and wash** (owner's decision, 2026-12-07): a hand-inked illustration in one sepia ink, coloured with flat watercolour washes in three tones, with hatching in the shade. It is a style code draws well, because it is made of many deliberate, repeatable marks rather than painterly blending. Every new asset uses it. **Section 5a is the exact recipe**; follow it.
- **The look to aim for:** a fantasy map that feels grounded and believable without trying to be photographic. Colors are natural and slightly muted: deep greens, slate-grey stone, warm earth browns, straw and clay, blue-grey water. It should look illustrated and clean, never blurry or smudged.
- **Outlines:** sepia ink `#34281c` (the same ink the terrain is drawn in, so objects and ground match), heavier on the lower-right than on the upper-left. This replaces the 2026-12-01 rule of "a darkened version of the fill color"; the approved v1s keep their old outlines.
- **Parchment check.** The app's Parchment map mode applies `sepia(50%) saturate(70%) brightness(110%) contrast(108%)` to the whole canvas and swaps the map background to `#d4bc8c` (`mapDemo.js`). Panel 6 of the review sheet reproduces this exactly and adds a pure grayscale panel. The owner's rule: assets must still read with no color at all, so lit, mid and shade areas need real lightness differences, not just different hues. The owner may later ask for dedicated parchment-style variants; until then, don't make them.
- **No paper grain.** The app applies **no** paper grain or texture over the map; the map is drawn on flat color, with land filled by the land textures (section 9.6). Don't add an overall grain to compensate. Drawn surface detail that belongs to the object (straw, bark, stone, watercolour stains on plaster) is part of the drawing and is fine.
- **Level of detail:** detailed enough that it doesn't look crude when zoomed all the way in (64 px per meter, section 6), which is what the close-up level is for (section 8). Detail drops at lower LOD tiers.
- **Avoid:** the smeary, warped details typical of AI-generated images; inconsistent perspective; detail so dense it turns to noise at normal viewing size.

---

## 5a. The ink-and-wash recipe

How the reference assets are built, so a later session gets the same look. The reference drawings are `oakInk` (tree), `cottageInk` (building) and `plainsInk` (ground texture) in `tools/assets/art/generate.mjs`; read the one closest to the new asset before starting. The shared brushes are in `tools/assets/art/ink.mjs`. Upright objects are drawn in meters, in the projection of section 3 (`W3(X, Y, Z) = [X, -Z - 0.5·Y]`), inside the `doc()` wrapper, which scales meters to SVG units.

### The brush kit (`art/ink.mjs`)
| Export | Use |
|---|---|
| `INK` = `#34281c` | The only line color. Never pure black. |
| `LIGHT` = `norm([-0.6, -0.8])` | Screen direction toward the light (upper-left). Everything that depends on light uses it. |
| `f`, `P`, `polyD`, `mix` | Number formatting (2 decimals in meters), points, polygons, color mixing. Keep numbers short: file size matters. |
| `scallopRing(r, {cx, cy, R, sy, size, height, irregular, soft})`, `ringD`, `ringPoly`, `inPoly` | A closed outline of outward bulges meeting in small cusps: leaf masses, leaf clusters, moss, flower clumps, plaster holes, ground washes. `size` = bulge chord in meters, `height` = bulge depth / chord, `irregular` = how lumpy the radius is. |
| `hatch(r, {inside, outside, angle, spacing, drop, minLen})`, `segsD` | Hand-drawn parallel hatching clipped analytically to polygons (no clip paths needed), with jittered ends and dropped strokes. |
| `bezier`, `normals`, `band`, `alongLine` | Ribbons along a curve (trunks, limbs, roots): bands across the width for shade and lit strips, lines along it for furrows. `normals` keeps a consistent side, so ribbons never twist. |
| `taperStroke(pts, width, weight)` | A filled brush stroke, thick in the middle (or where `weight(t)` says) and pointed at the ends. Every mark that should look inked by hand uses it: leaf-cluster marks, bark furrows, cracks, straw, grass blades. |
| `shadedArc(ring)` | The part of a ring facing away from the light: where the ink mark under a leaf cluster goes. |
| `leafD`, `useAt` | A lobed leaf shape defined once in `<defs>` and placed many times with `<use>`. |
| `ellipseD`, `clockwise` | Shadow shapes that union cleanly in one path. |

### Light-dependent line weight (the most important trick)
Every major form is inked **twice, under its fill**: once stroked at the lit-side width all round, and once as a filled copy shifted toward the lower-right. When the wash goes on top, the line is thin on the upper-left and heavy on the lower-right, which reads as light without any shading.
- Ink the outline of a group of shapes (all leaf masses, the whole roof) as **one stroke pass under all their fills**, so only the outer edge of the union shows and inner edges don't get double lines.
- Widths in meters, per level (`lw` = lit-side stroke width, `sh` = shift of the heavy copy):

| | LOD0 and close-up | LOD1 | LOD2 |
|---|---|---|---|
| Tree `lw` / `sh` | 0.055 / (0.07, 0.09) | 0.13 / (0.15, 0.18) | 0.3 / (0.26, 0.32) |
| Building `lw` / `sh` | 0.035 / (0.05, 0.06) | 0.09 / (0.1, 0.12) | 0.2 / (0.18, 0.2) |

  The roof outline uses `lw × 2.4`. Lines get **thicker at lower levels on purpose**, so the silhouette stays crisp when the object is small (this settles the old outline-thickness question: option B).

### Washes: three flat tones per material
Fill each form with flat colour, no gradients: a **lit**, a **mid** and a **shade** tone, chosen by which way the surface faces `LIGHT`. Faces toward the upper-left are lit, the front is mid, faces toward the lower-right are shade. A few broad, low-opacity patches of the lit or shade tone (opacity 0.45–0.7) break up large flat areas like a second watercolour layer. Keep real lightness steps between the three tones, so the grayscale panel still reads.

### Hatching and marks
- Hatching only in shade, only at LOD0 and the close-up. Angle **−0.95 rad** (strokes running up to the right) everywhere, so all hatching on the map agrees. Cross-hatch at **0.42 rad** only for the deepest shade.
- Spacing in meters: foliage 0.16, bark 0.12, thatch hip 0.15, the strip under the eaves 0.09; the close-up level halves it (foliage 0.085). Stroke width 0.02–0.032 m, opacity 0.55–0.7.
- **Hand marks**, `taperStroke` in `INK` at opacity about 0.85: one under each leaf cluster on its shaded arc, bark furrows along the wood (more on the shaded side), cracks.
- **Glints**: a few short, pale upturned strokes on the lit leaf clusters (LOD0 only).

### Cast shading inside the object
A form throws a soft, darker wash onto what is behind or below it, to the lower-right: leaf masses onto the masses behind (`castWash`, shifted (0.26, 0.36) m, opacity 0.45), the eave roll onto the wall (a scalloped strip plus hatching), each thatch course onto the one below, the chimney onto the thatch. This is form shading and stays in the LOD files; the ground shadow stays in `shadow.svg` (section 4).

### Painting order and structure
- Paint back to front so overlaps read right. Leaf masses are sorted from the rim of the dome inward; clusters inside a mass are sorted so the ones nearest its lit face are painted last.
- Trunks, limbs and roots: each ribbon gets its fill, shade band, lit band and furrows **one ribbon at a time**, twigs and limbs first and **the trunk last**, so each piece covers the base of the ones growing from it. Start a branch on its parent's centerline, and end the trunk exactly where the middle limb starts, at the same width, so joins are seamless.
- A clip path on an element with a `transform` moves with the transform: put the clip on a wrapping `<g>`.
- **Seeded randomness, one stream per purpose.** LOD0's layout comes from one `rng(seed)`. LOD2's simplified shapes and the close-up detail each use **their own** `rng`, so adding close-up detail never moves anything in LOD0.

### Per material
- **Trees:** 10–15 hand-placed leaf masses (`scallopRing`, `sy` 0.92), each filled with sub-clusters on a jittered grid (step 0.95 m) toned lit/mid/shade from position in the mass and in the crown. A dark crown interior shows through the gap where the limbs are. LOD1 keeps the clusters without marks or hatching; LOD2 is one mid and one lit shape per mass.
- **Thatch:** horizontal courses at constant height that wrap from hip to hip (bowing outward on the rounded hips), each with a scalloped lower edge that hangs **down the slope**, and a shadow strip just below it. The straw is **combed reed**: thin tapered strands, one after another along every course, each running up the slope from just above the course edge (spacing 0.13 m at LOD0, 0.045 m close-up), mostly dark with about 20% pale strands catching the light. A thick eave roll with cut straw ends along its bottom, and a ridge cap with crossed spars.
- **Plaster and stone:** cream plaster with faint watercolour stains, a damp darker band near the ground, a patch of fallen plaster showing stone (its broken edge throws a shadow into the hole at the upper-left and catches light at the lower-right). Stones are rounded rectangles in courses, toned randomly between lit and shade, on a darker mortar. Quoins alternate long and short.
- **Small things that sell it up close:** iron hinges and a ring pull, plank and wood grain lines, leaded window panes, window boxes with two rows of leafy clumps, trailing stems and five-petal flowers, a chimney pot, moss on the shaded thatch and trunk foot. Keep moss muted (`#5a6233`, `#727a42`); saturated green reads as a sticker.
- **Ground textures** (`plainsInk`): seamless; every element is repeated at the neighbouring tile offsets (`tileKit`). Layers:
  1. Base color.
  2. Watercolour washes: loose, elongated, rotated `scallopRing` shapes (lumpy, `irregular` 0.5) at opacity 0.15–0.2, each with a **slightly darker pooled edge** stroked in a deeper tone of the same hue. Avoid round blobs: they read as bubbles.
  3. Inked grass tufts: 3–6 tapered blades fanning from one root, the left blades pale and the rest in `INK` at about 0.45, with a small shadow to the lower-right. Define about 16 shapes in `<defs>` and place them with `<use>` (small files), **gathered in drifts** around cluster centers, never evenly spread.
  4. Small two- and three-blade flicks between the drifts, `INK` at about 0.32.
  5. Ink stipple and a few pale seed heads.
  A slow, seamless field (whole-number sine waves across the tile) decides where the meadow is lusher (darker washes, more tufts) or drier, so marks gather naturally. Keep it calm: check the 3 × 3 panel for a repeating blotch and lower the big washes' opacity if one shows.

### Palettes of the references
- **Ink:** `#34281c`.
- **Oak foliage:** deep `#1f2b18`, shade `#3b552f`, mid `#64843c`, lit `#94ae57`, glint `#d3dc9c`, cast wash `#16200f`. Close-up leaves per cluster tone [facing the light, side, away, inside]: lit `#b6c970 #9ab35c #7f9c48 #86a24c`, mid `#8aa84e #6a8a3f #52703a #55733b`, shade `#5d7d43 #45633a #33502c #2d4426`.
- **Bark:** lit `#a3825c`, mid `#78593c`, shade `#4b3826`.
- **Thatch:** lit `#d6b471`, mid `#b8914f`, shade `#86663a`, deep `#5a4423`, pale straw `#ecd394`.
- **Plaster:** lit `#ebe2ca`, mid `#d9ccac`, shade `#b1a283`, deep `#8f8165`. **Stone:** lit `#bdb7a8`, mid `#9b9586`, shade `#757062`, mortar `#5f5a50`.
- **Wood:** lit `#93693f`, mid `#6f4e30`, shade `#4a3320`; iron `#2d2925`. **Shutters:** `#83a07b` / `#5f7b59` / `#435a40`. **Glass:** `#2c3742`, reflection `#7d93a6`. **Chimney pot:** `#a8573a` / `#7a3d28`.
- **Plains:** base `#8c9b5f`, light `#9cab68`, dark `#7c8d52`, dry `#a7a66b`, pooled edges `#728449` and `#958f5c`, pale blades `#b4c07c`, seed heads `#d6d3a0`.

### Checking it
Look at the review sheet yourself before showing it, at every panel, and fix these, which all came up while building the references:
- leaf clusters that read as a "pile of balls" (use masses plus sub-clusters, with marks and hatching only in shade)
- a close-up that looks like confetti (leaves must sit all round each cluster edge, not scattered)
- straw or grass drawn as scattered short ticks, which reads as rain or weeds (use combed strands along courses, and tufts in drifts)
- round washes that read as bubbles, saturated moss that reads as stickers, plaster holes that look pasted on
- seams or twists where ribbons join, nubs where a twig starts, a light wedge at a fork
- anything breaking the light direction, and values that collapse in the grayscale panel

---

## 6. Scale

**World units are meters.** Every saved position, polygon point and map size is in meters. The canvas zoom is screen (CSS) pixels per meter. The single source for the limits is `InkAndRealm.Shared/MapScale.cs`:

| | Value |
|---|---|
| New map | 2,000 m × 1,200 m (a village or small region); users can resize it |
| Map size | 100 m to 2,000 km per side |
| Closest zoom | 64 px per meter: one house's exterior fills the view (interiors are a separate future feature) |
| Furthest zoom | the whole map fits the screen; on a continent map a house is far smaller than a pixel |
| Editor "focus on object" zoom | 16 px per meter |

- **Natural size is realistic.** A house is house-sized and a mountain is mountain-sized. Each asset records its real footprint and height in meters (`size` in `asset.json`), and its art scale (`image.unitsPerMeter`, section 9.5). The renderer draws it at natural size × the object's size multiplier.
- Users can resize most objects with a multiplier from 0.1× to 5× (`PointSizeMin`/`PointSizeMax` in the editor). **Draw for the natural size, the size at which it looks best,** while making sure it still holds up when scaled somewhat up or down: nothing that falls apart at 2× or turns to mush at 0.5×.
- **Characters have a fixed size** (`"fixedSize": true` in `character/type.json`). The user can't resize them.
- **Macro icons** (towns, cities and castles at continent scale) are their own asset types with their own sizes, drawn to read clearly when small.
- The editor also scales from asset sizes: brush and polygon-fill spacing are multiples of the selected asset's footprint width, and click targets come from its size. So `size` must be accurate, not decorative.

---

## 7. Elevation and terrain (the owner's top priority)

The reference standard is a hand-drawn map where elevation changes are **clearly readable and blend into each other cleanly**. Plateaus step down into foothills, cliffs break up the land, and ridges join into ranges. Everything should feel like one connected landscape, not separate stickers.

### 7a. Placed elevation assets (mountains, hills, peaks, and so on)
These are generic assets (section 2): for example type `mountain` with styles `tall-peak`, `double-peak` and `ridge-segment`. Whether elevation becomes one type with many styles or several types is the owner's call; ask the first time this comes up and log the answer.
- **Shape:** sharp, believable rock forms with clear ridgelines and faceted faces that follow the top-left light. Peaks rise out of the land; they aren't stacked triangles.
- **Bases fade into the ground** with a soft alpha falloff: no hard outline at the base, and the fade is transparency, not a color, so it works on any ground. Use gradients for this, because filters aren't allowed.
- **They merge into ranges:** overlapping mountains, drawn back to front by Y (section 3), should read as one range. Keep base colors and tone consistent within a family so overlaps blend seamlessly. Make plenty of shape variants (tall single peak, double peak, ridge segment, foothill, shoulder) so ranges don't look repetitive.
- **Snowcaps** are separate variants, never automatic.
- **Types:** as many as possible over time, added gradually. Examples: rolling hills, foothills, mountains, high peaks, ridge segments, mesas and plateaus, escarpments and cliff bands, volcanoes, rock spires, dunes, and depressions (craters, canyons, valleys, basins).

### 7b. Elevation regions (built)
The ground itself can now be raised and lowered. An **elevation region** is a polygon drawn with the editor's Elevation tool: a height in real meters (negative for a basin) and a slope angle, with optional per-point angles. Regions can nest (a plateau on a plateau) but not partly overlap. The shape is defined in `InkAndRealm.Shared/ElevationModel.cs` and drawn by `wwwroot/js/terrain.js`: the camera's 45° front view at a 1:1 vertical scale, so raised ground moves up the screen and slopes that face the viewer show their **wall face**. Ground keeps its land texture; objects stand on the raised ground. Nothing may stand on a slope steeper than 60°.
- The terrain is drawn in ink, not shaded: an inked rim along the top and foot of a slope, hachures down the slope, optional contour lines, and on steep slopes a cliff face. There is **no slope shading and no shadow** from terrain (the owner's decision); don't add them in assets meant to sit on it.
- Cliff faces default to a built-in inked cliff drawn in code. Other looks are art assets: see section 9.8.
- Placed elevation assets (7a) still draw on top as objects; they don't change the ground's height.
- The old `ElevationType` column on land polygons (always `Low`) is unused and unrelated to elevation regions.
- Any randomness in terrain drawing must stay seeded and reproducible (section 10); the inked cliff is.


---

## 8. Performance and level of detail

**Working target** (the owner may change it): maps with up to about **50,000 placed objects**, and up to about **10,000 visible on screen** at full zoom-out, staying smooth on HTML Canvas.

**Performance is the app's biggest bottleneck, and the owner has said not to start optimizing until they ask.** Today the renderer redraws every object every frame, with no culling or batching, so the target is not met yet. Don't fix that as part of asset work. Do make assets cheap to draw:

- **LOD tiers.** LOD switching exists (`mapDemo.js`). Each asset lists 1–4 LOD files with `minScreenPx` thresholds. The renderer measures the object's **on-screen size as its largest natural dimension, `max(size.width, size.height)` × size multiplier, in pixels** and uses the first LOD whose `minScreenPx` that size reaches. The last LOD must have `minScreenPx: 0`. Every ink-and-wash object has all four:
  - **Close-up, ≥ 360 px** (`close.svg`, owner's decision 2026-12-07): everything LOD0 has plus the detail that only shows up close (single leaves, combed straw, wood grain, leaded panes, flowers, moss, finer hatching), drawn on the **same frame at a higher resolution** (`scale`, below). When the user sees an object this large they are zoomed right in, so it must not look bad.
  - **LOD0, ≥ 96 px:** full detail, for close zoom
  - **LOD1, ≥ 24 px:** reduced detail (fewer small shapes, simplified shading, no hatching)
  - **LOD2, below 24 px:** silhouette plus 2–3 tones, for far zoom
- **The close-up level's `scale`.** Its SVG canvas is `image.width × scale` by `image.height × scale` with the anchor scaled too, so it covers exactly the same frame as LOD0. Aim for about **120–128 px per meter** (`unitsPerMeter × scale`): the closest zoom is 64 px per meter, and screens are often 2×. The references use `scale: 2` at 64 units per meter (cottage) and `2.5` at 48 (oak). `image.width × scale` and `image.height × scale` must be whole numbers. A separate level is used instead of a bigger LOD0 because every loaded level is held as a bitmap (one copy per map worker): a 2.5× LOD0 would cost every placed oak about 26 MB at every zoom, while the close-up level loads only when an object is that large on screen. While it loads, the renderer shows a level that is already loaded and never fetches a large level just to stand in for another; Library thumbnails never load it.
- Lower tiers must keep **the same silhouette, colors, light direction, canvas frame and anchor**, so switching tiers doesn't visibly pop. Review panels 1 and 1b show them side by side.
- **Forest batches:** besides individual trees, make tree-cluster assets (small, medium and large clumps) with uneven edges, so they blend together and with single trees. One clump replaces many tree objects. A clump is either a tree style or its own type; ask the owner the first time and log it.
- Keep SVGs lean: no needless nodes, no filters or blur effects (Canvas rasterizing is expensive), and no embedded images. The validator rejects filters, `<image>`, `<text>`, `<style>`, scripts and external references, and warns above 256 KB. Ways to stay under it: merge everything with the same fill into one `<path>`, round coordinates to 0.01 m (`ink.f`), and define repeated shapes (leaves, grass tufts) once in `<defs>` and place them with `<use>`. The oak's close-up level is 462 KB, over the warning; aim lower for new assets.

---

## 9. Files, folders and the registry

### 9.1 Layout
```
InkAndRealm.Client/wwwroot/assets/
  registry.json                      GENERATED by `npm run build`. Never edit by hand. Committed.
  map/<type>/type.json               one per asset type
  map/<type>/<style>/<variant>/v<N>/ one folder per version
      asset.json                     metadata (below)
      close.svg                      close-up level, drawn at `scale` × the canvas (section 8)
      lod0.svg  lod1.svg  lod2.svg   LOD files (SVG only for real art)
      shadow.svg                     cast shadow layer
  vendor/                            third-party packs (placeholders, UI decoration). Never add art here.
  ui/                                app UI images
tools/assets/
  cli.mjs, lib/registry.mjs, lib/review.mjs   the tool
  art/generate.mjs                   drawing code for every asset (`npm run art`). Committed.
  art/ink.mjs                        the ink-and-wash brush kit (section 5a). Committed.
  approved.lock.json                 hashes of every approved file. Committed.
  out/                               review sheets (git-ignored; never shipped)
```
- **Ids** for types, styles and variants are lowercase kebab-case (`stone-farmhouse`), with no spaces or capitals. The validator enforces this. Every style needs a `default` variant.
- URLs are case-sensitive on Linux hosts, so all asset paths are lowercase. Older saved data that says `Oak` still matches `oak`, because lookups normalize ids.

### 9.2 `type.json`
```json
{ "displayName": "Mountains", "kind": "object", "tools": ["point", "brush"], "styleOrder": ["tall-peak", "double-peak"] }
```
- `kind`: `object` (an upright or placed thing with LODs, shadow and anchor) or `texture` (a tiling ground fill). **Paths are not a kind yet** (section 11).
- `tools`: which editor placement tools may place it: `point`, `brush`, `polygon` (polygon = scatter-fill an area).
- `legacyFeature`: only for the built-in `Tree`, `House`, `Character`, `Land` and `Water` types. Leave it out for new types.
- `fixedSize`: `true` if users may not resize it (characters).
- `styleOrder`: menu order. Styles not listed follow alphabetically.

### 9.3 `asset.json` (kind `object`)
```json
{
  "schema": 1,
  "kind": "object",
  "status": "draft",
  "displayName": "Tall Peak",
  "description": "",
  "size": { "width": 900, "depth": 600, "height": 1400 },
  "image": { "width": 1024, "height": 1024, "unitsPerMeter": 0.6, "anchor": [512, 980] },
  "lods": [
    { "file": "close.svg", "minScreenPx": 360, "scale": 2 },
    { "file": "lod0.svg", "minScreenPx": 96 },
    { "file": "lod1.svg", "minScreenPx": 24 },
    { "file": "lod2.svg", "minScreenPx": 0 }
  ],
  "shadow": "shadow.svg",
  "generator": null
}
```
- `status`: `draft` while you work. Only `npm run approve` sets `approved`. `placeholder` is reserved for v0.
- `size`: natural footprint width × depth and height, **in meters**.
- `image.width`/`height`: the SVG canvas size in SVG units. `image.unitsPerMeter`: SVG units per real meter; this sets the drawn size. `image.anchor`: `[x, y]` in SVG units, the bottom-center of the footprint.
- `lods`: 1–4 entries, most detailed first: an optional close-up level, then LOD0, LOD1, LOD2. An entry has only `file`, `minScreenPx` and, for the close-up level, `scale` (greater than 0, at most 4; section 8). For a brand-new asset `npm run new` writes the three-level default; add the close-up entry yourself (a new version of an existing asset copies its levels).
- `generator`: `null`, or `{ "id": "…", "version": 1 }` for procedural detail (section 10).
- Unknown keys are rejected so mistakes show up early.

### 9.4 Placeholders (v0)
Every existing tree, house, character and land texture is registered as a **v0 placeholder** that points at third-party images in `assets/vendor/` (the "2D RPG Summer Tileset" and "Minifolks Villagers" packs). They exist so the app draws something until real art is approved. **They are not style references:** they are pixel-art and RPG-tileset art in a different camera. Their licenses are unknown, so confirm them before any public release. The "Manor" placeholder is actually a picture of a well. The first approved `v1` of a style replaces its placeholder everywhere automatically.

### 9.5 SVG rules (the validator enforces these)
- The root `<svg>` has unitless `width` and `height` equal to `image.width`/`height`, and `viewBox="0 0 <width> <height>"`. The canvas rasterizes SVGs at these sizes, so don't leave them out.
- All LODs and the shadow share LOD0's canvas size and anchor. The close-up level is the one exception: its canvas is that size × its `scale`, showing the same frame (section 8).
- **Canvas size and units:** pick `unitsPerMeter` so LOD0 stays sharp at the closest zoom (64 px per meter), roughly 32–64 units per meter for small objects. Larger objects can use fewer units per meter: a 900 m mountain can't be drawn at 64 units per meter. Keep the canvas tight around the object plus room for its shadow. The app rotates the whole image, so no rotation padding is needed.
- Use presentation attributes (`fill=`, `stroke=`) only. Not allowed: `<style>`, `<text>`, `<image>`, `<filter>` or `filter=`, scripts, event handlers, or references to anything outside the file (`href`/`url()` may only point to `#ids` in the same file).

### 9.6 Ground textures (kind `texture`)
Land polygons are filled with a repeating texture from the `land` type: currently the `plains`, `forest` and `desert` placeholders. `asset.json` has `"texture": { "file": "texture.svg", "tileMeters": 16 }`, where one tile covers `tileMeters` on the map. Tiles must repeat seamlessly. **Snow and other land types are added as needed** with `npm run new -- land snow`. `npm run new` reads `"kind": "texture"` from `land/type.json` and creates `texture.svg` and a texture `asset.json`. New land styles appear in the editor's Land menu automatically. Don't create land types in advance. Review textures with `npm run review` like any other asset; they get the texture sheet (section 1, step 4).
- Water polygons are filled the same way from the `water` type (kind `texture`, first style `lake`). Until the registry and image load, they fall back to the old flat color. Water must stay darker and greyer than the light-blue map background (`#b8d4e8`) so lakes read against open map.
- Draw from directly above. Keep it calm and low-contrast, because objects stand on it: no single features (a lone rock, a flower) that become an obvious repeating stamp when tiled.
- Pick `tileMeters` so the pattern doesn't read as a grid when zoomed out. Panel 2 of the sheet shows this.

### 9.7 What happens at runtime (for reference)
- `wwwroot/js/assetRegistry.js` loads `registry.json`, resolves (type, style, variant, version) and loads images lazily. A canvas redraws by itself when an image arrives.
- `wwwroot/js/mapDemo.js` draws placed objects and land from the registry. Its old hard-coded images and shapes are **fallbacks**, drawn only until the registry loads; keep them.
- The map workers (`ts/src/workers/objectPainter.ts`) and the editor's placement ghost (`ts/src/editor/tools.ts`) draw objects through `drawPlaceable` in `ts/src/shared/placement.ts`. It draws an image at its natural size whatever the bitmap's pixel size, which is what lets the close-up level use a larger canvas. While the wanted level loads, it falls back to a level that is already loaded (`peek`) without requesting the others.
- `InkAndRealm.Client/Assets/AssetCatalog.cs` gives the editor its menus, labels, previews, tools, natural sizes and latest versions. Previews and Library thumbnails use `PreviewLodUrl`, the first level meant for 128 px or less, so they never load a close-up level. `Assets/MapRenderFeatures.cs` builds the viewer's and thumbnails' object lists.
- Placed objects are saved by the API (`MapController`). Style ids are stored as open strings, so new styles need no server change.

### 9.8 Cliff wall styles (type `cliff`, kind `texture`)
The rock face drawn on steep slopes of elevation regions (section 7b) can use a registry texture instead of the built-in inked cliff. **No `cliff` type exists yet**; create it when the first wall style is made, with `"kind": "texture"` in `cliff/type.json` (so it never appears in the Library as a placeable object). Each style then shows in the Elevation tool's **Walls** menu and in the region inspector, automatically.
- `asset.json` uses the texture form from 9.6: `"texture": { "file": "texture.svg", "tileMeters": 8 }`.
- The tile is sampled in **wall space**: across by map x (east-west), and down by height, one tile per `tileMeters` of each. The top of the image is the higher rock. It repeats both ways, so it must be seamless both ways.
- Drawn opaque: transparency is ignored. Draw it as seen straight on (the wall faces the viewer), lit by the same top-left light as everything else, with no cast shadows.
- Until the image loads, and for styles that can't be resolved, walls fall back to the inked cliff.

---

## 10. Reproducibility (a hard requirement)

The owner's concern: a user must always be able to get back a look they made before, including runtime-generated detail such as how a ridge joins the land.

- **Approved assets are frozen.** `npm run approve` records the hash of every file in `tools/assets/approved.lock.json`, and `npm run check` fails if an approved file changes or disappears. Fixes and improvements become a new version (`npm run new` copies the last one). Never delete an approved version: maps use it.
- **Every placed object pins its version.** At placement the editor stores the style's latest approved version in `AssetVersion` (0 = "follow the latest", used for placeholders and objects saved before this system). Approving v2 doesn't change objects that use v1. Changing an object's style in the editor moves it to that style's latest version.
- **Every placed object stores a seed** (`Seed`), assigned once at placement and saved with the map. Duplicating an object keeps its seed (an identical copy).
- **Generators are versioned and never changed in place.** Runtime procedural detail is a generator in `wwwroot/js/generators.js`, registered as `(id, version)`; registering the same pair twice throws. An asset version names its generator in `asset.json`, so a pinned asset version always runs the same generator version. To change behavior, register `version + 1` and point a new asset version at it. Generators:
  - take randomness only from the `rng` they're given (seeded from the object's `Seed`); never `Math.random()`, the date, the zoom or the screen size
  - use `rng.fork("purpose")` for each independent choice
  - may use `lod` only to decide how much detail to draw, never to change the random structure
  - draw in the object's local space: origin at the anchor, 1 unit = 1 meter

  No generators exist yet, so the first one is a code change. Add `window.inkAndRealmGenerators.register(id, version, { draw({ ctx, rng, pass, feature, entry, lod }) { … } })` calls at the end of `generators.js`. The contract is in that file's header comment. `draw` runs once for `pass` `"shadow"` and once for `"body"`. `rng` provides `next()` (a number in [0, 1)), `range`, `int`, `pick` and `fork`. The review sheet renders SVG only and **can't show generator output**. Check a generator in the running app (section 12): place the asset, then save and reload the map and confirm the result is identical.
- **Results that are already saved don't need seeds.** Brush scatter, polygon fill, rough coastlines and starter land masses use randomness once and save the resulting positions and points, so they always reload identically.
- A good procedural result can be "baked" into a fixed asset when the owner asks.

---

## 11. Paths and other surface assets

Roads, rivers, trails, walls and similar paths are **art assets**, because users can change how a path looks. **Walls and fences now exist as structures (section 11a); other paths don't yet.** Rivers and lakes today are water polygons with a flat color, and roads don't exist. The first path asset needs a new `kind` in the registry tool and new editor and renderer support. Agree that scope with the owner before starting. When paths exist:
- Draw them from directly above (ground plane), except for upright parts like walls, which follow the section 3 camera.
- They must **tile seamlessly along their length,** with clean end caps and junction pieces where needed.
- Provide width variants, and keep the colors consistent with the shared palette.

### 11a. Walls, fences and other built lines (structures)

Castle walls, town walls, palisades and fences are **structures**: a line the user draws exactly where they want it, built into 3D wall pieces at true scale. There are no wall "bricks" to assemble. The pieces are new geometry, so this section is the reference for them.

- **One entity for every kind:** a `Structure` (`Shared/Document/Entities.cs`) holds a style id and version, a seed, and its shape as JSON (`Shared/Structures/StructureShape.cs`). The shape has:
  - corner points in meters, open or closed;
  - the wall's height and thickness;
  - a bulge per run, which makes it an arc;
  - per-run overrides: its own height, or a gap;
  - per-corner nodes: round or square towers, gatehouses and gates, each size overridable;
  - a flag that reverses the outer side.

  Fences, hedges, aqueducts or bridges would be new styles, or new part and node kinds, not new entities.
- **Styles are data,** in `Shared/Structures/structure-styles.json`, read by both C# and the renderer. Each style has:
  - a family (`wall` or `fence`);
  - default and allowed ranges for height and thickness;
  - materials: three washes plus a drawn pattern (ashlar, rubble, flags, planks, logs, wattle, slates, tiles, thatch);
  - the *parts* laid along the line: bands, and repeats (rows of blocks such as merlons, posts, pickets and logs);
  - an optional crown of battlements for towers;
  - the node kinds it offers.

  Sizes may be expressions of `h` and `t` (for example `max(t * 1.9, 4.5)`).
  - **Adding a style:** add an entry with `version: 1`.
  - **Changing a published look:** add `version + 1` and keep the old entry (section 10). Saved maps keep drawing the version they name.
- **The look follows sections 3 to 5a, generated rather than drawn:**
  - The ground plan is exact and top-down; height rises straight up the screen.
  - Faces are toned by which way they turn: west lit, south mid, east shade.
  - Sepia ink lines, heavier on the lower-right.
  - Shadows use the standard sun offset (0.5h right, 0.25h down).
  - Coursing, joints and hatching appear as you zoom in.
  - The code: `ts/src/shared/structures.ts` builds the geometry, `structurePaint.ts` draws it, and the objects worker draws walls interleaved with trees and buildings by depth.
- **True scale:** the built-in castle wall is 10 m to the walkway and 2.5 m thick, with a 1 m parapet above it and 1 m merlons on that. Its round towers have a radius of 4.5 m or more and stand 5 m higher than the wall, and the gatehouse passage is 3.6 × 4.6 m. A picket fence is 1.05 m. Keep every new style to real-world sizes.
- **Surface assets (wall textures):** each material may name a registry `texture` type in the style file (`masonry` for the stone of the castle wall, town wall and dry-stone wall; `paving`, `logs`, `wood` and `wattle` are named but have no art yet). A user picks one per material in the wall's inspector ("Stone surface"); it replaces the drawn pattern on that material's faces only. **The wall's shape never changes:** the choice is saved in the shape as `"skin": {"stone": {"s": "<style>", "v": <version>}}`, pinned to the version that was latest when chosen (section 10), and taken off with "Drawn".
  - **Type:** `masonry` (`kind: "texture"`, so it never shows in the Library). Add a style with `npm run new -- masonry <style>` and draw it with `masonryInk` in `generate.mjs` (one call per style: courses, block lengths, joint, palette and marks). The type's styles appear in the inspector automatically; a production registry without approved styles hides the picker.
  - **How it's drawn:** like cliff walls (section 9.8), the tile is laid in wall space: across by distance along the wall, up by height above the ground, the top of the image higher, one tile per `tileMeters`, so joints carry on round corners and towers. It is seen straight on and lit like a front face. The app washes lit faces (30% `#fff8e8`) and shaded faces (36% ink) over it and adds the shade hatching. Below 8 device px per meter a wall is drawn in flat tones of the tile's average colour, mixed the same way, so zooming out never changes its colour. Until the image loads, or if the style can't be resolved, the drawn pattern shows.
  - **Drawing rules:** true scale (a dressed course 0.45–0.75 m); courses must divide the tile exactly so it repeats up the wall, and it must be seamless both ways. Ink and wash per section 5a: inked under the fill and heavier on the lower-right, a pale lit arris on the upper-left, no cast shadows, no washes with a pooled edge (on a wall it reads as a ring drawn across the stones), muted moss. About 120 units per meter.
  - **Review:** `npm run review` gives the texture sheet (panel 1 for seams, the grayscale panel for values; the ground panels don't apply). Also show the style on a real wall: `node tools/bench/e2e-skins.mjs --gallery` shoots every masonry style on the same stretch of wall, tower and gatehouse.
- **The tool:** Walls & fences (shortcut **W**):
  - Draw by clicking corners, dragging freehand, or dragging out a rectangle or circle.
  - Shift snaps to 15° steps; typing a number then Enter sets an exact run length; points snap to other walls.
  - When a wall is selected, drag its corners, drag a midpoint to add a corner, Alt-drag a midpoint to curve a run, or drag the wall to move it.
  - The "+" past an open end continues the wall.
  - The inspector sets the style, size, towers, gates, per-corner node sizes, per-run height and gaps.

Not covered by this guide: map text labels already exist ("Titles", drawn in the app's font at a constant size on screen). Frames, compasses and scale bars don't exist yet; the owner will add them later.

---

## 12. Engineering notes for asset sessions

- **Running the app** to try an asset. It is two processes:
  - The **API**: `dotnet run --project InkAndRealm.Server --launch-profile http` serves `http://localhost:5072`.
  - The **client**: `dotnet run --project InkAndRealm.Client --launch-profile http` serves `http://localhost:5216`. Open that URL.
  - Those ports are fixed: the client calls `http://localhost:5072` (`InkAndRealm.Client/Program.cs`), and the server only allows the `http://localhost:5216` origin (CORS in `InkAndRealm.Server/Program.cs`).
  - The server applies migrations on startup to whatever database its connection string names. By default that is the **owner's real database**. To keep test maps out of it, start the server with `ConnectionStrings__DefaultConnection` set to a throwaway LocalDB, for example `Server=(localdb)\MSSQLLocalDB;Database=InkAndRealm_AssetTest;Trusted_Connection=True;TrustServerCertificate=True`, then register a test user.
  - The client reads `registry.json` when the page loads. After `npm run build` or `npm run build:drafts`, reload the page (hard-reload if the browser cached it).
- **Running tools:** Node and npm (`tools/assets`) for assets. Use `dotnet tool restore` once, then `dotnet ef …` from `InkAndRealm.Server`, for database migrations.
- **Never run `dotnet ef migrations remove` in this repo.** Several older migrations were written by hand without Designer files, so `remove` rebuilds a broken model snapshot. To undo a new migration, delete its two files and `git checkout` `Migrations/AppDbContextModelSnapshot.cs`.
- Placed objects share one database table (EF "table per hierarchy"). When adding a property that several feature types share by name, pin its column with `HasColumnName`; EF otherwise renames existing columns, which orphans saved data (see the `Size` columns in `AppDbContext`). A new non-nullable property needs an `UPDATE` in its migration that fills existing rows, or loading fails.
- Test migrations against a throwaway LocalDB database (`--connection "Server=(localdb)\MSSQLLocalDB;Database=<scratch>;…"`), never the owner's database. The app applies migrations automatically on startup.
- **Known limit:** positions are 32-bit floats (C# `float`, SQL `real`). At 2,000 km from the map origin they are precise to about 0.125 m, which is visible as snapping at the closest zoom. Maps larger than about 1,000 km need positions moved to double precision first; that's an engineering task for the owner to schedule.

---

## 13. Decisions Log

Add an entry whenever the owner approves something that sets a rule (a palette value, outline thickness, a reference asset, a sizing convention). Newest first. Treat entries here as just as binding as the rest of this guide.

**Still undecided (settle during early approvals):**
- Number of styles per asset type (decide per type).
- Elevation as one type with many styles or several types (section 7a); tree clumps as styles or a type (section 8).

**Entries:**
- *2026-12-20: Walls & fences (structures) and five wall surfaces approved: `masonry/dressed-ashlar`, `weathered-ashlar`, `coursed-rubble`, `red-sandstone` and `blackstone` (`default/v1` each).* Walls are drawn by the user as structures, at true scale (section 11a). The owner asked for wall art "without messing with the appearance or shape", so a surface asset only re-skins a material: the wall's geometry, towers and gates never change, and the built-in drawn stonework stays the default ("Drawn" in the inspector). Drawing function `masonryInk` in `generate.mjs`, one call per style.
  - **Wall surfaces are textures in wall space,** like cliff walls (section 9.8): seen straight on, lit like a front face, seamless both ways, with courses that divide the tile exactly. The app washes lit and shaded faces over them, and draws far walls in flat tones of the tile's average colour.
  - **Tiles:** about 120 units per meter. Dressed and weathered ashlar 4.4 m (0.55 m courses), coursed rubble 4 m, red sandstone 3.6 m (0.45 m courses), blackstone 4.5 m (0.75 m courses).
  - **No pooled wash edges on walls:** they read as rings drawn across the stones. Lichen is drawn as crusty dot patches, not rosettes.
- *2026-12-11: Ten new assets approved: `house/barn`, `stable`, `silo`, `windmill`, `watermill`, `watchtower`, `arena` and `prop/market-stall`, `gallows`, `scarecrow` (`default/v1` each).* Drawing functions `barnInk`, `stableInk`, `siloInk`, `windmillInk`, `watermillInk`, `watchtowerInk`, `arenaInk`, `marketStallInk`, `gallowsInk` and `scarecrowInk` in `generate.mjs`, all at true scale (2026-12-09 entry). They add a village-and-farm kit there (`shadowDoc`, `sunHull`, `revolve` for round towers and caps, `roundStones`, `bCupola`, `bSack`, `bBale`, `bMillstone` and others). The windmill (11 m sails) and arena (48 × 38 m, 16 units per meter, close-up `scale` 3.5, levels at 640/160/40 px) have their own canvases and thresholds; the props switch at 160/64/20 (market stall) and 120/48/16 (scarecrow).
  - **A `prop` type for things that aren't buildings.** The owner moved the market stall, gallows and scarecrow out of `house` into `prop` ("Props"): a generic type (no `legacyFeature`), point tool only. The editor lists it after Buildings (`AssetGroups.PreferredOrder`), gives it the `package` (crate) icon and calls its objects "prop".
  - **Timber frames are drawn as joined 3D timbers.** The owner found the first gallows "a little rudimentary" and asked for finer detail and intersecting logs. Frames are built from `bTimber`/`paintTimber` in `generate.mjs`: squared timbers whose faces are toned by the sun, with softened edges, grain and checks close up, end grain on cut ends, and real joints where members meet (joist ends past girders, crossing braces bolted together, knee braces and struts, tenons wedged through a beam, pegs and iron straps). Use the kit for any future timber structure (scaffolds, bridges, palisades, siege engines) instead of flat strips.
- *2026-12-09: Six new assets approved: `house/hovel`, `tavern`, `inn`, `smithy` and `vegetation/wheat`, `pumpkin-patch` (`default/v1` each).* Drawing functions `hovelInk`, `tavernInk`, `innInk`, `smithyInk`, `wheatInk` and `pumpkinInk` in `generate.mjs`. The buildings share a building kit there (`bRoof`, `bSlope`, `bCrossGable`, `bWindow`, `bDoor`, `bBeams`, `bChimney`, `bSign` and the props after them), for thatch, clay-tile, slate and shingle roofs, timber framing and coursed stone. Building levels switch at 360/96/24 px; wheat at 200/80/24, the pumpkin patch at 160/64/20.
  - **Wheat is loose:** the owner asked for it "less coupled, loosen it up a bit even if real wheat is that tight packed". It is drawn as separate clumps of inked stalks, each ending in its own ear, spaced wider toward the rim so the edge breaks into clumps with ground between them, not as one solid block.
- *2026-12-09: Buildings are drawn at true real-world scale.* The owner reviewed the first hovel, tavern, inn and smithy and said "this app uses a real scale with meters", so a building must be as large as the real building its doors and windows imply. Check every building against the 1.8 m person in the review sheet's natural-size panel.
  - **Doors:** about 1.0–1.2 m wide and 2.1–2.4 m tall (a hovel's may be lower, about 1.7–1.8 m).
  - **Windows:** about 0.9–1.2 m wide and 1.1–1.4 m tall, sill about 0.9–1.0 m above the floor, head level with the door head.
  - **Storeys:** about 3–4 m floor to floor (a cottage or hovel eave about 2.3–2.6 m). A carriage arch is about 3.2 m wide and 3.5 m clear.
  - **Footprint follows the openings:** a building with many doors and windows needs real wall length for them (two windows per room, posts between bays), not openings shrunk to fit.
  - **Rescaled drafts:** tavern 12 × 8 m, two storeys; inn 20 × 10 m, eaves at 7 m; smithy 10.7 × 6 m, eaves at 3.5 m; hovel 5.4 × 4.4 m, eaves at 2.35 m.
- *2026-12-08: A `vegetation` type for greenery that isn't a tree.* The owner asked for a new category for shrubs, hedges, bramble thickets, tall grass and cactus; fantasy trees (the enchanted tree, the giant mushroom) stay in `tree`. `vegetation` is a generic type (no `legacyFeature`), tools point, brush and polygon. The editor lists it right after Trees (`AssetGroups.PreferredOrder`), gives it the sprout icon, calls its objects "plant", and opens the scatter brush for it by default as it does for trees (`AssetGroups.PrefersScatter`). Small plants draw with `SMALL_LW`/`SMALL_SH` in `generate.mjs` and switch levels sooner, scaled to their size (shrub 100/48/16, tall grass 80/40/14, hedge 150/64/20, bramble 160/64/20, cactus 240/80/24).
- *2026-12-08: Seven new trees approved: `tree/pine`, `birch`, `willow`, `cherry-blossom`, `dead`, `gnarled` and `stump` (`default/v1` each).* Drawing functions `pineInk`, `birchInk`, `willowInk`, `cherryInk`, `deadInk`, `gnarledInk` and `stumpInk` in `generate.mjs`.
  - **Each species gets its own shape.** No tree is a reskin of another: each has its own build (trunk, limbs and crown), not the oak's with new colors.
  - **Roots and forks must join the trunk.** A root grows out of the trunk's foot and shares its outline (its ink goes under the trunk's fills), and a fork shares one lower trunk. A root that can't be joined properly is left out rather than drawn as a separate shape or traded for detail on the main piece.
  - **Small objects switch levels sooner.** The stump (under 2 m) uses LOD thresholds of 100/48/16 px instead of a tree's 360/96/24.
- *2026-12-07: Ink and wash is the house style.* The owner asked for "a style that code excels at", reviewed an ink-and-wash oak, cottage and plains texture, and approved the style. It applies to every new asset; section 5a is the recipe.
  - **Style references:** `tree/oak/default/v3` (`oakInk`), `house/cottage/default/v3` (`cottageInk`) and `land/plains/default/v2` (`plainsInk`) in `tools/assets/art/generate.mjs`. Match them.
  - **Ink:** one sepia ink, `#34281c`, the terrain's ink, for every line. It replaces the 2026-12-01 outline rule (darkened fill color) for new assets. Approved v1s keep their outlines (they are frozen).
  - **Line weight follows the light:** thin on the upper-left, heavy on the lower-right, and thicker at lower LODs so silhouettes stay crisp (settles the old outline-thickness question as option B). Widths are in section 5a.
  - **Three flat wash tones** per material, hatching only in shade at angle −0.95 rad, no gradients in the object art.
  - **Close-up level:** the owner said the most detailed version "needs more detail and pixels, since when the user is seeing that version, they are likely right up close". Every ink-and-wash object has a `close.svg` level at about 120–128 px per meter (`scale` in `asset.json`), used from 360 px on screen (section 8). The owner was happy with the lower levels as they were.
  - **Art scale and canvases of the references:** cottage 64 units per meter, canvas 736 × 736 with the anchor at (304, 632) (v1's canvas with 0.6 m added on top for the chimney pot, so `size.height` is 7.8 m), close-up `scale` 2. Oak 48 units per meter, 936 × 1104, anchor (336, 758), close-up `scale` 2.5. Plains: 24 m tile at 64 units per meter, base `#8c9b5f`, as before.
- *2026-12-01: `character/villager/default/v1` and `land/plains/default/v1` approved.* Every built-in feature type that has art now has a v1. Water is a flat color and Title is text, so neither has art.
  - **Characters:** drawn at real scale, 1.8 m tall and fixed size, at 64 units per meter with 0.022 m outlines.
  - **No faces:** characters on the map have no facial features, because at map scale eyes are only 1–2 px. Detail for a character belongs in the character menu art (owner's direction).
  - **Hair:** characters get real hair shapes, with a domed top seen from above and a fringe of locks.
  - **Ground textures:** a 24 m tile at 64 units per meter (a 1536 × 1536 canvas), so the texture stays sharp at the closest zoom and doesn't read as a grid. Seamless by drawing every element at its neighbouring tile offsets. Calm: soft mottling, small tufts, no single features. The plains base `#8c9b5f` is lighter and yellower than tree foliage, so trees stand out.
  - **Art source:** `tools/assets/art/generate.mjs` reproduces every approved v1 byte for byte (section 1, step 3).
- *2026-12-01: First approved assets: `tree/oak/default/v1` and `house/cottage/default/v1`.* They were the first style references; since 2026-12-07 the ink-and-wash references above replace them for style. Their sizes, anchors, projection and shared sun below still apply.
  - **Outlines:** a darkened version of the fill color, never black (oak `#182616`, thatch `#4c3920`, plaster `#6e6351`, stone `#625e55`). About 0.045–0.05 m wide in LOD0, drawn per major form rather than around every small shape. (Applies to the v1s only; new assets use the ink of the 2026-12-07 entry.)
  - **Base palette (lit / mid / shade):** foliage `#86a44f` / `#59793a` / `#2c4426`, darkest canopy interior `#1a2818`; bark `#8d6f4f` / `#695036` / `#3c2d1f`; thatch `#c4a064` / `#a5824b` / `#735730`; plaster `#d3c6a8`, shaded `#a3957a`; stone `#a9a496` / `#8c877b`; wood `#6c4b2f`; shutters `#5c7355`; window glass `#2f3841`.
  - **Shared sun for cast shadows:** a point at height *h* meters casts its shadow 0.5·*h* m right and 0.25·*h* m down on screen. Shadows stay off the lit (upper-left) side of an object. Soft edges are built from many faint layers (about 0.06 alpha each) so they don't band on light ground.
  - **Upright projection:** heights are drawn at full scale and depth (northward) at half scale, straight up the screen: screen = (X, −Z − 0.5·Y).
  - **Anchors:** for a tree, the trunk base. For a building, the center of the front (south) wall's base.
  - **Art scale:** 64 units per meter for buildings. 48 for a 12–15 m tree, so its long shadow fits a reasonable canvas.
- *2026-12-01: Biome and season versions of built-in types.* Trees, houses, characters and land draw only their `default` variant, so a snowy or autumn version of one of them is **its own style**, named `<style>-<variant>` (`pine-snow`, `cottage-autumn`). Generic assets (mountains and so on) use real variants (`mountain/tall-peak/snowcap`).
- *2026-12-01: Asset system and scale.* The owner delegated the technical choices; the owner may revise any of these.
  - Assets live in a versioned registry: one folder per version, validated and built by `tools/assets`, frozen on approval by a hash lock.
  - World units are meters. Maps range from 100 m to 2,000 km per side, new maps are 2 km × 1.2 km, and zoom runs from "whole map" to 64 px per meter.
  - Maps saved before this change were rescaled by 0.3125 m per old unit, so an old 48-unit tree matches the 15 m oak placeholder.
  - Placed objects store asset version, seed, rotation and mirroring.
  - LOD thresholds are measured on the object's largest natural dimension in screen pixels.
  - The shadow layer is drawn at 0.35 opacity.
  - Any asset type without a built-in feature is a generic asset (no code needed to add one).
- *2026-12-01: Owner answers to the guide review.* Adding an asset may change code. New asset types (mountains and so on) use the same format as trees and houses. Rotation and mirroring will be added later and must not block asset work. Performance work waits until the owner asks. Snow and other types are added as needed, not in advance. Characters keep a fixed size. There are no approved assets yet.
