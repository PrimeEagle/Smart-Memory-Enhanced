/** Builds bounded, content-free telemetry for an incomplete provider batch. */
export function describePartialProviderOmission({ rootBatchId, requestAttemptId, missingCandidateIds = [], truncationSuspected = false, parserNormalized = false } = {}) {
  return {
    root_batch_id: rootBatchId ?? null,
    request_attempt_id: requestAttemptId ?? null,
    cause: 'provider_omitted_candidate_decisions',
    omitted_candidate_ids: [...missingCandidateIds],
    truncation_suspected: truncationSuspected === true,
    parser_normalized: parserNormalized === true,
  };
}

/** Records the outcome of a bounded retry that requests only omitted IDs. */
export function describeTargetedProviderRecovery({ rootBatchId, parentRequestAttemptId, requestedCandidateIds = [], unresolvedCandidateIds = [] } = {}) {
  const requested = [...requestedCandidateIds];
  const unresolved = [...unresolvedCandidateIds];
  return {
    root_batch_id: rootBatchId ?? null,
    parent_request_attempt_id: parentRequestAttemptId ?? null,
    retry_type: requested.length === 1 ? 'single_candidate_retry' : 'partial_missing_retry',
    requested_candidate_ids: requested,
    recovered_candidate_count: requested.length - unresolved.length,
    unresolved_candidate_ids: unresolved,
    final_boundary_effect: 'determined_during_scene_assembly',
  };
}

/**
 * Attempt-level parse evidence. This is a snapshot of the provider reply,
 * not the mutable decision lookup used for assembly and targeted recovery.
 */
export function projectSceneBatchParseAudit(parsed) {
  const candidateIds = (ids = []) => ids.map((id) => {
    if (typeof id !== 'number' && (typeof id !== 'string' || !id.trim())) return null;
    return Number.isFinite(Number(id)) ? Number(id) : null;
  });
  return {
    ok: parsed.ok,
    raw_output_length: parsed.raw_output_length,
    normalized_output_length: parsed.normalized_output_length,
    parser_path: [...parsed.parser_path],
    parse_error_code: parsed.parse_error_code ?? null,
    top_level_shape: parsed.top_level_shape,
    code_fence_present: parsed.code_fence_present,
    leading_text_present: parsed.leading_text_present,
    trailing_text_present: parsed.trailing_text_present,
    first_keys: [...parsed.first_keys],
    ...(parsed.ok ? {
      candidate_ids_returned: candidateIds(parsed.candidate_ids_returned),
      valid_decision_count: parsed.valid_decision_count,
      invalid_decision_count: parsed.invalid_decision_count,
      invalid_confidence_count: parsed.invalid_confidence_count,
      missing_candidate_ids: [...parsed.missing_candidate_ids],
      duplicate_candidate_ids: [...parsed.duplicate_candidate_ids],
      unknown_candidate_ids: candidateIds(parsed.unknown_candidate_ids),
      reordered_ids: parsed.reordered_ids,
      truncated_output_suspected: parsed.truncated_output_suspected,
    } : {}),
  };
}
