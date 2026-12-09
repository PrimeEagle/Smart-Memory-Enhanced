import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemorizeStopControl, createMemoryRequestQueue, MEMORY_REQUEST_PAUSED,
  MEMORIZE_PAUSE_NOW, MEMORIZE_STOP_AT_CHECKPOINT, selectMemorizeSourceChunk } from '../memorize-stop-control.js';
import { createMemorizeDiagnosticsDownload } from '../memorize-diagnostics-download.js';
import { selectMemorizeResumePreflight } from '../memorize-recovery-authority.js';
import { deriveShortTermMissingPlanResumeEligibility } from '../shortterm-recovery-utils.js';
import { normalizeRunStatusReport } from '../run-status-utils.js';
import { selectDiagnosticsProjection, selectRecoveryPresentation, selectRunOutcomePresentation } from '../memorize-projections.js';

test('operator stops stay paused after reload and the immediate stop can supersede the graceful stop', () => {
  const stop = createMemorizeStopControl();
  assert.equal(stop.request(MEMORIZE_STOP_AT_CHECKPOINT), true);
  assert.equal(stop.request(MEMORIZE_PAUSE_NOW), true);
  assert.equal(stop.request(MEMORIZE_STOP_AT_CHECKPOINT), false);
  for (const terminal_reason_code of [MEMORIZE_PAUSE_NOW, MEMORIZE_STOP_AT_CHECKPOINT]) {
    const checkpoint = JSON.parse(JSON.stringify({ status: 'awaiting_manual_resume',
      run_manifest: { terminal_reason_code }, next_source_offset: 2 }));
    const presentation = selectRecoveryPresentation({ checkpoint, recovery: {},
      manifest: { source_window: { message_count: 4 } }, resumeEligibility: { eligible: true } });
    assert.equal(presentation.disabled, false);
    assert.equal(presentation.auto_resume_eligible, false);
  }
});

test('immediate pause detaches an unabortable reply without allowing another provider request to overlap', async () => {
  const queue = createMemoryRequestQueue(() => 2);
  let finishAbandoned;
  const abandoned = queue.enqueue(() => new Promise((resolve) => { finishAbandoned = resolve; }));
  const pause = assert.rejects(abandoned, { code: MEMORY_REQUEST_PAUSED });
  queue.pause();
  await pause; // The old transport has not resolved.
  await assert.rejects(queue.enqueue(() => assert.fail('provider dispatched while paused')), { code: MEMORY_REQUEST_PAUSED });
  queue.resume();
  let resumed = false;
  const reply = queue.enqueue(async () => { resumed = true; return 'fresh reply'; });
  assert.equal(resumed, false);
  finishAbandoned('old reply that may not be applied');
  assert.equal(await reply, 'fresh reply');
  assert.equal(resumed, true);
});

test('shorter source windows honor token and count caps but preserve existing root identities', () => {
  const messages = Array.from({ length: 35 }, (_, index) => ({ __sme_original_index: index * 2 }));
  const existing = [{ source_range: { start: 10, end: 48 } }];
  const select = (offset, measure, obligations = []) =>
    selectMemorizeSourceChunk(messages, offset, obligations, () => measure, 10000).chunk;
  assert.equal(select(0, 1).length, 12);
  assert.equal(select(0, 1000).length, 3);
  assert.equal(select(0, 5000).length, 1);
  assert.equal(select(0, 1, existing).at(-1).__sme_original_index, 8);
  assert.deepEqual(select(5, 1000, existing).map((message) => message.__sme_original_index),
    messages.slice(5, 25).map((message) => message.__sme_original_index));
});

test('run outcome projection is pure and deterministic', () => {
  const report = { run_status: { lifecycle_status: 'completed', outcome_status: 'completed_clean', severity: 'success', label: 'Completed', icon: 'check', notice_count: 0, recovered_error_count: 0, unresolved_error_count: 0, status_reason_codes: [], completion_evidence: { committed_message_count: 20 } } };
  const before = structuredClone(report);
  const first = selectRunOutcomePresentation(report);
  const second = selectRunOutcomePresentation(report);
  assert.deepEqual(first, second);
  assert.deepEqual(report, before);
  assert.match(first.detail, /20 source messages/);
});

