import { assessMemorizeProviderDispatch, countMemorizeLeafTransmissions } from './memorize-provider-policy.js';
import { buildRecoverySourceUnits, classifyOwnerApplicability } from './owner-applicability.js';
import { sourceRange, sourceWindowFingerprint } from './extraction-window-utils.js';
import { hasVerifiedMultiOwnerCoverage, projectMultiOwnerCoverage } from './multi-owner-coverage.js';

export const REVIEW_EXHAUSTED_OWNERS = 'review_exhausted_owner_coverage';

// A missing disposition is not a rejected claim. Never use a local no-update
// to dismiss a disputed owner, a malformed record or an unverified write.
export function selectExhaustedOwnerReview(ledger, leaf) {
  const capsule = ledger?.execution_kernel?.recovery_capsules?.[leaf?.obligation_id];
  const coverage = capsule?.owner_coverage;
  const missing = coverage?.owners_requiring_recovery;
  if (leaf?.tier !== 'longterm' || leaf.owner !== '@multi-owner'
    || leaf.logical_run_id !== ledger?.logical_run_id || !leaf.source_fingerprint
    || !['operationally_paused', 'pending_recovery'].includes(leaf.current_state)
    || leaf.next_eligible_action !== 'recover_missing_owner_coverage'
    || leaf.expected_child_obligation_ids?.length || leaf.lifecycle?.unresolved_fragment_ids?.length
    || leaf.lifecycle?.invariants?.valid !== true || capsule?.rejected_fragment_ids?.length
    || capsule?.logical_run_id !== ledger.logical_run_id
    || capsule?.obligation_leaf_id !== leaf.obligation_id
    || capsule?.tier !== leaf.tier || capsule?.owner !== leaf.owner
    || capsule?.source_fingerprint !== leaf.source_fingerprint
    || capsule?.source_range?.start !== leaf.source_range?.start
    || capsule?.source_range?.end !== leaf.source_range?.end
    || capsule?.producing_attempt_id !== leaf.provider_attempt_lineage?.at(-1)
    || !Array.isArray(missing) || !missing.length || coverage.complete || coverage.owners_with_rejected_output?.length
    || !Array.isArray(coverage.missing_owners) || !Array.isArray(coverage.owners_with_accepted_records)
    || !Array.isArray(coverage.owners_with_explicit_no_update) || !Array.isArray(coverage.required_owners)
    || !Array.isArray(coverage.owners_durably_persisted)
    || coverage.ownership_disputes?.length || !coverage.required_owners?.length
    || !coverage.owners_durably_persisted?.length
    || assessMemorizeProviderDispatch({}, { leaf_attempt_count: countMemorizeLeafTransmissions(leaf) }).allowed) return null;
  const covered = new Set([...coverage.owners_with_accepted_records, ...coverage.owners_with_explicit_no_update]);
  const persisted = new Set(coverage.owners_durably_persisted);
  if (missing.some((owner) => covered.has(owner) || persisted.has(owner)
    || !coverage.missing_owners.includes(owner) || !coverage.required_owners.includes(owner))
    || coverage.required_owners.some((owner) => !missing.includes(owner)
      && (!covered.has(owner) || !persisted.has(owner)))) return null;
  return REVIEW_EXHAUSTED_OWNERS;
}

export function prepareOwnerReview(ledger, leafId, messages) {
  const leaf = ledger?.obligations?.[leafId];
  if (!selectExhaustedOwnerReview(ledger, leaf) || !Array.isArray(messages) || !messages.length) return null;
  const range = sourceRange(messages);
  if (range.start !== leaf.source_range.start || range.end !== leaf.source_range.end
    || range.message_count !== leaf.source_range.message_count
    || sourceWindowFingerprint(messages) !== leaf.source_fingerprint) return null;
  const coverage = ledger.execution_kernel.recovery_capsules[leafId].owner_coverage;
  const units = buildRecoverySourceUnits(messages, range.start);
  const decisions = coverage.owners_requiring_recovery.map((owner) => {
    const evidence = units.map((unit) => {
      const result = classifyOwnerApplicability(unit, { owner });
      // A short statement can still be a fact. Absence of a name alone is
      // insufficient, especially in a group conversation.
      const proven = result.local_no_update_validated
        && !result.reason_codes.includes('short_filler_without_proposition');
      return { source_index: Number(unit.unit_key), classification: result.classification, proven };
    });
    return { owner, evidence, needs_confirmation: !evidence.every((item) => item.proven) };
  });
  return { logical_run_id: ledger.logical_run_id, leaf_id: leafId, revision: leaf.revision,
    source_fingerprint: leaf.source_fingerprint, decisions };
}

export function resolveOwnerReview(ledger, review, messages, approvedOwners = []) {
  const current = prepareOwnerReview(ledger, review?.leaf_id, messages);
  if (!current || !Array.isArray(approvedOwners) || JSON.stringify(current) !== JSON.stringify(review)
    || current.decisions.some((item) => item.needs_confirmation && !approvedOwners.includes(item.owner))) return null;
  const prior = ledger.execution_kernel.recovery_capsules[review.leaf_id].owner_coverage;
  const owners = current.decisions.map((item) => item.owner);
  const coverage = projectMultiOwnerCoverage({ prior, no_update_owners: owners,
    owner_results: Object.fromEntries(owners.map((owner) => [owner, { status: 'verified_no_update' }])) });
  return hasVerifiedMultiOwnerCoverage(coverage, prior.required_owners) ? coverage : null;
}
