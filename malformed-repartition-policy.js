import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions } from './memorize-provider-policy.js';

export const MINIMUM_MALFORMED_CHILD_MESSAGES = 5;
export const MAXIMUM_MALFORMED_SPLIT_DEPTH = 2;
export const MAXIMUM_SINGLE_SOURCE_FANOUT = 2 * MINIMUM_MALFORMED_CHILD_MESSAGES - 1;
export const REPARTITION_SESSION_WINDOW = 'repartition_session_window';
export const SESSION_SINGLE_SOURCE_CONTRACT = 'session_single_source_decision';

const structuralFailures = new Set([
  'truncated_json', 'json_returned_instead_of_tagged_records',
  'valid_json_with_unsupported_schema', 'invalid_or_unsupported_json_schema',
  'invalid_modifier_syntax', 'malformed_tag', 'missing_tagged_records',
  'invalid_source_citations', 'missing_source_citations',
  'truncated_tagged_record', 'output_length_truncation', 'unsupported_memory_type',
]);

export const isMalformedPartitionReason = (reason) => structuralFailures.has(reason);

/** Only intact leaves may change source boundaries. Stop at one source message. */
export function planExhaustedSessionPartition(obligation, depth = 0) {
  if (!(obligation?.tier === 'session'
    && ['pending_recovery', 'operationally_paused'].includes(obligation.current_state)
    && obligation.next_eligible_action === 'dispatch_provider_request'
    && isMalformedPartitionReason(obligation.exact_reason_code)
    && !(obligation.expected_child_obligation_ids?.length)
    && !(obligation.lifecycle?.durably_persisted_record_ids?.length)
    && !(obligation.lifecycle?.unresolved_fragment_ids?.length)
    && Number.isInteger(depth) && depth >= 0 && depth <= MAXIMUM_MALFORMED_SPLIT_DEPTH
    && !assessMemorizeProviderDispatch({}, {
      leaf_attempt_count: countMemorizeLeafTransmissions(obligation),
    }).allowed)) return null;
  const { start, end, message_count: count } = obligation.source_range ?? {};
  if (!Number.isInteger(count) || count < 2 || end - start + 1 !== count) return null;
  if (count >= 2 * MINIMUM_MALFORMED_CHILD_MESSAGES && depth < MAXIMUM_MALFORMED_SPLIT_DEPTH) {
    return 'balanced_windows';
  }
  return count <= MAXIMUM_SINGLE_SOURCE_FANOUT ? 'single_source_leaves' : null;
}

export function selectExhaustedSessionPartition(ledger, obligation) {
  let depth = 0;
  for (let parent = obligation?.parent_obligation_id; parent;) {
    const ancestor = ledger?.obligations?.[parent];
    if (!ancestor || ++depth > MAXIMUM_MALFORMED_SPLIT_DEPTH) return null;
    parent = ancestor.parent_obligation_id;
  }
  return planExhaustedSessionPartition(obligation, depth) ? REPARTITION_SESSION_WINDOW : null;
}
