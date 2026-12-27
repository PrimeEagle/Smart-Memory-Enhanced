const unique = (values = []) => [...new Set((Array.isArray(values) ? values : [])
  .map((value) => String(value ?? '').trim()).filter(Boolean))];

const freeze = (value) => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value)) freeze(nested);
  return Object.freeze(value);
};

/** Pure structural coverage for one multi-owner Long-Term obligation. */
export function projectMultiOwnerCoverage({ required_owners: requiredOwners = [],
  partitions = {}, no_update_owners: noUpdateOwners = [], rejected = [],
  ownership_disputes: disputes = [], owner_results: ownerResults = null, prior = null } = {}) {
  const required = unique(prior?.required_owners?.length
    ? prior.required_owners : requiredOwners);
  const requiredByKey = new Map(required.map((owner) => [owner.toLocaleLowerCase(), owner]));
  const canonical = (owner) => requiredByKey.get(String(owner ?? '').trim().toLocaleLowerCase()) ?? null;
  const priorAccepted = unique(prior?.owners_with_accepted_records).map(canonical).filter(Boolean);
  const verified = (owner) => ownerResults == null || ['committed', 'verified_no_update'].includes(ownerResults[owner]?.status);
  // A valid row and a malformed row for the same owner are not complete
  // coverage. Keep the valid work, but request a clean disposition for that owner.
  const rejectedOwners = unique(rejected.map((item) => canonical(item?.owner)).filter(Boolean));
  const rejectedSet = new Set(rejectedOwners);
  const accepted = unique([...priorAccepted, ...Object.entries(partitions)
    .filter(([owner, records]) => Array.isArray(records) && records.length > 0 && verified(owner))
    .map(([owner]) => canonical(owner)).filter(Boolean)]);
  const priorNoUpdate = unique(prior?.owners_with_explicit_no_update).map(canonical).filter(Boolean);
  const explicitNoUpdate = unique([...priorNoUpdate,
    ...unique(noUpdateOwners).filter(verified).map(canonical).filter(Boolean)]);
  const covered = new Set([...accepted, ...explicitNoUpdate]);
  const missing = required.filter((owner) => !covered.has(owner)
    || (prior?.owners_requiring_recovery?.includes(owner)
      && !((partitions[owner]?.length || noUpdateOwners.includes(owner)) && verified(owner))));
  const persisted = unique([
    ...unique(prior?.owners_durably_persisted).map(canonical).filter(Boolean),
    ...Object.entries(ownerResults ?? {}).filter(([, result]) =>
      result?.status === 'committed' || result?.status === 'verified_no_update')
      .map(([owner]) => canonical(owner)).filter(Boolean),
  ]);
  const requiringRecovery = required.filter((owner) => missing.includes(owner) || rejectedSet.has(owner));
  return freeze({
    schema_version: 1,
    required_owners: required,
    owners_with_accepted_records: accepted,
    owners_with_explicit_no_update: explicitNoUpdate,
    owners_with_rejected_output: rejectedOwners,
    ownership_disputes: [...(prior?.ownership_disputes ?? []), ...disputes]
      .filter((item) => item.owners.every((owner) => requiringRecovery.includes(owner)))
      .map(({ owners, source_index }) => ({ owners: [...owners], source_index }))
      .filter((item, index, all) => all.findIndex((other) => other.source_index === item.source_index
        && other.owners.length === item.owners.length
        && item.owners.every((owner) => other.owners.includes(owner))) === index),
    missing_owners: missing,
    owners_durably_persisted: required.filter((owner) => persisted.includes(owner)),
    owners_requiring_recovery: requiringRecovery,
    complete: required.length > 0 && requiringRecovery.length === 0
      && required.every((owner) => covered.has(owner)),
  });
}

/** Durable proof, not just a parser's assertion that every owner was mentioned. */
export function hasVerifiedMultiOwnerCoverage(coverage, requiredOwners = coverage?.required_owners) {
  const required = unique(requiredOwners);
  const recorded = new Set(unique(coverage?.required_owners));
  const accepted = new Set(unique(coverage?.owners_with_accepted_records));
  const noUpdate = new Set(unique(coverage?.owners_with_explicit_no_update));
  const durable = new Set(unique(coverage?.owners_durably_persisted));
  return coverage?.complete === true && required.length > 0 && recorded.size === required.length
    && !coverage.owners_requiring_recovery?.length
    && required.every((owner) => recorded.has(owner) && durable.has(owner)
      && (accepted.has(owner) || noUpdate.has(owner)));
}

export function selectMultiOwnerRecoverySubset(coverage = null) {
  return freeze(unique(coverage?.owners_requiring_recovery));
}
