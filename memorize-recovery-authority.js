import { deriveMemorizeResumeEligibility } from './memorize-authority-model.js';
import { getMemorizeActionContract, projectMemorizeObligationLedger }
  from './memorize-obligation-ledger.js';
import { deriveRecoveryStageEligibility } from './recovery-stage-eligibility.js';
import { resumeNoProgressBlockIsCurrent, snapshotMemorizeResumeProgress }
  from './memorize-resume-progress.js';
import { projectMemorizeKernelStatus } from './memorize-execution-kernel.js';
import { hasSessionActionHandler } from './session-action-controller.js';
import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions } from './memorize-provider-policy.js';
import { REPARTITION_SESSION_WINDOW } from './malformed-repartition-policy.js';
import { REVIEW_EXHAUSTED_OWNERS } from './exhausted-owner-review.js';
import { isActiveMemorizeCheckpoint } from './memorize-controller-heartbeat.js';

/** Only unfinished, plan-driven Short-Term work needs the specialized preflight. */
function requiresShortTermRecovery(finalization) {
  const disposition = finalization?.phase_dispositions?.shortterm_extraction;
  if (finalization?.completed_phases?.shortterm_extraction?.completed_at
    || (disposition?.disposition === 'explicitly_skipped' && disposition.allowed_policy === true)) return false;
  // The active phase marker alone is saved before any work starts. Ordinary
  // compaction can resume from its summary checkpoint without a recovery plan.
  return Boolean(finalization?.shortterm_recovery_plan
    || finalization?.shortterm_post_commit_recovery_marker
    || finalization?.shortterm_failure_state || disposition?.disposition === 'failed');
}

export function selectMemorizeResumePreflight(authority, {
  finalization, evaluateShortTerm,
} = {}) {
  const action = authority?.next_executable_action ?? null;
  if (authority?.resume_eligible !== true || !action) return {
    eligible: false, decision: 'blocked',
    reason: authority?.resume_blockers?.[0]?.reason_code ?? 'no_executable_recovery_action',
    next_eligible_action: null,
  };
  if (action === 'continue_finalization' && requiresShortTermRecovery(finalization)) {
    const eligibility = evaluateShortTerm?.() ?? {
      eligible: false, decision: 'blocked', reason: 'shortterm_recovery_validation_required',
    };
    return { ...eligibility, next_eligible_action: eligibility.eligible ? action : null };
  }
  return {
    eligible: true, decision: action,
    reason: action === REPARTITION_SESSION_WINDOW ? 'exhausted_window_can_be_repartitioned'
      : authority.pending_obligation ? 'exact_recovery_action_available' : action,
    next_eligible_action: action,
  };
}

const terminalTransactionStates = new Set([
  'committed', 'rolled_back', 'commit_failed_with_exact_state',
  'rollback_failed_with_exact_state',
]);

