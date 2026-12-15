export interface ApiTimingSample {
  route: string;
  method: string;
  status: number;
  durationMs: number;
  recordedAt: string;
}

const MAX_SAMPLES = 250;
const samples: ApiTimingSample[] = [];

export function recordApiTiming(sample: ApiTimingSample): void {
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) {
    samples.shift();
  }
}

export function getApiPerformanceSummary(): {
  sampleCount: number;
  routes: Array<{
    route: string;
    count: number;
    avgMs: number;
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
    errorCount: number;
  }>;
  recentSlowRequests: ApiTimingSample[];
} {
  const byRoute = new Map<string, ApiTimingSample[]>();
  for (const s of samples) {
    const key = `${s.method} ${s.route}`;
    const list = byRoute.get(key) ?? [];
    list.push(s);
    byRoute.set(key, list);
  }

  const routes = [...byRoute.entries()]
    .map(([route, list]) => {
      const sorted = list.map((x) => x.durationMs).sort((a, b) => a - b);
      const sum = sorted.reduce((acc, n) => acc + n, 0);
      const p50Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
      const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
      return {
        route,
        count: list.length,
        avgMs: Number((sum / list.length).toFixed(1)),
        p50Ms: Number((sorted[p50Idx] ?? 0).toFixed(1)),
        p95Ms: Number((sorted[p95Idx] ?? 0).toFixed(1)),
        maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)),
        errorCount: list.filter((x) => x.status >= 500).length,
      };
    })
    .sort((a, b) => b.avgMs - a.avgMs);

  const recentSlowRequests = [...samples]
    .filter((s) => s.durationMs >= 800)
    .slice(-15)
    .reverse();

  return {
    sampleCount: samples.length,
    routes,
    recentSlowRequests,
  };
}
