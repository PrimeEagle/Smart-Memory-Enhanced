import { providerFailureState } from './provider-dispatch-boundary.js';
import {
  applyMemorizeLifecycleEvent,
  ensureMemorizeObligationLedger,
  getCanonicalMemorizeObligation,
  MEMORIZE_ACTIONS,
  projectMemorizeObligationLedger,
} from './memorize-obligation-ledger.js';
import {
  selectMemorizeRecoveryAction,
  createMemorizeRecoveryCapsule,
} from './memorize-recovery-capsule.js';
import { preparePersistenceCommand, providerCompletionIdentity }
  from './persistence-command.js';
import { hasVerifiedMultiOwnerCoverage } from './multi-owner-coverage.js';
import { selectExhaustedSessionPartition } from './malformed-repartition-policy.js';
import { REVIEW_EXHAUSTED_OWNERS, selectExhaustedOwnerReview, resolveOwnerReview } from './exhausted-owner-review.js';
import { assertSerializableDomain, cloneSerializableDomain } from './serializable-domain.js';
import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions } from './memorize-provider-policy.js';
import { hasLongtermChildRoute } from './longterm-recovery-tree.js';

export const MEMORIZE_EXECUTION_KERNEL_VERSION = 3;
export const MEMORIZE_ACTION_HANDLER_REVISION = 1;
export { MEMORIZE_ACTIONS };
export function canonicalizeMemorizeKernelAction(action) {
  return MEMORIZE_ACTIONS.includes(action) ? action : null;
}
export const MEMORIZE_ACTION_RECEIPT_PHASES = Object.freeze([
  'action_selected', 'action_started', 'provider_attempt_registered',
  'provider_request_started', 'provider_response_received', 'command_committed',
  'checkpoint_advanced', 'action_failed',
]);
const TERMINAL_STATES = new Set(['durably_committed', 'explicit_no_update']);
const bounded = (items = [], maximum = 512) => items.slice(-maximum);

function clone(value) {
  return value == null ? value : cloneSerializableDomain(value, {
    path: '$.execution_aggregate', stage: 'execution_aggregate_validation',
    operation_type: 'memorize_execution_kernel',
  });
}


function ensureKernelState(ledger, now = Date.now()) {
  if (ledger.execution_kernel
    && ledger.execution_kernel.schema_version !== MEMORIZE_EXECUTION_KERNEL_VERSION) {
    const error = new Error('Memorize Chat execution kernel does not use the current schema.');
    error.code = 'SME_MEMORIZE_SCHEMA_UNSUPPORTED';
    error.sme_recovery_blocked = true;
    error.sme_reason_code = 'fresh_start_required';
    throw error;
  }
  ledger.execution_kernel ??= {
    schema_version: MEMORIZE_EXECUTION_KERNEL_VERSION,
    revision: 0,
    applied_commands: {},
    attempts: {},
    recovery_capsules: {},
    action_receipts: [],
    semantic_events: [],
    stale_callbacks: [],
    created_at: now,
    updated_at: now,
  };
  const kernel = ledger.execution_kernel;
  kernel.schema_version = MEMORIZE_EXECUTION_KERNEL_VERSION;
  kernel.revision = Number(kernel.revision) || 0;
  kernel.applied_commands ??= {};
  kernel.attempts ??= {};
  kernel.recovery_capsules ??= {};
  kernel.action_receipts ??= [];
  kernel.semantic_events ??= [];
  kernel.stale_callbacks ??= [];
  return kernel;
}

export function createMemorizeExecutionAggregate(logicalRunId, now = Date.now()) {
  const ledger = ensureMemorizeObligationLedger(null, logicalRunId);
  ensureKernelState(ledger, now);
  return ledger;
}

export function ensureMemorizeExecutionAggregate(value, logicalRunId = null) {
  if (value == null) return createMemorizeExecutionAggregate(logicalRunId);
  assertSerializableDomain(value, {
    path: '$.execution_aggregate', stage: 'execution_aggregate_validation',
    operation_type: 'memorize_execution_kernel',
  });
  const ledger = ensureMemorizeObligationLedger(value, logicalRunId);
  const kernel = ledger.execution_kernel;
  if (!kernel || kernel.schema_version !== MEMORIZE_EXECUTION_KERNEL_VERSION
    || !kernel.attempts || !kernel.recovery_capsules || !Array.isArray(kernel.action_receipts)
    || !Array.isArray(kernel.semantic_events) || !Array.isArray(kernel.stale_callbacks)) {
    const error = new Error('Memorize Chat checkpoint is missing the execution kernel.');
    error.code = 'SME_MEMORIZE_SCHEMA_UNSUPPORTED';
    error.sme_recovery_blocked = true;
    error.sme_reason_code = 'fresh_start_required';
    throw error;
  }
  return ledger;
}

