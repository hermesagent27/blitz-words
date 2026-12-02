import type { Point } from "../utils/boardGeometry";
import type { CellProbe, FrameData, GlyphSession } from "../utils/ocrCore";

import { analyzeFrame } from "../utils/ocrCore";

export type OcrRequest
  = | { id: number; type: "detect"; frame: FrameData }
    | { id: number; type: "variant"; row: number; col: number; attempt: number }
    | { id: number; type: "release" };

export type OcrResponse
  = | { id: number; ok: true; found: false }
    | { id: number; ok: true; found: true; corners: Point[]; obstructed: boolean; probes: CellProbe[] }
    | { id: number; ok: true; variant: FrameData | null }
    | { id: number; ok: true; released: true }
    | { id: number; ok: false; error: string };

let cvLoading: Promise<Record<string, any>> | null = null;
let session: GlyphSession | null = null;

function getCv() {
  cvLoading ??= import("@techstark/opencv-js").then(mod => (mod.default ?? mod) as Record<string, any>);
  return cvLoading;
}

globalThis.onmessage = async (event: MessageEvent<OcrRequest>) => {
  const request = event.data;
  const reply = (response: OcrResponse, transfer: Transferable[] = []) => globalThis.postMessage(response, { transfer });
  try {
    if (request.type === "detect") {
      session?.dispose();
      session = null;
      const analysis = analyzeFrame(await getCv(), request.frame);
      if (!analysis) {
        reply({ id: request.id, ok: true, found: false });
      }
      else if (analysis.obstructed) {
        reply({ id: request.id, ok: true, found: true, corners: analysis.corners, obstructed: true, probes: [] });
      }
      else {
        session = analysis.session;
        reply({ id: request.id, ok: true, found: true, corners: analysis.corners, obstructed: false, probes: session.probes() });
      }
    }
    else if (request.type === "variant") {
      const variant = session?.variant(request.row, request.col, request.attempt) ?? null;
      reply({ id: request.id, ok: true, variant }, variant ? [variant.data.buffer] : []);
    }
    else {
      session?.dispose();
      session = null;
      reply({ id: request.id, ok: true, released: true });
    }
  }
  catch (e: unknown) {
    reply({ id: request.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
