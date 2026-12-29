/**
 * Staged persistence for Memorize Chat chunks. Storage helpers call
 * saveChatMetadata() as usual; while a transaction is active, it records that
 * metadata changed instead of saving intermediate, half-processed state.
 */
import { getRequestHeaders, saveSettingsDebounced } from '../../../../script.js';
// Namespace import: reads SillyTavern's live save flag and current chat.
import * as hostScript from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { MODULE_NAME, META_KEY } from './constants.js';
import { createTransactionLease, inspectTransactionLease } from './catchup-transaction-lease.js';
import { assertSerializableDomain, cloneSerializableDomain } from './serializable-domain.js';
import { beginTimingScope, endTimingScope, timeLocal, timeOperation, startTiming } from './memorize-timing.js';

const transactionDataBoundary = (path) => ({ path, stage: 'transaction_state_snapshot',
  operation_type: 'memorize_transaction' });
const cloneTransactionData = (value, path = '$.transaction_state') =>
  cloneSerializableDomain(value, transactionDataBoundary(path));
const metadataSnapshotPath = '$.transaction.metadata_before';
const settingsSnapshotPath = '$.transaction.settings_before';

let activeTransaction = null;
let transactionSequence = 0;
let transactionGeneration = 0;

function transactionOwner(context, ownership = {}) {
  return {
    chat_id: context?.chatId ?? null,
    group_id: context?.groupId ?? null,
    logical_run_id: ownership.logical_run_id ?? null,
    attempt_number: ownership.attempt_number ?? null,
    page_instance_id: ownership.page_instance_id ?? null,
    cancellation_epoch: ownership.cancellation_epoch ?? 0,
    phase: ownership.phase ?? null,
    tier: ownership.tier ?? null,
    owner: ownership.owner ?? null,
    source_range: ownership.source_range ?? null,
    controller_instance_id: ownership.controller_instance_id ?? null,
  };
}

function terminalSnapshot(transaction) {
  if (!transaction) return null;
  return {
    transaction_id: transaction.transaction_id,
    state: transaction.state,
    terminal_disposition: transaction.terminal_disposition ?? null,
    owner: cloneTransactionData(transaction.owner ?? {}, '$.transaction.owner'),
    metadata_dirty: transaction.metadataDirty === true,
    started_at: transaction.started_at ?? null,
    settled_at: transaction.settled_at ?? null,
    exact_reason_code: transaction.exact_reason_code ?? null,
    revision: transaction.revision ?? null,
    generation: transaction.generation ?? null,
    durable_checkpoint_count: Number(transaction.durableCheckpointCount ?? 0),
    saga_disposition: transaction.state === 'rolled_back'
      ? Number(transaction.durableCheckpointCount ?? 0) > 0
        ? 'rolled_back_to_last_durable_boundary' : 'rolled_back_before_durable_boundary'
      : transaction.terminal_disposition ?? transaction.state,
    durable_subwrites_preserved: transaction.state === 'rolled_back'
      && Number(transaction.durableCheckpointCount ?? 0) > 0,
  };
}

export function beginCatchUpTransaction(context, ownership = {}) {
  if (activeTransaction?.state === 'active') {
    const error = new Error('A Smart Memory catch-up transaction is already active.');
    error.code = 'SME_CATCHUP_TRANSACTION_ALREADY_ACTIVE';
    error.sme_transaction_state = terminalSnapshot(activeTransaction);
    throw error;
  }
  activeTransaction = {
    transaction_id: `catchup-tx-${Date.now()}-${++transactionSequence}`,
    revision: 1,
    generation: ++transactionGeneration,
    state: 'active',
    terminal_disposition: null,
    owner: transactionOwner(context, ownership),
    started_at: Date.now(),
    settled_at: null,
    context,
    metadataExisted: Object.prototype.hasOwnProperty.call(context.chatMetadata ?? {}, META_KEY),
    metadataBefore: cloneTransactionData(context.chatMetadata?.[META_KEY] ?? {}, metadataSnapshotPath),
    settingsBefore: cloneTransactionData(extension_settings[MODULE_NAME] ?? {}, settingsSnapshotPath),
    metadataDirty: false,
    durableCheckpointCount: 0,
    timing: beginTimingScope(ownership.logical_run_id, ownership.source_range),
  };
  return activeTransaction;
}

