import { isMemorizeOutcome, memorizeOutcomeFromException } from './memorize-outcome.js';
import { normalizeMemorizeReasonCode } from './memorize-reasons.js';
import { createControllerExit } from './memorize-domain-dtos.js';

function fingerprintStack(stack) {
  if (!stack) return null;
  let hash = 2166136261;
  for (const character of stack.replace(/https?:\/\/\S+/g, '<url>')) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Explicit ownership for one Memorize Chat controller invocation.
 *
 * This object deliberately outlives the controller's main try block, so the
 * outer catch/finally can always reach the checkpoint, active transaction and
 * cleanup resources that were initialized before a failure.
 */
export function createMemorizeControllerRuntime(input = {}) {
  return {
    invocation_id: input.invocation_id ?? `memorize-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    logical_run_id: input.logical_run_id ?? null,
    attempt_number: input.attempt_number ?? null,
    page_instance_id: input.page_instance_id ?? null,
    checkpoint: input.checkpoint ?? null,
    checkpoint_before: Number(input.checkpoint_before ?? 0) || 0,
    phase: input.phase ?? 'initializing',
    tier: null,
    owner: null,
    source_range: null,
    obligation_id: null,
    active_transaction: null,
    primary_failure: null,
    controller_exit: null,
    cleanup_resources: new Map(),
    cleanup_warnings: [],
    stale_lease_callbacks: [],
  };
}

export function bindMemorizeCheckpoint(runtime, checkpoint) {
  runtime.checkpoint = checkpoint ?? null;
  runtime.logical_run_id = checkpoint?.run_manifest?.logical_run_id
    ?? checkpoint?.run_id ?? runtime.logical_run_id;
  runtime.attempt_number = checkpoint?.run_manifest?.total_attempt_count
    ?? runtime.attempt_number;
  runtime.checkpoint_before = Number(checkpoint?.next_source_offset ?? runtime.checkpoint_before) || 0;
  return runtime;
}

export function trackMemorizeTransaction(runtime, transaction, detail = {}) {
  runtime.active_transaction = transaction ?? null;
  runtime.phase = detail.phase ?? runtime.phase;
  runtime.tier = detail.tier ?? null;
  runtime.owner = detail.owner ?? null;
  runtime.source_range = detail.source_range ?? runtime.source_range;
  runtime.obligation_id = detail.obligation_id ?? runtime.obligation_id;
  return transaction;
}

export function recordMemorizeOperationalPause(runtime, runResult, label, errorOrOutcome, tier = null) {
  const outcome = isMemorizeOutcome(errorOrOutcome)
    ? errorOrOutcome
    : memorizeOutcomeFromException(errorOrOutcome, { kind: 'paused' });
  const diagnostics = errorOrOutcome?.sme_request_diagnostics ?? outcome.evidence?.request_diagnostics ?? {};
  const pause = {
    ...diagnostics,
    label,
    tier,
    reason_code: outcome.reason_code,
    next_eligible_recovery_action: outcome.next_action,
    root_obligation_id: outcome.obligation_id,
    recorded_at: Date.now(),
  };
  runResult.operationalPauses = [
    ...(runResult.operationalPauses ?? []).filter((item) => item.reason_code !== pause.reason_code
      || item.next_resumable_child !== pause.next_resumable_child),
    pause,
  ].slice(-16);
  runtime.phase = 'operational_pause';
  runtime.tier = tier;
  return pause;
}

export function registerMemorizeCleanup(runtime, name, cleanup) {
  runtime.cleanup_resources.set(name, { cleanup, settled: false });
}

export async function cleanupMemorizeRuntime(runtime, onWarning = () => {}) {
  const warnings = [];
  for (const [name, resource] of runtime.cleanup_resources.entries()) {
    if (resource.settled) continue;
    resource.settled = true;
    try {
      await resource.cleanup?.();
    } catch (error) {
      const warning = {
        resource_name: name,
        classification: error?.name ?? 'Error',
        message: String(error?.message ?? error ?? 'Unknown cleanup failure').replace(/\s+/g, ' ').slice(0, 240),
      };
      warnings.push(warning);
      try { onWarning(warning, error); } catch { /* reporting cannot stop cleanup */ }
    }
  }
  runtime.cleanup_warnings.push(...warnings);
  return warnings;
}

export function captureMemorizePrimaryFailure(runtime, error) {
  if (runtime.primary_failure) return runtime.primary_failure;
  runtime.primary_failure = {
    normalized_exception_class: error?.name ?? 'Error',
    code: error?.code ?? null,
    bounded_message: String(error?.message ?? error ?? 'Unknown controller failure').replace(/\s+/g, ' ').slice(0, 300),
    stack_fingerprint_input: String(error?.stack ?? error?.message ?? error ?? 'unknown'),
    failure_stage: error?.sme_failure_stage ?? null,
    serialization_path: error?.sme_serialization_path ?? null,
    serialization_type: error?.sme_serialization_type ?? null,
    operation_type: error?.sme_operation_type ?? null,
  };
  return runtime.primary_failure;
}

export function buildMemorizeControllerExit(runtime, input = {}) {
  const exitPriority = (classification) => ({
    completed: 10, awaiting_actionable_recovery: 20, downstream_validation_pending: 30,
    operationally_paused: 30, manually_cancelled: 40,
    transaction_commit_failure: 80, transaction_rollback_failure: 90, internal_exception: 100,
  }[classification] ?? 50);
  const transaction = runtime.active_transaction;
  const failure = runtime.primary_failure;
  const candidate = {
    controller_invocation_id: runtime.invocation_id,
    logical_run_id: runtime.logical_run_id,
    attempt_number: runtime.attempt_number,
    page_instance_id: runtime.page_instance_id,
    phase: input.phase ?? runtime.phase,
    tier: input.tier ?? runtime.tier,
    owner: input.owner ?? runtime.owner,
    source_range: input.source_range ?? runtime.source_range,
    obligation_id: input.obligation_id ?? runtime.obligation_id,
    active_transaction_id: transaction?.transaction_id ?? null,
    active_transaction_state: transaction?.state ?? 'not_applicable',
    checkpoint_before: runtime.checkpoint_before,
    checkpoint_after: Number(runtime.checkpoint?.next_source_offset ?? runtime.checkpoint_before) || 0,
    reason_code: normalizeMemorizeReasonCode(input.reason_code ?? failure?.code, 'unknown_interruption'),
    classification: input.classification ?? (failure ? 'internal_exception' : 'completed'),
    code: failure?.code ?? null,
    normalized_exception_class: failure?.normalized_exception_class ?? null,
    bounded_message: failure?.bounded_message ?? null,
    stack_fingerprint: fingerprintStack(failure?.stack_fingerprint_input),
    failure_stage: failure?.failure_stage ?? null,
    serialization_path: failure?.serialization_path ?? null,
    serialization_type: failure?.serialization_type ?? null,
    operation_type: failure?.operation_type ?? null,
    resumable: input.resumable === true,
    next_eligible_action: input.next_eligible_action ?? null,
    recovery_state: input.recovery_state ?? null,
    resume_blocker_code: input.resume_blocker_code ?? null,
    at: input.at ?? Date.now(),
    finalize_transaction_evidence: input.finalize_transaction_evidence === true,
  };
  if (runtime.controller_exit && candidate.finalize_transaction_evidence) {
    runtime.controller_exit = createControllerExit({
      ...runtime.controller_exit,
      active_transaction_id: candidate.active_transaction_id,
      active_transaction_state: candidate.active_transaction_state,
      checkpoint_after: candidate.checkpoint_after,
      // The first meaningful failure remains evidence; Resume is a decision
      // about the settled checkpoint, never an attribute of that failure.
      ...(candidate.recovery_state ? {
        resumable: candidate.resumable,
        next_eligible_action: candidate.next_eligible_action,
        recovery_state: candidate.recovery_state,
        resume_blocker_code: candidate.resume_blocker_code,
      } : {}),
      at: candidate.at,
      finalize_transaction_evidence: true,
      transaction_evidence_finalized: true,
    });
    return runtime.controller_exit;
  }
  if (runtime.controller_exit
    && exitPriority(candidate.classification) <= exitPriority(runtime.controller_exit.classification)) {
    return runtime.controller_exit;
  }
  runtime.controller_exit = createControllerExit(candidate);
  return runtime.controller_exit;
}