export function recordMemorizeActionReceipt(aggregateValue, input = {}, at = Date.now()) {
  const aggregate = clone(ensureMemorizeExecutionAggregate(aggregateValue));
  const kernel = ensureKernelState(aggregate, at);
  const logicalRunId = String(input.logical_run_id ?? '').trim();
  const obligationId = String(input.obligation_id ?? '').trim();
  const action = String(input.action ?? '').trim();
  const phase = String(input.phase ?? '').trim();
  if (!logicalRunId || logicalRunId !== aggregate.logical_run_id) return Object.freeze({
    status: 'rejected', mutated: false, reason_code: 'logical_run_identity_mismatch',
    aggregate: aggregateValue,
  });
  if (!obligationId || !aggregate.obligations?.[obligationId]) return Object.freeze({
    status: 'rejected', mutated: false, reason_code: 'unknown_obligation_leaf',
    aggregate: aggregateValue,
  });
  if (!MEMORIZE_ACTIONS.includes(action) || !MEMORIZE_ACTION_RECEIPT_PHASES.includes(phase)) {
    return Object.freeze({ status: 'rejected', mutated: false,
      reason_code: 'unknown_action_or_receipt_phase', aggregate: aggregateValue });
  }
  const receiptId = String(input.receipt_id
    ?? `${logicalRunId}:${obligationId}:${action}:${phase}:${input.attempt_id ?? 'none'}:${input.controller_instance_id ?? 'none'}:${input.controller_generation ?? 'none'}`);
  const existing = kernel.action_receipts.find((item) => item.receipt_id === receiptId);
  if (existing) return Object.freeze({ status: 'idempotent_duplicate', mutated: false,
    aggregate: aggregateValue, receipt: clone(existing) });
  const receipt = {
    receipt_id: receiptId, logical_run_id: logicalRunId, obligation_id: obligationId,
    action, action_handler_revision: MEMORIZE_ACTION_HANDLER_REVISION, phase,
    attempt_id: input.attempt_id ?? null,
    controller_instance_id: input.controller_instance_id ?? null,
    controller_generation: input.controller_generation ?? null,
    reason_code: input.reason_code ?? null,
    checkpoint: Number(input.checkpoint ?? 0), at,
  };
  kernel.revision += 1;
  kernel.updated_at = at;
  kernel.action_receipts = bounded([...kernel.action_receipts, receipt], 512);
  semanticEvent(kernel, receiptId, 'action_receipt_recorded', receipt);
  aggregate.updated_at = at;
  return Object.freeze({ status: 'applied', mutated: true, aggregate, receipt: clone(receipt) });
}

export function latestMemorizeActionReceipt(aggregateValue, obligationId = null) {
  const aggregate = ensureMemorizeExecutionAggregate(aggregateValue);
  const receipts = aggregate.execution_kernel?.action_receipts ?? [];
  return clone([...receipts].reverse().find((item) => !obligationId
    || item.obligation_id === obligationId) ?? null);
}

function semanticEvent(kernel, commandId, type, detail = {}) {
  kernel.semantic_events = bounded([...kernel.semantic_events, {
    sequence: kernel.revision + 1,
    command_id: commandId,
    type,
    ...detail,
  }]);
}

function applyRequiredEvent(ledger, identity, event, expectedState = null) {
  const result = applyMemorizeLifecycleEvent(ledger, identity, event);
  const state = result.obligation?.current_state ?? result.resulting_state ?? null;
  if ((result.applied !== true && result.duplicate !== true)
    || (expectedState && state !== expectedState)) {
    const error = new Error(`Atomic completion could not apply ${event.type}.`);
    error.code = 'SME_ATOMIC_PROVIDER_COMPLETION_REJECTED';
    error.sme_reason_code = result.violation?.code ?? 'canonical_transition_rejected';
    error.sme_kernel_result = result;
    throw error;
  }
  return result;
}

