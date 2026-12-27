// Page-local observations only. Never write a chat just to record a timing.
// Spans can overlap (e.g. a save waiting on a host save); totals are not additive.
const runs = new Map();
let active = null;
const now = () => performance.now();

export function beginTimingScope(runId) {
  if (!runId) return null;
  const scope = runs.get(runId) ?? { started: now(), totals: {}, recent: [], open: new Set(), staged: 0 };
  runs.delete(runId);
  runs.set(runId, scope);
  if (runs.size > 8) runs.delete(runs.keys().next().value);
  active = scope;
  return scope;
}

export function endTimingScope(scope) {
  if (active === scope) active = null;
}

export function startTiming(category, scope = active) {
  if (!scope) return () => {};
  const span = { category, start: now() };
  scope.open.add(span);
  return () => {
    if (!scope.open.delete(span)) return;
    const ms = Math.round(now() - span.start);
    const stat = scope.totals[category] ??= { count: 0, total_ms: 0, max_ms: 0 };
    stat.count++;
    stat.total_ms += ms;
    stat.max_ms = Math.max(stat.max_ms, ms);
    scope.recent.push({ category, start_ms: Math.round(span.start - scope.started), duration_ms: ms });
    if (scope.recent.length > 48) scope.recent.shift();
  };
}

export function timeLocal(operation) {
  const stop = startTiming('local_processing');
  try { return operation(); } finally { stop(); }
}

export async function timeOperation(category, operation, scope = active) {
  const stop = startTiming(category, scope);
  try { return await operation(); } finally { stop(); }
}

export function getMemorizeTiming(runId) {
  const scope = runs.get(runId);
  if (!scope) return null;
  return {
    scope: 'current_page_logical_run', totals_may_overlap: true,
    staged_progress_updates: scope.staged,
    totals: Object.fromEntries(Object.entries(scope.totals).map(([key, value]) => [key, { ...value }])),
    recent: scope.recent.map((span) => ({ ...span })),
    in_progress: [...scope.open].map(({ category, start }) => ({
      category, elapsed_ms: Math.round(now() - start),
    })),
  };
}