/** Immutable authority captured by asynchronous callbacks at registration time. */
export function createCatchUpTransactionLease(transaction, detail = {}) {
  return createTransactionLease(transaction, detail);
}

export function inspectCatchUpTransactionLease(transaction, lease) {
  return inspectTransactionLease(transaction, activeTransaction, lease, terminalSnapshot);
}

/**
 * The only asynchronous callback mutation/checkpoint entry point. Stale leases
 * are typed local rejections; true storage failures continue to throw.
 */
// These receipts describe intent, not an external effect. Registration and
// transmission remain separate durable fences, and response retention, plans,
// owner writes and terminal receipts always flush immediately.
function isPreparationProgress(transaction, lease, phase) {
  const responseReceipt = lease.callback_type === 'memorize_action_receipt' && phase === 'provider_response_received';
  const ownerHeartbeat = lease.callback_type === 'provider_await_point' && phase === 'local_owner_persistence';
  if (responseReceipt || ownerHeartbeat) {
    const saved = transaction.metadataBefore;
    const entry = saved.provider_completion_journal?.entries?.[lease.provider_attempt_id];
    const ledger = saved.catch_up_checkpoint?.run_manifest?.obligation_ledger ?? saved.ledger;
    const leaf = ledger?.obligations?.[lease.obligation_id];
    return entry?.logical_run_id === lease.logical_run_id && entry?.child_obligation_id === lease.obligation_id
      && entry?.attempt_id === lease.provider_attempt_id && typeof entry?.response_text === 'string'
      && leaf?.current_state === 'provider_response_received'
      && leaf.provider_attempt_lineage?.at(-1) === lease.provider_attempt_id
      && (!ownerHeartbeat || entry.prepared_effect_plans?.length > 0);
  }
  return (lease.callback_type === 'memorize_action_receipt'
    && ['action_selected', 'action_started', 'provider_attempt_registered', 'provider_request_started'].includes(phase))
    || (lease.callback_type === 'provider_await_point' && phase === 'provider_request');
}

export async function mutateAndCheckpointCatchUpTransaction(transaction, lease, mutation, phase = null) {
  const before = inspectCatchUpTransactionLease(transaction, lease);
  if (!before.allowed) return before;
  const value = await timeOperation('local_processing', mutation, transaction.timing);
  const after = inspectCatchUpTransactionLease(transaction, lease);
  if (!after.allowed) return { ...after, mutation_completed_in_memory: true };
  transaction.revision++;
  const staged = isPreparationProgress(transaction, lease, phase);
  if (transaction.timing) {
    const key = lease.callback_type;
    const counts = transaction.timing.checkpoints ??= {};
    const stat = counts[key] ??= { staged: 0, saved: 0 };
    stat[staged ? 'staged' : 'saved']++;
  }
  if (staged) {
    transaction.metadataDirty = true;
    if (transaction.timing) transaction.timing.staged++;
  } else await checkpointCatchUpTransaction(transaction);
  return {
    allowed: true,
    disposition: staged ? 'progress_staged_under_current_lease' : 'checkpoint_persisted_under_current_lease',
    reason_code: null,
    captured_lease: { ...lease },
    current_transaction: terminalSnapshot(transaction),
    durable_mutation_performed: !staged,
    value,
  };
}

export function getActiveCatchUpTransactionSnapshot() {
  return activeTransaction?.state === 'active' ? terminalSnapshot(activeTransaction) : null;
}

function belongsToActiveTransaction(context) {
  if (!activeTransaction) return false;
  const activeContext = activeTransaction.context;
  // getContext() returns a new wrapper object in some SillyTavern call paths
  // (including Fresh Start's tier helpers). Those wrappers still point to the
  // same metadata object and chat identity, so object identity alone would
  // let an intermediate save bypass the transaction.
  return context === activeContext || (
    context.chatMetadata === activeContext.chatMetadata
    && (context.chatId ?? null) === (activeContext.chatId ?? null)
    && (context.groupId ?? null) === (activeContext.groupId ?? null)
  );
}

export async function saveChatMetadata(context) {
  if (belongsToActiveTransaction(context)) {
    activeTransaction.metadataDirty = true;
    return;
  }
  await context.saveMetadata();
}

function restoreObject(target, snapshot) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, cloneTransactionData(snapshot, '$.transaction.restore_snapshot'));
}

