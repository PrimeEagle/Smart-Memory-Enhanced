/**
 * Smart Memory - SillyTavern Extension
 * Copyright (C) 2026 Senjin the Dragon
 * https://github.com/senjinthedragon/Smart-Memory
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * LLM dispatch layer for Smart Memory operations.
 *
 * All generation calls within the extension go through the two functions here
 * rather than calling generateRaw / generateQuietPrompt directly. This allows
 * the user to route memory work to a different LLM than the one running the
 * roleplay - for example, a dedicated local model via Ollama while the main
 * chat uses a larger roleplay-tuned model.
 *
 * memory_sources                - enum of supported sources: 'main' | 'webllm' | 'ollama' | 'openai_compatible' | 'connection_profile'
 * generateMemoryExtract         - for extraction tasks (self-contained prompt, no chat context needed);
 *                                 automatically strips reasoning blocks on non-main paths
 *                                 using ST's reasoning template list (main API path handled by ST itself)
 * generateMemorySummarize       - for summarization tasks (needs the full chat context)
 * fetchOllamaModels             - returns the list of models installed in a local Ollama instance
 * abortCurrentMemoryGeneration  - cancels any in-flight Ollama or OpenAI-compat fetch immediately
 */

import {
  generateRaw,
  generateQuietPrompt,
  getMaxContextSize,
  getRequestHeaders,
  saveSettingsDebounced,
} from '../../../../script.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { reasoning_templates, parseReasoningFromString } from '../../../../scripts/reasoning.js';
import { estimateTokens, MEMORY_GENERATION_BUDGET, META_KEY, MODULE_NAME } from './constants.js';
import {
  classifyContextOverflow,
  classifyRuntimeContextLimitLookup,
  resolveEffectiveContextLimit,
} from './extraction-window-utils.js';
import { classifyOpenAiResponseEnvelope } from './provider-response-utils.js';
import { providerTransportStatus as providerErrorStatus, providerRequiresIntervention } from './provider-dispatch-boundary.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { createMemoryRequestQueue, MEMORY_REQUEST_PAUSED } from './memorize-stop-control.js';
import { currentTimingScope, observeProviderWait, providerTimingTask, startTiming, timeOperation } from './memorize-timing.js';
import {
  inspectOpenAiSsePayload,
  summarizeOpenAiStreamEvents,
  OPENAI_STREAM_EVENT_SAMPLE_LIMIT,
  runAuthorizedEmptyStreamFallback,
} from './provider-stream-utils.js';
import {
  isWebLlmSupported,
  generateWebLlmChatPrompt,
  ConnectionManagerRequestService,
} from '../../shared.js';

/**
 * Returns the configured generation budget from settings, falling back to
 * MEMORY_GENERATION_BUDGET if the setting has not been set.
 * @returns {number} Token limit, or -1 for unlimited.
 */
function getGenerationBudget() {
  return extension_settings[MODULE_NAME]?.generation_budget ?? MEMORY_GENERATION_BUDGET;
}

/**
 * Holds AbortControllers for in-flight Ollama and OpenAI-compatible fetches.
 * This is module-level
 * rather than per-call so index.js can cancel it from outside the call stack via
 * abortCurrentMemoryGeneration() when a swipe is requested.
 */
const memoryAbortControllers = new Set();
const memoryRetryWaiters = new Set();
// Monotonically increases whenever a caller cancels memory work. Retry loops
// capture it so a cancellation never waits through a provider backoff.
let memoryCancellationEpoch = 0;
let memoryPauseEpoch = 0;

// All Smart Memory provider calls share one queue. This prevents catch-up tiers
// (or background work) from overwhelming hosted APIs with simultaneous requests.
const requestQueue = createMemoryRequestQueue(() => providerSettings().concurrency);
const retryListeners = new Set();
const requestProgressListeners = new Set();

