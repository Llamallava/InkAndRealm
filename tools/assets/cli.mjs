#!/usr/bin/env node
// Ink & Realm asset tool. Run from tools/assets:
//   npm run build                 validate everything and write wwwroot/assets/registry.json
//   npm run build:drafts          same, but include drafts so you can try them in the app (never commit this)
//   npm run check                 validate + frozen-file check + registry up to date (run before committing)
//   npm run new -- <type> <style> [variant]          start the next version of an asset as a draft
//   npm run approve -- <type>/<style>/<variant>/v<N> freeze a draft after the owner approves it
//   npm run review -- <type>/<style>/<variant>/v<N> [--compare <key> ...]   render the review sheet PNG
//   node cli.mjs list             list every asset version and its status

import fs from "node:fs";
import path from "node:path";
import {
    MAP_ASSET_ROOT, REGISTRY_PATH, LOCK_PATH, ID_RE,
    scan, verifyLock, checkDefaults, buildRegistry, hashEntry, readLock, readJson, writeJson,
    stableStringify, parseAssetKey, assetDir, assetKey
} from "./lib/registry.mjs";

const [command, ...args] = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith("--")));
const positional = args.filter(a => !a.startsWith("--"));

function fail(message) {
    console.error(`\x1b[31m${message}\x1b[0m`);
    process.exit(1);
}

function report(result, extraErrors = []) {
    const errors = [...result.errors, ...checkDefaults(result), ...extraErrors];
    result.warnings.forEach(w => console.warn(`\x1b[33mwarning\x1b[0m ${w}`));
    errors.forEach(e => console.error(`\x1b[31merror\x1b[0m   ${e}`));
    return errors;
}

function validateAll() {
    const result = scan();
    const errors = report(result, verifyLock(result));
    return { result, errors };
}

function writeRegistry(result, includeDrafts) {
    const registry = buildRegistry(result, { includeDrafts });
    fs.writeFileSync(REGISTRY_PATH, stableStringify(registry) + "\n", "utf8");
    const count = result.entries.filter(e => includeDrafts || e.json.status !== "draft").length;
    console.log(`wrote ${path.relative(process.cwd(), REGISTRY_PATH)} (${Object.keys(registry.types).length} types, ${count} asset versions)`);
    if (includeDrafts) {
        console.warn("\x1b[33mregistry includes DRAFTS: for local testing only. Run `npm run build` before committing.\x1b[0m");
    }
}

const titleCase = (id) => id.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

