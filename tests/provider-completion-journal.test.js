import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessCurrentRunCompletionReplay,
  exportProviderCompletionJournal,
  findCurrentRunProviderCompletion,
  inspectProviderCompletionConsistency,
  recordProviderCompletion,
  reconcileImpossibleLiveHealth,
  replayProviderCompletion,
} from '../provider-completion-journal.js';
import {
  createRecoveryChildManifest,
  markRecoveryChildState,
  recoveryChildManifestComplete,
  registerRecoveryChildPlan,
} from '../recovery-child-coverage.js';

const attempt = (patch = {}) => ({
  attempt_id: 'provider-mvzlqkmi-342', logical_run_id: 'run-1',
  logical_obligation_id: 'longterm:lisette:220-239:root',
  root_obligation_id: 'longterm:lisette:220-239:root', tier: 'longterm', owner: 'Lisette Dumont',
  source_range: { start: 225, end: 229, message_count: 5 },
  source_fingerprint: 'fnv1a-629e21dd', terminal_outcome: 'completed', at: 1000,
  ...patch,
});

test('completion journal replays missing transitions once and never duplicates persisted records', async () => {
  const metadata = {};
  const entry = recordProviderCompletion(metadata, attempt(), {
    child_key: 'longterm:lisette:225-229:child', response_text: '[fact] retained',
    parser_result: { status: 'accepted', records: [{ id: 'candidate-1' }] },
  });
  let persistCalls = 0, manifestCalls = 0, ledgerCalls = 0, healthCalls = 0;
  const handlers = {
    persist: async () => { persistCalls++; return { verified: true, status: 'committed', durable_record_ids: ['record-1'] }; },
    applyManifest: async () => { manifestCalls++; return { status: 'applied_verified' }; },
    applyLedger: async () => { ledgerCalls++; return { status: 'applied_verified' }; },
    closeHealth: async () => { healthCalls++; return { status: 'applied_verified' }; },
  };
  assert.equal((await replayProviderCompletion(entry, handlers)).replayed, true);
  assert.equal((await replayProviderCompletion(entry, handlers)).replayed, true);
  assert.deepEqual([persistCalls, manifestCalls, ledgerCalls, healthCalls], [1, 1, 1, 1]);
  assert.deepEqual(entry.persistence.durable_record_ids, ['record-1']);
  assert.ok(entry.completed_at);
});

test('journal export retains structural replay evidence without response bodies', () => {
  const metadata = {};
  recordProviderCompletion(metadata, attempt(), {
    command_id: 'command:1', response_text: 'private body',
    parser_result: { status: 'accepted', accepted_count: 1 },
    parser_accepted_candidate_ids: ['candidate:1'],
    validation: { status: 'accepted', accepted_count: 1 },
    validation_accepted_candidate_ids: ['candidate:1'],
    persistence: { status: 'committed', durable_record_ids: ['record:1'],
      durable_record_candidate_map: { 'record:1': 'candidate:1' },
      source_provenance: { source_indices: [340] } },
    checkpoint_effect: { checkpoint_eligible_on_commit: true },
  });
  const exported = exportProviderCompletionJournal(metadata).entries[0];
  assert.deepEqual(exported.parser_accepted_candidate_ids, ['candidate:1']);
  assert.deepEqual(exported.durable_record_candidate_mappings,
    { 'record:1': 'candidate:1' });
  assert.deepEqual(exported.source_provenance, { source_indices: [340] });
  assert.equal(exported.private_response_retained, true);
  assert.equal(Object.hasOwn(exported, 'response_text'), false);
});

test('prepared effect plans remain private while their replay availability is exported', () => {
  const metadata = {};
  recordProviderCompletion(metadata, attempt(), {
    response_text: '{"records":[]}',
    prepared_effect_plans: [{ operation_type: 'longterm_owner_replace_v1',
      plan_id: 'plan-1', owner: 'Alex', durable_memories: [{ id: 'private-memory' }] }],
  });
  const privateEntry = metadata.provider_completion_journal.entries['provider-mvzlqkmi-342'];
  assert.equal(privateEntry.prepared_effect_plans[0].plan_id, 'plan-1');
  const exported = exportProviderCompletionJournal(metadata).entries[0];
  assert.equal(exported.private_prepared_effect_plans_retained, true);
  assert.equal(exported.prepared_effect_plan_count, 1);
  assert.equal(Object.hasOwn(exported, 'prepared_effect_plans'), false);
  assert.equal(JSON.stringify(exported).includes('private-memory'), false);
});

