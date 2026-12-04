// The whole map as one image: thumbnails (My Maps, Explore) and PNG export. Uses the same painters
// as the tile workers, on the main thread, in 1024 px pieces so large exports stay within canvas and
// scratch-buffer limits. Images load through the main-thread loader first; drawing waits for them.

import type { AssetRegistry } from "../shared/assets";
import type { MapMirror } from "../shared/mirror";
import { GroundPainter } from "../workers/groundPainter";
import { WorkerImages } from "../workers/images";
import { ObjectPainter } from "../workers/objectPainter";
import type { AssetImages } from "./images";

export const PARCHMENT_FILTER = "sepia(50%) saturate(70%) brightness(110%) contrast(108%)";
const PIECE = 1024;

export interface MapImageOptions {
  width: number; // device px of the output
  height: number;
  titles: boolean;
  // Title text size in output px per "1×" title (the editor draws 16 CSS px).
  titlePx?: number;
}

// Draws the map fitted and centred into a canvas of the given size.
export async function renderMapImage(mirror: MapMirror, registry: AssetRegistry, loader: AssetImages, options: MapImageOptions): Promise<OffscreenCanvas | null> {
  const settings = mirror.settings;
  if (!settings) return null;
  const { width, height } = options;
  const pending: Promise<void>[] = [];
  const images: WorkerImages = new WorkerImages((url) => {
    pending.push(loader.load(url).then((bitmap) => { images.receive(url, bitmap); }));
  });
  const ground = new GroundPainter(mirror, registry, images, 1);
  const objects = new ObjectPainter(mirror, registry, images, 1);
  ground.reset();
  objects.reset();

  const k = Math.min(width / settings.width, height / settings.height);
  const viewX = -(width / k - settings.width) / 2;
  const viewY = -(height / k - settings.height) / 2;

  const out = new OffscreenCanvas(width, height);
  const octx = out.getContext("2d");
  if (!octx) return null;
  const piece = new OffscreenCanvas(PIECE, PIECE);
  const pctx = piece.getContext("2d")!;

  const draw = () => {
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.filter = "none";
    octx.fillStyle = settings.background || "#b8d4e8";
    octx.fillRect(0, 0, width, height);
    const filter = settings.mapStyle.toLowerCase() === "parchment" ? PARCHMENT_FILTER : "none";
    for (let py = 0; py < height; py += PIECE) {
      for (let px = 0; px < width; px += PIECE) {
        const pw = Math.min(PIECE, width - px), ph = Math.min(PIECE, height - py);
        const vx = viewX + px / k, vy = viewY + py / k;
        pctx.setTransform(1, 0, 0, 1, 0, 0);
        pctx.clearRect(0, 0, PIECE, PIECE);
        ground.renderTile(pctx, PIECE, PIECE, vx, vy, k);
        octx.filter = filter;
        octx.drawImage(piece, 0, 0, pw, ph, px, py, pw, ph);
        pctx.setTransform(1, 0, 0, 1, 0, 0);
        pctx.clearRect(0, 0, PIECE, PIECE);
        objects.renderTile(pctx, PIECE, PIECE, vx, vy, k);
        octx.drawImage(piece, 0, 0, pw, ph, px, py, pw, ph);
        octx.filter = "none";
      }
    }
    if (options.titles) drawTitles(octx, mirror, k, viewX, viewY, options.titlePx ?? 16);
  };

  // First pass asks for images; redraw once they arrive (a later pass may want another level of detail).
  draw();
  for (let round = 0; round < 4 && pending.length > 0; round++) {
    await Promise.all(pending.splice(0));
    draw();
  }
  return out;
}

function drawTitles(ctx: OffscreenCanvasRenderingContext2D, mirror: MapMirror, k: number, viewX: number, viewY: number, basePx: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.lineJoin = "round";
  for (const title of mirror.titles.values()) {
    if (!mirror.isLayerVisible(title.layerId)) continue;
    const x = (title.x - viewX) * k, y = (title.y - viewY) * k;
    const px = Math.max(8, basePx * title.size);
    ctx.font = `${px}px 'Segoe UI', system-ui, sans-serif`;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    ctx.lineWidth = Math.max(2, px * 0.19);
    ctx.strokeText(title.name, x, y);
    ctx.fillStyle = "#2b3a4a";
    ctx.fillText(title.name, x, y);
  }
  ctx.restore();
}

export async function downloadCanvas(canvas: OffscreenCanvas, fileName: string): Promise<boolean> {
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return true;
}