/**
 * Pure atomic ingestion for one exact provider leaf and physical attempt.
 * The returned aggregate is a new value; callers persist it once.
 */
export function applyProviderCompletion(aggregateValue, command, now = Date.now()) {
  command = preparePersistenceCommand(command);
  const { commandId, logicalRunId, leafId, attemptId } = providerCompletionIdentity(command);
  const aggregate = clone(ensureMemorizeExecutionAggregate(aggregateValue, logicalRunId));
  const kernel = ensureKernelState(aggregate, now);
  if (kernel.applied_commands[commandId]) return Object.freeze({
    status: 'idempotent_duplicate', mutated: false,
    aggregate: aggregateValue, receipt: clone(kernel.applied_commands[commandId]),
  });
  if (aggregate.logical_run_id && aggregate.logical_run_id !== logicalRunId) return Object.freeze({
    status: 'rejected', mutated: false, aggregate: aggregateValue,
    reason_code: 'logical_run_identity_mismatch',
  });

  const obligation = getCanonicalMemorizeObligation(aggregate, leafId, logicalRunId);
  if (!obligation) return Object.freeze({ status: 'rejected', mutated: false,
    aggregate: aggregateValue, reason_code: 'unknown_obligation_leaf' });
  if (obligation.expected_child_obligation_ids?.length) return Object.freeze({
    status: 'rejected', mutated: false, aggregate: aggregateValue,
    reason_code: 'split_parent_is_not_dispatchable',
  });
  if (TERMINAL_STATES.has(obligation.current_state)) {
    kernel.stale_callbacks = bounded([...kernel.stale_callbacks, {
      command_id: commandId, obligation_leaf_id: leafId, attempt_id: attemptId,
      reason_code: 'late_completion_for_terminal_leaf', observed_at: now,
    }], 128);
    const receipt = {
      command_id: commandId, aggregate_revision: kernel.revision + 1,
      obligation_leaf_id: leafId, attempt_id: attemptId,
      resulting_state: obligation.current_state,
      checkpoint_eligible: obligation.checkpoint_eligible === true,
      ignored: true, reason_code: 'late_completion_for_terminal_leaf', applied_at: now,
    };
    kernel.revision += 1;
    kernel.updated_at = now;
    kernel.applied_commands[commandId] = receipt;
    semanticEvent(kernel, commandId, 'late_provider_completion_ignored', receipt);
    aggregate.updated_at = now;
    return Object.freeze({ status: 'late_callback_ignored', mutated: true,
      aggregate, receipt, reason_code: 'late_completion_for_terminal_leaf' });
  }

  const sourceRange = command.source_range ?? obligation.source_range;
  const sourceFingerprint = command.source_fingerprint ?? obligation.source_fingerprint;
  const identity = {
    obligation_id: leafId,
    root_obligation_id: command.root_obligation_id
      ?? obligation.parent_obligation_id ?? leafId,
    leaf_obligation_id: leafId,
    parent_obligation_id: obligation.parent_obligation_id ?? null,
    logical_run_id: logicalRunId,
    tier: command.tier ?? obligation.tier,
    owner: command.owner ?? obligation.owner,
    source_range: sourceRange,
    source_fingerprint: sourceFingerprint,
  };
  const existingAttempt = kernel.attempts[attemptId];
  if (existingAttempt && existingAttempt.obligation_leaf_id !== leafId) return Object.freeze({
    status: 'rejected', mutated: false, aggregate: aggregateValue,
    reason_code: 'attempt_belongs_to_different_leaf',
  });

  const parser = command.parser_outcome;
  const validation = command.validation_outcome;
  const persistence = command.persistence_outcome;
  const priorCapsule = kernel.recovery_capsules[leafId];
  const openFragments = new Set(obligation.lifecycle?.unresolved_fragment_ids ?? []);
  const fragmentResolution = {};
  if (command.owner_coverage && command.terminal !== false) {
    if (identity.tier !== 'longterm' || identity.owner !== '@multi-owner'
      || parser.rejected_fragment_ids.length > 0
      || !hasVerifiedMultiOwnerCoverage(command.owner_coverage, priorCapsule?.owner_coverage?.required_owners)) {
      return Object.freeze({ status: 'rejected', mutated: false, aggregate: aggregateValue,
        reason_code: 'multi_owner_completion_without_verified_owner_coverage' });
    }
    // The full owner's source window was re-evaluated, with a durable result
    // for each required owner. It supersedes earlier malformed owner rows.
    fragmentResolution[validation.status === 'validated_no_update'
      ? 'explicit_no_update_fragment_ids' : 'recovered_fragment_ids'] = [...openFragments];
  } else if (command.fragment_resolution) {
    const recovered = [...new Set(command.fragment_resolution.recovered_fragment_ids ?? [])];
    const noUpdate = [...new Set(command.fragment_resolution.explicit_no_update_fragment_ids ?? [])];
    const distinct = new Set([...recovered, ...noUpdate]);
    if (distinct.size !== recovered.length + noUpdate.length
      || [...distinct].some((id) => !openFragments.has(id))) {
      return Object.freeze({ status: 'rejected', mutated: false, aggregate: aggregateValue,
        reason_code: 'fragment_resolution_requires_exact_open_fragment_evidence' });
    }
    fragmentResolution.recovered_fragment_ids = recovered;
    fragmentResolution.explicit_no_update_fragment_ids = noUpdate;
  }
  const attempt = kernel.attempts[attemptId] = {
    ...(existingAttempt ?? {}), attempt_id: attemptId, obligation_leaf_id: leafId,
    root_obligation_id: identity.root_obligation_id, logical_run_id: logicalRunId,
    source_range: clone(sourceRange), source_fingerprint: sourceFingerprint,
    provider_result_reference: clone(command.raw_response_reference ?? null),
    terminal_transport_status: command.transport_status ?? 'completed',
    completion_command_id: commandId, updated_at: now,
  };

  // A complete command is allowed to reconcile absent projections locally,
  // but every generated transition still uses the exact leaf and attempt.
  let current = getCanonicalMemorizeObligation(aggregate, leafId, logicalRunId);
  if (!current.provider_attempt_lineage?.includes(attemptId)) {
    applyRequiredEvent(aggregate, identity, {
      type: 'provider_attempt_registered', provider_attempt_id: attemptId,
      event_id: `${commandId}:registration`, at: now,
    }, 'provider_registered');
    applyRequiredEvent(aggregate, identity, {
      type: 'provider_attempt_started', provider_attempt_id: attemptId,
      event_id: `${commandId}:attempt`, at: now,
    }, 'provider_running');
  }
  if (command.transport_status === 'failed') {
    applyRequiredEvent(aggregate, identity, {
      type: 'provider_transport_failed', provider_attempt_id: attemptId,
      reason_code: command.reason_code ?? 'provider_transport_failure',
      next_action: command.next_action ?? 'dispatch_provider_request',
      event_id: `${commandId}:transport`, at: now,
    }, providerFailureState(command.reason_code));
  } else {
    applyRequiredEvent(aggregate, identity, {
      type: 'provider_response_received', provider_attempt_id: attemptId,
      journal_replay_verified: command.action === 'apply_journaled_provider_completion'
        && command.raw_response_reference?.retained === true
        && command.raw_response_reference.journal_attempt_id === attemptId,
      event_id: `${commandId}:response`, at: now,
    }, 'provider_response_received');
    const parserEvent = parser.status === 'partial' ? 'parser_partially_accepted'
      : parser.status === 'rejected' ? 'parser_rejected' : 'parser_accepted';
    const parserState = parser.status === 'partial' ? 'parser_partial'
      : parser.status === 'rejected' ? 'parser_rejected' : 'parser_accepted';
    applyRequiredEvent(aggregate, identity, {
      type: parserEvent, provider_attempt_id: attemptId,
      parser_result: parser.status,
      lifecycle: {
        parser_accepted_candidate_ids: parser.accepted_candidate_ids,
        parser_rejected_fragment_ids: parser.rejected_fragment_ids,
        unresolved_fragment_ids: parser.rejected_fragment_ids,
      }, event_id: `${commandId}:parser`, at: now,
    }, parserState);

    if (parser.status === 'rejected') {
      applyRequiredEvent(aggregate, identity, {
        type: 'recovery_required', provider_attempt_id: attemptId,
        reason_code: parser.reason_code ?? 'malformed_provider_output',
        next_action: command.next_action ?? 'dispatch_provider_request',
        event_id: `${commandId}:recovery`, at: now,
      }, 'pending_recovery');
    } else {
      const validationEvent = validation.status === 'partial' ? 'validation_partially_accepted'
        : validation.status === 'rejected' ? 'validation_rejected' : 'validation_accepted';
      const validationState = validation.status === 'partial' ? 'validation_partial'
        : validation.status === 'rejected' ? 'validation_rejected' : 'validation_accepted';
      // A failed write that will replay the response has not settled the
      // candidate dispositions. Replay may re-run downstream citation repair.
      const settlesCandidates = !(persistence.status === 'rejected'
        && command.terminal === false && command.next_action === 'apply_journaled_provider_completion');
      applyRequiredEvent(aggregate, identity, {
        type: validationEvent, provider_attempt_id: attemptId,
        downstream_validation_result: validation.status,
        lifecycle: { ...fragmentResolution, ...(settlesCandidates ? {
          downstream_accepted_candidate_ids: validation.accepted_candidate_ids,
          downstream_rejected_candidate_ids: validation.rejected_candidate_ids,
        } : {}) }, event_id: `${commandId}:validation`, at: now,
      }, validationState);

      if (validation.status === 'rejected') {
        applyRequiredEvent(aggregate, identity, {
          type: 'recovery_required', provider_attempt_id: attemptId,
          reason_code: validation.reason_code ?? 'provider_output_validation_rejected',
          next_action: command.next_action ?? 'dispatch_provider_request',
          event_id: `${commandId}:recovery`, at: now,
        }, 'pending_recovery');
      } else if (persistence.durable_record_ids.length) {
        applyRequiredEvent(aggregate, identity, {
          type: 'records_staged', provider_attempt_id: attemptId,
          persistence_result: 'staged', event_id: `${commandId}:staged`, at: now,
        }, 'staged');
        if (parser.rejected_fragment_ids.length || command.terminal === false) {
          applyRequiredEvent(aggregate, identity, {
            type: 'recovery_required', provider_attempt_id: attemptId,
            reason_code: command.reason_code ?? 'partial_valid_output_has_unresolved_fragments',
            next_action: command.next_action ?? 'dispatch_provider_request',
            lifecycle: {
              durably_persisted_record_ids: persistence.durable_record_ids,
              durable_record_candidate_map: persistence.durable_record_candidate_map,
              unresolved_fragment_ids: parser.rejected_fragment_ids,
            }, persistence_result: 'partial_records_committed',
            event_id: `${commandId}:recovery`, at: now,
          }, 'pending_recovery');
        } else {
          applyRequiredEvent(aggregate, identity, {
            type: 'records_durably_persisted', provider_attempt_id: attemptId,
            durable_record_ids: persistence.durable_record_ids,
            lifecycle: {
              durably_persisted_record_ids: persistence.durable_record_ids,
              durable_record_candidate_map: persistence.durable_record_candidate_map,
            }, persistence_result: persistence.status,
            coverage_result: 'safely_committed',
            event_id: `${commandId}:persistence`, at: now,
          }, 'durably_committed');
        }
      } else if (parser.rejected_fragment_ids.length || command.terminal === false) {
        applyRequiredEvent(aggregate, identity, {
          type: 'recovery_required', provider_attempt_id: attemptId,
          reason_code: command.reason_code ?? 'partial_output_pending',
          next_action: command.next_action ?? 'dispatch_provider_request',
          lifecycle: { unresolved_fragment_ids: parser.rejected_fragment_ids },
          event_id: `${commandId}:recovery`, at: now,
        }, 'pending_recovery');
      } else {
        applyRequiredEvent(aggregate, identity, {
          type: 'explicit_no_update_accepted', provider_attempt_id: attemptId,
          parser_result: parser.status, downstream_validation_result: validation.status,
          event_id: `${commandId}:persistence`, at: now,
        }, 'explicit_no_update');
      }
    }
  }

  if (command.recovery_capsule) {
    kernel.recovery_capsules[leafId] = createMemorizeRecoveryCapsule({
      ...command.recovery_capsule,
      logical_run_id: logicalRunId,
      obligation_leaf_id: leafId,
      root_obligation_id: identity.root_obligation_id,
      tier: identity.tier, owner: identity.owner,
      source_range: sourceRange, source_fingerprint: sourceFingerprint,
      producing_attempt_id: attemptId,
      accepted_candidate_fingerprints: command.recovery_capsule.accepted_candidate_fingerprints
        ?? parser.accepted_candidate_ids,
      durable_record_ids: command.recovery_capsule.durable_record_ids
        ?? persistence.durable_record_ids,
      durable_record_candidate_map: command.recovery_capsule.durable_record_candidate_map
        ?? persistence.durable_record_candidate_map,
      rejected_fragment_ids: command.recovery_capsule.rejected_fragment_ids
        ?? parser.rejected_fragment_ids,
      owner_coverage: command.recovery_capsule.owner_coverage ?? null,
      created_at: now,
    });
  }
  const finalObligation = getCanonicalMemorizeObligation(aggregate, leafId, logicalRunId);
  if (finalObligation.checkpoint_eligible && !finalObligation.lifecycle?.unresolved_fragment_ids?.length) {
    delete kernel.recovery_capsules[leafId];
  }
  const transportFailed = command.transport_status === 'failed';
  attempt.parser_outcome = transportFailed ? null : parser;
  attempt.validation_outcome = transportFailed ? null : validation;
  attempt.persistence_outcome = transportFailed ? null : persistence;
  attempt.terminal_disposition = finalObligation.current_state;
  const receipt = {
    command_id: commandId, aggregate_revision: kernel.revision + 1,
    obligation_leaf_id: leafId, attempt_id: attemptId,
    resulting_state: finalObligation.current_state,
    checkpoint_eligible: finalObligation.checkpoint_eligible === true,
    applied_at: now,
  };
  kernel.revision += 1;
  kernel.updated_at = now;
  kernel.applied_commands[commandId] = receipt;
  const commandIds = Object.keys(kernel.applied_commands);
  if (commandIds.length > 512) delete kernel.applied_commands[commandIds[0]];
  semanticEvent(kernel, commandId, 'provider_completion_applied', receipt);
  aggregate.updated_at = now;
  return Object.freeze({ status: 'applied', mutated: true, aggregate, receipt });
}