export function rollbackCatchUpTransaction(transaction) {
  if (!transaction) return null;
  if (transaction.state !== 'active') return terminalSnapshot(transaction);
  endTimingScope(transaction.timing);
  const { context, metadataExisted, metadataBefore, settingsBefore } = transaction;
  try {
    if (!context.chatMetadata) context.chatMetadata = {};
    if (metadataExisted) context.chatMetadata[META_KEY] = cloneTransactionData(
      metadataBefore, metadataSnapshotPath);
    else delete context.chatMetadata[META_KEY];
    restoreObject(extension_settings[MODULE_NAME], settingsBefore);
    transaction.state = 'rolled_back';
    transaction.terminal_disposition = 'rolled_back';
    transaction.exact_reason_code ??= 'controller_requested_rollback';
  } catch (error) {
    transaction.state = 'rollback_failed_with_exact_state';
    transaction.terminal_disposition = 'rollback_failed_with_exact_state';
    transaction.exact_reason_code = 'transaction_snapshot_restore_failed';
    error.code ??= 'SME_CATCHUP_TRANSACTION_ROLLBACK_FAILED';
    error.sme_transaction_state = terminalSnapshot(transaction);
    throw error;
  } finally {
    transaction.settled_at = Date.now();
    if (activeTransaction === transaction) activeTransaction = null;
  }
  return terminalSnapshot(transaction);
}

function makeSaveError(response, label) {
  const error = new Error(`${label} responded with ${response.status}`);
  error.status = response.status;
  error.code = 'SME_CHAT_SAVE_HTTP_ERROR';
  error.sme_origin = 'persistence';
  error.sme_failure_stage = label === 'Group chat save' ? 'group_chat_save' : 'chat_save';
  error.retryAfter = response.headers?.get?.('Retry-After');
  return error;
}

const SAVE_ATTEMPTS = 4;
const SAVE_DEADLINE_MS = 120_000;
const checkpointRequests = new WeakMap();

// A 400 "integrity" also means the file changed while ST was reading its
// header. Retry the identical payload, never force a write or replace the
// integrity token. Keep the final response readable by ST's own warning UI.
async function sendWithIntegrityRetry(send, canRetry) {
  for (let attempt = 1; ; attempt++) {
    const response = await send();
    if (response.status !== 400 || attempt >= SAVE_ATTEMPTS || !canRetry()) return response;
    let reason;
    try { reason = (await response.clone().json())?.error; } catch { return response; }
    if (reason !== 'integrity') return response;
    await timeOperation('chat_save_retry_wait', () => delay(1000 * attempt));
    if (!canRetry()) return response;
  }
}

/**
 * SillyTavern rejects a chat save if the file changes while it is being checked, and its own
 * saves do not wait for ours. Make every chat save from this page take its turn.
 */
function queueChatSaves() {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function' || window.smeChatSavesQueued) return;
  window.smeChatSavesQueued = true;
  const send = window.fetch.bind(window);
  let previous = Promise.resolve();
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (!/\/api\/chats\/(group\/)?save$/.test(url)) return send(input, init);
    const before = previous;
    const check = checkpointRequests.get(init);
    const changed = hostScript.watchChatLoads?.();
    const chatId = hostScript.getCurrentChatId?.();
    // Native 1.20 saves can be JSON strings or gzip-compressed Uint8Arrays.
    // Don't replay a consumed Request body, a stream, or an aborted request.
    const replayable = typeof init?.body === 'string' || ArrayBuffer.isView(init?.body);
    let expired = false;
    const canRetry = () => replayable && !expired && !init?.signal?.aborted
      && !hostScript.isChatLoading && !hostScript.chatLoadFailed && !changed?.()
      && hostScript.getCurrentChatId?.() === chatId;
    const stopWait = startTiming('chat_save_queue_wait');
    const turn = before.then(() => {
      stopWait();
      if (expired) return; // Never send a queued snapshot after the caller timed out.
      return sendWithIntegrityRetry(() => {
        check?.();
        return timeOperation(check ? 'chat_save_http' : 'host_chat_save_http', () => send(input, init));
      }, canRetry);
    });
    // Do not release the physical writer early: a late response can overwrite
    // a newer checkpoint. Never swallow the original error for the caller.
    previous = turn.then(() => {}, () => {});
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        stopWait();
        reject(Object.assign(new Error('Chat save timed out; its durable state is unconfirmed.'), {
          code: 'SME_CHAT_SAVE_TIMEOUT', sme_origin: 'persistence', sme_failure_stage: 'chat_save',
        }));
      }, SAVE_DEADLINE_MS);
    });
    return Promise.race([turn, deadline]).finally(() => clearTimeout(timer));
  };
}
queueChatSaves();

