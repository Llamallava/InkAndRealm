# Ink & Realm: Product Plan

The living plan for where Ink & Realm is going and why. **Read this at the start of every session**, then
update it when the owner decides something (section 9) or when work finishes (section 10). The other
documents cover specific areas:

- `refactor-plan.md`: the editor architecture (document model, workers, saving, phases 0–6).
- `ASSET_GUIDE.md`: how art assets are drawn, reviewed and approved.
- `ACCOUNTS_SETUP.md`: email and Google sign-in setup.
- `DEPLOYMENT.md`: settings a deployed server and client need.
- `README.md`: features, architecture, and how to run and test the app.

Status markers used below: **[decided]** the owner chose it; **[proposed]** Claude's recommendation,
not yet approved; **[open]** a question for the owner.

Last updated: 2026-12-23.

---

## 0. Where things stand (handoff, 2026-12-23)

Read this first in a new session; section 10 has the history.

**Git.** All work is on branch `launch-prep-and-sharing`, made from `main` and pushed to `origin`.
It is **not merged** and no pull request exists; merging is the owner's call. Two commits on top of
`main`:
1. `917ab3d` Launch fixes, GM-only layers, player links, invites and account-only likes (5.1 B4, B5,
   B6, B9 and parts of B2 and B3; 5.3 item 1).
2. Pins and notes; feet and miles with the 5-foot grid (5.3 items 2 and 3).

The working tree was clean after that commit. Other local branches (`asset-library`,
`high-contrast-cursors`, and so on) are older work and are not part of this.

**Database.** Four migrations on this branch are not on `main`: `MapThumbnails`,
`PlayersLikesAndGmLayers`, `PinsAndNotes`, `MapUnits`. The server applies them at startup
(`Database.Migrate()`). Each one only adds columns or tables with defaults; existing maps keep
meters (`Units = Metric`). They have not been applied to the owner's databases (InkAndRealmDB,
InkRealmPrototype, InkAndRealm_AssetTest); Claude never touches those.

**Tests, all passing on 2026-12-23.**
- `dotnet test`: 168 tests. `npm run typecheck` and `npm test` in `InkAndRealm.Client/ts`: 86 tests.
- Browser tests in `tools/bench/` (see its README): `e2e.mjs` (77+ checks, needs
  `npm run build:drafts` in `tools/assets` first and `npm run build` afterwards), `e2e-walls.mjs`,
  `e2e-skins.mjs`, `e2e-share.mjs`, `e2e-pins.mjs`, `e2e-gallery.mjs` (uses up the gallery rate
  limit for a minute; run it alone).
- How Claude runs them without touching the owner's setup: build with `--artifacts-path` in a
  scratch folder; start the server on http://localhost:5172 with
  `ConnectionStrings__DefaultConnection` pointing at a throwaway LocalDB database
  (`InkAndRealm_E2E_<date>`); create `InkAndRealm.Client/wwwroot/appsettings.E2E.json` with
  `{ "ApiBaseAddress": "http://localhost:5172" }`, build the client with
  `-p:WasmApplicationEnvironmentName=E2E` and run it on https://localhost:7276; pass
  `--client https://localhost:7276 --api http://localhost:5172` to each script. Afterwards delete
  that JSON file, stop both servers, drop the database and rebuild the asset registry. The owner's
  own ports are 5072 (API) and 5216 (client).

**Done so far** (details in 5.1 and 5.3): B4, B5, B6, B9; parts of B2 and B3; 5.3 items 1–3
(player link and GM-only layers, players invited by username, pins and notes, feet and miles with
the 5-foot grid). U1 (except the hex grid), U2, U3 and U4 are done.

**Next, and what each needs.**
- Needs the owner's approval (marked [proposed]): 5.3 item 4, battle-map export, then item 5, a
  phone-friendly viewer. Those finish Tier 1 and the D1 phase.
- Needs an owner decision (section 8): question 2 (launch date and scope), 6 (hosting, which B2 and B7
  wait on) and 7 (guest mode, which is B10).
- Owner's own tasks: B1 (replace the placeholder art), B3's privacy policy and terms text, B7's email
  and Google sign-in accounts.