test('provider completion journal rejects non-current persisted schemas', () => {
  const metadata = { provider_completion_journal: {
    schema_version: 4, entries: {}, order: [], reconciliation: null,
  } };
  assert.throws(() => recordProviderCompletion(metadata, attempt()), (error) => {
    assert.equal(error.code, 'SME_MEMORIZE_SCHEMA_UNSUPPORTED');
    assert.equal(error.sme_recovery_blocked, true);
    assert.equal(error.sme_reason_code, 'fresh_start_required');
    return true;
  });
  assert.equal(metadata.provider_completion_journal.schema_version, 4);
});

test('provider completion journal rejects incomplete current-schema containers', () => {
  const metadata = { provider_completion_journal: {
    schema_version: 8, entries: {}, reconciliation: null,
  } };
  assert.throws(() => recordProviderCompletion(metadata, attempt()), (error) => {
    assert.equal(error.code, 'SME_MEMORIZE_SCHEMA_UNSUPPORTED');
    assert.equal(error.sme_reason_code, 'fresh_start_required');
    return true;
  });
  assert.equal(Object.hasOwn(metadata.provider_completion_journal, 'order'), false);
});

test('journal inspection and export are pure projections', () => {
  const metadata = {};
  const before = structuredClone(metadata);
  assert.equal(exportProviderCompletionJournal(metadata), null);
  const consistency = inspectProviderCompletionConsistency({ metadata });
  assert.equal(consistency.consistent, true);
  assert.deepEqual(metadata, before);

  const incompatible = { provider_completion_journal: {
    schema_version: 5, entries: {}, order: [], reconciliation: null,
  } };
  const incompatibleBefore = structuredClone(incompatible);
  const result = inspectProviderCompletionConsistency({ metadata: incompatible });
  assert.equal(result.consistent, false);
  assert.equal(result.violations[0].code,
    'active_provider_completion_journal_schema_unsupported');
  assert.equal(exportProviderCompletionJournal(incompatible), null);
  assert.deepEqual(incompatible, incompatibleBefore);
});

test('persistence inspection distinguishes intentional no-write from a missing disposition', () => {
  const cases = [
    ['malformed_output', 'not_required', 'rejected', [], true],
    ['provider_response_malformed', 'not_applicable', 'rejected', [], true],
    ['provider_failure', 'not_applicable', null, [], true],
    ['completed', 'not_applicable', 'rejected', [], true],
    ['completed', 'not_required_validated_no_update', 'accepted', [], true],
    ['completed', 'not_required', 'accepted', [], false],
    ['completed', 'prepared', 'accepted', [], false],
    ['completed', 'pending', 'accepted', [], false],
    ['malformed_output', 'not_required', 'rejected', ['contradictory-write'], false],
  ];
  for (const [terminal_outcome, status, parser, durable_record_ids, expected] of cases) {
    const metadata = {};
    const physical = attempt({ terminal_outcome });
    const entry = recordProviderCompletion(metadata, physical, {
      parser_result: { status: parser },
      persistence: { status, durable_record_ids },
    });
    entry.ledger_transition = { status: 'applied_verified', disposition: 'pending_recovery' };
    const before = structuredClone(metadata);
    const result = inspectProviderCompletionConsistency({ metadata, provider_audit: { recent_attempts: [physical] } });
    assert.equal(result.consistent, expected, `${terminal_outcome} / ${status}`);
    assert.deepEqual(metadata, before);
    if (!expected) assert.equal(result.violations[0].code, 'terminal_attempt_missing_persistence_disposition');
  }
});

test('a no-write disposition does not bypass verification of the ledger transition', () => {
  const metadata = {};
  const malformed = attempt({ terminal_outcome: 'malformed_output' });
  const entry = recordProviderCompletion(metadata, malformed, {
    persistence: { status: 'not_required', durable_record_ids: [] },
  });
  const result = inspectProviderCompletionConsistency({ metadata, provider_audit: { recent_attempts: [malformed] } });
  assert.deepEqual(result.violations.map((item) => item.code),
    ['terminal_attempt_missing_verified_ledger_acknowledgement']);
  assert.equal(entry.downstream_cursor, 'attempt_settled');
  assert.equal(entry.logical_completed_at, null);
});

test('a validated no-update skips replaying a storage write', async () => {
  const entry = recordProviderCompletion({}, attempt(), {
    persistence: { status: 'not_required_validated_no_update', durable_record_ids: [] },
  });
  const observed = await replayProviderCompletion(entry, {
    persist: () => assert.fail('a validated no-update has no write to replay'),
    applyLedger: () => ({ status: 'applied_verified', disposition: 'explicit_no_update' }),
    applyManifest: () => ({ status: 'applied_verified', disposition: 'explicit_no_update' }),
  });
  assert.equal(observed.replayed, true);
  assert.equal(entry.ledger_transition.disposition, 'explicit_no_update');
});