export function validateMemorizeExecutionAggregate(aggregateValue) {
  const aggregate = ensureMemorizeExecutionAggregate(clone(aggregateValue));
  const kernel = ensureKernelState(aggregate);
  const violations = [];
  const obligations = Object.values(aggregate.obligations ?? {});
  for (const attempt of Object.values(kernel.attempts)) {
    const owner = aggregate.obligations?.[attempt.obligation_leaf_id];
    if (!owner) violations.push({ code: 'attempt_without_obligation_leaf', attempt_id: attempt.attempt_id });
    else if (owner.expected_child_obligation_ids?.length) violations.push({
      code: 'attempt_attached_to_split_parent', attempt_id: attempt.attempt_id,
      obligation_id: owner.obligation_id,
    });
    else if (!owner.provider_attempt_lineage?.includes(attempt.attempt_id)) violations.push({
      code: 'attempt_missing_exact_leaf_lineage', attempt_id: attempt.attempt_id,
      obligation_id: owner.obligation_id,
    });
  }
  for (const parent of obligations.filter((item) => item.expected_child_obligation_ids?.length)) {
    const children = parent.expected_child_obligation_ids
      .map((id) => aggregate.obligations[id]).filter(Boolean)
      .sort((a, b) => a.source_range.start - b.source_range.start);
    for (let index = 1; index < children.length; index++) {
      if (children[index].source_range.start <= children[index - 1].source_range.end) {
        violations.push({ code: 'overlapping_frontier_children', obligation_id: parent.obligation_id });
      }
    }
  }
  const projection = projectMemorizeObligationLedger(aggregate);
  violations.push(...projection.invariants.violations);
  return Object.freeze({ valid: violations.length === 0, violations,
    kernel_revision: kernel.revision, projection });
}

