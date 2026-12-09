import { cloneSerializableDomain } from './serializable-domain.js';
import { closeMemorizeControllerHeartbeat, isActiveMemorizeCheckpoint } from './memorize-controller-heartbeat.js';
import { reconcileMemorizeRunningObligations, reconcileMemorizeLifecycleFromJournal,
  recordMemorizeControllerExit } from './memorize-obligation-ledger.js';
import { settleOrphanedProviderAttempts, reconcileProviderRecoveryWindowsFromLedger } from './provider-attempt-audit.js';
import { deriveMemorizeRecoveryAuthority } from './memorize-recovery-authority.js';
import { reconcileInterruptedExtractionEvents } from './live-memory-health.js';

/** Serialize repair and execution for this chat across tabs of this origin. */
export async function withMemorizeChatOwnership(locks, scope, operation) {
  if (!locks?.request || !scope) return operation({ exclusive: false });
  return locks.request(`smart-memory-enhanced:memorize:${scope}`, { ifAvailable: true },
    (lock) => lock ? operation({ exclusive: true }) : { status: 'ownership_busy', wait_ms: 5000 });
}

export function hasUnsettledMemorizeStartup(metadata) {
  const saved = metadata?.catch_up_checkpoint;
  const manifest = saved?.run_manifest;
  if (!manifest?.logical_run_id || !manifest.obligation_ledger
    || (!isActiveMemorizeCheckpoint(saved.status)
      && !['awaiting_manual_resume', 'blocked_reconciliation_required', 'blocked_recovery_change_required'].includes(saved.status))) return false;
  return isActiveMemorizeCheckpoint(saved.status) || saved.controller_heartbeat?.terminal === false
    || saved.transaction_lifecycle?.state === 'active'
    || (metadata.live_memory_health?.provider_attempt_audit?.recent_attempts ?? []).some((attempt) =>
      attempt.logical_run_id === manifest.logical_run_id && attempt.terminal_outcome === 'running');
}

/** Make a local-only recovery proposal from the last durable snapshot. */
export function prepareMemorizeStartupRecovery(metadata, {
  exclusive = false, runtimeBusy = false, at = Date.now(), staleAfterMs = 300000,
  interruptionReason = 'unclassified_page_interruption',
} = {}) {
  const saved = metadata?.catch_up_checkpoint;
  const manifest = saved?.run_manifest;
  if (runtimeBusy || !hasUnsettledMemorizeStartup(metadata)) {
    return { status: 'not_needed' };
  }
  const belongsToRun = (attempt) => attempt.logical_run_id === manifest.logical_run_id;
  const running = (metadata.live_memory_health?.provider_attempt_audit?.recent_attempts ?? [])
    .filter((attempt) => belongsToRun(attempt) && attempt.terminal_outcome === 'running');
  const heartbeat = saved.controller_heartbeat;
  const openOwner = heartbeat?.terminal === false;
  const openTransaction = saved.transaction_lifecycle?.state === 'active';
  // A saved provider audit is historical. Only live runtime ownership or a
  // recent unleased owner may defer repair, never a persisted "running" bit.
  const lastProgress = Number(heartbeat?.last_progress_at ?? saved.updated_at);
  if (!(exclusive && heartbeat?.page_owner_lease === true)
    && (openOwner || openTransaction || (running.length && heartbeat?.terminal !== true))
    && Number.isFinite(lastProgress) && at - lastProgress < staleAfterMs) {
    return { status: 'waiting_for_stale_owner',
      wait_ms: Math.min(staleAfterMs, Math.max(1, lastProgress + staleAfterMs - at + 1)) };
  }

  const proposal = cloneSerializableDomain(metadata, { stage: 'memorize_startup_recovery' });
  const checkpoint = proposal.catch_up_checkpoint;
  const run = checkpoint.run_manifest;
  const audit = proposal.live_memory_health?.provider_attempt_audit;
  const reason = 'startup_owner_reconciled';
  const settled = settleOrphanedProviderAttempts(proposal, { logical_run_id: run.logical_run_id, reason_code: reason });
  const journal = proposal.provider_completion_journal;
  const runningRepair = reconcileMemorizeRunningObligations(run.obligation_ledger, audit, journal);
  run.obligation_ledger = reconcileMemorizeLifecycleFromJournal(runningRepair.ledger, {
    logical_run_id: run.logical_run_id, journal, provider_attempts: audit, at,
  }).ledger;
  reconcileProviderRecoveryWindowsFromLedger(proposal, run.obligation_ledger, at);
  reconcileInterruptedExtractionEvents(proposal, checkpoint, { reason: interruptionReason, now: at });
  const transaction = checkpoint.transaction_lifecycle;
  if (transaction?.state === 'active') checkpoint.transaction_lifecycle = {
    ...transaction, state: 'rolled_back', terminal_disposition: 'restored_last_durable_checkpoint',
    exact_reason_code: reason, settled_at: at, updated_at: at,
  };
  if (heartbeat?.terminal !== true) {
    closeMemorizeControllerHeartbeat(checkpoint, null, { classification: reason, reason_code: reason }, at);
  }
  checkpoint.status = 'awaiting_manual_resume';
  checkpoint.updated_at = at;
  const authority = deriveMemorizeRecoveryAuthority({
    checkpoint, ledger: run.obligation_ledger, provider_audit: audit, provider_completion_journal: journal,
    controller_heartbeat: checkpoint.controller_heartbeat, transaction_lifecycle: checkpoint.transaction_lifecycle,
    checkpoint_status: checkpoint.status,
  });
  checkpoint.startup_recovery = {
    status: 'repaired', at, interrupted_controller_id: heartbeat?.controller_invocation_id ?? null,
    settled_attempt_ids: settled.settled_attempt_ids,
    next_action: authority.resume_eligible ? authority.next_executable_action : null,
    blocker: authority.resume_eligible ? null : authority.resume_blockers[0]?.reason_code ?? null,
  };
  if (heartbeat?.controller_invocation_id && openOwner) recordMemorizeControllerExit(run.obligation_ledger, {
    controller_invocation_id: heartbeat.controller_invocation_id, logical_run_id: run.logical_run_id,
    active_transaction_id: transaction?.transaction_id ?? null, active_transaction_state: checkpoint.transaction_lifecycle?.state,
    classification: reason, reason_code: reason, resumable: authority.resume_eligible,
    next_eligible_action: authority.resume_eligible ? authority.next_executable_action : null, at,
  });
  return { status: 'repaired', metadata: proposal, authority, settled_attempt_ids: settled.settled_attempt_ids };
}

/** Do not expose a repaired checkpoint or authorize dispatch before the save succeeds. */
export async function recoverMemorizeStartup({ load, persist, ...options }) {
  const saved = load();
  const result = prepareMemorizeStartupRecovery(saved, options);
  if (result.status !== 'repaired') return result;
  await persist(result.metadata, saved);
  return result;
}