test('a prior terminal attempt does not invalidate a different attempt actively running for the same leaf', () => {
  const old = attempt({ terminal_outcome: 'malformed_output' });
  const active = attempt({ attempt_id: 'active-retry', terminal_outcome: 'running', transmission_started: true });
  const metadata = {};
  const entry = recordProviderCompletion(metadata, old, { persistence: { status: 'not_required' } });
  entry.ledger_transition = { status: 'applied_verified', disposition: 'pending_recovery' };
  const leafId = old.logical_obligation_id;
  const result = inspectProviderCompletionConsistency({
    metadata, provider_audit: { recent_attempts: [old, active] },
    ledger: { obligations: { [leafId]: { obligation_id: leafId,
      current_state: 'provider_running', provider_attempt_lineage: [old.attempt_id, active.attempt_id] } } },
  });
  assert.equal(result.consistent, true);
});

test('unverified records cannot complete the child', async () => {
  const entry = recordProviderCompletion({}, attempt(), {
    response_text: '[fact] retained', parser_result: { records: [{ id: 'candidate-1' }] },
  });
  const result = await replayProviderCompletion(entry, { persist: async () => ({ verified: false }) });
  assert.equal(result.replayed, false);
  assert.equal(result.reason, 'persistence_unverified');
  assert.equal(entry.manifest_transition.status, 'pending');
});

test('current-run completion lookup requires exact run, attempt, and leaf identity', () => {
  const metadata = {};
  recordProviderCompletion(metadata, attempt({ transaction_generation: 4 }), {
    response_text: '[fact] retained', command_id: 'command-1',
  });
  const identity = {
    logical_run_id: 'run-1', attempt_id: 'provider-mvzlqkmi-342',
    obligation_leaf_id: 'longterm:lisette:220-239:root',
    source_fingerprint: 'fnv1a-629e21dd',
    command_id: 'command-1', controller_generation: 4,
  };
  assert.equal(findCurrentRunProviderCompletion(metadata, identity)?.attempt_id,
    'provider-mvzlqkmi-342');
  assert.equal(findCurrentRunProviderCompletion(metadata, {
    ...identity, logical_run_id: 'historical-run',
  }), null);
  assert.equal(findCurrentRunProviderCompletion(metadata, {
    ...identity, attempt_id: 'historical-attempt',
  }), null);
  assert.equal(findCurrentRunProviderCompletion(metadata, {
    ...identity, obligation_leaf_id: 'longterm:other:220-239:root',
  }), null);
  assert.equal(findCurrentRunProviderCompletion(metadata, {
    ...identity, controller_generation: 5,
  }), null);
  assert.equal(assessCurrentRunCompletionReplay(metadata, identity).replayable, true);
});

test('journal replay cannot self-verify live-health closure', async () => {
  const entry = recordProviderCompletion({}, attempt(), {
    response_text: '[fact] retained', parser_result: { records: [{ id: 'candidate-1' }] },
    persistence: { status: 'committed', durable_record_ids: ['record-1'] },
  });
  await replayProviderCompletion(entry, {
    applyManifest: async () => ({ status: 'applied_verified' }),
    applyLedger: async () => ({ status: 'applied_verified' }),
    closeHealth: async () => undefined,
  });
  assert.equal(entry.live_health_transition.status, 'pending_reconciliation');
});

test('terminal provider attempt plus unattempted child and provider_running ledger is diagnosed directly', () => {
  const metadata = {};
  const result = inspectProviderCompletionConsistency({
    metadata,
    provider_audit: { recent_attempts: [attempt()] },
    ledger: { obligations: { root: {
      obligation_id: 'longterm:lisette:220-239:root', current_state: 'provider_running',
      provider_attempt_lineage: ['provider-mvzlqkmi-342'],
    }, child: {
      obligation_id: 'longterm:lisette:225-229:child',
      parent_obligation_id: 'longterm:lisette:220-239:root',
      source_fingerprint: 'fnv1a-629e21dd', source_range: { start: 225, end: 229 },
      current_state: 'unattempted',
    } } },
    live_health: { recent_extraction_events: [] },
  });
  assert.equal(result.consistent, false);
  assert.ok(result.violations.some((item) => item.code === 'terminal_attempt_left_obligation_provider_running'
    && item.attempt_id === 'provider-mvzlqkmi-342'));
  assert.ok(result.violations.some((item) => item.code === 'completed_attempt_has_unattempted_ledger_child'
    && item.source_range.start === 225));
});

