# Editor benchmarks

Scripted performance runs of the map editor in the locally installed Chrome (headless by default;
it still uses the real GPU). They produce the numbers recorded in `refactor-plan.md`.

1. Build and start the server and the client in Release:
   `dotnet build -c Release`, then `dotnet run -c Release --no-build --launch-profile http` in
   `InkAndRealm.Server` and in `InkAndRealm.Client`.
2. Create benchmark maps (Development environment only). Each call returns the map id and a session
   token for the `benchmark` user:
   `POST http://localhost:5072/api/dev/benchmark-map?objects=20000`
3. `npm install`, then
   `node bench.mjs --maps <id,id,...> --token <sessionToken> --user <userId>`
   (`--headful` shows the browser window).

Each map is measured for cold and warm load (navigation to the first full draw), a 3 s pan drag at
the fitted view, pointer hover, a wheel zoom, and a pan drag zoomed in. `debug.mjs` opens one page
and prints console errors, which helps when a run hangs.
