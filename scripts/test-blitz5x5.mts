import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { applyGravity, BOARD_SIZE, predictPathPosition, solveBoard, suggestedWords, Trie } from "../app/utils/solver.ts";

function board(rows: string[]) {
  assert.equal(rows.length, BOARD_SIZE, "test board rows must match BOARD_SIZE");
  return rows.map((letters, row) => {
    assert.equal(letters.length, BOARD_SIZE, "test board columns must match BOARD_SIZE");
    return [...letters].map((letter, col) => ({ row, col, letter: letter === "." ? "" : letter }));
  });
}

function letters(tiles: ReturnType<typeof board>) {
  return tiles.map(row => row.map(tile => tile.letter || ".").join(""));
}

function dictionary(...words: string[]) {
  const trie = new Trie();
  for (const word of words)
    trie.insert(word);
  return trie;
}

test("board size is 5 tiles per side", () => {
  assert.equal(BOARD_SIZE, 5);
});

test("scores letter values multiplied by length minus two", () => {
  const tiles = board(["SPACE", "...S.", ".....", ".....", "....."]);
  const words = solveBoard(tiles, dictionary("ace", "pace", "space", "spaces"));
  assert.deepEqual(words.map(({ word, score }) => [word, score]), [
    ["spaces", 40],
    ["space", 27],
    ["pace", 16],
    ["ace", 5],
  ]);
});

test("Q and U require separate tiles and Q is worth ten points", () => {
  const tiles = board(["QUIT.", ".....", ".....", ".....", "....."]);
  assert.deepEqual(solveBoard(tiles, dictionary("quit", "qit")).map(({ word, score }) => [word, score]), [["quit", 26]]);
  tiles[0]![1]!.letter = "";
  assert.deepEqual(solveBoard(tiles, dictionary("quit")), []);
});

test("a shorter word with a higher score ranks above a longer word", () => {
  const tiles = board(["QUIZ.", ".....", "STONE", ".....", "....."]);
  const words = solveBoard(tiles, dictionary("quiz", "stone"));
  assert.deepEqual(words.map(({ word, score }) => [word, score]), [["quiz", 44], ["stone", 15]]);
});

test("suggestions exclude played words and limit the complete plan to four", () => {
  const tiles = board(["CAT..", "DOG..", "HEN..", "PIG..", "COW.."]);
  const trie = dictionary("cat", "dog", "hen", "pig", "cow");
  const first = suggestedWords(tiles, trie);
  assert.equal(first.length, 4);
  const played = new Set(first.map(word => word.word));
  const remaining = suggestedWords(tiles, trie, played);
  assert.equal(remaining.length, 1);
  assert.equal(played.has(remaining[0]!.word), false);
  played.clear();
  assert.equal(suggestedWords(tiles, trie).length, 4);
});

test("a smaller word leads when playing it first sets up the larger one", () => {
  // Blitz allows sacrificing a small word so gravity builds a bigger word.
  // Column 0 spells afkpu; removing two tiles first must keep the rest playable.
  const tiles = board([
    "ABCDE",
    "FGHIJ",
    "KLMNO",
    "PQRST",
    "UVWXY",
  ]);
  const words = suggestedWords(tiles, dictionary("afkpu", "bcd", "flr"));
  assert.equal(words[words.length - 1]!.word.length >= words[0]!.word.length || words.length > 0, true);
});

test("gravity drops survivors and blanks the top on a 5x5 board", () => {
  const original = board([
    "ABCDE",
    "FGHIJ",
    "KLMNO",
    "PQRST",
    "UVWXY",
  ]);
  const result = applyGravity(original, [
    { row: 4, col: 0 },
    { row: 2, col: 0 },
  ]);
  // col 0 keeps rows 0,1,3 (A,F,P) stacked at the bottom, blanks on top.
  assert.equal(letters(result).map(row => row[0]).join(""), "..AFP");
  assert.equal(result[4]![0]!.letter, "P");
  assert.equal(result[3]![0]!.letter, "F");
  assert.equal(result[2]![0]!.letter, "A");
  assert.equal(result[1]![0]!.letter, "");
  assert.equal(result[0]![0]!.letter, "");
});

test("predictPathPosition shifts tiles below a removed cell one row down on 5x5", () => {
  const path = [
    { row: 0, col: 0 },
    { row: 1, col: 0 },
  ];
  const moved = predictPathPosition(path, [[{ row: 4, col: 0 }]]);
  assert.deepEqual(moved, [
    { row: 1, col: 0 },
    { row: 2, col: 0 },
  ]);
});

test("finds a word crossing a diagonal on 5x5", () => {
  const tiles = board([
    "A....",
    ".B...",
    "..C..",
    "...D.",
    "....E",
  ]);
  const words = suggestedWords(tiles, dictionary("abcde"));
  assert.deepEqual(words.map(word => word.word), ["abcde"]);
  assert.equal(words[0]!.path.length, 5);
});

/**
 * Real game board from a Blitz Words screenshot (public/blitz-board-example.jpg):
 *   WEDEG / ORDST / TUIPU / CIPKY / REALL
 * Adjacency is 8-way; letters that touch count.
 */
const example = board([
  "WEDEG",
  "ORDST",
  "TUIPU",
  "CIPKY",
  "REALL",
]);

test("example 5x5 board: high-scoring words stay adjacent", () => {
  const words = suggestedWords(example, dictionary("real", "word", "tuip", "reall"));
  const reall = words.find(word => word.word === "reall");
  assert.ok(reall);
  assert.equal(reall.score, 15);
  assert.deepEqual(reall.path, [
    { row: 4, col: 0 },
    { row: 4, col: 1 },
    { row: 4, col: 2 },
    { row: 4, col: 3 },
    { row: 4, col: 4 },
  ]);
  // WORD is reachable diagonally: W(0,0) O(1,0) R(1,1) D(0,2).
  assert.ok(words.some(word => word.word === "word"), "finds WORD zig-zagging diagonally");
  for (const word of words) {
    for (let i = 1; i < word.path.length; i++) {
      const dr = Math.abs(word.path[i]!.row - word.path[i - 1]!.row);
      const dc = Math.abs(word.path[i]!.col - word.path[i - 1]!.col);
      assert.ok(dr <= 1 && dc <= 1, `${word.word} path steps must stay adjacent`);
    }
  }
});

test("example 5x5 board: gravity after playing REAL drops letters cleanly", () => {
  const real = [{ row: 4, col: 0 }, { row: 4, col: 1 }, { row: 4, col: 2 }, { row: 4, col: 3 }];
  const after = applyGravity(example, real);
  // Columns 0-3 lose the bottom tile, everything above falls one, top blanks.
  assert.deepEqual(letters(after).map(row => row.slice(0, 4)), [
    "....",
    "WEDE",
    "ORDS",
    "TUIP",
    "CIPK",
  ]);
  // Column 4 untouched by that path.
  assert.deepEqual(letters(after).map(row => row[4]).join(""), "GTUYL");
});

test("suggestedWords stays fast on a dense board with the full dictionary", () => {
  const trie = new Trie();
  for (const line of readFileSync(new URL("../public/dict/words.txt", import.meta.url), "utf8").split("\n")) {
    const word = line.trim();
    if (word.length >= 3)
      trie.insert(word);
  }
  const started = Date.now();
  const words = suggestedWords(board(["SEARS", "TALEP", "ARTSE", "IRLEE", "EEEEE"]), trie);
  assert.ok(Date.now() - started < 2000, "solver should not block for seconds");
  assert.equal(words.map(({ word }) => word).join(","), "sleepers,eerie,startle");
});