test('live health impossible running combination is closed to pending child coverage', () => {
  const metadata = { live_memory_health: { recent_extraction_events: [{
    event_id: 'extract-1', tier: 'longterm', owner: 'Lisette Dumont', terminal_health: 'running',
    response_received: true, provider_outcome: 'not_started', parser_outcome: 'not_started',
    persistence: 'not_attempted',
  }] } };
  const repairs = reconcileImpossibleLiveHealth(metadata, { recent_attempts: [attempt()] }, 2000);
  assert.equal(repairs.length, 1);
  const event = metadata.live_memory_health.recent_extraction_events[0];
  assert.equal(event.terminal_health, 'pending_child_coverage');
  assert.equal(event.provider_outcome, 'terminal_response_pending_downstream_reconciliation');
});

test('live health cannot infer completion from an exact event ID without a settled successful write', () => {
  for (const [outcome, persistence, disposition, expected] of [
    ['malformed_output', 'not_required', 'pending_recovery', 'pending_child_coverage'],
    ['completed', 'pending', 'pending_recovery', 'pending_child_coverage'],
    ['completed', 'committed', 'pending_recovery', 'pending_child_coverage'],
    ['completed', 'not_needed', 'explicit_no_update', 'completed'],
  ]) {
    const event = { event_id: 'event', tier: 'longterm', owner: 'Lisette Dumont',
      terminal_health: 'running', response_received: true, persistence: 'not_attempted' };
    const metadata = { live_memory_health: { recent_extraction_events: [event] } };
    const physical = attempt({ terminal_outcome: outcome });
    const entry = recordProviderCompletion(metadata, physical, { live_health_event_id: 'event',
      persistence: { status: persistence } });
    entry.ledger_transition = { status: 'applied_verified', disposition };
    reconcileImpossibleLiveHealth(metadata, { recent_attempts: [physical] }, 2000);
    assert.equal(event.terminal_health, expected, `${outcome} / ${persistence} / ${disposition}`);
  }
});

test('a completed journal entry for a different range cannot close an unlinked health event', () => {
  const event = { event_id: 'new-window', tier: 'longterm', owner: 'Lisette Dumont',
    source_range: { start: 230, end: 239 }, terminal_health: 'running', response_received: true };
  const metadata = { live_memory_health: { recent_extraction_events: [event] } };
  const physical = attempt();
  const entry = recordProviderCompletion(metadata, physical, {
    persistence: { status: 'committed', durable_record_ids: ['record-1'] },
  });
  entry.ledger_transition = { status: 'applied_verified', disposition: 'durably_committed' };
  reconcileImpossibleLiveHealth(metadata, { recent_attempts: [physical] }, 2000);
  assert.equal(event.terminal_health, 'pending_child_coverage');
});

test('0-239 post-provider interruption canary resumes 225-229 downstream then runs 230-239', async () => {
  let manifest = createRecoveryChildManifest({
    root_obligation_id: 'longterm:lisette:220-239:root', tier: 'longterm', owner: 'Lisette Dumont',
    root_source_range: { start: 220, end: 239, message_count: 20 }, root_source_fingerprint: 'root-fp',
  });
  manifest = registerRecoveryChildPlan(manifest, { children: [
    { key: '220-224', source_range: { start: 220, end: 224 }, source_fingerprint: 'fp-a' },
    { key: '225-229', source_range: { start: 225, end: 229 }, source_fingerprint: 'fnv1a-629e21dd' },
    { key: '230-239', source_range: { start: 230, end: 239 }, source_fingerprint: 'fp-c' },
  ] });
  manifest = markRecoveryChildState(manifest, '220-224', 'completed');
  const metadata = {};
  const entry = recordProviderCompletion(metadata, attempt(), {
    child_key: '225-229', response_text: '[fact] one\n[fact] two\n[event] three',
    parser_result: { status: 'accepted', records: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }] },
  });
  let providerRequests = 0;
  await replayProviderCompletion(entry, {
    persist: async () => ({ verified: true, status: 'committed', durable_record_ids: ['r1', 'r2', 'r3'] }),
    applyManifest: async () => { manifest = markRecoveryChildState(manifest, '225-229', 'completed'); },
    applyLedger: async () => {}, closeHealth: async () => {},
  });
  assert.equal(providerRequests, 0, 'attempt 342 must not be transmitted again');
  assert.equal(manifest.children['225-229'].state, 'completed');
  providerRequests++;
  manifest = markRecoveryChildState(manifest, '230-239', 'completed');
  assert.equal(providerRequests, 1, 'only the unattempted sibling is transmitted');
  assert.equal(recoveryChildManifestComplete(manifest), true);
  assert.equal(entry.persistence.durable_record_ids.length, 3);
  const run = { contiguous_checkpoint: 80, traversal_progress: 200,
    recovery_backlog: ['session:chat:80-99:fnv1a-b86f4be8'], finalization_eligible: false };
  assert.deepEqual(run, { contiguous_checkpoint: 80, traversal_progress: 200,
    recovery_backlog: ['session:chat:80-99:fnv1a-b86f4be8'], finalization_eligible: false });
});

