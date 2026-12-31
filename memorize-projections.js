/** Pure read models for UI and diagnostics. These functions never persist or mutate input. */
import { createCompactFailureDiagnostics, createFullDiagnosticsExport }
  from './memorize-domain-dtos.js';
import { observeMemorizeDiagnostics } from './memorize-diagnostic-boundary.js';
import { deriveRunStatus, normalizeRunStatusReport } from './run-status-utils.js';
import { assertSerializableDomain } from './serializable-domain.js';
import { isOperatorMemorizeStop } from './memorize-stop-control.js';
import { isActiveMemorizeCheckpoint } from './memorize-controller-heartbeat.js';
import { providerRequiresIntervention } from './provider-dispatch-boundary.js';
import { REVIEW_EXHAUSTED_OWNERS } from './exhausted-owner-review.js';

const cloneProjectionValue = (value) => {
  if (Array.isArray(value)) return value.map((item) => cloneProjectionValue(item));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, nested]) => {
    if (key === 'response_text' || key === 'response_body') return [];
    return [[key, cloneProjectionValue(nested)]];
  }));
};

export function selectRunOutcomePresentation(report, { running = false, formatIdentifier = String } = {}) {
  const status = report?.run_status ?? null;
  if (running || !status || status.lifecycle_status === 'not_run') return Object.freeze({ visible: false });
  const class_name = status.severity === 'success' ? 'sme_outcome_success'
    : status.severity === 'warning' ? 'sme_outcome_warning'
      : status.severity === 'error' ? 'sme_outcome_error' : 'sme_outcome_info';
  const source = status.completion_evidence?.source_message_count;
  const committed = status.completion_evidence?.committed_message_count;
  const noticeSuffix = status.notice_count > 0
    ? ` ${status.notice_count} safe quality notice${status.notice_count === 1 ? '' : 's'} also remain available in diagnostics.` : '';
  const recoverySuffix = status.recovered_error_count > 0
    ? ` ${status.recovered_error_count} other failed extraction obligation${status.recovered_error_count === 1 ? ' was' : 's were'} recovered.` : '';
  const diagnosticSuffix = report.diagnostics_detail === 'compact' && report.diagnostic_observer_failure
    ? ' Full diagnostics are unavailable; the export contains the projection error.' : '';
  const outcomeDetail = status.lifecycle_status === 'completed' && status.unresolved_error_count > 0
    ? `All ${Number(source ?? committed ?? 0).toLocaleString()} messages were processed and finalization completed, but ${status.unresolved_error_count} memory extraction${status.unresolved_error_count === 1 ? '' : 's'} remain unresolved.${recoverySuffix}${noticeSuffix}`
    : status.lifecycle_status === 'completed' && status.outcome_status === 'completed_recovered_errors'
      ? status.recovered_error_count > 0
        ? `${status.recovered_error_count} failed extraction obligation${status.recovered_error_count === 1 ? ' was' : 's were'} recovered; none remain unresolved.${noticeSuffix}`
        : `${status.physical_failure_observation_count} transient failure observation${status.physical_failure_observation_count === 1 ? ' was' : 's were'} recorded; none remain unresolved.${noticeSuffix}`
      : status.lifecycle_status === 'completed' && status.notice_count > 0
        ? `Processing and finalization completed with ${status.notice_count} safe quality notice${status.notice_count === 1 ? '' : 's'}.`
        : status.lifecycle_status === 'completed'
          ? `${Number(committed ?? source ?? 0).toLocaleString()} source messages were safely committed and finalization completed.`
          : formatIdentifier(status.recovery_reason_code ?? status.status_reason_codes.join(', '), 'status unavailable');
  const detail = outcomeDetail + diagnosticSuffix;
  return Object.freeze({
    visible: true,
    class_name,
    aria_label: `${status.label}. ${detail}`,
    label: status.label,
    icon: status.icon,
    detail,
    header_severity_class: status.severity === 'error' ? 'sme_status_error'
      : status.severity === 'warning' ? 'sme_status_warning' : null,
    unresolved_error_label: status.severity === 'error' && status.unresolved_error_count > 0
      ? `${status.unresolved_error_count} unresolved extraction error${status.unresolved_error_count === 1 ? '' : 's'}` : null,
  });
}