test('recovery projection distinguishes absent, blocked, and resumable states', () => {
  assert.equal(selectRecoveryPresentation({}).disabled, true);
  const blocked = selectRecoveryPresentation({ checkpoint: {}, recovery: { blocked: true, unresolved_obligation_count: 1, blocked_obligations: [] } });
  assert.equal(blocked.label, 'Recovery Change Required');
  const ready = selectRecoveryPresentation({ checkpoint: { status: 'awaiting_manual_resume', source_message_count: 20, next_source_offset: 10 }, recovery: {}, manifest: {}, resumeEligibility: { eligible: true } });
  assert.equal(ready.disabled, false);
});

test('source-tier Resume does not require a Short-Term recovery plan', () => {
  const checkpoint = { status: 'awaiting_manual_resume' };
  const missingPlan = () => deriveShortTermMissingPlanResumeEligibility({ checkpointStatus: checkpoint.status });
  const authority = {
    pending_obligation: { tier: 'longterm', exact_reason_code: 'provider_transport_failure' },
    resume_eligible: true, next_executable_action: 'dispatch_provider_request', resume_blockers: [],
  };
  const finalization = { shortterm_failure_state: {} };
  const resumeEligibility = selectMemorizeResumePreflight(authority, { finalization,
    evaluateShortTerm: () => assert.fail('must not validate Short-Term while source work is pending') });
  assert.equal(resumeEligibility.eligible, true);
  assert.equal(resumeEligibility.decision, 'dispatch_provider_request');
  const presentation = selectRecoveryPresentation({ checkpoint, resumeEligibility,
    manifest: { source_window: { message_count: 9434 } }, recovery: { safely_committed_offset: 0 } });
  assert.equal(presentation.disabled, false);
  assert.match(presentation.status_text, /contiguous checkpoint 0\/9434/);
  const blocked = selectMemorizeResumePreflight({
    ...authority, resume_eligible: false, resume_blockers: [{ reason_code: 'resume_no_progress_same_action' }],
  }, { finalization, evaluateShortTerm: () => assert.fail('must not override the authority blocker') });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.reason, 'resume_no_progress_same_action');
  const noAction = selectMemorizeResumePreflight(null, { finalization, evaluateShortTerm: missingPlan });
  assert.equal(noAction.reason, 'no_executable_recovery_action');
});