export function selectLocalRecoveryAction(ledger, pending) {
  return selectExhaustedSessionPartition(ledger, pending) ?? selectExhaustedOwnerReview(ledger, pending);
}

// A probe is not a provider completion. Bind it to one denied transmission,
// not to a model name or to every blocked obligation in the run.
export function isProviderAccessDenial(leaf) {
  return ['longterm', 'session'].includes(leaf?.tier) && leaf.current_state === 'blocked'
    && leaf.next_eligible_action === 'stop_blocked' && !leaf.checkpoint_eligible
    && ['provider_http_401', 'provider_http_403'].includes(leaf.exact_reason_code);
}

export function selectProviderAccessCheck(checkpoint, authority, audit) {
  const manifest = checkpoint?.run_manifest;
  const ledger = manifest?.obligation_ledger;
  const leaf = authority?.pending_obligation;
  if (authority?.state !== 'resume_blocked' || authority.resume_blockers.length !== 1
    || !['blocked_reconciliation_required', 'blocked_recovery_change_required', 'awaiting_manual_resume'].includes(checkpoint?.status)
    || !isProviderAccessDenial(leaf)
    || authority.resume_blockers[0].reason_code !== leaf.exact_reason_code
    || leaf.logical_run_id !== manifest.logical_run_id || checkpoint.run_id !== leaf.logical_run_id
    || (leaf.parent_obligation_id && !hasLongtermChildRoute(ledger, leaf))
    || Object.values(ledger.obligations).some(item => item.current_state === 'blocked'
      && item.obligation_id !== leaf.obligation_id)) return null;
  const attemptId = leaf.provider_attempt_lineage?.at(-1);
  const attempt = audit?.recent_attempts?.find(item => item.attempt_id === attemptId);
  if (!attemptId || !attempt?.transmission_started || attempt.terminal_outcome !== 'provider_failure'
    || attempt.failure_classification !== leaf.exact_reason_code
    || attempt.logical_run_id !== leaf.logical_run_id || attempt.child_obligation_id !== leaf.obligation_id
    || attempt.source_fingerprint !== leaf.source_fingerprint
    || !leaf.budget_state?.transmitted_attempt_ids?.includes(attemptId)) return null;
  const count = countMemorizeLeafTransmissions(leaf, audit);
  if (!assessMemorizeProviderDispatch(manifest.provider_profile ?? {}, { leaf_attempt_count: count }).allowed) return null;
  return { run_id: leaf.logical_run_id, leaf_id: leaf.obligation_id, revision: leaf.revision,
    attempt_id: attemptId, reason: leaf.exact_reason_code, transmissions: count,
    source_fingerprint: leaf.source_fingerprint };
}

