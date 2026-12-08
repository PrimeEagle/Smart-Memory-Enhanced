import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions } from './memorize-provider-policy.js';

export const MINIMUM_MALFORMED_CHILD_MESSAGES = 5;
export const MAXIMUM_MALFORMED_SPLIT_DEPTH = 2;
export const REPARTITION_SESSION_WINDOW = 'repartition_session_window';

const structuralFailures = new Set([
  'truncated_json', 'json_returned_instead_of_tagged_records',
  'valid_json_with_unsupported_schema', 'invalid_or_unsupported_json_schema',
  'invalid_modifier_syntax', 'malformed_tag', 'missing_tagged_records',
  'truncated_tagged_record', 'output_length_truncation', 'unsupported_memory_type',
]);

export const isMalformedPartitionReason = (reason) => structuralFailures.has(reason);

/** Local fallback for an intact leaf whose whole-window format ladder is exhausted. */
export function canRepartitionExhaustedSessionLeaf(obligation, depth = 0) {
  return obligation?.tier === 'session'
    && ['pending_recovery', 'operationally_paused'].includes(obligation.current_state)
    && obligation.next_eligible_action === 'dispatch_provider_request'
    && isMalformedPartitionReason(obligation.exact_reason_code)
    && !(obligation.expected_child_obligation_ids?.length)
    && !(obligation.lifecycle?.durably_persisted_record_ids?.length)
    && !(obligation.lifecycle?.unresolved_fragment_ids?.length)
    && Number(obligation.source_range?.message_count) >= 2 * MINIMUM_MALFORMED_CHILD_MESSAGES
    && Number.isInteger(depth) && depth >= 0 && depth < MAXIMUM_MALFORMED_SPLIT_DEPTH
    && !assessMemorizeProviderDispatch({}, {
      leaf_attempt_count: countMemorizeLeafTransmissions(obligation),
    }).allowed;
}

export function selectExhaustedSessionPartition(ledger, obligation) {
  let depth = 0;
  for (let parent = obligation?.parent_obligation_id; parent;) {
    const ancestor = ledger?.obligations?.[parent];
    if (!ancestor || ++depth >= MAXIMUM_MALFORMED_SPLIT_DEPTH) return null;
    parent = ancestor.parent_obligation_id;
  }
  return canRepartitionExhaustedSessionLeaf(obligation, depth) ? REPARTITION_SESSION_WINDOW : null;
}