const HOST_SAVE_WAIT_MS = 60_000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Writing while SillyTavern is writing the same file fails its integrity check. */
async function waitForHostChatSave() {
  const deadline = Date.now() + HOST_SAVE_WAIT_MS;
  while (hostScript.isChatSaving && Date.now() < deadline) await delay(100);
  if (hostScript.isChatSaving) throw Object.assign(new Error('SillyTavern is still saving this chat.'), {
    code: 'SME_CHAT_SAVE_LOCK_TIMEOUT', sme_origin: 'persistence',
  });
}

// ST 1.20 can skip saveChat() or consume a failed response after notifying
// the user. A durable checkpoint requires a positive server acknowledgement.
async function saveChatDirect(transaction) {
  const { context } = transaction;
  const group = context.groupId ? context.groups?.find((entry) => entry.id === context.groupId) : null;
  const character = group ? null : hostScript.characters?.[context.characterId];
  const chatId = context.chatId;
  const changed = hostScript.watchChatLoads?.();
  const check = () => {
    if (transaction !== activeTransaction || transaction.state !== 'active'
      || hostScript.isChatLoading || hostScript.chatLoadFailed || changed?.()
      || (hostScript.getCurrentChatId && hostScript.getCurrentChatId() !== chatId)
      || (context.groupId && group?.chat_id !== chatId)
      || (character && (character.chat !== chatId || hostScript.this_chid !== context.characterId))) {
      throw Object.assign(new Error('Chat save cancelled: the active chat changed or is not loaded.'), {
        code: 'SME_CHAT_SAVE_CONTEXT_CHANGED', sme_origin: 'persistence',
      });
    }
  };
  check();
  await timeOperation('host_save_lock_wait', waitForHostChatSave);
  check();
  if (!context.groupId && !hostScript.getCurrentChatId) return hostScript.saveChat();
  if (!chatId || (!group && !character?.avatar)) throw new Error('Cannot save without an active chat identity.');
  const url = group ? '/api/chats/group/save' : '/api/chats/save';
  const header = { chat_metadata: { ...context.chatMetadata }, user_name: 'unused', character_name: 'unused' };
  const target = group ? { id: chatId } : { ch_name: character.name, avatar_url: character.avatar, file_name: chatId };
  const body = timeLocal(() => JSON.stringify({ ...target, chat: [header, ...(context.chat ?? [])],
    force: false, new_chat: false }));
  let request = { method: 'POST', headers: getRequestHeaders(), body };
  if (hostScript.watchChatLoads && typeof window !== 'undefined') {
    const { compressRequest } = await import('../../../../scripts/request-compression.js');
    request = await timeOperation('chat_save_compression', () => compressRequest(request));
  }
  checkpointRequests.set(request, check);
  check();
  // A non-browser host has no page-wide save queue.
  const response = typeof window === 'undefined'
    ? await sendWithIntegrityRetry(() => { check(); return fetch(url, request); }, () => true)
    : await fetch(url, request);
  check();
  if (response.ok) {
    if (hostScript.watchChatLoads && (await response.json())?.ok !== true) {
      throw Object.assign(new Error('SillyTavern did not acknowledge the chat save.'), {
        code: 'SME_CHAT_SAVE_NOT_ACKNOWLEDGED', sme_origin: 'persistence',
      });
    }
    check();
    return;
  }
  let reason = null;
  try { reason = (await response.json())?.error ?? null; } catch { /* no JSON body */ }
  const error = makeSaveError(response, group ? 'Group chat save' : 'Chat save');
  if (reason === 'integrity') error.message += ' (integrity)';
  throw error;
}

async function persistChat(transaction) {
  await timeOperation('chat_save', () => saveChatDirect(transaction), transaction.timing);
}

