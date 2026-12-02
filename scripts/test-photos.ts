import { useOcr } from "../app/composables/useOcr";
import { createBoardConsensus } from "../app/utils/consensus";
import { solveBoard, Trie } from "../app/utils/solver";

const photos = [
  { file: "blitz-board-example.jpg", rows: ["WEDEG", "ORDST", "TUIPU", "CIPKY", "REALL"], word: "word" },
  { file: "IMG_4257.jpg", rows: ["MONGA", "COGRU", "TSVON", "SSPUE", "BETWE"], word: "con" },
  { file: "IMG_4258.jpg", rows: ["MONGA", "COGRU", "TSVON", "SSPUE", "BETWE"], word: "con" },
];

/** Run in an authenticated development browser; see README for the command. */
export async function testPhotos() {
  const ocr = useOcr();
  const results: Array<{ photo: string; millisecondsPerScan: number }> = [];
  for (const photo of photos) {
    const image = new Image();
    image.src = `/${photo.file}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error(`Could not create ${photo.file} canvas`);
    context.drawImage(image, 0, 0);

    const consensus = createBoardConsensus();
    const started = performance.now();
    let board;
    for (let scan = 0; scan < 2; scan++) {
      const result = await ocr.detectGrid(canvas);
      if (!result)
        throw new Error(`${photo.file}: ${ocr.error.value ?? "board not detected"}`);
      if (result.obstructed)
        throw new Error(`${photo.file}: unobstructed board was marked obstructed`);
      board = consensus.update(result.tiles);
    }
    if (!board)
      throw new Error(`${photo.file}: no scans completed`);
    const actual = board.map(row => row.map(tile => tile.letter || "?").join(""));
    if (actual.join("/") !== photo.rows.join("/"))
      throw new Error(`${photo.file}: expected ${photo.rows.join("/")}, got ${actual.join("/")}`);
    const trie = new Trie();
    trie.insert(photo.word);
    if (solveBoard(board, trie)[0]?.word !== photo.word)
      throw new Error(`${photo.file}: expected to find ${photo.word}`);
    results.push({ photo: photo.file, millisecondsPerScan: Math.round((performance.now() - started) / 2) });
  }
  return results;
}