const sleep = (ms, interruptible) => new Promise((resolve) => {
  const done = () => {
    clearTimeout(timer);
    memoryRetryWaiters.delete(done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  if (interruptible) memoryRetryWaiters.add(done);
});

function providerSettings() {
  const settings = extension_settings[MODULE_NAME] ?? {};
  const configuredDelay = Number(settings.provider_request_delay_ms ?? 2000);
  return {
    concurrency: Math.max(1, Number(settings.provider_max_concurrency) || 1),
    delayMs: Number.isFinite(configuredDelay) ? Math.max(0, configuredDelay) : 2000,
    maxRetries: Math.max(0, Number(settings.provider_max_retries) || 5),
  };
}

let lastProviderCompletion = -Infinity;
let providerCompletionCount = 0;

function queueMemoryRequest(task, run, { retry = true } = {}) {
  const scope = currentTimingScope();
  const sourceRange = scope?.sourceRange;
  const finishWait = startTiming('provider_queue_wait', scope, task);
  return requestQueue.enqueue(() => {
    finishWait();
    const epoch = memoryCancellationEpoch;
    return retryTransientMemoryOperation(async () => {
      // Recheck after wakeup: another concurrent request may have completed.
      const delayMs = providerSettings().delayMs;
      const originalDeadline = lastProviderCompletion + delayMs;
      const scheduled = Math.ceil(originalDeadline - performance.now());
      if (delayMs && scheduled > 0) {
        const completionCount = providerCompletionCount;
        let timerCount = 0;
        await observeProviderWait(scope, task, 'provider_delay', scheduled, async () => {
          let remaining = scheduled;
          while (remaining > 0 && epoch === memoryCancellationEpoch) {
            timerCount++;
            await sleep(remaining, true);
            const currentDelay = providerSettings().delayMs;
            remaining = currentDelay ? Math.ceil(lastProviderCompletion + currentDelay - performance.now()) : 0;
          }
        }, () => ({
            timer_count: timerCount,
            other_completions: providerCompletionCount - completionCount,
            deadline_extension_ms: Math.max(0, Math.round(lastProviderCompletion + delayMs - originalDeadline)),
            interrupted: epoch !== memoryCancellationEpoch,
          }), sourceRange);
      }
      if (epoch !== memoryCancellationEpoch) return '';
      try {
        return await timeOperation('provider_operation', run, scope, task);
      } finally {
        lastProviderCompletion = performance.now();
        providerCompletionCount++;
      }
    }, { interruptible: true, scope, task, sourceRange, retry });
  }).finally(finishWait);
}

function currentMemoryRequestCallback(callback) {
  if (!callback) return null;
  const epoch = memoryPauseEpoch;
  return (...args) => {
    if (epoch === memoryPauseEpoch) callback(...args);
  };
}

/** Return the bounded chain produced by connection-manager wrapper errors. */
function providerErrorChain(err) {
  const chain = [];
  const seen = new Set();
  let current = err;
  while (current && typeof current === 'object' && !seen.has(current) && chain.length < 5) {
    seen.add(current);
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function providerErrorText(err) {
  return providerErrorChain(err)
    .map((item) => `${item?.name ?? ''} ${item?.message ?? ''} ${item?.body ?? item?.response?.data ?? ''}`)
    .join(' ')
    .toLowerCase();
}

async function providerHttpError(response, label, endpointCategory = null) {
  let data = null;
  try {
    const text = await response.text();
    if (text.trim()) data = JSON.parse(text);
  } catch { /* status and headers remain sufficient for non-JSON failures */ }
  const error = new Error(`${label} responded with ${response.status}`);
  error.status = response.status;
  error.sme_request_diagnostics = { http_status: response.status, endpoint_category: endpointCategory };
  error.retryAfter = response.headers.get('Retry-After');
  error.response = { status: response.status, data };
  error.data = data;
  return error;
}

function isTransientProviderError(err) {
  const status = providerErrorStatus(err);
  if (providerRequiresIntervention(`provider_http_${status}`)) return false;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  const text = providerErrorText(err);
  // Connection Manager often wraps an underlying fetch failure as the generic
  // "API request failed" message without copying its status to the outer error.
  // Retry that opaque wrapper unless the nested cause identifies a client-side
  // rejection (which retries cannot repair).
  if (/api request failed/.test(text) && !/(bad request|\b4\d\d\b|invalid request|context length|maximum context)/.test(text)) return true;
  return /econnreset|etimedout|socket hang up|networkerror|failed to fetch|unexpected token ['\"]?|responded with (429|502|503|504)/.test(
    text,
  );
}

function retryAfterMs(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : Math.max(0, timestamp - Date.now());
}

export async function retryTransientMemoryOperation(run, { interruptible = false, scope, task = null, sourceRange, retry = true } = {}) {
  const { maxRetries } = providerSettings();
  const cancellationEpoch = memoryCancellationEpoch;
  for (let attempt = 0; ; attempt++) {
    try {
      if (cancellationEpoch !== memoryCancellationEpoch) return '';
      const result = await run();
      if (cancellationEpoch !== memoryCancellationEpoch) return '';
      return result;
    } catch (err) {
      if (cancellationEpoch !== memoryCancellationEpoch) return '';
      if (!retry || !isTransientProviderError(err) || attempt >= maxRetries) throw err;
      const backoff = Math.max(retryAfterMs(err.retryAfter), 10000 * 2 ** attempt);
      retryListeners.forEach((listener) => listener({ attempt: attempt + 1, delayMs: backoff, error: err }));
      if (task) {
        await observeProviderWait(scope, task, 'provider_retry_backoff', backoff,
          () => sleep(backoff, interruptible), () => ({
            interrupted: cancellationEpoch !== memoryCancellationEpoch,
          }), sourceRange);
      } else await timeOperation('provider_retry_backoff', () => sleep(backoff, interruptible), scope);
    }
  }
}

/** Subscribe to retries so a catch-up run can report its exact retry total. */
export function onMemoryRequestRetry(listener) {
  retryListeners.add(listener);
  return () => retryListeners.delete(listener);
}

/**
 * Strips reasoning blocks from a raw model response using SillyTavern's
 * reasoning template list. Tries every loaded template (non-strict mode so
 * the block does not have to be at the very start of the string) and returns
 * the content with all matched blocks removed.
 *
 * This piggybacks on ST's template knowledge so new model families are
 * supported automatically when ST adds templates for them, without any
 * changes needed here.
 *
 * Only applied on Ollama and OpenAI-compatible paths - the main API path
 * goes through ST's own pipeline which already strips reasoning blocks.
 *
 * @param {string} text
 * @returns {string}
 */
function stripThinkingBlocks(text) {
  if (!text) return text;
  let result = text;
  for (const template of reasoning_templates) {
    const parsed = parseReasoningFromString(result, { strict: false }, template);
    if (parsed?.content !== undefined && parsed.content !== result) {
      result = parsed.content;
    }
  }
  return result.trim();
}

/**
 * Cancels any in-flight Ollama or OpenAI-compat memory generation immediately.
 * The aborted fetch returns an empty string to its caller, which the existing
 * empty-response guards in compaction.js and the extraction functions treat as
 * "nothing to do" - the operation is silently skipped rather than erroring.
 * Has no effect if no external generation is currently running.
 */
export function abortCurrentMemoryGeneration() {
  memoryCancellationEpoch++;
  for (const controller of memoryAbortControllers) controller.abort();
  for (const finishWait of memoryRetryWaiters) finishWait();
  // Requests not yet started have no fetch to abort. Resolve them as an empty
  // provider result so existing empty-response safeguards preserve the last
  // committed state instead of leaving queue promises stranded.
  requestQueue.clear();
}

export function pauseCurrentMemoryGeneration() {
  memoryPauseEpoch++;
  requestQueue.pause();
  abortCurrentMemoryGeneration();
  return () => requestQueue.resume();
}

/**
 * Subscribe to bounded, content-free provider progress. Direct local
 * providers can report generated-output estimates while connection profiles
 * report request start/completion only, because their service returns a final
 * response rather than a stream.
 */
export function onMemoryRequestProgress(listener) {
  requestProgressListeners.add(listener);
  return () => requestProgressListeners.delete(listener);
}

function emitMemoryRequestProgress(event) {
  for (const listener of requestProgressListeners) {
    try { listener(event); } catch (error) { console.warn(`[${MODULE_NAME}] Progress listener failed:`, error); }
  }
}

function createMemoryRequestProgress(source, requestedOutputTokens, task = null) {
  const emit = currentMemoryRequestCallback(emitMemoryRequestProgress);
  const requestId = `memory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = {
    request_id: requestId,
    source,
    task: task ?? null,
    requested_output_tokens: Number(requestedOutputTokens) > 0 ? Number(requestedOutputTokens) : null,
    started_at: Date.now(),
  };
  emit({ ...base, event: 'started', streaming: false, generated_output_tokens: 0 });
  return {
    update: (generatedOutputTokens, { streaming = true } = {}) => emit({
      ...base, event: 'progress', streaming, generated_output_tokens: Math.max(0, Number(generatedOutputTokens) || 0),
    }),
    complete: (output) => emit({
      ...base, event: 'completed', streaming: false, generated_output_tokens: estimateTokens(output ?? ''), completed_at: Date.now(),
    }),
    fail: () => emit({ ...base, event: 'failed', streaming: false, completed_at: Date.now() }),
  };
}

/** Available LLM sources for memory operations. */
export const memory_sources = {
  main: 'main',
  webllm: 'webllm',
  ollama: 'ollama',
  openai_compatible: 'openai_compatible',
  connection_profile: 'connection_profile',
};

/**
 * Returns the currently configured memory source, defaulting to 'main'.
 * @returns {string}
 */
function getSource() {
  return extension_settings[MODULE_NAME]?.source ?? memory_sources.main;
}

/** Provider features the memory adapter can actually preserve end-to-end. */
export function getMemoryProviderCapabilities() {
  const source = getSource();
  return {
    source,
    system_role: [memory_sources.openai_compatible, memory_sources.ollama, memory_sources.webllm].includes(source),
    native_json_schema: [memory_sources.openai_compatible, memory_sources.ollama].includes(source),
    stop_sequences: [memory_sources.openai_compatible, memory_sources.ollama].includes(source),
    assistant_prefill: false,
    capability_source: source === memory_sources.connection_profile
      ? 'connection_profile_service_does_not_expose_role_or_schema_controls'
      : source === memory_sources.main
        ? 'main_generate_raw_does_not_expose_structured_chat_controls'
        : 'memory_adapter_supported',
  };
}

const RUNTIME_CONTEXT_LIMIT_STORAGE_KEY = 'smart-memory-enhanced:runtime-context-limits:v1';
const RUNTIME_CONTEXT_LIMIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function memoryProviderIdentity() {
  const settings = extension_settings[MODULE_NAME] ?? {};
  const source = getSource();
  const identity = {
    provider: source,
    model: source === memory_sources.openai_compatible ? settings.openai_compat_model ?? null
      : source === memory_sources.ollama ? settings.ollama_model ?? null
        : null,
    profile: source === memory_sources.connection_profile ? getConnectionProfileId() : null,
    endpoint: source === memory_sources.openai_compatible ? settings.openai_compat_url ?? null
      : source === memory_sources.ollama ? settings.ollama_url ?? null
        : source === memory_sources.connection_profile ? 'connection-manager' : 'sillytavern-main',
    configured_preference: source === memory_sources.connection_profile
      ? settings.connection_profile_context_sizes?.[getConnectionProfileId()] ?? null
      : settings.context_length ?? null,
    transport: source === memory_sources.connection_profile ? 'connection-manager-chat-completion'
      : source === memory_sources.openai_compatible ? (settings.openai_compat_server_proxy ? 'server-proxy-stream'
        : settings.openai_compat_direct_streaming ? 'direct-or-proxy-stream' : 'server-proxy')
        : source,
  };
  return { ...identity, signature: safePromptFingerprint(JSON.stringify(identity)) };
}

function readRuntimeContextLimits() {
  const merged = { ...(extension_settings[MODULE_NAME]?.runtime_context_limits ?? {}) };
  try { Object.assign(merged, JSON.parse(localStorage.getItem(RUNTIME_CONTEXT_LIMIT_STORAGE_KEY) ?? '{}')); } catch { /* optional crash-safe copy */ }
  Object.assign(merged, getContext()?.chatMetadata?.[META_KEY]?.catch_up_checkpoint?.runtime_context_limits ?? {});
  return merged;
}

/** Returns a privacy-safe copy for diagnostics and recovery UI. */
export function getRuntimeContextLimitDiagnostics() {
  return cloneSerializableDomain(readRuntimeContextLimits(), {
    path: '$.runtime_context_limits', stage: 'runtime_context_projection',
    operation_type: 'provider_configuration',
  });
}

function runtimeContextLimitLookup(identity = memoryProviderIdentity(), now = Date.now()) {
  const records = readRuntimeContextLimits();
  return classifyRuntimeContextLimitLookup(records, identity.signature, now, RUNTIME_CONTEXT_LIMIT_MAX_AGE_MS);
}

function activeRuntimeContextLimit(identity = memoryProviderIdentity()) {
  return runtimeContextLimitLookup(identity).record;
}

function persistRuntimeContextLimit(classification, identity = memoryProviderIdentity()) {
  const reported = Number(classification?.reported_context_tokens);
  if (!Number.isFinite(reported) || reported <= 0) return null;
  const current = activeRuntimeContextLimit(identity)?.effective_context_limit;
  const record = {
    schema_version: 1,
    provider_signature: identity.signature,
    provider: identity.provider,
    model: classification.model ?? identity.model,
    profile: identity.profile ? String(identity.profile) : null,
    endpoint_fingerprint: safePromptFingerprint(String(identity.endpoint ?? 'unknown')),
    transport: identity.transport,
    engine_session_fingerprint: classification.engine_session_fingerprint ?? null,
    effective_context_limit: current ? Math.min(current, reported) : reported,
    prior_effective_context_limit: current ?? null,
    provider_limit_changed: Boolean(current && current !== reported),
    discovery_source: 'structured_provider_overflow',
    learned_at: Date.now(),
    confidence: 'provider_reported',
    invalidation: 'provider_model_profile_endpoint_transport_change_or_seven_day_expiry',
  };
  const settings = extension_settings[MODULE_NAME] ??= {};
  settings.runtime_context_limits ??= {};
  settings.runtime_context_limits[identity.signature] = record;
  try {
    const stored = readRuntimeContextLimits();
    stored[identity.signature] = record;
    localStorage.setItem(RUNTIME_CONTEXT_LIMIT_STORAGE_KEY, JSON.stringify(stored));
  } catch { /* ordinary settings and the run checkpoint remain available */ }
  const checkpoint = getContext()?.chatMetadata?.[META_KEY]?.catch_up_checkpoint;
  if (checkpoint?.run_id) {
    checkpoint.runtime_context_limits ??= {};
    checkpoint.runtime_context_limits[identity.signature] = record;
    checkpoint.updated_at = Date.now();
  }
  let localStorageVerified = false;
  try {
    const persisted = JSON.parse(localStorage.getItem(RUNTIME_CONTEXT_LIMIT_STORAGE_KEY) ?? '{}')?.[identity.signature];
    localStorageVerified = Number(persisted?.effective_context_limit) === Number(record.effective_context_limit);
  } catch { /* reported explicitly below */ }
  record.persistence_verification = {
    extension_settings: settings.runtime_context_limits?.[identity.signature] === record,
    local_storage: localStorageVerified,
    active_checkpoint: checkpoint?.run_id ? checkpoint.runtime_context_limits?.[identity.signature] === record : null,
  };
  // Refresh the crash-safe copy with the verification result included.
  try {
    const stored = JSON.parse(localStorage.getItem(RUNTIME_CONTEXT_LIMIT_STORAGE_KEY) ?? '{}');
    stored[identity.signature] = record;
    localStorage.setItem(RUNTIME_CONTEXT_LIMIT_STORAGE_KEY, JSON.stringify(stored));
  } catch { /* diagnostics already report that the copy was not verified */ }
  saveSettingsDebounced();
  saveSettingsDebounced.flush?.();
  return record;
}

export function getMemorySource() {
  return getSource();
}

/** Returns a safe input budget for the active memory provider. */
export function getMemoryInputBudget(responseLength) {
  return getMemoryRequestBudget(responseLength).usableInputTokens;
}

/** Returns the exact context accounting contract used by extraction preflight. */
export function getMemoryRequestBudget(responseLength) {
  const settings = extension_settings[MODULE_NAME] ?? {};
  const profileId = getConnectionProfileId();
  const profileLimit = settings.connection_profile_context_sizes?.[profileId];
  const configuredContextLimit = getSource() === memory_sources.connection_profile && Number(profileLimit) > 0
    ? Number(profileLimit)
    : getMaxContextSize(responseLength);
  const identity = memoryProviderIdentity();
  const runtimeLookup = runtimeContextLimitLookup(identity);
  const runtime = runtimeLookup.record;
  const effectiveContextLimit = resolveEffectiveContextLimit(
    configuredContextLimit,
    runtime?.effective_context_limit,
  ) ?? configuredContextLimit;
  const reservedOutputTokens = responseLength > 0 ? responseLength : getGenerationBudget();
  return {
    configuredContextLimit,
    effectiveContextLimit,
    runtimeContextLimit: runtime?.effective_context_limit ?? null,
    runtimeContextLimitSource: runtime?.discovery_source ?? null,
    runtimeContextLookup: {
      status: runtimeLookup.status,
      miss_reason: runtimeLookup.miss_reason,
      provider_signature: identity.signature,
      learned_at: runtime?.learned_at ?? runtimeLookup.expired_record_learned_at ?? null,
      applied_before_request: runtimeLookup.status === 'hit',
    },
    providerSignature: identity.signature,
    reservedOutputTokens: Math.max(0, reservedOutputTokens),
    safetyMargin: 1000,
    protocolOverhead: 256,
    usableInputTokens: Math.max(500, effectiveContextLimit - Math.max(0, reservedOutputTokens) - 1000 - 256),
  };
}

/**
 * Returns the configured ST connection profile ID, or null if not set.
 * @returns {string|null}
 */
function getConnectionProfileId() {
  return extension_settings[MODULE_NAME]?.connection_profile_id ?? null;
}

/**
 * Connection profiles send messages through each model's native chat template.
 * Some templates (including Mistral Nemo) reject consecutive same-role turns.
 * Imported and group chats commonly contain those turns, so merge them before
 * dispatching while preserving every message's text.
 *
 * @param {Array<{role: string, content: string}>} priorMessages
 * @param {string} prompt
 * @returns {Array<{role: 'user'|'assistant', content: string}>}
 */
function normalizeConnectionProfileMessages(priorMessages, prompt) {
  const messages = [...priorMessages, { role: 'user', content: prompt }]
    .filter((message) => message?.content?.trim())
    .map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: String(message.content),
    }));

  const normalized = [];
  for (const message of messages) {
    const previous = normalized[normalized.length - 1];
    if (previous?.role === message.role) {
      previous.content += `\n\n${message.content}`;
    } else {
      normalized.push(message);
    }
  }

  // A few imported chats begin with an assistant turn. Supply the required
  // opening user turn without dropping or relabelling the original content.
  if (normalized[0]?.role === 'assistant') {
    normalized.unshift({ role: 'user', content: 'Previous conversation context follows.' });
  }
  return normalized;
}

/**
 * Sends a prompt through a saved ST connection profile using ConnectionManagerRequestService.
 * Works with any profile type the connection manager supports (Ollama, OpenAI-compatible,
 * cloud providers, etc.). The profile must exist and have a supported API type.
 * @param {string} prompt
 * @param {Array} [priorMessages] - Optional prior turn messages (chat completion profiles only).
 * @param {number} [maxTokens]
 * @returns {Promise<string>}
 */
async function generateWithConnectionProfile(
  prompt,
  priorMessages = [],
  maxTokens = getGenerationBudget(),
  diagnosticContext = {},
) {
  const profileId = getConnectionProfileId();
  if (!profileId)
    throw new Error(
      'No ST connection profile selected. Choose a profile in Smart Memory settings.',
    );

  // Build a messages array so chat completion profiles get conversational context.
  // For text completion profiles, ConnectionManagerRequestService constructs the
  // prompt string internally using the profile's instruct template.
  const messages = normalizeConnectionProfileMessages(priorMessages, prompt);
  const rawMessageCount = [...priorMessages, { role: 'user', content: prompt }]
    .filter((message) => message?.content?.trim()).length;
  const limit = maxTokens > 0 ? maxTokens : undefined;
  const progress = createMemoryRequestProgress(memory_sources.connection_profile, limit, diagnosticContext.task);
  try {
    const result = await ConnectionManagerRequestService.sendRequest(profileId, messages, limit);
    // result is ExtractedData with a `.content` field containing the response text.
    const output = result?.content ?? '';
    diagnosticContext.onRequestDiagnostic?.({
      provider: 'connection_profile', profile_id: String(profileId), transport_completed: true,
      http_status: null, response_envelope_present: Boolean(result),
      response_top_level_type: result === null ? 'null' : Array.isArray(result) ? 'array' : typeof result,
      provider_error_envelope_present: Boolean(result?.error), normalized_provider_error_code: result?.error?.code ?? result?.error?.type ?? null,
      choices_array_present: Array.isArray(result?.choices), choices_length: Array.isArray(result?.choices) ? result.choices.length : null,
      message_object_present: Boolean(result?.choices?.[0]?.message),
      content_field_present: Object.hasOwn(result ?? {}, 'content'),
      content_field_type: Object.hasOwn(result ?? {}, 'content') ? (result.content === null ? 'null' : typeof result.content) : null,
      content_length: String(output).length,
      finish_reason: result?.finish_reason ?? result?.finishReason ?? null,
      reported_input_tokens: Number(result?.usage?.prompt_tokens ?? result?.usage?.input_tokens) || null,
      reported_output_tokens: Number(result?.usage?.completion_tokens ?? result?.usage?.output_tokens) || null,
      streaming_observed: false, streaming_chunk_count: null,
      content_delta_observed: null,
      classification: !result ? 'no_response_body'
        : result?.error ? 'provider_error_envelope'
          : !Object.hasOwn(result, 'content') ? 'adapter_missing_content_field'
            : result.content === null ? 'adapter_null_content'
              : typeof result.content !== 'string' ? 'adapter_non_string_content'
                : result.content.length === 0 ? 'adapter_empty_string_content'
                  : result.content.trim().length === 0 ? 'adapter_whitespace_only_content' : 'adapter_content_string',
      timeout: false, cancelled: false, aborted: false, unload_observed: false, connection_reset: false,
    });
    progress.complete(output);
    return output;
  } catch (error) {
    progress.fail();
    // Connection profiles hide their serialized request behind SillyTavern's
    // request service. Keep a small, content-free footprint on the error so
    // an HTTP 400 can be diagnosed from exported catch-up diagnostics without
    // leaking chat text or a full prompt into the browser console.
    const estimatedInputTokens = messages.reduce((total, message) => total + estimateTokens(message.content), 0);
    const profileContextLimit = extension_settings[MODULE_NAME]?.connection_profile_context_sizes?.[profileId];
    const contextLimit = Number(profileContextLimit) > 0 ? Number(profileContextLimit) : getMaxContextSize(maxTokens);
    const requestDiagnostics = {
      provider: 'connection_profile',
      profile_id: String(profileId),
      model_name: diagnosticContext.modelName ?? null,
      task: diagnosticContext.task ?? 'unspecified',
      endpoint_category: 'connection-manager-chat-completion',
      request_mode: priorMessages.length ? 'contextual-extraction' : 'standalone-extraction',
      http_status: providerErrorStatus(error) ?? (/bad request/i.test(providerErrorText(error)) ? 400 : null),
      message_count: messages.length,
      message_roles: messages.map((message) => String(message?.role ?? 'unknown')),
      first_role: messages[0]?.role ?? null,
      last_role: messages.at(-1)?.role ?? null,
      role_sequence_valid: !messages.some((message, index) => index > 0 && message?.role === messages[index - 1]?.role && message?.role !== 'system'),
      message_normalization_applied: true,
      adjacent_same_role_messages_merged: rawMessageCount > messages.length,
      requested_output_tokens: limit ?? null,
      stop_field_present: false,
      unsupported_or_omitted_parameters: [],
      estimated_input_tokens: estimatedInputTokens,
      configured_context_tokens: contextLimit,
      estimated_total_tokens: estimatedInputTokens + (limit ?? 0),
      prompt_character_count: String(prompt ?? '').length,
      prompt_fingerprint: safePromptFingerprint(prompt),
      structured_output_expected: /\[[A-Z_]+(?:[\]:])|structured (?:data|output)/i.test(String(prompt ?? '')),
      sanitized_provider_error: sanitizeProviderError(error),
      likely_cause: estimatedInputTokens + (limit ?? 0) > contextLimit
        ? 'estimated_context_overflow'
        : 'provider_rejected_request',
    };
    if (error && typeof error === 'object') error.sme_request_diagnostics = requestDiagnostics;
    diagnosticContext.onRequestDiagnostic?.({
      ...requestDiagnostics, transport_completed: false, response_envelope_present: false,
      content_field_present: false, content_length: 0, finish_reason: null,
      reported_input_tokens: null, reported_output_tokens: null,
      streaming_observed: false, streaming_chunk_count: null,
      timeout: /timeout/i.test(providerErrorText(error)), cancelled: false,
      aborted: error?.name === 'AbortError', unload_observed: false,
      connection_reset: /(?:connection reset|econnreset)/i.test(providerErrorText(error)),
    });
    throw error;
  }
}

/** A stable, non-reversible prompt marker for correlating repeated 400s. */
function safePromptFingerprint(prompt) {
  let hash = 2166136261;
  for (const character of String(prompt ?? '')) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16)}`;
}

/** Removes credentials and oversized response bodies from provider diagnostics. */
function sanitizeProviderError(error) {
  const raw = providerErrorChain(error)
    .map((item) => item?.body ?? item?.response?.data ?? item?.message ?? '')
    .filter(Boolean)
    .join(' Caused by: ') || 'Provider request failed';
  return raw
    .replace(/(bearer|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/https?:\/\/[^\s"']+/gi, '[url redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, 500);
}

/**
 * Returns the configured Ollama base URL, stripped of trailing slashes.
 * @returns {string}
 */
function getOllamaUrl() {
  return (extension_settings[MODULE_NAME]?.ollama_url || 'http://localhost:11434').replace(
    /\/$/,
    '',
  );
}

/**
 * Fetches the list of model names installed in a local Ollama instance.
 * Throws if the request fails or Ollama is unreachable.
 * @param {string} [baseUrl] - Ollama base URL. Defaults to the configured URL.
 * @returns {Promise<string[]>} Sorted list of model names.
 */
export async function fetchOllamaModels(baseUrl) {
  const url = (baseUrl || getOllamaUrl()).replace(/\/$/, '');
  const response = await fetch(`${url}/api/tags`);
  if (!response.ok) throw new Error(`Ollama responded with ${response.status}`);
  const data = await response.json();
  return (data.models || [])
    .map((m) => m.name)
    .filter((name) => typeof name === 'string' && name.length > 0)
    .sort();
}

async function readOllamaStream(response, progress) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      output += event?.message?.content ?? '';
      progress.update(estimateTokens(output));
    }
    if (done) break;
  }
  return output;
}

async function readOpenAiStream(response, progress) {
  const reader = response.body?.getReader();
  if (!reader) return { output: '', eventCount: 0, contentDeltaCount: 0, finishReason: null, usage: null,
    eventAudit: summarizeOpenAiStreamEvents([], 0, {}), providerError: null };
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  let eventCount = 0;
  let contentDeltaCount = 0;
  let finishReason = null;
  let usage = null;
  let eventName = 'message';
  let providerError = null;
  const retainedEvents = [];
  const typeCounts = {};
  const inspect = (payload) => {
    const inspected = inspectOpenAiSsePayload(payload, eventCount + 1, eventName);
    eventCount++;
    const kind = inspected.summary.classification;
    typeCounts[kind] = Number(typeCounts[kind] ?? 0) + 1;
    if (retainedEvents.length < OPENAI_STREAM_EVENT_SAMPLE_LIMIT) retainedEvents.push(inspected.summary);
    if (inspected.content || inspected.alternate) contentDeltaCount++;
    output += inspected.content || inspected.alternate || '';
    finishReason = inspected.finishReason ?? finishReason;
    usage = inspected.usage ?? usage;
    providerError = inspected.providerError ?? providerError;
    progress.update(estimateTokens(output));
    eventName = 'message';
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('event:')) { eventName = line.slice(6).trim() || 'message'; continue; }
      if (line.startsWith(':')) { eventName = 'keepalive_comment'; inspect(''); continue; }
      if (line.startsWith('data:')) inspect(line.slice(5).trim());
    }
    if (done && buffer.trim().startsWith('data:')) inspect(buffer.trim().slice(5).trim());
    if (done) break;
  }
  return { output, eventCount, contentDeltaCount, finishReason, usage, providerError,
    eventAudit: summarizeOpenAiStreamEvents(retainedEvents, eventCount, typeCounts) };
}

/**
 * Sends a prompt to an Ollama instance and returns the response text.
 * Uses the /api/chat endpoint with a single user message.
 * @param {string} prompt
 * @param {Array} [priorMessages] - Optional prior messages for summarization context.
 * @param {number} [numPredict] - Token generation limit passed as Ollama's num_predict option.
 * @returns {Promise<string>}
 */
async function generateOllama(prompt, priorMessages = [], numPredict = getGenerationBudget(), {
  task = null, providerConstraints = null,
} = {}) {
  const settings = extension_settings[MODULE_NAME];
  const url = getOllamaUrl();
  const model = settings?.ollama_model;
  if (!model) throw new Error('No Ollama model selected. Choose a model in Smart Memory settings.');

  const messages = [...priorMessages, { role: 'user', content: prompt }];

  const thisController = new AbortController();
  memoryAbortControllers.add(thisController);
  const progress = createMemoryRequestProgress(memory_sources.ollama, numPredict, task);
  const stream = requestProgressListeners.size > 0;
  try {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream,
        ...(providerConstraints?.jsonSchema ? { format: providerConstraints.jsonSchema } : {}),
        options: {
          num_predict: numPredict,
          ...(providerConstraints?.stop?.length ? { stop: providerConstraints.stop } : {}),
        },
      }),
      signal: thisController.signal,
    });
    if (!response.ok) throw await providerHttpError(response, 'Ollama');
    const output = stream ? await readOllamaStream(response, progress) : (await response.json()).message?.content ?? '';
    progress.complete(output);
    return output;
  } catch (err) {
    if (err.name === 'AbortError') { progress.fail(); return ''; }
    progress.fail();
    throw err;
  } finally {
    memoryAbortControllers.delete(thisController);
  }
}