/** One pure recovery decision consumed by UI, controller, diagnostics and exit records. */
export function deriveMemorizeRecoveryAuthority(input = {}) {
  const checkpoint = input.checkpoint ?? null;
  const ledger = input.ledger ?? null;
  const kernelRequired = checkpoint != null || input.require_execution_kernel === true;
  const kernelPresent = Boolean(ledger?.execution_kernel);
  const projection = input.projection ?? projectMemorizeObligationLedger(ledger);
  const kernelStatus = kernelPresent
    ? projectMemorizeKernelStatus(ledger, {
      controller_active: input.controller_heartbeat?.terminal === false,
    }) : null;
  const pending = kernelStatus?.exact_pending_obligation
    ?? projection.next_eligible_obligation ?? null;
  const providerAudit = input.provider_audit ?? null;
  const heartbeat = input.controller_heartbeat ?? null;
  const transaction = input.transaction_lifecycle ?? null;
  const physicalRunning = (providerAudit?.recent_attempts ?? [])
    .filter((attempt) => attempt?.terminal_outcome === 'running');
  const live = input.live_transaction;
  const liveController = heartbeat?.terminal === false && Boolean(heartbeat.controller_invocation_id)
    && (!input.checkpoint || (live?.state === 'active'
      && live.transaction_id === transaction?.transaction_id
      && live.transaction_id === heartbeat.active_transaction_id
      && live.owner?.controller_instance_id === heartbeat.controller_invocation_id
      && live.owner?.logical_run_id === ledger?.logical_run_id
      && live.owner?.page_instance_id === heartbeat.page_instance_id));
  const ownedRunning = physicalRunning.filter((attempt) => liveController
    && attempt.controller_instance_id
    && attempt.controller_instance_id === heartbeat.controller_invocation_id);
  const orphanedRunning = physicalRunning.filter((attempt) => !ownedRunning.includes(attempt));
  const recoveryWindow = pending ? providerAudit?.obligations?.[
    pending.parent_obligation_id ?? pending.obligation_id
  ]?.recovery_windows?.[pending.source_fingerprint] ?? null : null;
  const stageEligibility = recoveryWindow ? deriveRecoveryStageEligibility(recoveryWindow) : null;
  const sourceMessageCount = Number(input.source_message_count
    ?? checkpoint?.run_manifest?.source_window?.message_count ?? 0);
  const nextSourceOffset = Number(input.next_source_offset
    ?? checkpoint?.next_source_offset ?? 0);
  const sourceTraversalPending = !pending && sourceMessageCount > 0
    && nextSourceOffset < sourceMessageCount;
  const finalizationPending = !pending && !sourceTraversalPending
    && checkpoint != null && !['completed', 'terminal_failure'].includes(
      input.checkpoint_status ?? checkpoint.status);
  const preliminaryAction = kernelStatus?.next_action ?? (stageEligibility?.blocked === false
    ? 'dispatch_provider_request' : pending?.next_eligible_action
      ?? (sourceTraversalPending ? 'continue_source_traversal'
        : finalizationPending ? 'continue_finalization' : null));
  const transactionContradiction = transaction?.state === 'active' && !liveController
    || terminalTransactionStates.has(transaction?.state) && isActiveMemorizeCheckpoint(input.checkpoint_status);
  const activeTransaction = transaction?.state === 'active' ? transaction : null;
  const base = deriveMemorizeResumeEligibility({
    ledger, projection, provider_audit: providerAudit,
    active_transaction: activeTransaction,
  });
  const exactAction = kernelStatus || !pending ? preliminaryAction : null;
  const blockers = [];
  const currentProgressSnapshot = snapshotMemorizeResumeProgress({
    checkpoint, ledger, provider_audit: providerAudit,
  });
  if (resumeNoProgressBlockIsCurrent(checkpoint?.resume_progress,
    currentProgressSnapshot)) blockers.push({
    reason_code: 'resume_no_progress_same_action',
    evidence: checkpoint.resume_progress,
  });
  if (kernelRequired && !kernelPresent) blockers.push({
    reason_code: 'execution_kernel_required',
    evidence: null,
  });
  if (transactionContradiction) blockers.push({
    reason_code: 'transaction_checkpoint_lifecycle_requires_repair',
    evidence: { transaction_id: transaction?.transaction_id ?? null,
      transaction_state: transaction?.state ?? null,
      checkpoint_status: input.checkpoint_status ?? null },
  });
  if (orphanedRunning.length) blockers.push({
    reason_code: 'orphaned_provider_attempt_requires_repair',
    evidence: { attempt_ids: orphanedRunning.map((item) => item.attempt_id) },
  });
  if (stageEligibility?.blocked && getMemorizeActionContract(exactAction)?.provider_call_required) blockers.push({
    reason_code: stageEligibility.reason_code,
    evidence: { attempted_stages: stageEligibility.attempted_stages,
      exhausted_stages: stageEligibility.exhausted_stages },
  });
  // The foundational eligibility model is fail-closed.  No later projection
  // may advertise Resume when it found an invariant, active-runtime, or
  // transaction blocker for the same canonical state.
  if (!liveController && base.eligible !== true && !['no_pending_resume_obligation'].includes(base.reason_code)) {
    blockers.push({
      reason_code: base.reason_code ?? 'base_resume_eligibility_rejected',
      evidence: base.invariant_violations ?? null,
    });
  }
  if (!blockers.length && pending && kernelStatus && kernelStatus.action_executable !== true) blockers.push({
    reason_code: kernelStatus.exact_blocker ?? 'no_executable_canonical_action', evidence: null,
  });
  const actionContract = getMemorizeActionContract(exactAction);
  let providerBudgetExhausted = false;
  if (pending && actionContract?.provider_call_required) {
    const leafAttemptCount = countMemorizeLeafTransmissions(pending, providerAudit);
    const policy = assessMemorizeProviderDispatch(checkpoint?.run_manifest?.provider_profile, {
      leaf_attempt_count: leafAttemptCount,
    });
    if (!policy.allowed) {
      providerBudgetExhausted = true;
      blockers.unshift({
        reason_code: policy.reason_code,
        evidence: { leaf_attempt_count: leafAttemptCount, maximum_transmissions: policy.maximum_transmissions },
      });
    }
  }
  const missingSessionHandler = pending?.tier === 'session' && exactAction && !hasSessionActionHandler(exactAction);
  if (missingSessionHandler) {
    blockers.push({ reason_code: 'canonical_action_has_no_handler', evidence: { action: exactAction, tier: 'session' } });
  }
  const status = input.checkpoint_status ?? checkpoint?.status;
  const terminalFailure = ['terminal_failure', 'failed'].includes(status);
  const eligible = !liveController && status !== 'completed' && !terminalFailure
    && blockers.length === 0 && Boolean(exactAction)
    && (sourceTraversalPending || finalizationPending || kernelStatus?.action_executable === true
      || actionContract != null);
  const providerCallPermitted = eligible && (sourceTraversalPending || finalizationPending
    || kernelStatus?.provider_call_required === true
    || actionContract?.provider_call_required === true);
  const state = status === 'completed' ? 'completed'
    : terminalFailure ? 'terminal_failure'
      : liveController ? 'actively_running'
    : blockers.some((item) => item.reason_code.includes('requires_repair'))
      ? 'recoverable_after_automatic_repair'
      : eligible ? 'awaiting_safe_resume'
        : projection.pending_obligation_count > 0 || sourceTraversalPending || finalizationPending
          ? 'resume_blocked' : 'completed';
  return Object.freeze({
    schema_version: 1,
    state,
    pending_obligation: pending,
    exact_recovery_stage: [REPARTITION_SESSION_WINDOW, REVIEW_EXHAUSTED_OWNERS].includes(exactAction) ? exactAction
      : stageEligibility?.eligible_action ?? pending?.recovery_stage ?? null,
    next_executable_action: missingSessionHandler || providerBudgetExhausted ? null : exactAction,
    ...(exactAction === REVIEW_EXHAUSTED_OWNERS ? { review_owners: [...ledger.execution_kernel
      .recovery_capsules[pending.obligation_id].owner_coverage.owners_requiring_recovery] } : {}),
    resume_eligible: eligible,
    resume_blockers: liveController ? [] : blockers,
    provider_call_permitted: providerCallPermitted,
    source_traversal_pending: sourceTraversalPending,
    finalization_pending: finalizationPending,
    transaction_repair_required: transactionContradiction,
    orphaned_provider_attempt_ids: orphanedRunning.map((item) => item.attempt_id),
    provider_attempt_owned_by_live_controller: ownedRunning.length > 0,
    base_resume_eligibility: base,
    canonical_kernel_status: kernelStatus,
    invariants: {
      closed_controller_owns_no_running_attempt: !orphanedRunning.length,
      rolled_back_transaction_has_no_in_progress_checkpoint: !(
        terminalTransactionStates.has(transaction?.state) && isActiveMemorizeCheckpoint(input.checkpoint_status)),
      one_action_or_exact_blocker: Boolean(exactAction) || blockers.length > 0,
      ui_controller_resume_agreement: true,
    },
  });
}