export function applyVerifiedProviderAccess(ledger, check, now = Date.now()) {
  const aggregate = clone(ledger);
  const kernel = ensureKernelState(aggregate, now);
  const leaf = aggregate.obligations[check.leaf_id];
  if (!leaf || leaf.logical_run_id !== check.run_id || leaf.revision !== check.revision
    || !isProviderAccessDenial(leaf) || leaf.exact_reason_code !== check.reason
    || leaf.source_fingerprint !== check.source_fingerprint
    || leaf.provider_attempt_lineage?.at(-1) !== check.attempt_id) return null;
  const commandId = `access-verified:${check.attempt_id}`;
  const capsule = kernel.recovery_capsules[leaf.obligation_id];
  const action = selectMemorizeRecoveryAction('dispatch_provider_request', capsule)?.next_action
    ?? 'dispatch_provider_request';
  if (!['dispatch_provider_request', 'recover_missing_owner_coverage'].includes(action)) return null;
  applyRequiredEvent(aggregate, leaf, { type: 'recovery_required', at: now,
    event_id: commandId, reason_code: 'provider_access_verified', next_action: action }, 'pending_recovery');
  const receipt = { command_id: commandId, obligation_leaf_id: leaf.obligation_id,
    denied_attempt_id: check.attempt_id, resulting_state: 'pending_recovery', applied_at: now };
  semanticEvent(kernel, commandId, 'provider_access_verified', receipt);
  kernel.revision++;
  kernel.updated_at = now;
  kernel.applied_commands[commandId] = receipt;
  return aggregate;
}