export function selectRecoveryPresentation(input = {}) {
  const {
    checkpoint, rawSummary, recovery, manifest = {}, resumeEligibility = {},
    running: runtimeRunning = false, transaction = null, formatIdentifier = String,
  } = input;
  const authority = recovery?.authoritative_recovery ?? null;
  const running = runtimeRunning || authority?.state === 'actively_running';
  if (!running && recovery?.access_check) return Object.freeze({
    visible: true, disabled: false, label: 'Check Provider Access',
    title: 'Test access with a short prompt. No chat messages are sent. Resume remains manual.',
    status_text: `Blocked — HTTP ${recovery.access_check.reason.slice(-3)}. Check the provider URL, credentials and portal rules, then check access. This preserves completed work and request limits.`,
    auto_resume_eligible: false,
  });
  const refusal = [authority?.resume_blockers?.[0]?.reason_code, recovery?.blocked_reason_code,
    rawSummary?.reason_code].find(providerRequiresIntervention);
  if (!running && refusal && (!checkpoint || authority?.state === 'resume_blocked' || recovery?.blocked)) {
    const status = refusal.slice('provider_http_'.length);
    return Object.freeze({
      visible: true, disabled: true, label: 'Recovery Change Required',
      title: 'Repeating this request cannot resolve the HTTP refusal.',
      status_text: `Blocked — HTTP ${status}. Check the provider URL, credentials and portal access rules. Safely completed work remains preserved. Inspect diagnostics before starting another run.`,
      auto_resume_eligible: false,
    });
  }
  if (!checkpoint) {
    const reason = rawSummary?.reason_code
      ? ` Reason: ${formatIdentifier(rawSummary.reason_code, 'unknown reason')}.` : '';
    return Object.freeze({
      visible: rawSummary?.available === true,
      disabled: true,
      label: 'Resume Incomplete Run',
      title: 'Resume the last incomplete Memorize Chat run from its last safely committed chunk.',
      status_text: rawSummary?.available
        ? `Incomplete Memorize Chat run cannot safely resume (${rawSummary.status ?? 'invalid checkpoint'}). Start a new run after inspecting diagnostics.${reason}` : '',
      auto_resume_eligible: false,
    });
  }
  if (authority?.state === 'completed') return Object.freeze({
    visible: false, disabled: true, label: 'Resume Incomplete Run',
    title: 'The prior Memorize Chat run completed.', status_text: '',
    auto_resume_eligible: false,
  });
  if (authority?.state === 'terminal_failure') return Object.freeze({
    visible: true, disabled: true, label: 'Terminal Failure',
    title: 'The prior run ended in a terminal failure and has no safe executable Resume action.',
    status_text: `Terminal failure — ${formatIdentifier(
      authority.resume_blockers?.[0]?.reason_code, 'no safe recovery action is available')}. Completed work remains preserved.`,
    auto_resume_eligible: false,
  });
  if (authority?.state === 'recoverable_after_automatic_repair') return Object.freeze({
    visible: true, disabled: true, label: 'Repairing Incomplete Run',
    title: 'A closed controller or stale transaction is being reconciled before Resume is enabled.',
    status_text: 'Recoverable — automatic state repair is settling stale ownership before a safe Resume is offered. No provider request is sent during this repair.',
    auto_resume_eligible: false,
  });
  if (authority?.state === 'resume_blocked') return Object.freeze({
    visible: true, disabled: true, label: 'Recovery Change Required',
    title: 'Resume is blocked until the exact recovery condition is resolved.',
    status_text: `Blocked — ${formatIdentifier(
      authority.resume_blockers?.[0]?.reason_code, 'no executable recovery action')}. Safely completed work remains preserved.`,
    auto_resume_eligible: false,
  });
  if (recovery?.blocked && !authority) {
    const blocked = recovery.blocked_obligations ?? [];
    const affected = blocked.map((item) => `${item.tier}${item.owner ? `/${item.owner}` : ''} ${item.source_range?.start ?? '?'}–${item.source_range?.end ?? '?'}`).join(', ');
    const unresolved = Number(recovery.unresolved_obligation_count ?? blocked.length);
    return Object.freeze({ visible: true, disabled: true, label: 'Recovery Change Required',
      title: 'The remaining obligations exhausted every available recovery strategy. Safe progress is preserved.',
      status_text: `Blocked — recovery change required. ${unresolved} unresolved extraction obligation${unresolved === 1 ? '' : 's'}${affected ? `: ${affected}` : ''}. Safe progress is preserved, but another identical Resume is not useful. Change the provider/model configuration or install an updated build.`,
      auto_resume_eligible: false });
  }
  if (!running && !transaction && resumeEligibility.eligible
    && authority?.next_executable_action === REVIEW_EXHAUSTED_OWNERS) {
    const range = authority.pending_obligation.source_range;
    const owners = authority.review_owners.join(', ');
    const message = `Long-Term needs a local review for ${owners}, messages ${range.start + 1}–${range.end + 1}. No further provider request will be made for this batch. Verified work is preserved. If the evidence is unclear, confirm only if there is no update.`;
    return Object.freeze({ visible: true, disabled: false, label: 'Review Missing Owners',
      title: message, status_text: message, auto_resume_eligible: false });
  }
  const total = Number(manifest.source_window?.message_count ?? recovery?.source_message_count) || 0;
  const committed = Math.min(Number(recovery?.safely_committed_offset ?? checkpoint.next_source_offset) || 0, total);
  const attemptText = manifest.attempt_count > 1 ? ` across ${manifest.attempt_count} attempts` : '';
  const rangeText = `${manifest.cumulative_range_count ?? 0} coalesced committed range${manifest.cumulative_range_count === 1 ? '' : 's'}`;
  const traversalCount = Number(manifest.cumulative_committed_count ?? committed) || 0;
  const furthest = Math.max(-1, ...(manifest.cumulative_committed_ranges ?? []).map((range) => Number(range.source_end_index ?? range.end_offset ?? -1)));
  const backlog = Number(recovery?.recovery_backlog_count ?? 0);
  const progressText = `contiguous checkpoint ${committed}/${total}; ${traversalCount} source messages traversed${furthest >= 0 ? ` through source index ${furthest}` : ''}; ${backlog} recovery backlog obligation${backlog === 1 ? '' : 's'}`;
  const finalization = recovery?.finalization;
  const finalizationText = finalization?.completed_phase_count
    ? ` ${finalization.completed_phase_count} finalization phase${finalization.completed_phase_count === 1 ? '' : 's'} are safely committed${finalization.active_phase ? `; retrying ${formatIdentifier(finalization.active_phase, 'pending phase')}` : ''}.` : '';
  const operatorActionRequired = resumeEligibility.eligible !== true;
  const stopReason = checkpoint.run_manifest?.terminal_reason_code;
  const intentionallyStopped = stopReason === 'manual_cancel' || isOperatorMemorizeStop(stopReason);
  const accessVerified = authority?.pending_obligation?.exact_reason_code === 'provider_access_verified';
  const reconstructing = resumeEligibility.decision === 'reconstruct_successor_from_committed_boundary';
  const providerText = authority?.next_executable_action === 'repartition_session_window'
    ? ' Resume first partitions the exhausted Session window locally, down to individual messages if needed. Only new children can send requests.'
    : recovery?.exact_recovery_stage === 'single_source_unit_regeneration'
    ? ' Remaining malformed output will be retried one source message at a time; each validated result is saved before the next message.'
    : recovery?.exact_pending_obligation
      ? ` Pending ${recovery.exact_pending_obligation.tier === 'session' ? 'Session' : 'Long-Term'} obligation ${recovery.exact_pending_obligation.source_range?.start ?? '?'}–${recovery.exact_pending_obligation.source_range?.end ?? '?'}: ${formatIdentifier(recovery.exact_pending_obligation.exact_reason_code, 'pending recovery')}. Next action: ${formatIdentifier(authority?.next_executable_action ?? recovery.exact_pending_obligation.next_eligible_action, 'resume exact obligation')}.` : '';
  const transactionLocked = Boolean(transaction);
  const disabled = running || transactionLocked || operatorActionRequired;
  const label = running ? 'Resumed Automatically'
    : reconstructing ? 'Resume From Safe Boundary' : 'Resume Incomplete Run';
  const title = running
    ? transactionLocked ? `Resume is unavailable until stale transaction ${transaction.transaction_id} is safely rolled back.`
      : 'This incomplete Memorize Chat run has already resumed. Use Pause now or Stop after checkpoint to stop it.'
    : operatorActionRequired ? `Resume is blocked: ${formatIdentifier(resumeEligibility.reason, 'recovery change required')}.`
      : reconstructing ? 'Rebuild the missing successor plan from the safely committed Short-Term boundary without repeating the prior segment.'
        : 'Resume the last incomplete Memorize Chat run from its last safely committed chunk.';
  const resumeScope = authority?.next_executable_action === 'continue_source_traversal'
    ? 'Resume continues source traversal from the contiguous checkpoint.'
    : authority?.next_executable_action === 'continue_finalization'
      ? 'Resume continues unfinished finalization without repeating committed phases.'
      : 'Resume continues the exact active obligation without restarting at the contiguous checkpoint.';
  const authorityText = authority?.state === 'awaiting_safe_resume' && !operatorActionRequired
    ? ` Safe Resume is authorized for ${formatIdentifier(authority.next_executable_action, 'the exact pending obligation')}; no completed sibling obligation will be repeated.` : '';
  const status_text = running
    ? transactionLocked ? `Resume temporarily unavailable: an in-memory transaction lock remains for ${transaction.owner?.phase ?? 'unknown phase'}. Starting Resume will first audit and roll back that stale lock; no committed work will be discarded.`
      : `Resumed automatically — processing continues; ${progressText}${attemptText} (${rangeText}). Later safe work remains preserved while mandatory backlog recovery blocks finalization.${finalizationText}${providerText}`
    : operatorActionRequired ? `Resume is blocked (${formatIdentifier(resumeEligibility.decision, 'blocked')}: ${formatIdentifier(resumeEligibility.reason, 'recovery change required')}). Safely completed work remains preserved.`
      : reconstructing ? `Short-Term progress is safely committed. Resume will reconstruct the missing successor plan at the committed boundary without regenerating the prior segment.${finalizationText}`
        : `${intentionallyStopped ? 'Memorize Chat paused; waiting for manual Resume' : 'Incomplete Memorize Chat run available'}: ${progressText}${attemptText} (${rangeText}). Later safe work remains preserved. ${resumeScope}${authorityText}${finalizationText}${providerText}`;
  return Object.freeze({ visible: true, disabled, label, title, status_text,
    auto_resume_eligible: !disabled
      && !intentionallyStopped && !accessVerified
      && (isActiveMemorizeCheckpoint(checkpoint.status) || checkpoint.status === 'awaiting_manual_resume') });
}