/**
 * Returns true if the given URL points to a local or private network address.
 * Local URLs are fetched directly from the browser; remote URLs are routed
 * through ST's server-side proxy to avoid CORS restrictions.
 * Covers IPv4 loopback, all RFC-1918 private ranges, and IPv6 loopback,
 * link-local, and unique-local ranges.
 * @param {string} url
 * @returns {boolean}
 */
function isLocalUrl(url) {
  try {
    const { hostname } = new URL(url);
    // Strip brackets from IPv6 addresses (e.g. [::1] -> ::1)
    const host = hostname.replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      /^192\.168\./.test(host) ||
      /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^fc/i.test(host) || // IPv6 unique local fc00::/7
      /^fd/i.test(host) || // IPv6 unique local fd00::/8
      /^fe80/i.test(host) // IPv6 link-local
    );
  } catch {
    return false;
  }
}

/**
 * Sends a prompt to an OpenAI-compatible API and returns the response text.
 *
 * Local URLs (localhost, private network ranges) are fetched directly from
 * the browser - no CORS issue since they are same-network. Remote/cloud URLs
 * are routed through ST's server-side proxy (/api/backends/chat-completions/generate)
 * to avoid CORS restrictions that cloud providers impose on browser origins.
 *
 * @param {string} prompt
 * @param {Array} [priorMessages] - Optional prior messages for summarization context.
 * @param {number} responseLength
 * @returns {Promise<string>}
 */