/** Commits the staged metadata with errors propagated to the caller. */
export async function commitCatchUpTransaction(transaction) {
  if (!transaction) throw new Error('Cannot commit a missing catch-up transaction.');
  if (transaction.checkpoint_failure) throw transaction.checkpoint_failure;
  if (transaction.state === 'committed') return terminalSnapshot(transaction);
  if (transaction.state !== 'active' || activeTransaction !== transaction) {
    const error = new Error('Cannot commit an inactive catch-up transaction.');
    error.code = 'SME_CATCHUP_TRANSACTION_INACTIVE_COMMIT';
    error.sme_transaction_state = terminalSnapshot(transaction);
    throw error;
  }
  try {
    if (transaction.metadataDirty) {
      assertSerializableDomain(transaction.context.chatMetadata?.[META_KEY] ?? {},
        transactionDataBoundary(metadataSnapshotPath));
      await persistChat(transaction);
    }
    transaction.state = 'committed';
    endTimingScope(transaction.timing);
    transaction.terminal_disposition = 'committed';
    transaction.settled_at = Date.now();
    activeTransaction = null;
    return terminalSnapshot(transaction);
  } catch (error) {
    try {
      rollbackCatchUpTransaction(transaction);
      transaction.state = 'commit_failed_with_exact_state';
      transaction.terminal_disposition = 'commit_failed_with_exact_state';
      transaction.exact_reason_code = 'durable_commit_failed_snapshot_restored';
      transaction.settled_at = Date.now();
    } catch (rollbackError) {
      rollbackError.cause ??= error;
      throw rollbackError;
    }
    error.code ??= 'SME_CATCHUP_TRANSACTION_COMMIT_FAILED';
    error.sme_origin ??= 'persistence';
    error.sme_failure_stage ??= 'chunk_commit';
    transaction.checkpoint_failure = error;
    error.sme_transaction_state = terminalSnapshot(transaction);
    throw error;
  }
}

/**
 * Recovers a same-chat in-memory lock only after the controller has proven that
 * no handler is running. The caller supplies that proof; this function never
 * silently clears an active transaction.
 */
export function recoverStaleCatchUpTransaction(context, {
  controller_idle = false, reason_code = 'stale_in_memory_transaction_lock',
} = {}) {
  if (activeTransaction?.state !== 'active') return { recovered: false, reason_code: 'no_active_transaction' };
  if (!controller_idle) return { recovered: false, reason_code: 'controller_not_proven_idle', transaction: terminalSnapshot(activeTransaction) };
  if (!belongsToActiveTransaction(context)) return { recovered: false, reason_code: 'transaction_belongs_to_different_chat', transaction: terminalSnapshot(activeTransaction) };
  activeTransaction.exact_reason_code = reason_code;
  const transaction = activeTransaction;
  const settled = rollbackCatchUpTransaction(transaction);
  return { recovered: true, reason_code, transaction: settled };
}

/**
 * Persists a safe recovery subrange while keeping the enclosing chunk
 * transaction open. A later rollback returns to this newly committed boundary,
 * so completed overflow children are neither lost nor duplicated.
 */
export async function checkpointCatchUpTransaction(transaction) {
  if (!transaction || transaction !== activeTransaction || transaction.state !== 'active') throw new Error('Cannot checkpoint an inactive catch-up transaction.');
  try {
    // Validate and capture the next rollback boundary before any host write.
    // A JSON serializer can silently omit invalid values such as undefined.
    const metadataBefore = timeLocal(() => cloneTransactionData(
      transaction.context.chatMetadata?.[META_KEY] ?? {}, metadataSnapshotPath));
    const settingsBefore = timeLocal(() => cloneTransactionData(
      extension_settings[MODULE_NAME] ?? {}, settingsSnapshotPath));
    // Chat-only transitions must not schedule a second, unrelated settings write.
    if (timeLocal(() => JSON.stringify(settingsBefore) !== JSON.stringify(transaction.settingsBefore))) {
      saveSettingsDebounced();
      saveSettingsDebounced.flush?.();
    }
    if (transaction.metadataDirty) {
      await persistChat(transaction);
    }
    transaction.metadataBefore = metadataBefore;
    transaction.settingsBefore = settingsBefore;
    transaction.metadataDirty = false;
    transaction.durableCheckpointCount++;
  } catch (error) {
    error.sme_context_overflow_checkpoint_failure = true;
    error.sme_origin ??= 'persistence';
    error.sme_failure_stage ??= 'checkpoint_save';
    transaction.checkpoint_failure = error;
    transaction.exact_reason_code = 'checkpoint_persistence_failure';
    rollbackCatchUpTransaction(transaction);
    throw error;
  }
}
