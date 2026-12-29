import { beginProviderAttempt, markProviderAttemptDispatched } from './provider-attempt-audit.js';
import { recoveryLeafId } from './extraction-window-utils.js';
import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions, createMemorizeProviderProfile }
  from './memorize-provider-policy.js';
import { acknowledgeJournalTransition, createMemorizeLifecycleIdentity,
  coordinateProviderEvidenceIngress, requireAppliedLifecycleResult }
  from './memorize-lifecycle-coordinator.js';
import { assertMemorizeActionSelected, canonicalizeMemorizeAction, dispatchMemorizeAction }
  from './memorize-action-dispatcher.js';
import { preparePersistenceCommand } from './persistence-command.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { recordProviderCompletion } from './provider-completion-journal.js';

const EXPECTED_EVENT_STATES = Object.freeze({
  obligation_registered: [],
  provider_attempt_registered: ['provider_registered'],
  provider_attempt_started: ['provider_running'],
  provider_response_received: ['provider_response_received'],
  provider_transport_failed: ['pending_recovery', 'blocked'],
  parser_accepted: ['parser_accepted'],
  parser_partially_accepted: ['parser_partial'],
  parser_rejected: ['parser_rejected'],
  parser_evidence_enriched: [],
  validation_accepted: ['validation_accepted'],
  validation_partially_accepted: ['validation_partial'],
  validation_rejected: ['validation_rejected'],
  records_staged: ['staged'],
  records_durably_persisted: ['durably_committed'],
  explicit_no_update_accepted: ['explicit_no_update'],
  recovery_required: ['pending_recovery'],
  recovery_budget_exhausted: ['operationally_paused'],
  obligation_blocked: ['blocked'],
  terminal_malformed_attempt_settled: ['pending_recovery', 'operationally_paused'],
});

function completionJournalEntry(metadata, attemptId) {
  const journal = metadata?.provider_completion_journal;
  if (!journal || !attemptId) return null;
  if (Array.isArray(journal.entries)) return journal.entries.find((entry) => entry.attempt_id === attemptId) ?? null;
  return journal.entries?.[attemptId] ?? null;
}

export function recordTierCoverage(ledger, record) {
  if (!ledger) return record;
  ledger.records ??= [];
  const index = ledger.records.findIndex((entry) => entry.range_id === record.range_id);
  if (index >= 0) ledger.records[index] = { ...ledger.records[index], ...record };
  else ledger.records.push(record);
  return record;
}

export function createTierContextOverflowError(tierLabel, preflight, range) {
  const error = new Error(`${tierLabel} extraction window exceeds the configured context budget before request dispatch.`);
  error.code = 'SME_ESTIMATED_CONTEXT_OVERFLOW';
  error.sme_request_diagnostics = {
    http_status: 400,
    likely_cause: 'estimated_context_overflow',
    request_prevented: true,
    ...preflight,
    source_start_index: range.start,
    source_end_index: range.end,
  };
  return error;
}