function emptySvg(width, height) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n</svg>\n`;
}

const commands = {
    list() {
        const result = scan();
        result.entries.forEach(e => console.log(`${e.key.padEnd(44)} ${e.json.status.padEnd(12)} ${e.json.displayName}`));
        if (result.errors.length) console.warn(`(${result.errors.length} validation errors: run check)`);
    },

    build() {
        const { result, errors } = validateAll();
        if (errors.length) fail(`\n${errors.length} error(s); registry not written.`);
        writeRegistry(result, flags.has("--include-drafts"));
    },

    check() {
        const { result, errors } = validateAll();
        if (fs.existsSync(REGISTRY_PATH)) {
            const onDisk = fs.readFileSync(REGISTRY_PATH, "utf8");
            const expected = stableStringify(buildRegistry(result, { includeDrafts: false })) + "\n";
            if (onDisk.replace(/\r\n/g, "\n") !== expected) {
                errors.push("registry.json is out of date or includes drafts: run `npm run build`");
                console.error("\x1b[31merror\x1b[0m   registry.json is out of date or includes drafts: run `npm run build`");
            }
        } else {
            errors.push("registry.json missing");
            console.error("\x1b[31merror\x1b[0m   registry.json missing: run `npm run build`");
        }
        if (errors.length) fail(`\n${errors.length} error(s).`);
        console.log("assets OK");
    },

    new() {
        const [type, style, variant = "default"] = positional;
        if (![type, style, variant].every(id => id && ID_RE.test(id))) {
            fail("usage: npm run new -- <type> <style> [variant]   (ids are lowercase kebab-case, e.g. tree oak, house stone-farmhouse snow)");
        }
        const typeDir = path.join(MAP_ASSET_ROOT, type);
        const typeJsonPath = path.join(typeDir, "type.json");
        if (!fs.existsSync(typeJsonPath)) {
            writeJson(typeJsonPath, { displayName: titleCase(type) + "s", kind: "object", tools: ["point"] });
            console.log(`created ${path.relative(process.cwd(), typeJsonPath)}: edit displayName, kind and tools`);
        }
        const kind = readJson(typeJsonPath).kind;
        const variantDir = path.join(typeDir, style, variant);
        const existing = fs.existsSync(variantDir)
            ? fs.readdirSync(variantDir).filter(n => /^v\d+$/.test(n)).map(n => Number(n.slice(1)))
            : [];
        const next = Math.max(1, ...existing.map(n => n + 1));
        const dir = assetDir(type, style, variant, next);
        fs.mkdirSync(dir, { recursive: true });

        const previousReal = existing.filter(n => n > 0).sort((a, b) => b - a)[0];
        if (previousReal) {
            // Start from the previous version: copy its files, reset status to draft.
            const prevDir = assetDir(type, style, variant, previousReal);
            fs.readdirSync(prevDir).forEach(name => fs.copyFileSync(path.join(prevDir, name), path.join(dir, name)));
            const json = readJson(path.join(dir, "asset.json"));
            json.status = "draft";
            writeJson(path.join(dir, "asset.json"), json);
            console.log(`created ${assetKey(type, style, variant, next)} as a copy of v${previousReal} (draft)`);
            return;
        }

        const base = { schema: 1, kind, status: "draft", displayName: titleCase(style), description: "" };
        if (kind === "texture") {
            writeJson(path.join(dir, "asset.json"), { ...base, texture: { file: "texture.svg", tileMeters: 16 } });
            fs.writeFileSync(path.join(dir, "texture.svg"), emptySvg(512, 512));
        } else {
            const w = 1024, h = 1024;
            writeJson(path.join(dir, "asset.json"), {
                ...base,
                size: { width: 1, depth: 1, height: 1 },
                image: { width: w, height: h, unitsPerMeter: 64, anchor: [w / 2, h - 64] },
                lods: [
                    { file: "lod0.svg", minScreenPx: 96 },
                    { file: "lod1.svg", minScreenPx: 24 },
                    { file: "lod2.svg", minScreenPx: 0 }
                ],
                shadow: "shadow.svg",
                generator: null
            });
            ["lod0.svg", "lod1.svg", "lod2.svg", "shadow.svg"].forEach(f => fs.writeFileSync(path.join(dir, f), emptySvg(w, h)));
        }
        console.log(`created ${assetKey(type, style, variant, next)} (draft) in ${path.relative(process.cwd(), dir)}`);
    },

    approve() {
        const key = parseAssetKey(positional[0]);
        if (!key) fail("usage: npm run approve -- <type>/<style>/<variant>/v<N>");
        const id = assetKey(key.type, key.style, key.variant, key.version);
        const { result, errors } = validateAll();
        if (errors.length) fail(`\nfix the ${errors.length} error(s) above before approving anything.`);
        const entry = result.entries.find(e => e.key === id);
        if (!entry) fail(`${id} not found`);
        if (entry.json.status !== "draft") fail(`${id} is "${entry.json.status}"; only drafts can be approved`);
        const lock = readLock();
        if (lock[id]) fail(`${id} is already locked`);

        entry.json.status = "approved";
        writeJson(path.join(entry.dir, "asset.json"), entry.json);
        const rescanned = scan();
        const fresh = rescanned.entries.find(e => e.key === id);
        lock[id] = hashEntry(fresh);
        writeJson(LOCK_PATH, lock);
        console.log(`approved and froze ${id}`);
        writeRegistry(rescanned, false);
    },

    async review() {
        const { renderReviewSheet } = await import("./lib/review.mjs");
        await renderReviewSheet(positional[0], {
            compare: args.reduce((acc, a, i) => (a === "--compare" && args[i + 1] ? [...acc, args[i + 1]] : acc), []),
            includeDrafts: true
        });
    }
};

if (!commands[command]) {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 11).map(l => l.replace(/^\/\/ ?/, "")).join("\n"));
    process.exit(command ? 1 : 0);
}
await commands[command]();
