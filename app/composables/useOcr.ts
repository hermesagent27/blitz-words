import type { Scheduler } from "tesseract.js";

import type { Point } from "~/utils/boardGeometry";
import type { FrameData, GlyphSession } from "~/utils/ocrCore";
import type { Tile } from "~/utils/solver";
import type { OcrRequest, OcrResponse } from "~/workers/ocr.worker";

import { analyzeFrame, GLYPH_ATTEMPTS } from "~/utils/ocrCore";
import { timed } from "~/utils/perf";
import { BOARD_SIZE } from "~/utils/solver";

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

const MIN_CONFIDENCE = 55;
const RECOGNIZERS = 2;

/** One detected board whose cell glyphs can be fetched lazily. */
type Detection = {
  corners: Point[];
  obstructed: boolean;
  glyphs: boolean[];
  narrowI: boolean[];
  variant: (row: number, col: number, attempt: number) => Promise<FrameData | null>;
  release: () => Promise<void>;
};

let cvLoading: Promise<Record<string, any>> | null = null;
let schedulerLoading: Promise<Scheduler> | null = null;
let ocrWorker: Worker | null = null;
let workerUnavailable = typeof Worker === "undefined";
let nextRequestId = 0;
const pending = new Map<number, { resolve: (value: OcrResponse) => void; reject: (reason: Error) => void }>();

function getCv() {
  cvLoading ??= import("@techstark/opencv-js").then(mod => (mod.default ?? mod) as Record<string, any>).catch((error: unknown) => {
    cvLoading = null;
    throw error;
  });
  return cvLoading;
}

function getScheduler(): Promise<Scheduler> {
  schedulerLoading ??= import("tesseract.js").then(async ({ createScheduler, createWorker, PSM }) => {
    const scheduler = createScheduler();
    const workers = await Promise.all(Array.from({ length: RECOGNIZERS }, async () => {
      const worker = await createWorker("eng");
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      });
      return worker;
    }));
    for (const worker of workers)
      scheduler.addWorker(worker);
    return scheduler;
  }).catch((error: unknown) => {
    schedulerLoading = null;
    throw error;
  });
  return schedulerLoading;
}

function failWorker(error: Error) {
  workerUnavailable = true;
  ocrWorker?.terminate();
  ocrWorker = null;
  for (const entry of pending.values())
    entry.reject(error);
  pending.clear();
}

function callWorker(request: DistributiveOmit<OcrRequest, "id">, transfer: Transferable[] = []): Promise<OcrResponse> {
  const id = nextRequestId++;
  if (!ocrWorker) {
    ocrWorker = new Worker(new URL("../workers/ocr.worker.ts", import.meta.url), { type: "module" });
    ocrWorker.onmessage = (event: MessageEvent<OcrResponse>) => {
      const entry = pending.get(event.data.id);
      pending.delete(event.data.id);
      entry?.resolve(event.data);
    };
    ocrWorker.onerror = event => failWorker(new Error(event.message || "OCR worker failed"));
  }
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ocrWorker!.postMessage({ ...request, id }, transfer);
  });
}

async function detectInWorker(frame: FrameData): Promise<Detection | null> {
  const response = await callWorker({ type: "detect", frame }, [frame.data.buffer]);
  if (!response.ok)
    throw new Error(response.error);
  if (!("found" in response) || !response.found)
    return null;
  return {
    corners: response.corners,
    obstructed: response.obstructed,
    glyphs: response.probes.map(probe => probe.glyph),
    narrowI: response.probes.map(probe => probe.narrowI),
    async variant(row, col, attempt) {
      const reply = await callWorker({ type: "variant", row, col, attempt });
      if (!reply.ok)
        throw new Error(reply.error);
      return "variant" in reply ? reply.variant : null;
    },
    async release() {
      if (ocrWorker)
        await callWorker({ type: "release" }).catch(() => {});
    },
  };
}