/**
 * One publication path for the final transaction and subsequent export.
 * Live diagnostic overlays can fail to project without changing the settled
 * execution facts. A published compact report is already the final read model.
 */
export function publishMemorizeDiagnostics(execution, { current = {}, createdAt = Date.now() } = {}) {
  if (execution.diagnostics_detail === 'compact') return cloneProjectionValue(execution);
  const report = { ...execution, ...current };
  const publication = observeMemorizeDiagnostics(() => {
    // Validate before redaction so a bad feature value retains its exact path
    // rather than being silently converted into a plain object.
    const full = createFullDiagnosticsExport(report, createdAt);
    const normalized = normalizeRunStatusReport(cloneProjectionValue(full));
    assertSerializableDomain(normalized, {
      path: '$.full_diagnostics', stage: 'diagnostic_status_publication',
      operation_type: 'diagnostics_export',
    });
    return normalized;
  }, createdAt);
  if (publication.ok) return publication.value;
  const runStatus = deriveRunStatus(execution);
  return cloneProjectionValue(createCompactFailureDiagnostics({
    core_workflow_completed: runStatus.lifecycle_status === 'completed',
    run_status: runStatus,
    diagnostic_observer_failure: publication.failure,
    build_identity: execution.build_identity ?? current.build_identity,
    memorize_timing: report.memorize_timing,
    controller_exit: execution.controller_exit ?? execution.authoritative_obligation_ledger?.last_controller_exit,
    root_error: execution.root_error ?? (!execution.controller_exit
      && !execution.authoritative_obligation_ledger?.last_controller_exit ? execution.error_details?.[0] : null),
    authoritative_obligation_ledger: execution.authoritative_obligation_ledger,
    provider_attempt_audit: execution.provider_attempt_audit,
    provider_completion_journal: execution.provider_completion_journal,
    controller_heartbeat: execution.controller_heartbeat,
    catch_up_recovery: {
      ...execution.catch_up_recovery,
      logical_run: execution.logical_run ?? execution.catch_up_recovery?.logical_run,
      logical_run_id: execution.logical_run?.logical_run_id ?? execution.run_id
        ?? execution.catch_up_recovery?.logical_run_id,
      source_message_count: runStatus.completion_evidence.source_message_count,
      safely_committed_offset: execution.catch_up_recovery?.safely_committed_offset
        ?? execution.logical_run?.cumulative_committed_count ?? null,
    },
  }, createdAt));
}

