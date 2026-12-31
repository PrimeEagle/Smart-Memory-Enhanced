import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { META_KEY, MODULE_NAME } from '../constants.js';
import { runMemorizeStartupReleaseGate } from '../memorize-architecture-gates.js';
import { finalizeMemorizeController } from '../memorize-controller-finalizer.js';
import { selectDiagnosticsProjection, selectRecoveryPresentation, selectRunOutcomePresentation } from '../memorize-projections.js';
import { commitMemorizeDiagnostics } from '../memorize-diagnostic-publication.js';
import { createMemorizeDiagnosticsDownload } from '../memorize-diagnostics-download.js';
import { ensureCatchUpRunManifest, evaluateCatchUpResumePreflight, projectCatchUpRecoveryDiagnostics,
  validateCatchUpResumeSource } from '../catchup-recovery-utils.js';
import { deriveShortTermMissingPlanResumeEligibility } from '../shortterm-recovery-utils.js';
import { deriveRunStatus } from '../run-status-utils.js';
import { retainResponseBeforeReceipt } from '../memorize-tier-pipeline.js';
import { acknowledgeProviderCompletionLedger, recordProviderCompletion, exportProviderCompletionJournal, inspectProviderCompletionConsistency } from '../provider-completion-journal.js';
import { beginProviderAttempt, markProviderAttemptDispatched, settleOrphanedProviderAttempts,
  settleProviderTransportFailure, reconcileProviderRecoveryWindowsFromLedger } from '../provider-attempt-audit.js';
import { prepareMemorizeStartupRecovery, recoverMemorizeStartup, withMemorizeChatOwnership } from '../memorize-startup-recovery.js';
import { aggregateMemorizeObligationParents, applyMemorizeLifecycleEvent, createMemorizeObligationLedger,
  projectMemorizeObligationLedger, recordMemorizeControllerExit,
  reconcileMemorizeLifecycleFromJournal, reconcileMemorizeRunningObligations } from '../memorize-obligation-ledger.js';
import { rebuildMemorizeManifestProjection, selectMemorizeSourceTierWork,
  stageMemorizeSourceCheckpoint } from '../memorize-authority-model.js';
import { createMemorizeExecutionContext } from '../memorize-execution-context.js';
import { createRuntimeEffectExecutor } from '../runtime-effect-executor.js';
import { createLongtermOwnerEffectExecutor, createLongtermOwnerPersistencePlan } from '../longterm-owner-persistence.js';
import { applyOwnerReview, createMemorizeExecutionAggregate, recordMemorizeActionReceipt,
  validateMemorizeExecutionAggregate } from '../memorize-execution-kernel.js';
import { prepareOwnerReview, REVIEW_EXHAUSTED_OWNERS } from '../exhausted-owner-review.js';
import { resolveLongtermLeafWindow } from '../longterm-recovery-tree.js';
import { getMemorizeTiming } from '../memorize-timing.js';
import { updateMemorizeControllerHeartbeat } from '../memorize-controller-heartbeat.js';
import { confirmUncertainSupersessions } from '../longterm-verification.js';
import { prepareMemorizeUnitOfWork, markMemorizeRecordsApplied, commitMemorizeUnitOfWork } from '../memorize-unit-of-work.js';
import { settleMemorizeTransactionCheckpoint } from '../memorize-transaction-settlement.js';
import { runSessionActionController } from '../session-action-controller.js';
import { executeSessionTier } from '../session-tier-runtime.js';
import { deriveMemorizeRecoveryAuthority, selectMemorizeResumePreflight } from '../memorize-recovery-authority.js';
import { selectMemorizeRecoveryAction } from '../memorize-recovery-capsule.js';
import { buildMemorizeControllerExit, captureMemorizePrimaryFailure,
  createMemorizeControllerRuntime } from '../memorize-controller-runtime.js';
import { deriveMemorizeResumeProgress, snapshotMemorizeResumeProgress } from '../memorize-resume-progress.js';
import { createMemoryRequestQueue, MEMORY_REQUEST_PAUSED } from '../memorize-stop-control.js';
import { createMemorizeRecoveryScheduler } from '../memorize-recovery-scheduler.js';
import { createMemorizeRunEngine, selectAutomaticMemorizeContinuation } from '../memorize-run-engine.js';
import { createMemorizeOutcome } from '../memorize-outcome.js';

