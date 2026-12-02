const latest = new Map<string, number>();

/** Time an async step, recording a User Timing measure and the latest duration. */
export async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await run();
  }
  finally {
    const duration = performance.now() - start;
    latest.set(label, duration);
    performance.measure(`blitz:${label}`, { start, duration });
  }
}

export function timingSummary(): string {
  return [...latest].map(([label, duration]) => `${label} ${Math.round(duration)}ms`).join(" · ");
}

/** Report main-thread stalls (>50ms) so UI freezes can be attributed to a step. */
export function observeLongTasks(onTask: (duration: number) => void): () => void {
  if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("longtask"))
    return () => {};
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      onTask(entry.duration);
  });
  observer.observe({ entryTypes: ["longtask"] });
  return () => observer.disconnect();
}
