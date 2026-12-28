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

export function currentTimingScope() {
  return active;
}

// Never use an arbitrary provider label, prompt or model name as a diagnostic key.
const taskNames = new Set([
  'longterm-extraction', 'longterm-multi-owner', 'longterm-owner-review',
  'longterm-supersession-verification', 'session-extraction', 'session-single-source-decision',
  'session-citation-repair', 'session-citation-repair-single-candidate',
  'shortterm_compaction', 'shortterm_compaction_adapted_empty_retry',
  'initial-arc-extraction', 'arc-resolution-classification', 'arc-resolution-summary',
  'arc-summary-semantic-verification', 'other-extraction', 'other-summary',
]);
for (const tier of ['longterm', 'session']) {
  for (const stage of ['malformed-response-repair', 'malformed-changed-dimension-regeneration',
    'malformed-structured-json-regeneration', 'malformed-minimal-record-regeneration',
    'fragment-decision-regeneration', 'malformed-single-source-unit-regeneration',
    'single-source-contract-enforcement']) taskNames.add(`${tier}-${stage}`);
}

export function providerTimingTask(task, fallback) {
  return taskNames.has(task) ? task : fallback;
}

function recordDuration(totals, category, ms) {
  const stat = totals[category] ??= { count: 0, total_ms: 0, max_ms: 0 };
  stat.count++;
  stat.total_ms += ms;
  stat.max_ms = Math.max(stat.max_ms, ms);
}

export function startTiming(category, scope = active, task = null) {
  if (!scope) return () => {};
  const span = { category, start: now(), ...(task ? { task } : {}) };
  scope.open.add(span);
  return () => {
    if (!scope.open.delete(span)) return;
    const ms = Math.round(now() - span.start);
    recordDuration(scope.totals, category, ms);
    if (task) {
      scope.tasks ??= {};
      recordDuration(scope.tasks[task] ??= {}, category, ms);
    }
    scope.recent.push({ category, ...(task ? { task } : {}),
      start_ms: Math.round(span.start - scope.started), duration_ms: ms });
    if (scope.recent.length > 48) scope.recent.shift();
  };
}

export function timeLocal(operation) {
  const stop = startTiming('local_processing');
  try { return operation(); } finally { stop(); }
}

export async function timeOperation(category, operation, scope = active, task = null) {
  const stop = startTiming(category, scope, task);
  try { return await operation(); } finally { stop(); }
}

const snapshotTotals = (totals) => Object.fromEntries(
  Object.entries(totals).map(([key, value]) => [key, { ...value }]),
);

export function getMemorizeTiming(runId) {
  const scope = runs.get(runId);
  if (!scope) return null;
  return {
    scope: 'current_page_logical_run', totals_may_overlap: true,
    staged_progress_updates: scope.staged,
    totals: snapshotTotals(scope.totals),
    tasks: Object.fromEntries(Object.entries(scope.tasks ?? {}).map(([key, totals]) =>
      [key, snapshotTotals(totals)])),
    recent: scope.recent.map((span) => ({ ...span })),
    in_progress: [...scope.open].map(({ category, start, task }) => ({
      category, ...(task ? { task } : {}), elapsed_ms: Math.round(now() - start),
    })),
  };
}
