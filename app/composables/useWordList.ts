import type { ScoredWord, Tile } from "~/utils/solver";
// app/composables/useWordList.ts
import type { SolverRequest, SolverResponse } from "~/workers/solver.worker";

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

export type RemoveWordResult = {
  removed: boolean;
  persisted?: "github" | "local";
  message?: string;
};

type Pending = { resolve: (value: SolverResponse) => void; reject: (reason: Error) => void };

export function useWordList() {
  const ready = ref(false);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let worker: Worker | null = null;
  let nextId = 0;
  const pending = new Map<number, Pending>();

  function getWorker(): Worker {
    if (!worker) {
      worker = new Worker(new URL("../workers/solver.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<SolverResponse>) => {
        const entry = pending.get(event.data.id);
        pending.delete(event.data.id);
        entry?.resolve(event.data);
      };
      worker.onerror = (event) => {
        const failure = new Error(event.message || "Solver worker failed");
        for (const entry of pending.values())
          entry.reject(failure);
        pending.clear();
      };
    }
    return worker;
  }

  function call(request: DistributiveOmit<SolverRequest, "id">): Promise<SolverResponse> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      getWorker().postMessage({ ...request, id });
    });
  }

  async function load() {
    if (ready.value)
      return;
    loading.value = true;
    error.value = null;
    try {
      const res = await fetch("/dict/words.txt");
      if (!res.ok)
        throw new Error(`HTTP ${res.status}`);
      const response = await call({ type: "init", text: await res.text() });
      if (!response.ok)
        throw new Error(response.error);
      ready.value = true;
    }
    catch (e: unknown) {
      error.value = e instanceof Error ? e.message : String(e);
    }
    finally {
      loading.value = false;
    }
  }

  /** Solve off the main thread; resolves to null when the dictionary is unavailable. */
  async function solve(tiles: Tile[][], played: ReadonlySet<string>): Promise<ScoredWord[] | null> {
    if (!ready.value)
      return null;
    try {
      const response = await call({ type: "solve", tiles, played: [...played] });
      return response.ok ? (response.words ?? []) : null;
    }
    catch {
      return null;
    }
  }

  async function removeLocal(word: string): Promise<{ removed: boolean; message?: string }> {
    const w = word.trim().toLowerCase();
    if (!w)
      return { removed: false, message: "Enter a word to remove" };
    if (!ready.value)
      return { removed: false, message: "Dictionary is still loading" };
    const response = await call({ type: "remove", word: w });
    if (!response.ok)
      return { removed: false, message: response.error };
    if (!response.removed)
      return { removed: false, message: `"${w}" is not in the dictionary` };
    return { removed: true };
  }

  /**
   * Remove a word from the dictionary. Always removes it from the live trie so
   * solving stops suggesting it immediately; when the server has a GitHub token
   * configured, also commits the removal to the repo's words.txt.
   */
  async function remove(word: string): Promise<RemoveWordResult> {
    const w = word.trim().toLowerCase();
    const local = await removeLocal(w);
    if (!local.removed)
      return local;
    try {
      const res = await fetch("/api/dictionary/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: w }),
      });
      if (!res.ok)
        return { removed: true, persisted: "local", message: `Removed locally (GitHub save failed: HTTP ${res.status})` };
      const body = await res.json() as { persisted?: string };
      if (body.persisted === "local")
        return { removed: true, persisted: "local", message: "Removed locally (GitHub token not configured on the server)" };
      return { removed: true, persisted: "github" };
    }
    catch (e: unknown) {
      return { removed: true, persisted: "local", message: `Removed locally (GitHub save failed: ${e instanceof Error ? e.message : String(e)})` };
    }
  }

  onUnmounted(() => {
    worker?.terminate();
    worker = null;
  });

  return { ready: readonly(ready), loading: readonly(loading), error: readonly(error), load, solve, remove };
}
