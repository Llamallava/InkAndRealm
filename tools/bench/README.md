# Editor benchmarks

Scripted performance runs of the map editor in the locally installed Chrome (headless by default;
it still uses the real GPU). They produce the numbers recorded in `refactor-plan.md`.

1. Build and start the server and the client in Release:
   `dotnet build -c Release`, then `dotnet run -c Release --no-build --launch-profile http` in
   `InkAndRealm.Server` and in `InkAndRealm.Client`. Build the editor bundle first
   (`npm run build` in `InkAndRealm.Client/ts`).
2. Create benchmark maps (Development environment only). Each call returns the map id and a session
   token for the `benchmark` user:
   `POST http://localhost:5072/api/dev/benchmark-map?objects=20000`
3. `npm install`, then
   `node bench.mjs --route new --maps <id,id,...> --token <sessionToken> --user <userId>`
   (`--headful` shows the browser window). `--route old` measured the editor before the refactor
   (`/map-demo/{id}`, integer map ids); that editor no longer exists.

Each map is measured for cold and warm load (navigation until every visible tile is drawn), a 3 s
pan drag at the fitted view, pointer hover, a wheel zoom, a pan drag zoomed in, and hovering with
the scatter brush. Every scenario waits until the view is fully drawn again, so slow tile work is
charged to it (`settle ms`). `draws` are main-thread composites of cached tiles; `tiles`,
`tile avg ms` and `tile max ms` are the tiles the workers rendered meanwhile. `debug.mjs` opens one
page and prints console errors, which helps when a run hangs.

## End-to-end checks

Each script makes its own user and exits non-zero on failure; the options are at the top of each file.

- `e2e.mjs`: the whole editor, then the viewer, My Maps and Explore. It paints draft water styles, so
  run `npm run build:drafts` in `tools/assets` first, and `npm run build` afterwards.
- `e2e-walls.mjs` and `e2e-skins.mjs`: walls and fences, and their masonry surfaces.
- `e2e-share.mjs`: GM-only layers, the player link, invited players, and likes, as a GM, a player and a
  visitor in separate browser sessions.
- `e2e-pins.mjs`: pins and notes: the GM drops, writes on and drags a pin; a visitor on the player link
  reads the players' note and never receives the GM's.
- `e2e-gallery.mjs`: gallery pictures and account deletion. It uses up the gallery rate limit for a
  minute, so run it on its own.
