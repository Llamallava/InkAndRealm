# Ink & Realm: Editor Refactor Plan

Status: **v2. The owner's decisions are folded in (section 1).** Nothing has been started.
Date: 2026-12-03
Scope: the map editor (client), how it saves (client and server), the renderer, new land/water/river tools, user layers, and how elevation is decoupled.

---

## 0. Summary

The editor has three problems with one shared root cause. The live map, the UI state, the undo history and the save process all read and write the same mutable lists, inside one 8,400-line component, and the whole map is pushed to the canvas on every mouse move.

- **Speed.** Every pointer move rebuilds every feature, serializes the whole map to JSON, sends it to JavaScript, and redraws everything, including what is off screen.
- **Autosave.** A save throws away the live lists and replaces them with fresh copies from the server. To do that it resets editor state, which closes panels, deselects things and wipes a polygon being drawn. It also breaks undo (details in section 2.2).
- **Land and water.** Clicking polygon vertices is the wrong way to make coastlines, lakes and rivers at any scale.

The plan has eight parts:

1. **One map document**: immutable records with GUID keys generated on the client. It is the only thing that changes map data, and only through change sets.
2. **History and saving built on change sets.** Undo/redo applies change sets. Saving sends only the changed entities and never touches the document or the UI.
3. **The canvas runs in TypeScript, off Blazor's render path.**
   - A retained scene, a requestAnimationFrame loop, culling, and all pointer handling on the main thread.
   - **Ground tiles rendered in a Web Worker** (OffscreenCanvas), so terrain, coastlines and textures never block input.
   - C# receives intents and sends deltas back. Nothing crosses interop on a plain mouse move.
4. **Brush-painted land and water.** The polygon boolean operations run in a worker. Coastlines get **detail generated at render time**, so they stay detailed at any zoom.
5. **Biomes can overlap**, with soft blended edges, ordered by layer.
6. **Rivers as their own feature**: freehand paths with tapering width and tributary snapping, carved into the land.
7. **User layers and groups**, built to manage thousands of items.
8. **Elevation behind a height-field interface.** Today's polygon regions become one implementation, so the way elevation is authored can be replaced later without touching the renderer or the placement rules. **Water follows elevation.**

The stack stays Blazor WASM, ASP.NET Core and EF Core, in line with the owner's learning goal. C# keeps the document, rules, history, saving and all UI. TypeScript does only the per-frame and heavy-geometry work.

---

## 1. Owner decisions (2026-12-03)

| # | Question | Decision | What it changes in this plan |
|---|---|---|---|
| 1 | Retiring old code | **Replace whatever is needed.** Git is the fallback. | No legacy editor route, no compatibility endpoints. Old files are deleted when replaced. |
| 2 | Existing data | **Nothing in the database must be kept.** No active users. | **Schema reset**: a fresh baseline migration with GUID keys. No data migration code. |
| 3 | Map base (land or water) | **Ask at creation.** | The New Map dialog gets a "Starts as: Land / Water" choice, stored in `MapSettings.BaseIsLand` and changeable later. |
| 4 | Biome overlap | **Allow overlap.** | Biomes are independent regions drawn in layer order with feathered edges (section F2). |
| 5 | User layers | **Yes**, for managing thousands of items. | Layer and group tree; every entity belongs to a layer; virtualized panel with bulk actions (section K). |
| 6 | Elevation authoring | **Unsure. Use the least tightly coupled option.** | `IHeightField` interface; elevation data stored by kind and version; the authoring tool is a plug-in (section L). Polygon regions stay as the first implementation, with lasso drawing added. |
| 7 | Water and elevation | **Water follows elevation.** | No blocking rule. Land, water, biomes and rivers are ground paint, which the terrain renderer lifts. This already works today through `paintGround` and must be kept. |
| 8 | Coast detail | **Render time, if not too costly.** | Deterministic midpoint displacement per tile, bounded by screen pixels (section F3). The cost is analyzed there and is low. |
| 9 | Crash recovery | **Later.** | Stays in phase 6 as optional. |
| 10 | JS or TypeScript | **Claude chooses; smoothest performance wins.** | **TypeScript + esbuild**, plus **Web Workers** for tile rendering and geometry (section E). |
| 11 | Merge Tree/House/Asset | **Yes.** | A single `PlacedObject` type in the client, shared code and server. |

---

## 2. What is broken today (evidence)

### 2.1 Performance

| Problem | Where |
|---|---|
| Canvas mouse events are Blazor `@onmousemove` handlers. Every move goes JS → .NET, runs the handler, then Blazor re-renders and diffs the whole editor markup. | `MapEditor.razor:283-290` |
| `DrawAsync` → `BuildRenderState` builds a new DTO for every feature and serializes the whole map over interop. It is called from about 100 places, including every pan, hover, brush cursor move and drag step. | `MapEditor.razor.cs:2458`, `:7973` |
| No frame coalescing. Each mouse event awaits a full draw, so events queue up and the view lags behind the cursor. | `MapEditor.razor.cs:1343-1546` |
| The JS renderer has no viewport culling. Every feature is drawn twice (shadow pass, then body pass), the list is re-sorted every frame, and asset lookups do string normalization per feature per pass. | `mapDemo.js:1277-1302`, `assetRegistry.js:45` |
| A new full-size offscreen canvas is allocated per area layer on every frame. | `mapDemo.js:978` |
| The terrain overlay cache key includes `viewX`, `viewY` and `zoom`, so every pan or zoom frame recomputes the per-pixel overlay. | `terrain.js:829` |
| The client is not AOT-compiled, so all C# runs on the Mono IL interpreter. | `InkAndRealm.Client.csproj` |
| Undo snapshots are full-map JSON round-trips, with no cap on how many are kept. | `MapEditor.razor.cs:4616`, `:6398` |

### 2.2 Autosave

The timer fires every 15 s (`MapEditor.razor.cs:828`). Each save does all of the following:

- `HasUnsavedChanges` runs a full diff, comparing every feature by serializing it to JSON twice (`:4524`). `SaveEditsAsync` then runs the diff again (`:2164`, `:2194`).
- The server loads the whole map with every point, tracked, applies the diff and returns the whole map (`MapController.cs:530`).
- The client **replaces** the live lists with JSON clones of the response, then calls `ClearStaged()` (`MapEditor.razor.cs:2201-2213`).
- `ClearStaged()` clears `_activePolygonPoints` (a polygon being drawn is wiped) and calls `ClearEditSelection`. That closes the inspector, the character editor and the polygon selection (`:4265`, `:4879`).
- The code then tries to reopen the inspector by finding a feature at the same position within 1 m (`:2219-2252`).
- `IsBlockingActionActive` (`:4527`) does not cover drawing a polygon, a selected polygon, or dialogs.

**How autosave breaks undo.**

