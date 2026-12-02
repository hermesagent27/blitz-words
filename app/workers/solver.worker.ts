import type { ScoredWord, Tile } from "../utils/solver";

import { suggestedWords, Trie } from "../utils/solver";

export type SolverRequest
  = | { id: number; type: "init"; text: string }
    | { id: number; type: "remove"; word: string }
    | { id: number; type: "solve"; tiles: Tile[][]; played: string[] };

export type SolverResponse
  = | { id: number; ok: true; removed?: boolean; words?: ScoredWord[] }
    | { id: number; ok: false; error: string };

let trie: Trie | null = null;

globalThis.onmessage = (event: MessageEvent<SolverRequest>) => {
  const request = event.data;
  const reply = (response: SolverResponse) => globalThis.postMessage(response);
  try {
    if (request.type === "init") {
      const next = new Trie();
      for (const line of request.text.split("\n")) {
        const word = line.trim();
        if (word.length >= 3)
          next.insert(word);
      }
      trie = next;
      reply({ id: request.id, ok: true });
    }
    else if (!trie) {
      reply({ id: request.id, ok: false, error: "Dictionary is still loading" });
    }
    else if (request.type === "remove") {
      const word = request.word.trim().toLowerCase();
      reply({ id: request.id, ok: true, removed: trie.has(word) && trie.remove(word) });
    }
    else {
      reply({ id: request.id, ok: true, words: suggestedWords(request.tiles, trie, new Set(request.played)) });
    }
  }
  catch (e: unknown) {
    reply({ id: request.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