const transactionUrl = new URL('../catchup-transaction.js', import.meta.url).href;
const longtermRuntimeUrl = new URL('../multi-owner-longterm-runtime.js', import.meta.url).href;
const sessionRuntimeUrl = new URL('../session.js', import.meta.url).href;
const compactionRuntimeUrl = new URL('../compaction.js', import.meta.url).href;
const memoryTransportUrl = new URL('../generate.js', import.meta.url).href;
const embeddingTransportUrl = new URL('../embeddings.js', import.meta.url).href;
const scenesRuntimeUrl = new URL('../scenes.js', import.meta.url).href;
const registryRuntimeUrl = new URL('../graph-migration.js', import.meta.url).href;
const loggingUrl = new URL('../logging.js', import.meta.url).href;
const stub = (source) => ({ shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` });

test('the first diagnostic save contains the recorded exit and exports its original failure', async () => {
  let saved;
  const failure = Object.assign(new Error('scripted receipt write failure'), {
    code: 'SME_RECEIPT_WRITE_FAILED',
  });
  await finalizeMemorizeController({
    primary_error: failure,
    record_exit: ({ primary_failure: primary }) => ({
      controller_invocation_id: 'first-chunk',
      reason_code: primary.code,
      bounded_message: primary.bounded_message,
      failure_stage: 'action_receipt',
    }),
    persist_diagnostics: ({ exit }) => {
      saved = JSON.stringify({ status: 'incomplete', controller_exit: exit });
    },
  });
  const completedRun = JSON.parse(saved);
  for (const current of [{}, { invalid_section: Infinity }]) {
    const report = selectDiagnosticsProjection({ completedRun, current });
    assert.equal(report.root_error.code, failure.code);
    assert.equal(report.root_error.message, failure.message);
    assert.equal(report.root_error.failure_stage, 'action_receipt');
  }
});

test('finalization publishes the settled Resume decision over the provisional exit without replacing the failure', async () => {
  for (const blocked of [true, false]) {
    const logical_run_id = 'finalized-resume-decision';
    const ledger = createMemorizeExecutionAggregate(logical_run_id);
    const checkpoint = { status: 'awaiting_manual_resume', next_source_offset: 40,
      run_manifest: { logical_run_id, obligation_ledger: ledger, source_window: { message_count: 60 } } };
    const obligation = { logical_run_id,
      obligation_id: 'session-40-59', tier: 'session', source_range: { start: 40, end: 59 },
      source_fingerprint: 'session-range-fingerprint' };
    assert.equal(applyMemorizeLifecycleEvent(ledger, obligation, {
      type: 'obligation_registered',
    }).applied, true);
    assert.equal(applyMemorizeLifecycleEvent(ledger, obligation, {
      type: 'recovery_required', exact_reason_code: 'truncated_json',
      next_eligible_action: 'dispatch_provider_request',
    }).applied, true);
    if (blocked) {
      const snapshot = snapshotMemorizeResumeProgress({ checkpoint, ledger });
      checkpoint.resume_progress = deriveMemorizeResumeProgress(snapshot, snapshot);
    }
    const runtime = createMemorizeControllerRuntime({ logical_run_id, checkpoint });
    const failure = Object.assign(new Error('Original controller failure'), { code: 'SME_TEST_FAILURE' });
    captureMemorizePrimaryFailure(runtime, failure);
    const record_exit = (value) =>
      recordMemorizeControllerExit(ledger, buildMemorizeControllerExit(runtime, value));
    record_exit({ reason_code: 'original_failure', classification: 'transaction_commit_failure',
      resumable: true, next_eligible_action: 'dispatch_provider_request' });
    let saved;
    const result = await finalizeMemorizeController({ checkpoint, record_exit,
      classification: 'awaiting_actionable_recovery',
      persist_diagnostics: (value) => { saved = structuredClone(value); } });
    assert.equal(saved.authority.resume_eligible, !blocked);
    const presentation = selectRecoveryPresentation({ checkpoint,
      manifest: checkpoint.run_manifest, recovery: { authoritative_recovery: saved.authority },
      resumeEligibility: selectMemorizeResumePreflight(saved.authority, {
        finalization: { shortterm_failure_state: {} },
        evaluateShortTerm: () => assert.fail('exact Session recovery must bypass finalization preflight'),
      }),
    });
    assert.equal(presentation.disabled, blocked);
    assert.equal(presentation.label, blocked ? 'Recovery Change Required' : 'Resume Incomplete Run');
    assert.equal(checkpoint.status, blocked ? 'blocked_reconciliation_required' : 'awaiting_manual_resume');
    assert.deepEqual(result.exit, saved.exit);
    assert.equal(ledger.controller_exits.length, 1);
    for (const exit of [saved.exit, runtime.controller_exit, ledger.controller_exits[0]]) {
      assert.equal(exit.resumable, !blocked);
      assert.equal(exit.next_eligible_action, blocked ? null : 'dispatch_provider_request');
      assert.equal(exit.resume_blocker_code, blocked ? 'resume_no_progress_same_action' : null);
      assert.equal(exit.reason_code, 'original_failure');
      assert.equal(exit.classification, 'transaction_commit_failure');
      assert.equal(exit.bounded_message, failure.message);
    }
  }
});
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === memoryTransportUrl || context.parentURL === embeddingTransportUrl) {
      if (specifier === '../../../../script.js') return stub(
        `export const generateRaw = options => globalThis.smeTestBoundedHostCall('raw', options);
         export const generateQuietPrompt = options => globalThis.smeTestBoundedHostCall('quiet', options);
         export const getMaxContextSize = () => 64000, getRequestHeaders = () => ({'X-CSRF-Token':'test-token'}), saveSettingsDebounced = () => {};`);
      if (specifier === '../../../extensions.js') return stub(
        `export const extension_settings = globalThis.smeTestBoundedTransportSettings ?? {};
         export const getContext = () => globalThis.smeTestBoundedHostCall('context');`);
      if (specifier === '../../../../scripts/reasoning.js') return stub(
        'export const reasoning_templates = [], parseReasoningFromString = () => null;');
      if (specifier === '../../shared.js') return stub(
        `export const isWebLlmSupported = () => true;
         export const generateWebLlmChatPrompt = (messages, options) => globalThis.smeTestBoundedHostCall('webllm', { messages, options });
         export const ConnectionManagerRequestService = {};`);
    }
    if (context.parentURL === scenesRuntimeUrl) {
      if (specifier === '../../../../script.js') return stub(
        'export const setExtensionPrompt = () => {}, extension_prompt_types = {}, extension_prompt_roles = {};');
      if (specifier === '../../../extensions.js') return stub(
        'export const extension_settings = {}, getContext = () => globalThis.smeTestExtractionContext;');
      if (specifier === './generate.js') return stub(
        'export const generateMemoryExtract = (...args) => globalThis.smeTestSceneProvider(...args);');
      if (specifier === './embeddings.js') return stub(
        'export const getEmbeddingBatch = async () => new Map(), cosineSimilarity = () => 0;');
      if (specifier === './logging.js') return stub('export const smLog = () => {};');
      if (specifier === './unified-inject.js') return stub('export const invalidateUnifiedCache = () => {};');
      if (specifier === './prompt-config.js') return stub('export const applyPromptOverride = prompt => prompt, PROMPT_TASKS = {};');
      if (specifier === './macros.js') return stub('export const MACRO_NAMES = {}, setMacroContent = () => {}, isMacroActive = () => false;');
    }
    if (context.parentURL === compactionRuntimeUrl) {
      if (specifier === '../../../../script.js') return stub(
        'export const getMaxContextSize = () => 8192, setExtensionPrompt = () => {}, extension_prompt_types = {}, extension_prompt_roles = {};');
      if (specifier === '../../../extensions.js') return stub(
        `export const extension_settings = {${JSON.stringify(MODULE_NAME)}: {compaction_response_length:500}};
         export const getContext = () => globalThis.smeTestExtractionContext;`);
      if (specifier === '../../../tokenizers.js') return stub('export const getTokenCountAsync = () => 1;');
      if (specifier === './generate.js') return stub(
        `export const generateMemorySummarize = (...args) => globalThis.smeTestCompactionProvider(...args);
         export const getMemoryInputBudget = () => globalThis.smeTestCompactionBudget;
         export const memory_sources = {main:'main',connection_profile:'connection_profile'};
         export const getMemorySource = () => 'main';`);
      if (specifier === './longterm.js') return stub('export const loadCharacterMemories = () => [];');
      if (specifier === './unified-inject.js') return stub('export const invalidateUnifiedCache = () => {};');
      if (specifier === './prompt-config.js') return stub('export const applyPromptOverride = prompt => prompt, PROMPT_TASKS = {};');
      if (specifier === './macros.js') return stub('export const MACRO_NAMES = {}, setMacroContent = () => {}, isMacroActive = () => false;');
    }
    if ([registryRuntimeUrl, loggingUrl, longtermRuntimeUrl, sessionRuntimeUrl].includes(context.parentURL)
      && specifier === '../../../extensions.js') return stub(
      `export const extension_settings = {${JSON.stringify(MODULE_NAME)}: {session_enabled:true}};
       export const getContext = () => globalThis.smeTestExtractionContext;`);
    if (context.parentURL === registryRuntimeUrl && specifier === '../../../../script.js')
      return stub('export const saveSettingsDebounced = () => {};');
    if ([longtermRuntimeUrl, sessionRuntimeUrl].includes(context.parentURL)) {
      if (specifier === './generate.js') return stub(
        `export const generateMemoryExtract = (...args) => globalThis.smeTestSessionProvider(...args);
         export const getMemoryProviderCapabilities = () => globalThis.smeTestProviderCapabilities ?? {};
         export const getMemoryRequestBudget = () => ({
           configuredContextLimit: 8192, effectiveContextLimit: 8192,
           reservedOutputTokens: 600, safetyMargin: 128, protocolOverhead: 128,
           runtimeContextLookup: {status:'miss'},
         });`);
      if (specifier === './longterm.js') return stub(
        `export const createLongtermOwnerPersistenceExecutor = () => { throw new Error('Unexpected record write'); };
         export const prepareLongtermOwnerPersistencePlan = createLongtermOwnerPersistenceExecutor;
         export const loadCharacterMemories = createLongtermOwnerPersistenceExecutor;
         export const formatMemoriesForPrompt = createLongtermOwnerPersistenceExecutor;`);
    }
    if (context.parentURL === sessionRuntimeUrl) {
      if (specifier === '../../../../script.js') return stub(
        `export const getCurrentChatId = () => globalThis.smeTestExtractionContext.chatId;
         export const setExtensionPrompt = () => {};
         export const extension_prompt_types = {}, extension_prompt_roles = {};`);
      if (specifier === './prompt-config.js') return stub(
        'export const applyPromptOverride = prompt => prompt, PROMPT_TASKS = {};');
      if (specifier === './macros.js') return stub('export const MACRO_NAMES = {}, setMacroContent = () => {}, isMacroActive = () => false;');
      if (specifier === './logging.js') return stub('export const smLog = () => {};');
      if (specifier === './unified-inject.js') return stub('export const invalidateUnifiedCache = () => {};');
      if (specifier === './embeddings.js') return stub(
        `export const batchVerify = async (records, existing) => {
           if (globalThis.smeTestSessionVerifierError) throw globalThis.smeTestSessionVerifierError;
           const passed = records.filter(record => !globalThis.smeTestRejectExistingSessionDuplicate
             || !existing.some(prior => prior.content === record.content));
           return { passed: new Set(passed.map(record => record.content.toLowerCase().trim())),
             superseded: new Map(), confirmed: new Set() };
         };
         export const getHardwareProfile = () => 'a';
         export const getEmbeddingBatch = async () => new Map();
         export const cosineSimilarity = () => 0;`);
    }
    if (context.parentURL === transactionUrl + '?host120') {
      if (specifier === '../../../../script.js') return stub(`
        export const getRequestHeaders = () => ({}), saveSettingsDebounced = () => globalThis.smeHost120.settingsWrites++;
        export const this_chid = 0, characters = [{ name: 'Test', avatar: 'test.png', chat: 'chat' }];
        export const getCurrentChatId = () => globalThis.smeHost120.chatId;
        export const watchChatLoads = () => { const epoch = globalThis.smeHost120.epoch;
          return () => globalThis.smeHost120.epoch !== epoch; };`);
      if (specifier === '../../../../scripts/request-compression.js') return stub(`
        export const compressRequest = async (request) => ({ ...request, body: new TextEncoder().encode(request.body) });`);
      if (specifier === '../../../extensions.js') return stub(`export const extension_settings = { "${MODULE_NAME}": {} };`);
    }
    if (context.parentURL === transactionUrl) {
      if (specifier === '../../../../script.js') {
        return { shortCircuit: true, url: 'data:text/javascript,export const getRequestHeaders = () => ({}), saveSettingsDebounced = () => {}, saveChat = () => globalThis.smeTestSaveChat()' };
      }
      if (specifier === '../../../extensions.js') {
        const settings = JSON.stringify({ [MODULE_NAME]: {} });
        return { shortCircuit: true, url: `data:text/javascript,export const extension_settings = ${encodeURIComponent(settings)}` };
      }
    }
    return nextResolve(specifier, context);
  },
});
const {
  beginCatchUpTransaction, commitCatchUpTransaction, createCatchUpTransactionLease,
  getActiveCatchUpTransactionSnapshot, mutateAndCheckpointCatchUpTransaction,
  rollbackCatchUpTransaction, saveChatMetadata,
} = await import(transactionUrl);
const { extractAndStoreMultiOwnerMemories } = await import(longtermRuntimeUrl);
const { verifyProviderAccess } = await import('../provider-access-recovery.js');
const { extractSessionMemories } = await import(sessionRuntimeUrl);
const { runCompaction } = await import(compactionRuntimeUrl);
const { detectSceneBreakAIBatch } = await import(scenesRuntimeUrl);
const { saveCharacterEntityRegistry, loadCharacterEntityRegistry } = await import(registryRuntimeUrl);
const testWindow = { fetch: (...args) => globalThis.smeHost120.fetch(...args) };
globalThis.window = testWindow;
const host120 = await import(transactionUrl + '?host120');
delete globalThis.window;
const boundedTransportSettings = { source: 'main', provider_request_delay_ms: 0 };
globalThis.smeTestBoundedTransportSettings = { [MODULE_NAME]: boundedTransportSettings };
const { generateMemorySummarize, generateMemoryExtract, retryTransientMemoryOperation,
  pauseCurrentMemoryGeneration, getMemoryInputBudget, probeMemoryProviderAccess,
  onMemoryRequestProgress } = await import(memoryTransportUrl);
const { getEmbeddingBatch, clearEmbeddingCache } = await import(embeddingTransportUrl);

test('server connections keep localhost off the browser and stream live progress via SillyTavern', async () => {
  const originalFetch = globalThis.fetch;
  const original = { ...boundedTransportSettings };
  const progress = [];
  const unsubscribe = onMemoryRequestProgress(event => progress.push(event));
  const requests = [];
  try {
    Object.assign(boundedTransportSettings, { source: 'openai_compatible',
      openai_compat_url: 'http://127.0.0.1:1234/v1', openai_compat_model: 'test',
      openai_compat_direct_streaming: true, openai_compat_server_proxy: true });
    globalThis.fetch = async (url, options) => {
      requests.push(url);
      assert.equal(url, '/api/backends/chat-completions/generate');
      assert.equal(options.headers['X-CSRF-Token'], 'test-token');
      const body = JSON.parse(options.body);
      assert.equal(body.custom_url, 'http://127.0.0.1:1234/v1');
      assert.equal(body.stream, true);
      if (requests.length === 2) return Response.json({ choices: [{ message: { content: 'ordinary reply' } }] });
      if (requests.length === 3) return new Response('data: [DONE]\n\n');
      const parts = ['data: {"choices":[{"delta":{"content":"Hello ', 'there"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"world"}}]}\n\ndata: [DONE]\n\n'];
      return new Response(new ReadableStream({ pull(controller) {
        if (parts.length) controller.enqueue(new TextEncoder().encode(parts.shift()));
        else controller.close();
      } }));
    };
    const diagnostics = [];
    assert.equal(await generateMemoryExtract('test', { onRequestDiagnostic: d => diagnostics.push(d) }), 'Hello thereworld');
    assert.equal(diagnostics.at(-1).endpoint_category, 'sillytavern-proxy-stream');
    assert.ok(progress.some(e => e.event === 'progress' && e.streaming && e.generated_output_tokens > 0));
    assert.equal(progress.at(-1).event, 'completed');
    assert.equal(await generateMemoryExtract('test'), 'ordinary reply');
    assert.equal(await generateMemoryExtract('test'), '');
    assert.equal(requests.length, 3, 'empty server streams must not cause another transmission');
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(boundedTransportSettings)) delete boundedTransportSettings[key];
    Object.assign(boundedTransportSettings, original);
  }
});

test('server embeddings use fixed same-origin endpoints, not browser URLs or keys', async () => {
  const originalFetch = globalThis.fetch;
  const original = { ...boundedTransportSettings };
  try {
    Object.assign(boundedTransportSettings, { embedding_enabled: true, embedding_server_proxy: true,
      embedding_url: 'http://127.0.0.1:1234', embedding_api_key: 'private', embedding_model: 'test' });
    for (const source of ['openai_compatible', 'ollama']) {
      boundedTransportSettings.embedding_source = source;
      clearEmbeddingCache();
      const openai = source === 'openai_compatible';
      let calls = 0;
      globalThis.fetch = async (url, options) => {
        calls++;
        assert.equal(url, openai ? '/sme-embeddings/v1/embeddings' : '/sme-embeddings/api/embed');
        assert.equal(options.headers['X-SME-Embedding'], '1');
        assert.equal(options.headers.Authorization, undefined);
        assert.deepEqual(JSON.parse(options.body).input, ['first', 'second']);
        return Response.json(openai ? { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }
          : { embeddings: [[1], [2]] });
      };
      const vectors = await getEmbeddingBatch(['first', 'second']);
      assert.deepEqual([...vectors.values()], [[1], [2]]);
      assert.deepEqual(await getEmbeddingBatch(['first', 'second']), vectors);
      assert.equal(calls, 1);
    }
  } finally {
    clearEmbeddingCache();
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(boundedTransportSettings)) delete boundedTransportSettings[key];
    Object.assign(boundedTransportSettings, original);
  }
});

test('access probe sends only a short test prompt and does not retry or accept a stale response', async () => {
  const previous = boundedTransportSettings.openai_compat_key;
  let calls = 0;
  try {
    globalThis.smeTestBoundedHostCall = (type, options) => {
      if (type !== 'raw') return { chatMetadata: {} };
      calls++;
      assert.equal(options.prompt, 'Reply with OK only.');
      assert.equal(options.responseLength, 16);
      if (calls === 1) throw Object.assign(new Error('unavailable'), { status: 503 });
      if (calls === 2) return '';
      if (calls === 3) boundedTransportSettings.openai_compat_key = 'changed';
      return 'OK';
    };
    await assert.rejects(probeMemoryProviderAccess());
    assert.equal(calls, 1);
    assert.equal(await probeMemoryProviderAccess(), false);
    assert.equal(await probeMemoryProviderAccess(), false);
    assert.equal(await probeMemoryProviderAccess(), true);
    assert.equal(calls, 4);
  } finally {
    boundedTransportSettings.openai_compat_key = previous;
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('HTTPS denial records the actual OpenAI-compatible route without retry or proxy fallback', async () => {
  const originalFetch = globalThis.fetch;
  const originalSettings = { ...boundedTransportSettings };
  globalThis.smeTestBoundedHostCall = () => ({ chatMetadata: {} });
  try {
    for (const direct of [true, false]) {
      const requests = [];
      Object.assign(boundedTransportSettings, { source: 'openai_compatible',
        openai_compat_url: 'https://gateway.example/v1', openai_compat_direct_streaming: direct });
      globalThis.fetch = async (url) => {
        requests.push(url);
        return new Response('private denial', { status: 403 });
      };
      await assert.rejects(generateMemoryExtract('Test excerpt.'), (error) => {
        assert.equal(error.status, 403, error.stack);
        assert.equal(error.sme_request_diagnostics.endpoint_category, direct ? 'direct-nonstream' : 'sillytavern-proxy');
        return true;
      });
      assert.deepEqual(requests, [direct ? 'https://gateway.example/v1/chat/completions'
        : '/api/backends/chat-completions/generate']);
    }
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.smeTestBoundedHostCall;
    delete boundedTransportSettings.openai_compat_url;
    delete boundedTransportSettings.openai_compat_direct_streaming;
    Object.assign(boundedTransportSettings, originalSettings);
  }
});

test('HTTP refusals inside generic provider wrappers do not enter transport backoff', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    let calls = 0;
    const error = new Error('API request failed', { cause: new Error('wrapped', {
      cause: { response: { status } },
    }) });
    await assert.rejects(retryTransientMemoryOperation(async () => {
      calls++;
      throw error;
    }), (caught) => caught === error);
    assert.equal(calls, 1);
  }
});
// Keep the host loader registered until the lazy compression import completes.
test.after(() => hooks.deregister());
delete globalThis.smeTestBoundedTransportSettings;

test('ST 1.20 checkpoints require acknowledgement and cannot cross a chat reload', async () => {
  const state = globalThis.smeHost120 = { chatId: 'chat', epoch: 0, settingsWrites: 0 };
  const originalFetch = globalThis.fetch;
  globalThis.window = testWindow;
  globalThis.fetch = testWindow.fetch;
  try {
    for (const group of [true, false]) {
      for (const outcome of ['ok', 'unacknowledged', 'reloaded']) {
        const runId = `save-${group}-${outcome}`;
        const context = { chatId: 'chat', characterId: 0, groupId: group ? 'group' : null,
          groups: [{ id: 'group', chat_id: 'chat' }], chat: [],
          chatMetadata: { [META_KEY]: { offset: 0 } } };
        const tx = host120.beginCatchUpTransaction(context, { logical_run_id: runId });
        let writes = 0;
        state.fetch = async (url, request) => {
          writes++;
          assert.equal(url, group ? '/api/chats/group/save' : '/api/chats/save');
          assert.ok(request.body instanceof Uint8Array);
          const payload = JSON.parse(new TextDecoder().decode(request.body));
          assert.equal(payload.force, false);
          assert.equal(payload.new_chat, false);
          assert.equal(payload.id ?? payload.file_name, 'chat');
          if (outcome === 'reloaded') state.epoch++;
          return Response.json({ ok: outcome !== 'unacknowledged' });
        };
        try {
          const result = host120.mutateAndCheckpointCatchUpTransaction(tx,
            host120.createCatchUpTransactionLease(tx), async () => {
              context.chatMetadata[META_KEY].offset = 10;
              await host120.saveChatMetadata(context);
            });
          if (outcome === 'ok') {
            await result;
            assert.equal(tx.durableCheckpointCount, 1);
          } else {
            await assert.rejects(result, { code: outcome === 'reloaded'
              ? 'SME_CHAT_SAVE_CONTEXT_CHANGED' : 'SME_CHAT_SAVE_NOT_ACKNOWLEDGED' });
            assert.equal(tx.durableCheckpointCount, 0);
            assert.equal(context.chatMetadata[META_KEY].offset, 0);
          }
          assert.equal(writes, 1);
          assert.equal(getMemorizeTiming(runId).totals.chat_save.count, 1);
          assert.equal(getMemorizeTiming(runId).totals.chat_save_http.count, 1);
          assert.equal(getMemorizeTiming(runId).totals.chat_save_queue_wait.count, 1);
          assert.equal(state.settingsWrites, 0);
        } finally { host120.rollbackCatchUpTransaction(tx); }
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.window;
    delete globalThis.smeHost120;
  }
});

test('late provider waits retain source, task and lifecycle evidence after ordinary timing history rolls over', async (t) => {
  const tx = beginCatchUpTransaction({ chatMetadata: { [META_KEY]: {} } }, {
    logical_run_id: 'late-timer', source_range: { start: 1833, end: 1844 },
  });
  const doc = new EventTarget();
  doc.visibilityState = 'hidden';
  const originalDocument = globalThis.document;
  globalThis.document = doc;
  const start = Math.ceil(performance.now());
  let elapsed = 0;
  t.mock.method(performance, 'now', () => start + elapsed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.smeTestBoundedHostCall = () => 'private reply';
  try {
    await generateMemoryExtract('private prompt');
    boundedTransportSettings.provider_request_delay_ms = 2000;
    const next = generateMemoryExtract('private trigger', { task: 'session-triggers' });
    elapsed = 1000;
    doc.dispatchEvent(new Event('freeze'));
    elapsed = 1072000;
    doc.dispatchEvent(new Event('resume'));
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    t.mock.timers.tick(2000);
    await next;
    boundedTransportSettings.provider_request_delay_ms = 0;
    for (let i = 0; i < 25; i++) await generateMemoryExtract('more work');
    const timing = getMemorizeTiming('late-timer');
    assert.equal(timing.recent.some((item) => item.category === 'provider_delay'), false);
    assert.equal(timing.long_wait_count, 1);
    const [wait] = timing.long_waits;
    assert.equal(wait.task, 'session-triggers');
    assert.deepEqual(wait.source_range, { start: 1833, end: 1844 });
    assert.deepEqual([wait.scheduled_ms, wait.actual_ms, wait.overrun_ms], [2000, 1072000, 1070000]);
    assert.deepEqual([wait.visibility_start, wait.visibility_end], ['hidden', 'visible']);
    assert.deepEqual(wait.lifecycle_events.map((event) => event.type), ['freeze', 'resume', 'visibilitychange']);
    assert.equal(wait.other_completions, 0);
    assert.equal(wait.deadline_extension_ms, 0);
    const compact = selectDiagnosticsProjection({ current: {
      catch_up_recovery: { available: true }, memorize_timing: timing,
    } });
    assert.deepEqual(compact.memorize_timing.long_waits, timing.long_waits);
    assert.doesNotMatch(JSON.stringify(compact.memorize_timing), /private/);
    wait.lifecycle_events.length = 0;
    assert.equal(getMemorizeTiming('late-timer').long_waits[0].lifecycle_events.length, 3);
  } finally {
    boundedTransportSettings.provider_request_delay_ms = 0;
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('another provider completion extends a pacing deadline without a late timer', async (t) => {
  const tx = beginCatchUpTransaction({ chatMetadata: { [META_KEY]: {} } }, { logical_run_id: 'extended' });
  const start = Math.ceil(performance.now());
  let elapsed = 0;
  t.mock.method(performance, 'now', () => start + elapsed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  globalThis.smeTestBoundedHostCall = () => ++calls === 1 ? gate : 'OK';
  const advance = async (ms) => {
    elapsed += ms;
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    boundedTransportSettings.provider_max_concurrency = 2;
    const first = generateMemoryExtract('first');
    await generateMemoryExtract('second');
    boundedTransportSettings.provider_request_delay_ms = 10000;
    const third = generateMemoryExtract('third', { task: 'session-triggers' });
    await advance(6000);
    release('OK');
    await first;
    await advance(4000);
    assert.equal(calls, 2);
    await advance(6000);
    await third;
    const [wait] = getMemorizeTiming('extended').long_waits;
    assert.deepEqual([wait.scheduled_ms, wait.actual_ms, wait.deadline_extension_ms], [10000, 16000, 6000]);
    assert.equal(wait.other_completions, 1);
    assert.equal(wait.timer_count, 2);
    assert.equal(wait.source_range, null);
  } finally {
    release('OK');
    delete boundedTransportSettings.provider_max_concurrency;
    boundedTransportSettings.provider_request_delay_ms = 0;
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('provider pacing overlaps local work, honors zero, and is interruptible without dispatch', async (t) => {
  const context = { chatId: 'paced', chatMetadata: { [META_KEY]: {} } };
  const tx = beginCatchUpTransaction(context, { logical_run_id: 'paced' });
  const dispatches = [];
  const start = Math.ceil(performance.now());
  let elapsed = 0;
  t.mock.method(performance, 'now', () => start + elapsed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const advance = async (ms) => {
    elapsed += ms;
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  globalThis.smeTestBoundedHostCall = () => { dispatches.push(elapsed); return 'Answer'; };
  let resume;
  try {
    await generateMemoryExtract('First', { task: 'session-extraction' });
    boundedTransportSettings.provider_request_delay_ms = 2000;
    await advance(1500);
    const second = generateMemoryExtract('Second', { task: 'longterm-multi-owner' });
    await advance(499);
    assert.deepEqual(dispatches, [0]);
    await advance(1);
    assert.equal(await second, 'Answer');
    await retryTransientMemoryOperation(() => 'local checkpoint');
    await advance(3000);
    assert.equal(await generateMemoryExtract('Third'), 'Answer');
    assert.deepEqual(dispatches, [0, 2000, 5000]);
    const waiting = generateMemoryExtract('Must not run');
    resume = pauseCurrentMemoryGeneration();
    await assert.rejects(waiting, { code: MEMORY_REQUEST_PAUSED });
    resume();
    resume = null;
    await advance(1);
    boundedTransportSettings.provider_request_delay_ms = 0;
    await generateMemoryExtract('No delay');
    assert.deepEqual(dispatches, [0, 2000, 5000, 5001]);
    const timing = getMemorizeTiming('paced');
    assert.equal(timing.tasks['longterm-multi-owner'].provider_delay.total_ms, 500);
    assert.equal(timing.long_wait_count, 0);
    assert.equal(timing.totals.provider_operation.count, 4);
  } finally {
    resume?.();
    boundedTransportSettings.provider_request_delay_ms = 0;
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('Long-Term verification batches use the real provider, target only unresolved IDs and preserve local decisions', async () => {
  const tx = beginCatchUpTransaction({ chatMetadata: { [META_KEY]: {} } }, { logical_run_id: 'verification' });
  const pairs = Array.from({ length: 10 }, (_, i) => ({
    candText: `candidate-${i}`, candObj: { content: `Candidate ${i}` },
    existingId: `old-${i}`, existingContent: `Existing ${i}`,
  }));
  const superseded = new Map([['candidate-9', 'pattern-match']]);
  const prompts = [];
  globalThis.smeTestBoundedHostCall = (kind, options) => {
    if (kind === 'context') return { chatMetadata: {} };
    prompts.push(options.prompt);
    if (prompts.length === 1) return '8: UPDATE\n2: UPDATE\n2: INDEPENDENT\n1: INDEPENDENT\n3: UPDATE\n4: INDEPENDENT\n5: INDEPENDENT\n6: INDEPENDENT';
    return options.prompt.includes('Candidate 1') ? 'UPDATE' : 'INDEPENDENT';
  };
  try {
    await confirmUncertainSupersessions(pairs, superseded, {
      generate: generateMemoryExtract, inputBudget: getMemoryInputBudget,
    });
    assert.equal(prompts.length, 4);
    assert.match(prompts[1], /Candidate 1/);
    assert.match(prompts[2], /Candidate 6/);
    assert.match(prompts[3], /Candidate 8/);
    assert.ok(prompts.every((prompt) => !prompt.includes('Candidate 9')));
    assert.deepEqual([...superseded.entries()], [['candidate-9', 'pattern-match'],
      ['candidate-1', 'old-1'], ['candidate-2', 'old-2'], ['candidate-7', 'old-7']]);
    const timing = getMemorizeTiming('verification');
    assert.equal(timing.tasks['longterm-supersession-verification'].provider_operation.count, 4);
    assert.doesNotMatch(JSON.stringify(timing), /Candidate|Existing/);
  } finally {
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('verification respects context limits and never fans out a failed or paused request', async () => {
  const pairs = ['A', 'B'].map((name) => ({
    candText: name, candObj: { content: name }, existingId: name, existingContent: name,
  }));
  const decisions = new Map();
  const calls = [];
  await confirmUncertainSupersessions(pairs, decisions, {
    inputBudget: (output) => output > 20 ? 0 : 500,
    generate: async (prompt) => { calls.push(prompt); return 'UPDATE or INDEPENDENT'; },
  });
  assert.equal(calls.length, 2);
  assert.equal(decisions.size, 0);
  for (const code of ['offline', MEMORY_REQUEST_PAUSED, 'refused']) {
    calls.length = 0;
    const result = confirmUncertainSupersessions(pairs, decisions, {
      inputBudget: () => 500,
      generate: async () => {
        calls.push(1);
        throw Object.assign(new Error('failed'), { code, status: code === 'refused' ? 403 : null });
      },
    });
    if (code === MEMORY_REQUEST_PAUSED) await assert.rejects(result, { code });
    else if (code === 'refused') await assert.rejects(result, { sme_reason_code: 'provider_http_403' });
    else await result;
    assert.equal(calls.length, 1);
    assert.equal(decisions.size, 0);
  }
});

test('transient provider backoff and the minimum wait run concurrently, not in sequence', async (t) => {
  const context = { chatMetadata: { [META_KEY]: {} } };
  const tx = beginCatchUpTransaction(context, { logical_run_id: 'backoff' });
  const start = Math.ceil(performance.now());
  let elapsed = 0;
  t.mock.method(performance, 'now', () => start + elapsed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  globalThis.smeTestBoundedHostCall = () => {
    calls.push(elapsed);
    if (calls.length === 1) throw Object.assign(new Error('busy'), { status: 503 });
    return 'OK';
  };
  try {
    const response = generateMemoryExtract('Test', { task: 'session-extraction' });
    await new Promise((resolve) => setImmediate(resolve));
    boundedTransportSettings.provider_request_delay_ms = 2000;
    elapsed = 9999;
    t.mock.timers.tick(elapsed);
    assert.deepEqual(calls, [0]);
    elapsed++;
    t.mock.timers.tick(1);
    assert.equal(await response, 'OK');
    assert.deepEqual(calls, [0, 10000]);
    const task = getMemorizeTiming('backoff').tasks['session-extraction'];
    assert.equal(task.provider_retry_backoff.total_ms, 10000);
    assert.equal(task.provider_operation.count, 2);
    assert.equal(task.provider_delay, undefined);
  } finally {
    boundedTransportSettings.provider_request_delay_ms = 0;
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('live export isolates the resumed controller and does not treat a saved heartbeat as live after reload', () => {
  const run = 'live-resume';
  const ledger = createMemorizeExecutionAggregate(run);
  const checkpoint = { run_id: run, status: 'in_progress', next_source_offset: 40,
    run_manifest: { ...ensureCatchUpRunManifest({ run_id: run }, { message_count: 100 }), obligation_ledger: ledger },
    transaction_lifecycle: { state: 'active', transaction_id: 'tx' } };
  const metadata = { catch_up_checkpoint: checkpoint, live_memory_health: { provider_attempt_audit: {
    recent_attempts: [{ attempt_id: 'a', controller_instance_id: 'new', terminal_outcome: 'running' }],
  } } };
  const tx = { state: 'active', transaction_id: 'tx', owner: {
    logical_run_id: run, controller_instance_id: 'new', page_instance_id: 'page',
  } };
  updateMemorizeControllerHeartbeat(checkpoint, { invocation_id: 'new', page_instance_id: 'page',
    active_transaction: tx }, { await_point: 'provider_request', active_provider_attempt_id: 'a' });
  const recovery = projectCatchUpRecoveryDiagnostics({ metadata, transactionState: tx });
  assert.equal(recovery.authoritative_recovery.state, 'actively_running');
  assert.equal(recovery.authoritative_recovery.transaction_repair_required, false);
  assert.deepEqual(recovery.authoritative_recovery.orphaned_provider_attempt_ids, []);
  const previous = { status: 'blocked', controller_exit: { reason_code: 'old_budget_error' },
    root_error: { code: 'old_budget_error' } };
  const report = selectDiagnosticsProjection({ completedRun: previous, current: {
    catch_up_recovery: recovery, controller_heartbeat: checkpoint.controller_heartbeat,
    controller_exit: previous.controller_exit,
  } });
  assert.equal(report.status, 'in_progress');
  assert.equal(report.root_error, null);
  assert.equal(report.previous_attempt.reason_code, 'old_budget_error');
  assert.equal(report.committed_coverage.safely_committed_offset, 40);
  assert.equal(report.resume.eligible, false);
  assert.equal(previous.status, 'blocked');
  for (const transactionState of [null, { ...tx, owner: { ...tx.owner, page_instance_id: 'wrong' } }]) {
    const stale = projectCatchUpRecoveryDiagnostics({ metadata, transactionState });
    assert.equal(stale.authoritative_recovery.transaction_repair_required, true);
    assert.deepEqual(stale.authoritative_recovery.orphaned_provider_attempt_ids, ['a']);
  }
});

test('live diagnostics separate provider queue time and local processing without exposing request data', async () => {
  const context = { chatId: 'timing-chat', chatMetadata: { [META_KEY]: {} } };
  const tx = beginCatchUpTransaction(context, { logical_run_id: 'timing-test' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  globalThis.smeTestBoundedHostCall = async () => {
    if (++calls === 1) await gate;
    return 'Private response';
  };
  try {
    const first = generateMemoryExtract('Private first prompt', { task: 'Private task identifier' });
    const second = generateMemoryExtract('Private second prompt');
    const active = getMemorizeTiming('timing-test');
    assert.ok(active.in_progress.some((span) => span.category === 'provider_queue_wait'));
    assert.ok(active.in_progress.some((span) => span.category === 'provider_operation'));
    release();
    await Promise.all([first, second]);
    const timing = getMemorizeTiming('timing-test');
    assert.equal(timing.totals.provider_queue_wait.count, 2);
    assert.equal(timing.totals.provider_operation.count, 2);
    assert.equal(timing.tasks['other-extraction'].provider_operation.count, 2);
    assert.deepEqual(timing.in_progress, []);
    const compact = selectDiagnosticsProjection({ current: {
      catch_up_recovery: { available: true }, memorize_timing: timing,
    } });
    assert.deepEqual(compact.memorize_timing, timing);
    assert.doesNotMatch(JSON.stringify(compact.memorize_timing), /Private|timing-chat/);
    compact.memorize_timing.recent.length = 0;
    assert.ok(getMemorizeTiming('timing-test').recent.length > 0);
    assert.equal(getMemorizeTiming('another-run'), null);
  } finally {
    release();
    rollbackCatchUpTransaction(tx);
    delete globalThis.smeTestBoundedHostCall;
  }
});

test('ST integrity retries preserve the exact payload, keep the queue occupied and return persistent conflicts to ST', async (t) => {
  const state = globalThis.smeHost120 = { chatId: 'chat', epoch: 0 };
  const tick = async (ms) => {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const group = '/api/chats/group/save';
  const single = '/api/chats/save';
  const compressed = { method: 'POST', body: new Uint8Array([31, 139, 8]), headers: { 'Content-Encoding': 'gzip' } };
  const plain = { method: 'POST', body: JSON.stringify({ force: false, chat: [] }) };
  const conflict = () => Response.json({ error: 'integrity' }, { status: 400 });
  const sent = [];
  try {
    state.fetch = async (url, request) => {
      sent.push(request);
      return sent.length === 1 ? conflict() : Response.json({ ok: true });
    };
    const first = testWindow.fetch(group, compressed);
    const next = testWindow.fetch(single, plain);
    await tick(999);
    assert.deepEqual(sent, [compressed]);
    await tick(1);
    assert.equal((await first).ok, true);
    assert.equal((await next).ok, true);
    assert.deepEqual(sent, [compressed, compressed, plain]);
    assert.equal(sent[0], sent[1]);

    sent.length = 0;
    state.fetch = async (_, request) => { sent.push(request); return conflict(); };
    const persistent = testWindow.fetch(single, plain);
    for (const delay of [1000, 2000, 3000]) await tick(delay);
    const final = await persistent;
    assert.equal(final.status, 400);
    assert.deepEqual(await final.json(), { error: 'integrity' });
    assert.deepEqual(sent, [plain, plain, plain, plain]);

    sent.length = 0;
    const changed = testWindow.fetch(group, compressed);
    await tick(1);
    state.epoch++;
    await tick(1000);
    assert.equal((await changed).status, 400);
    assert.equal(sent.length, 1);
    state.fetch = async () => Response.json({ error: 'other' }, { status: 400 });
    assert.deepEqual(await (await testWindow.fetch(single, plain)).json(), { error: 'other' });
  } finally { delete globalThis.smeHost120; }
});

test('an extension checkpoint shares the same four-attempt limit and rolls back on persistent integrity failure', async (t) => {
  const state = globalThis.smeHost120 = { chatId: 'chat', epoch: 0 };
  const originalFetch = globalThis.fetch;
  globalThis.window = testWindow;
  globalThis.fetch = testWindow.fetch;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const context = { chatId: 'chat', characterId: 0, chat: [], chatMetadata: { [META_KEY]: { offset: 0 } } };
  const tx = host120.beginCatchUpTransaction(context, { logical_run_id: 'integrity-retry' });
  const requests = [];
  state.fetch = async (_, request) => {
    requests.push(request);
    return Response.json({ error: 'integrity' }, { status: 400 });
  };
  try {
    context.chatMetadata[META_KEY].offset = 10;
    await host120.saveChatMetadata(context);
    const failure = assert.rejects(host120.commitCatchUpTransaction(tx), { code: 'SME_CHAT_SAVE_HTTP_ERROR' });
    for (const ms of [1000, 2000, 3000]) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(ms);
    }
    await failure;
    assert.equal(requests.length, 4);
    assert.ok(requests.every((item) => item === requests[0]));
    assert.equal(context.chatMetadata[META_KEY].offset, 0);
    assert.equal(getMemorizeTiming('integrity-retry').totals.chat_save_retry_wait.count, 3);
  } finally {
    host120.rollbackCatchUpTransaction(tx);
    globalThis.fetch = originalFetch;
    delete globalThis.window;
    delete globalThis.smeHost120;
  }
});

test('a host save holds the writer slot and a queued checkpoint rechecks chat identity before sending', async () => {
  const originalFetch = globalThis.fetch;
  const state = globalThis.smeHost120 = { chatId: 'chat', epoch: 0 };
  globalThis.window = testWindow;
  globalThis.fetch = testWindow.fetch;
  const context = { chatId: 'chat', characterId: 0, chat: [], chatMetadata: { [META_KEY]: { offset: 0 } } };
  const tx = host120.beginCatchUpTransaction(context, { logical_run_id: 'queued-save' });
  let finishHost;
  let writes = 0;
  state.fetch = () => {
    writes++;
    return new Promise((resolve) => { finishHost = resolve; });
  };
  try {
    const native = fetch('/api/chats/save', { body: 'host' });
    context.chatMetadata[META_KEY].offset = 10;
    await host120.saveChatMetadata(context);
    const saving = host120.commitCatchUpTransaction(tx);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(writes, 1);
    assert.ok(getMemorizeTiming('queued-save').in_progress.some((item) => item.category === 'chat_save_queue_wait'));
    state.epoch++;
    finishHost(Response.json({ ok: true }));
    await native;
    await assert.rejects(saving, { code: 'SME_CHAT_SAVE_CONTEXT_CHANGED' });
    assert.equal(writes, 1);
    assert.equal(context.chatMetadata[META_KEY].offset, 0);
  } finally {
    finishHost?.(Response.json({ ok: true }));
    host120.rollbackCatchUpTransaction(tx);
    globalThis.fetch = originalFetch;
    delete globalThis.window;
    delete globalThis.smeHost120;
  }
});

test('an expired checkpoint cannot overtake a slow host write or dispatch later', async (t) => {
  const originalFetch = globalThis.fetch;
  const state = globalThis.smeHost120 = { chatId: 'chat', epoch: 0 };
  globalThis.window = testWindow;
  globalThis.fetch = testWindow.fetch;
  const context = { chatId: 'chat', characterId: 0, chat: [], chatMetadata: { [META_KEY]: { offset: 0 } } };
  const tx = host120.beginCatchUpTransaction(context, { logical_run_id: 'expired-save' });
  let finishHost;
  let writes = 0;
  state.fetch = () => {
    writes++;
    return new Promise((resolve) => { finishHost = resolve; });
  };
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const host = fetch('/api/chats/save', { body: 'host' });
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1);
    context.chatMetadata[META_KEY].offset = 10;
    await host120.saveChatMetadata(context);
    const saving = host120.commitCatchUpTransaction(tx);
    await new Promise((resolve) => setImmediate(resolve));
    // Both callers time out, but the physical writer remains occupied.
    const hostTimeout = assert.rejects(host, { code: 'SME_CHAT_SAVE_TIMEOUT' });
    t.mock.timers.tick(120000);
    await hostTimeout;
    await assert.rejects(saving, { code: 'SME_CHAT_SAVE_TIMEOUT' });
    assert.equal(context.chatMetadata[META_KEY].offset, 0);
    finishHost(Response.json({ ok: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(writes, 1);
  } finally {
    finishHost?.(Response.json({ ok: true }));
    host120.rollbackCatchUpTransaction(tx);
    globalThis.fetch = originalFetch;
    delete globalThis.window;
    delete globalThis.smeHost120;
  }
});

test('production summary transport preserves an explicitly bounded prompt on Main and WebLLM', async () => {
  const calls = [];
  globalThis.smeTestBoundedHostCall = (kind, options) => {
    assert.notEqual(kind, 'context', 'bounded compaction must not read or append the full chat history');
    calls.push({ kind, options });
    return 'Bounded summary.';
  };
  try {
    const chatMessages = [];
    await generateMemorySummarize('Bounded source excerpt.', { chatMessages, responseLength: 650 });
    assert.deepEqual(calls.shift(), { kind: 'raw', options: {
      prompt: [{ role: 'user', content: 'Bounded source excerpt.' }],
      instructOverride: true, quietToLoud: false, responseLength: 650, trimNames: false,
    } });
    await generateMemorySummarize('Unbounded ordinary summary.');
    assert.equal(calls.shift().kind, 'quiet');
    boundedTransportSettings.source = 'webllm';
    await generateMemorySummarize('Bounded WebLLM excerpt.', { chatMessages, responseLength: 650 });
    assert.deepEqual(calls.shift(), { kind: 'webllm', options: {
      messages: [{ role: 'user', content: 'Bounded WebLLM excerpt.' }], options: { max_tokens: 650 },
    } });
  } finally {
    boundedTransportSettings.source = 'main';
    delete globalThis.smeTestBoundedHostCall;
  }
});

function makeStartupFixture({ transmitted = true, retained = false, backlog = false, leased = false } = {}) {
  const logical_run_id = 'startup-reboot-fixture';
  const ledger = createMemorizeExecutionAggregate(logical_run_id);
  const identity = { logical_run_id, obligation_id: 'longterm-owner-2520-2539',
    tier: 'longterm', owner: '@multi-owner', source_range: { start: 2520, end: 2539 },
    source_fingerprint: 'fnv1a-fixture' };
  const metadata = { active_catchup_run_id: logical_run_id, safely_saved_records: ['preserved-sibling'],
    catch_up_checkpoint: { run_id: logical_run_id,
      status: backlog ? 'in_progress_with_recovery_backlog' : 'in_progress', next_source_offset: 2520,
      controller_heartbeat: { terminal: false, controller_invocation_id: 'previous-page-run',
        page_instance_id: 'previous-page', last_progress_at: 1000, page_owner_lease: leased },
      transaction_lifecycle: { state: 'active', transaction_id: 'previous-write' },
      run_manifest: { ...ensureCatchUpRunManifest({ run_id: logical_run_id }, { message_count: 9434 }),
        obligation_ledger: ledger } } };
  const attempt = beginProviderAttempt(metadata, { ...identity,
    run_id: logical_run_id, logical_obligation_id: identity.obligation_id });
  const event = (type) => assert.equal(applyMemorizeLifecycleEvent(ledger, identity, {
    type, provider_attempt_id: attempt.attempt_id,
  }).applied, true);
  event('obligation_registered');
  event('provider_attempt_registered');
  if (transmitted) {
    markProviderAttemptDispatched(metadata, attempt);
    event('provider_attempt_started');
  }
  if (retained) recordProviderCompletion(metadata, attempt, {
    provider_disposition: 'response_received', response_text: 'retained private provider reply',
  });
  return { metadata, attempt, identity };
}

for (const scenario of ['lost-response', 'registered-only', 'retained-response', 'backlog', 'closed-controller']) {
  test(`startup saves the reboot repair before opening Resume: ${scenario}`, async () => {
    const { metadata, attempt, identity } = makeStartupFixture({
      transmitted: scenario !== 'registered-only', retained: scenario === 'retained-response', backlog: scenario === 'backlog',
    });
    if (scenario === 'closed-controller') {
      metadata.catch_up_checkpoint.controller_heartbeat.terminal = true;
      metadata.catch_up_checkpoint.status = 'awaiting_manual_resume';
    }
    let disk = structuredClone(metadata);
    const context = { chatId: 'startup-recovery-test', chatMetadata: { [META_KEY]: structuredClone(disk) } };
    const saveBefore = globalThis.smeTestSaveChat;
    let writes = 0;
    let failSave = true;
    globalThis.smeTestSaveChat = async () => {
      if (failSave) throw new Error('scripted startup save failure');
      writes++;
      disk = structuredClone(context.chatMetadata[META_KEY]);
    };
    const repair = () => recoverMemorizeStartup({
      load: () => context.chatMetadata[META_KEY], at: 400000,
      persist: async (proposal) => {
        const tx = beginCatchUpTransaction(context, { phase: 'startup_recovery' });
        context.chatMetadata[META_KEY] = proposal;
        await saveChatMetadata(context);
        await commitCatchUpTransaction(tx);
      },
    });
    try {
      await assert.rejects(repair(), /scripted startup save failure/);
      assert.deepEqual(context.chatMetadata[META_KEY], disk);
      assert.equal(evaluateCatchUpResumePreflight(disk.catch_up_checkpoint, disk).eligibility.eligible, false);
      failSave = false;
      assert.equal((await repair()).status, 'repaired');
      assert.equal(writes, 1);
      const { catch_up_checkpoint: checkpoint } = disk;
      assert.equal(checkpoint.next_source_offset, 2520);
      assert.deepEqual(disk.safely_saved_records, ['preserved-sibling']);
      assert.equal(checkpoint.controller_heartbeat.terminal, true);
      assert.equal(checkpoint.transaction_lifecycle.state, 'rolled_back');
      const pending = checkpoint.run_manifest.obligation_ledger.obligations[identity.obligation_id];
      assert.equal(pending.current_state, 'pending_recovery');
      assert.equal((pending.budget_state.transmitted_attempt_ids ?? []).includes(attempt.attempt_id), scenario !== 'registered-only');
      const audit = disk.live_memory_health.provider_attempt_audit;
      assert.equal(audit.recent_attempts[0].transmission_started, scenario !== 'registered-only');
      assert.equal(audit.recent_attempts[0].terminal_outcome, scenario === 'retained-response'
        ? 'response_retained_for_replay' : scenario === 'registered-only'
          ? 'cancelled_before_dispatch' : 'interrupted_completion_unknown');
      const { eligibility, authority } = evaluateCatchUpResumePreflight(checkpoint, disk);
      assert.equal(eligibility.eligible, true, JSON.stringify(authority.resume_blockers));
      assert.equal(eligibility.next_eligible_action, scenario === 'retained-response'
        ? 'apply_journaled_provider_completion' : 'dispatch_provider_request');
      if (scenario === 'retained-response') assert.equal(disk.provider_completion_journal.entries[attempt.attempt_id].response_text,
        'retained private provider reply');
      const presentation = selectRecoveryPresentation({ checkpoint, resumeEligibility: eligibility,
        recovery: { authoritative_recovery: authority }, manifest: checkpoint.run_manifest });
      assert.equal(presentation.disabled, false);
      assert.equal(presentation.auto_resume_eligible, true);
      assert.ok(selectAutomaticMemorizeContinuation({ metadata: disk, runId: checkpoint.run_id }));
      assert.equal(selectAutomaticMemorizeContinuation({ metadata: disk, runId: 'another-run' }), null);
      assert.equal(selectAutomaticMemorizeContinuation({ metadata: disk, runId: checkpoint.run_id, busy: true }), null);
      for (const reason of ['manual_pause_now', 'manual_stop_at_checkpoint']) {
        const stopped = structuredClone(disk);
        stopped.catch_up_checkpoint.run_manifest.terminal_reason_code = reason;
        assert.equal(evaluateCatchUpResumePreflight(stopped.catch_up_checkpoint, stopped).eligibility.eligible, true);
        assert.equal(selectAutomaticMemorizeContinuation({ metadata: stopped, runId: checkpoint.run_id }), null);
      }
      const compact = selectDiagnosticsProjection({ current: {
        catch_up_recovery: projectCatchUpRecoveryDiagnostics({ metadata: disk }),
        startup_recovery: checkpoint.startup_recovery,
      } });
      assert.equal(compact.startup_recovery.next_action, eligibility.next_eligible_action);
      assert.equal(compact.committed_coverage.safely_committed_offset, 2520);
      assert.equal((await repair()).status, 'not_needed');
      assert.equal(writes, 1);
    } finally { globalThis.smeTestSaveChat = saveBefore; }
  });
}

test('startup ownership does not steal live work and checks an expired unleased owner again', async () => {
  const { metadata } = makeStartupFixture({ leased: true });
  const locks = { request: async (_key, options, operation) => {
    assert.equal(options.ifAvailable, true);
    return operation(null);
  } };
  const fromOtherTab = await withMemorizeChatOwnership(locks, 'chat',
    () => assert.fail('repair cannot run while a different tab has the lease'));
  assert.equal(fromOtherTab.status, 'ownership_busy');
  assert.equal(prepareMemorizeStartupRecovery(metadata, { at: 2000, exclusive: true, runtimeBusy: true }).status, 'not_needed');
  assert.equal(prepareMemorizeStartupRecovery(metadata, { at: 2000, exclusive: true }).status, 'repaired');
  assert.deepEqual(prepareMemorizeStartupRecovery(metadata, { at: 2000 }), {
    status: 'waiting_for_stale_owner', wait_ms: 299001,
  });
  assert.equal(prepareMemorizeStartupRecovery(metadata, { at: 302000 }).status, 'repaired');
});

test('saved Resume checkpoints agree across handler preflight, panel, and diagnostics', async () => {
  const messages = Array.from({ length: 738 }, (_, __sme_original_index) => ({ __sme_original_index }));
  const logical_run_id = 'resume-without-source-obligation';
  const missingPlan = 'shortterm_recovery_plan_missing';
  const source = 'continue_source_traversal';
  const finalize = 'continue_finalization';
  const failed = { phase_dispositions: { shortterm_extraction: { disposition: 'failed' } } };
  const started = { active_phase: 'shortterm_extraction' };
  const completed = { ...failed, completed_phases: { shortterm_extraction: { completed_at: 1 } } };
  const marker = { committed_boundary: 700, committed_summary_hash: 'saved-summary' };
  const reconstruct = 'reconstruct_successor_from_committed_boundary';
  const cases = [
    { offset: 0, action: source, staleAudit: true },
    { offset: 20, finalization: failed, action: source },
    { offset: 738, finalization: { active_phase: 'arc_extraction' }, action: finalize },
    { offset: 738, finalization: started, action: finalize },
    { offset: 738, finalization: completed, action: finalize },
    { offset: 738, finalization: failed, blocker: missingPlan, validatePlan: true },
    { offset: 738, finalization: { ...failed, shortterm_post_commit_recovery_marker: marker },
      action: finalize, decision: reconstruct, validatePlan: true },
    { offset: 0, blocker: 'resume_no_progress_same_action', noProgress: true },
    { offset: 20, action: source, locked: true },
  ];
  const oldSave = globalThis.smeTestSaveChat;
  try {
    for (const entry of cases) {
      const manifest = ensureCatchUpRunManifest({ run_id: logical_run_id }, {
        message_count: messages.length, source_end_index: messages.length - 1,
      });
      const ledger = manifest.obligation_ledger;
      const checkpoint = { run_id: logical_run_id, status: 'awaiting_manual_resume',
        next_source_offset: entry.offset, controller_heartbeat: { terminal: true },
        finalization: entry.finalization ?? {},
        run_manifest: manifest };
      if (entry.noProgress) {
        const snapshot = snapshotMemorizeResumeProgress({ checkpoint, ledger });
        checkpoint.resume_progress = deriveMemorizeResumeProgress(snapshot, snapshot);
      }
      const context = { chatId: logical_run_id, chatMetadata: { [META_KEY]: {} } };
      let disk;
      globalThis.smeTestSaveChat = async () => { disk = JSON.stringify(context.chatMetadata[META_KEY]); };
      const transaction = beginCatchUpTransaction(context);
      try {
        context.chatMetadata[META_KEY].catch_up_checkpoint = checkpoint;
        await saveChatMetadata(context);
        await commitCatchUpTransaction(transaction);
      } finally {
        rollbackCatchUpTransaction(transaction);
      }
      const metadata = JSON.parse(disk);
      const saved = metadata.catch_up_checkpoint;
      let validated = 0;
      const evaluateShortTerm = () => {
        validated++;
        return deriveShortTermMissingPlanResumeEligibility({ checkpointStatus: saved.status,
          phaseDisposition: saved.finalization.phase_dispositions?.shortterm_extraction,
          postCommitMarker: saved.finalization.shortterm_post_commit_recovery_marker });
      };
      const { authority, eligibility } = evaluateCatchUpResumePreflight(saved, metadata, evaluateShortTerm);
      const transactionState = entry.locked ? { transaction_id: 'active' } : null;
      const providerSummary = entry.staleAudit ? {
        terminal_unresolved_obligations: [{ obligation_id: 'historical', tier: 'session',
          source_range: { start: 0, end: 19 }, recovery_blocked: true }],
      } : null;
      const recovery = projectCatchUpRecoveryDiagnostics({
        metadata, evaluateShortTerm, transactionState, providerSummary,
      });
      const panel = selectRecoveryPresentation({ checkpoint: saved, recovery,
        manifest: saved.run_manifest, resumeEligibility: eligibility, transaction: transactionState,
        running: entry.locked === true });
      assert.equal(authority.pending_obligation, null);
      assert.equal(validated, entry.validatePlan ? 2 : 0);
      assert.equal(eligibility.next_eligible_action, entry.action ?? null);
      assert.equal(eligibility.eligible, Boolean(entry.action));
      const ready = Boolean(entry.action) && !entry.locked;
      assert.equal(panel.disabled, !ready);
      assert.equal(panel.auto_resume_eligible, ready);
      assert.equal(recovery.resumable, ready);
      assert.equal(recovery.next_eligible_recovery_action, ready ? entry.action : null);
      assert.equal(recovery.blocked_reason_code, entry.blocker ?? null);
      if (entry.decision) {
        assert.equal(eligibility.decision, entry.decision);
        assert.equal(panel.label, 'Resume From Safe Boundary');
      }
      const compact = selectDiagnosticsProjection({ current: { catch_up_recovery: recovery } });
      assert.equal(compact.resume.eligible, ready);
      assert.equal(compact.resume.next_action, ready ? entry.action : null);
      assert.equal(compact.resume.blocker, entry.locked ? 'active_transaction_must_settle' : entry.blocker ?? null);
      assert.equal(compact.resume.decision, eligibility.decision);
      const full = selectDiagnosticsProjection({
        completedRun: { status: 'incomplete', logical_run: recovery.logical_run },
        current: { catch_up_recovery: recovery },
      });
      assert.deepEqual(full.catch_up_recovery.resume_preflight, recovery.resume_preflight);
      const status = deriveRunStatus({ catch_up_recovery: recovery });
      assert.equal(status.outcome_status, entry.blocker ? 'blocked' : ready
        ? 'incomplete_resumable' : 'incomplete_resume_unavailable');
      if (entry.staleAudit) assert.equal(status.recovery_reason_code, 'source_traversal_incomplete');
      if (entry.action === source && ready) {
        assert.match(panel.status_text, /Resume continues source traversal/);
        assert.deepEqual(validateCatchUpResumeSource(saved, [...messages, { __sme_original_index: 738 }]),
          { valid: true, source_message_count: 738, resume_offset: entry.offset });
        assert.equal(validateCatchUpResumeSource(saved, messages.slice(1)).valid, false);
        if (entry.offset === 0) {
          const { selection } = rebuildMemorizeManifestProjection(saved.run_manifest);
          assert.equal(selection.action, eligibility.next_eligible_action);
          assert.equal(selection.source_range.start_offset, 0);
          assert.equal(selection.source_range.end_offset, 19);
        }
      }
    }
  } finally {
    globalThis.smeTestSaveChat = oldSave;
  }
});

test('after completion removes its checkpoint, the reloaded download still contains full diagnostics', async () => {
  const logicalRun = { logical_run_id: 'completed-recovery-overlay', attempt_count: 1,
    source_window: { message_count: 422 }, cumulative_committed_count: 422,
    terminal_status: 'completed', terminal_reason_code: 'finalization_committed' };
  const context = { chatId: 'completed-recovery-overlay',
    chatMetadata: { [META_KEY]: { catch_up_checkpoint: { status: 'in_progress',
      next_source_offset: 422, run_manifest: logicalRun } } } };
  let disk;
  let blob;
  const previousSave = globalThis.smeTestSaveChat;
  globalThis.smeTestSaveChat = async () => { disk = JSON.parse(JSON.stringify(context.chatMetadata[META_KEY])); };
  const tx = beginCatchUpTransaction(context);
  try {
    delete context.chatMetadata[META_KEY].catch_up_checkpoint;
    const publication = await commitMemorizeDiagnostics({
      status: 'completed', logical_run: logicalRun, quality: { final_integrity_status: 'clean' },
      sceneDetection: { batch_attempts: [{ valid_decision_count: 2 }] },
    }, {
      stage: (report) => { context.chatMetadata[META_KEY].catch_up_diagnostics = report; },
      commit: async () => {
        await saveChatMetadata(context);
        await commitCatchUpTransaction(tx);
      },
    });
    assert.equal(publication.commit_error, null);
    assert.equal(Object.hasOwn(disk, 'catch_up_checkpoint'), false);
    const metadataBefore = structuredClone(disk);
    const readReport = () => selectDiagnosticsProjection({ completedRun: disk.catch_up_diagnostics,
      current: { catch_up_recovery: projectCatchUpRecoveryDiagnostics({
        metadata: disk, transactionState: getActiveCatchUpTransactionSnapshot(),
        providerSummary: { operational_pauses: [{ next_resumable_child: 'dispatch_provider_request' }] },
      }) },
    });
    createMemorizeDiagnosticsDownload({ readReport, onUnavailable: () => assert.fail('expected report'),
      document: { createElement: () => ({ click() {} }) },
      url: { createObjectURL(value) { blob = value; return 'blob:test'; }, revokeObjectURL() {} },
    })();
    const report = JSON.parse(await blob.text());
    assert.equal(report.diagnostic_type, 'memorize_chat_run');
    assert.equal(report.diagnostics_degraded, undefined);
    assert.equal(report.run_status.outcome_status, 'completed_clean');
    assert.equal(report.run_status.completion_evidence.committed_message_count, 422);
    assert.equal(report.run_status.completion_evidence.finalization_committed, true);
    assert.equal(report.catch_up_recovery.authoritative_recovery.state, 'completed');
    assert.equal(report.catch_up_recovery.reason_code, 'no_checkpoint');
    assert.equal(report.catch_up_recovery.available, false);
    assert.equal(report.catch_up_recovery.resumable, false);
    assert.equal(report.catch_up_recovery.resume_can_make_progress, false);
    assert.equal(report.catch_up_recovery.provider_call_required_on_resume, false);
    assert.equal(report.catch_up_recovery.next_eligible_recovery_action, null);
    assert.deepEqual(report.sceneDetection, publication.report.sceneDetection);
    assert.deepEqual(disk, metadataBefore);
  } finally {
    rollbackCatchUpTransaction(tx);
    globalThis.smeTestSaveChat = previousSave;
  }
});

for (const mode of ['full', 'partial', 'format-repair', 'malformed']) {
  test(`real scene batch ${mode} persists and reloads as full Memorize Chat diagnostics`, async () => {
    const candidates = [7, 8].map((candidate_index) => ({ candidate_index,
      message: `private chat text ${candidate_index}`, previous_message: 'private previous scene text' }));
    const decision = (id, result) => ({ candidate_id: id, break: result, confidence: 0.8 });
    // Non-finite numeric and structured provider IDs are invalid decisions,
    // not serialization failures or a reason to discard valid sibling IDs.
    const full = '{"decisions":[{"candidate_id":1e500,"break":true},{"candidate_id":{"data":"private malformed ID"},"break":true},'
      + [decision(7, false), decision(8, true)].map((item) => JSON.stringify(item)).join(',') + ']}';
    const replies = mode === 'full' ? [full]
      : mode === 'partial' ? [JSON.stringify({ decisions: [decision(7, false)] }), JSON.stringify([decision(8, true)])]
        : mode === 'format-repair' ? ['private malformed provider text', full]
          : ['private malformed provider text', 'still malformed'];
    const prompts = [];
    const previousProvider = globalThis.smeTestSceneProvider;
    const previousSave = globalThis.smeTestSaveChat;
    globalThis.smeTestSceneProvider = async (prompt) => {
      prompts.push(prompt);
      return replies.shift();
    };
    const context = { chatId: 'scene-diagnostics', chatMetadata: { [META_KEY]: {} } };
    let disk;
    let transaction;
    globalThis.smeTestSaveChat = async () => {
      disk = JSON.parse(JSON.stringify(context.chatMetadata[META_KEY]));
    };
    try {
      const result = await detectSceneBreakAIBatch(candidates, { batchSize: 2 });
      const audit = result.diagnostics;
      assert.ok(result.decisions instanceof Map);
      assert.deepEqual([...result.decisions], [[7, false], [8, mode !== 'malformed']]);
      assert.equal(audit.total_provider_requests, mode === 'full' ? 1 : 2);
      assert.equal(prompts.length, audit.total_provider_requests);
      assert.equal(replies.length, 0);
      const root = audit.batch_attempts.find((attempt) => attempt.attempt_type === 'initial_batch');
      assert.ok(audit.batch_attempts.every((attempt) => !Object.hasOwn(attempt, 'valid')));
      if (mode === 'partial') {
        const child = audit.batch_attempts.find((attempt) => attempt.attempt_type === 'single_candidate_retry');
        assert.equal(child.parent_attempt_id, root.request_attempt_id);
        assert.deepEqual(child.candidate_ids_requested, [8]);
        assert.deepEqual(root.missing_candidate_ids, [8]);
        assert.equal(root.valid_decision_count, 1);
        assert.equal(root.candidate_count_recovered, 1);
        assert.equal(root.attempt_terminal_outcome, 'parsed_partial');
        assert.equal(root.root_batch_terminal_outcome, 'fully_recovered_by_children');
      } else if (mode === 'malformed') {
        assert.equal(root.parse_error_code, 'invalid_json');
        assert.equal(audit.fallback_boundaries, 2);
      } else {
        assert.equal(root.valid_decision_count, 2);
        assert.equal(root.invalid_decision_count, 2);
        assert.deepEqual(root.unknown_candidate_ids, [null, null]);
        if (mode === 'format-repair') {
          assert.equal(root.original_structural_diagnostics.parser_failure_reason, 'invalid_json');
          assert.equal(root.terminal_outcome, 'recovered_after_repair_request');
        }
      }
      transaction = beginCatchUpTransaction(context);
      const publication = await commitMemorizeDiagnostics({
        status: 'completed', build_identity: { extension_version: 'test-build' },
        logical_run: { logical_run_id: 'scene-run', source_window: { message_count: 20 },
          cumulative_committed_count: 20, terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
        sceneDetection: audit,
      }, {
        stage: (report) => { context.chatMetadata[META_KEY].catch_up_diagnostics = report; },
        commit: async () => {
          await saveChatMetadata(context);
          await commitCatchUpTransaction(transaction);
        },
      });
      assert.equal(publication.commit_error, null);
      const exported = selectDiagnosticsProjection({ completedRun: disk.catch_up_diagnostics });
      assert.equal(exported.diagnostic_type, 'memorize_chat_run');
      assert.equal(exported.status, 'completed');
      assert.equal(exported.build_identity.extension_version, 'test-build');
      assert.deepEqual(exported.sceneDetection, audit);
      assert.doesNotMatch(JSON.stringify(exported), /private chat text|private previous scene text|private malformed/);
    } finally {
      if (transaction) rollbackCatchUpTransaction(transaction);
      globalThis.smeTestSceneProvider = previousProvider;
      globalThis.smeTestSaveChat = previousSave;
    }
  });
}

for (const rejectHostCommit of [false, true]) {
  test(`diagnostic projection failure survives ${rejectHostCommit ? 'a failed final commit without advertising success' : 'the final commit and download without changing the run outcome'}`, async () => {
    const checkpoint = { run_id: 'publication-run', next_source_offset: 422, status: 'in_progress' };
    const context = { chatId: 'publication-chat', groupId: 'publication-group',
      groups: [{ id: 'publication-group', chat_id: 'publication-chat' }],
      chatMetadata: { [META_KEY]: { catch_up_checkpoint: checkpoint, committed_marker: true } } };
    let disk = structuredClone(context.chatMetadata[META_KEY]);
    let writes = 0;
    const priorFetch = globalThis.fetch;
    globalThis.fetch = async (url, request) => {
      assert.equal(url, '/api/chats/group/save');
      writes++;
      if (rejectHostCommit) return { ok: false, status: 500, headers: new Headers() };
      disk = JSON.parse(request.body).chat[0].chat_metadata[META_KEY];
      return { ok: true };
    };
    const tx = beginCatchUpTransaction(context);
    let downloaded;
    try {
      delete context.chatMetadata[META_KEY].catch_up_checkpoint;
      const { report, commit_error } = await commitMemorizeDiagnostics({
        status: 'completed',
        logical_run: { logical_run_id: 'publication-run', attempt_count: 1,
          source_window: { message_count: 422 }, cumulative_committed_count: 422,
          terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
        controller_exit: { classification: 'completed', reason_code: 'finalization_committed' },
        quality: { final_integrity_status: 'clean' },
        provider_attempt_audit: { recovered_malformed_obligations: 2 },
        provider_completion_journal: { entries: [{ response_text: 'private generated text' }] },
        feature_section: { invalid_metric: undefined },
      }, {
        stage: (value) => { context.chatMetadata[META_KEY].catch_up_diagnostics = value; },
        commit: async () => {
          await saveChatMetadata(context);
          await commitCatchUpTransaction(tx);
        },
        createdAt: 1,
      });
      assert.equal(writes, 1);
      assert.equal(getActiveCatchUpTransactionSnapshot(), null);
      if (rejectHostCommit) {
        assert.equal(commit_error.code, 'SME_CHAT_SAVE_HTTP_ERROR');
        assert.deepEqual(disk.catch_up_checkpoint, checkpoint);
        assert.deepEqual(context.chatMetadata[META_KEY], disk);
      } else {
        assert.equal(commit_error, null);
        assert.equal(disk.catch_up_checkpoint, undefined);
        assert.equal(disk.committed_marker, true);
      }
      const savedReport = rejectHostCommit ? report : disk.catch_up_diagnostics;
      const readReport = () => selectDiagnosticsProjection({ completedRun: savedReport,
        current: { catch_up_recovery: { available: false, reason_code: 'no_checkpoint' } } });
      const projection = readReport();
      assert.deepEqual(projection, savedReport);
      createMemorizeDiagnosticsDownload({ readReport, onUnavailable: () => assert.fail('expected report'),
        document: { createElement: () => ({ click() {} }) },
        url: { createObjectURL(blob) { downloaded = blob; return 'blob:test'; }, revokeObjectURL() {} },
      })();
      const json = JSON.parse(await downloaded.text());
      assert.equal(json.diagnostics_detail, 'compact');
      assert.equal(json.logical_run_identity.logical_run_id, 'publication-run');
      assert.equal(json.diagnostic_observer_failure.code, 'SME_NON_SERIALIZABLE_DOMAIN_DATA');
      assert.equal(json.diagnostic_observer_failure.failure_stage, 'full_diagnostics_construction');
      assert.equal(json.diagnostic_observer_failure.serialization_path,
        '$.full_diagnostics.feature_sections.feature_section.invalid_metric');
      assert.equal(json.completion_evidence.committed_message_count, 422);
      assert.equal(json.completion_evidence.finalization_committed, !rejectHostCommit);
      assert.equal(json.root_error?.code ?? null, rejectHostCommit ? 'SME_CHAT_SAVE_HTTP_ERROR' : null);
      assert.equal(json.run_status.outcome_status, rejectHostCommit ? 'failed' : 'completed_recovered_errors');
      assert.equal(json.run_status.recovered_error_count, 2);
      assert.equal(json.resume.eligible, false);
      assert.doesNotMatch(JSON.stringify(json), /private generated text/);
      assert.match(selectRunOutcomePresentation(projection).detail, /Full diagnostics are unavailable/);
    } finally {
      rollbackCatchUpTransaction(tx);
      globalThis.fetch = priorFetch;
    }
  });
}

for (const boundary of ['checkpoint', 'commit']) {
  test(`non-serializable metadata at ${boundary} never reaches the host save`, async () => {
    const prior = { catch_up_checkpoint: { next_source_offset: 422 }, marker: 'last safe state' };
    const context = { chatId: 'snapshot-boundary', chatMetadata: { [META_KEY]: structuredClone(prior) } };
    const oldSave = globalThis.smeTestSaveChat;
    let hostSaves = 0;
    globalThis.smeTestSaveChat = async () => { hostSaves++; };
    const transaction = beginCatchUpTransaction(context);
    const stage = async () => {
      context.chatMetadata[META_KEY].catch_up_checkpoint.next_source_offset = 423;
      context.chatMetadata[META_KEY].invalid_effect = undefined;
      await saveChatMetadata(context);
    };
    try {
      const save = boundary === 'checkpoint'
        ? mutateAndCheckpointCatchUpTransaction(transaction, createCatchUpTransactionLease(transaction), stage)
        : stage().then(() => commitCatchUpTransaction(transaction));
      await assert.rejects(save, (error) => error.code === 'SME_NON_SERIALIZABLE_DOMAIN_DATA'
        && error.sme_serialization_path === '$.transaction.metadata_before.invalid_effect'
        && error.sme_failure_stage === 'transaction_state_snapshot'
        && error.sme_origin === 'programming_error');
      assert.equal(hostSaves, 0);
      assert.deepEqual(context.chatMetadata[META_KEY], prior);
      assert.equal(getActiveCatchUpTransactionSnapshot(), null);
    } finally {
      rollbackCatchUpTransaction(transaction);
      globalThis.smeTestSaveChat = oldSave;
    }
  });
}

for (const stopMode of ['crash', 'stop-after-checkpoint', 'pause-now']) {
test(`Short-Term production compaction reloads only the uncommitted tail after ${stopMode}`, async () => {
  const logical_run_id = 'shortterm-finalization';
  const messages = Array.from({ length: 8 }, (_, index) => ({
    name: 'Narrator', mes: `fixture-marker-${index} ${'filler sentence. '.repeat(95)}`,
  }));
  const checkpoint = { next_source_offset: messages.length, status: 'awaiting_manual_resume',
    finalization: { active_phase: 'shortterm_extraction' },
    run_manifest: ensureCatchUpRunManifest({ run_id: logical_run_id }, { message_count: messages.length }) };
  let context = { chatId: 'shortterm-finalization', chat: messages,
    chatMetadata: { [META_KEY]: { catch_up_checkpoint: checkpoint,
      sessionMemories: [{ id: 'existing-session', type: 'detail', content: 'Already committed.',
        ts: 1, consolidated: false }] } } };
  const previous = [globalThis.smeTestExtractionContext, globalThis.smeTestSaveChat,
    globalThis.smeTestCompactionProvider, globalThis.smeTestCompactionBudget];
  let disk = null;
  const requests = [];
  const committedBoundaries = [];
  const interruption = new Error('interrupt after first durable Short-Term pass');
  let tx;
  globalThis.smeTestExtractionContext = context;
  globalThis.smeTestCompactionBudget = stopMode === 'crash' ? 1350 : 64000;
  globalThis.smeTestSaveChat = async () => { disk = JSON.parse(JSON.stringify(context.chatMetadata[META_KEY])); };
  const providerQueue = createMemoryRequestQueue(() => 2);
  let finishDetached;
  let signalDetachedStart;
  const detachedStarted = new Promise((resolve) => { signalDetachedStart = resolve; });
  globalThis.smeTestCompactionProvider = (prompt, { task }) => providerQueue.enqueue(async () => {
    assert.equal(task, 'shortterm_compaction');
    requests.push([...prompt.matchAll(/fixture-marker-(\d+)/g)].map((match) => Number(match[1])));
    if (stopMode === 'pause-now' && requests.length === 1) {
      return new Promise((resolve) => { finishDetached = resolve; signalDetachedStart(); });
    }
    return 'A durable, grounded summary of the conversation so far.';
  });
  const begin = () => beginCatchUpTransaction(context, { phase: 'shortterm_extraction', logical_run_id });
  let stopped = false;
  const run = (interrupt = false) => runCompaction({ includeLastMessage: true, checkpointEachPass: true,
    maxSourceMessages: stopMode === 'crash' ? Infinity : 2,
    shouldCancel: () => stopped,
    shouldStopAfterPass: () => {
      stopped = interrupt && stopMode === 'stop-after-checkpoint';
      return stopped;
    },
    onPassCommitted: async (pass) => {
      const meta = context.chatMetadata[META_KEY];
      const receipt = meta.durable_persistence_receipts.at(-1);
      assert.equal(receipt.feature, 'shortterm');
      assert.equal(receipt.durable_record_count, 1);
      assert.equal(meta.shortterm_summary_identity.schema_version, 1);
      assert.match(meta.shortterm_summary_identity.candidate_id, /^shortterm-candidate:/);
      await commitCatchUpTransaction(tx);
      tx = begin(); // Mirrors the real controller's next transaction snapshot.
      assert.deepEqual(disk.shortterm_summary_identity, meta.shortterm_summary_identity);
      assert.equal(disk.shortterm_compaction_checkpoint.summary_end, pass.summary_end);
      committedBoundaries.push(pass.summary_end);
      if (interrupt && stopMode === 'crash') throw interruption;
    },
  });
  try {
    const authority = deriveMemorizeRecoveryAuthority({ checkpoint,
      ledger: checkpoint.run_manifest.obligation_ledger });
    assert.equal(authority.next_executable_action, 'continue_finalization');
    assert.equal(authority.source_traversal_pending, false);
    tx = begin();
    if (stopMode === 'pause-now') {
      const interrupted = assert.rejects(run(), { code: MEMORY_REQUEST_PAUSED });
      await detachedStarted;
      providerQueue.pause();
      await interrupted;
      assert.equal(context.chatMetadata[META_KEY].summaryEnd, undefined);
      assert.deepEqual(committedBoundaries, []);
      rollbackCatchUpTransaction(tx);
      providerQueue.resume();
      tx = begin();
      const resumed = run();
      assert.deepEqual(requests, [[0, 1]]);
      finishDetached('A stale result that must never be persisted.');
      assert.ok(await resumed);
      await commitCatchUpTransaction(tx);
      assert.deepEqual(requests.slice(1).flat(), messages.map((_, index) => index));
      assert.doesNotMatch(disk.summary, /stale result/);
      return;
    }
    if (stopMode === 'crash') await assert.rejects(run(true), (error) => error === interruption);
    else {
      assert.ok(await run(true));
      assert.deepEqual(requests, [[0, 1]]);
      assert.equal(disk.summaryEnd, 2, 'do not publish a whole-chat summary on graceful stop');
    }
    const firstBoundary = disk.summaryEnd;
    const firstIdentity = disk.shortterm_summary_identity;
    assert.ok(firstBoundary > 0 && firstBoundary < messages.length);
    rollbackCatchUpTransaction(tx);
    context = { ...context, chatMetadata: { [META_KEY]: structuredClone(disk) } };
    globalThis.smeTestExtractionContext = context;
    const restored = context.chatMetadata[META_KEY].catch_up_checkpoint;
    const { eligibility } = evaluateCatchUpResumePreflight(restored, context.chatMetadata[META_KEY],
      () => assert.fail('ordinary Short-Term compaction resumes from the committed summary, not a recovery plan'));
    assert.equal(eligibility.next_eligible_action, 'continue_finalization');
    stopped = false;
    tx = begin();
    assert.ok(await run());
    await commitCatchUpTransaction(tx);
    assert.deepEqual(requests.flat(), messages.map((_, index) => index));
    assert.equal(committedBoundaries.at(-1), messages.length);
    assert.equal(disk.summaryEnd, messages.length);
    assert.notEqual(disk.shortterm_summary_identity.candidate_id, firstIdentity.candidate_id);
    assert.equal(disk.shortterm_compaction_checkpoint, undefined);
    assert.equal(disk.catch_up_checkpoint.next_source_offset, messages.length);
    assert.deepEqual(disk.sessionMemories.map((memory) => memory.id), ['existing-session']);
    const priorCalls = requests.length;
    tx = begin();
    assert.equal(await run(), disk.summary);
    await commitCatchUpTransaction(tx);
    assert.equal(requests.length, priorCalls);
  } finally {
    if (tx) rollbackCatchUpTransaction(tx);
    [globalThis.smeTestExtractionContext, globalThis.smeTestSaveChat,
      globalThis.smeTestCompactionProvider, globalThis.smeTestCompactionBudget] = previous;
  }
});
}

for (const boundary of ['checkpoint', 'commit']) {
  test(`group save HTTP 500 during ${boundary} preserves the previous boundary and original error`, async () => {
    const prior = { catch_up_checkpoint: { status: 'in_progress', next_source_offset: 140 },
      sessionMemories: [{ id: 'committed-record' }] };
    let context = { groupId: 'group-500', chatId: 'chat-500',
      groups: [{ id: 'group-500', chat_id: 'chat-500' }],
      chatMetadata: { [META_KEY]: structuredClone(prior) } };
    let disk = structuredClone(prior);
    let rejectSave = true;
    let saves = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, request) => {
      assert.equal(url, '/api/chats/group/save');
      saves++;
      if (rejectSave) return { ok: false, status: 500, headers: new Headers() };
      disk = JSON.parse(request.body).chat[0].chat_metadata[META_KEY];
      return { ok: true };
    };
    let active;
    try {
      active = beginCatchUpTransaction(context, { page_instance_id: 'failing-page' });
      const lease = createCatchUpTransactionLease(active);
      const stageWrite = async () => {
        const metadata = context.chatMetadata[META_KEY];
        metadata.catch_up_checkpoint.next_source_offset = 160;
        metadata.sessionMemories.push({ id: 'new-record' });
        await saveChatMetadata(context);
      };
      let originalError;
      const isOriginalSaveError = (error) => {
        originalError = error;
        assert.equal(error.code, 'SME_CHAT_SAVE_HTTP_ERROR');
        assert.equal(error.status, 500);
        assert.equal(error.sme_origin, 'persistence');
        assert.equal(error.sme_failure_stage, 'group_chat_save');
        return true;
      };
      if (boundary === 'checkpoint') {
        await assert.rejects(mutateAndCheckpointCatchUpTransaction(active, lease, stageWrite), isOriginalSaveError);
      } else {
        await stageWrite();
        await assert.rejects(commitCatchUpTransaction(active), isOriginalSaveError);
      }
      await assert.rejects(commitCatchUpTransaction(active), (error) => error === originalError);
      assert.equal(saves, 1);
      assert.equal(getActiveCatchUpTransactionSnapshot(), null);
      assert.deepEqual(context.chatMetadata[META_KEY], prior);
      assert.deepEqual(disk, prior);
      const settled = settleMemorizeTransactionCheckpoint(disk.catch_up_checkpoint, active);
      assert.equal(settled.next_source_offset, 140);
      assert.equal(settled.status, 'awaiting_manual_resume');
      assert.notEqual(settled.transaction_lifecycle.state, 'active');
      rejectSave = false;
      context = { ...context, chatMetadata: { [META_KEY]: {
        ...structuredClone(disk), catch_up_checkpoint: settled,
      } } };
      active = beginCatchUpTransaction(context, { page_instance_id: 'resumed-page' });
      await stageWrite();
      await commitCatchUpTransaction(active);
      assert.equal(disk.catch_up_checkpoint.next_source_offset, 160);
      assert.deepEqual(disk.sessionMemories.map(({ id }) => id), ['committed-record', 'new-record']);
      assert.equal(saves, 2);
    } finally {
      if (active?.state === 'active') rollbackCatchUpTransaction(active);
      globalThis.fetch = originalFetch;
    }
  });
}

for (const mode of ['no-update', 'coalesced-progress', 'coalesced-dispatch-failure', 'record', 'receipt-failure', 'transport-failure', 'transport-refusal', 'internal-session-retry',
  'session-refusal', 'internal-session-retry-refusal', 'owner-dispute-resume',
  'internal-session-retry-invalid-json-citations', 'journal-reconciliation',
  'journal-reconciliation-verifier-duplicate',
  'malformed-longterm-repartition', 'split-resume', 'split-budget', 'split-completed', 'split-access', 'split-access-limit',
  'owner-coverage-resume', 'owner-no-update-resume', 'owner-budget-resume',
  'owner-exhausted-review', 'owner-local-review',
  'owner-invalid-citation-resume', 'owner-outside-citation-resume', 'owner-graceful-checkpoint', 'owner-reboot-recovery',
  'response-save-failure', 'response-saved-interruption', 'response-shape-replay',
  'response-shape-citations', 'response-shape-citations-partial', 'response-citations-partial',
  'response-citations-none', 'response-citations-malformed', 'response-citations-provider-error',
  'response-citations-verifier-error', 'response-all-rejected-shape', 'response-all-rejected-provenance',
  'response-source-shape-long', 'response-source-shape-short',
  'truncated-structured-repartition', 'truncated-settlement-interruption',
  'structural-ladder-repartition', 'structural-ladder-reload', 'structural-ladder-unit-recovery', 'structural-ladder-unit-budget']) {
test(mode === 'record' ? 'both adapters replay local write failures and Session retries transport after reload'
  : mode === 'internal-session-retry' ? 'internal Session retry settles every attempt before the next registration'
    : mode === 'internal-session-retry-invalid-json-citations' ? 'Session does not persist a native JSON claim with mixed in-window and invalid citations'
    : mode === 'truncated-structured-repartition' ? 'Session repartitions after truncated structured recovery and resumes the remaining child'
    : mode === 'truncated-settlement-interruption' ? 'Session restores the split decision after interruption before publishing children'
    : mode === 'structural-ladder-repartition' ? 'Session splits after three structural failures without a fourth parent request'
    : mode === 'structural-ladder-reload' ? 'an exhausted Session leaf resumes with local partition before any provider request'
    : mode === 'structural-ladder-unit-recovery' ? 'a six-message exhausted Session child resumes through durable one-message leaves'
    : mode === 'structural-ladder-unit-budget' ? 'a malformed one-message Session leaf stays pending and cannot bypass the request cap'
    : mode === 'response-shape-replay' ? 'Session saves both derived records from a retained reply with stable IDs and no retransmission'
    : mode === 'response-shape-citations' ? 'Session independently repairs citations for both parts and saves them under the original parser identity'
    : mode === 'response-shape-citations-partial' ? 'Session does not transfer one split part’s repaired citation to its sibling'
    : mode.startsWith('response-citations-') ? `Session saves and exports the exact citation repair outcomes: ${mode}`
    : mode.startsWith('response-all-rejected-') ? `Session atomically settles and resumes a wholly rejected reply: ${mode}`
    : mode.startsWith('response-source-shape-') ? `Session repairs only the malformed candidate from its citations: ${mode}`
    : mode === 'journal-reconciliation' ? 'chunk reconciliation preserves real Long-Term and Session kernel acknowledgements through reload and export'
    : mode === 'journal-reconciliation-verifier-duplicate' ? 'duplicate-only Session reply retains rejection evidence without a write or an invented acceptance'
    : mode === 'malformed-longterm-repartition' ? 'malformed Long-Term parent needs no write and its committed children remain consistent after reload'
    : mode.startsWith('split-') ? 'Long-Term split reload: ' + mode
    : mode === 'owner-coverage-resume' ? 'Long-Term reload requests only missing owners and settles prior malformed fragments'
    : mode === 'owner-no-update-resume' ? 'Long-Term exact no-update recovery closes the pending fragment without rewriting saved owners'
    : mode === 'owner-budget-resume' ? 'Long-Term exhausted leaf does not advertise Resume or dispatch, even as an original request'
    : mode === 'owner-invalid-citation-resume' ? 'Long-Term native batch rejects a mixed-type citation and resumes only the affected owner'
    : mode === 'owner-outside-citation-resume' ? 'Long-Term native batch rejects an out-of-window citation and resumes only the affected owner'
    : mode === 'owner-graceful-checkpoint' ? 'Long-Term graceful stop saves the active action and does not dispatch its pending recovery'
    : mode === 'owner-reboot-recovery' ? 'Long-Term reboot during targeted recovery preserves saved owner and resumes only the pending owner'
    : `real Long-Term adapter: ${mode}`, async () => {
  const rejectReceipt = mode === 'receipt-failure';
  const refusal = mode.endsWith('refusal');
  const rejectTransport = mode === 'transport-failure' || mode === 'transport-refusal';
  const internalRetry = mode.startsWith('internal-session-retry');
  const responseBoundary = mode.startsWith('response-');
  const shapeReplay = mode === 'response-shape-replay';
  const shapeCitations = mode.startsWith('response-shape-citations');
  const partialShapeCitations = mode === 'response-shape-citations-partial';
  const splitShape = shapeReplay || shapeCitations;
  const sourceShape = mode.startsWith('response-source-shape-');
  const sourceExcerpt = 'Ford stores the spare key under the blue bowl.';
  const sentences = [
    'A left the spare key on the kitchen table beside a ceramic bowl painted with small white flowers so a visiting neighbor could get into the house during the afternoon.',
    'B moved the bicycle into the garden shed behind the garage after replacing the broken chain and checking that both front and rear tires held enough air.',
  ];
  const structuralLadder = mode.startsWith('structural-ladder-');
  const interruptedBeforeSplit = mode === 'truncated-settlement-interruption' || mode === 'structural-ladder-reload';
  const repartition = structuralLadder || mode === 'truncated-structured-repartition' || interruptedBeforeSplit;
  let interruptSplit = interruptedBeforeSplit;
  const reconcileJournal = mode.startsWith('journal-reconciliation');
  const verifierDuplicate = mode === 'journal-reconciliation-verifier-duplicate';
  const splitResume = mode.startsWith('split-');
  const access = mode.startsWith('split-access');
  const partialChild = splitResume && mode !== 'split-completed' && !access;
  const malformedLongTerm = mode === 'malformed-longterm-repartition' || splitResume;
  const producesRecord = mode === 'record' || mode === 'session-refusal' || internalRetry || responseBoundary || repartition || reconcileJournal;
  const logical_run_id = mode.startsWith('coalesced-') || mode === 'record' ? mode : 'real-longterm-first-chunk';
  let metadata = { active_catchup_run_id: logical_run_id,
    ledger: createMemorizeExecutionAggregate(logical_run_id) };
  let context = { chatId: 'longterm-test', groupId: 'group-test',
    groups: [{ id: 'group-test', chat_id: 'longterm-test' }],
    chatMetadata: { [META_KEY]: metadata } };
  globalThis.smeTestExtractionContext = context;
  let saved;
  let injectResponseBoundary = responseBoundary;
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (url, request) => {
    assert.equal(url, '/api/chats/group/save');
    assert.equal(request.method, 'POST');
    const body = JSON.parse(request.body);
    assert.equal(body.id, context.chatId);
    const proposed = body.chat[0].chat_metadata[META_KEY];
    if (mode === 'coalesced-dispatch-failure' && Object.values(proposed.ledger.obligations)
      .some((leaf) => leaf.current_state === 'provider_running')) {
      return { ok: false, status: 500, headers: new Headers() };
    }
    const acceptingSessionReply = Object.values(proposed.ledger.obligations)
      .find((leaf) => leaf.tier === 'session' && leaf.current_state === 'provider_response_received');
    if (acceptingSessionReply) {
      const id = acceptingSessionReply.provider_attempt_lineage.at(-1);
      assert.equal(typeof proposed.provider_completion_journal.entries[id].response_text, 'string');
      if (injectResponseBoundary && mode === 'response-save-failure') {
        injectResponseBoundary = false;
        return { ok: false, status: 500, headers: new Headers() };
      }
    }
    saved = proposed;
    return { ok: true };
  };
  const coalesced = mode.startsWith('coalesced-') || mode === 'record';
  let transaction = beginCatchUpTransaction(context, coalesced ? { logical_run_id } : {});
  const persist = (mutate, callback_type, phase, receipt) => mutateAndCheckpointCatchUpTransaction(transaction,
    createCatchUpTransactionLease(transaction, { callback_type, obligation_id: receipt?.obligation_id,
      provider_attempt_id: receipt?.attempt_id }), async () => {
      const result = mutate();
      await saveChatMetadata(context);
      return result;
    }, phase);
  const failure = new Error('scripted local receipt failure');
  const splitWriteFailure = new Error('scripted interruption before publishing Session child obligations');
  let calls = 0;
  const didReply = JSON.stringify(producesRecord ? {
    records: [{ owner: 'A', type: 'fact', content: 'A keeps a blue bicycle.',
      source_indices: [1], importance: 2, expiration: 'permanent' }],
    no_update_owners: ['B'],
  } : { records: [], no_update_owners: ['A', 'B'] });
  try {
    const makeExecutionContext = (page = 'real-longterm', action = 'dispatch_provider_request', selected = null) => createMemorizeExecutionContext({
      controller: { lifecycle_required: true, instance_id: 'controller:real-longterm',
        page_instance_id: `page:${page}`,
        transaction_id: transaction.transaction_id, transaction_generation: transaction.generation },
      provider: {
        selected_recovery_action: action,
        ...(selected?.obligation ? {
          root_obligation_id: selected.root_obligation.obligation_id,
          root_source_range: selected.root_obligation.source_range,
          root_source_fingerprint: selected.root_obligation.source_fingerprint,
          parent_obligation_id: selected.obligation.parent_obligation_id,
          resumed_pending_obligation: true,
          request_kind: 'canonical_leaf_recovery',
          changed_recovery_dimensions: ['source_range'],
        } : {}),
      },
      recovery: { controller_owned: selected !== null, malformed_depth: selected?.recovery_depth,
        source_contract: selected?.obligation?.source_contract },
      hooks: {
        obligation_event: async (event) => (await persist(() => {
          if (event.type === 'recovery_children_declared' && interruptSplit) {
            interruptSplit = false;
            throw splitWriteFailure;
          }
          const { provider_state_proposal: proposal, ...transition } = event;
          if (proposal) {
            metadata.live_memory_health ??= {};
            metadata.live_memory_health.provider_attempt_audit = proposal.provider_attempt_audit;
            metadata.provider_completion_journal = proposal.provider_completion_journal;
          }
          return applyMemorizeLifecycleEvent(metadata.ledger, { ...transition, logical_run_id }, transition);
        })).value,
        get_canonical_obligation: (id) => metadata.ledger.obligations[id],
        get_recovery_capsule: (id) => metadata.ledger.execution_kernel.recovery_capsules[id],
        action_receipt: async (detail) => {
          const { phase } = detail;
          if (coalesced) return (await persist(() => {
            const result = recordMemorizeActionReceipt(metadata.ledger, detail);
            metadata.ledger = result.aggregate;
            return result;
          }, 'memorize_action_receipt', phase, detail)).value;
          if (rejectReceipt && phase === 'provider_response_received') throw failure;
          if (injectResponseBoundary && mode === 'response-saved-interruption'
            && phase === 'provider_response_received'
            && Object.values(saved.ledger.obligations).some((leaf) =>
              leaf.tier === 'session' && leaf.current_state === 'provider_response_received')) {
            injectResponseBoundary = false;
            throw failure;
          }
          return { status: 'applied' };
        },
        provider_await_point: async (detail) => {
          if (coalesced) await persist(() => { metadata.await_point = detail.await_point; },
            'provider_await_point', detail.await_point, {
              obligation_id: detail.child_obligation_id, attempt_id: detail.active_provider_attempt_id,
            });
        },
        provider_completion_journal_updated: () => persist(() => null),
        provider_completion_command: async (command) => {
          assert.equal(rejectReceipt, false, 'receipt failure must stop downstream completion');
          return (await persist(() => {
            const prepared = prepareMemorizeUnitOfWork({
              aggregate: metadata.ledger,
              checkpoint: { starting_source_offset: 0, next_source_offset: 0 },
              unit_of_work_journal: [],
            }, command);
            const marked = markMemorizeRecordsApplied(prepared.state, command.command_id, {
              persistence_status: command.persistence_outcome.status,
              durable_record_ids: command.persistence_outcome.durable_record_ids,
            });
            const committed = commitMemorizeUnitOfWork(marked.state, command.command_id);
            metadata.ledger = committed.state.aggregate;
            if (command.transport_status === 'failed') {
              settleProviderTransportFailure(metadata, command, committed.receipt);
            } else if (committed.status === 'applied'
              && metadata.provider_completion_journal?.entries?.[command.attempt_id]) {
              acknowledgeProviderCompletionLedger(metadata, command, committed.receipt);
            }
            return committed;
          })).value;
        },
      },
    });
    const messages = Array.from({ length: 20 }, (_, i) => ({
      name: i % 2 ? 'A' : 'B', mes: splitShape && (i === 3 || i === 4) ? sentences[i - 3]
        : sourceShape && i === 4 ? sourceExcerpt
        : i === 1 ? 'I keep a blue bicycle.'
        : i === 3 ? 'I left the spare key on the kitchen table.' : `Fixture message ${i}`, __sme_original_index: i,
    }));
    context.chat = messages;
    if (mode.startsWith('owner-')) {
      const exhaustion = mode === 'owner-budget-resume';
      const localReview = mode === 'owner-local-review';
      const reviewMode = localReview || mode === 'owner-exhausted-review';
      if (localReview) for (const message of messages) message.mes = 'Okay.';
      const recoveredNoUpdate = mode === 'owner-no-update-resume';
      const dispute = mode === 'owner-dispute-resume';
      const invalidCitation = mode === 'owner-invalid-citation-resume';
      const outsideCitation = mode === 'owner-outside-citation-resume';
      const gracefulCheckpoint = mode === 'owner-graceful-checkpoint';
      const rebootRecovery = mode === 'owner-reboot-recovery';
      let stopRequested = false;
      globalThis.smeTestProviderCapabilities = { native_json_schema: true };
      const requiredOwners = reviewMode ? ['A', 'B', 'C', 'D', 'E', 'F'] : ['A', 'B', 'C'];
      const range = { start: 0, end: 19 };
      const firstReply = { records: [
        { owner: 'A', type: 'fact', content: 'A keeps a blue bicycle.', source_indices: [1] },
        { owner: 'B', type: 'fact', content: 'B keeps keys by the door.',
          source_indices: invalidCitation ? [null, 3] : outsideCitation ? [3, 20] : [] },
      ], no_update_owners: ['C'] };
      if (reviewMode) {
        firstReply.records.pop();
        firstReply.records.push({ owner: 'C', type: 'fact', content: 'C walks to the store.', source_indices: [2] });
        firstReply.no_update_owners = [];
      }
      if (dispute) {
        firstReply.records[1].source_indices = [3];
        firstReply.records.push({ ...firstReply.records[1], owner: 'C', source_indices: [3, 4] });
        firstReply.no_update_owners = [];
      }
      const requestedScopes = [];
      const writeOwners = [];
      const checkpointFor = (data) => ({ status: 'awaiting_manual_resume', next_source_offset: 0,
        run_manifest: { ...ensureCatchUpRunManifest({ run_id: logical_run_id }, { message_count: 20 }),
          obligation_ledger: data.ledger } });
      const reload = () => {
        rollbackCatchUpTransaction(transaction);
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:owner-recovery' });
      };
      const runOwners = ({ owners, action, prior }) => extractAndStoreMultiOwnerMemories(owners, messages, null, {
        requiredOwners, priorOwnerCoverage: prior,
        executionContext: makeExecutionContext('owner-recovery', action),
        preparePersistencePlan: (owner, records) => {
          const record = records[0];
          const id = `record:${owner}`;
          return createLongtermOwnerPersistencePlan({ plan_id: `plan:${owner}`, owner,
            storage_scope: 'character', status: 'committed', added: 1,
            durable_memories: [{ id, content: record.content }], entity_registry: [],
            candidate_ids: [record._memorize_candidate_id], durable_record_ids: [id],
            durable_record_candidate_map: { [id]: record._memorize_candidate_id } });
        },
        persistenceExecutor: createLongtermOwnerEffectExecutor({
          save_entity_registry: () => assert.fail('no entity writes'),
          save_chat_local_memories: () => assert.fail('no chat-local writes'),
          save_character_memories: async (owner, records) => {
            writeOwners.push(owner);
            metadata.owner_records ??= {};
            metadata.owner_records[owner] = records;
            await saveChatMetadata(context);
          },
        }),
        provider: async (prompt, { providerConstraints }) => {
          requestedScopes.push(owners);
          for (const owner of owners) assert.ok(prompt.includes(`- "${owner}"`));
          const properties = providerConstraints.jsonSchema.properties.records.items.properties;
          assert.deepEqual(properties.owner.enum, owners);
          assert.deepEqual(properties.source_indices, {
            type: 'array', minItems: 1, items: { type: 'integer', minimum: 0, maximum: 19 },
          });
          assert.match(prompt, /numbered excerpt \(0–19\)/);
          if (requestedScopes.length === 1) {
            stopRequested = gracefulCheckpoint;
            return JSON.stringify(firstReply);
          }
          if (reviewMode) {
            assert.deepEqual(owners, requestedScopes.length === 2 ? ['B', 'D', 'E', 'F'] : ['E', 'F']);
            return JSON.stringify({ records: (requestedScopes.length === 2 ? ['B', 'D'] : ['E'])
              .map((owner) => ({ owner, type: 'fact', content: `${owner} keeps keys by the door.`, source_indices: [3] })),
              no_update_owners: [] });
          }
          assert.deepEqual(owners, dispute ? ['B', 'C'] : ['B']);
          if (dispute) {
            assert.match(prompt, /OWNERSHIP REVIEW:.*"owners":\["B","C"\],"source_index":3/);
            return JSON.stringify({ records: [firstReply.records[1]], no_update_owners: ['C'] });
          }
          assert.match(prompt, /OWNER COVERAGE RECOVERY:.*identify the numbered source evidence/);
          if (rebootRecovery && requestedScopes.length === 2) {
            throw Object.assign(new Error('page disappeared before the response'), { code: MEMORY_REQUEST_PAUSED });
          }
          if (recoveredNoUpdate) return JSON.stringify({ records: [], no_update_owners: ['B'] });
          return JSON.stringify({ records: [
            { ...firstReply.records[1], source_indices: exhaustion ? [] : [3] },
            ...(exhaustion ? [] : [{ owner: 'Elsewhere', content: 'Unassignable extra record.', source_indices: [3] }]),
          ], no_update_owners: [] });
        },
      });
      let first;
      if (gracefulCheckpoint) {
        const schedule = await createMemorizeRecoveryScheduler().runOutcomes({
          cancelled: () => stopRequested, maximum_attempts: 3,
          execute: async ({ action }) => {
            first = await runOwners({ owners: requiredOwners, action });
            return first;
          },
        });
        assert.equal(schedule.decision, 'cancelled');
        assert.deepEqual(requestedScopes, [requiredOwners]);
      } else {
        first = await runOwners({ owners: requiredOwners, action: 'dispatch_provider_request' });
      }
      assert.equal(first.kind, 'partial_recoverable');
      assert.deepEqual(writeOwners, reviewMode ? ['A', 'C'] : ['A']);
      const work = () => selectMemorizeSourceTierWork(metadata.ledger, range, ['longterm']).longterm.obligation;
      const firstLeaf = saved.ledger.obligations[work().obligation_id];
      assert.equal(firstLeaf.lifecycle.unresolved_fragment_ids.length, reviewMode ? 0 : dispute ? 2 : 1);
      const firstFragment = firstLeaf.lifecycle.unresolved_fragment_ids[0];
      if (!reviewMode) assert.ok(firstFragment.endsWith(dispute ? ':cross_owner_duplicate_assignment'
        : invalidCitation ? ':invalid_source_provenance'
        : outsideCitation ? ':source_provenance_outside_window' : ':missing_source_provenance'));
      reload();
      const resume = () => {
        const selected = work();
        const capsule = metadata.ledger.execution_kernel.recovery_capsules[selected.obligation_id];
        const action = selectMemorizeRecoveryAction(selected.next_eligible_action, capsule);
        const { eligibility } = evaluateCatchUpResumePreflight(checkpointFor(metadata), metadata);
        assert.equal(eligibility.next_eligible_action, 'recover_missing_owner_coverage');
        assert.equal(action.next_action, eligibility.next_eligible_action);
        return runOwners({ owners: action.owner_subset, action: action.next_action, prior: capsule.owner_coverage });
      };
      if (rebootRecovery) {
        await assert.rejects(resume(), { code: MEMORY_REQUEST_PAUSED });
        assert.equal(saved.ledger.obligations[firstLeaf.obligation_id].current_state, 'provider_running');
        reload();
        rollbackCatchUpTransaction(transaction);
        metadata = context.chatMetadata[META_KEY];
        metadata.catch_up_checkpoint = { ...checkpointFor(metadata), status: 'in_progress',
          controller_heartbeat: { terminal: false, controller_invocation_id: 'owner-recovery',
            last_progress_at: 1000, page_owner_lease: true } };
        const repaired = await recoverMemorizeStartup({
          load: () => metadata, exclusive: true,
          persist: async (proposal) => {
            transaction = beginCatchUpTransaction(context, { phase: 'startup_recovery' });
            metadata = proposal;
            metadata.ledger = metadata.catch_up_checkpoint.run_manifest.obligation_ledger;
            context.chatMetadata[META_KEY] = metadata;
            await saveChatMetadata(context);
            await commitCatchUpTransaction(transaction);
          },
        });
        assert.equal(repaired.authority.next_executable_action, 'recover_missing_owner_coverage');
        assert.deepEqual(writeOwners, ['A']);
        reload();
      }
      const second = await resume();
      if (reviewMode) {
        assert.equal(second.kind, 'partial_recoverable');
        assert.equal((await resume()).kind, 'partial_recoverable');
        reload();
        const leafId = firstLeaf.obligation_id;
        const leaf = metadata.ledger.obligations[leafId];
        assert.equal(applyMemorizeLifecycleEvent(metadata.ledger, leaf, {
          type: 'recovery_paused', reason_code: 'logical_obligation_attempt_budget_exhausted',
          next_action: 'recover_missing_owner_coverage',
        }).applied, true);
        const checkpoint = metadata.catch_up_checkpoint = { ...checkpointFor(metadata),
          run_id: logical_run_id, status: 'blocked_reconciliation_required' };
        const { authority, eligibility } = evaluateCatchUpResumePreflight(checkpoint, metadata);
        assert.equal(eligibility.next_eligible_action, REVIEW_EXHAUSTED_OWNERS);
        assert.equal(authority.provider_call_permitted, false);
        assert.deepEqual(authority.review_owners, ['F']);
        const panel = selectRecoveryPresentation({ checkpoint, recovery: { authoritative_recovery: authority },
          resumeEligibility: eligibility });
        assert.equal(panel.disabled, false);
        assert.equal(panel.auto_resume_eligible, false);
        assert.match(panel.status_text, /F, messages 1–20/);
        assert.equal(selectAutomaticMemorizeContinuation({ metadata, runId: logical_run_id }), null);
        const review = prepareOwnerReview(metadata.ledger, leafId, messages);
        assert.equal(review.decisions[0].needs_confirmation, !localReview);
        if (!localReview) {
          assert.equal(applyOwnerReview(metadata.ledger, review, messages).status, 'rejected');
          assert.equal(applyOwnerReview(metadata.ledger, review, messages, ['B']).status, 'rejected');
        }
        const changed = messages.map((message, i) => i ? message : { ...message, mes: 'changed' });
        assert.equal(applyOwnerReview(metadata.ledger, review, changed, ['F']).status, 'rejected');
        const prior = structuredClone(metadata.ledger.obligations[leafId]);
        await persist(() => {
          const result = applyOwnerReview(metadata.ledger, review, messages, localReview ? [] : ['F']);
          assert.equal(result.status, 'applied');
          metadata.ledger = checkpoint.run_manifest.obligation_ledger = result.aggregate;
          metadata.live_memory_health.provider_attempt_audit.obligations[leafId].terminal_outcome = 'operational_pause';
          reconcileProviderRecoveryWindowsFromLedger(metadata, result.aggregate);
        }, 'local_owner_review');
        reload();
        const completed = metadata.ledger.obligations[leafId];
        assert.equal(completed.checkpoint_eligible, true);
        assert.deepEqual(completed.lifecycle, prior.lifecycle);
        assert.deepEqual(completed.budget_state, prior.budget_state);
        assert.equal(completed.metrics.owner_review.decisions[0].method, localReview ? 'local_applicability' : 'operator_confirmed');
        assert.equal(metadata.live_memory_health.provider_attempt_audit.obligations[leafId].terminal_outcome, 'completed');
        assert.equal(metadata.ledger.execution_kernel.recovery_capsules[leafId], undefined);
        assert.equal(validateMemorizeExecutionAggregate(metadata.ledger).valid, true);
        assert.equal(work().safely_committed, true);
        assert.equal(requestedScopes.length, 3);
        assert.deepEqual(writeOwners, ['A', 'C', 'B', 'D', 'E']);
        assert.equal(applyOwnerReview(metadata.ledger, review, messages, ['F']).status, 'rejected');
        stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint,
          { source_message_count: 20, chunk_size: 20, enabled_tiers: ['longterm'] });
        assert.equal(metadata.catch_up_checkpoint.next_source_offset, 20);
        return;
      }
      if (exhaustion) {
        assert.equal(second.kind, 'partial_recoverable');
        assert.equal((await resume()).kind, 'partial_recoverable');
        reload();
        const checkpoint = checkpointFor(metadata);
        // Retention of diagnostics cannot reset a durable transmission budget.
        metadata.live_memory_health.provider_attempt_audit.recent_attempts = [];
        const { eligibility, authority } = evaluateCatchUpResumePreflight(checkpoint, metadata);
        assert.equal(eligibility.eligible, false);
        assert.equal(eligibility.reason, 'logical_obligation_attempt_budget_exhausted');
        assert.equal(authority.next_executable_action, null);
        metadata.catch_up_checkpoint = checkpoint;
        const projection = projectCatchUpRecoveryDiagnostics({ metadata });
        assert.equal(projection.resumable, false);
        assert.equal(deriveRunStatus({ catch_up_recovery: projection }).outcome_status, 'blocked');
        const local = structuredClone(metadata);
        const localLeaf = local.catch_up_checkpoint.run_manifest.obligation_ledger.obligations[work().obligation_id];
        assert.equal(applyMemorizeLifecycleEvent(local.catch_up_checkpoint.run_manifest.obligation_ledger, localLeaf, {
          type: 'recovery_required', exact_reason_code: 'local_persistence_replay_required',
          next_eligible_action: 'apply_journaled_provider_completion',
        }).applied, true);
        const localEligibility = evaluateCatchUpResumePreflight(local.catch_up_checkpoint, local);
        assert.equal(localEligibility.eligibility.next_eligible_action, 'apply_journaled_provider_completion');
        assert.equal(localEligibility.authority.provider_call_permitted, false);
        const stopped = await runOwners({ owners: ['B'], action: 'dispatch_provider_request' });
        assert.equal(stopped.kind, 'policy_paused');
        assert.equal(stopped.provider_call_required, false);
        assert.deepEqual(requestedScopes, [requiredOwners, ['B'], ['B']]);
        assert.deepEqual(writeOwners, ['A']);
        assert.equal(metadata.ledger.obligations[work().obligation_id].budget_state.transmitted_attempt_ids.length, 3);
      } else {
        assert.equal(second.kind, recoveredNoUpdate ? 'complete_no_update' : 'complete');
        assert.deepEqual(requestedScopes, rebootRecovery ? [requiredOwners, ['B'], ['B']]
          : [requiredOwners, dispute ? ['B', 'C'] : ['B']]);
        assert.deepEqual(writeOwners, recoveredNoUpdate ? ['A'] : ['A', 'B']);
        const leaf = saved.ledger.obligations[firstLeaf.obligation_id];
        assert.equal(leaf.checkpoint_eligible, true);
        assert.deepEqual(leaf.lifecycle.unresolved_fragment_ids, []);
        assert.deepEqual(recoveredNoUpdate ? leaf.lifecycle.explicit_no_update_fragment_ids
          : leaf.lifecycle.recovered_fragment_ids, firstLeaf.lifecycle.unresolved_fragment_ids);
        assert.equal(saved.ledger.execution_kernel.recovery_capsules[leaf.obligation_id], undefined);
        assert.equal(projectMemorizeObligationLedger(saved.ledger).invariants.valid, true);
        metadata.catch_up_checkpoint = checkpointFor(metadata);
        stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint,
          { source_message_count: 20, chunk_size: 20, enabled_tiers: ['longterm'] });
        await saveChatMetadata(context);
        await commitCatchUpTransaction(transaction);
        assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
        assert.equal(inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
          provider_audit: saved.live_memory_health.provider_attempt_audit }).consistent, true);
      }
      return;
    }
    const recordId = 'saved-bicycle';
    let failOwnerWrite = producesRecord && !reconcileJournal;
    const writeFailure = new Error('scripted owner storage failure');
    const singleSourceRecovery = mode.startsWith('structural-ladder-unit-');
    const longtermMessages = singleSourceRecovery ? messages.slice(0, 12) : messages;
    if (splitResume) {
      globalThis.smeTestProviderCapabilities = { native_json_schema: true };
      const session = { logical_run_id, obligation_id: 'committed-session', tier: 'session',
        owner: null, source_range: { start: 0, end: 19, message_count: 20 } };
      applyMemorizeLifecycleEvent(metadata.ledger, session, { type: 'obligation_registered' });
      applyMemorizeLifecycleEvent(metadata.ledger, session, {
        type: 'leaf_coverage_completed', verified_coverage: true, explicit_no_update: true,
      });
    }
    const runLongterm = (page, action) => extractAndStoreMultiOwnerMemories(['A', 'B'], longtermMessages, null, {
      shouldStopBeforeNextAction: () => splitResume && !access && !page && calls === 2,
      executionContext: makeExecutionContext(page, action),
      preparePersistencePlan: (owner, records) => {
        assert.ok(producesRecord || splitResume);
        assert.equal(owner, 'A');
        assert.equal(records.length, 1);
        const record = records[0];
        assert.match(record.content, /blue bicycle/);
        return createLongtermOwnerPersistencePlan({ plan_id: 'test-owner-plan', owner,
          storage_scope: 'character', status: 'committed', added: 1,
          durable_memories: [{ id: recordId, content: record.content }],
          entity_registry: [{ id: 'entity-bicycle', name: 'Bicycle', type: 'object', aliases: [] }],
          candidate_ids: [record._memorize_candidate_id], durable_record_ids: [recordId],
          durable_record_candidate_map: { [recordId]: record._memorize_candidate_id } });
      },
      persistenceExecutor: createLongtermOwnerEffectExecutor({
        save_entity_registry: saveCharacterEntityRegistry,
        save_chat_local_memories: () => assert.fail('expected card-scoped write'),
        save_character_memories: async (_owner, records) => {
          if (failOwnerWrite) throw writeFailure;
          metadata.saved_records = records;
          await saveChatMetadata(context);
        },
      }),
      provider: async (prompt, { providerConstraints }) => {
        calls++;
        if (malformedLongTerm) {
          const running = Object.values(saved.ledger.obligations).find((leaf) =>
            leaf.tier === 'longterm' && leaf.current_state === 'provider_running');
          const recovering = partialChild && calls === 3;
          if (splitResume) assert.deepEqual(providerConstraints.jsonSchema.properties.records.items.properties.owner.enum,
            recovering ? ['B'] : ['A', 'B']);
          const ranges = [[0, 19], [0, 9], ...(partialChild ? [[0, 9]] : []), [10, 19]];
          assert.deepEqual([running.source_range.start, running.source_range.end], ranges[Math.min(calls - 1, ranges.length - 1)]);
          if (access && calls >= 3 && (calls === 3 || mode === 'split-access-limit')) {
            throw Object.assign(new Error('denied'), { status: 403 });
          }
          if (partialChild && calls === 2) return JSON.stringify({
            records: [{ owner: 'A', type: 'fact', content: 'A keeps a blue bicycle.',
              source_indices: [1], importance: 2, expiration: 'permanent' }],
            no_update_owners: [],
          });
          if (recovering) {
            assert.match(prompt, /OWNER COVERAGE RECOVERY/);
            return JSON.stringify({ records: [], no_update_owners: ['B'] });
          }
          return calls === 1 ? 'malformed multi-owner reply' : didReply;
        }
        assert.equal(Object.values(saved.ledger.obligations)[0].current_state, 'provider_running');
        if (coalesced) {
          assert.equal(saved.await_point, 'provider_request');
          assert.deepEqual(saved.ledger.execution_kernel.action_receipts.map((r) => r.phase),
            ['action_selected', 'action_started', 'provider_attempt_registered', 'provider_request_started']);
          const timing = getMemorizeTiming(logical_run_id);
          assert.equal(timing.staged_progress_updates, 5);
          assert.equal(timing.totals.chat_save.count, transaction.durableCheckpointCount);
          assert.ok(timing.totals.local_processing.count > 0);
          assert.equal(transaction.durableCheckpointCount, 3);
        }
        assert.equal(saved.live_memory_health.provider_attempt_audit.recent_attempts[0].transmission_started, true);
        if (rejectTransport && calls === 1) throw Object.assign(new Error('private provider body'), { status: refusal ? 403 : 503 });
        return didReply;
      },
    });
    const run = runLongterm();
    if (mode === 'coalesced-dispatch-failure') {
      await assert.rejects(run, { code: 'SME_CHAT_SAVE_HTTP_ERROR' });
      assert.equal(calls, 0);
      assert.equal(Object.values(saved.ledger.obligations)[0].current_state, 'provider_registered');
      assert.equal(saved.live_memory_health.provider_attempt_audit.recent_attempts[0].transmission_started, false);
      assert.deepEqual(context.chatMetadata[META_KEY], saved);
      return;
    } else if (rejectReceipt) {
      await assert.rejects(run, (error) => error === failure && error.sme_origin !== 'provider_transport');
    } else if (rejectTransport) {
      await assert.rejects(run, (error) => error.status === (refusal ? 403 : 503));
      assert.equal(calls, 1);
      const journal = exportProviderCompletionJournal(saved);
      assert.equal(journal.entries[0].ledger_transition.status, 'applied_verified');
      assert.equal(inspectProviderCompletionConsistency({
        metadata: saved, ledger: saved.ledger, provider_audit: saved.live_memory_health.provider_attempt_audit,
      }).consistent, true);
      if (refusal) {
        assert.equal(journal.entries[0].transport_failure.http_status, 403);
        assert.equal(saved.live_memory_health.provider_attempt_audit.recent_attempts[0].recoverable, false);
        const work = selectMemorizeSourceTierWork(structuredClone(saved.ledger), { start: 0, end: 19 }, ['longterm', 'session']);
        assert.equal(work.longterm.obligation.current_state, 'blocked');
        assert.equal(work.longterm.obligation.reason_code, 'provider_http_403');
        assert.equal(work.longterm.dispatch, false);
        assert.equal(work.session.dispatch, false);
        return;
      }
      const report = selectDiagnosticsProjection({ current: {
        catch_up_recovery: { available: true, resumable: true, resume_can_make_progress: true,
          next_eligible_recovery_action: 'dispatch_provider_request', safely_committed_offset: 0 },
        provider_completion_journal: journal,
      } });
      assert.equal(report.root_error.code, 'provider_http_503');
      assert.equal(report.root_error.failure_stage, 'provider_request');
      assert.equal(report.provider_attempt_evidence.transport_failure.http_status, 503);
      assert.equal(report.committed_coverage.safely_committed_offset, 0);
      assert.doesNotMatch(JSON.stringify(report), /private provider body/);
      rollbackCatchUpTransaction(transaction);
      metadata = structuredClone(saved);
      context = { ...context, chatMetadata: { [META_KEY]: metadata } };
      globalThis.smeTestExtractionContext = context;
      transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:longterm-resumed' });
      const range = { start: 0, end: 19 };
      const work = selectMemorizeSourceTierWork(metadata.ledger, range, ['longterm']);
      assert.equal(work.longterm.dispatch, true);
      assert.equal(work.longterm.obligation.next_eligible_action, 'dispatch_provider_request');
      assert.equal((await runLongterm('longterm-resumed')).kind, 'complete_no_update');
      metadata.catch_up_checkpoint = { run_manifest: { logical_run_id,
        source_window: { message_count: 20 }, obligation_ledger: metadata.ledger } };
      stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, {
        source_message_count: 20, chunk_size: 20, enabled_tiers: ['longterm'],
      });
      await saveChatMetadata(context);
      await commitCatchUpTransaction(transaction);
      assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
      assert.equal(calls, 2);
      assert.equal(selectMemorizeSourceTierWork(saved.ledger, range, ['longterm']).longterm.dispatch, false);
      assert.equal(exportProviderCompletionJournal(saved).entries
        .find((item) => item.transport_failure).ledger_transition.status, 'applied_verified');
      return;
    } else {
      let outcome;
      if (failOwnerWrite) {
        await assert.rejects(run, (error) => error.cause === writeFailure || error === writeFailure);
        const range = { start: 0, end: longtermMessages.length - 1 };
        assert.equal(selectMemorizeSourceTierWork(saved.ledger, range, ['longterm'])
          .longterm.obligation.next_eligible_action, 'apply_journaled_provider_completion');
          assert.equal(loadCharacterEntityRegistry('A')[0].id, 'entity-bicycle');
          if (coalesced) {
            const counts = getMemorizeTiming(logical_run_id).checkpoint_callbacks;
            assert.ok(counts.provider_await_point.staged > 1);
            assert.equal(counts.provider_await_point.saved, 0);
          }
        rollbackCatchUpTransaction(transaction);
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:owner-replay' });
        failOwnerWrite = false;
        outcome = await runLongterm('owner-replay', 'apply_journaled_provider_completion');
      } else if (access) await assert.rejects(run, { sme_reason_code: 'provider_http_403' });
      else outcome = await run;
      if (splitResume) {
        if (!access) assert.equal(outcome.kind, 'policy_paused');
        assert.equal(calls, access ? 3 : 2);
        rollbackCatchUpTransaction(transaction);
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        const root = Object.values(metadata.ledger.obligations).find(item => item.tier === 'longterm' && !item.parent_obligation_id);
        const children = root.expected_child_obligation_ids.map(id => metadata.ledger.obligations[id]);
        const first = children[0];
        if (mode === 'split-budget') first.budget_state.transmitted_attempt_ids.push('prior-2', 'prior-3');
        const checkpoint = { status: 'blocked_reconciliation_required', run_id: logical_run_id,
          next_source_offset: 0,
          run_manifest: { ...ensureCatchUpRunManifest({ run_id: logical_run_id }, { message_count: 20 }),
            obligation_ledger: metadata.ledger } };
        if (access) {
          metadata.catch_up_checkpoint = checkpoint;
          const verify = (probe, isCurrent = () => true) => verifyProviderAccess({ context, probe, isCurrent });
          const read = () => evaluateCatchUpResumePreflight(metadata.catch_up_checkpoint, metadata);
          assert.equal(read().eligibility.eligible, false);
          assert.equal(read().access_check.leaf_id, children[1].obligation_id);
          const presentation = () => {
            const recovery = projectCatchUpRecoveryDiagnostics({ metadata });
            return selectRecoveryPresentation({ checkpoint: metadata.catch_up_checkpoint,
              recovery, resumeEligibility: recovery.resume_preflight });
          };
          assert.equal(presentation().label, 'Check Provider Access');
          assert.equal(presentation().auto_resume_eligible, false);
          const original = context.chat[10].mes;
          context.chat[10].mes = 'changed while blocked';
          assert.equal(await verify(() => assert.fail('changed source')), 'unavailable');
          context.chat[10].mes = original;
          assert.equal(await verify(async () => false), 'denied');
          let current = true;
          assert.equal(await verify(async () => { current = false; return true; }, () => current), 'stale');
          assert.equal(read().eligibility.eligible, false);
          const hostSave = globalThis.fetch;
          globalThis.fetch = async () => ({ ok: false, status: 500, headers: new Headers() });
          try {
            await assert.rejects(verify(async () => true), { code: 'SME_CHAT_SAVE_HTTP_ERROR' });
          } finally {
            globalThis.fetch = hostSave;
          }
          metadata = context.chatMetadata[META_KEY];
          assert.equal(read().eligibility.eligible, false);
          assert.equal(getActiveCatchUpTransactionSnapshot(), null);
          for (let attempt = 1; attempt <= 2; attempt++) {
            assert.equal(read().access_check.transmissions, attempt);
            assert.equal(await verify(async () => true), 'verified');
            metadata = structuredClone(saved);
            context.chatMetadata[META_KEY] = metadata;
            metadata.ledger = metadata.catch_up_checkpoint.run_manifest.obligation_ledger;
            assert.equal(read().eligibility.eligible, true);
            assert.equal(presentation().label, 'Resume Incomplete Run');
            assert.equal(presentation().auto_resume_eligible, false);
            assert.equal(calls, attempt + 2);
            const work = selectMemorizeSourceTierWork(metadata.ledger, { start: 0, end: 19 }, ['longterm', 'session']);
            assert.equal(work.session.dispatch, false);
            assert.equal(work.longterm.obligation.next_eligible_action, 'aggregate_completed_children');
            transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:access-reload' });
            const resumed = runLongterm('access-reload', work.longterm.obligation.next_eligible_action);
            if (mode === 'split-access') {
              assert.equal((await resumed).kind, 'complete');
              assert.equal(calls, 4);
              assert.equal(metadata.ledger.obligations[root.obligation_id].checkpoint_eligible, true);
              assert.equal(metadata.ledger.obligations[children[1].obligation_id].budget_state.transmitted_attempt_ids.length, 2);
              return;
            }
            await assert.rejects(resumed, { sme_reason_code: 'provider_http_403' });
            rollbackCatchUpTransaction(transaction);
            metadata = structuredClone(saved);
            context.chatMetadata[META_KEY] = metadata;
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            metadata.catch_up_checkpoint.status = 'blocked_reconciliation_required';
          }
          assert.equal(read().access_check, null);
          assert.equal(await verify(() => assert.fail('budget exhausted')), 'unavailable');
          assert.equal(calls, 5);
          return;
        }
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:split-reload' });
        const before = { ...snapshotMemorizeResumeProgress({ checkpoint, ledger: metadata.ledger }),
          action_handler_revision: 1 };
        checkpoint.resume_progress = deriveMemorizeResumeProgress(before, before, { exact_blocker: 'kernel_action_mismatch' });
        const { eligibility, authority } = evaluateCatchUpResumePreflight(checkpoint, metadata);
        assert.equal(eligibility.eligible, true, JSON.stringify(eligibility));
        assert.equal(authority.provider_call_permitted, mode !== 'split-budget');
        const work = selectMemorizeSourceTierWork(metadata.ledger, { start: 0, end: 19 }, ['longterm', 'session']);
        assert.equal(work.longterm.obligation.next_eligible_action, 'aggregate_completed_children');
        assert.equal(work.session.dispatch, false);
        assert.equal(work.session.obligation.safely_committed, true);
        const pending = mode === 'split-completed' ? children[1] : first;
        assert.deepEqual(resolveLongtermLeafWindow(metadata.ledger, root.obligation_id,
          pending.obligation_id, messages), mode === 'split-completed' ? messages.slice(10) : messages.slice(0, 10));
        assert.equal(resolveLongtermLeafWindow(metadata.ledger, root.obligation_id, pending.obligation_id,
          [{ ...messages[0], mes: 'changed' }, ...messages.slice(1)]), null);
        const originalFingerprint = children[1].source_fingerprint;
        children[1].source_fingerprint = 'invalid';
        assert.equal(evaluateCatchUpResumePreflight(checkpoint, metadata).eligibility.eligible, false);
        await assert.rejects(runLongterm('invalid-child', 'aggregate_completed_children'),
          { code: 'SME_LONGTERM_CHILD_SOURCE_MISMATCH' });
        assert.equal(calls, 2);
        children[1].source_fingerprint = originalFingerprint;
        const result = await runLongterm('split-reload', 'aggregate_completed_children');
        if (mode === 'split-budget') {
          assert.equal(eligibility.next_eligible_action, REVIEW_EXHAUSTED_OWNERS);
          assert.equal(result.kind, 'policy_paused');
          assert.equal(result.reason_code, 'logical_obligation_attempt_budget_exhausted');
          assert.equal(first.budget_state.transmitted_attempt_ids.length, 3);
          assert.equal(calls, 2);
          const window = resolveLongtermLeafWindow(metadata.ledger, root.obligation_id, first.obligation_id, messages);
          const review = prepareOwnerReview(metadata.ledger, first.obligation_id, window);
          assert.ok(review);
          const reviewed = applyOwnerReview(metadata.ledger, review, window,
            review.decisions.filter(item => item.needs_confirmation).map(item => item.owner));
          assert.equal(reviewed.status, 'applied');
          metadata.ledger = reviewed.aggregate;
          aggregateMemorizeObligationParents(metadata.ledger);
          assert.equal(metadata.ledger.obligations[root.obligation_id].checkpoint_eligible, false);
          assert.equal(metadata.ledger.obligations[first.obligation_id].checkpoint_eligible, true);
          assert.equal(calls, 2);
          return;
        }
        assert.equal(result.kind, 'complete');
        assert.equal(calls, mode === 'split-completed' ? 3 : 4);
        assert.deepEqual([root, ...children].map(item =>
          metadata.ledger.obligations[item.obligation_id].budget_state.transmitted_attempt_ids.length),
        [1, mode === 'split-completed' ? 1 : 2, 1]);
        assert.equal(projectMemorizeObligationLedger(metadata.ledger).invariants.valid, true);
        assert.equal(metadata.ledger.obligations[root.obligation_id].checkpoint_eligible, true);
        metadata.catch_up_checkpoint = checkpoint;
        checkpoint.run_manifest.obligation_ledger = metadata.ledger;
        stageMemorizeSourceCheckpoint(checkpoint, {
          source_message_count: 20, chunk_size: 20, enabled_tiers: ['longterm', 'session'],
        });
        await saveChatMetadata(context);
        await commitCatchUpTransaction(transaction);
        assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
        assert.equal(saved.saved_records?.length ?? 0, mode === 'split-completed' ? 0 : 1);
        return;
      }
      if (mode === 'coalesced-progress') {
        const counts = getMemorizeTiming(logical_run_id).checkpoint_callbacks;
        assert.equal(counts.memorize_action_receipt.saved, 0);
        assert.equal(counts.memorize_action_receipt.staged, 5);
        assert.equal(saved.ledger.execution_kernel.action_receipts.at(-1).phase, 'provider_response_received');
      }
      assert.equal(outcome.kind, producesRecord || malformedLongTerm ? 'complete' : 'complete_no_update');
      if (malformedLongTerm) {
        const result = reconcileMemorizeLifecycleFromJournal(metadata.ledger, {
          logical_run_id, journal: metadata.provider_completion_journal,
          provider_attempts: metadata.live_memory_health.provider_attempt_audit, source_message_count: 20,
        });
        assert.equal(result.mutations, 0);
        assert.equal(result.safe_resume_offset, 20);
        metadata.ledger = result.ledger;
      }
      const checkpoint = { run_manifest: { logical_run_id,
        source_window: { message_count: 20 }, obligation_ledger: malformedLongTerm ? metadata.ledger : saved.ledger } };
      metadata.catch_up_checkpoint = checkpoint;
      const enabled_tiers = producesRecord ? ['longterm', 'session'] : ['longterm'];
      const coverageOptions = { source_message_count: 20, chunk_size: 20, enabled_tiers };
      stageMemorizeSourceCheckpoint(checkpoint, coverageOptions);
      await saveChatMetadata(context);
      await commitCatchUpTransaction(transaction);
      assert.equal(saved.catch_up_checkpoint.next_source_offset, producesRecord ? 0 : 20);
      assert.equal(selectMemorizeSourceTierWork(
        saved.catch_up_checkpoint.run_manifest.obligation_ledger,
        { start: 0, end: longtermMessages.length - 1 }, ['longterm']).longterm.dispatch, false);
      if (malformedLongTerm) {
        const reloaded = structuredClone(saved);
        const parent = exportProviderCompletionJournal(reloaded).entries
          .find((entry) => entry.terminal_outcome === 'malformed_output');
        assert.equal(parent.persistence.status, 'not_required');
        assert.deepEqual(parent.persistence.durable_record_ids, []);
        assert.equal(parent.ledger_transition.status, 'applied_verified');
        assert.equal(parent.ledger_transition.disposition, 'pending_recovery');
        assert.equal(parent.logical_completed_at, null);
        const inspect = (data, ledger) => inspectProviderCompletionConsistency({
          metadata: data, ledger, provider_audit: data.live_memory_health.provider_attempt_audit,
        });
        assert.equal(inspect(reloaded, reloaded.ledger).consistent, true);
        const report = selectDiagnosticsProjection({ completedRun: {
          status: 'completed', logical_run: { logical_run_id, source_window: { message_count: 20 },
            cumulative_committed_count: 20, terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
          provider_completion_journal: { ...exportProviderCompletionJournal(reloaded),
            reconciliation: inspect(reloaded) },
        } });
        assert.equal(report.diagnostic_type, 'memorize_chat_run');
        assert.equal(report.provider_completion_journal.reconciliation.consistent, true);
        const missingWrite = structuredClone(reloaded);
        const child = report.provider_completion_journal.entries
          .find((entry) => entry.child_obligation_id !== entry.root_obligation_id);
        const childEntry = missingWrite.provider_completion_journal.entries[child.attempt_id];
        childEntry.persistence = { status: 'not_required', durable_record_ids: [] };
        assert.ok(inspect(missingWrite).violations.some((item) => item.attempt_id === child.attempt_id
          && item.code === 'terminal_attempt_missing_persistence_disposition'));
        assert.equal(calls, 3);
        assert.equal(reloaded.saved_records, undefined);
        return;
      }
      if (producesRecord) {
        assert.deepEqual(saved.saved_records, [{ id: recordId, content: 'A keeps a blue bicycle.' }]);
        assert.ok(Object.values(saved.provider_completion_journal.entries)[0]
          .persistence.durable_record_ids.includes(recordId));
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:reloaded' });
        const range = { start: 0, end: longtermMessages.length - 1 };
        const work = selectMemorizeSourceTierWork(metadata.ledger, range, enabled_tiers);
        assert.equal(work.longterm.dispatch, false);
        assert.equal(work.session.dispatch, true);
        let sessionCalls = 0;
        if (reconcileJournal) {
          const content = 'A left the spare key on the kitchen table.';
          metadata.sessionMemories = [{ id: 'already-saved-session', type: 'detail', content,
            ts: 1, consolidated: false, expiration: 'session' }];
          globalThis.smeTestSessionProvider = async () => {
            sessionCalls++;
            return `[detail:2:session:sources=3] ${content}`;
          };
          globalThis.smeTestRejectExistingSessionDuplicate = verifierDuplicate;
          try {
            assert.equal(await extractSessionMemories(messages, null, {
              executionContext: makeExecutionContext('journal-reconciliation'),
            }), 0);
          } finally {
            delete globalThis.smeTestRejectExistingSessionDuplicate;
          }
          const findEntries = (data) => data.provider_completion_journal.order
            .map((id) => data.provider_completion_journal.entries[id])
            .filter((entry) => entry.ledger_transition?.command_id && entry.terminal_outcome === 'completed');
          const entries = findEntries(metadata);
          assert.equal(entries.length, 2, JSON.stringify(Object.values(metadata.provider_completion_journal.entries)
            .map(({ tier, terminal_outcome, ledger_transition }) => ({ tier, terminal_outcome, ledger_transition }))));
          const longTerm = entries.find((entry) => entry.tier === 'longterm');
          const session = entries.find((entry) => entry.tier === 'session');
          assert.deepEqual(longTerm.validated_record_identities, [],
            'multi-owner persistence proves mappings by its command, not by duplicate row-shaped audit data');
          assert.equal(longTerm.durable_record_candidate_mappings[recordId] != null, true);
          assert.equal(session.terminal_outcome, 'completed');
          assert.equal(session.ledger_transition.disposition, 'explicit_no_update');
          assert.equal(session.persistence.status, 'not_needed');
          assert.equal(session.manifest_transition.disposition, 'explicit_no_update');
          assert.equal(session.parser_accepted_candidate_ids.length, 1);
          assert.deepEqual(session.validation_accepted_candidate_ids, verifierDuplicate ? [] : session.parser_accepted_candidate_ids);
          assert.deepEqual(session.validation_rejected_candidate_ids, verifierDuplicate ? session.parser_accepted_candidate_ids : []);
          assert.equal(longTerm.manifest_transition.disposition, 'leaf_covered');
          const reconcile = (data) => reconcileMemorizeLifecycleFromJournal(data.ledger, {
            logical_run_id, journal: data.provider_completion_journal,
            provider_attempts: data.live_memory_health.provider_attempt_audit,
            source_message_count: 20,
          });
          const verifiedBefore = structuredClone(entries.map((entry) => entry.ledger_transition));
          const first = reconcile(metadata); // Same reconciliation as a production chunk boundary.
          assert.equal(first.mutations, 0);
          assert.equal(first.journal_receipt_mutations, 0);
          assert.deepEqual(entries.map((entry) => entry.ledger_transition), verifiedBefore);
          metadata.catch_up_checkpoint.run_manifest.obligation_ledger = first.ledger;
          stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
          await saveChatMetadata(context);
          await commitCatchUpTransaction(transaction);
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
          const reloaded = structuredClone(saved);
          const reloadedEntries = findEntries(reloaded);
          for (const entry of reloadedEntries) {
            entry.ledger_transition = { status: 'rejected' };
            entry.manifest_transition = { status: 'pending' };
            entry.logical_completed_at = null;
          }
          const reloadedSession = reloadedEntries.find((entry) => entry.tier === 'session');
          reloadedSession.parser_accepted_candidate_ids = [];
          reloadedSession.validation_rejected_candidate_ids = [];
          const repaired = reconcile(reloaded);
          assert.equal(repaired.mutations, 0);
          assert.equal(repaired.journal_receipt_mutations, 2);
          assert.deepEqual(reloadedEntries.map((entry) => entry.ledger_transition), verifiedBefore);
          assert.deepEqual(reloadedSession.parser_accepted_candidate_ids, session.parser_accepted_candidate_ids);
          assert.deepEqual(reloadedSession.validation_rejected_candidate_ids, session.validation_rejected_candidate_ids);
          const secondPassBefore = structuredClone(reloaded);
          const repeated = reconcile(reloaded);
          assert.equal(repeated.mutations, 0);
          assert.equal(repeated.journal_receipt_mutations, 0);
          assert.deepEqual(reloaded, secondPassBefore);
          const consistencyOf = (data) => inspectProviderCompletionConsistency({
            metadata: data, ledger: data.ledger, provider_audit: data.live_memory_health.provider_attempt_audit,
          });
          const consistency = consistencyOf(reloaded);
          assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
          const projection = selectDiagnosticsProjection({ completedRun: {
            status: 'completed', logical_run: { logical_run_id, source_window: { message_count: 20 },
              cumulative_committed_count: 20, terminal_status: 'completed', terminal_reason_code: 'finalization_committed' },
            provider_completion_journal: { ...exportProviderCompletionJournal(reloaded), reconciliation: consistency },
          } });
          assert.equal(projection.diagnostic_type, 'memorize_chat_run');
          assert.equal(projection.provider_completion_journal.reconciliation.consistent, true);
          assert.ok(projection.provider_completion_journal.entries.every((entry) => entry.ledger_transition.status === 'applied_verified'));
          const lateObservation = structuredClone(reloaded);
          const physical = lateObservation.live_memory_health.provider_attempt_audit.recent_attempts
            .find((attempt) => attempt.attempt_id === session.attempt_id);
          const currentSession = recordProviderCompletion(lateObservation, physical, {
            persistence: { status: 'verified_existing' },
            ledger_transition: { status: 'pending_reconciliation', requested_disposition: 'durably_committed' },
            validation: { status: 'rejected' },
            validation_accepted_candidate_ids: ['stale-observation'],
            validation_rejected_candidate_ids: [],
          });
          assert.equal(currentSession.persistence.status, 'not_needed');
          assert.equal(currentSession.ledger_transition.disposition, 'explicit_no_update');
          assert.equal(currentSession.downstream_cursor, 'fully_terminal');
          assert.equal(currentSession.validation.status, verifierDuplicate ? 'validated_no_update' : 'accepted');
          assert.deepEqual(currentSession.validation_accepted_candidate_ids, session.validation_accepted_candidate_ids);
          assert.deepEqual(currentSession.validation_rejected_candidate_ids, session.validation_rejected_candidate_ids);
          const pruned = structuredClone(reloaded);
          const prunedEntry = findEntries(pruned)[0];
          delete pruned.ledger.execution_kernel.applied_commands[prunedEntry.command_id];
          assert.equal(reconcile(pruned).journal_receipt_mutations, 0);
          assert.equal(consistencyOf(pruned).consistent, true);
          prunedEntry.ledger_transition = { status: 'pending' };
          assert.equal(reconcile(pruned).journal_receipt_mutations, 1);
          assert.equal(prunedEntry.ledger_transition.rejection_reason, 'provider_completion_receipt_unavailable');
          assert.equal(consistencyOf(pruned).consistent, false);
          const contradictory = structuredClone(reloaded);
          findEntries(contradictory)[0].source_fingerprint = 'wrong-source';
          assert.equal(reconcile(contradictory).mutations, 0);
          assert.equal(consistencyOf(contradictory).consistent, false);
          assert.equal(contradictory.provider_completion_journal.entries[longTerm.attempt_id]
            .ledger_transition.rejection_reason, 'provider_completion_receipt_scope_mismatch');
          assert.deepEqual(reloaded.sessionMemories.map((item) => item.id), ['already-saved-session']);
          assert.deepEqual(reloaded.saved_records.map((record) => record.id), [recordId]);
          assert.equal(calls, 1);
          assert.equal(sessionCalls, 1);
          return;
        }
        if (singleSourceRecovery) {
          const exhaustUnitBudget = mode === 'structural-ladder-unit-budget';
          let interruptedUnitOnce = false;
          const sessionRange = { start: 0, end: 11 };
          const transmissions = [];
          const runSession = (page, cancelled) => runSessionActionController({
            read_ledger: () => metadata.ledger, source_range: sessionRange, cancelled,
            extract: (selected) => {
              const window = selected.obligation?.source_range ?? sessionRange;
              return executeSessionTier(messages.slice(window.start, window.end + 1), null, {
                executionContext: makeExecutionContext(page, selected.action, selected),
              }, extractSessionMemories);
            },
            aggregate: () => persist(() => aggregateMemorizeObligationParents(metadata.ledger)),
          });
          const reload = () => {
            rollbackCatchUpTransaction(transaction);
            metadata = structuredClone(saved);
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            context = { ...context, chatMetadata: { [META_KEY]: metadata } };
            globalThis.smeTestExtractionContext = context;
            transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:unit-resume' });
          };
          globalThis.smeTestSessionProvider = async (prompt, { task, responseLength }) => {
            const running = Object.values(saved.ledger.obligations).find((item) =>
              item.tier === 'session' && item.current_state === 'provider_running');
            assert.ok(running, 'each provider call requires a durable reservation');
            const { start, end } = running.source_range;
            transmissions.push([start, end]);
            if (start === 0 && (end === 11 || end === 5)) {
              if (task === 'session-malformed-minimal-record-regeneration') {
                return '[detail:2:session:unknown=1:sources=3] A left the spare key on the kitchen table.';
              }
              if (task === 'session-malformed-structured-json-regeneration') return JSON.stringify({
                records: [{ type: 'detail', content: 'Private fixture record', source_indices: [99] }],
              });
              return '{"items":[]}';
            }
            if (start === end) {
              assert.equal(task, 'session-single-source-decision');
              assert.match(prompt, /RECORD\|type\|supported claim/);
              assert.match(prompt, /Only the source message below is in scope/);
              assert.ok(responseLength <= 256);
              if (exhaustUnitBudget) return 'RECORD|detail|not|a valid decision';
              if (start === 4 && !interruptedUnitOnce) {
                interruptedUnitOnce = true;
                return 'RECORD|detail|not|a valid decision';
              }
              return start === 3 ? 'RECORD|detail|A left the spare key on the kitchen table.' : 'NONE';
            }
            assert.deepEqual([start, end], [6, 11]);
            return 'NONE';
          };
          const before = await runSession('unit-before-reload', () => transmissions.length >= 6);
          assert.notEqual(before.status, 'complete');
          assert.deepEqual(transmissions, [[0, 11], [0, 11], [0, 11], [0, 5], [0, 5], [0, 5]]);
          reload();
          metadata.catch_up_checkpoint.run_id = logical_run_id;
          metadata.catch_up_checkpoint.status = 'blocked_reconciliation_required';
          const eligibility = evaluateCatchUpResumePreflight(metadata.catch_up_checkpoint, metadata).eligibility;
          assert.equal(eligibility.next_eligible_action, 'repartition_session_window');
          assert.equal(eligibility.eligible, true);
          let automaticContinuations = 0;
          const runWithAutomaticRecovery = () => {
            const engine = createMemorizeRunEngine({
              readContinuation: () => selectAutomaticMemorizeContinuation({ metadata, runId: logical_run_id }),
              onContinue: () => { automaticContinuations++; },
            });
            return engine.execute({ mode: 'resume' }, async () => {
              const result = await runSession('automatic-units');
              if (result.status !== 'paused') return result;
              reload();
              metadata.catch_up_checkpoint.run_id = logical_run_id;
              metadata.catch_up_checkpoint.status = 'awaiting_manual_resume';
              return createMemorizeOutcome({ kind: 'paused', resumable: true, reason_code: result.reason_code });
            });
          };
          if (exhaustUnitBudget) {
            assert.equal((await runWithAutomaticRecovery()).kind, 'paused');
            assert.equal(automaticContinuations, 2);
            assert.equal(saved.sessionMemories?.length ?? 0, 0);
            const preflight = evaluateCatchUpResumePreflight(metadata.catch_up_checkpoint, metadata);
            assert.equal(preflight.eligibility.eligible, false, JSON.stringify({
              eligibility: preflight.eligibility, pending: preflight.authority.pending_obligation?.source_range,
              states: Object.values(metadata.ledger.obligations).filter((item) => item.tier === 'session')
                .map((item) => [item.source_range, item.current_state, item.next_eligible_action, item.budget_state]),
            }));
            assert.equal(preflight.eligibility.reason, 'logical_obligation_attempt_budget_exhausted');
            assert.equal((await runSession('blocked-unit')).status, 'paused');
            assert.deepEqual(transmissions.slice(6), [[0, 0], [0, 0], [0, 0]]);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
            const consistency = inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
              provider_audit: saved.live_memory_health.provider_attempt_audit });
            assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
            return;
          }
          const partial = await runSession('unit-before-second-reload', () => transmissions.length >= 10);
          assert.equal(partial.history[0].selected.provider_call_required, false);
          assert.equal(partial.history[0].result.evidence.repartition_plan, 'single_source_leaves');
          assert.deepEqual(saved.sessionMemories[0].source_message_indices, [3]);
          const savedId = saved.sessionMemories[0].id;
          reload();
          assert.equal((await runWithAutomaticRecovery()).value.status, 'complete');
          assert.equal(automaticContinuations, 1);
          assert.deepEqual(transmissions.slice(6), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [4, 4], [5, 5], [6, 11]]);
          assert.deepEqual(saved.sessionMemories.map((record) => record.id), [savedId]);
          const jsonRetry = saved.live_memory_health.provider_attempt_audit.recent_attempts.find((attempt) =>
            attempt.tier === 'session' && attempt.request_kind === 'structured_json_regeneration');
          assert.equal(jsonRetry.rejected_candidate_count, 1);
          assert.deepEqual(jsonRetry.candidate_rejections[0].reason_codes, ['source_provenance_outside_window']);
          assert.equal(JSON.stringify(jsonRetry.candidate_rejections).includes('Private fixture record'), false);
          metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
          stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
          await saveChatMetadata(context);
          await commitCatchUpTransaction(transaction);
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 12);
          const consistency = inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
            provider_audit: saved.live_memory_health.provider_attempt_audit });
          assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
          assert.equal(calls, 1, 'completed Long-Term work must not be repeated');
          return;
        }
        if (repartition) {
          const transmissions = [];
          const parentTransmissions = structuralLadder ? 3 : 2;
          const sessionDiagnostics = {};
          globalThis.smeTestSessionProvider = async (_prompt, { task }) => {
            const running = Object.values(saved.ledger.obligations)
              .find((item) => item.tier === 'session' && item.current_state === 'provider_running');
            assert.ok(running, 'physical dispatch must have a durably registered leaf');
            const { start, end } = running.source_range;
            transmissions.push([start, end, task]);
            if (start === 0 && end === 19) {
              if (transmissions.length === 1) return '{"items":[]}';
              if (structuralLadder) {
                if (transmissions.length === 2) {
                  assert.equal(task, 'session-malformed-structured-json-regeneration');
                  return '{"unexpected_key":"not the requested schema"}';
                }
                assert.equal(transmissions.length, 3, 'no fourth request for the exhausted parent');
                assert.equal(task, 'session-malformed-minimal-record-regeneration');
                return '[detail:2:session:unknown=1:sources=3] A left the spare key on the kitchen table.';
              }
              assert.equal(task, 'session-malformed-structured-json-regeneration');
              return '{"records":[{"type":"detail","content":"A left';
            }
            if (start === 0 && end === 9) {
              return '[detail:2:session:sources=3] A left the spare key on the kitchen table.';
            }
            assert.deepEqual([start, end], [10, 19]);
            return 'NONE';
          };
          const runSession = (page, cancelled) => runSessionActionController({
            read_ledger: () => metadata.ledger, source_range: range, cancelled,
            extract: (selected) => {
              const window = selected.obligation?.source_range ?? range;
              return executeSessionTier(messages.slice(window.start, window.end + 1), null, {
                sessionDiagnostics,
                executionContext: makeExecutionContext(page, selected.action, selected),
              }, extractSessionMemories);
            },
            aggregate: () => persist(() => aggregateMemorizeObligationParents(metadata.ledger)),
          });
          if (interruptedBeforeSplit) {
            await assert.rejects(runSession('repartition'), (error) => error === splitWriteFailure);
          } else {
            const interrupted = await runSession('repartition', () => transmissions.length === parentTransmissions + 1);
            assert.equal(interrupted.status, 'cancelled');
            assert.equal(interrupted.history[0].result.reason_code, 'canonical_recovery_children_declared');
            assert.equal(interrupted.history[0].result.evidence.repartition_reason,
              structuralLadder ? 'invalid_modifier_syntax' : 'truncated_json');
          }
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
          const attempts = saved.live_memory_health.provider_attempt_audit.recent_attempts
            .filter((attempt) => attempt.tier === 'session');
          assert.deepEqual(attempts.slice(0, parentTransmissions).map((attempt) => attempt.malformed_reason),
            structuralLadder ? ['json_returned_instead_of_tagged_records', 'invalid_or_unsupported_json_schema', 'invalid_modifier_syntax']
              : ['json_returned_instead_of_tagged_records', 'truncated_json']);
          assert.ok(attempts.every((attempt) => attempt.terminal_outcome !== 'running'));
          assert.equal(saved.sessionMemories?.length ?? 0, interruptedBeforeSplit ? 0 : 1);
          rollbackCatchUpTransaction(transaction);
          metadata = structuredClone(saved);
          context = { ...context, chatMetadata: { [META_KEY]: metadata } };
          globalThis.smeTestExtractionContext = context;
          transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:child-resume' });
          const localPartition = structuralLadder && interruptedBeforeSplit;
          const checkpoint = { ...metadata.catch_up_checkpoint,
            status: localPartition ? 'blocked_reconciliation_required' : 'awaiting_manual_resume',
            run_manifest: { ...metadata.catch_up_checkpoint.run_manifest, obligation_ledger: metadata.ledger } };
          const { authority, eligibility } = evaluateCatchUpResumePreflight(checkpoint, metadata);
          assert.equal(authority.resume_eligible, true);
          assert.equal(eligibility.next_eligible_action,
            localPartition ? 'repartition_session_window' : 'dispatch_provider_request');
          assert.equal(authority.provider_call_permitted, !localPartition);
          assert.equal(authority.pending_obligation.source_range.start, interruptedBeforeSplit ? 0 : 10);
          assert.equal(selectMemorizeSourceTierWork(metadata.ledger, range, enabled_tiers).longterm.dispatch, false);
          const resumed = await runSession('child-resume');
          assert.equal(resumed.status, 'complete');
          if (localPartition) {
            assert.equal(resumed.history[0].selected.action, 'repartition_session_window');
            assert.equal(resumed.history[0].selected.provider_call_required, false);
            assert.equal(resumed.history[0].result.evidence.producing_attempt_id, attempts[2].attempt_id);
          }
          assert.deepEqual(transmissions.map(([start, end]) => [start, end]),
            [...Array.from({ length: parentTransmissions }, () => [0, 19]), [0, 9], [10, 19]]);
          assert.equal(sessionDiagnostics.malformedOutput, 1,
            'only the malformed primary dispatch is counted, not recovery-only scheduler entry');
          metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
          stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
          await saveChatMetadata(context);
          await commitCatchUpTransaction(transaction);
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
          const consistency = inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
            provider_audit: saved.live_memory_health.provider_attempt_audit });
          assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
          assert.equal(saved.sessionMemories.length, 1);
          assert.deepEqual(saved.saved_records.map((record) => record.id), [recordId]);
          assert.equal(calls, 1);
          return;
        }
        if (responseBoundary) {
          const sessionDiagnostics = {};
          const allRejected = mode.startsWith('response-all-rejected-');
          const invalidShape = mode.endsWith('-shape');
          const plainCitations = mode.startsWith('response-citations-');
          const repairOutcome = mode.replace('response-citations-', '');
          const citedContent = 'A left the spare key on the kitchen table.';
          const duplicateClaims = ['A fixed the front gate.', 'B checked the shed.', 'A bought a red bicycle.', 'B found an old camera.'];
          const malformedClaim = mode.endsWith('-short') ? 'Ford' : `Private long fragment ${'without a sentence boundary '.repeat(12)}${sourceExcerpt}`;
          const claims = ['B took a bicycle to the shed yesterday.', 'A painted the back door green.',
            'B packed the striped lunchbox for the trip.'];
          let citationIds = [];
          globalThis.smeTestSessionProvider = async (prompt, { task }) => {
            sessionCalls++;
            if (sourceShape) {
              assert.equal(sessionCalls, 1, 'shape recovery must not dispatch another provider request');
              return [...duplicateClaims.map((claim) => `[detail:2:session:sources=3] ${claim}`),
                `[detail:2:session:sources=4] ${malformedClaim}`].join('\n');
            }
            if (allRejected) {
              if (task === 'session-citation-repair') {
                assert.equal(invalidShape, false);
                return 'NONE';
              }
              if (sessionCalls > 1) return `[detail:2:session:sources=3] ${citedContent}`;
              if (!invalidShape) return claims.map((claim) => `[detail:2:session] ${claim}`).join('\n');
              return Array.from({ length: 5 }, (_, i) =>
                `[detail:2:session:sources=3] Candidate ${i} ${'one unsupported sentence segment '.repeat(10)}`).join('\n');
            }
            if (plainCitations) {
              if (task === 'session-citation-repair-single-candidate') return 'Malformed retry';
              if (task === 'session-citation-repair') {
                if (repairOutcome === 'none') return 'NONE';
                if (repairOutcome === 'malformed') return 'This is not a citation record';
                if (repairOutcome === 'provider-error') throw new Error('scripted citation provider failure');
                const ids = [...new Set([...prompt.matchAll(/candidate_id=([\w-]+)/g)].map((match) => match[1]))];
                assert.equal(ids.length, 3);
                return ids.slice(0, 2).map((id, index) =>
                  `[detail:2:session:sources=${index + 4}:candidate_id=${id}] ${claims[index]}`).join('\n');
              }
              // An initially cited same-pass duplicate is a separate candidate,
              // not a response failure or another repair submission.
              return [`[detail:2:session:sources=3] ${citedContent}`, `[detail:2:session:sources=3] ${citedContent}`,
                ...claims.map((claim) => `[detail:2:session] ${claim}`)].join('\n');
            }
            if (shapeCitations && task === 'session-citation-repair') {
              citationIds = [...new Set([...prompt.matchAll(/candidate_id=([\w-]+)/g)]
                .map((match) => match[1]).filter((id) => id.includes('-part-')))];
              assert.equal(citationIds.length, 2);
              return citationIds.slice(0, partialShapeCitations ? 1 : 2).map((id, index) =>
                `[detail:2:session:sources=${index + 3}:candidate_id=${id}] ${sentences[index]}`).join('\n');
            }
            if (splitShape) return `[detail:2:session${shapeReplay ? ':sources=3,4' : ''}] ${sentences.join(' ')}`;
            return '[detail:2:session:sources=3] A left the spare key on the kitchen table.';
          };
          const runSession = (page) => runSessionActionController({
            read_ledger: () => metadata.ledger, source_range: range,
            extract: (selected) => executeSessionTier(messages, null, {
              sessionDiagnostics, executionContext: makeExecutionContext(page, selected.action),
            }, extractSessionMemories),
            aggregate: () => assert.fail('single leaf does not aggregate'),
          });
          if (sourceShape) {
            metadata.sessionMemories = duplicateClaims.map((content, i) => ({
              id: `existing-${i}`, type: 'detail', content, ts: 1, consolidated: false, expiration: 'session',
            }));
            globalThis.smeTestRejectExistingSessionDuplicate = true;
            try {
              const result = await runSession('source-excerpt-repair');
              assert.equal(result.status, 'complete');
              assert.equal(result.history[0].result.value.added, 1);
            } finally {
              delete globalThis.smeTestRejectExistingSessionDuplicate;
            }
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
            const publication = await commitMemorizeDiagnostics({ status: 'incomplete',
              sessionExtraction: sessionDiagnostics }, {
              stage: (report) => { metadata.catch_up_diagnostics = report; },
              commit: async () => {
                await saveChatMetadata(context);
                await commitCatchUpTransaction(transaction);
              },
            });
            assert.equal(publication.commit_error, null);
            assert.equal(sessionCalls, 1);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
            const added = saved.sessionMemories.find(({ id }) => id.includes('-source-excerpt'));
            assert.equal(added.content, sourceExcerpt);
            assert.deepEqual(added.source_message_indices, [4]);
            assert.equal(saved.sessionMemories.length, 5);
            const report = selectDiagnosticsProjection({ completedRun: saved.catch_up_diagnostics });
            const extraction = report.sessionExtraction;
            assert.equal(extraction.terminalReconciled, true);
            assert.equal(extraction.terminalDispositions.duplicate_existing, 4);
            const repaired = extraction.session_citation_pipeline.candidate_terminal_records.find(({ shape }) => shape);
            assert.equal(repaired.shape.outcome, 'source_excerpt_recovered');
            assert.equal(repaired.shape.normalized_length, malformedClaim.length);
            assert.equal(repaired.shape.reason_code, mode.endsWith('-short')
              ? 'content_below_minimum_length' : 'content_above_maximum_length');
            assert.doesNotMatch(JSON.stringify(extraction), /Private long fragment|stores the spare key/);
            const consistency = inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
              provider_audit: saved.live_memory_health.provider_attempt_audit });
            assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
            return;
          }
          if (allRejected) {
            const reason = invalidShape ? 'invalid_candidate_shape' : 'missing_provenance';
            const leaf = () => Object.values(saved.ledger.obligations).find((item) => item.tier === 'session');
            const journal = () => exportProviderCompletionJournal(saved).entries.filter((item) => item.tier === 'session');
            const sessionCallsBefore = invalidShape ? 1 : 2;
            await assert.rejects(extractSessionMemories(messages, null, {
              sessionDiagnostics, executionContext: makeExecutionContext('all-rejected-before-reload'),
            }), { code: 'SME_DOWNSTREAM_VALIDATION_PENDING', sme_reason_code: reason });
            assert.equal(sessionCalls, sessionCallsBefore);
            assert.equal(saved.sessionMemories?.length ?? 0, 0);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
            assert.equal(leaf().current_state, 'pending_recovery');
            assert.equal(leaf().checkpoint_eligible, false);
            assert.equal(leaf().exact_reason_code, reason);
            const rejectedIds = leaf().lifecycle.downstream_rejected_candidate_ids;
            assert.equal(rejectedIds.length, invalidShape ? 5 : 3);
            assert.deepEqual(leaf().lifecycle.parser_accepted_candidate_ids, rejectedIds);
            assert.deepEqual(leaf().lifecycle.downstream_accepted_candidate_ids, []);
            const rejected = journal()[0];
            assert.deepEqual(rejected.parser_accepted_candidate_ids, rejectedIds);
            assert.deepEqual(rejected.validation_rejected_candidate_ids, rejectedIds);
            assert.equal(rejected.validation.status, 'rejected');
            assert.equal(rejected.validation.reason_code, reason);
            assert.equal(rejected.persistence.status, 'not_applicable');
            assert.equal(rejected.ledger_transition.status, 'applied_verified');
            assert.equal(rejected.ledger_transition.disposition, 'pending_recovery');
            assert.equal(rejected.logical_completed_at, null);
            if (invalidShape) {
              const rows = sessionDiagnostics.session_citation_pipeline.candidate_terminal_records;
              assert.ok(rows.every(({ shape }) => shape.reason_code === 'content_above_maximum_length'
                && shape.normalized_length > 240 && shape.outcome === 'source_repair_no_matching_excerpt'));
            }
            rollbackCatchUpTransaction(transaction);
            metadata = structuredClone(saved);
            context = { ...context, chatMetadata: { [META_KEY]: metadata } };
            globalThis.smeTestExtractionContext = context;
            transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:validation-reload' });
            const checkpoint = { ...metadata.catch_up_checkpoint, status: 'awaiting_manual_resume',
              run_manifest: { ...metadata.catch_up_checkpoint.run_manifest, obligation_ledger: metadata.ledger } };
            const { authority, eligibility } = evaluateCatchUpResumePreflight(checkpoint, metadata);
            assert.equal(authority.resume_eligible, true, JSON.stringify(authority.resume_blockers));
            assert.equal(eligibility.next_eligible_action, 'dispatch_provider_request');
            assert.equal(selectMemorizeSourceTierWork(metadata.ledger, range, enabled_tiers).longterm.dispatch, false);
            assert.equal((await runSession('all-rejected-after-reload')).status, 'complete');
            assert.equal(sessionCalls, sessionCallsBefore + 1);
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
            await saveChatMetadata(context);
            await commitCatchUpTransaction(transaction);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
            assert.deepEqual(saved.sessionMemories.map((memory) => memory.content), [citedContent]);
            assert.deepEqual(saved.saved_records.map((record) => record.id), [recordId]);
            const acceptedIds = leaf().lifecycle.downstream_accepted_candidate_ids;
            assert.equal(acceptedIds.length, 1);
            assert.ok(!rejectedIds.includes(acceptedIds[0]), 'a new physical reply must have a distinct candidate identity');
            assert.equal(projectMemorizeObligationLedger(saved.ledger).invariants.valid, true);
            const consistency = inspectProviderCompletionConsistency({ metadata: saved, ledger: saved.ledger,
              provider_audit: saved.live_memory_health.provider_attempt_audit });
            assert.equal(consistency.consistent, true, JSON.stringify(consistency.violations));
            return;
          }
          if (plainCitations) {
            if (repairOutcome === 'verifier-error') {
              const error = new Error('scripted verifier failure after repair association');
              globalThis.smeTestSessionVerifierError = error;
              try {
                await assert.rejects(extractSessionMemories(messages, null, {
                  sessionDiagnostics, executionContext: makeExecutionContext('verification-interrupted'),
                }), (cause) => cause === error);
              } finally {
                delete globalThis.smeTestSessionVerifierError;
              }
              assert.equal(sessionCalls, 2);
              assert.equal(sessionDiagnostics.emitted, 5);
              assert.equal(sessionDiagnostics.terminalTotal, 5);
              assert.equal(sessionDiagnostics.terminalReconciled, true);
              assert.equal(sessionDiagnostics.repairTerminalReconciled, true);
              assert.equal(sessionDiagnostics.terminalDispositions.processing_interrupted, 4);
              assert.equal(sessionDiagnostics.terminalDispositions.missing_provenance, 1);
              assert.equal(sessionDiagnostics.repairAttempts, 3);
              assert.equal(sessionDiagnostics.repairRecovered, 2);
              assert.equal(sessionDiagnostics.repairAccepted, 0);
              assert.equal(sessionDiagnostics.providerFailures ?? 0, 0);
              assert.equal(saved.sessionMemories?.length ?? 0, 0);
              return;
            }
            const result = await runSession('citation-accounting');
            assert.equal(result.status, 'complete');
            const recovered = repairOutcome === 'partial' ? 2 : 0;
            assert.equal(sessionCalls, repairOutcome === 'malformed' ? 3 : 2);
            assert.equal(result.history[0].result.value.added, 1 + recovered);
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
            const publication = await commitMemorizeDiagnostics({ status: 'incomplete',
              sessionExtraction: sessionDiagnostics }, {
              stage: (report) => { metadata.catch_up_diagnostics = report; },
              commit: async () => {
                await saveChatMetadata(context);
                await commitCatchUpTransaction(transaction);
              },
            });
            assert.equal(publication.commit_error, null);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
            const report = selectDiagnosticsProjection({ completedRun: saved.catch_up_diagnostics });
            assert.equal(report.diagnostic_type, 'memorize_chat_run');
            const projected = report.sessionExtraction;
            assert.equal(projected.emitted, 5);
            assert.equal(projected.terminalTotal, 5);
            assert.equal(projected.terminalReconciled, true);
            assert.equal(projected.repairTerminalReconciled, true);
            assert.equal(projected.missingProvenance, 3 - recovered);
            assert.equal(projected.repairAttempts, 3);
            assert.equal(projected.repairAccepted, recovered);
            assert.equal(projected.repairStillInvalid, repairOutcome === 'partial' ? 1 : 0);
            assert.equal(projected.repairMalformed ?? 0, repairOutcome === 'malformed' ? 3 : 0);
            assert.equal(projected.repairReturnedNone ?? 0, repairOutcome === 'none' ? 3 : 0);
            assert.equal(projected.repairProviderError ?? 0, repairOutcome === 'provider-error' ? 3 : 0);
            assert.equal(projected.terminalDispositions.duplicate_same_pass, 1);
            assert.equal(projected.terminalDispositions.missing_provenance, 3 - recovered);
            assert.equal(projected.session_citation_pipeline.initially_valid, 2);
            assert.equal(projected.session_citation_pipeline.repair_unaccounted, 0);
            const [completion] = exportProviderCompletionJournal(saved).entries.filter(({ tier }) => tier === 'session');
            assert.equal(completion.parser_accepted_candidate_ids.length, 5);
            assert.equal(completion.validation_accepted_candidate_ids.length, 1 + recovered);
            assert.equal(completion.validation_rejected_candidate_ids.length, 4 - recovered);
            assert.equal(saved.sessionMemories.length, 1 + recovered);
            return;
          }
          const assertSplitRecords = (attemptId) => {
            const records = saved.sessionMemories;
            const entry = exportProviderCompletionJournal(saved).entries.find((item) => item.attempt_id === attemptId);
            const parserIds = entry.parser_accepted_candidate_ids;
            assert.equal(parserIds.length, 1);
            assert.equal(entry.ledger_transition.status, 'applied_verified');
            assert.equal(new Set(records.map((record) => record.id)).size, 2);
            assert.deepEqual(records.map((record) => record.content), sentences);
            assert.deepEqual(records.map((record) => record.source_message_indices), shapeCitations ? [[3], [4]] : [[3, 4], [3, 4]]);
            assert.deepEqual(Object.values(entry.durable_record_candidate_mappings), [parserIds[0], parserIds[0]]);
            assert.deepEqual(new Set(entry.persistence.durable_record_ids), new Set(records.map((record) => record.id)));
            const accounting = sessionDiagnostics.session_citation_pipeline;
            assert.equal(accounting.terminal_dispositions_reconciled, true);
            assert.equal(accounting.parser_candidates_emitted, 1);
            assert.equal(sessionDiagnostics.emitted, 2);
            assert.equal(sessionDiagnostics.terminalTotal, 2);
            assert.equal(accounting.final_valid, 2);
            assert.equal(accounting.candidate_terminal_records.length, 2);
            assert.ok(accounting.candidate_terminal_records.every((item) => item.parser_candidate_id === parserIds[0]));
          };
          if (shapeCitations) {
            const result = await runSession('shape-direct');
            assert.equal(result.status, 'complete');
            assert.equal(sessionCalls, 2, 'one extraction and one citation repair');
            const attemptId = Object.values(saved.ledger.obligations).find((item) => item.tier === 'session')
              .provider_attempt_lineage[0];
            if (partialShapeCitations) {
              assert.equal(result.history[0].result.value.added, 1);
              assert.deepEqual(saved.sessionMemories.map((record) => record.content), [sentences[0]]);
              assert.deepEqual(saved.sessionMemories[0].source_message_indices, [3]);
              const accounting = sessionDiagnostics.session_citation_pipeline;
              assert.equal(accounting.terminal_dispositions_reconciled, true);
              assert.equal(accounting.final_missing_provenance, 1);
              assert.equal(accounting.initially_valid, 0);
              assert.equal(accounting.parser_candidates_emitted, 1);
              assert.equal(sessionDiagnostics.terminalTotal, 2);
              assert.equal(sessionDiagnostics.terminalDispositions.missing_provenance, 1);
              assert.equal(sessionDiagnostics.repairStillInvalid, 1);
              const entry = exportProviderCompletionJournal(saved).entries.find((item) => item.attempt_id === attemptId);
              assert.deepEqual(Object.values(entry.durable_record_candidate_mappings), entry.parser_accepted_candidate_ids);
            } else {
              assert.equal(result.history[0].result.value.added, 2);
              assertSplitRecords(attemptId);
            }
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
            await saveChatMetadata(context);
            await commitCatchUpTransaction(transaction);
            assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
            assert.equal(calls, 1);
            return;
          }
          let proposedShapeIds = null;
          await assert.rejects(extractSessionMemories(messages, null, {
            executionContext: makeExecutionContext('interrupted-response'),
            ...(shapeReplay ? { persistSessionMemories: (records) => {
              proposedShapeIds = records.map((record) => record.id);
              throw failure;
            } } : {}),
          }), (error) => error === failure || (error.status === 500 && error.sme_origin === 'persistence'));
          const hadDurableReply = mode === 'response-saved-interruption' || shapeReplay;
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
          const sessionLeaf = Object.values(saved.ledger.obligations).find((leaf) => leaf.tier === 'session');
          assert.equal(sessionLeaf.current_state, shapeReplay ? 'pending_recovery'
            : hadDurableReply ? 'provider_response_received' : 'provider_running');
          const attemptId = sessionLeaf.provider_attempt_lineage.at(-1);
          assert.equal(saved.provider_completion_journal.entries[attemptId].response_text != null, hadDurableReply);
          if (shapeReplay) {
            assert.deepEqual(sessionLeaf.lifecycle.downstream_accepted_candidate_ids, [],
              'a failed write leaves candidate dispositions to the verified journal replay');
          }
          rollbackCatchUpTransaction(transaction);
          metadata = structuredClone(saved);
          if (mode === 'response-saved-interruption') {
            metadata.catch_up_checkpoint.status = 'in_progress';
            metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
            const repair = prepareMemorizeStartupRecovery(metadata, { at: Date.now() + 300001 });
            assert.equal(repair.status, 'repaired');
            assert.equal(repair.authority.provider_call_permitted, false);
            metadata = repair.metadata;
            metadata.ledger = metadata.catch_up_checkpoint.run_manifest.obligation_ledger;
          } else {
            settleOrphanedProviderAttempts(metadata, { logical_run_id });
            metadata.ledger = reconcileMemorizeRunningObligations(metadata.ledger,
              metadata.live_memory_health.provider_attempt_audit, metadata.provider_completion_journal).ledger;
          }
          context = { ...context, chatMetadata: { [META_KEY]: metadata } };
          globalThis.smeTestExtractionContext = context;
          transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:response-resumed' });
          const pending = selectMemorizeSourceTierWork(metadata.ledger, range, enabled_tiers);
          const next = hadDurableReply ? 'apply_journaled_provider_completion' : 'dispatch_provider_request';
          assert.equal(pending.longterm.dispatch, false);
          assert.equal(pending.session.obligation.next_eligible_action, next);
          const getAuthority = (ledger) => deriveMemorizeRecoveryAuthority({
            checkpoint: { status: 'awaiting_manual_resume', next_source_offset: 0 },
            ledger, provider_audit: metadata.live_memory_health.provider_attempt_audit,
            provider_completion_journal: metadata.provider_completion_journal,
            checkpoint_status: 'awaiting_manual_resume',
          });
          const authority = getAuthority(metadata.ledger);
          assert.equal(authority.resume_eligible, true);
          assert.equal(authority.next_executable_action, next);
          assert.equal(authority.provider_call_permitted, !hadDurableReply);
          const unsupported = structuredClone(metadata.ledger);
          unsupported.obligations[sessionLeaf.obligation_id].next_eligible_action
            = 'recover_missing_owner_coverage';
          const blocked = getAuthority(unsupported);
          assert.equal(blocked.resume_eligible, false);
          assert.equal(blocked.next_executable_action, null);
          assert.ok(blocked.resume_blockers.some((item) => item.reason_code === 'canonical_action_has_no_handler'));
          const result = await runSession('response-resumed');
          assert.equal(result.status, 'complete');
          assert.equal(result.history.length, 1);
          assert.equal(result.history[0].selected.action, next);
          assert.equal(result.history[0].selected.provider_call_required, !hadDurableReply);
          assert.equal(result.history[0].result.value.added, shapeReplay ? 2 : 1);
          metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
          stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
          await saveChatMetadata(context);
          await commitCatchUpTransaction(transaction);
          assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
          assert.equal(saved.sessionMemories.length, shapeReplay ? 2 : 1);
          if (shapeReplay) {
            assertSplitRecords(attemptId);
            assert.deepEqual(saved.sessionMemories.map((record) => record.id), proposedShapeIds);
            const alreadyComplete = await runSession('shape-after-completion');
            assert.equal(alreadyComplete.status, 'complete');
            assert.equal(alreadyComplete.history.length, 0);
          }
          assert.deepEqual(saved.saved_records.map((record) => record.id), [recordId]);
          assert.equal(calls, 1);
          assert.equal(sessionCalls, hadDurableReply ? 1 : 2);
          return;
        }
        if (internalRetry) {
          const invalidJsonCitations = mode.endsWith('-invalid-json-citations');
          if (invalidJsonCitations) globalThis.smeTestProviderCapabilities = { native_json_schema: true };
          globalThis.smeTestSessionProvider = async (prompt, { providerConstraints }) => {
            sessionCalls++;
            if (sessionCalls === 1) {
              if (!invalidJsonCitations) return 'This is conversational prose instead of memory records.';
              assert.match(prompt, /numbered excerpt \(0–19\)/);
              assert.deepEqual(providerConstraints.jsonSchema.properties.records.items.properties.source_indices, {
                type: 'array', minItems: 1, items: { type: 'integer', minimum: 0, maximum: 19 },
              });
              return JSON.stringify({ records: [{
                type: 'detail', content: 'A left the spare key on the kitchen table.', owner: 'chat',
                source_indices: [3, 20], importance: 2, permanence: 'session',
              }] });
            }
            if (sessionCalls === 2) throw Object.assign(new Error('scripted retry failure'), { status: refusal ? 403 : 503 });
            return 'NONE';
          };
          const extraction = extractSessionMemories(messages, null, { executionContext: makeExecutionContext('internal-retry') });
          if (refusal) {
            await assert.rejects(extraction, { sme_reason_code: 'provider_http_403' });
            assert.equal(sessionCalls, 2);
            const leaf = Object.values(saved.ledger.obligations).find((item) => item.tier === 'session');
            assert.equal(leaf.current_state, 'blocked');
            assert.equal(leaf.exact_reason_code, 'provider_http_403');
            return;
          }
          await extraction;
          const failedAttempts = saved.live_memory_health.provider_attempt_audit.recent_attempts
            .filter((attempt) => attempt.tier === 'session' && attempt.terminal_outcome === 'provider_failure');
          assert.equal(failedAttempts.length, 1, JSON.stringify({ sessionCalls,
            attempts: saved.live_memory_health.provider_attempt_audit.recent_attempts.map(
              ({ tier, attempt_id, terminal_outcome, transmission_started }) =>
                ({ tier, attempt_id, terminal_outcome, transmission_started })),
          }));
          const journal = exportProviderCompletionJournal(saved);
          const entry = journal.entries.find((item) => item.attempt_id === failedAttempts[0].attempt_id);
          assert.equal(entry.ledger_transition.status, 'applied_verified');
          assert.equal(entry.transport_failure.http_status, 503);
          const sessionEntries = journal.entries.filter((item) => item.tier === 'session');
          assert.equal(sessionEntries.length, 3);
          if (invalidJsonCitations) {
            assert.equal(saved.sessionMemories?.length ?? 0, 0);
            assert.ok(sessionEntries.every((item) => item.parser_accepted_candidate_ids.length === 0));
          }
          assert.ok(sessionEntries.every((item) => item.ledger_transition.status === 'applied_verified'));
          assert.equal(saved.live_memory_health.provider_attempt_audit.recent_attempts
            .filter((item) => item.tier === 'session' && item.terminal_outcome === 'running').length, 0);
          return;
        }
        globalThis.smeTestSessionProvider = async () => {
          sessionCalls++;
          const leaf = Object.values(saved.ledger.obligations).find((item) => item.tier === 'session');
          assert.equal(leaf.current_state, 'provider_running');
          if (sessionCalls === 1) throw Object.assign(new Error('private Session body'), { status: refusal ? 403 : 503 });
          return '[detail:2:session:sources=3] Adam Lawson left the spare key on the kitchen table.';
        };
        if (refusal) {
          const range = { start: 0, end: 19 };
          const runSession = () => runSessionActionController({
            read_ledger: () => metadata.ledger, source_range: range,
            extract: (selected) => executeSessionTier(messages, null, {
              executionContext: makeExecutionContext('reloaded', selected.action),
            }, extractSessionMemories),
            aggregate: () => assert.fail('single leaf does not aggregate'),
          });
          const result = await runSession();
          assert.equal(result.status, 'blocked');
          assert.equal(result.reason_code, 'provider_http_403');
          assert.equal(sessionCalls, 1);
          metadata = structuredClone(saved);
          const checkpoint = { ...metadata.catch_up_checkpoint, status: 'awaiting_manual_resume',
            run_manifest: { ...metadata.catch_up_checkpoint.run_manifest, obligation_ledger: metadata.ledger } };
          const { authority } = evaluateCatchUpResumePreflight(checkpoint, metadata);
          assert.equal(authority.resume_eligible, false);
          assert.equal(authority.provider_call_permitted, false);
          assert.equal(authority.resume_blockers[0].reason_code, 'provider_http_403');
          const panel = selectRecoveryPresentation({ checkpoint, recovery: { authoritative_recovery: authority } });
          assert.equal(panel.disabled, true);
          assert.equal(panel.auto_resume_eligible, false);
          assert.match(panel.status_text, /HTTP 403.*portal access/);
          assert.equal((await runSession()).status, 'blocked');
          assert.equal(sessionCalls, 1);
          assert.deepEqual(saved.saved_records.map((record) => record.id), [recordId]);
          return;
        }
        await assert.rejects(extractSessionMemories(messages, null, {
          executionContext: makeExecutionContext('reloaded'),
        }), (error) => error.status === 503);
        assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
        const failedEntry = exportProviderCompletionJournal(saved).entries.find((entry) =>
          entry.tier === 'session' && entry.transport_failure);
        assert.equal(failedEntry.transport_failure.http_status, 503);
        assert.equal(failedEntry.ledger_transition.status, 'applied_verified');
        rollbackCatchUpTransaction(transaction);
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:resumed' });
        const pending = selectMemorizeSourceTierWork(metadata.ledger, range, enabled_tiers);
        assert.equal(pending.longterm.dispatch, false);
        assert.equal(pending.session.obligation.current_state, 'pending_recovery');
        assert.equal(pending.session.obligation.next_eligible_action, 'dispatch_provider_request');
        const sessionWriteFailure = new Error('scripted Session writer failure');
        await assert.rejects(extractSessionMemories(messages, null, {
          executionContext: makeExecutionContext('resumed'),
          persistSessionMemories: () => { throw sessionWriteFailure; },
        }), (error) => error === sessionWriteFailure && error.sme_operational_pause === true);
        const localPending = selectMemorizeSourceTierWork(saved.ledger, range, enabled_tiers);
        assert.equal(localPending.session.obligation.next_eligible_action, 'apply_journaled_provider_completion');
        assert.equal(saved.sessionMemories, undefined);
        assert.equal(saved.catch_up_checkpoint.next_source_offset, 0);
        rollbackCatchUpTransaction(transaction);
        metadata = structuredClone(saved);
        context = { ...context, chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:session-local-replay' });
        assert.equal(await extractSessionMemories(messages, null, {
          executionContext: makeExecutionContext('session-local-replay', 'apply_journaled_provider_completion'),
        }), 1);
        metadata.catch_up_checkpoint.run_manifest.obligation_ledger = metadata.ledger;
        stageMemorizeSourceCheckpoint(metadata.catch_up_checkpoint, coverageOptions);
        await saveChatMetadata(context);
        await commitCatchUpTransaction(transaction);
        assert.equal(saved.catch_up_checkpoint.next_source_offset, 20);
        assert.equal(saved.sessionMemories.length, 1);
        assert.match(saved.sessionMemories[0].content, /spare key/);
        assert.deepEqual(saved.saved_records.map((record) => record.id), [recordId]);
        assert.equal(sessionCalls, 2);
        const failureAfterResume = exportProviderCompletionJournal(saved).entries
          .find((item) => item.attempt_id === failedEntry.attempt_id);
        assert.equal(failureAfterResume.ledger_transition.status, 'applied_verified');
        assert.equal(failureAfterResume.transport_failure.http_status, 503);
        const repeat = selectMemorizeSourceTierWork(
          saved.catch_up_checkpoint.run_manifest.obligation_ledger, range, enabled_tiers);
        assert.equal(repeat.longterm.dispatch, false);
        assert.equal(repeat.session.dispatch, false);
        const originalSessionId = saved.sessionMemories[0].id;
        assert.match(saved.sessionMemories[0].content, /Adam Lawson/);
        metadata = structuredClone(saved);
        const nextMessages = Array.from({ length: 20 }, (_, index) => ({
          name: 'Kyle Holland',
          mes: index === 2 ? 'The spare flashlight is in the hallway.' : `Second chunk line ${index}`,
          __sme_original_index: index + 20,
        }));
        context = { ...context, chat: [...messages, ...nextMessages], name1: 'Kyle Holland',
          persona: { name: 'Kyle Holland', previous_names: ['Adam Lawson'] },
          chatMetadata: { [META_KEY]: metadata } };
        globalThis.smeTestExtractionContext = context;
        transaction = beginCatchUpTransaction(context, { page_instance_id: 'page:next-chunk' });
        globalThis.smeTestSessionProvider = async () =>
          '[detail:2:session:sources=2] The spare flashlight is in the hallway.';
        assert.equal(await extractSessionMemories(nextMessages, null, {
          executionContext: makeExecutionContext('next-chunk'),
        }), 1);
        await commitCatchUpTransaction(transaction);
        const reopened = structuredClone(saved);
        assert.equal(reopened.sessionMemories.length, 2);
        assert.match(reopened.sessionMemories.find((record) => record.id === originalSessionId).content,
          /Kyle Holland left the spare key/);
        const inserted = reopened.sessionMemories.find((record) => record.id !== originalSessionId);
        assert.match(inserted.content, /spare flashlight/);
        const secondEntry = exportProviderCompletionJournal(reopened).entries.find(
          (entry) => entry.tier === 'session' && entry.source_range.start === 20);
        assert.deepEqual(secondEntry.persistence.durable_record_ids, [inserted.id]);
        assert.ok(secondEntry.parser_accepted_candidate_ids.includes(
          secondEntry.persistence.durable_record_candidate_map[inserted.id]));
      }
    }
    assert.equal(calls, 1);
    const entry = Object.values(saved.provider_completion_journal.entries)[0];
    assert.equal(entry.response_text, didReply);
  } finally {
    if (transaction.state === 'active') rollbackCatchUpTransaction(transaction);
    delete globalThis.smeTestExtractionContext;
    delete globalThis.smeTestSessionProvider;
    delete globalThis.smeTestProviderCapabilities;
    globalThis.fetch = fetchBefore;
  }
});
}

test('first two-tier chunk advances durable coverage only after both tiers settle', async () => {
  const logical_run_id = 'first-chunk';
  const range = { start: 0, end: 19, message_count: 20 };
  const tiers = ['longterm', 'session'];
  const metadata = { catch_up_checkpoint: { next_source_offset: 0, run_manifest: {
    logical_run_id, source_window: { message_count: 20 },
    obligation_ledger: createMemorizeObligationLedger(logical_run_id),
  } } };
  let context = { chatId: 'first-chunk', chatMetadata: { [META_KEY]: metadata } };
  let disk;
  let active;
  const requested = [];
  globalThis.smeTestSaveChat = async () => { disk = JSON.stringify(context.chatMetadata); };
  const settleTier = (tier) => {
    const manifest = context.chatMetadata[META_KEY].catch_up_checkpoint.run_manifest;
    requested.push(tier);
    applyMemorizeLifecycleEvent(manifest.obligation_ledger, {
      logical_run_id, tier, owner: tier === 'longterm' ? '@multi-owner' : null,
      obligation_id: `${tier}:first-chunk`,
      source_range: range, source_fingerprint: 'test-source',
    }, {
      type: 'leaf_coverage_completed', verified_coverage: true,
      persistence_result: 'verified_existing', durable_record_ids: [],
    });
  };
  const commit = async () => {
    const checkpoint = context.chatMetadata[META_KEY].catch_up_checkpoint;
    stageMemorizeSourceCheckpoint(checkpoint, {
      source_message_count: 20, chunk_size: 20, enabled_tiers: tiers,
    });
    await saveChatMetadata(context);
    await commitCatchUpTransaction(active);
    return JSON.parse(disk)[META_KEY].catch_up_checkpoint;
  };
  try {
    active = beginCatchUpTransaction(context);
    settleTier('longterm');
    const partial = await commit();
    assert.equal(partial.next_source_offset, 0);

    context = { chatId: context.chatId, chatMetadata: JSON.parse(disk) };
    active = beginCatchUpTransaction(context);
    const ledger = context.chatMetadata[META_KEY].catch_up_checkpoint.run_manifest.obligation_ledger;
    const work = selectMemorizeSourceTierWork(ledger, range, tiers);
    assert.equal(work.longterm.dispatch, false);
    assert.equal(work.session.dispatch, true);
    for (const tier of tiers) if (work[tier].dispatch) settleTier(tier);
    const complete = await commit();
    assert.equal(complete.next_source_offset, 20);
    const afterCommit = selectMemorizeSourceTierWork(complete.run_manifest.obligation_ledger, range, tiers);
    assert.equal(afterCommit.longterm.dispatch, false);
    assert.equal(afterCommit.session.dispatch, false);
    assert.deepEqual(requested, ['longterm', 'session']);
  } finally {
    if (active?.state === 'active') rollbackCatchUpTransaction(active);
    delete globalThis.smeTestSaveChat;
  }
});

test('a failed local receipt save preserves the previously checkpointed provider response', async () => {
  const context = { chatId: 'receipt-failure', chatMetadata: { [META_KEY]: {} } };
  const transaction = beginCatchUpTransaction(context);
  const saveError = new Error('host rejected the action receipt');
  let saved;
  let saveCount = 0;
  globalThis.smeTestSaveChat = async () => {
    if (++saveCount === 2) throw saveError;
    saved = JSON.stringify(context.chatMetadata[META_KEY]);
  };
  const mutate = (callback) => mutateAndCheckpointCatchUpTransaction(transaction,
    createCatchUpTransactionLease(transaction), async () => {
      const value = callback(context.chatMetadata[META_KEY]);
      await saveChatMetadata(context);
      return value;
    });
  const attempt = {
    attempt_id: 'attempt-1', logical_run_id: 'run-1', tier: 'longterm',
    logical_obligation_id: 'longterm:root', root_obligation_id: 'longterm:root',
    transmission_started: true, source_range: { start: 0, end: 19, message_count: 20 },
  };
  try {
    await assert.rejects(retainResponseBeforeReceipt(
      () => mutate((metadata) => recordProviderCompletion(metadata, attempt,
        { child_key: 'longterm:root', response_text: 'scripted private response' })),
      () => mutate((metadata) => { metadata.action_receipt = 'provider_response_received'; }),
    ), (error) => error === saveError);
    assert.equal(saveCount, 2);
    const restored = context.chatMetadata[META_KEY];
    assert.deepEqual(restored, JSON.parse(saved));
    assert.equal(restored.action_receipt, undefined);
    assert.equal(restored.provider_completion_journal.entries['attempt-1'].response_text,
      'scripted private response');
    assert.doesNotMatch(JSON.stringify(exportProviderCompletionJournal(restored)), /scripted private response/);
  } finally {
    if (transaction.state === 'active') rollbackCatchUpTransaction(transaction);
    delete globalThis.smeTestSaveChat;
  }
});

for (const rejectSave of [false, true]) {
  test(`startup transaction ${rejectSave ? 'blocks dispatch when host save rejects' : 'persists registration before dispatch'}`, async () => {
    let transaction;
    let context;
    let eventType;
    const saved = new Map();
    const dispatched = [];
    const saveError = new Error('scripted host save failure');
    globalThis.smeTestSaveChat = async () => {
      if (rejectSave && eventType === 'provider_attempt_registered') throw saveError;
      saved.set(eventType, structuredClone(context.chatMetadata[META_KEY]));
    };
    try {
      const result = await runMemorizeStartupReleaseGate({
        persist_lifecycle: async ({ metadata, ledger, event, apply }) => {
          if (!transaction) {
            context = { chatId: 'startup', chatMetadata: { [META_KEY]: metadata } };
            transaction = beginCatchUpTransaction(context);
          }
          eventType = event.type;
          const lease = createCatchUpTransactionLease(transaction);
          const receipt = await mutateAndCheckpointCatchUpTransaction(transaction, lease, async () => {
            const outcome = apply();
            metadata.obligation_ledger = ledger;
            await saveChatMetadata(context);
            return outcome;
          });
          assert.equal(receipt.durable_mutation_performed, true);
          return receipt.value;
        },
        observe_dispatch: (attempt) => {
          dispatched.push({ id: attempt.attempt_id, registered: saved.get('provider_attempt_registered'),
            started: saved.get('provider_attempt_started') });
        },
      });
      if (rejectSave) {
        assert.equal(result.error, saveError);
        assert.equal(result.provider_transmissions, 0);
        assert.equal(dispatched.length, 0);
        assert.equal(context.chatMetadata[META_KEY].provider_completion_journal, undefined);
        assert.equal(context.chatMetadata[META_KEY].live_memory_health?.provider_attempt_audit, undefined);
        return;
      }
      assert.equal(result.provider_transmissions, 1);
      assert.equal(dispatched.length, 1);
      const { id, registered, started } = dispatched[0];
      assert.equal(registered.live_memory_health.provider_attempt_audit.recent_attempts.at(-1).attempt_id, id);
      assert.ok(registered.provider_completion_journal.entries[id]);
      assert.equal(Object.values(registered.obligation_ledger.obligations)[0].current_state, 'provider_registered');
      assert.equal(Object.values(started.obligation_ledger.obligations)[0].current_state, 'provider_running');
    } finally {
      if (transaction?.state === 'active') rollbackCatchUpTransaction(transaction);
      delete globalThis.smeTestSaveChat;
    }
  });
}

test('reopening saved metadata preserves committed work and rejects the old transaction lease', async () => {
  let context = { chatId: 'reload', chatMetadata: { [META_KEY]: { records: [], next_source_offset: 0 } } };
  let savedJson;
  let saves = 0;
  globalThis.smeTestSaveChat = async () => {
    saves++;
    savedJson = JSON.stringify(context.chatMetadata);
  };
  const first = beginCatchUpTransaction(context, { page_instance_id: 'original-page' });
  const firstLease = createCatchUpTransactionLease(first);
  let reopened;
  try {
    const write = async (id, offset) => {
      const metadata = context.chatMetadata[META_KEY];
      metadata.records.push(id);
      metadata.next_source_offset = offset;
      await saveChatMetadata(context);
    };
    assert.equal((await mutateAndCheckpointCatchUpTransaction(first, firstLease,
      () => write('first-record', 20))).allowed, true);
    await write('uncommitted-record', 40);
    rollbackCatchUpTransaction(first);

    context = { chatId: 'reload', chatMetadata: JSON.parse(savedJson) };
    assert.deepEqual(context.chatMetadata[META_KEY], { records: ['first-record'], next_source_offset: 20 });
    reopened = beginCatchUpTransaction(context, { page_instance_id: 'reloaded-page' });
    const stale = await mutateAndCheckpointCatchUpTransaction(first, firstLease,
      () => assert.fail('old page must not mutate the reopened chat'));
    assert.equal(stale.allowed, false);
    assert.equal(saves, 1);
    assert.equal((await mutateAndCheckpointCatchUpTransaction(reopened,
      createCatchUpTransactionLease(reopened), () => write('resumed-record', 40))).allowed, true);
    assert.deepEqual(JSON.parse(savedJson)[META_KEY], {
      records: ['first-record', 'resumed-record'], next_source_offset: 40,
    });
    assert.equal(saves, 2);
  } finally {
    if (reopened?.state === 'active') rollbackCatchUpTransaction(reopened);
    if (first.state === 'active') rollbackCatchUpTransaction(first);
    delete globalThis.smeTestSaveChat;
  }
  assert.equal(getActiveCatchUpTransactionSnapshot(), null);
});
