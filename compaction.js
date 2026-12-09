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
 * Short-term memory: token-threshold-triggered structured summarization.
 *
 * Tracks summaryEnd in chatMetadata so subsequent compactions only process
 * new messages rather than rewriting the whole history from scratch.
 *
 * shouldCompact        - returns true when the chat has crossed the compaction threshold
 * runCompaction        - generates or extends the summary and persists it to chatMetadata
 * injectSummary        - pushes the summary into the prompt via setExtensionPrompt
 * loadAndInjectSummary - restores a stored summary on chat load
 */

import {
  setExtensionPrompt,
  extension_prompt_types,
  extension_prompt_roles,
  getMaxContextSize,
} from '../../../../script.js';
import {
  generateMemorySummarize,
  getMemoryInputBudget,
  getMemorySource,
  memory_sources,
} from './generate.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatMetadata } from './catchup-transaction.js';
import { executeFeaturePersistence, prepareFeaturePersistenceCommand }
  from './feature-persistence.js';
import { assignCandidateIdentity } from './candidate-identity.js';
import { getTokenCountAsync } from '../../../tokenizers.js';
import { estimateTokens, MODULE_NAME, PROMPT_KEY_SHORT, META_KEY } from './constants.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { buildSummaryPrompt, buildUpdateSummaryPrompt } from './prompts.js';
import { formatSummary } from './parsers.js';
import { loadCharacterMemories } from './longterm.js';
import { loadSessionMemories } from './session.js';
import { invalidateUnifiedCache } from './unified-inject.js';
import { MACRO_NAMES, setMacroContent, isMacroActive } from './macros.js';
import { reportTierTrimStats } from './trim-stats.js';
import { applyPromptOverride, PROMPT_TASKS } from './prompt-config.js';
import { MEMORY_REQUEST_PAUSED } from './memorize-stop-control.js';

export const SHORTTERM_COMPACTION_PROMPT_SHAPE_VERSION = 'shortterm-compaction-v3';