- **Undoing a placement made before a save.** The snapshot's features still have `Id == 0`. The next diff deletes the saved copies and re-adds them. IDs churn, and titles attached to those IDs are removed by the server's cascade (`MapController.cs:680-688`).
- **Undoing a delete after a save.** The feature comes back with `Id > 0`, but the saved snapshot no longer has it. `ComputeDiff` classifies it as neither added nor updated, so **it is never saved and disappears on reload** (`MapEditor.razor.cs:4314-4322`).
- **Characters are not in undo state at all** (`CaptureUndoState`, `:4616`).

### 2.3 Land and water tools

- Land, water and title areas are click-to-place-vertex polygons. Large coastlines need hundreds of clicks, and small ponds need precise zooming.
- Rivers are polygons, so a river means tracing both banks by hand.
- Every vertex is a database row (`FeaturePointEntity`), which cannot hold detailed coastlines.

### 2.4 Code structure

- `MapEditor.razor.cs` is about 8,400 lines, plus 1,856 lines of markup and three partial files.
- `MapViewer.razor` duplicates the render-state building and input handling.
- `MapController.cs` (2,232 lines) holds all server logic.
- Tree, House, Asset and Character are near-identical types, and the code is copied four times.
- The same terrain math exists twice: C# `ElevationModel` and JS `TerrainModel`.

### 2.5 Security and hygiene

- **Auth bypass.** `ResolveUserAsync` accepts a bare `userId` with no token (`MapController.cs:2097-2102`), so anyone can read, edit or delete any user's maps.
- Session tokens are sent in query strings and request bodies.
- About 200 build-output files (`artifacts/`, `obj/`, `bin/`, build logs) are committed.
- There are no tests.

---

## 3. Target architecture