async function generateOpenAICompat(
  prompt,
  priorMessages = [],
  responseLength = getGenerationBudget(),
  { task = null, onRequestDiagnostic = null, providerConstraints = null } = {},
) {
  const settings = extension_settings[MODULE_NAME];
  const baseUrl = (settings?.openai_compat_url || '').replace(/\/$/, '').replace(/\/v1$/, '');
  if (!baseUrl) throw new Error('No API URL configured for OpenAI Compatible source.');
  const apiKey = settings?.openai_compat_key || '';
  const model = settings?.openai_compat_model || '';

  const messages = [...priorMessages, { role: 'user', content: prompt }];

  {
    const thisController = new AbortController();
    memoryAbortControllers.add(thisController);
    const progress = createMemoryRequestProgress(memory_sources.openai_compatible, responseLength, task);
    // A hostname is normally routed through SillyTavern's proxy for CORS
    // safety. Users may explicitly trust a LAN/DNS endpoint instead, allowing
    // its browser-visible SSE stream to drive the live ETA. Direct failure
    // falls back to the proxy below, so this option never makes extraction
    // unavailable merely because CORS is not configured.
    const serverMode = settings?.openai_compat_server_proxy === true;
    const useTrustedDirectEndpoint = !serverMode
      && (isLocalUrl(baseUrl) || settings?.openai_compat_direct_streaming === true);
    const stream = requestProgressListeners.size > 0 && (serverMode || useTrustedDirectEndpoint);
    const requestLinkId = `openai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const fetchProxy = (streaming = false) => {
      const proxyBody = {
        chat_completion_source: 'custom', custom_url: `${baseUrl}/v1`, messages,
        model: model || undefined, max_tokens: responseLength > 0 ? responseLength : undefined,
        stream: streaming,
        ...(providerConstraints?.responseFormat ? { response_format: providerConstraints.responseFormat } : {}),
        ...(providerConstraints?.stop?.length ? { stop: providerConstraints.stop } : {}),
      };
      if (apiKey) proxyBody.custom_include_headers = `Authorization: Bearer ${apiKey}`;
      return fetch('/api/backends/chat-completions/generate', {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(proxyBody), signal: thisController.signal,
      });
    };
    try {
      let response;
      let responseStreams = stream;
      let endpointCategory = 'sillytavern-proxy';
      if (useTrustedDirectEndpoint) {
        // Direct fetch for local servers - no CORS issue on private network addresses.
        const headers = { 'Content-Type': 'application/json' };
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
        try {
          response = await fetch(`${baseUrl}/v1/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: model || undefined,
              messages,
              max_tokens: responseLength > 0 ? responseLength : undefined,
              stream,
              ...(providerConstraints?.responseFormat ? { response_format: providerConstraints.responseFormat } : {}),
              ...(providerConstraints?.stop?.length ? { stop: providerConstraints.stop } : {}),
            }),
            signal: thisController.signal,
          });
          endpointCategory = stream ? 'direct-stream' : 'direct-nonstream';
        } catch (directError) {
          if (isLocalUrl(baseUrl) || directError?.name === 'AbortError') throw directError;
          console.warn(`[${MODULE_NAME}] Direct streaming endpoint unavailable; falling back to SillyTavern proxy.`, directError);
        }
      }
      if (!response) {
        responseStreams = serverMode && stream;
        response = await fetchProxy(responseStreams);
        if (responseStreams && response.headers.get('content-type')?.includes('application/json')) {
          responseStreams = false;
        }
        endpointCategory = responseStreams ? 'sillytavern-proxy-stream' : 'sillytavern-proxy';
      }

      if (response.ok) {
        let responseBody = null;
        let data = null;
        if (!responseStreams) {
          responseBody = await response.text();
          if (responseBody.trim()) {
            try { data = JSON.parse(responseBody); }
            catch (error) {
              onRequestDiagnostic?.({
                provider: 'openai_compatible', model_name: model || null,
                endpoint_category: endpointCategory,
                http_status: response.status, transport_completed: true,
                response_envelope_present: true, response_top_level_type: 'invalid_json_text',
                provider_error_envelope_present: false, normalized_provider_error_code: null,
                content_length: 0, streaming_observed: false, streaming_chunk_count: null,
                content_delta_observed: null, parser_state: 'invalid_json', classification: 'response_json_parse_failure',
              });
              throw error;
            }
          }
        }
        if (data?.error) {
          const envelope = classifyOpenAiResponseEnvelope({ bodyPresent: Boolean(responseBody?.length), data });
          onRequestDiagnostic?.({
            provider: 'openai_compatible', model_name: model || null,
            endpoint_category: endpointCategory,
            http_status: response.status, transport_completed: true, ...envelope,
            finish_reason: null, streaming_observed: responseStreams, streaming_chunk_count: 0,
            content_delta_observed: false,
          });
          const providerError = new Error(data.error.message || 'OpenAI Compatible API error');
          providerError.status = response.status;
          providerError.data = data;
          throw providerError;
        }
        const streamResult = responseStreams ? await readOpenAiStream(response, progress) : null;
        if (streamResult?.providerError) {
          onRequestDiagnostic?.({
            provider: 'openai_compatible', model_name: model || null, request_link_id: requestLinkId,
            endpoint_category: endpointCategory, http_status: response.status, transport_completed: true,
            response_envelope_present: true, provider_error_envelope_present: true,
            normalized_provider_error_code: streamResult.providerError.code == null ? null : String(streamResult.providerError.code),
            content_length: streamResult.output.length, streaming_observed: true,
            streaming_chunk_count: streamResult.eventCount, content_delta_observed: streamResult.contentDeltaCount > 0,
            parser_state: 'parsed_provider_error_event', classification: 'stream_provider_error_envelope',
            stream_event_audit: streamResult.eventAudit,
          });
          const streamError = new Error(streamResult.providerError.message || 'OpenAI Compatible stream returned an error');
          streamError.status = response.status;
          streamError.data = { error: streamResult.providerError };
          throw streamError;
        }
        const fallback = await runAuthorizedEmptyStreamFallback({
          directStream: responseStreams && useTrustedDirectEndpoint, httpStatus: response.status, output: streamResult?.output,
          contentDeltaCount: streamResult?.contentDeltaCount,
          permitted: settings?.openai_compat_empty_stream_proxy_fallback !== false,
        }, () => fetchProxy(false));
        if (fallback.used) {
          onRequestDiagnostic?.({
            provider: 'openai_compatible', model_name: model || null, request_link_id: requestLinkId,
            endpoint_category: 'direct-stream', http_status: response.status, transport_completed: true,
            response_envelope_present: streamResult.eventCount > 0, provider_error_envelope_present: false,
            normalized_provider_error_code: null, content_length: 0, streaming_observed: true,
            streaming_chunk_count: streamResult.eventCount, content_delta_observed: false,
            parser_state: 'parsed_no_content_bearing_events', classification: 'direct_stream_empty_fallback_scheduled',
            terminal_adaptation: 'same_provider_proxy_nonstream_retry', fallback_permitted: true,
            stream_event_audit: streamResult.eventAudit,
          });
          const fallbackResponse = fallback.response;
          if (!fallbackResponse.ok) {
            throw await providerHttpError(fallbackResponse, 'OpenAI Compatible proxy fallback', 'sillytavern-proxy-fallback');
          }
          const fallbackBody = await fallbackResponse.text();
          let fallbackData = null;
          try { fallbackData = fallbackBody.trim() ? JSON.parse(fallbackBody) : null; }
          catch {
            onRequestDiagnostic?.({ provider: 'openai_compatible', model_name: model || null, request_link_id: requestLinkId,
              predecessor_endpoint_category: 'direct-stream', endpoint_category: 'sillytavern-proxy-fallback',
              http_status: fallbackResponse.status, transport_completed: true, response_envelope_present: Boolean(fallbackBody),
              parser_state: 'invalid_json', classification: 'fallback_response_json_parse_failure' });
            throw new Error('OpenAI Compatible proxy fallback returned invalid JSON');
          }
          const fallbackEnvelope = classifyOpenAiResponseEnvelope({ bodyPresent: Boolean(fallbackBody), data: fallbackData });
          const fallbackContent = typeof fallbackData?.choices?.[0]?.message?.content === 'string'
            ? fallbackData.choices[0].message.content : '';
          onRequestDiagnostic?.({
            provider: 'openai_compatible', model_name: model || null, request_link_id: requestLinkId,
            predecessor_endpoint_category: 'direct-stream', endpoint_category: 'sillytavern-proxy-fallback',
            http_status: fallbackResponse.status, transport_completed: true, ...fallbackEnvelope,
            finish_reason: fallbackData?.choices?.[0]?.finish_reason ?? null,
            reported_input_tokens: Number(fallbackData?.usage?.prompt_tokens) || null,
            reported_output_tokens: Number(fallbackData?.usage?.completion_tokens) || null,
            streaming_observed: false, timeout: false, cancelled: false, aborted: false,
            connection_reset: false, parser_state: 'parsed', terminal_adaptation: 'same_provider_proxy_nonstream_retry',
          });
          if (fallbackData?.error) {
            const fallbackError = new Error(fallbackData.error.message || 'OpenAI Compatible proxy fallback error');
            fallbackError.status = fallbackResponse.status;
            fallbackError.data = fallbackData;
            throw fallbackError;
          }
          progress.complete(fallbackContent);
          return fallbackContent;
        }
        const message = data?.choices?.[0]?.message;
        const content = responseStreams ? streamResult.output : message?.content;
        const output = typeof content === 'string' ? content : '';
        const envelope = classifyOpenAiResponseEnvelope(responseStreams ? {
          bodyPresent: true, streaming: true, streamEventCount: streamResult.eventCount,
          contentDeltaCount: streamResult.contentDeltaCount, streamOutput: output,
        } : { bodyPresent: Boolean(responseBody?.length), data });
        onRequestDiagnostic?.({
          provider: 'openai_compatible', model_name: model || null,
          endpoint_category: endpointCategory,
          http_status: response.status, transport_completed: true, ...envelope,
          finish_reason: responseStreams ? streamResult.finishReason : data?.choices?.[0]?.finish_reason ?? null,
          reported_input_tokens: Number((responseStreams ? streamResult.usage : data?.usage)?.prompt_tokens) || null,
          reported_output_tokens: Number((responseStreams ? streamResult.usage : data?.usage)?.completion_tokens) || null,
          streaming_observed: responseStreams,
          timeout: false, cancelled: false, aborted: false, connection_reset: false,
          parser_state: 'parsed',
          request_link_id: requestLinkId,
          fallback_permitted: responseStreams ? useTrustedDirectEndpoint && settings?.openai_compat_empty_stream_proxy_fallback !== false : null,
          fallback_unavailable_reason: responseStreams && !output && settings?.openai_compat_empty_stream_proxy_fallback === false
            ? 'disabled_by_user_configuration' : null,
          stream_event_audit: responseStreams ? streamResult.eventAudit : null,
        });
        progress.complete(output);
        return output;
      }

      throw await providerHttpError(response, 'OpenAI Compatible API', endpointCategory);
    } catch (err) {
      if (err.name === 'AbortError') {
        onRequestDiagnostic?.({ provider: 'openai_compatible', model_name: model || null,
          transport_completed: false, response_envelope_present: false, classification: 'request_aborted',
          timeout: false, cancelled: true, aborted: true, connection_reset: false,
          streaming_observed: stream, streaming_chunk_count: null, content_delta_observed: false });
        progress.fail(); return '';
      }
      progress.fail();
      throw err;
    } finally {
      memoryAbortControllers.delete(thisController);
    }
  }
}

