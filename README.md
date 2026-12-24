# Ink & Realm

Ink & Realm is a fantasy map maker that runs in the browser. Paint coastlines, forests and rivers, raise hills and cliffs, draw castle walls, place villages, and fill them with characters who have stories and relationships. Then publish the map or share it privately.

Maps are measured in real meters, so one map can hold both a wide region and the buildings of a single village. The client is Blazor WebAssembly with a TypeScript canvas renderer; the server is ASP.NET Core with SQL Server.

---

## Features

### Editor tools

| Key | Tool | What it does |
|---|---|---|
| `V` | Select | Click to select and open, drag to move, Shift-drag to select an area |
| `P` | Place | Place one object or character where you click |
| `B` | Scatter | Paint many objects at once, evenly spaced |
| `E` | Erase | Brush over things to remove them |
| `L` | Land & water | Paint land, or water for seas, lakes and bays |
| `F` | Biomes | Paint forests, plains and deserts with soft edges |
| `R` | Rivers | Draw rivers that taper and join as tributaries |
| `W` | Walls & fences | Draw castle walls, town walls, palisades and fences to true scale, with towers and gates |
| `H` | Raise & lower | Outline a hill, plateau or basin; steep edges are drawn as cliffs |
| `G` | Edit elevation | Reshape raised or lowered ground and change its height and slopes |
| `T` | Title | Add a text label to the map or name something on it |
| `N` | Pin & notes | Drop a pin with notes for players and notes only the GM sees |

Other shortcuts:

| Key | Action |
|---|---|
| `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) | Undo / redo |
| `Ctrl+D` | Duplicate the selection |
| `Ctrl+A` | Select everything visible (with the Select tool) |
| `Delete` or `Backspace` | Delete the selection |
| `[` `]` | Smaller / larger brush |
| `+` `-` `0` | Zoom in, zoom out, fit the map to the screen |
| `Ctrl+S` | Save now (changes also save on their own) |
| `Esc` | Cancel, close or deselect |

### Everything else

- **Layers:** groups, visibility, locking and bulk actions.
- **Characters:** name, occupation, background and personality, plus relationships with other characters or anything on the map, shown as a draggable relationship tree.
- **Two styles:** full colour or parchment.
- **Units:** new maps show feet and miles, with a 5-foot grid square when you zoom in; any map can switch to meters in Map settings.
- **Sharing:** send players a private link that works until you turn it off, invite them by username, or publish to the public Explore gallery. Viewers never receive anything on a layer that is hidden or marked GM only.
- **Pins and notes:** a pin, or any title, can carry a note players read by clicking it, and GM notes that are never sent to players.
- **Viewer:** read-only pan and zoom; click a character to read their story, or a pin to read its note.
- **Export:** the whole map as a PNG, up to 8,192 px on the long side.
- **Accounts:** email and password with confirmation and reset, or Google sign-in.

---

## How it's built

| Part | Technology |
|---|---|
| Client | Blazor WebAssembly (.NET 10), compiled ahead of time for release |
| Renderer | TypeScript on HTML canvas, with Web Workers drawing map tiles; bundled by esbuild |
| Server | ASP.NET Core Web API (.NET 10) |
| Database | SQL Server through Entity Framework Core |
| Sign-in | Session tokens, BCrypt password hashing, optional Google sign-in |

A few design points:

- **Editing and drawing are separate.** C# owns the map document, undo history and saving. TypeScript owns the canvas and input, so moving the pointer doesn't wait on .NET.
- **Saves are small.** The client tracks what changed and sends only that, with a revision number that catches edits made in another tab.
- **Large maps stay smooth.** Workers draw the map in cached tiles. The benchmark results for maps of up to 50,000 objects are in [refactor-plan.md](refactor-plan.md).

```
InkAndRealm.Client/     Blazor client: pages, editor UI, and the TypeScript renderer in ts/
InkAndRealm.Server/     API: controllers, services, database and migrations
InkAndRealm.Shared/     Map document, change tracking and API models used by both sides
InkAndRealm.Tests/      .NET tests
tools/assets/           Checks, builds and reviews the map artwork
tools/bench/            Performance benchmarks and end-to-end browser tests
```

---

## Running locally

You need:

- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- [Node.js](https://nodejs.org/) (the client build uses it to bundle the TypeScript)
- SQL Server, SQL Server Express or LocalDB

**1. Point it at your database.** The default connection string in `InkAndRealm.Server/appsettings.json` expects SQL Server on `localhost` with Windows sign-in. The server creates the database and its tables when it first starts.

**2. Start the server**, which runs at `http://localhost:5072` with Swagger at `/swagger`:

```bash
dotnet run --project InkAndRealm.Server --launch-profile http
```

**3. Start the client** in a second terminal, then open `http://localhost:5216`:

```bash
dotnet run --project InkAndRealm.Client --launch-profile http
```

In VS Code, the `watch-all` task runs both and rebuilds as you edit.

**Signing up without an email provider:** confirmation emails are written to the server's console instead of being sent. Copy the link from there. [ACCOUNTS_SETUP.md](ACCOUNTS_SETUP.md) covers real email and Google sign-in.

### Tests

```bash
dotnet test InkAndRealm.Tests

cd InkAndRealm.Client/ts
npm install
npm run typecheck
npm test
```

End-to-end browser scripts are in `tools/bench/` and need the server and client running.

### Publishing

Release builds of the client are compiled ahead of time to WebAssembly, which takes about 5 minutes and needs the WebAssembly tools (`dotnet workload install wasm-tools`):

```bash
dotnet publish InkAndRealm.Client -c Release -o <folder>
```

Add `-p:RunAOTCompilation=false` for a quick publish without that step. Publishing shares `obj/Release` with ordinary Release builds, so run `dotnet clean InkAndRealm.Client -c Release` before running the client from a Release build again.

[DEPLOYMENT.md](DEPLOYMENT.md) lists the settings a deployed server and client need.

---

## More documentation

- [refactor-plan.md](refactor-plan.md): the editor's architecture and performance results
- [ASSET_GUIDE.md](ASSET_GUIDE.md): how map artwork is drawn, checked and approved
- [ACCOUNTS_SETUP.md](ACCOUNTS_SETUP.md): email and Google sign-in
- [DEPLOYMENT.md](DEPLOYMENT.md): production settings
