import type { Point } from "./boardGeometry";

import { isBoardObstructed } from "./boardObstruction";
import { detectBoardCorners } from "./detectBoard";
import { isNarrowI } from "./ocrGlyph";
import { BOARD_SIZE } from "./solver";

// DOM-free vision pipeline so it can run in a Web Worker or inline as a fallback.

type Cv = Record<string, any>;

export type FrameData = { data: Uint8ClampedArray; width: number; height: number };
export type CellProbe = { glyph: boolean; narrowI: boolean };

export const WARP_SIZE = 400;
/** [border padding, upscale factor] pairs tried in order for each glyph. */
export const GLYPH_ATTEMPTS = [[2, 2], [10, 3], [2, 1], [8, 2], [15, 2], [8, 3]] as const;

type CellGlyph = { x: number; y: number; width: number; height: number; narrowI: boolean };

export type FrameAnalysis
  = | { corners: Point[]; obstructed: true }
    | { corners: Point[]; obstructed: false; session: GlyphSession };

export class GlyphSession {
  constructor(private cv: Cv, private warped: any, private cells: (CellGlyph | null)[]) {}

  probes(): CellProbe[] {
    return this.cells.map(cell => ({ glyph: cell !== null, narrowI: cell?.narrowI ?? false }));
  }

  /** Binarised, upscaled glyph image for one cell and attempt, ready for recognition. */
  variant(row: number, col: number, attempt: number): FrameData | null {
    const glyph = this.cells[row * BOARD_SIZE + col];
    const option = GLYPH_ATTEMPTS[attempt];
    if (!glyph || !option)
      return null;
    const cv = this.cv;
    const [padding, factor] = option;
    const blob = this.warped.roi(new cv.Rect(glyph.x, glyph.y, glyph.width, glyph.height));
    const padded = new cv.Mat();
    const scaled = new cv.Mat();
    const rgba = new cv.Mat();
    try {
      cv.copyMakeBorder(blob, padded, padding, padding, padding, padding, cv.BORDER_CONSTANT, new cv.Scalar(255));
      cv.resize(padded, scaled, new cv.Size(padded.cols * factor, padded.rows * factor), 0, 0, cv.INTER_CUBIC);
      cv.threshold(scaled, scaled, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      cv.cvtColor(scaled, rgba, cv.COLOR_GRAY2RGBA);
      return { data: new Uint8ClampedArray(rgba.data), width: rgba.cols, height: rgba.rows };
    }
    finally {
      blob.delete();
      padded.delete();
      scaled.delete();
      rgba.delete();
    }
  }

  dispose() {
    this.warped.delete();
  }
}

function findCellGlyph(cv: Cv, warped: any, row: number, col: number): CellGlyph | null {
  const cellSize = WARP_SIZE / BOARD_SIZE;
  const inset = Math.floor(cellSize * 0.15);
  const inner = cellSize - inset * 2;
  const originX = col * cellSize + inset;
  const originY = row * cellSize + inset;
  const cell = warped.roi(new cv.Rect(originX, originY, inner, inner));
  const binary = new cv.Mat();
  const labels = new cv.Mat();
  const stats = new cv.Mat();
  const centroids = new cv.Mat();
  try {
    cv.threshold(cell, binary, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU);
    const count = cv.connectedComponentsWithStats(binary, labels, stats, centroids, 8, cv.CV_32S);
    let best: (CellGlyph & { distance: number }) | null = null;
    for (let i = 1; i < count; i++) {
      const x = stats.intPtr(i, 0)[0] as number;
      const y = stats.intPtr(i, 1)[0] as number;
      const width = stats.intPtr(i, 2)[0] as number;
      const height = stats.intPtr(i, 3)[0] as number;
      const area = stats.intPtr(i, 4)[0] as number;
      const cx = centroids.doublePtr(i, 0)[0] as number;
      const cy = centroids.doublePtr(i, 1)[0] as number;
      const distance = Math.hypot(cx - inner / 2, cy - inner / 2);
      const narrowI = isNarrowI({ width, height, area, centerX: cx }, inner);
      if ((!narrowI && area < inner * inner * 0.025) || area > inner * inner * 0.7
        || (!narrowI && width < inner * 0.12) || height < inner * 0.15
        || width > inner * 0.9 || height > inner * 0.9 || distance > inner * 0.35) {
        continue;
      }
      if (!best || distance < best.distance)
        best = { x: originX + x, y: originY + y, width, height, narrowI, distance };
    }
    return best ? { x: best.x, y: best.y, width: best.width, height: best.height, narrowI: best.narrowI } : null;
  }
  finally {
    cell.delete();
    binary.delete();
    labels.delete();
    stats.delete();
    centroids.delete();
  }
}

/**
 * Locate the board, flatten it, and find the glyph in every cell. Returns null
 * when no board is visible. The caller owns the session and must dispose it.
 */
export function analyzeFrame(cv: Cv, frame: FrameData): FrameAnalysis | null {
  const scale = Math.min(1, 1600 / Math.max(frame.width, frame.height));
  const full = new cv.Mat(frame.height, frame.width, cv.CV_8UC4);
  full.data.set(frame.data);
  const src = new cv.Mat();
  const color = new cv.Mat();
  const warped = new cv.Mat();
  let from: any;
  let to: any;
  let transform: any;
  let keepWarped = false;
  try {
    if (scale < 1)
      cv.resize(full, src, new cv.Size(Math.round(frame.width * scale), Math.round(frame.height * scale)), 0, 0, cv.INTER_AREA);
    else
      full.copyTo(src);
    const corners = detectBoardCorners(cv, src);
    if (!corners)
      return null;
    const fullCorners = corners.map(p => ({ x: p.x / scale, y: p.y / scale }));

    from = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flatMap(p => [p.x, p.y]));
    to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, WARP_SIZE, 0, WARP_SIZE, WARP_SIZE, 0, WARP_SIZE]);
    transform = cv.getPerspectiveTransform(from, to);
    cv.warpPerspective(src, color, transform, new cv.Size(WARP_SIZE, WARP_SIZE), cv.INTER_LINEAR);
    if (isBoardObstructed(color.data, WARP_SIZE))
      return { corners: fullCorners, obstructed: true };
    cv.cvtColor(color, warped, cv.COLOR_RGBA2GRAY);
    const cells: (CellGlyph | null)[] = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++)
        cells.push(findCellGlyph(cv, warped, row, col));
    }
    keepWarped = true;
    return { corners: fullCorners, obstructed: false, session: new GlyphSession(cv, warped, cells) };
  }
  finally {
    full.delete();
    src.delete();
    color.delete();
    if (!keepWarped)
      warped.delete();
    from?.delete();
    to?.delete();
    transform?.delete();
  }
}