/**
 * Generate a response for extraction tasks.
 *
 * The prompt must be fully self-contained - all context the model needs (chat
 * history, existing memories, etc.) should already be embedded in the prompt
 * string. This is how all extraction prompts in prompts.js are written.
 *
 * @param {string} prompt - The complete prompt to send
 * @param {object} [options]
 * @param {number} [options.responseLength=600] - Max tokens to generate
 * @returns {Promise<string>} The raw model response
 */
export async function generateMemoryExtract(prompt, {
  responseLength = 600, task = null, systemPrompt = null,
  providerConstraints = null, onRequestDiagnostic: reportDiagnostic = null,
  retry = true,
} = {}) {
  const onRequestDiagnostic = currentMemoryRequestCallback(reportDiagnostic);
  try {
    return await queueMemoryRequest(providerTimingTask(task, 'other-extraction'), async () => {
      const source = getSource();
      const capabilities = getMemoryProviderCapabilities();
      const priorMessages = systemPrompt && capabilities.system_role
        ? [{ role: 'system', content: String(systemPrompt) }] : [];
      const effectivePrompt = systemPrompt && !capabilities.system_role
        ? `${String(systemPrompt)}\n\n${String(prompt)}` : prompt;
      let raw;

  if (source === memory_sources.ollama) {
    raw = await generateOllama(effectivePrompt, priorMessages, responseLength, {
      task, providerConstraints: capabilities.native_json_schema ? providerConstraints : null,
    });
  } else if (source === memory_sources.openai_compatible) {
    raw = await generateOpenAICompat(effectivePrompt, priorMessages, responseLength, {
      task, onRequestDiagnostic,
      providerConstraints: capabilities.native_json_schema ? providerConstraints : null,
    });
  } else if (source === memory_sources.connection_profile) {
    raw = await generateWithConnectionProfile(effectivePrompt, [], responseLength, { task, onRequestDiagnostic });
  } else if (source === memory_sources.webllm) {
    if (!isWebLlmSupported()) {
      console.warn(
        `[${MODULE_NAME}] WebLLM source selected but WebLLM is not available, falling back to main`,
      );
      raw = await generateRaw({ prompt: effectivePrompt, instruct: false, quietToLoud: false, responseLength });
    } else {
      const messages = [...priorMessages, { role: 'user', content: effectivePrompt }];
      const params = responseLength > 0 ? { max_tokens: responseLength } : {};
      raw = await generateWebLlmChatPrompt(messages, params);
    }
  } else {
    // Default: main API. instruct:false prevents the instruct template from
    // wrapping the extraction prompt, which is important for our tagged-line
    // output format ([type:score:expiration] lines). This is a supported
    // generateRaw parameter in SillyTavern. The parsers are also resilient -
    // they only match valid tagged lines and ignore everything else - so even
    // if this were silently ignored the output would still parse correctly.
    raw = await generateRaw({ prompt: effectivePrompt, instruct: false, quietToLoud: false, responseLength });
  }

  // Main API path: ST already strips reasoning blocks in its own pipeline.
  // All other paths (Ollama, OpenAI-compat, connection profile, WebLLM) bypass ST, so we strip here.
  const needsStrip = source !== memory_sources.main;
  const stripped = needsStrip ? stripThinkingBlocks(raw ?? '') : (raw ?? '');
  // Truncate to responseLength characters as a rough bound - the thinking block
  // may have inflated the raw output far beyond the intended budget.
  // 4 chars/token is a conservative estimate; actual token count may be lower.
  // Floor at generation_budget so thinking models that produce long reasoning blocks
  // don't have their actual output silently truncated when responseLength is tuned tightly.
  // When the generation budget is -1 (unlimited), skip truncation entirely.
  const charLimit =
    responseLength > 0 && getGenerationBudget() !== -1
      ? Math.max(responseLength, getGenerationBudget()) * 4
      : null;
      return charLimit !== null && stripped.length > charLimit
        ? stripped.slice(0, charLimit) : stripped;
      },
      { retry },
    );
  } catch (error) {
    if (error?.code === MEMORY_REQUEST_PAUSED) throw error;
    const identity = memoryProviderIdentity();
    const budgetBefore = getMemoryRequestBudget(responseLength);
    const classification = classifyContextOverflow(error, {
      provider: identity.provider,
      model: identity.model,
      transport: identity.transport,
      configuredContextLimit: budgetBefore.configuredContextLimit,
      effectiveContextLimitBefore: budgetBefore.effectiveContextLimit,
    });
    if (classification) {
      const learned = persistRuntimeContextLimit(classification, identity);
      error.sme_request_diagnostics = {
        ...(error.sme_request_diagnostics ?? {}),
        context_overflow: {
          ...classification,
          effective_context_limit_after: learned?.effective_context_limit
            ?? classification.effective_context_limit_after,
        },
        likely_cause: 'provider_reported_context_overflow',
      };
    }
    throw error;
  }
}

