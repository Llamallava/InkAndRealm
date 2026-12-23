// Entry point of the editor bundle (wwwroot/js/dist/editor.js), imported by Blazor as an ES module:
//   var module = await JS.InvokeAsync<IJSObjectReference>("import", "./js/dist/editor.js");
//   var editor = await module.InvokeAsync<IJSObjectReference>("createEditor", element, options, dotnetRef);
// The returned object's methods are the C# API (see Editor).

import { AssetRegistry, RegistryJson } from "../shared/assets";
import { MapMirror } from "../shared/mirror";
import type { MapSnapshot } from "../shared/types";
import { Editor, EditorOptions, sinkFromDotNet } from "./editor";
import { AssetImages } from "./images";
import { renderMapImage } from "./mapImage";

export { Editor } from "./editor";
export { installSaveHooks } from "./saveHooks";
export { splitSnapshot } from "../shared/objectPack";
export { createProfileEditor } from "./profileEditor";

let registryPromise: Promise<RegistryJson | null> | null = null;

function loadRegistry(baseUri: string): Promise<RegistryJson | null> {
  if (!registryPromise) {
    registryPromise = fetch(new URL("assets/registry.json", baseUri), { cache: "no-cache" })
      .then((response) => (response.ok ? (response.json() as Promise<RegistryJson>) : null))
      .catch((err) => {
        console.warn("Asset registry could not be loaded; placeholders will be drawn.", err);
        registryPromise = null;
        return null;
      });
  }
  return registryPromise;
}

export async function createEditor(
  element: HTMLElement,
  options: EditorOptions | null,
  dotnet: { invokeMethodAsync(method: string, ...args: unknown[]): Promise<unknown> } | null,
): Promise<Editor> {
  const opts = options ?? {};
  const baseUri = opts.baseUri ?? document.baseURI;
  const registry = await loadRegistry(baseUri);
  const editor = new Editor(element, { ...opts, baseUri }, registry, sinkFromDotNet(dotnet));
  // For benchmarks and debugging in the console.
  (window as unknown as { inkAndRealmEditor?: Editor }).inkAndRealmEditor = editor;
  return editor;
}

let thumbnailImages: AssetImages | null = null;

const parseSnapshot = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as Partial<MapSnapshot>;

async function loadForThumbnail(snapshot: Partial<MapSnapshot>): Promise<{ mirror: MapMirror; registry: AssetRegistry; images: AssetImages }> {
  const baseUri = document.baseURI;
  const registry = new AssetRegistry(baseUri);
  registry.set(await loadRegistry(baseUri));
  const mirror = new MapMirror();
  mirror.load(snapshot);
  thumbnailImages ??= new AssetImages(baseUri);
  return { mirror, registry, images: thumbnailImages };
}

// Draws a map (snapshot JSON bytes) into a canvas, fitted: the map cards of My Maps and Explore.
// The canvas's width and height attributes are its CSS size; it is drawn at device resolution.
export async function renderThumbnail(target: HTMLCanvasElement | string, bytes: Uint8Array): Promise<{ characters: number; objects: number } | null> {
  const canvas = typeof target === "string" ? (document.getElementById(target) as HTMLCanvasElement | null) : target;
  if (!canvas) return null;
  const { mirror, registry, images } = await loadForThumbnail(parseSnapshot(bytes));
  const cssWidth = Number(canvas.dataset.cssWidth ?? canvas.width);
  const cssHeight = Number(canvas.dataset.cssHeight ?? canvas.height);
  canvas.dataset.cssWidth = String(cssWidth);
  canvas.dataset.cssHeight = String(cssHeight);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.round(cssWidth * dpr), height = Math.round(cssHeight * dpr);
  const image = await renderMapImage(mirror, registry, images, { width, height, titles: true, titlePx: 9 * dpr });
  if (image && canvas.isConnected) {
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
  }
  return { characters: mirror.characters.size, objects: mirror.objects.size };
}

// The stored picture of a published map: the same drawing as renderThumbnail, encoded for upload,
// with the revision of the map it shows. JPEG where the browser can't write WebP (Safari).
export async function drawGalleryThumbnail(bytes: Uint8Array, width: number, height: number): Promise<{ revision: number; type: string; data: Uint8Array } | null> {
  const snapshot = parseSnapshot(bytes);
  if (snapshot.revision === undefined) return null;
  const { mirror, registry, images } = await loadForThumbnail(snapshot);
  const image = await renderMapImage(mirror, registry, images, { width, height, titles: true, titlePx: 18 });
  if (!image) return null;
  let blob = await image.convertToBlob({ type: "image/webp", quality: 0.85 });
  if (blob.type !== "image/webp") blob = await image.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return { revision: snapshot.revision, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
}

// Where an element is on screen (for Blazor components that convert mouse positions, e.g. the
// character tree).
export function elementRect(element: Element | null): { left: number; top: number; width: number; height: number } {
  const r = element?.getBoundingClientRect();
  return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: 0, height: 0 };
}

// Focuses a text field and selects its text (rename fields that appear on demand).
export function selectText(target: HTMLInputElement | string | null): void {
  const element = typeof target === "string" ? (document.getElementById(target) as HTMLInputElement | null) : target;
  if (!element) return;
  element.focus({ preventScroll: true });
  element.select();
}

export const version = 2;