```
┌──────────────────────────────── Blazor (C#) ────────────────────────────────┐
│ UI components (toolbar, library, layer panel, inspectors, dialogs, status)  │
│        │ read document + session; dispatch commands                         │
│ EditorSession ── tool state, selection (Guid), active layer, panels, drafts │
│ Tools (one class each) ── turn intents into ChangeSets                      │
│ MapDocument ── immutable records + indexes; Apply(ChangeSet)                │
│   ├─ History ── undo/redo stacks                                            │
│   ├─ ChangeTracker ── dirty set {Guid → seq}                                │
│   └─ SceneBridge ── deltas to TS after each Apply                           │
│ SaveService ── debounced flush of dirty entities → PATCH; never mutates     │
│ IHeightField (C#) ── authoritative cliff/placement rules                    │
└───────────────────────────────────┬──────────────────────────────────────────┘
                  deltas ▼          ▲ intents (≤ 1 per frame per stream)
┌──────────────────────── TypeScript: main thread ────────────────────────────┐
│ input ── pointer events, pan/zoom, hit testing, drag/stroke previews        │
│ scene ── objects by id, spatial hash, draw order, asset cache, layer filter │
│ renderer ── rAF loop; canvases: ground (blits worker tiles) / objects /     │
│             overlay                                                         │
│ heightField (TS) ── same interface, for previews and drawn positions        │
└──────────────┬───────────────────────────────────────────┬──────────────────┘
       postMessage (deltas, tile requests)      postMessage (stroke jobs)
┌──────────────▼────────────────────────┐ ┌────────────────▼──────────────────┐
│ tiles.worker (OffscreenCanvas)        │ │ geometry.worker                   │
│ ground paint: base, land mask, biomes │ │ Clipper2 boolean ops per chunk,   │
│ (feathered), rivers, coast detail,    │ │ simplify, river outlines          │
│ ripples, grid; elevation overlay      │ │ → new chunk geometry (transferred)│
│ → ImageBitmap tiles (transferred)     │ │                                   │
└───────────────────────────────────────┘ └───────────────────────────────────┘
                                    │
┌────────────────────────────── ASP.NET Core ─────────────────────────────────┐
│ Bearer auth; Maps / Sharing / Gallery controllers + services; GET as a      │
│ projection; PATCH changes by Guid in one transaction; Brotli                │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Ground rules

1. **Only `MapDocument.Apply(ChangeSet)` changes map data.**
2. **Saving reads the document and never writes to it.**
3. **UI state lives in `EditorSession`** and refers to entities by GUID.
4. **Pointer movement never crosses interop.** Commits and coalesced stroke segments do, at most one call per animation frame.
5. **Interop payloads are deltas**, except the single initial load.
6. **The server changes only what the client sends.** No silent cascades.
7. **The main thread never does heavy per-pixel or boolean-geometry work.** That goes to workers. It only blits, draws visible objects, and handles input.
8. **Consumers of elevation see only `IHeightField`.** They never see regions, polygons or any particular way of authoring.

### Data flow by interaction

- **Pan or zoom.** Handled in TypeScript. The renderer blits the tiles it has. Missing tiles are requested from the worker, and a scaled neighboring level is shown until they arrive. C# is not involved.
- **Hover or brush cursor.** Overlay canvas only.
- **Place one object.** On pointerup, TS sends `Place(x, y)`; TS shows the preview. C# checks the cliff rule with the C# `IHeightField`, adds the object to the active layer, applies the change, and sends the delta back.
- **Scatter brush (objects).** TS sends `StrokeSegment(float[])` once per frame. C# places stamps into an open transaction and sends delta back. On pointerup the transaction closes as one history entry.
- **Drag an object.** TS moves it in the scene only, following the ground and checking cliffs with the TS height field. On pointerup it sends `Move(id, x, y)`. If C# rejects the move, TS snaps the object back.
- **Land, water or biome stroke.** TS draws a raster preview on the overlay.
  - On release, the stroke is posted to `geometry.worker`. It computes new geometry for the touched chunks and returns it as transferred buffers.
  - TS forwards it to C# with `CommitRegionEdit(label, chunks)`, as `byte[]`. C# builds the ChangeSet (before = current chunk blobs, after = new ones) and applies it.
  - The delta goes to `tiles.worker`, which invalidates the touched tiles. The preview clears when the new tiles arrive.
- **Inspector edit.** The panel edits a draft. Apply produces one ChangeSet.
- **Autosave.** A snapshot of the dirty set goes to PATCH. On acknowledgement, only the entries that have not changed since are cleared. **Nothing else happens.**
- **Undo.** The inverse ChangeSet is applied. That marks entities dirty and sends a delta to TS and the workers.

---

## 4. Workstreams in detail

### A. Document model and IDs

1. **GUID primary keys for all map content**, generated on the client with `Guid.NewGuid()`.
   - The schema is reset (decision 2), so there is no int-plus-`Uid` dual key and no backfill.
   - In SQL Server: the GUID is the primary key, **nonclustered**. A clustered index on `MapId` avoids page fragmentation from random GUIDs, and every query is per map anyway.
2. **Immutable records** in `InkAndRealm.Shared/Document/`:
   ```csharp
   public sealed record PlacedObject(Guid Id, Guid LayerId, string AssetType, string Style, string Variant,
       int AssetVersion, float X, float Y, float Size, float Rotation, bool MirrorX, int Seed);
   public sealed record Character(Guid Id, Guid LayerId, string Style, int AssetVersion, float X, float Y,
       string Name, string Background, string Occupation, string Personality);
   public sealed record Relationship(Guid Id, Guid Source, Guid Target, string Type, string Description);
   public sealed record Title(Guid Id, Guid LayerId, string Name, float X, float Y, float Size,
       Guid? Target, ImmutableArray<MapPoint> Area);
   public sealed record Layer(Guid Id, Guid? ParentId, string Name, double Order, bool Visible, bool Locked);
   public sealed record RegionChunk(Guid Id, Guid OwnerId, int Cx, int Cy, GeometryBlob Geometry);
   public sealed record BiomeRegion(Guid Id, Guid LayerId, string Style, int Seed, float EdgeSoftness);
   public sealed record River(Guid Id, Guid LayerId, GeometryBlob Path, string Style, int Seed, Guid? JoinsRiver);
   public sealed record ElevationSource(Guid Id, Guid LayerId, string Kind, int KindVersion, string Data);  // section L
   public sealed record MapSettings(Guid Id, string Name, float Width, float Height, string Background,
       bool ShowGrid, string MapStyle, bool BaseIsLand, float CoastRoughness, ElevationDisplay Elevation);
   ```
   - `GeometryBlob` wraps `ReadOnlyMemory<byte>`: packed float32 coordinates plus ring lengths, in a format shared by C# and TS and covered by a fixture test. **The client C# treats geometry as opaque.** It stores, diffs (by reference), saves and undoes it, but never runs boolean operations on the UI thread.
   - The land mask is the set of `RegionChunk`s owned by a fixed GUID (`MapSettings.LandMaskId`). A biome's chunks are owned by its `BiomeRegion.Id`.
3. **`PlacedObject` replaces Tree, House and Asset** (decision 11). Characters stay separate because of their story fields and relationships.
4. **`MapDocument`**:
   - Dictionaries by GUID per kind. Indexes: objects by layer, titles by target, relationships by character, chunks by owner, children by layer.
   - **Per-layer counts are maintained incrementally** for the layer panel.
   - `Apply(ChangeSet, Direction)` raises `Changed(ChangeSet)`.
   - Cascades are explicit: deleting an object deletes the titles targeting it and the relationships referencing it, inside the same ChangeSet.
5. **`ChangeSet`**: `record ChangeSet(string Label, ImmutableArray<EntityChange> Changes, bool Undoable = true)` with `record EntityChange(Guid Id, IMapEntity? Before, IMapEntity? After)`. Transactions keep the first `Before` and last `After` per ID.

### B. History (undo/redo)

- Undo and redo stacks of ChangeSets, independent of saving.
- **Covers everything**: objects, characters, relationships, titles, layers (create, rename, reorder, move items), region chunks, rivers, elevation sources, settings.
- **Not undoable but saved:** layer visibility and lock toggles (`Undoable = false`), so toggling visibility doesn't fill the history. They are still marked dirty.
- **Cap:** 200 entries or about 50 MB estimated (region blobs counted by byte length), whichever is hit first.
- **Grouping:** one stroke, drag or inspector Apply is one entry. Elevation rule checks run inside a transaction, and a failed check rolls it back.
- **Keyboard:** Ctrl+Z/Y is ignored while focus is in a text field.
- **While a panel is open:** the panel re-reads its entity by GUID. If undo deletes the entity, the panel closes; that is the only automatic close.

### C. Save pipeline (the new autosave)

**Client: `ChangeTracker`**: `pending: Dictionary<Guid, (Kind: Upsert|Delete, EntityType, long Seq)>`, updated on every `Changed` event.

**Client: `SaveService`**
- **Triggers:** 2 s after the last commit, 20 s maximum while editing continuously; Ctrl+S; route change (awaited); `visibilitychange: hidden` and `pagehide` (`fetch` with `keepalive`).
- **Flush:**
  - Take a snapshot of `pending`.
  - Build the payload from the current document values plus the deleted IDs.
  - Send `PATCH /api/maps/{id}/changes { baseRevision, upserts, deletes }`.
  - One flush in flight at a time.
- **Acknowledgement:** remove each snapshotted entry only if its `Seq` has not increased since. Store the new revision. No document writes, no UI changes, no redraw.
- **Failure:** retry with backoff (2, 5, 15, 30 s). The status chip shows "Offline, retrying". Pending entries stay.
- **Status chip states:** Saved · Saving… · Unsaved (n) · Offline (retrying) · Conflict.
- **Crash recovery:** later (decision 9). The pending set is already structured to be persisted.
- The "blocking action" concept is deleted. In-progress interactions are not in the document, so a save can happen at any moment.

**Server: `PATCH /api/maps/{id}/changes`**
- Bearer auth. A `baseRevision` mismatch returns 409 and the client shows "This map changed in another tab. Reload?"
- One transaction:
  - Load only the rows whose GUID is in the request (chunked `IN` lists).
  - Update existing rows, insert missing ones. An undone delete is re-inserted with its original GUID.
  - `ExecuteDeleteAsync` the deleted IDs.
  - `Revision++`.
- Validation: references exist (titles, relationships, layer parents, chunk owners); string lengths; geometry sanity (finite numbers, ring counts, within the map bounds plus a margin, maximum blob size). Failures reject the whole request with reasons.
- Response: `{ revision }`.

### D. UI state and panels

- `EditorSession`: active tool and its options, `SelectedIds`, **active layer**, open panel (kind plus GUID), panel drafts, dialog stack, brush settings, expanded layer-tree nodes. Expanded nodes are persisted to localStorage per map, not to the document.
- Panels bind to `(document, session)` and subscribe narrowly with `ShouldRender`, so changing one tree does not re-render the toolbar.
- A `DialogService` (a single stack) replaces the scattered `_isXOpen` flags.
- Nothing except a user action, or deletion of the target entity, closes a panel.

### E. Renderer and input (TypeScript)

**Toolchain (decision 10)**
- Sources in `InkAndRealm.Client/ts/`, with `package.json` in the client project. Node is already used in `tools/assets`.
- esbuild produces `wwwroot/js/dist/editor.js`, `tiles.worker.js` and `geometry.worker.js`. Debug builds get sourcemaps; Release builds are minified.
- An MSBuild target runs `npm run build` before `Build`, with Inputs/Outputs so it is incremental. A VS Code compound task runs `dotnet watch` together with `esbuild --watch`.
- `mapDemo.js`, `terrain.js`, `assetRegistry.js` and `generators.js` are ported into TS modules. Everything used by the tile worker must avoid `document`: it uses `OffscreenCanvas` and `createImageBitmap`.
- TypeScript itself does not make code faster. It is chosen because the renderer, two workers and the geometry code are big enough that types prevent bugs. **The speed comes from the workers, tiles and culling below.**

**Main thread**
- **scene**:
  - `Map<id, SceneObject>`. Each object caches its resolved registry entry, `ImageBitmap`, world bounds, ground height, drawn y and layer.
  - A sparse spatial hash (cells of about 32 m) for culling and hit testing.
  - An incremental sorted draw list, fully re-sorted only when the height field version changes.
  - A **visible/locked layer set**, checked per object in O(1). Hidden objects are skipped for drawing and hit testing; locked ones for hit testing only.
- **renderer**:
  - Every draw happens in one requestAnimationFrame callback, driven by dirty flags.
  - Three stacked canvases:
    1. **Ground**: blits `ImageBitmap` tiles from the worker.
    2. **Objects**: viewport cells in draw order, all shadows then all bodies. Objects under 2 px on screen are skipped.
    3. **Overlay**: handles, selection, hover, cursor and raster stroke previews.
  - No canvas allocation per frame.
- **input**:
  - Pointer Events with capture, `getCoalescedEvents()`, wheel zoom and pinch.
  - Small per-tool controllers that preview locally and emit intents.
  - Hit testing happens here.

**tiles.worker**
- Holds a copy of all ground data: settings, land-mask and biome chunks (with biome order taken from the layer tree), river outlines, height-field data, and display settings. Kept in sync from document deltas.
- Tiles are world-aligned, 256 px, at power-of-two zoom levels, keyed `(z, tx, ty)`. The LRU holds about 300 tiles in the worker and about 200 bitmaps on the main thread.
- **Render order per tile:**
  1. Background and base (land or water).
  2. Land mask fill with coast detail.
  3. Biomes in layer order, feathered.
  4. Rivers carved into land.
  5. Water-style regions.
  6. Coast outline and ripples.
  7. Grid.
  8. **Elevation:** terrain.js's existing `paintGround` approach. The flat ground paint is rendered and then lifted and reprojected by the height field. **That is why water, rivers and biomes follow elevation automatically** (decision 7).
- **Priority queue:** visible tiles at the current zoom first, then the neighbors on the pan direction. During a zoom gesture, tiles from the old level are rendered scaled. Jobs are cancelable when the view moves on.
- **Invalidation** uses the change's bounds. For elevation sources, `IHeightField.AffectedBounds` includes the lift.

**geometry.worker**
- A Clipper2 port (a JS/TS port or Clipper2 compiled to WASM, chosen in the phase 4 spike). Holds the chunk geometry, synced from deltas.
- **Jobs:** stroke → touched-chunk results; lasso fill; bucket fill; simplify; river outline.
- Jobs are processed in order. Each result carries the base version of every chunk it read. If a chunk changed meanwhile (for example through undo), the job is recomputed.

**Interop bridge (`SceneBridge`, C#)**
- `IJSInProcessRuntime` (synchronous) for small calls; `byte[]` ↔ `Uint8Array` for geometry.
- Initial load: the server response bytes are passed to TS once and parsed natively. C# deserializes the same bytes.

**Elevation parity:** the C# and TS implementations of the height-field interface are checked against a shared JSON fixture (xUnit plus a Node test script), with a tolerance of 1e-3 m.

### F. Land, water and biomes (replaces polygon land/water)

#### F1. Model
- `MapSettings.BaseIsLand` is chosen in the New Map dialog (decision 3) and changeable later in map settings.
- **One land mask** is the single source of truth for land versus water. Painting water subtracts land, so lakes are holes and the ocean is everything outside the mask.
- The land mask is map-wide, not in a user layer: one coastline. In the layer panel it appears as a fixed "Coastline" row with lock and visibility. Biomes, rivers, objects, titles and elevation are in user layers.
- **Biomes** are `BiomeRegion`s with their own chunks, clipped to land when committed. **They can overlap** (decision 4): drawing order is layer-tree order (section K), then creation order within a layer.
- **Water styles** (swamp, deep ocean) can come later, using the same region mechanism clipped to water.
- **Chunking:** the map is divided into a 32 × 32 world grid sized from the map dimensions. Each chunk stores its part of a region. Boolean operations, undo entries, save payloads and tile invalidation are all proportional to the stroke. Edges that lie on a chunk border are flagged internal and are never outlined or displaced.
- **Storage:** `RegionChunks(Id, MapId, OwnerId, Cx, Cy, Geometry varbinary)`.

#### F2. Tools

| Tool | Behavior |
|---|---|
| Land brush | Drag to add land. |
| Water brush | Drag to remove land. Shift or right-drag inverts. |
| Biome brush | Paints the selected style. A stroke **continues the last biome region painted with the same style on the same layer**; "New region" starts a fresh one. Shift erases from the selected biome region. |
| Lasso | Drag a freehand loop to fill it (Shift cuts). Works for land, water and biomes. |
| Fill | Click a lake to fill it with land. Click an island to cover it with the selected biome (a new region in the active layer). |
| Polygon | The precise click-vertex mode, inside the same tools. |
| Generate | The existing starter land-mass generator outputs geometry that is unioned in. |
| Smooth brush (later) | Chaikin smoothing under the brush. |

- Brush radius is in **screen pixels** (4–400 px) and shown in world units. Optional stabilizer.
- The raster preview is drawn on the overlay. Geometry is computed in `geometry.worker` on release, so input never waits on a boolean operation.

**Commit (geometry.worker, per touched chunk)**
1. Stroke polyline in world meters, simplified with tolerance `r / 8`.
2. `shape = Offset(polyline, r, Round, Round)`, with arc tolerance proportional to `r`.
3. Combine:
   - Land: `land ∪= shape`.
   - Water: `land −= shape`; also `biome −= shape` for every biome touching those chunks (same ChangeSet).
   - Biome paint: `biome ∪= shape ∩ land`. Biome erase: `biome −= shape`.
4. Simplify (tolerance relative to `r`). Drop slivers and holes smaller than `(r / 4)²`.
5. Return the touched chunks as transferable buffers.

**Biome edge blending (decision 4):** in the tile worker, each biome is drawn as:
1. Draw the region mask onto a scratch canvas with `filter = blur(softness)`. Softness is the region's `EdgeSoftness` in meters, with a minimum of about 3 screen px and a maximum of about 40.
2. Fill the texture pattern and apply it through the mask with `destination-in`.
3. Composite it onto the tile.

The cost is paid once per tile per zoom level because tiles are cached. If a browser lacks canvas `filter` support in workers, it falls back to 4–6 concentric inset strokes with decreasing alpha (checked in the phase 4 spike).

#### F3. Coast detail at render time (decision 8)

**Algorithm.** For each coast edge (an outer ring or hole edge, excluding internal chunk-border edges) that intersects the tile plus a margin:

- Recursively displace the midpoint perpendicular to the segment: `offset = (rand − 0.5) · roughness · segmentLength`.
- Stop when a segment is shorter than about 2 px at the tile's zoom.
- **Randomness** comes from `hash(mapSeed, quantized world coordinates of the segment's endpoints, depth)`. Because endpoints never move under midpoint displacement:
  - neighboring tiles agree exactly at their shared edge;
  - deeper zoom levels **refine the same coastline** instead of producing a different one. Zooming in reveals more detail of the shape you already saw.
- Land fill, biome clipping (where it borders the coast), river bank clipping and coast outlines all use the same displaced path in the tile, so everything lines up.

**Cost.**
- Generated vertices ≈ on-screen coast length ÷ 2 px. That is at most about 500 per 256 px tile even for a very ragged coast. Recursion depth is `log2(segment px / 2)`.
- A tile is rendered once per zoom level and cached, in a worker. The expected cost is well under 1 ms per tile, which is negligible next to the texture fills.
- **This is feasible and cheap.** The phase 4 spike confirms the numbers.

**Controls.** `MapSettings.CoastRoughness` (0 = off; default about 0.2), with an optional per-biome edge roughness. Displacement is kept low enough that each offset stays under 25% of the segment, which prevents self-intersection in practice.

**Logic versus picture.** Rules and hit tests (for example "is this water?") use the stored geometry. The displaced coast differs from it by a bounded amount. If a rule ever needs pixel-exact coasts, it can evaluate the displacement at a fixed reference level.

### G. Rivers

**Model:** `River { Id, LayerId, Path blob [(x, y, width)…], Style, Seed, JoinsRiver? }`. The same path engine can later serve roads, walls and borders.

**Drawing**
- Freehand drag from source to mouth (simplified in screen space), or click points.
- **Automatic taper** from source width to mouth width; defaults are relative to the zoom.
- **Tributaries:** an end within snap distance of another river snaps onto that river's centerline and takes on its local width times a factor.
- A mouth extends a little into water.

**Rendering (tiles.worker)**
- Centripetal Catmull-Rom centerline. The variable-width outline is computed in `geometry.worker` on commit and cached, not saved.
- In the tile: draw the land fill, cut the river outline out of it (`destination-out`), then draw bank lines clipped to land. Joins with lakes, the ocean and other rivers are seamless. Bank edges get the same render-time detail as coasts, with lower roughness.
- Minimum on-screen width of about 1.2 px.
- **Follows elevation** (decision 7), because rivers are ground paint and are lifted with it. No flow physics. Waterfalls remain manual (the earlier elevation decision).
- Optional later: a deterministic meander slider.

**Editing:** point handles, width handles, extend from either end, delete a point, split a river.

### H. Server

- **Schema reset (decision 2):**
  - Delete all existing migrations and create one baseline migration for the new model. Drop the dev database.
  - GUID keys; `Layers`, `RegionChunks`, `BiomeRegions`, `Rivers` and `ElevationSources` tables; `Map.Revision`.
  - The merged `PlacedObjects` table (Tree, House, Asset) and `Characters`.
  - No per-vertex `FeaturePoints`: geometry is stored as blobs.
- **Auth:**
  - An `AuthenticationHandler` for `Authorization: Bearer`, with `[Authorize]`.
  - Remove `UserId` and `SessionToken` from DTOs and query strings.
  - Store a SHA-256 hash of the token.
  - The client adds the header through a `DelegatingHandler`.
- **Split `MapController`:** `MapsController`, `SharingController` and `GalleryController`, plus services (`MapQueryService`, `MapChangeService`, `SharingService`, `GalleryService`).
- **Reads:** `AsNoTracking()` and a projection; blobs are passed through as-is. **Brotli** response compression.
- No silent cascades; validate instead.

### I. Breaking up the editor component

The new editor is built in `Pages/Editor/`. The old `MapEditor.*` files, `mapDemo.js` and the old endpoints are deleted as soon as the new page takes over the route (decision 1). There is no legacy route.

```
Pages/Editor/
  EditorPage.razor            (orchestration only, < 300 lines)
  Components/  TopBar  SaveChip  ToolRail  LibraryPanel  LayerPanel (+ LayerRow, virtualized)
               ToolOptions/ (Brush, LandPaint, Biome, River, Elevation, Eraser…)
               Inspectors/ (Object, Character, Title, Biome, River, Elevation)
               RelationshipTree  MapSettingsDialog  NewMapDialog  ShareDialog  ExportDialog
  State/       MapDocument  ChangeSet  History  ChangeTracker  EditorSession
  Tools/       IEditorTool  PlaceTool  ScatterTool  EraseTool  SelectTool  LandPaintTool
               BiomeTool  RiverTool  ElevationRegionTool  TitleTool
  Services/    SaveService  SceneBridge  DialogService
InkAndRealm.Client/ts/
  editor/ (input, scene, renderer, bridge, tools/*)  workers/ (tiles, geometry)
  shared/ (geometryBlob, heightField, assets, generators, terrain)
```

Each `IEditorTool` turns intents into ChangeSets and can be unit-tested without a browser.

### J. Viewer, thumbnails, export

- `MapViewer`, MyMaps and Explore thumbnails, and PNG export all use the same TS scene, renderer and tile worker in read-only mode.
- **Hidden layers are hidden** in the viewer, thumbnails and export (what you see is what you share).
- Export renders tiles at the chosen resolution and stitches them.

### K. Layers (decision 5)

- **Model:** `Layer(Id, ParentId?, Name, Order, Visible, Locked)`. A layer with children is a group, and groups can nest.
  - `Order` is a `double`, so moving a layer between two others takes one write (the midpoint).
  - Every map has at least one layer. New maps start with "Terrain", "Rivers", "Settlements", "Characters" and "Labels", as ordinary deletable layers.
- **Membership:** every object, character, title, biome region, river and elevation source has a `LayerId`. New items go to the **active layer**.
- **What layer order means**, stated in the UI:
  - **Biomes and water styles:** layer order is draw order, which matters because they overlap.
  - **Objects and characters:** always drawn front-to-back by ground position (the 45° camera). Layers control visibility, lock and organization only.
  - **Titles:** always on top; ordered by layer among themselves.
  - **Elevation:** a layer controls visibility and lock of the elevation *sources* (hidden = not applied). Layer order does not affect height (earlier decision).
  - **Rivers:** drawn in the ground paint above biomes.
- **Panel built for thousands of items:**
  - Blazor `<Virtualize>` rows. Groups and layers show **item counts**, maintained incrementally.
  - Individual items are listed only when a layer is expanded, grouped by type ("Trees: 3,412").
  - Search and filter by name, type or style.
  - **Bulk actions:** select all in a layer or group (optionally by type); move the selection to a layer; merge layers; delete a layer (with "move contents to…" or "delete contents"); duplicate a layer; hide or lock a group (applies to its children).
  - Drag-and-drop reordering and reparenting.
  - Canvas multi-select (shift-click, box-select): "Move to layer…" and "Select layer of item".
- **Performance:** visibility and lock changes send one small delta. The scene filters by layer set, and tiles are invalidated only if the layer contains ground paint. The panel re-renders only rows whose counts changed.

### L. Elevation, decoupled (decisions 6 and 7)

**Goal:** authoring can change later (polygon regions today; perhaps a painted heightmap or sculpt brush tomorrow) without touching the renderer, placement rules, picking, or water.

**Interface (C# in Shared, mirrored in TS):**
```csharp
public interface IHeightField
{
    long Version { get; }                       // changes whenever any height changes
    bool IsEmpty { get; }
    float HeightAt(float x, float y);
    bool IsCliff(float x, float y);             // slope steeper than ElevationRules.CliffAngle (60°)
    GroundPick Pick(float flatX, float flatY, float tolerance);   // screen point → visible ground point
    RectF AffectedBounds(RectF changedArea);    // for tile invalidation including lift
}
```

**Sources.**
- `ElevationSource(Id, LayerId, Kind, KindVersion, Data)` keeps each authoring method's data opaque to everything else. Today's polygon regions are `Kind = "region"` (outline, height, angle, per-vertex angles, display overrides, wall style), stored as JSON.
- A future method adds a new `Kind` and a new implementation. Nothing else changes.
- `HeightFieldBuilder` composes all *visible* sources into one `IHeightField`. Today it is just `RegionHeightField`, which wraps the existing `ElevationModel`. Later it could sum or overlay several kinds.

**Rules stay with their kind.** Nesting, overlap and slope-collision rules belong to the region kind's tool and validator (`ElevationRegionTool`), not the editor core. The only shared rule is the cliff rule (`IsCliff`), which consumers call through the interface.

**Authoring today:** `ElevationRegionTool` keeps the click-polygon mode and gains **lasso drawing**, which the input layer supports anyway. Edit handles and per-vertex angles stay as they are.

**Rendering:**
- The terrain overlay in `tiles.worker` takes only `(heightField, display settings, paintGround callback)`. Wall styles and display overrides are looked up from the source through a small `IElevationStyleProvider`, so the renderer does not depend on regions either.
- **Water follows elevation (decision 7):** water, rivers and biomes are part of the flat ground paint that the overlay lifts. No blocking rules between water and elevation.

**Object placement:** objects on cliffs are rejected via `IsCliff`. Objects stand on `HeightAt`.

---

## 5. Phases

Work happens on a long-lived `refactor/editor` branch, merged to `main` at the end of each phase. Since there are no users, a phase may leave features temporarily missing, but `main` always builds.

### Phase 0: Safety, toolchain, baseline (small–medium)
- Fix the `userId` auth bypass (a minimal patch now; full Bearer auth in phase 1).
- `.gitignore`; untrack `artifacts/`, `obj/`, `bin/` and the logs.
- `InkAndRealm.Tests` (xUnit).
- TS and esbuild toolchain with MSBuild and watch integration (an empty bundle is enough to prove the pipeline).
- Dev-only **benchmark map generator** (1k, 5k, 20k and 50k objects; 20 elevation regions).
- **Record baseline numbers in Release.**

**Exit:** bypass closed; toolchain builds with `dotnet build`; baseline numbers written into this document.

**Baseline (old editor, recorded 2026-12-03).** Release server and client, headless Chrome at 1600 × 960, `tools/bench/bench.mjs --route old`, benchmark maps with 20 elevation regions. Load is from navigation to the first full draw. Frames are measured with requestAnimationFrame; `draw` is one `drawMap` call.

| Map | Load cold / warm | Payload | Scenario | FPS | Frame p50 / p95 / max (ms) | Long tasks (longest ms) | drawMap p50 / max (ms) |
|---|---|---|---|---|---|---|---|
| 1k objects | 3.8 s / 3.4 s | 234 KB | pan (fit) | 4.4 | 240 / 280 / 680 | 191 (428) | 34 / 49 |
| | | | hover | 50 | 20 / 20 / 20 | 0 | – |
| | | | wheel zoom ×8 | 10.6 | 20 / 500 / 540 | 12 (545) | 279 / 325 |
| | | | pan (zoomed in) | 2.5 | 420 / 580 / 840 | 194 (619) | 218 / 414 |
| | | | scatter brush hover | 4.5 | 240 / 261 / 680 | 127 (420) | 32 / 65 |
| 5k objects | 6.5 s / 6.4 s | 1,008 KB | pan (fit) | 1.2 | 860 / 2,360 / 2,540 | 200 (1,666) | 77 / 113 |
| | | | hover | 50 | 20 / 20 / 20 | 0 | – |
| | | | wheel zoom ×8 | 3.5 | 20 / 1,260 / 1,820 | 13 (1,832) | 339 / 365 |
| | | | pan (zoomed in) | 0.8 | 1,140 / 2,800 / 3,340 | 204 (2,026) | 269 / 483 |
| | | | scatter brush hover | 0.9 | 1,020 / 2,940 / 3,500 | 135 (2,425) | 73 / 140 |

The 20k and 50k maps were not completed: at under 1 fps each scripted 3 s drag ran for many minutes, and the run was cut off after more than an hour on the 20k map. Already at 5k objects the old editor is far from the targets in section 6 (60 fps, no task over 50 ms), so the larger maps would only add more of the same. Every pointer move during a pan or brush hover redrew the whole map on the main thread.

### Phase 1: Schema reset, document, history, save, auth (large)
- Sections A, B, C, D and H; the `IHeightField` interface (section L); the layer model with a minimal layer list (no bulk actions yet).
- The new `Pages/Editor` skeleton, using a temporary thin adapter to the old `drawMap` for drawing.

**Exit:**
- Autosave never changes UI state or the document.
- Undo works across saves, including undoing a delete; characters and relationships are undoable.
- No JSON cloning.
- PATCH loads only touched rows.

### Phase 2: Renderer, workers, input (large)
- Section E: main-thread scene, renderer and input; `tiles.worker` with the elevation overlay ported to the worker (terrain.js → TS, `OffscreenCanvas`); the delta bridge.
- Delete `mapDemo.js` and the old `MapEditor.*` files. The new page takes the route.

**Exit:**
- 60 fps pan and zoom at 20k objects with elevation present (Release, mid-range laptop).
- No interop on plain pointer moves.
- Main-thread long tasks under 50 ms during a pan.
- Memory stays flat over a 1-hour scripted session.

**Results (new editor, recorded 2026-12-04).** Same setup as the baseline (Release, headless Chrome at 1600 × 960, `tools/bench/bench.mjs --route new`). Headless Chrome paces requestAnimationFrame at 50 Hz, so 50 fps is the ceiling of this measurement. Load runs from navigation (including the ~1.2 s Blazor start) until every visible tile is drawn.

| Map | Load cold / warm | Payload | Pan (fit) | Wheel zoom ×8 | Pan (zoomed in) | Brush hover | Long tasks (longest ms) | Worker tile max (ms) |
|---|---|---|---|---|---|---|---|---|
| 1k objects | 2.0 s / 1.4 s | 278 KB | 50 fps | 50 fps | 50 fps | 50 fps | 0 | 111 |
| 5k objects | 1.5 s / 1.5 s | 1.3 MB | 48.8 fps | 50 fps | 50 fps | 50 fps | 0 | 105 |
| 20k objects | 2.8 s / 2.0 s | 5.0 MB | 49.1 fps | 50 fps | 50 fps | 50 fps | 1 (77, at the start of the first pan) | 112 |
| 50k objects | 3.1 s / 3.5 s | 12.6 MB | 50 fps | 50 fps | 50 fps | 50 fps | 0 | 163 |

On the main thread, a frame's map draw is at most 4.4 ms; tiles render in workers. On the 20k map, the time from the snapshot arriving to a fully drawn view is about 1.4 s (target: < 1.5 s). Three fixes got the load there; before them, the 20k map took 5.5 s and the 50k map 18 s:
- **Object pack.** The browser parses the snapshot JSON and hands C# the placed objects as a compact binary pack (`ObjectPack`). System.Text.Json in the WebAssembly interpreter needed 3.8 s for 20k objects; a source-generated context did not help.
- **Buffered snapshot reads.** Snapshot responses are read buffered, not streamed: streaming took 7 s for 12 MB.
- **Lazy position index.** The C# position index builds on first use.

Not yet measured: memory over a 1-hour session.

### Phase 3: Component breakup, layer panel, viewer and export (medium)
- Sections I, J and K: full layer panel with bulk actions; viewer, thumbnails and export on the new renderer; New Map dialog with Land/Water base; feature parity (characters, relationship tree, titles, sharing, publishing).

**Exit:**
- Old code fully gone.
- The layer panel stays responsive with 20k items across 50 layers.

### Phase 4: Land, water, biomes (large)
- **Spike first (2–3 days):**
  - Clipper2 port options in a worker: 300-point stroke into a 50k-vertex coastline, per chunk.
  - Canvas `filter: blur` in OffscreenCanvas across Chrome, Firefox and Safari.
  - Coast-detail cost per tile.
  - Pick a chunk grid size.
- Then section F.

**Exit:**
- A continent and a village pond can be made with the same tools in under a minute.
- Stroke-to-tile-update under 100 ms with no main-thread frame over 16 ms.
- Overlapping biomes blend.
- Coastlines gain detail on zoom-in without visibly shifting.

**Spike results (recorded 2026-12-04)**
- **Clipper2:** the TypeScript port (`clipper2-ts` 3.0.0, BSL-1.0), in geometry.worker, on integer centimeters. A 300-point brush stroke into a 50k-vertex ragged coastline in one chunk takes 61 ms (`ts/test/regions.test.ts`), the worst case. Ordinary strokes touch a few small chunks and take a few ms. A WASM build isn't needed.
- **Blur:** `filter: blur()` on an OffscreenCanvas 2D context is detected at runtime (`blurSupported()` in groundPainter.ts). Where it's missing, the concentric-stroke fallback is used. Chrome was verified; Firefox and Safari have not been run here.
- **Coast detail:** recursive midpoint displacement per coast edge, hashed from (seed, quantized endpoints, depth). It is the same in both directions, so neighboring tiles and biome edges agree. It stops at about 2 device px, so the cost grows with zoom only for edges in the tile.
- **Chunk grid:** 32 cells on the map's long side (`RegionGrid.CellsPerLongSide`), at least 1 m.

**Exit measurements (headless Chrome, 2026-12-04, tools/bench/e2e.mjs)**
| Criterion | Result |
| --- | --- |
| Continent and pond with the same tools | Starter land mass, a lake (Shift-drag), a land stroke, filling the lake, and two biome strokes take a few seconds of input. Fill refuses the open sea with a message. |
| Stroke to tile update < 100 ms | 41–55 ms from pointer release to the change in the canvas's copy of the map. 51–101 ms to every visible tile redrawn (1600×960 viewport, five runs). |
| No main-thread frame over 16 ms | Longest frame during a stroke 20.2 ms; idle baseline in the same run also 20.2 ms (the headless frame clock), so strokes add nothing. |
| Overlapping biomes blend | Forest and desert overlap with soft (blurred) edges, cut to the coast. The registry's forest and desert textures are still placeholders (`road_5.png`, `road_18.png`). |
| Coast detail on zoom | Shots at zoom 4 and 16 show the same coastline refined. `coast.test.ts` checks that every coarser point stays in the finer outline. |

### Phase 5: Rivers (medium)
- Section G.

**Exit:** a river system with tributaries into the coast, seamless joins, following elevation.

**What was built (2026-12-04)**
- **Canvas (`ts/src/editor/riverTool.ts`, `ts/src/shared/rivers.ts`):**
  - Drawing: drag freehand, simplified at 1.5 px, or click points (Enter or double-click finishes, Backspace removes a point, Esc cancels).
  - Taper: the source is 25% of the mouth width, eased downstream.
  - Extending: dragging from the end of an unselected river extends it, downstream from its mouth or upstream from its source.
  - Joining: a mouth within 12 px of another river snaps onto its centerline and becomes a tributary, 70% of the local width.
  - Reaching water: a mouth at or just short of the sea or a lake is carried about its width into the water.
  - Editing the selected river: point handles, midpoint handles that insert a point, a width handle beside the chosen point, and double-click or right-click to delete a point.
- **C# (`RiverEdits`, `RiverTool`, `RiverInspector`):**
  - Paths are cleaned: 2–2000 finite points, kept within 10% of the map, widths 0.2–500 m.
  - Join cycles are refused.
  - The inspector re-tapers the river from its source and mouth widths, sets the width at the chosen point, detaches it from the river it joins, splits it at a point (the upper part flows into the lower; tributaries follow the nearer part) and deletes it.
  - `DeleteWithCascade` clears `JoinsRiver` on tributaries of a deleted river.
  - The server refuses a river left pointing at a deleted one.
- **Painter:**
  - Water fill: one non-zero path of every visible river, each ring oriented the same way so overlaps don't cancel. It uses the sea's water texture.
  - Banks: a 1-device-px bank line is drawn on a scratch canvas, then cut away by every river's water and by the sea or lakes. Joins and mouths therefore have no line across them.
  - Draw order: rivers are drawn after the coast line, inside `paintFlat`, so they follow elevation.
  - Minimum width: rivers are drawn at least 1.2 device px wide.

**Exit check (tools/bench/e2e.mjs, "Rivers")**
- A main river is drawn into the sea. A tributary runs off the hill and snaps onto it.
- The tributary is extended upstream, with undo and redo.
- The mouth width is set in the inspector. The river is split, then deleted, with undo.
- The rivers and their joins survive save and reload.
- Shots: `rivers` (overview: the tributary crosses the raised hill) and `river-join` (zoom 6: no bank line across the junction).

### Phase 6: Polish (small–medium)
- AOT Release builds; Poisson-disc scatter (no stacking, using the spatial hash); coast ripples; water styles; crash recovery (decision 9, when wanted); conflict UX.

**What was built (2026-12-04)**
- **AOT:** Release publishes set `RunAOTCompilation` (InkAndRealm.Client.csproj). They need the `wasm-tools` workload and take about 5 minutes. `-p:RunAOTCompilation=false` turns it off. The README covers it, including a hazard: a publish shares `obj/Release` with Release builds, so run `dotnet clean -c Release` before running the dev server from a Release build again. Otherwise the runtime fails with "function signature mismatch".
- **Poisson-disc scatter (`PoissonDisc.FillCircle`, `ScatterTool.Stamp`):**
  - Bridson's algorithm over a sparse grid.
  - Seeded with the objects already near the brush (`PositionIndex.Near`) and the ones this stroke just placed, so overlapping dabs and repeated strokes don't stack.
  - Spacing is the brush's density. Small brushes place one object.
- **Coast ripples (groundPainter `paintRipples`):** three thin lines following the coast out into the water (about 4, 8.5 and 14 CSS px, fading). They are drawn on the scratch canvas and cut to the water side of the same detailed coast the fill uses, so they follow elevation like the rest of the ground. Mask chunks just outside a tile are detailed too, because their ripples reach into it.
- **Water styles:**
  - Model: `BiomeRegion.OnWater` (migration `BiomeOnWater`).
  - The biome picker lists the registry's `water` styles other than `lake` under "On water".
  - Geometry: a water style is painted only on water. Land strokes trim water styles, and water strokes trim land biomes; neither touches the other kind. Fill with a water style fills the water area under the cursor, the open sea included.
  - Painter: uses the water texture and keeps it to the water side of the coast.
  - Assets: two draft textures, `water/swamp` and `water/deep-ocean`. They were generated in `tools/assets/art/generate.mjs`, with review sheets in `tools/assets/out/`, and are **not approved** (ASSET_GUIDE: owner approval).
- **Conflict UX:** a 409 shows a banner, "This map was saved from another tab or window", with two choices:
  - "Load the other version" reloads.
  - "Keep my changes" saves over it at the server's revision (`SaveService.OverwriteAsync`). The patch only carries what changed here, so everything else from the other version stays.
- **Crash recovery:** deferred, per decision 9.
- **Fix found on the way (regions.ts):** `applyShape` used to clean each cell's result separately. The corner of a big stroke that only just reached a neighbouring cell was dropped there as "too small" while the neighbours kept their parts. The result was a missing bite whose edges lie on cell borders, where the painter draws no coast. The touched cells are now edited as one block:
  - Merge the owner's pieces, apply the operation, and clean the merged result. Pieces that continue past the block's edge are always kept.
  - Cut the result back into cells and emit only cells whose area changed.

  Two tests were added (`regions.test.ts`), and E2E checks the saved map ("no land stops at a cell border").

**Exit check (tools/bench/e2e.mjs, all passing)**
- "Biomes": a swamp painted across the coast becomes its own region with `onWater` set, and the land is untouched. It survives save and reload.
- "Conflict": a second tab saves first. This tab gets the banner, keeps its changes, and the server ends up with both tabs' trees.
- Shots: `swamp`, `coast-zoom-4` and `coast-zoom-16` (ripples), `conflict`.

**AOT measurements (headless Chrome, tools/bench/bench.mjs, benchmark maps on a land base)**
| Map | Interpreted Release: load cold / warm | AOT: load cold / warm | Long tasks while panning |
| --- | --- | --- | --- |
| 20k objects | 4.0 s / 3.1 s | 3.4 s / 1.9 s | 1 (63 ms) → 0 |
| 50k objects | 4.3 s / 4.0 s | 2.0 s / 1.9 s | 1 (61 ms) → 0 |

The first cold load includes downloading the AOT runtime: 26.9 MB raw, 5.9 MB brotli (`dotnet.native.wasm` 19.3 MB, 4.0 MB brotli). Pan, zoom and hover stay at the headless frame cap (50 fps) on both maps, with and without AOT. Main-thread map draws are at most 3.5 ms.

### Phase 7 (only if measurements demand it): WebGL objects layer
- PixiJS or similar for 50k+ visible sprites. The scene and bridge stay the same.

**Decision (2026-12-04): not needed.** At 50k objects, panning, wheel zoom and hover hold the frame cap, with no long tasks under AOT. Worker tiles render in at most about 200 ms while zooming, off the main thread. Revisit if maps grow well past 50k objects or tile times start to show as blank tiles.

---

## 6. Testing and performance targets

**Unit tests (xUnit)**
- ChangeSet apply/revert; transactions; cascades restored on undo; non-undoable changes.
- ChangeTracker sequence semantics.
- GeometryBlob encode/decode, with a fixture shared with TS.
- `IHeightField` parity fixture shared with TS.
- `RegionHeightField` rules.
- Tools (`PlaceTool`, `ScatterTool`, `SelectTool`) against an in-memory document.

**TS tests:** Vitest for geometry jobs (union, difference, chunk seams), coast-detail determinism (same input → same path; neighboring tiles agree; zoom refinement keeps the coarser points), and the height-field fixture.

**Server integration:** `WebApplicationFactory` plus LocalDB or SQLite. PATCH upsert/delete, re-insert of an undone delete, revision conflict, auth (no token → 401; another user's map → 404), validation rejections.

**Performance checklist** (Release, Chrome Performance panel, benchmark maps)

| Scenario | Target |
|---|---|
| Pan/zoom, 20k objects + elevation | 60 fps; no main-thread task > 50 ms |
| Scatter brush stroke | No frame > 25 ms |
| Land stroke → tiles updated | < 100 ms; main thread unaffected |
| Autosave | No frame > 16 ms; no UI change |
| Initial load, 20k objects | < 1.5 s after download |
| Layer panel, 20k items | Expand/collapse/toggle < 50 ms |
| 1-hour session | Heap stays flat |

---

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Clipper2 port too slow on big coastlines | Chunking bounds the input; it runs in a worker; the spike compares JS and WASM ports |
| `filter: blur` missing in a browser's OffscreenCanvas | Concentric-stroke fallback (checked in the spike) |
| Elevation overlay in tiles (lifted ground crosses tile rows) | Render each tile with the margin from `AffectedBounds`; reuse terrain.js `paintGround`; port it in phase 2, early |
| Worker and main-thread data drift | Both are fed only by document deltas carrying version numbers; a debug build verifies the checksum on demand |
| C# and TS height fields drift | Shared fixture tests |
| Long-lived branch stalls | Phase exit criteria; merge at each phase |
| Tile memory on high-DPI screens | LRU caps scaled by device pixel ratio; bitmaps closed on eviction |

---

## 8. Not in scope
- Real-time collaboration (the revision check only detects conflicts).
- Mobile and touch (Pointer Events make it easier later).
- Water physics or flow direction.
- WebGL, unless phase 2 measurements require it.

---

## 9. Defaults chosen (say if you want any changed)

1. Hidden layers are also hidden in the viewer, thumbnails, export and published maps.
2. New maps start with five ordinary layers: Terrain, Rivers, Settlements, Characters, Labels.
3. A biome stroke continues the last region of the same style on the same layer; "New region" starts another.
4. Coast roughness defaults to 0.2 (0 turns it off), set per map.
5. Autosave runs 2 s after the last change, at most every 20 s while editing.
6. Work happens on a `refactor/editor` branch, merged at phase boundaries.
7. Elevation keeps polygon regions as its first (and for now only) kind, with lasso drawing added.
