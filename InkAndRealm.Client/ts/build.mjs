// Bundles the editor (main thread) and its workers into ../wwwroot/js/dist.
//   node build.mjs            debug: sourcemaps, not minified
//   node build.mjs --release  minified, no sourcemaps
//   node build.mjs --watch    debug + rebuild on change
import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outdir = resolve(here, "../wwwroot/js/dist");
const release = process.argv.includes("--release");
const watch = process.argv.includes("--watch");

/** @type {import("esbuild").BuildOptions} */
const options = {
  absWorkingDir: here,
  entryPoints: {
    "editor": "src/editor/index.ts",
    "tiles.worker": "src/workers/tiles.worker.ts",
    "geometry.worker": "src/workers/geometry.worker.ts",
    // App-wide UI behavior, loaded by wwwroot/index.html.
    "numberScrub": "src/ui/numberScrub.ts",
    // Loaded on demand by Components/GoogleSignInButton.razor.
    "googleSignIn": "src/ui/googleSignIn.ts",
  },
  outdir,
  bundle: true,
  format: "esm",
  target: ["es2022"],
  sourcemap: release ? false : "linked",
  minify: release,
  logLevel: "info",
  legalComments: "none",
};

mkdirSync(outdir, { recursive: true });

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("[ts] watching for changes...");
} else {
  await esbuild.build(options);
}