async function detectInline(frame: FrameData): Promise<Detection | null> {
  const analysis = analyzeFrame(await getCv(), frame);
  if (!analysis)
    return null;
  if (analysis.obstructed)
    return { corners: analysis.corners, obstructed: true, glyphs: [], narrowI: [], variant: async () => null, release: async () => {} };
  const session: GlyphSession = analysis.session;
  const probes = session.probes();
  return {
    corners: analysis.corners,
    obstructed: false,
    glyphs: probes.map(probe => probe.glyph),
    narrowI: probes.map(probe => probe.narrowI),
    // Yield so inline fallback work does not starve rendering between cells.
    variant: async (row, col, attempt) => {
      await new Promise(resolve => setTimeout(resolve, 0));
      return session.variant(row, col, attempt);
    },
    release: async () => session.dispose(),
  };
}

async function detect(frame: FrameData): Promise<Detection | null> {
  if (!workerUnavailable) {
    // The worker takes ownership of the pixels, so keep a copy for the inline fallback.
    const backup = { ...frame, data: new Uint8ClampedArray(frame.data) };
    try {
      return await detectInWorker(frame);
    }
    catch (error) {
      console.warn("OCR worker failed; falling back to the main thread", error);
      failWorker(error instanceof Error ? error : new Error(String(error)));
      return await detectInline(backup);
    }
  }
  return await detectInline(frame);
}

const freeCanvases: HTMLCanvasElement[] = [];

async function recognize(image: FrameData): Promise<{ text: string; confidence: number }> {
  const canvas = freeCanvases.pop() ?? document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  try {
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Unable to create OCR canvas");
    context.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    const { data } = await (await getScheduler()).addJob("recognize", canvas);
    return { text: data.text.trim().toUpperCase(), confidence: data.confidence };
  }
  finally {
    freeCanvases.push(canvas);
  }
}

async function readCell(detection: Detection, row: number, col: number): Promise<string> {
  const index = row * BOARD_SIZE + col;
  if (!detection.glyphs[index])
    return "";
  for (let attempt = 0; attempt < GLYPH_ATTEMPTS.length; attempt++) {
    const image = await detection.variant(row, col, attempt);
    if (!image)
      break;
    const { text, confidence } = await recognize(image);
    if (confidence >= MIN_CONFIDENCE && /^[A-Z]$/.test(text))
      return text;
  }
  return detection.narrowI[index] ? "I" : "";
}

export type GridDetectionResult
  = | { corners: Point[]; obstructed: true }
    | { corners: Point[]; obstructed: false; tiles: Tile[][] };

export function useOcr() {
  const processing = ref(false);
  const error = ref<string | null>(null);

  async function detectGrid(source: HTMLCanvasElement): Promise<GridDetectionResult | null> {
    processing.value = true;
    error.value = null;
    try {
      const context = source.getContext("2d");
      if (!context)
        throw new Error("Unable to read the camera frame");
      const image = context.getImageData(0, 0, source.width, source.height);
      const detection = await timed("detect", () => detect({ data: image.data, width: image.width, height: image.height }));
      if (!detection)
        return null;
      try {
        if (detection.obstructed)
          return { corners: detection.corners, obstructed: true };
        const letters = await timed("ocr", () => Promise.all(
          Array.from({ length: BOARD_SIZE * BOARD_SIZE }, (_, index) => readCell(detection, Math.floor(index / BOARD_SIZE), index % BOARD_SIZE)),
        ));
        const tiles: Tile[][] = Array.from({ length: BOARD_SIZE }, (_, row) =>
          Array.from({ length: BOARD_SIZE }, (_, col) => ({ row, col, letter: letters[row * BOARD_SIZE + col]! })));
        return { tiles, corners: detection.corners, obstructed: false };
      }
      finally {
        await detection.release();
      }
    }
    catch (e: unknown) {
      error.value = e instanceof Error ? e.message : String(e);
      return null;
    }
    finally {
      processing.value = false;
    }
  }

  return { processing: readonly(processing), error: readonly(error), detectGrid };
}