- Could be done without input: U13 is partly done (the landing page footer mentions dungeon masters;
  the main copy doesn't say "for Dungeon Masters" yet). The CI workflow has never run on GitHub.

**Known limits of what was just built.** Notes are plain text (no rich text, pin colours or notes on
objects). The 5-foot grid coarsens to 10, 25, 50 ft as you zoom out; a grid fixed at 5 ft and a hex
grid are not built. Players see changes only when they reload (live updates are 5.3 item 6).

---

## 1. Goal

- **The goal is active users, not money** [decided 2026-12-20]. The owner wants a real number of
  active users to put on a resume. Revenue is not a goal for now. (Earlier, 2026-12-05, a paid tier
  "maybe later" was mentioned. Treat that as off the table unless the owner brings it back.)
- **Audience: Dungeons & Dragons players, mainly the Dungeon Master (DM)** [decided]. A general fantasy
  map maker is too niche to stand out. The app must still work for anyone who just wants to make a map.
- **Launch:** a public deploy was planned for about early January 2027 (stated 2026-12-05). See
  section 6.0 for whether that date still holds.
- **What counts as an "active user"** [proposed]: a signed-in account that opens a map (to edit or
  view) in a given month (MAU), plus players who open a GM's shared map link. Record weekly and monthly
  numbers from launch day, so the resume line can be backed by data ("X monthly active users, Y maps
  created"). See section 7.4.

## 2. Positioning [decided 2026-12-20]

**"One map for your whole campaign: from the kingdom down to the tavern brawl, with secrets for you and
a link for your players."**

Why this angle, based on what the app already does better than its competitors:

1. **True scale, one map.** Everything is in real meters, from a 2,000 km continent down to 64 px per
   meter. A DM could zoom from a regional map into a village and run a fight on a 5-foot grid in the
   same map. With Inkarnate, Wonderdraft and Dungeondraft, each scale is a separate map (and for
   Wonderdraft and Dungeondraft, a separate program).
2. **NPCs live on the map.** Characters with stories and a relationship web are already built. Campaign
   wikis (World Anvil, LegendKeeper) have this; map painters don't.
3. **Show your players, keep your secrets.** GM-only layers stay on the GM's screen and are never sent
   to anyone else.
4. **Homebrew is the majority.** 59% of DMs in a 2024 poll run their own world (section 4.2). They are
   the people who need to make maps.

What the app should **not** try to be: a virtual tabletop (tokens, dice, initiative, character
sheets). Foundry, Roll20, Owlbear Rodeo and D&D Beyond Maps already do that. Instead, **export into
them** (section 5.3).

---

## 3. What the app is today (snapshot, 2026-12-23)

### 3.1 Stack and architecture
- **Client:** Blazor WebAssembly (.NET 10) for the UI, document, undo and saving; TypeScript (esbuild)
  for the canvas, input and rendering; Web Workers draw ground tiles and objects. AOT in Release.
- **Server:** ASP.NET Core (.NET 10), EF Core, SQL Server. Bearer session tokens. Controllers: Auth,
  Maps, Sharing, Gallery, Dev (benchmarks).
- **Data model** (`InkAndRealm.Shared/Document/Entities.cs`): MapSettings, Layer, PlacedObject,
  Character, Relationship, Title, RegionChunk (land/biome geometry), BiomeRegion, River,
  ElevationSource, Structure (walls and fences), TreeNodePosition. GUID keys; changes save as small
  PATCHes; full undo/redo.
- **Performance:** 50k objects pan and zoom at the frame cap (see `refactor-plan.md`, phases 2 and 6).
- **Tests:** 168 .NET tests and 86 TypeScript tests, all passing on 2026-12-23. End-to-end scripts in
  `tools/bench/`.

### 3.2 What a user can do
- **Accounts:** email and password with confirmation, password reset, Google sign-in.
- **My Maps:** create (name, Land or Water base), rename, delete, search; thumbnails.
- **Editor tools:** Select (box select, move, Ctrl+D duplicate), Place, Scatter brush (Poisson-disc),
  Erase, Land & water painting (brush, lasso, fill, starter land mass), Biomes (overlapping, soft
  edges, water styles), Rivers (tapering, tributaries, editing), Walls & fences (towers, gates, curves,
  true-scale, masonry skins), Raise & lower (elevation regions, cliffs, contours), Edit elevation, Title
  (text labels, can be attached to an object), Pin & notes (a pin or title with a note for players and
  GM notes).
- **Characters:** name, occupation, background, personality; relationships between characters and
  anything on the map; a force-directed relationship tree.
- **Layers:** groups, visibility, lock, GM only (the GM sees it, players never do), item counts, bulk
  actions.
- **Map settings:** background colour, grid on/off, resize, Full colour or Parchment style, units
  (feet and miles, the default for new maps, or meters).
- **Sharing:** a player link (`/m/{code}`) that works until the GM turns it off or replaces it; players
  invited by username, who find the map on My Maps; publishing to the Explore gallery (views, likes from
  signed-in users, search, sort). Hidden and GM-only layers are never sent to viewers.
- **Viewer:** read-only pan and zoom; click a character to read their story and relationships, or a pin
  (or an underlined title) to read its note.
- **Export:** whole-map PNG at 2,048, 4,096 or 8,192 px on the long side.

### 3.3 Art inventory (house style: ink and wash)
- **Approved:** 12 trees, 7 vegetation, 13 buildings (cottage, hovel, tavern, inn, smithy, barn,
  stable, silo, windmill, watermill, watchtower, arena), 3 props (market stall, gallows, scarecrow),
  1 character (villager), land textures (plains, desert, rocky), 5 masonry wall surfaces.
- **Placeholders still in use** (third-party pixel art, **license unknown**, `assets/vendor/`): characters
  noble, peasant, princess, queen, worker; buildings cabin and manor (the "manor" is a picture of a
  well); the forest biome texture.
- **Drafts, not approved:** water styles lake, swamp, deep ocean.
- **Missing entirely:** mountains and hills as objects, castles and keeps, towns/cities as icons for
  big maps, ruins, caves and dungeon entrances, temples and shrines, bridges, docks and ships, roads,
  monsters and creatures.

---

## 4. Research: what D&D players need (2026-12-20)

Sources are listed at the end of this section. Most polls are self-selected (people who follow the
poster), so treat the numbers as directional, not exact.

### 4.1 How DMs run combat: the 5-foot grid dominates
- Sly Flourish YouTube poll, May 2024, 2,800 people: **78% run combat on a 5-foot-square gridded map**,
  14% theater of the mind, 8% abstract distances on a map.
- 2016 DM survey (6,600 people): 63% gridded combat. Players (2018, 2,617 people): 56% prefer the grid.
- **Meaning for us:** any map a DM fights on needs a 5-foot grid that lines up with the art, and
  exports at a known pixels-per-square.

### 4.2 Homebrew worlds are the majority
- May 2024 poll, 4,046 people: **59% run a homebrew world and story**, 23% a published setting with
  homebrew, 15% pre-written campaigns.
- Sept 2023, 3,100 people: 47% use their own homebrew setting, 38% the Forgotten Realms.
- **Meaning for us:** most DMs need maps of places nobody else has drawn. That is our user.

### 4.3 Play is split between online and in person
- Sly Flourish polls: 2019, 70% mostly in person; 2022 (pandemic), 63% online; **2023 (2,900 people),
  46% in person, 41% online, 13% both**.
- Groupfinder 2026 listings: 81% of advertised groups play online (listings skew online).
- Daggerheart GM survey 2025/2026: about a third play only in person.
- **Meaning for us:** support both. Online groups need **VTT export**. In-person groups need **printing
  at 1 inch per 5-foot square** and a **player link that works on a phone or a TV**.

### 4.4 Which virtual tabletops (VTTs) they use
- No current market-wide numbers. Roll20 has about 10 million registered accounts (2022 figure); in
  2020–21, D&D was about 54–60% of Roll20 games.
- Daggerheart GM survey 2026: Foundry 29%, Owlbear Rodeo 19%, Roll20 16% (Roll20 was 36% a year before).
- D&D Beyond Maps (the official VTT) is free for all users and has fog of war.
- **Owlbear Rodeo has a public extension SDK** (MIT, npm) and an extension store. An Ink & Realm
  extension there is a real distribution channel.
- Roll20 imports **Universal VTT** (`.uvtt` / `.dd2vtt`) files: the image plus walls, doors, lights
  and grid size. Foundry imports it with a module. Dungeondraft, Dungeon Fog and Arkenforge export it.
- Grid resolution: Roll20's default is **70 px per square**; 140 px per square is common for sharp
  zoom; print-ready maps use about 300 px per square.

### 4.5 What DMs look for in map tools
- **Fog of war and a player view.** Every DM-focused tool has a GM view that shows everything and a
  player view that shows only what is revealed (D&D Beyond Maps, GM Map, dm-screen.com, Owlbear Rodeo,
  Roll20). Requests seen: edit fog from the player view, layered fog so you don't reveal by accident,
  GM screen on a laptop and the player view on a TV.
- **Pins and notes with secrets.** World Anvil and LegendKeeper let the GM drop pins that link to
  notes, with per-pin or per-layer "GM only" access. LegendKeeper users praise its pins as "so
  intuitive".
- **Overland travel.** Hexcrawl tools (Hexer, Heart of Daggers, HexCrawl VTT) add a hex grid, party
  position, travel time by terrain, and a player map next to a DM-only labeled map. The D&D rules
  measure overland travel in miles: about 24 miles a day at a normal pace (18 slow, 30 fast), and
  the Dungeon Master's Guide uses 1-mile hexes for a province and 6-mile hexes for a kingdom.
- **The most reused battle maps** (vendor and blog lists, not survey data): tavern, forest road
  ambush, camp, cave or dungeon, town square or street, river crossing or bridge, a great hall.
  Taverns need **interiors**, which the app doesn't have.
- **Prep time is short.** 2020 poll, 3,663 people: 43% prepare an hour or less for a four-hour game,
  only 29% three hours or more. **Speed matters more than control**: templates, generators and
  "good enough in two minutes" beat precise tools for most DMs.
- **Competitor notes:** Inkarnate is the most common general map maker (free tier exports at 2K;
  paid plans add 8K and more assets); a known complaint is lag on big maps, which is our strength.
  Wonderdraft (one-time purchase) is liked for world maps, Dungeondraft for battle maps and buildings,
  Dungeon Scrawl for dungeons, Watabou's free generators for cities.

### 4.6 Sources
- Sly Flourish poll archive: <https://slyflourish.com/facebook_surveys.html>
- Sly Flourish 2016 DM survey: <https://slyflourish.com/2016_dm_survey_results.html>
- Sly Flourish, The Hard Parts of Running D&D: <https://slyflourish.com/hard_parts_of_dnd.html>
- Daggerheart GM tools survey 2025: <https://www.daggerheartdispatch.com/daggerheart-gm-tools-survey-2025/>
- Daggerheart 2026 survey: <https://www.daggerheartdispatch.com/daggerheart-2026-survey/>
- Groupfinder 2026 matchmaking data: <https://groupfinder.gg/library/is-dnd-still-king-a-deep-dive-into-groupfinders-2026-matchmaking-data>
- D&D share of Roll20 games (2020): <https://www.belloflostsouls.net/2020/10/dd-accounts-for-more-than-60-percent-of-roll20-games.html>
- D&D Beyond Maps fog of war: <https://dndbeyond-support.wizards.com/hc/en-us/articles/46385202659732-Fog-of-War>
- D&D Beyond Maps free to all: <https://dungeonsanddragonsfan.com/dnd-beyond-maps-vtt/>
- Roll20 Universal VTT support: <https://help.roll20.net/hc/en-us/articles/41643201127831-Universal-Virtual-Tabletop-UVTT-Support>
- Universal VTT in Dungeondraft: <https://dungeondraft-encyclopaedia.gitbook.io/guide/final-steps/exporting-your-map/universal-vtt>
- Roll20 map resolution guidance: <https://roll20partners.zendesk.com/hc/articles/10269565409175>
- Owlbear Rodeo SDK: <https://github.com/owlbear-rodeo/sdk> and <https://extensions.owlbear.rodeo>
- GM Map (player view, fog): <https://community.obsidian.md/plugins/gm-map>
- dm-screen.com (second screen reveal): <https://www.dm-screen.com/>
- World Anvil maps (GM-only pins): <https://www.worldanvil.com/learn/map-making/maps>
- LegendKeeper for RPGs: <https://www.legendkeeper.com/rpgs>
- Hexcrawl tools: <https://github.com/wvaske/hex-crawl-app>, <https://heartofdaggers.com/support-articles/getting-started-hex-crawl/>, <https://hexermap.com/features/point-crawl>
- Most reused battle maps: <https://makemythic.com/blog/best-dnd-battlemap-locations/>, <https://www.texttotabletop.com/blog/new-dm-battle-maps>
- Inkarnate plans: <https://inkarnate.com/faq>, <https://feedback.inkarnate.com/changelog/new-base-plan-and-more>
- Map tool roundups: <https://startplaying.games/blog/posts/best-8-ttrpg-digital-mapmaking-tools>, <https://arcaneeye.com/dm-tools-5e/dnd-map-makers/>
- r/battlemaps self-promotion rules (third-party summary): <https://www.threadotter.com/subreddit-rules/battlemaps>

---

## 5. Gap analysis: what the app still needs

### 5.1 Launch blockers (needed before strangers use it, D&D or not)

Status on 2026-12-20: **B4, B5, B6 and B9 are done; B2 and B3 are partly done** (what's left is in each
row). B1 is decided (placeholders go before launch) but not done; B7, B8 and B10 are not started.

| # | Gap | Why it matters | Where |
|---|---|---|---|
| B1 | **Placeholder art with unknown licenses** is still served (5 characters, cabin, manor, forest texture). | Publishing someone else's art without a license is a legal risk. | `wwwroot/assets/vendor/`, ASSET_GUIDE 9.4 |
| B2 | **No production deployment**: no hosting, HTTPS, domain or database backups. *Done: CORS origins and the client's API address are settings; a CI workflow exists but has not run on GitHub yet.* | Can't launch. | `DEPLOYMENT.md`, `.github/workflows/ci.yml` |
| B3 | **No privacy policy or terms.** *Done: users can delete their account from Account settings.* | Expected once you collect emails (users can ask for their data to be deleted), and Google's sign-in consent screen asks for a privacy policy link. | — |
| B4 | *Done.* **Known-vulnerable packages**: updated; `dotnet list package --vulnerable` reports none. | Flagged by `dotnet` restore. | Server and Client csproj |
| B5 | *Done.* **Likes could be inflated.** They now need an account and count once per account. Views need no account and are only limited to 30 a minute per address, so view counts stay approximate. | Gallery rankings could be gamed. | `LikeService`, `GalleryController` |
| B6 | *Done.* **The Explore page downloaded every listed map in full** to draw thumbnails. The author's browser now uploads a picture on publishing, and My Maps renews it after edits. Until it's renewed, Explore draws that card from the map as before, so nothing since hidden is ever shown. | Slow and expensive once the gallery has real maps. | `ThumbnailService`, `GalleryThumbnails`, `Explore.razor` |
| B7 | **Email and Google sign-in are not configured** for production (SMTP provider, sending domain, Google OAuth "published" status). | Sign-up confirmation emails won't arrive. | `ACCOUNTS_SETUP.md` |
| B8 | **No usage analytics or error reporting.** | The goal is a user count you can prove. You need to measure it from day one. | — |
| B9 | *Done.* **README described the old app**; rewritten. | It's the first thing a recruiter or visitor reads on GitHub. | `README.md` |
| B10 | **Must sign in before trying anything.** | Every sign-up wall loses visitors. At least let people open a sample map in the viewer and try the editor on a demo map without saving. | `Home.razor`, `EditorPage` |

### 5.2 Things that don't work the way a D&D user would expect

| # | Today | What a DM expects |
|---|---|---|
| U1 | *Done (5.3 item 3), except the hex grid.* All distances are in **meters**; the grid steps through 1, 2, 5, 10 m as you zoom. | **Feet and miles** (D&D's units) and a **fixed 5-foot grid** (1.524 m) that lines up with the art. Optionally a hex grid at 1-mile or 6-mile size. |
| U2 | *Done (5.3 item 1).* A share code **expires after 7 days** and the dialog shows a code, not a link. | **A permanent link** to paste in Discord, that the GM can turn off. Campaigns run for months. |
| U3 | *Done, except that players have to reload to see a change (live updates are 5.3 item 6).* Hiding a layer hides it **from the GM too**. Viewers get a snapshot when they open the page. | **GM-only layers** that the GM still sees, and a player view that updates when the GM reveals something. |
| U4 | *Done (5.3 item 2).* Titles have **no description**, and in the viewer **only characters can be clicked**. (The original spec in `Functional Requirements.txt` had title descriptions.) | **Pins and notes on places**, readable by players when not secret. |
| U5 | No distance **measuring** tool, no **scale bar**, no compass or frame. | Measure travel distance in miles and days; a scale bar on exports. |
| U6 | Export is the **whole map** at a fixed long side; the grid in the export is whatever the editor shows. | Export **a chosen area** at **N pixels per 5-foot square** (70/140/300), with or without the grid, for a VTT or for print; **Universal VTT** export with walls. |
| U7 | Objects **can't be rotated** (the data already stores `Rotation`). | Rotate buildings to face a road. |
| U8 | No **roads or paths**. | Roads are on nearly every regional and town map. |
| U9 | No mountains, hills, castles, ruins, caves, temples, bridges, ships. | A continent or kingdom map looks empty without them. |
| U10 | No **building interiors**. | The tavern is the most reused battle map. |
| U11 | No way to **duplicate a map**, no **templates** or sample maps, no first-run guidance. | DMs prep in under an hour; a ready-made village or region to start from matters. |
| U12 | The viewer is **desktop-oriented** (touch is out of scope in `refactor-plan.md`). | Players open the link on a phone at the table. Viewing (pan, pinch-zoom, tap a pin) must work on a phone. |
| U13 | The landing page and gallery talk about "worldbuilders"; nothing says D&D. | Say "for Dungeon Masters" on the landing page, with D&D examples. |

### 5.3 D&D features, in priority order [proposed]

Ordered by (value to DMs) ÷ (effort), and by how much each one brings in **more users** (players
following a link count).

**Tier 1: "Table-ready" (the D&D wedge, smallest set that makes the pitch true)**
1. **Player link and GM-only layers.** *Done 2026-12-20.* A permanent, revocable link per map
   (`SharingService`), a GM-only flag per layer (`Layer.GmOnly`, inherited by groups), and players
   invited by username (`PlayerService`). The player view never receives GM-only content or layer
   names (`MapQueryService.RemoveHidden`). Layers the GM hides with the eye stay hidden from players
   too, so nothing hidden before this change became visible.
   Every player who opens a link is a potential user: this is the main growth loop.
   Possible next steps, not built: telling a player they were invited (they find the map on My Maps),
   and a "view as player" button in the editor.
2. **Pins and notes.** *Done 2026-12-23.* A pin is a title drawn as a map pin (`Title.Pin`), so pins
   get placing, dragging, layers and GM-only hiding from titles. Every title or pin has a note players
   read by clicking it in the viewer (`Title.Note`) and GM notes (`Title.GmNote`) that the player
   view never receives (`MapQueryService`). A pin on a GM-only layer is hidden from players entirely.
   New Pin tool (N); titles and pins can now be clicked and dragged with Select. Notes are plain text.
   Possible next steps, not built: rich text, pin colours or icons, and notes on objects.
3. **D&D units and the 5-foot grid.** *Done 2026-12-23.* `MapSettings.Units`: new maps are
   Imperial (feet and miles), maps made before stay Metric, and Map settings switches between them.
   The world stays in meters; every distance shown or typed (zoom readout, map size, wall, river and
   elevation inputs, drawing labels, contour spacing) follows the map's units (`MapScale` in C#,
   `shared/units.ts` in TypeScript). In feet the grid's finest step is the 5-foot square, then 10, 25,
   50 … feet and whole miles, all lined up with the map's origin.
   Possible next steps, not built: a hex grid (1 or 6 miles), and a grid fixed at 5 feet at every zoom
   for battle maps (today it coarsens as you zoom out).
4. **Battle-map export.** Pick an area, choose pixels per square (70, 140, 300), grid on or off,
   PNG out. Then **Universal VTT** (`.dd2vtt`) with walls taken from structures (castle walls
   already exist as geometry).
5. **Mobile-friendly viewer.** Touch pan and pinch zoom, tap pins, readable on a phone.

**Tier 2: "Run the campaign on it"**
6. **Reveal / fog of war** on the player view: the GM paints areas revealed, players see the rest
   as unexplored parchment. Live updates (polling first; SignalR later) so the TV at the table
   changes when the GM reveals.
7. **Measure tool** with travel time (D&D paces: 18/24/30 miles a day) and a scale bar.
8. **Hex grid overlay** (1-mile and 6-mile) for hexcrawls; party marker.
9. **Roads and paths** (the river path engine already supports a path with width).
10. **Overland assets:** mountains and hills (ASSET_GUIDE 7a), castles, town icons for big maps,
    ruins, caves, bridges, ships.
11. **Templates and sample maps:** a starter village, a crossroads with a forest road, a coastal
    town. "Duplicate map".

**Tier 3: "Every scale"**
12. **Building interiors / battle maps**: floors, walls, doors and furniture at true scale (structures
    and true scale make this a natural next step). Start with a tavern kit.
13. **Encounter-friendly NPCs:** link a character to a D&D Beyond / stat block URL; monster and
    creature art.
14. **Image import:** upload an existing map image as a layer to trace or annotate (brings in DMs who
    already have maps).
15. **Owlbear Rodeo extension** (and later a Foundry module) that opens an Ink & Realm map directly.
16. **Session log / timeline:** dated notes per session pinned to places, which players could write
    too (76% said players should summarize the previous session; Sly Flourish poll, March 2026,
    2,200 people).

**Not planned:** dice, initiative, tokens on a live table, character sheets (that's a VTT's job).

### 5.4 General map-maker gaps (for non-D&D users too)
- Label styling: fonts, curved labels along a path, colours (titles are one font today).
- Rotation (U7), copy and paste between maps, duplicate map (U11).
- Frames, compass rose, scale bar, legend (U5).
- Crash recovery of unsaved edits (deferred in `refactor-plan.md`, decision 9).
- Coast and biome art: the forest texture is a placeholder; water styles are drafts.

---

## 6. Roadmap [proposed]

### 6.0 About the January 2027 date
Today is 2026-12-20. Section 5.1 alone (licenses, hosting, legal, analytics, thumbnails) is about one
to two weeks of work for one person, and Tier 1 (section 5.3) is several more weeks. **Recommendation:**
- **Soft launch in January** with the launch blockers fixed and Tier 1 items 1–3 (player link with
  GM-only layers, pins and notes, feet and the 5-foot grid). Show it to a few DMs you know and one or
  two Discord servers, and collect feedback.
- **Public push (Reddit and so on) when Tier 1 is complete**, probably February–March 2027. A first
  impression on r/DMAcademy only happens once.

### 6.1 Phases
| Phase | Contents | Exit check |
|---|---|---|
| **L0 Launch readiness** | B1–B10 from 5.1 | A stranger can sign up, make a map and share it on the live site; MAU is being counted. |
| **D1 Table-ready** | Tier 1 (5.3 items 1–5), landing page copy for DMs (U13) | A DM can make a village, hide the bandit camp, send a link, and players read the pinned notes on a phone; export a 140 px/square battle map. |
| **D2 Campaign** | Tier 2 (items 6–11) | A DM runs a hexcrawl session: reveal as the party travels, measure a day's travel. |
| **D3 Every scale** | Tier 3 (items 12–16) | A tavern interior inside a town map, exported to a VTT. |

Asset work continues alongside, prioritised by D&D use: mountains and hills, castle and keep, ruins,
cave entrance, bridge, roads; then interiors. Replace the unlicensed placeholders first (B1).

---

## 7. Growth plan (getting active users)

### 7.1 Built-in loops
- **Player links:** every DM brings 3–5 players (39% of tables have four players, 28% five; Sly
  Flourish 2022, 4,400 people). Players see "Made with Ink & Realm, make your own" in the viewer.
- **Weekly return:** a DM who runs a campaign on the map opens it every session. Campaign features
  (pins, reveal, session notes) are what turn a one-time visitor into a monthly active user.
- **Exports carry a small credit** (optional to remove) and the gallery is public.
- **Link previews:** sharing a map link in Discord or Reddit should show the map image. A Blazor
  WebAssembly page can't do this by itself; the server needs to answer `/view/{id}` and `/m/{link}`
  with Open Graph tags and a stored preview image (the same image as B6's thumbnail).

### 7.2 Channels
- Reddit: r/DMAcademy, r/dndmaps, r/battlemaps, r/worldbuilding, r/DnD, r/inkarnate. Many ban
  self-promotion or allow it only with mod permission or in set threads; read each sub's rules and
  post maps (with the tool named) rather than ads.
- Discord servers for DMs and map makers.
- Owlbear Rodeo extension store (5.3 item 15).
- Personal network: DMs you know are the first testers.

### 7.3 What to say
Lead with the DM's problem, not the engine: "Make the village, hide the secrets, send your players
the link." Show the zoom from region to tavern brawl in a short video or GIF.

### 7.4 Measure it
- Server-side counts: sign-ups, maps created, maps edited per day, distinct users per day/week/month,
  player-link opens. A small admin page or SQL query is enough.
- Page analytics: a privacy-friendly tool (for example Plausible or self-hosted Umami) for visits and
  where they came from.
- Keep a dated log of the numbers here (section 10) for the resume.

---

## 8. Open questions for the owner

Questions 1, 3, 5 and 8 were answered on 2026-12-20 and question 4 on 2026-12-23 (section 9); the
numbers are kept.

2. Launch: soft launch in January with L0 + D1 items 1–3, public push after D1 (section 6.0)? Or a
   different date?
6. Hosting: undecided, and the budget is very low (owner, 2026-12-20). Until it's chosen, don't build
   anything that assumes a provider. SQL Server is the part most likely to cost money.
7. Do you want a guest mode (try the editor without an account; sign up to save)?

---

## 9. Decisions log

Newest first. Add an entry whenever the owner decides something.

- **2026-12-23:** Pins and notes approved as the next feature (5.3 item 2).
- **2026-12-23:** New maps default to feet and miles, as D&D uses them, with meters as an option
  (5.3 item 3). The engine stays in meters underneath.

- **2026-12-20:** Positioning approved ("one map for your whole campaign"), with GM-only layers and a
  permanent player link as the first D&D feature. Players with an account should also be invitable
  without a link.
- **2026-12-20:** Liking a map needs an account.
- **2026-12-20:** Hosting is undecided and the budget is very low; work continues without assuming a host.
- **2026-12-20:** All placeholder art will be gone before launch.
- **2026-12-20:** The goal is active users for a resume, not money. Target D&D players (mainly DMs);
  keep general map making. This file was created to hold the plan across sessions.
- **2026-12-20:** Walls & fences (structures) approved and merged (see ASSET_GUIDE 13).
- **2026-12-05:** Public deploy planned for about early January 2027; D&D/TTRPG GMs leaned toward as
  the audience.
- **2026-12-03:** Editor refactor decisions (see `refactor-plan.md` section 1).

## 10. Progress and session log

Newest first. One or two lines per session: what was done, what's next.

- **2026-12-23:** Branch `launch-prep-and-sharing` committed (not pushed). Built 5.3 item 2, pins and
  notes (migration `PinsAndNotes`, `e2e-pins.mjs`) and 5.3 item 3, feet and miles and the 5-foot grid
  (migration `MapUnits`). Committed as the branch's second commit and the branch pushed; section 0
  written as a handoff. Next: 5.3 item 4 (battle-map export) and the rest of Tier 1, which are
  [proposed] and need approval.

- **2026-12-20 (evening):** Built 5.3 item 1: GM-only layers, permanent player link, players invited by
  username. Likes need an account (B5 done). New migration `PlayersLikesAndGmLayers` and
  `e2e-share.mjs`. Next: 5.3 item 2 (pins and notes), which needs approval, as do the other
  [proposed] items.
- **2026-12-20 (later):** Launch blockers that needed no decision: B4, B6 and B9 done; B2, B3 and B5
  partly (see 5.1). New `MapThumbnails` table (migration applies when the server next starts), new
  `e2e-gallery.mjs`. Nothing marked [proposed] was started. Next: owner answers section 8.
- **2026-12-20:** Code review of the whole app, D&D research, and this plan written. Tests: 136 .NET
  and 78 TypeScript, all passing. Next: owner answers section 8, then start L0.
