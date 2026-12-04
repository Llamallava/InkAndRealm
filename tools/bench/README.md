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