/** Local review is a separate command, never a synthetic provider completion. */
export function applyOwnerReview(aggregateValue, review, messages, approvedOwners = [], now = Date.now()) {
  const coverage = resolveOwnerReview(aggregateValue, review, messages, approvedOwners);
  if (!coverage) return { status: 'rejected', aggregate: aggregateValue,
    reason_code: 'owner_review_not_verified' };
  const aggregate = clone(aggregateValue);
  const kernel = ensureKernelState(aggregate, now);
  const leaf = aggregate.obligations[review.leaf_id];
  const commandId = `owner-review:${leaf.obligation_id}:${leaf.revision}`;
  if (leaf.current_state === 'operationally_paused') {
    applyRequiredEvent(aggregate, leaf, { type: 'recovery_required', at: now,
      event_id: `${commandId}:review`, reason_code: 'local_owner_review_verified',
      next_action: REVIEW_EXHAUSTED_OWNERS }, 'pending_recovery');
  }
  const state = leaf.lifecycle.durably_persisted_record_ids.length ? 'durably_committed' : 'explicit_no_update';
  applyRequiredEvent(aggregate, leaf, { type: 'leaf_coverage_completed', at: now,
    event_id: commandId, verified_coverage: true, explicit_no_update: state === 'explicit_no_update',
    downstream_validation_result: 'verified_owner_coverage',
    metrics: { owner_review: { coverage, decisions: review.decisions.map((item) => ({
      ...item, method: item.needs_confirmation ? 'operator_confirmed' : 'local_applicability',
    })) } } }, state);
  delete kernel.recovery_capsules[leaf.obligation_id];
  const receipt = { command_id: commandId, obligation_leaf_id: leaf.obligation_id,
    resulting_state: state, checkpoint_eligible: true, applied_at: now };
  semanticEvent(kernel, commandId, 'local_owner_review_committed', receipt);
  kernel.revision++;
  kernel.updated_at = now;
  kernel.applied_commands[commandId] = receipt;
  return { status: 'applied', aggregate, receipt };
}