export function compactionDiagnosticFingerprint(value) {
  let hash = 2166136261;
  for (const char of String(value ?? '')) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildCompactionRequestSignature({ connectionProfileId = null, model = null, sourceFingerprint = null,
  parentSummaryHash = null, requestedOutputTokens = null, responseFormatMode = 'text', transportMode = null } = {}) {
  return compactionDiagnosticFingerprint(JSON.stringify({
    connection_profile_id: connectionProfileId, model,
    source_fingerprint: sourceFingerprint, parent_summary_hash: parentSummaryHash,
    requested_output_tokens: requestedOutputTokens, response_format_mode: responseFormatMode,
    transport_mode: transportMode, prompt_shape_version: SHORTTERM_COMPACTION_PROMPT_SHAPE_VERSION,
  }));
}

/**
 * Counts tokens across all non-system chat messages.
 * Used to decide whether compaction is needed.
 * @param {Array} chat - The full chat array from context.
 * @returns {Promise<number>} Estimated token count.
 */
async function getChatTokenCount(chat) {
  const text = chat
    .filter((m) => m.mes && !m.is_system)
    .map((m) => `${m.name}: ${m.mes}`)
    .join('\n');
  return await getTokenCountAsync(text, 0);
}

/**
 * Produces a bounded rolling summary for a sequence of messages.  In
 * particular, this is also used for incremental updates: an existing summary
 * plus an unusually long unsummarized tail must not bypass the connection
 * profile's context-window guard.
 */
async function summarizeInBoundedPasses(messages, initialSummary, storedMemories, responseLength, {
  onPassCommitted = null, shouldCancel = null, onRequestState = null,
  recoveryInputFraction = 1,
  recoveryPlan = null,
  stopAfterRecoveryPlanCommit = false,
  shouldStopAfterPass = null, maxSourceMessages = Infinity, maxSourceTokens = Infinity,
} = {}) {
  const fullInputBudget = getMemoryInputBudget(responseLength);
  const inputBudget = Math.max(256, Math.floor(fullInputBudget * Math.min(1, Math.max(0.2, Number(recoveryInputFraction) || 1))));
  let rollingSummary = initialSummary || 'No earlier events have been summarized yet.';
  let chunk = [];
  let passNumber = 0;
  const plannedMaxMessages = Number.isInteger(Number(recoveryPlan?.target_message_count))
    ? Math.max(1, Number(recoveryPlan.target_message_count)) : null;
  let recoveryPlanPending = Boolean(recoveryPlan);
  let consumedRecoveryPlan = null;
  let recoveryPlanCommitCompleted = false;
  let stoppedAtCheckpoint = false;
  const sourceTokenCount = (items) => items.reduce((total, item) =>
    total + estimateTokens(`${item.name}: ${item.mes}`), 0);
  const compactFingerprint = compactionDiagnosticFingerprint;
  const sourceEvidence = (items, prompt, outputTokens) => {
    const indices = items.map((item) => Number(item.__sme_compaction_source_index)).filter(Number.isInteger);
    const sourceStart = indices.length ? Math.min(...indices) : null;
    const sourceEnd = indices.length ? Math.max(...indices) : null;
    const sourceFingerprint = compactFingerprint(items.map((item) => `${item.__sme_compaction_source_index}\u0000${item.name ?? ''}\u0000${item.mes ?? ''}`).join('\u0001'));
    const parentSummaryHash = compactFingerprint(rollingSummary);
    return {
      requested_source_start: sourceStart,
      requested_source_end: sourceEnd,
      prompt_visible_message_count: items.length,
      effective_source_fingerprint: sourceFingerprint,
      parent_summary_hash: parentSummaryHash,
      estimated_input_tokens: estimateTokens(prompt),
      actual_request_signature: buildCompactionRequestSignature({
        connectionProfileId: extension_settings[MODULE_NAME]?.connection_profile_id ?? null,
        model: extension_settings[MODULE_NAME]?.openai_compat_model ?? extension_settings[MODULE_NAME]?.ollama_model ?? null,
        sourceFingerprint, parentSummaryHash, requestedOutputTokens: outputTokens,
        responseFormatMode: 'text', transportMode: getMemorySource(),
      }),
    };
  };
  const buildPromptFor = (items) => {
    const events = items.map((message) => `${message.name}: ${message.mes}`).join('\n\n');
    return applyPromptOverride(
      buildUpdateSummaryPrompt(storedMemories)
        .replace('{{existing_summary}}', rollingSummary)
        .replace('{{new_events}}', events),
      PROMPT_TASKS.COMPACTION,
    );
  };

  const summarizeChunk = async (partitionDepth = 0) => {
    if (!chunk.length || stoppedAtCheckpoint || shouldCancel?.()) return;
    const consumingRecoveryPlan = recoveryPlanPending;
    const completedChunk = chunk;
    const prompt = buildPromptFor(chunk);
    const initialEvidence = sourceEvidence(completedChunk, prompt, responseLength);
    if (recoveryPlanPending) {
      const expectedStart = Number(recoveryPlan?.next_segment_start);
      const expectedEnd = Number(recoveryPlan?.next_segment_end);
      const expectedFingerprint = recoveryPlan?.source_fingerprint ?? null;
      const expectedParentHash = recoveryPlan?.summary_parent_hash ?? null;
      const expectedRequestSignature = recoveryPlan?.effective_request_signature ?? null;
      const rangeMismatch = (Number.isInteger(expectedStart) && initialEvidence.requested_source_start !== expectedStart)
        || (Number.isInteger(expectedEnd) && initialEvidence.requested_source_end !== expectedEnd);
      const fingerprintMismatch = Boolean(expectedFingerprint && expectedFingerprint !== initialEvidence.effective_source_fingerprint);
      const parentHashMismatch = Boolean(expectedParentHash && expectedParentHash !== initialEvidence.parent_summary_hash);
      const requestSignatureMismatch = Boolean(expectedRequestSignature
        && expectedRequestSignature !== initialEvidence.actual_request_signature);
      if (rangeMismatch || fingerprintMismatch || parentHashMismatch || requestSignatureMismatch) {
        const error = new Error('Persisted Short-Term recovery plan does not match the effective provider input.');
        error.sme_compaction_recovery = {
          adaptation: 'recovery_plan_invariant_failed', operator_action: 'inspect_or_restart_shortterm_finalization',
          expected_source_start: Number.isInteger(expectedStart) ? expectedStart : null,
          expected_source_end: Number.isInteger(expectedEnd) ? expectedEnd : null,
          actual_source_start: initialEvidence.requested_source_start,
          actual_source_end: initialEvidence.requested_source_end,
          source_fingerprint_match: !fingerprintMismatch,
          parent_summary_hash_match: !parentHashMismatch,
          effective_request_signature_match: !requestSignatureMismatch,
        };
        throw error;
      }
      consumedRecoveryPlan = {
        effective_request_signature: recoveryPlan.effective_request_signature,
        source_fingerprint: recoveryPlan.source_fingerprint,
        source_start: recoveryPlan.next_segment_start,
        source_end: recoveryPlan.next_segment_end,
        message_count: recoveryPlan.message_count,
        persisted_at: recoveryPlan.persisted_at ?? null,
        reload_verified_at: recoveryPlan.verified_at ?? recoveryPlan.reloaded_at ?? null,
        reload_result: recoveryPlan.reload_result ?? null,
      };
      recoveryPlanPending = false;
    }
    // The caller only appends a message after testing this exact prompt. This
    // check protects against a custom prompt override changing between passes.
    const effectiveInputBudget = consumingRecoveryPlan || (partitionDepth > 0 && consumedRecoveryPlan)
      ? fullInputBudget : inputBudget;
    if (estimateTokens(prompt) > effectiveInputBudget) {
      const error = new Error(`Compaction prompt exceeds its ${effectiveInputBudget}-token input budget.`);
      if (consumedRecoveryPlan) error.sme_compaction_recovery = {
        adaptation: 'verified_plan_input_budget_exceeded', operator_action: 'rebuild_recovery_plan',
        requested_source_start: initialEvidence.requested_source_start,
        requested_source_end: initialEvidence.requested_source_end,
        estimated_input_tokens: estimateTokens(prompt), effective_input_budget: effectiveInputBudget,
      };
      throw error;
    }
    passNumber++;
    const firstRequestId = globalThis.crypto?.randomUUID?.() ?? `compact-${Date.now()}-${passNumber}`;
    const request = async (attempt, attemptResponseLength = responseLength) => {
      const requestId = attempt === 1 ? firstRequestId : `${firstRequestId}-retry-${attempt}`;
      const evidence = sourceEvidence(completedChunk, prompt, attemptResponseLength);
      const base = { pass_number: passNumber, attempt, request_id: requestId,
        retry_of_request_id: attempt === 1 ? null : firstRequestId, requested_output_tokens: attemptResponseLength,
        ...evidence,
        configured_context_limit: getMaxContextSize(attemptResponseLength),
        memory_source: getMemorySource(),
        adaptation_applied_to_this_request: attempt === 1
          ? (consumedRecoveryPlan ? 'persisted_segment_plan' : recoveryInputFraction < 1 ? 'reduced_input_budget' : 'normal_request')
          : 'increased_output_reserve',
        adaptation_planned_for_next_request: null,
        response_classification: null };
      if (consumedRecoveryPlan) base.consumed_recovery_plan = consumedRecoveryPlan;
      await onRequestState?.({ ...base, state: 'in_flight', response_present: null });
      try {
        const result = await generateMemorySummarize(prompt, {
          responseLength: attemptResponseLength, chatMessages: [],
          task: attempt === 1 ? 'shortterm_compaction' : 'shortterm_compaction_adapted_empty_retry',
          onRequestDiagnostic: (diagnostic) => onRequestState?.({ ...base, state: 'provider_diagnostic', ...diagnostic }),
        });
        await onRequestState?.({ ...base, state: 'response_observed', response_present: Boolean(result?.trim()),
          parsing_attempted: Boolean(result?.trim()),
          response_classification: typeof result !== 'string' ? 'adapter_non_string'
            : result.length === 0 ? 'empty_string' : result.trim().length === 0 ? 'whitespace_only_string' : 'content_string',
          content_type: typeof result, content_length: typeof result === 'string' ? result.length : null });
        return result;
      } catch (error) {
        await onRequestState?.({ ...base, state: 'request_error', response_present: false, parsing_attempted: false,
          error_class: error?.name ?? 'Error', http_status: error?.sme_request_diagnostics?.http_status ?? null });
        throw error;
      }
    };
    let response = await request(1);
    let successfulAdaptation = recoveryInputFraction < 1 ? 'reduced_initial_input_scope' : 'normal_request';
    // Some OpenAI-compatible local providers occasionally complete a request
    // without returning content. Retry that specific response defect once;
    // transport failures retain the connection layer's existing policy.
    if (!response?.trim()) {
      if (shouldCancel?.()) throw new Error('Compaction interrupted before empty-response retry.');
      const promptTokens = estimateTokens(prompt);
      const proposedRetryLength = Math.max(responseLength + 256, Math.ceil(responseLength * 1.25));
      const adaptedResponseLength = getMemoryInputBudget(proposedRetryLength) >= promptTokens
        ? proposedRetryLength : responseLength;
      const retryDelayMs = 250;
      const canPartition = completedChunk.length > 1 && partitionDepth < 8;
      const adaptation = adaptedResponseLength > responseLength ? 'increased_output_reserve'
        : canPartition ? 'partitioned_input_scope'
          : 'adaptation_unavailable';
      await onRequestState?.({ pass_number: passNumber, attempt: 2, state: adaptedResponseLength > responseLength ? 'retry_scheduled' : 'recovery_scheduled',
        retry_reason: 'observed_empty_content', retry_delay_ms: adaptedResponseLength > responseLength ? retryDelayMs : 0,
        adaptation, adaptation_applied_to_this_request: null,
        adaptation_planned_for_next_request: canPartition ? 'partitioned_input_scope' : null,
        requested_output_tokens: adaptedResponseLength,
        original_segment_message_count: completedChunk.length,
        next_segment_message_count: canPartition ? Math.ceil(completedChunk.length / 2) : completedChunk.length });
      if (adaptedResponseLength === responseLength) {
        if (!canPartition) {
          const error = new Error('Compaction provider returned empty content and no bounded request adaptation remains.');
          error.sme_compaction_recovery = { adaptation: 'adaptation_unavailable', partition_depth: partitionDepth,
            segment_message_count: completedChunk.length, operator_action: 'change_provider_or_restart_shortterm_with_smaller_source_units' };
          throw error;
        }
        const midpoint = Math.ceil(completedChunk.length / 2);
        const firstHalf = completedChunk.slice(0, midpoint);
        const secondHalf = completedChunk.slice(midpoint);
        chunk = firstHalf;
        await summarizeChunk(partitionDepth + 1);
        if (stoppedAtCheckpoint || shouldCancel?.()) return;
        chunk = secondHalf;
        await summarizeChunk(partitionDepth + 1);
        if (partitionDepth === 0) consumedRecoveryPlan = null;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      if (shouldCancel?.()) throw new Error('Compaction interrupted before adapted empty-response retry.');
      response = await request(2, adaptedResponseLength);
      successfulAdaptation = 'increased_output_reserve';
    }
    if (!response?.trim()) throw new Error('Compaction provider returned an empty response after one bounded retry.');
    if (shouldCancel?.()) return;
    rollingSummary = formatSummary(response);
    chunk = [];
    // A normal pass contains complete source messages. An exceptionally long
    // message can be split across multiple provider calls; defer its durable
    // checkpoint until its final fragment is included so resume never repeats
    // text already folded into the rolling summary.
    if (!completedChunk.some((message) => message.__sme_compaction_partial === true)) {
      await onPassCommitted?.(rollingSummary, completedChunk, {
        pass_number: passNumber, partition_depth: partitionDepth,
        output_budget: responseLength, adaptation: successfulAdaptation,
        input_budget: inputBudget, full_input_budget: fullInputBudget,
        consumed_recovery_plan: consumingRecoveryPlan ? consumedRecoveryPlan : null,
        provider_terminal_outcome: 'completed', segment_terminal_outcome: 'committed',
      });
      if (consumingRecoveryPlan) recoveryPlanCommitCompleted = true;
      stoppedAtCheckpoint = shouldStopAfterPass?.() === true;
    }
    if (partitionDepth === 0) consumedRecoveryPlan = null;
  };

  const pending = [...messages];
  while (pending.length) {
    if (stoppedAtCheckpoint || shouldCancel?.()) return rollingSummary;
    const message = pending.shift();
    const candidate = [...chunk, message];
    const candidatePrompt = buildPromptFor(candidate);
    const messageLimit = recoveryPlanPending ? plannedMaxMessages ?? Infinity : maxSourceMessages;
    if (chunk.length && candidate.length > messageLimit) {
      await summarizeChunk();
      if (stopAfterRecoveryPlanCommit && recoveryPlanCommitCompleted) return rollingSummary;
      pending.unshift(message);
      continue;
    }
    // A persisted plan is already a reduced, verified unit. Assemble that
    // exact range against the full safe provider budget before returning to
    // the ordinary fractional recovery budget for later segments.
    const candidateInputBudget = recoveryPlanPending ? fullInputBudget : inputBudget;
    const exceedsInput = (items, prompt) => estimateTokens(prompt) > candidateInputBudget
      || (!recoveryPlanPending && sourceTokenCount(items) > maxSourceTokens);
    if (chunk.length && exceedsInput(candidate, candidatePrompt)) {
      await summarizeChunk();
      if (stopAfterRecoveryPlanCommit && recoveryPlanCommitCompleted) return rollingSummary;
      pending.unshift(message);
      continue;
    }
    if (!chunk.length && exceedsInput(candidate, candidatePrompt)) {
      // Preserve an exceptionally long message by splitting it into the
      // largest safe prefix and an ordered remainder. This avoids both a
      // provider context overflow and silently discarding part of the chat.
      const text = String(message.mes ?? '');
      let low = 1;
      let high = text.length;
      let safeLength = 0;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const partial = { ...message, mes: text.slice(0, middle) };
        if (!exceedsInput([partial], buildPromptFor([partial]))) {
          safeLength = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (!safeLength) {
        throw new Error(`Compaction instructions exceed the ${candidateInputBudget}-token input budget.`);
      }
      const remainder = text.slice(safeLength);
      const head = { ...message, mes: text.slice(0, safeLength), __sme_compaction_partial: Boolean(remainder) };
      chunk.push(head);
      if (remainder) pending.unshift({ ...message, mes: remainder, __sme_compaction_partial: false });
      await summarizeChunk();
      if (stopAfterRecoveryPlanCommit && recoveryPlanCommitCompleted) return rollingSummary;
      continue;
    }
    chunk.push(message);
  }
  await summarizeChunk();
  return rollingSummary;
}

/**
 * Enforces the configured short-term budget before persistence. Provider
 * response-length is a request, not a hard limit, so a completed Memorize
 * Chat can otherwise save a summary which is immediately trimmed only at
 * injection time. The same deterministic sentence-aware reduction is used by
 * both paths, keeping the stored and injected summaries identical.
 */
export function capSummaryToBudget(summary, budget) {
  const source = String(summary ?? '').trim();
  const safeBudget = Math.max(1, Number(budget) || 1);
  if (estimateTokens(source) <= safeBudget) return source;
  const suffix = ' ... [truncated]';
  const usableBudget = Math.max(1, safeBudget - estimateTokens(suffix));
  const ratio = usableBudget / estimateTokens(source);
  const sliceAt = Math.max(1, Math.floor(source.length * ratio));
  const boundary = source.lastIndexOf('.', sliceAt);
  const reduced = boundary > sliceAt * 0.8 ? source.slice(0, boundary + 1) : source.slice(0, sliceAt);
  return `${reduced.trim()}${suffix}`;
}

/**
 * Returns true if the unsummarized portion of the chat has crossed the
 * configured compaction threshold. Only messages after summaryEnd (the last
 * message already included in the existing summary) are counted - this prevents
 * the threshold from firing on every message once a long chat permanently exceeds
 * the percentage, since compaction does not delete messages.
 * @returns {Promise<boolean>}
 */
export async function shouldCompact() {
  const settings = extension_settings[MODULE_NAME];
  if (!settings.compaction_enabled) return false;

  const context = getContext();
  if (!context.chat || context.chat.length < 4) return false;

  // Only measure the unsummarized tail - messages after the last compaction point.
  const summaryEnd = context.chatMetadata?.[META_KEY]?.summaryEnd ?? 0;
  const newMessages = context.chat.slice(summaryEnd);
  if (newMessages.length === 0) return false;

  const maxTokens = getMaxContextSize(settings.compaction_response_length || 0);
  if (maxTokens <= 0) return false;

  // Cheap char-based pre-check: if the rough estimate is below 60% of the
  // threshold there is no way the real tokenizer will disagree enough to matter.
  // Saves the async tokenizer call on the vast majority of messages.
  const roughText = newMessages
    .filter((m) => m.mes && !m.is_system)
    .map((m) => `${m.name}: ${m.mes}`)
    .join('\n');
  const roughRatio = estimateTokens(roughText) / maxTokens;
  if (roughRatio < (settings.compaction_threshold / 100) * 0.6) return false;

  const tokens = await getChatTokenCount(newMessages);
  const ratio = tokens / maxTokens;
  return ratio >= settings.compaction_threshold / 100;
}

/**
 * Generates a structured summary of the current conversation and stores
 * it in chatMetadata. Uses progressive compaction when a prior summary exists:
 * only messages after summaryEnd are processed, extending the existing summary
 * rather than rewriting it from scratch.
 * @returns {Promise<string|null>} The formatted summary, or null on failure.
 */
export async function runCompaction({ includeLastMessage = false, checkpointEachPass = false, onPassCommitted = null, shouldCancel = null, onRequestState = null, recoveryInputFraction = 1, recoveryPlan = null, stopAfterRecoveryPlanCommit = false,
  shouldStopAfterPass = null, maxSourceMessages = Infinity, maxSourceTokens = Infinity } = {}) {
  let stoppedAtCheckpoint = false;
  const afterDurablePass = () => {
    stoppedAtCheckpoint = checkpointEachPass && shouldStopAfterPass?.() === true;
    return stoppedAtCheckpoint;
  };
  const settings = extension_settings[MODULE_NAME];
  const context = getContext();

  try {
    if (!context.chatMetadata) context.chatMetadata = {};
    if (!context.chatMetadata[META_KEY]) context.chatMetadata[META_KEY] = {};
    const meta = context.chatMetadata[META_KEY];
    const existingSummary = meta?.summary;
    // summaryEnd is the chat array index of the last message already included
    // in the existing summary. Messages after this index are "new" for the update.
    // Clamp to the current chat length: if messages were deleted since the last
    // summary, summaryEnd could point past the end of the array, which would
    // cause the update path to process zero new messages and stall.
    const rawSummaryEnd = meta?.summaryEnd ?? 0;
    const summaryEnd = Math.min(rawSummaryEnd, context.chat.length);

    // Build a brief digest of what is already stored at other tiers so the
    // summary can focus on narrative flow rather than restating known facts.
    // Capped to avoid overwhelming local model context windows.
    const characterName = context.name2 || context.characterName || null;
    const longtermMemories = characterName
      ? loadCharacterMemories(characterName).filter((m) => !m.superseded_by)
      : [];
    const sessionMemories = loadSessionMemories().filter((m) => !m.superseded_by);
    // Build a digest of what is stored at other tiers so the summary can skip
    // restating known facts. Cap by token budget rather than entry count so a
    // few very long memories don't overflow the model context window.
    const DIGEST_TOKEN_BUDGET = 400;
    const storedDigestParts = [];
    if (longtermMemories.length > 0) {
      let ltLines = [];
      let ltTokens = 0;
      for (const m of longtermMemories) {
        const line = `[${m.type}] ${m.content}`;
        const est = estimateTokens(line);
        if (ltTokens + est > DIGEST_TOKEN_BUDGET) break;
        ltLines.push(line);
        ltTokens += est;
      }
      if (ltLines.length > 0) {
        storedDigestParts.push(`Long-term memories:\n${ltLines.join('\n')}`);
      }
    }
    if (sessionMemories.length > 0) {
      let sesLines = [];
      let sesTokens = 0;
      for (const m of sessionMemories) {
        const line = `[${m.type}] ${m.content}`;
        const est = estimateTokens(line);
        if (sesTokens + est > DIGEST_TOKEN_BUDGET) break;
        sesLines.push(line);
        sesTokens += est;
      }
      if (sesLines.length > 0) {
        storedDigestParts.push(`Session memories:\n${sesLines.join('\n')}`);
      }
    }
    const storedMemories = storedDigestParts.join('\n\n');
    const makeSourceMessages = (items) => items.map((message) => ({
      ...message,
      __sme_compaction_source_index: context.chat.indexOf(message),
    }));
    const sourceFingerprint = (() => {
      let hash = 2166136261;
      for (const message of context.chat) {
        for (const char of `${message?.name ?? ''}\u0000${message?.mes ?? ''}\u0000`) {
          hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619);
        }
      }
      return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
    })();
    const summaryFingerprint = (value) => {
      let hash = 2166136261;
      for (const char of String(value ?? '')) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
      return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
    };
    const persistSummaryState = async ({ summary, summaryEnd: nextSummaryEnd,
      checkpoint = null, operation }) => {
      const sourceEnd = Math.max(0, Number(nextSummaryEnd) - 1);
      const record = { id: `shortterm:${sourceFingerprint}:${nextSummaryEnd}`,
        content: summary, source_message_indices: [0, sourceEnd] };
      const workflowId = meta.active_catchup_run_id
        ?? context.chatId ?? context.groupId ?? `interactive-compaction:${sourceFingerprint}`;
      const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
        feature: 'shortterm', operation, records: [record],
        source_provenance: { source_indices: [0, sourceEnd], source_fingerprint: sourceFingerprint } });
      await executeFeaturePersistence({ command,
        snapshot: () => cloneSerializableDomain({ summary: meta.summary ?? null,
          summaryEnd: meta.summaryEnd ?? null,
          summaryUpdated: meta.summaryUpdated ?? null,
          checkpoint: meta.shortterm_compaction_checkpoint ?? null,
          identity: meta.shortterm_summary_identity ?? null,
        }, { path: '$.feature_snapshot.shortterm', stage: 'feature_snapshot', operation_type: 'shortterm' }),
        apply: (prepared) => {
          // The prepared effect owns the candidate mapping; input records
          // are intentionally not decorated by the command builder.
          const { candidate_identity: identity } = assignCandidateIdentity({},
            prepared.persistence_outcome.durable_record_candidate_map[record.id]);
          meta.summary = summary;
          meta.summaryEnd = nextSummaryEnd;
          meta.summaryUpdated = Date.now();
          meta.shortterm_summary_identity = identity;
          if (checkpoint) meta.shortterm_compaction_checkpoint = checkpoint(meta.summaryUpdated);
          else delete meta.shortterm_compaction_checkpoint;
        }, persist: () => saveChatMetadata(context),
        restore: (before) => {
          meta.summary = before.summary;
          meta.summaryEnd = before.summaryEnd;
          meta.summaryUpdated = before.summaryUpdated;
          if (before.checkpoint) meta.shortterm_compaction_checkpoint = before.checkpoint;
          else delete meta.shortterm_compaction_checkpoint;
          if (before.identity) meta.shortterm_summary_identity = before.identity;
          else delete meta.shortterm_summary_identity;
        }, receipt_container: meta });
    };
    const savedCompactionCheckpoint = meta.shortterm_compaction_checkpoint;
    if (savedCompactionCheckpoint?.schema_version >= 2) {
      const checkpointValid = savedCompactionCheckpoint.commit_status === 'committed'
        && savedCompactionCheckpoint.source_fingerprint === sourceFingerprint
        && savedCompactionCheckpoint.summary_hash === summaryFingerprint(existingSummary)
        && Number(savedCompactionCheckpoint.summary_end) === summaryEnd;
      if (!checkpointValid) {
        const error = new Error('The saved Short-Term compaction boundary does not match the current source or summary.');
        error.sme_compaction_recovery = {
          adaptation: 'checkpoint_validation_failed', operator_action: 'restart_shortterm_finalization',
          source_fingerprint_match: savedCompactionCheckpoint.source_fingerprint === sourceFingerprint,
          summary_hash_match: savedCompactionCheckpoint.summary_hash === summaryFingerprint(existingSummary),
          summary_boundary_match: Number(savedCompactionCheckpoint.summary_end) === summaryEnd,
        };
        throw error;
      }
    }
    const persistBoundedPass = checkpointEachPass ? async (rollingSummary, completedChunk, passInfo = {}) => {
      const sourceEnd = Math.max(...completedChunk.map((message) => Number(message.__sme_compaction_source_index)).filter(Number.isInteger));
      if (!Number.isInteger(sourceEnd) || sourceEnd < 0) return;
      const summary = capSummaryToBudget(formatSummary(rollingSummary), settings.compaction_response_length ?? 2000);
      const nextSummaryEnd = sourceEnd + 1;
      await persistSummaryState({ summary, summaryEnd: nextSummaryEnd,
        operation: 'commit_compaction_pass', checkpoint: (updatedAt) => ({
        schema_version: 2,
        completed_passes: Number(meta.shortterm_compaction_checkpoint?.completed_passes ?? 0) + 1,
        source_end: sourceEnd,
        summary_end: nextSummaryEnd,
        pending_tail_start: nextSummaryEnd,
        pending_tail_end: nextSummaryEnd < context.chat.length ? context.chat.length - 1 : null,
        summary_hash: summaryFingerprint(summary),
        source_fingerprint: sourceFingerprint,
        parent_summary_hash: meta.shortterm_compaction_checkpoint?.summary_hash ?? null,
        commit_status: 'committed',
        pass_number: passInfo.pass_number ?? null,
        segment_number: Number(meta.shortterm_compaction_checkpoint?.completed_passes ?? 0) + 1,
        partition_depth: passInfo.partition_depth ?? 0,
        output_budget: passInfo.output_budget ?? (settings.compaction_response_length ?? 2000),
        input_budget: passInfo.input_budget ?? null,
        adaptation: passInfo.adaptation ?? 'normal_request',
        consumed_recovery_plan: passInfo.consumed_recovery_plan ?? null,
        provider_terminal_outcome: passInfo.provider_terminal_outcome ?? null,
        segment_terminal_outcome: passInfo.segment_terminal_outcome ?? null,
        updated_at: updatedAt,
      }) });
      await onPassCommitted?.(meta.shortterm_compaction_checkpoint);
    } : null;

    let raw;

    // If the summary already covers the full chat, there is nothing new to
    // process. Return the existing summary unchanged rather than falling through
    // to the full-compaction path, which would replace it with a narrower window.
    if (existingSummary && summaryEnd >= context.chat.length) return existingSummary;

    if (existingSummary && summaryEnd > 0 && summaryEnd < context.chat.length) {
      // Progressive path: feed only the new messages to the update prompt.
      // Exclude the trailing AI message unless the caller explicitly wants the
      // full chat (e.g. Memorize Chat, where the user chose to memorize everything).
      const rawNewMessages = context.chat.slice(summaryEnd);
      const lastNew = rawNewMessages[rawNewMessages.length - 1];
      const newMessages =
        !includeLastMessage && lastNew && !lastNew.is_user && !lastNew.is_system
          ? rawNewMessages.slice(0, -1)
          : rawNewMessages;
      const usableMessages = makeSourceMessages(newMessages.filter((m) => m.mes && !m.is_system));
      if (!usableMessages.length) return existingSummary;

      raw = await summarizeInBoundedPasses(
        usableMessages,
        existingSummary,
        storedMemories,
        settings.compaction_response_length || 2000,
        { onPassCommitted: persistBoundedPass, shouldCancel, onRequestState, recoveryInputFraction, recoveryPlan, stopAfterRecoveryPlanCommit,
          shouldStopAfterPass: afterDurablePass, maxSourceMessages, maxSourceTokens },
      );
    } else {
      // Full compaction: first time or fresh chat with no existing summary.
      const responseLength = settings.compaction_response_length || 2000;
      const messages = makeSourceMessages(context.chat.filter((message) => message.mes && !message.is_system));
      const inputBudget = getMemoryInputBudget(responseLength);
      const totalTokens = estimateTokens(messages.map((message) => message.mes).join('\n'));

      if (checkpointEachPass || (getMemorySource() === memory_sources.connection_profile && totalTokens > inputBudget)) {
        // A connection profile must respect the loaded model's context window.
        // Build the initial summary incrementally so every chat message is
        // covered rather than truncating older history to fit one request.
        raw = await summarizeInBoundedPasses(
          messages,
          'No earlier events have been summarized yet.',
          storedMemories,
          responseLength,
          { onPassCommitted: persistBoundedPass, shouldCancel, onRequestState, recoveryInputFraction, recoveryPlan, stopAfterRecoveryPlanCommit,
            shouldStopAfterPass: afterDurablePass, maxSourceMessages, maxSourceTokens },
        );
      } else {
        raw = await generateMemorySummarize(applyPromptOverride(buildSummaryPrompt(storedMemories), PROMPT_TASKS.COMPACTION), {
          responseLength,
          includeLastMessage,
          task: 'shortterm_compaction',
        });
      }
    }

    if (stoppedAtCheckpoint || shouldCancel?.()) return meta.summary ?? null;
    if (!raw || raw.trim() === '') return null;

    // One recovered plan is one durable transaction. Its bounded-pass
    // checkpoint already owns the advanced boundary; return here so the caller
    // can reload-verify the successor before dispatching another segment.
    if (stopAfterRecoveryPlanCommit && recoveryPlan
      && Number(context.chatMetadata[META_KEY]?.summaryEnd) < context.chat.length) {
      return context.chatMetadata[META_KEY]?.summary ?? formatSummary(raw);
    }

    // Providers may exceed the requested response length. Persist the capped
    // form so a finished Memorize Chat cannot immediately display a persistent
    // short-term "trimmed" state with no available higher setting.
    const summary = capSummaryToBudget(
      formatSummary(raw),
      settings.compaction_response_length ?? 2000,
    );

    // Record how far into the chat this summary covers so the next compaction
    // knows where "new" messages begin. When the trailing AI message was excluded
    // (normal roleplay path), point back one so the next compaction picks it up.
    // When the caller asked for the full chat (Memorize Chat), the last message
    // was included so the boundary is the full length.
    const lastChatMsg = context.chat[context.chat.length - 1];
    const finalSummaryEnd =
      !includeLastMessage && lastChatMsg && !lastChatMsg.is_user && !lastChatMsg.is_system
        ? context.chat.length - 1
        : context.chat.length;
    await persistSummaryState({ summary, summaryEnd: finalSummaryEnd,
      operation: 'commit_final_summary' });

    return summary;
  } catch (err) {
    if (err?.code !== MEMORY_REQUEST_PAUSED) console.error('[Smart Memory Enhanced] Compaction failed:', err);
    throw err;
  }
}