export async function probeMemoryProviderAccess() {
  const provider = memoryProviderIdentity().signature;
  const key = extension_settings[MODULE_NAME]?.openai_compat_key;
  const response = await generateMemoryExtract('Reply with OK only.', {
    task: 'provider-access-check', responseLength: 16, retry: false,
  });
  return Boolean(response?.trim()) && memoryProviderIdentity().signature === provider
    && extension_settings[MODULE_NAME]?.openai_compat_key === key;
}

/**
 * Trims a messages array to the most recent entries that fit within a token budget.
 * Drops from the front (oldest messages) so the most recent context is preserved.
 * Always keeps at least one message so the caller never receives an empty array.
 * @param {Array<{role: string, content: string}>} messages
 * @param {number} budget - Max tokens of message content to keep.
 * @returns {Array<{role: string, content: string}>}
 */
function trimToBudget(messages, budget) {
  let total = 0;
  const kept = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const tokens = estimateTokens(messages[i].content);
    if (kept.length > 0 && total + tokens > budget) break;
    kept.unshift(messages[i]);
    total += tokens;
  }
  return kept;
}

/**
 * Generate a response for summarization tasks that need the full chat context.
 *
 * For the main API this appends the instruction to the current chat context via
 * generateQuietPrompt. For WebLLM it reads context.chat directly and builds an
 * equivalent messages array, then appends the instruction as the final user turn.
 *
 * @param {string} quietPrompt - The summarization instruction to append
 * @param {object} [options]
 * @param {number} [options.responseLength=1500] - Max tokens to generate
 * @param {boolean} [options.skipWIAN=true] - Skip world info / author's note
 * @returns {Promise<string>} The raw model response
 */