export function selectDiagnosticsProjection(input = {}) {
  const { completedRun = null, current = {}, createdAt = Date.now() } = input;
  // A previous attempt is historical evidence, not the base of a live report.
  if (current.catch_up_recovery?.authoritative_recovery?.state === 'actively_running') {
    const report = createCompactFailureDiagnostics(current, createdAt);
    const prior = completedRun?.controller_exit ?? completedRun?.authoritative_obligation_ledger?.last_controller_exit;
    return cloneProjectionValue({ ...report, diagnostic_type: 'active_catchup_progress',
      status: 'in_progress', operational_status: 'in_progress', severity: 'info',
      root_error: null, controller_state: { ...report.controller_state, exit_classification: null },
      authoritative_recovery: current.catch_up_recovery.authoritative_recovery,
      logical_run: current.catch_up_recovery.logical_run,
      ...(prior ? { previous_attempt: { reason_code: prior.reason_code ?? null,
        classification: prior.classification ?? null } } : {}),
    });
  }
  if (completedRun) return publishMemorizeDiagnostics(completedRun, { current, createdAt });
  if (!current.fresh_start_postcondition_audit && !current.manual_idempotence
    && !current.live_memory_health && !current.catch_up_recovery?.available) return null;
  if (current.catch_up_recovery?.available) {
    return cloneProjectionValue(createCompactFailureDiagnostics(current, createdAt));
  }
  return cloneProjectionValue({
    version: 2,
    created_at: createdAt,
    diagnostic_type: 'pre_run_state_audit',
    status: current.catch_up_recovery?.available ? 'incomplete' : 'not_run',
    operational_status: current.catch_up_recovery?.available ? 'incomplete' : 'not_run',
    automatic_stabilization: null,
    provider_calls_during_audit: 0,
    ...current,
  });
}