/**
 * Injects the summary string into the prompt via setExtensionPrompt.
 * Clears the slot if summary is empty or null.
 * @param {string} summary - The summary text to inject.
 */
export function injectSummary(summary) {
  const settings = extension_settings[MODULE_NAME];
  if (!settings.compaction_enabled || !summary) {
    setMacroContent(MACRO_NAMES.shortterm, '');
    setExtensionPrompt(PROMPT_KEY_SHORT, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_SHORT);
    return;
  }

  // Truncate to token budget - response_length doubles as the injection cap.
  // Use a proportional char slice based on the actual token estimate rather
  // than the fixed budget*4 approximation, which breaks on multibyte content.
  const budget = settings.compaction_response_length ?? 2000;
  let summaryText = summary;
  const tokenCount = estimateTokens(summaryText);
  const fullTokens = tokenCount;
  if (tokenCount > budget) {
    summaryText = capSummaryToBudget(summaryText, budget);
  }

  const template = settings.compaction_template || 'Story so far:\n{{summary}}';
  const content = template.replace('{{summary}}', summaryText);
  reportTierTrimStats(PROMPT_KEY_SHORT, estimateTokens(content), fullTokens);

  setMacroContent(MACRO_NAMES.shortterm, content);
  if (isMacroActive(MACRO_NAMES.shortterm)) {
    setExtensionPrompt(PROMPT_KEY_SHORT, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_SHORT);
    return;
  }

  setExtensionPrompt(
    PROMPT_KEY_SHORT,
    content,
    settings.compaction_position ?? extension_prompt_types.IN_PROMPT,
    settings.compaction_depth ?? 0,
    false,
    settings.compaction_role ?? extension_prompt_roles.SYSTEM,
  );
}

/**
 * Loads a previously stored summary from chatMetadata and injects it.
 * Called on CHAT_LOADED / CHAT_CHANGED to restore context after a switch.
 * @returns {string|null} The restored summary, or null if none exists.
 */
export function loadAndInjectSummary() {
  const context = getContext();
  const meta = context.chatMetadata?.[META_KEY];
  const summary = meta?.summary;
  if (summary) {
    injectSummary(summary);
  } else {
    setMacroContent(MACRO_NAMES.shortterm, '');
    setExtensionPrompt(PROMPT_KEY_SHORT, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_SHORT);
  }
  return summary || null;
}
