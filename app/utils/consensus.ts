import type { ScoredWord, Tile } from "./solver";

type CellState = { candidate: string; count: number; committed: string; misses: number };

const BOARD_SIZE = 5;
const MIN_READABLE_TILES = 21;

export function hasEnoughReadableTiles(board: Tile[][]): boolean {
  return board.flat().filter(tile => tile.letter).length >= MIN_READABLE_TILES;
}

export function currentConfirmedBoard(board: Tile[][], reads: Tile[][]): Tile[][] {
  return board.map((row, r) => row.map((tile, c) => ({
    ...tile,
    letter: tile.letter === reads[r]![c]!.letter ? tile.letter : "",
  })));
}

export function createBoardConsensus() {
  const cells: CellState[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => ({ candidate: "", count: 0, committed: "", misses: 0 })));

  function update(reads: Tile[][]): Tile[][] {
    return cells.map((row, r) => row.map((state, c) => {
      const read = reads[r]![c]!.letter;
      if (!read) {
        state.candidate = "";
        state.count = 0;
        if (++state.misses >= 3)
          state.committed = "";
      }
      else {
        state.misses = 0;
        if (state.candidate === read) {
          state.count++;
        }
        else {
          state.candidate = read;
          state.count = 1;
        }
        if (state.count >= 2)
          state.committed = read;
      }
      return { row: r, col: c, letter: state.committed };
    }));
  }

  function reset() {
    for (const row of cells) {
      for (const cell of row)
        Object.assign(cell, { candidate: "", count: 0, committed: "", misses: 0 });
    }
  }

  function interrupt() {
    for (const row of cells) {
      for (const cell of row)
        Object.assign(cell, { candidate: "", count: 0, misses: 0 });
    }
  }

  return { update, reset, interrupt };
}

export function createWordChangeMonitor(board: Tile[][], words: ScoredWord[]) {
  const original = board.map(row => row.map(tile => tile.letter));
  const paths = words.map(word => word.path.map(step => ({ ...step })));
  const changed = paths.map(() => false);

  function update(observed: Tile[][], reads: Tile[][] = observed) {
    for (let i = 0; i < paths.length; i++) {
      if (!changed[i] && paths[i]!.every(({ row, col }) => reads[row]![col]!.letter)) {
        changed[i] = paths[i]!.some(({ row, col }) => {
          const letter = observed[row]![col]!.letter;
          return Boolean(letter) && letter === reads[row]![col]!.letter && letter !== original[row]![col];
        });
      }
    }
    const count = changed.filter(Boolean).length;
    const required = paths.length > 2 ? 1 : paths.length;
    return { count, total: paths.length, complete: required > 0 && count >= required };
  }

  return { update };
}