test('diagnostics projection returns a new read model without mutating sources', () => {
  const completed = { status: 'completed', nested: { value: 1 },
    logical_run: { source_window: { message_count: 20 }, cumulative_committed_count: 20,
      terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
    provider_completion_journal: { entries: [{ attempt_id: 'attempt-1',
      response_text: 'private provider response', parser_result: { status: 'accepted' } }] } };
  const result = selectDiagnosticsProjection({ completedRun: completed, current: { live_memory_health: { status: 'idle' } } });
  assert.notEqual(result, completed);
  assert.equal(result.status, 'completed');
  assert.equal(result.live_memory_health.status, 'idle');
  result.nested.value = 2;
  assert.equal(completed.nested.value, 1);
  const selected = result.provider_completion_journal.entries[0];
  assert.equal(Object.hasOwn(selected, 'response_text'), false);
  assert.deepEqual(selected.parser_result, { status: 'accepted' });
  assert.equal(completed.provider_completion_journal.entries[0].response_text,
    'private provider response');
});

test('export projection preserves the original run failure when full publication fails', () => {
  const report = {
    status: 'incomplete',
    logical_run: { logical_run_id: 'run-1' },
    controller_exit: { code: 'SME_HOST_SAVE_FAILED', failure_stage: 'checkpoint' },
    provider_completion_journal: { response_body: 'private response' },
  };
  const full = selectDiagnosticsProjection({ completedRun: report, createdAt: 1 });
  assert.equal(full.root_error.code, 'SME_HOST_SAVE_FAILED');
  const compact = selectDiagnosticsProjection({
    completedRun: { ...report, broken_section: { value: Infinity } }, createdAt: 1,
  });
  assert.equal(compact.diagnostic_type, 'incomplete_catchup_recovery');
  assert.equal(compact.root_error.code, full.root_error.code);
  assert.equal(compact.root_error.failure_stage, 'checkpoint');
  assert.equal(compact.logical_run_identity.logical_run_id, 'run-1');
  assert.equal(compact.diagnostic_observer_failure.serialization_path,
    '$.full_diagnostics.feature_sections.broken_section.value');
  assert.equal(Object.hasOwn(compact, 'broken_section'), false);
  assert.doesNotMatch(JSON.stringify(compact), /private response/);
});

test('an invalid live diagnostics overlay cannot erase committed execution evidence', () => {
  const completedRun = {
    status: 'completed',
    logical_run: { logical_run_id: 'durable-run', attempt_count: 2,
      source_window: { message_count: 20 }, cumulative_committed_count: 20,
      terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
    quality: { final_integrity_status: 'needs_attention' },
  };
  const result = selectDiagnosticsProjection({ completedRun,
    current: { catch_up_recovery: { available: false, reason_code: 'no_checkpoint' },
      health_overlay: { metric: new Date() } }, createdAt: 1 });
  assert.equal(result.status, 'completed');
  assert.equal(result.run_status.outcome_status, 'completed_with_errors');
  assert.equal(result.logical_run_identity.attempt_count, 2);
  assert.equal(result.committed_coverage.safely_committed_offset, 20);
  assert.equal(result.root_error, null);
  assert.equal(result.diagnostic_observer_failure.serialization_path,
    '$.full_diagnostics.feature_sections.health_overlay.metric');
  assert.equal(result.diagnostic_observer_failure.serialization_type, 'Date');
  assert.deepEqual(selectDiagnosticsProjection({ completedRun: JSON.parse(JSON.stringify(result)) }), result);
  assert.deepEqual(normalizeRunStatusReport(result), result);
});

test('Export Diagnostics downloads the current compact report and revokes its URL', async () => {
  let completedRun;
  let blob;
  const events = [];
  const link = { click() { events.push(['download', this.href, this.download]); } };
  const download = createMemorizeDiagnosticsDownload({
    readReport: () => selectDiagnosticsProjection({ completedRun, createdAt: 1 }),
    onUnavailable: () => events.push(['unavailable']),
    document: { createElement: (tag) => { assert.equal(tag, 'a'); return link; } },
    url: {
      createObjectURL(value) { blob = value; return 'blob:diagnostics'; },
      revokeObjectURL(href) { events.push(['revoke', href]); },
    },
  });
  download();
  completedRun = {
    status: 'incomplete', controller_exit: { code: 'SME_HOST_SAVE_FAILED' },
    broken_section: Infinity, provider_completion_journal: { response_body: 'private response' },
  };
  download();
  assert.deepEqual(events, [
    ['unavailable'],
    ['download', 'blob:diagnostics', 'smart-memory-enhanced-diagnostics.json'],
    ['revoke', 'blob:diagnostics'],
  ]);
  assert.equal(blob.type, 'application/json');
  const body = await blob.text();
  const parsed = JSON.parse(body);
  assert.equal(parsed.diagnostic_type, 'incomplete_catchup_recovery');
  assert.equal(parsed.root_error.code, 'SME_HOST_SAVE_FAILED');
  assert.equal(parsed.diagnostic_observer_failure.serialization_type, 'number');
  assert.equal(Object.hasOwn(parsed, 'broken_section'), false);
  assert.doesNotMatch(body, /private response/);
  link.click = () => { throw new Error('download failure'); };
  assert.throws(download, /download failure/);
  assert.deepEqual(events.at(-1), ['revoke', 'blob:diagnostics']);
  assert.equal(events.filter(([type]) => type === 'revoke').length, 2);
});