export async function generateMemorySummarize(
  quietPrompt,
  { responseLength = 1500, skipWIAN = true, includeLastMessage = false, chatMessages = null, task = null, onRequestDiagnostic: reportDiagnostic = null } = {},
) {
  const onRequestDiagnostic = currentMemoryRequestCallback(reportDiagnostic);
  return queueMemoryRequest(providerTimingTask(task, 'other-summary'), async () => {
  const source = getSource();

  // For direct API sources (Ollama, OpenAI-compat, connection profile), build the chat
  // context ourselves and append the quiet prompt as the final user message.
  if (
    source === memory_sources.ollama ||
    source === memory_sources.openai_compatible ||
    source === memory_sources.connection_profile
  ) {
    let priorMessages;
    if (chatMessages !== null) {
      // Caller provides the messages directly. An empty array is valid - used
      // by progressive compaction where the prompt body already embeds both the
      // existing summary and the new events, so sending the full chat again
      // would duplicate the new messages.
      priorMessages = chatMessages;
    } else {
      const context = getContext();
      const chat = context.chat ?? [];
      const lastMsg = chat[chat.length - 1];
      const stableChat =
        !includeLastMessage && lastMsg && !lastMsg.is_user && !lastMsg.is_system
          ? chat.slice(0, -1)
          : chat;
      const allMessages = stableChat
        .filter((msg) => !msg.is_system)
        .map((msg) => ({ role: msg.is_user ? 'user' : 'assistant', content: msg.mes ?? '' }));

      // Trim to the most recent messages that fit within 60% of the context window.
      // Short-term memory is about recent context, not the entire chat history - sending
      // all messages from a long RP would overflow a local model's context completely.
      priorMessages = trimToBudget(allMessages, getMemoryInputBudget(responseLength));
    }

    let rawDirect;
    if (source === memory_sources.ollama) {
      rawDirect = await generateOllama(quietPrompt, priorMessages, responseLength, { task });
    } else if (source === memory_sources.connection_profile) {
      rawDirect = await generateWithConnectionProfile(quietPrompt, priorMessages, responseLength, { task, onRequestDiagnostic });
    } else {
      rawDirect = await generateOpenAICompat(quietPrompt, priorMessages, responseLength, { task, onRequestDiagnostic });
    }
    const strippedDirect = stripThinkingBlocks(rawDirect ?? '');
    const charLimitDirect =
      responseLength > 0 && getGenerationBudget() !== -1
        ? Math.max(responseLength, getGenerationBudget()) * 4
        : null;
    return charLimitDirect !== null && strippedDirect.length > charLimitDirect
      ? strippedDirect.slice(0, charLimitDirect)
      : strippedDirect;
  }

  if (source === memory_sources.webllm) {
    if (!isWebLlmSupported()) {
      console.warn(
        `[${MODULE_NAME}] WebLLM source selected but WebLLM is not available, falling back to main`,
      );
    } else {
      let trimmed = chatMessages === null ? null : [...chatMessages];
      if (trimmed === null) {
        const chat = getContext().chat ?? [];
        const lastMsg = chat.at(-1);
        const stableChat = !includeLastMessage && lastMsg && !lastMsg.is_user && !lastMsg.is_system
          ? chat.slice(0, -1) : chat;
        const allMessages = stableChat.filter((msg) => !msg.is_system).map((msg) => ({
          role: msg.is_user ? 'user' : 'assistant', content: msg.mes ?? '',
        }));
        trimmed = trimToBudget(allMessages, getMemoryInputBudget(responseLength));
      }
      trimmed.push({ role: 'user', content: quietPrompt });
      const params = responseLength > 0 ? { max_tokens: responseLength } : {};
      return await generateWebLlmChatPrompt(trimmed, params);
    }
  }

  // An explicit excerpt is a self-contained request. The quiet generator
  // would otherwise append the entire active chat to a bounded summary pass.
  if (chatMessages !== null) {
    const prompt = [...chatMessages, { role: 'user', content: quietPrompt }];
    const raw = await generateRaw({ prompt, instructOverride: true, quietToLoud: false, responseLength, trimNames: false });
    return stripThinkingBlocks(raw);
  }
  // Default: main API with the existing chat context.
  return await generateQuietPrompt({
    quietPrompt,
    quietToLoud: false,
    skipWIAN,
    responseLength,
    removeReasoning: true,
  });
    },
  );
}