export function projectMemorizeKernelStatus(aggregateValue, input = {}) {
  const aggregate = ensureMemorizeExecutionAggregate(clone(aggregateValue));
  const kernel = ensureKernelState(aggregate);
  const projection = projectMemorizeObligationLedger(aggregate);
  const pending = projection.next_eligible_obligation;
  const capsule = pending ? kernel.recovery_capsules[pending.obligation_id] ?? null : null;
  const capsuleAssessment = selectMemorizeRecoveryAction(pending?.next_eligible_action, capsule);
  const durableBlocker = projection.pending_obligations.find((item) => item.current_state === 'blocked');
  const localPartition = selectLocalRecoveryAction(aggregate, pending);
  const rawNextAction = durableBlocker?.next_eligible_action
    ?? localPartition ?? capsuleAssessment?.next_action ?? pending?.next_eligible_action ?? null;
  const nextAction = canonicalizeMemorizeKernelAction(rawNextAction);
  const executable = !durableBlocker && Boolean(pending)
    && (Boolean(localPartition) || (capsuleAssessment?.executable
      ?? pending?.actionability_reason === 'canonical_exact_action_available'));
  const complete = projection.completion_gate_satisfied;
  const internalViolations = validateMemorizeExecutionAggregate(aggregate).violations;
  return Object.freeze({
    schema_version: 1,
    lifecycle_status: complete ? 'completed' : durableBlocker ? 'blocked'
      : executable ? 'awaiting_safe_resume' : 'incomplete',
    outcome_status: complete ? 'completed' : durableBlocker ? 'blocked_non_resumable'
      : executable ? 'resumable' : 'incomplete_non_executable',
    severity: internalViolations.length ? 'error' : durableBlocker ? 'error'
      : complete ? 'success' : 'warning',
    exact_pending_obligation: durableBlocker ?? pending ?? null,
    exact_blocker: durableBlocker?.exact_reason_code
      ?? (!complete && !executable ? capsuleAssessment?.reason_code
        ?? 'no_executable_canonical_action' : null),
    next_action: nextAction,
    raw_obligation_action: rawNextAction,
    action_executable: executable,
    provider_call_required: executable && !localPartition && (capsuleAssessment?.provider_call_required
      ?? pending?.provider_call_required === true),
    resume_enabled: executable && input.controller_active !== true,
    unresolved_application_error_count: internalViolations.length,
    recovered_error_count: Number(input.recovered_error_count) || 0,
    operational_pause_count: projection.operationally_paused_obligation_count,
    committed_coverage: projection.safely_committed_obligation_count,
    total_obligations: projection.obligation_count,
    finalization_eligible: complete && internalViolations.length === 0,
    invariant_violations: internalViolations,
    kernel_revision: kernel.revision,
  });
}

/** Non-throwing post-commit observer boundary. */
export async function observeMemorizeKernelCommit(observer, event) {
  try {
    await observer?.(clone(event));
    return Object.freeze({ observed: true, error: null });
  } catch (error) {
    return Object.freeze({ observed: false, error: {
      classification: error?.name ?? 'Error',
      message: String(error?.message ?? error ?? 'Diagnostic observer failure').slice(0, 240),
    } });
  }
}

