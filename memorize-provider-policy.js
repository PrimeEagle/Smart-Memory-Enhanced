/** Adaptive protocol and bounded physical-attempt policy for Memorize Chat. */

export const MEMORIZE_PROVIDER_POLICY_VERSION = 1;
export const DEFAULT_MAX_PROVIDER_TRANSMISSIONS_PER_OBLIGATION = 3;
export const DEFAULT_MAX_REQUEST_AMPLIFICATION = 2;

export function createMemorizeProviderProfile(input = {}) {
  return {
    schema_version: MEMORIZE_PROVIDER_POLICY_VERSION,
    signature: input.signature ?? 'unknown-provider-profile',
    native_json_schema_observed: input.native_json_schema_observed === true,
    selected_protocol: input.native_json_schema_observed === true
      ? 'structured_json_schema_v1' : 'simple_json_records_v1',
    structural_failure_count: Number(input.structural_failure_count) || 0,
    transport_failure_count: Number(input.transport_failure_count) || 0,
    logical_obligation_count: Number(input.logical_obligation_count) || 0,
    physical_attempt_count: Number(input.physical_attempt_count) || 0,
    disabled_recovery_stages: [...new Set(input.disabled_recovery_stages ?? [])],
    recovery_stage_results: { ...(input.recovery_stage_results ?? {}) },
  };
}

export function selectMemorizeProviderProtocol(profileValue = {}, input = {}) {
  const profile = createMemorizeProviderProfile(profileValue);
  if (profile.native_json_schema_observed) return Object.freeze({
    protocol: 'structured_json_schema_v1', reason_code: 'native_json_schema_observed',
  });
  if (profile.structural_failure_count >= 2) return Object.freeze({
    protocol: 'simple_json_records_v1', reason_code: 'repeated_structural_contract_failure',
  });
  return Object.freeze({ protocol: input.fallback_protocol ?? 'tagged_lines_v1',
    reason_code: 'fallback_protocol_initial_attempt' });
}

export function recordMemorizeProviderOutcome(profileValue, outcome = {}) {
  const profile = createMemorizeProviderProfile(profileValue);
  profile.physical_attempt_count += outcome.provider_request_sent === false ? 0 : 1;
  if (outcome.new_logical_obligation === true) profile.logical_obligation_count += 1;
  if (outcome.classification === 'structural_failure') profile.structural_failure_count += 1;
  if (outcome.classification === 'transport_failure') profile.transport_failure_count += 1;
  const stage = outcome.recovery_stage;
  if (stage) {
    const stats = profile.recovery_stage_results[stage] ?? { attempted: 0, succeeded: 0 };
    stats.attempted += 1;
    if (outcome.succeeded === true) stats.succeeded += 1;
    profile.recovery_stage_results[stage] = stats;
    if (stats.attempted >= 5 && stats.succeeded / stats.attempted < 0.1) {
      profile.disabled_recovery_stages = [...new Set([...profile.disabled_recovery_stages, stage])];
    }
  }
  profile.selected_protocol = selectMemorizeProviderProtocol(profile).protocol;
  return profile;
}

export const MEMORIZE_PROVIDER_POLICY_REVISION = 2;

/** Count physical dispatches, not allocations or controller Resume clicks. */
export function countMemorizeLeafTransmissions(obligation, providerAudit, leafId = obligation?.obligation_id,
  logicalRunId = obligation?.logical_run_id) {
  if (!leafId) return 0;
  const ids = new Set(obligation?.budget_state?.transmitted_attempt_ids ?? []);
  for (const attempt of providerAudit?.recent_attempts ?? []) {
    if (attempt.attempt_id && attempt.transmission_started === true
      && (attempt.child_obligation_id ?? attempt.logical_obligation_id) === leafId
      && (!logicalRunId || !(attempt.logical_run_id ?? providerAudit.run_id)
        || (attempt.logical_run_id ?? providerAudit.run_id) === logicalRunId)) ids.add(attempt.attempt_id);
  }
  return ids.size;
}

export function assessMemorizeProviderDispatch(profileValue, input = {}) {
  const profile = createMemorizeProviderProfile(profileValue);
  const leafAttemptCount = Number(input.leaf_attempt_count) || 0;
  const maximum = Number(input.maximum_transmissions)
    || DEFAULT_MAX_PROVIDER_TRANSMISSIONS_PER_OBLIGATION;
  const amplification = profile.logical_obligation_count > 0
    ? profile.physical_attempt_count / profile.logical_obligation_count : 0;
  const projectedPhysical = profile.physical_attempt_count
    + Math.max(0, Number(input.projected_request_count) || 1);
  const projectedLogical = profile.logical_obligation_count
    + Math.max(0, Number(input.projected_logical_obligation_count) || 0);
  const projectedAmplification = projectedLogical > 0
    ? projectedPhysical / projectedLogical : 0;
  if (leafAttemptCount >= maximum) return Object.freeze({ allowed: false,
    outcome_type: 'policy_pause', policy_revision: MEMORIZE_PROVIDER_POLICY_REVISION,
    reason_code: 'logical_obligation_attempt_budget_exhausted', maximum_transmissions: maximum,
    amplification, projected_amplification: projectedAmplification });
  const minimumSample = Math.max(2, Number(input.minimum_global_sample_size) || 8);
  const globalGuardEligible = input.safe_boundary === true
    && input.active_recovery_tree !== true
    && projectedLogical >= minimumSample;
  if (globalGuardEligible
    && projectedAmplification > Number(input.maximum_amplification
      ?? DEFAULT_MAX_REQUEST_AMPLIFICATION)) {
    return Object.freeze({ allowed: false, outcome_type: 'policy_pause',
      policy_revision: MEMORIZE_PROVIDER_POLICY_REVISION,
      reason_code: 'safe_boundary_request_amplification_guard',
      maximum_transmissions: maximum, amplification,
      projected_amplification: projectedAmplification,
      minimum_global_sample_size: minimumSample });
  }
  return Object.freeze({ allowed: true, outcome_type: 'dispatch_allowed',
    policy_revision: MEMORIZE_PROVIDER_POLICY_REVISION,
    reason_code: input.active_recovery_tree === true
      ? 'active_recovery_frontier_dispatch_allowed'
      : globalGuardEligible ? 'safe_boundary_dispatch_allowed'
        : 'bootstrap_or_nonboundary_dispatch_allowed',
    maximum_transmissions: maximum, amplification,
    projected_amplification: projectedAmplification,
    minimum_global_sample_size: minimumSample,
    protocol: selectMemorizeProviderProtocol(profile, input).protocol });
}

export function shouldRepartitionMemorizeSource(outcome = {}) {
  return ['context_pressure', 'source_range_complexity', 'output_size_pressure']
    .includes(outcome.classification);
}