/** Shared provider -> obligation -> coverage lifecycle for an extraction leaf. */
export function createMemorizeTierPipeline(input) {
  const {
    tier, tierLabel, owner = null, execution, metadata, range, rangeId,
    parentRangeId = null, depth = 0, coverageLedger, sourceFingerprint,
    preflight, requestBudget, providerConfigSignature, chatId,
    expectedOutputFormat, schemaVersion = expectedOutputFormat,
  } = input;
  const rootObligationId = execution.provider.root_obligation_id
    ?? `${tier}:${owner == null ? 'chat' : String(owner).toLowerCase()}:${range.start}-${range.end}:${sourceFingerprint}`;
  const rootSourceRange = execution.provider.root_source_range
    ?? { start: range.start, end: range.end, message_count: range.message_count };
  const isRecoveryLeaf = range.start !== rootSourceRange.start || range.end !== rootSourceRange.end;
  const parentObligationId = isRecoveryLeaf
    ? execution.provider.parent_obligation_id ?? rootObligationId : null;
  const leafObligationId = isRecoveryLeaf
    ? recoveryLeafId(rootObligationId, range, sourceFingerprint)
    : rootObligationId;
  const coverageBase = Object.freeze({
    range_id: rangeId,
    parent_range_id: parentRangeId,
    tier,
    ...(owner == null ? {} : { owner }),
    original_range: { start: range.start, end: range.end, message_count: range.message_count },
    effective_range: { start: range.start, end: range.end, message_count: range.message_count },
    citation_mapping_valid: Array.isArray(range.source_indices) && range.source_indices.every(Number.isInteger),
    source_fingerprint: sourceFingerprint,
    preflight,
    request_sent: false,
  });

  const recordCoverage = (patch) => recordTierCoverage(coverageLedger, { ...coverageBase, ...patch });
  const recordCompletedCoverage = (providerOutcome = 'completed') => recordCoverage({
    request_sent: true,
    provider_outcome: providerOutcome,
    coverage_terminal_state: 'completed',
    all_source_messages_covered: true,
  });
  const lifecycleIdentity = createMemorizeLifecycleIdentity({
    logical_run_id: metadata?.active_catchup_run_id ?? null,
    root_obligation_id: rootObligationId,
    leaf_obligation_id: leafObligationId,
    parent_obligation_id: parentObligationId,
    tier, owner,
    source_range: { start: range.start, end: range.end, message_count: range.message_count },
    source_fingerprint: sourceFingerprint,
  });
  const pendingRegistrationSnapshots = new Map();
  const pendingRegistrationProposals = new Map();
  const pendingAttemptReferences = new Map();
  const captureRegistrationSnapshot = () => cloneSerializableDomain({
    provider_attempt_audit: metadata?.live_memory_health?.provider_attempt_audit ?? null,
    provider_completion_journal: metadata?.provider_completion_journal ?? null,
  }, {
    path: '$.provider_registration.before', stage: 'provider_registration_preparation',
    operation_type: 'provider_attempt_registration', obligation_id: leafObligationId,
  });
  const restoreRegistrationSnapshot = (attemptId) => {
    const snapshot = pendingRegistrationSnapshots.get(attemptId);
    if (!snapshot || !metadata) return;
    metadata.live_memory_health ??= {};
    if (snapshot.provider_attempt_audit == null) {
      delete metadata.live_memory_health.provider_attempt_audit;
    } else {
      metadata.live_memory_health.provider_attempt_audit = snapshot.provider_attempt_audit;
    }
    if (snapshot.provider_completion_journal == null) delete metadata.provider_completion_journal;
    else metadata.provider_completion_journal = snapshot.provider_completion_journal;
    pendingRegistrationSnapshots.delete(attemptId);
    pendingRegistrationProposals.delete(attemptId);
    pendingAttemptReferences.delete(attemptId);
  };
  const prepareProviderStateProposal = (mutate, stage) => {
    const proposalMetadata = {
      active_catchup_run_id: metadata?.active_catchup_run_id ?? null,
      live_memory_health: {
        provider_attempt_audit: cloneSerializableDomain(
          metadata?.live_memory_health?.provider_attempt_audit ?? null, {
            path: '$.provider_state_proposal.provider_attempt_audit', stage,
            operation_type: 'provider_attempt_registration',
            obligation_id: leafObligationId,
          }),
      },
      provider_completion_journal: cloneSerializableDomain(
        metadata?.provider_completion_journal ?? null, {
          path: '$.provider_state_proposal.provider_completion_journal', stage,
          operation_type: 'provider_attempt_registration',
          obligation_id: leafObligationId,
        }),
    };
    const value = mutate(proposalMetadata);
    const proposal = cloneSerializableDomain({
      provider_attempt_audit:
        proposalMetadata.live_memory_health?.provider_attempt_audit ?? null,
      provider_completion_journal:
        proposalMetadata.provider_completion_journal ?? null,
    }, {
      path: '$.provider_state_proposal', stage,
      operation_type: 'provider_attempt_registration',
      obligation_id: leafObligationId,
    });
    return { value, proposal };
  };
  const publishProviderStateProposal = (proposal) => {
    if (!proposal || !metadata) return;
    metadata.live_memory_health ??= {};
    if (proposal.provider_attempt_audit == null) {
      delete metadata.live_memory_health.provider_attempt_audit;
    } else metadata.live_memory_health.provider_attempt_audit
      = proposal.provider_attempt_audit;
    if (proposal.provider_completion_journal == null) {
      delete metadata.provider_completion_journal;
    } else metadata.provider_completion_journal
      = proposal.provider_completion_journal;
    for (const [attemptId, reference] of pendingAttemptReferences) {
      const attempts = metadata.live_memory_health?.provider_attempt_audit
        ?.recent_attempts ?? [];
      const index = attempts.findIndex((item) => item.attempt_id === attemptId);
      if (index < 0) continue;
      Object.assign(reference, attempts[index]);
      attempts[index] = reference;
    }
  };
  const applyLifecycleEvent = async (type, details = {}) => {
    const attemptId = details.provider_attempt_id ?? null;
    const providerStateProposal = type === 'provider_attempt_registered'
      || type === 'provider_attempt_started' || type === 'provider_response_received'
      ? pendingRegistrationProposals.get(attemptId) ?? null : null;
    const event = {
      obligation_id: leafObligationId,
      root_obligation_id: rootObligationId,
      leaf_obligation_id: leafObligationId,
      parent_obligation_id: parentObligationId,
      tier, owner,
      source_range: lifecycleIdentity.source_range,
      source_fingerprint: sourceFingerprint,
      type,
      ...details,
      ...(providerStateProposal ? { provider_state_proposal: providerStateProposal } : {}),
    };
    const result = await execution.hooks.obligation_event(event);
    if (providerStateProposal
      && ['applied', 'idempotent_duplicate', 'idempotent_duplicate_verified']
        .includes(result?.status)) {
      // The production hook publishes this proposal inside its leased durable
      // transaction. Publishing again is an idempotent in-memory synchronization
      // for isolated adapters and tests.
      publishProviderStateProposal(providerStateProposal);
    }
    if (!execution.controller.lifecycle_required) return result;
    const receipt = requireAppliedLifecycleResult(result, EXPECTED_EVENT_STATES[type] ?? [], {
      stage: type, obligation_id: leafObligationId, event_type: type,
      prior_state: execution.provider.root_obligation_state,
      evidence_fingerprint: details.evidence_fingerprint ?? null,
    });
    if (['records_durably_persisted', 'explicit_no_update_accepted'].includes(type)) {
      const entry = completionJournalEntry(metadata, details.provider_attempt_id);
      if (!entry) {
        const error = new Error('Terminal lifecycle transition has no matching provider-completion journal entry.');
        error.code = 'SME_TERMINAL_JOURNAL_ENTRY_REQUIRED';
        error.sme_recovery_blocked = true;
        error.sme_obligation_id = leafObligationId;
        throw error;
      }
      const disposition = type === 'explicit_no_update_accepted'
        ? 'explicit_no_update' : 'durably_committed';
      acknowledgeJournalTransition(entry, 'ledger_transition', receipt, {
        target_obligation_id: leafObligationId, disposition,
      });
      acknowledgeJournalTransition(entry, 'manifest_transition', receipt, {
        target_obligation_id: leafObligationId,
        disposition: type === 'explicit_no_update_accepted' ? 'explicit_no_update' : 'leaf_covered',
      });
      entry.completed_at ??= Date.now();
      entry.updated_at = Date.now();
      await execution.hooks.provider_completion_journal_updated(entry, {
        await_point: 'obligation_update', progress: true,
        last_durable_transition: disposition,
      });
    }
    return receipt;
  };
  const beginAttempt = (requestKind = execution.provider.request_kind
    ?? (depth ? 'repartition_child' : 'original'), changedDimensions = execution.provider.changed_recovery_dimensions.length
    ? execution.provider.changed_recovery_dimensions
    : (depth ? ['source_range', 'estimated_request_size'] : []), recovery = {}) => {
    const activeRunId = metadata?.active_catchup_run_id ?? null;
    const attempts = (metadata?.live_memory_health?.provider_attempt_audit?.recent_attempts ?? [])
      .filter((attempt) => !activeRunId || !attempt.logical_run_id
        || attempt.logical_run_id === activeRunId);
    const leafAttemptCount = countMemorizeLeafTransmissions(
      metadata?.catch_up_checkpoint?.run_manifest?.obligation_ledger?.obligations?.[leafObligationId],
      metadata?.live_memory_health?.provider_attempt_audit, leafObligationId, lifecycleIdentity.logical_run_id);
    const logicalIds = new Set(attempts.map((attempt) => attempt.logical_obligation_id).filter(Boolean));
    logicalIds.add(rootObligationId);
    const persistedProfile = metadata?.catch_up_checkpoint?.run_manifest?.provider_profile;
    const matchingProfile = persistedProfile?.signature === providerConfigSignature
      ? persistedProfile : {};
    const policy = assessMemorizeProviderDispatch(createMemorizeProviderProfile({
      ...matchingProfile,
      signature: providerConfigSignature,
      logical_obligation_count: Math.max(Number(matchingProfile.logical_obligation_count) || 0,
        logicalIds.size),
      physical_attempt_count: Math.max(Number(matchingProfile.physical_attempt_count) || 0,
        attempts.length),
      native_json_schema_observed: expectedOutputFormat === 'structured_json_schema_v1',
    }), {
      leaf_attempt_count: leafAttemptCount,
      active_recovery_tree: requestKind !== 'original' || depth > 0,
      safe_boundary: false,
      projected_request_count: 1,
    });
    if (!policy.allowed) {
      const error = new Error('The bounded provider-attempt policy stopped another recovery transmission.');
      error.code = 'SME_PROVIDER_ATTEMPT_BUDGET_EXHAUSTED';
      error.sme_operational_pause = true;
      error.sme_reason_code = policy.reason_code;
      error.sme_obligation_id = leafObligationId;
      error.sme_request_diagnostics = {
        ...policy, root_obligation_id: rootObligationId,
        leaf_obligation_id: leafObligationId, provider_call_required: false,
        next_eligible_action: execution.provider.selected_recovery_action ?? 'dispatch_provider_request',
      };
      throw error;
    }
    const registrationSnapshot = captureRegistrationSnapshot();
    const prepared = prepareProviderStateProposal((proposalMetadata) =>
      beginProviderAttempt(proposalMetadata, {
      tier,
      owner,
      logical_obligation_id: rootObligationId,
      child_obligation_id: leafObligationId,
      controller_attempt_number: execution.controller.attempt_number,
      controller_instance_id: execution.controller.instance_id,
      page_instance_id: execution.controller.page_instance_id,
      cancellation_epoch: execution.controller.cancellation_epoch,
      transaction_id: execution.controller.transaction_id,
      transaction_revision: execution.controller.transaction_revision,
      transaction_generation: execution.controller.transaction_generation,
      chat_id: chatId,
      parent_attempt_id: execution.provider.parent_attempt_id,
      repartition_parent_id: parentRangeId,
      request_kind: requestKind,
      changed_recovery_dimensions: changedDimensions,
      recovery_of_attempt_id: recovery.recovery_of_attempt_id ?? null,
      source_unit_key: recovery.source_unit_key ?? null,
      target_source_unit: recovery.target_source_unit ?? recovery.source_unit_key ?? null,
      target_source_fingerprint: recovery.target_source_fingerprint ?? null,
      context_source_range: recovery.context_source_range ?? null,
      context_message_count: recovery.context_message_count ?? null,
      permitted_citation_indexes: recovery.permitted_citation_indexes ?? [],
      context_only_messages_eligible: recovery.context_only_messages_eligible ?? null,
      applicability_decision: recovery.applicability_decision ?? null,
      provider_capability_path: recovery.provider_capability_path ?? null,
      repair_reason: recovery.repair_reason ?? null,
      recovery_stage: recovery.recovery_stage ?? null,
      expected_output_format: recovery.expected_output_format ?? expectedOutputFormat,
      root_source_range: rootSourceRange,
      root_source_fingerprint: execution.provider.root_source_fingerprint ?? sourceFingerprint,
      source_range: { start: range.start, end: range.end, message_count: range.message_count },
      source_fingerprint: sourceFingerprint,
      configured_context_limit: preflight.configured_context_limit,
      effective_context_limit: preflight.effective_context_limit,
      context_limit_source: requestBudget.runtimeContextLookup?.status === 'hit'
        ? 'persisted_learned_limit' : 'configured_preference',
      runtime_context_lookup_status: requestBudget.runtimeContextLookup?.status ?? null,
      reserved_output_tokens: preflight.reserved_output_tokens,
      safety_margin: preflight.safety_margin_tokens,
      protocol_overhead: preflight.protocol_overhead_tokens,
      estimated_input_tokens: preflight.estimated_input_tokens,
      estimated_final_request_tokens: [preflight.estimated_input_tokens,
        preflight.reserved_output_tokens, preflight.protocol_overhead_tokens]
        .every((value) => Number.isFinite(Number(value)))
        ? Number(preflight.estimated_input_tokens) + Number(preflight.reserved_output_tokens)
          + Number(preflight.protocol_overhead_tokens)
        : null,
      resumed_pending_obligation: execution.provider.resumed_pending_obligation,
      schema_version: schemaVersion,
      configuration_signature: providerConfigSignature,
    }), 'provider_registration_aggregate_construction');
    const attempt = prepared.value;
    if (attempt?.attempt_id) pendingRegistrationSnapshots.set(attempt.attempt_id,
      registrationSnapshot);
    if (attempt?.attempt_id) pendingRegistrationProposals.set(attempt.attempt_id,
      prepared.proposal);
    if (attempt?.attempt_id) pendingAttemptReferences.set(attempt.attempt_id, attempt);
    return attempt;
  };
  // Registration and the canonical running transition form one awaited
  // dispatch boundary. Callers cannot send the provider request between them.
  const beginRegisteredAttempt = async (...args) => {
    const attempt = beginAttempt(...args);
    if (attempt?.attempt_id) {
      try {
        await applyLifecycleEvent('provider_attempt_registered', {
          provider_attempt_id: attempt.attempt_id,
          exact_reason_code: 'provider_attempt_durably_registered',
          recovery_intent: attempt.recovery_intent,
          recovery_stage: attempt.recovery_stage,
        });
        pendingRegistrationSnapshots.delete(attempt.attempt_id);
        pendingRegistrationProposals.delete(attempt.attempt_id);
        pendingAttemptReferences.delete(attempt.attempt_id);
      } catch (error) {
        restoreRegistrationSnapshot(attempt.attempt_id);
        throw error;
      }
    }
    return attempt;
  };
  const ingestProviderEvidence = async (operation, details = {}) => {
    const attemptId = details.attempt?.attempt_id ?? null;
    try {
      const result = await coordinateProviderEvidenceIngress({
        operation, identity: lifecycleIdentity,
        prior_state: execution.provider.root_obligation_state,
        emit_lifecycle_event: applyLifecycleEvent,
        begin_registered_attempt: beginRegisteredAttempt,
        ...details,
      });
      if (attemptId) {
        if (['applied', 'idempotent_duplicate_verified'].includes(result?.status)) {
          pendingRegistrationSnapshots.delete(attemptId);
          pendingRegistrationProposals.delete(attemptId);
          pendingAttemptReferences.delete(attemptId);
        } else restoreRegistrationSnapshot(attemptId);
      }
      return result;
    } catch (error) {
      if (attemptId) restoreRegistrationSnapshot(attemptId);
      throw error;
    }
  };
  const markProviderDispatchStarted = async (attempt, detail = {}) => {
    if (!attempt?.attempt_id) return attempt;
    const snapshot = captureRegistrationSnapshot();
    pendingRegistrationSnapshots.set(attempt.attempt_id, snapshot);
    try {
      const prepared = prepareProviderStateProposal((proposalMetadata) => {
        const proposedAttempt = proposalMetadata.live_memory_health
          ?.provider_attempt_audit?.recent_attempts
          ?.find((item) => item.attempt_id === attempt.attempt_id);
        if (!proposedAttempt) {
          const error = new Error('Provider dispatch requires a durably registered attempt.');
          error.code = 'SME_PROVIDER_REGISTRATION_REQUIRED';
          throw error;
        }
        return markProviderAttemptDispatched(proposalMetadata, proposedAttempt, detail);
      }, 'provider_dispatch_aggregate_construction');
      pendingRegistrationProposals.set(attempt.attempt_id, prepared.proposal);
      pendingAttemptReferences.set(attempt.attempt_id, attempt);
      await applyLifecycleEvent('provider_attempt_started', {
        provider_attempt_id: attempt.attempt_id,
        exact_reason_code: 'provider_request_in_progress',
        recovery_intent: attempt.recovery_intent,
        recovery_stage: attempt.recovery_stage,
      });
      Object.assign(attempt, prepared.value);
      pendingRegistrationSnapshots.delete(attempt.attempt_id);
      pendingRegistrationProposals.delete(attempt.attempt_id);
      pendingAttemptReferences.delete(attempt.attempt_id);
      return attempt;
    } catch (error) {
      restoreRegistrationSnapshot(attempt.attempt_id);
      throw error;
    }
  };
  // The same leased hook publishes the private reply and its ledger transition.
  // A rejected save must leave neither half visible in the authoritative state.
  const retainProviderResponse = async (attempt, response, detail = {}) => {
    const attemptId = attempt?.attempt_id;
    if (!attemptId || typeof response !== 'string') throw Object.assign(
      new Error('Response retention requires a registered attempt and a reply.'),
      { code: 'SME_PROVIDER_RESPONSE_EVIDENCE_REQUIRED' });
    const snapshot = captureRegistrationSnapshot();
    const prepared = prepareProviderStateProposal((proposalMetadata) =>
      recordProviderCompletion(proposalMetadata, attempt, {
        child_key: leafObligationId, ...detail, child_obligation_id: leafObligationId,
        provider_disposition: 'response_received', response_text: response,
      }), 'provider_response_retention');
    pendingRegistrationSnapshots.set(attemptId, snapshot);
    pendingRegistrationProposals.set(attemptId, prepared.proposal);
    pendingAttemptReferences.set(attemptId, attempt);
    const result = await ingestProviderEvidence('record_new_response', { attempt });
    if (!['applied', 'idempotent_duplicate_verified'].includes(result.status)) {
      throw Object.assign(new Error('Provider reply could not enter the durable lifecycle.'), {
        code: 'SME_PROVIDER_RESPONSE_INGRESS_REJECTED', sme_origin: 'internal_invariant',
        sme_obligation_id: leafObligationId, sme_request_diagnostics: result,
      });
    }
    return completionJournalEntry(metadata, attemptId);
  };
  const getCanonicalObligation = () => execution.hooks.get_canonical_obligation(
    leafObligationId, lifecycleIdentity.logical_run_id);
  const recordActionReceipt = async (phase, detail = {}) => {
    const result = await execution.hooks.action_receipt({
      logical_run_id: lifecycleIdentity.logical_run_id,
      obligation_id: leafObligationId,
      action: detail.action ?? execution.provider.selected_recovery_action
        ?? 'dispatch_provider_request',
      phase,
      attempt_id: detail.attempt_id ?? null,
      controller_instance_id: execution.controller.instance_id,
      controller_generation: execution.controller.transaction_generation,
      ...detail,
    });
    if (execution.controller.lifecycle_required
      && !['applied', 'idempotent_duplicate'].includes(result?.status)) {
      const error = new Error(`Memorize action receipt ${phase} was not durably recorded.`);
      error.code = 'SME_MEMORIZE_ACTION_RECEIPT_REJECTED';
      error.sme_recovery_blocked = true;
      error.sme_reason_code = result?.reason_code ?? 'action_receipt_not_persisted';
      error.sme_obligation_id = leafObligationId;
      throw error;
    }
    return result;
  };
  const requireSelectedAction = (requestedAction) => assertMemorizeActionSelected({
    selected_action: execution.provider.selected_recovery_action ?? requestedAction,
    requested_action: requestedAction,
  });
  const executeSelectedAction = async (requestedAction, handler, detail = {}) => {
    const selectedAction = execution.provider.selected_recovery_action ?? requestedAction;
    const result = await dispatchMemorizeAction({
      logical_run_id: lifecycleIdentity.logical_run_id,
      obligation_id: leafObligationId,
      selected_action: selectedAction,
      requested_action: requestedAction,
      handlers: { [requestedAction]: handler },
      detail,
    });
    if (result.status !== 'executed') {
      const error = new Error(`Memorize action dispatcher rejected ${requestedAction}.`);
      error.code = 'SME_MEMORIZE_ACTION_DISPATCH_REJECTED';
      error.sme_recovery_blocked = true;
      error.sme_reason_code = result.reason_code;
      error.sme_obligation_id = leafObligationId;
      throw error;
    }
    return result.value;
  };
  const atomicCompletionEnabled = typeof execution.hooks.provider_completion_command === 'function';
  if (execution.controller.lifecycle_required && !atomicCompletionEnabled) {
    const error = new Error('Controller-managed Memorize Chat extraction requires the execution kernel.');
    error.code = 'SME_MEMORIZE_EXECUTION_KERNEL_REQUIRED';
    error.sme_recovery_blocked = true;
    error.sme_reason_code = 'execution_kernel_required';
    error.sme_obligation_id = leafObligationId;
    throw error;
  }
  const buildProviderCompletionCommand = (details = {}) => {
    const attemptId = details.attempt_id ?? details.provider_attempt_id;
    const replay = execution.provider.selected_recovery_action === 'apply_journaled_provider_completion';
    const commandId = details.command_id ?? `provider-completion:${attemptId}:${leafObligationId}${replay
      ? `:journal-replay:${details.terminal === false ? 'pending' : 'settled'}` : ''}`;
    const persistence = details.persistence_outcome ?? {};
    const durableIds = [...new Set(persistence.durable_record_ids ?? [])];
    const candidateMap = persistence.durable_record_candidate_map ?? {};
    const provenance = persistence.source_provenance ?? {};
    return preparePersistenceCommand({
      command_id: commandId,
      execution_scope: execution.controller.lifecycle_required
        ? 'controller_managed' : 'independent_workflow',
      logical_run_id: lifecycleIdentity.logical_run_id,
      workflow_id: lifecycleIdentity.logical_run_id,
      root_obligation_id: rootObligationId,
      obligation_leaf_id: leafObligationId,
      attempt_id: attemptId,
      tier, owner,
      controller_instance_id: execution.controller.instance_id,
      page_instance_id: execution.controller.page_instance_id,
      cancellation_epoch: execution.controller.cancellation_epoch,
      transaction_id: execution.controller.transaction_id,
      transaction_generation: execution.controller.transaction_generation,
      controller_identity: {
        instance_id: execution.controller.instance_id,
        page_instance_id: execution.controller.page_instance_id,
        cancellation_epoch: execution.controller.cancellation_epoch,
      },
      transaction_identity: {
        transaction_id: execution.controller.transaction_id,
        generation: execution.controller.transaction_generation,
      },
      work_item_id: leafObligationId,
      durable_records: durableIds.map((recordId) => ({
        record_id: recordId,
        candidate_id: candidateMap[recordId] ?? null,
        source_provenance: provenance,
        idempotency_key: `${commandId}:record:${recordId}`,
      })),
      idempotency_keys: [commandId, ...durableIds.map((recordId) =>
        `${commandId}:record:${recordId}`)],
      duplicate_no_update_disposition: durableIds.length
        ? 'write_validated_records' : 'verified_no_durable_write',
      intended_state_transition: details.terminal === false
        ? 'pending_recovery' : durableIds.length ? 'durably_committed' : 'explicit_no_update',
      checkpoint_effect: { obligation_leaf_id: leafObligationId,
        checkpoint_eligible_on_commit: details.terminal !== false },
      journal_receipt_identity: commandId,
      source_range: lifecycleIdentity.source_range,
      source_fingerprint: sourceFingerprint,
      provider_profile_signature: providerConfigSignature,
      provider_protocol: expectedOutputFormat,
      action: canonicalizeMemorizeAction(execution.provider.selected_recovery_action)
        ?? 'dispatch_provider_request',
      ...details,
    });
  };
  const prepareProviderCompletion = (details = {}) => buildProviderCompletionCommand(details);
  const applyProviderCompletion = async (details = {}) => {
    if (!atomicCompletionEnabled) return null;
    const command = buildProviderCompletionCommand(details);
    const journalEntry = completionJournalEntry(metadata, command.attempt_id);
    if (journalEntry) {
      journalEntry.command_id = command.command_id;
      journalEntry.obligation_leaf_id = leafObligationId;
      journalEntry.updated_at = Date.now();
      journalEntry.persistence_command_receipt = {
        command_id: command.command_id,
        journal_receipt_identity: command.journal_receipt_identity,
        intended_state_transition: command.intended_state_transition,
        checkpoint_effect: cloneSerializableDomain(command.checkpoint_effect, {
          path: '$.provider_completion_journal.persistence_command_receipt.checkpoint_effect',
          stage: 'provider_completion_receipt_projection',
          operation_type: command.tier, obligation_id: command.obligation_leaf_id,
        }),
        durable_record_count: command.durable_records.length,
      };
    }
    const result = await execution.hooks.provider_completion_command(command);
    if (!['applied', 'idempotent_duplicate', 'late_callback_ignored'].includes(result?.status)) {
      const error = new Error('Atomic Memorize provider completion was rejected.');
      error.code = 'SME_ATOMIC_PROVIDER_COMPLETION_REJECTED';
      error.sme_recovery_blocked = true;
      error.sme_reason_code = result?.reason_code ?? 'atomic_completion_rejected';
      error.sme_obligation_id = leafObligationId;
      error.sme_kernel_result = result;
      throw error;
    }
    return result;
  };
  const coordinatedEventOperations = Object.freeze({
    provider_transport_failed: 'record_provider_transport_failure',
    parser_accepted: 'record_parser_disposition',
    parser_partially_accepted: 'record_parser_disposition',
    parser_rejected: 'record_parser_disposition',
    parser_evidence_enriched: 'enrich_parser_evidence',
    validation_accepted: 'record_validation_disposition',
    validation_partially_accepted: 'record_validation_disposition',
    validation_rejected: 'record_validation_disposition',
    records_staged: 'record_records_staged',
    records_durably_persisted: 'record_durable_persistence',
    explicit_no_update_accepted: 'record_explicit_no_update',
    recovery_required: 'record_recovery_required',
    recovery_budget_exhausted: 'settle_recovery_exhaustion',
    obligation_blocked: 'record_obligation_blocked',
    terminal_attempt_evidence_reconciled: 'reconcile_terminal_attempt_evidence',
  });
  // Keep tree/coverage-only events on the raw reducer, while every event that
  // consumes physical provider evidence or decides provider recovery crosses
  // the exhaustive coordinator ingress contract.
  const emitLifecycleEvent = async (type, details = {}) => {
    const operation = coordinatedEventOperations[type];
    if (!operation) return applyLifecycleEvent(type, details);
    const result = await ingestProviderEvidence(operation, {
      semantic_event_type: type, details,
    });
    if (['applied', 'idempotent_duplicate_verified', 'operationally_paused']
      .includes(result.status)) return result;
    const error = new Error(`Memorize provider-evidence ingress rejected ${type}.`);
    error.code = 'SME_PROVIDER_EVIDENCE_INGRESS_REJECTED';
    error.sme_recovery_blocked = true;
    error.sme_reason_code = result.reason_code;
    error.sme_obligation_id = leafObligationId;
    error.sme_provider_evidence_ingress = result;
    throw error;
  };

  return Object.freeze({
    tier, tierLabel, owner, range, rangeId, rootSourceRange,
    rootObligationId, leafObligationId, isRecoveryLeaf, coverageBase,
    lifecycleIdentity,
    recordCoverage, recordCompletedCoverage, emitLifecycleEvent, beginAttempt,
    beginRegisteredAttempt, ingestProviderEvidence, markProviderDispatchStarted, retainProviderResponse,
    getCanonicalObligation,
    requireSelectedAction, executeSelectedAction, recordActionReceipt,
    atomicCompletionEnabled, prepareProviderCompletion, applyProviderCompletion,
    contextOverflowError: () => createTierContextOverflowError(tierLabel, preflight, range),
  });
}

/** A local receipt failure must not discard a response already saved for replay. */
export async function retainResponseBeforeReceipt(retainResponse, writeReceipt) {
  const response = await retainResponse();
  await writeReceipt();
  return response;
}

