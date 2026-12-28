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
 * State Ledger: structured current-state snapshots for tracked entities.
 *
 * Tracks mutable physical/operational state for characters, objects, places,
 * and factions. Stored in chatMetadata (chat-scoped, not persistent across
 * chats). Separate from entity registry objects to avoid clobbering during
 * reconciliation passes - coupled via merge, delete, and type-change handlers.
 *
 * isStateLedgerEnabled        - returns true when the feature is active for the current profile
 * loadStateLedger             - returns the full ledger map from chatMetadata
 * saveStateLedger             - persists the ledger to chatMetadata
 * getStateCard                - returns the fields object for a given entity, or null
 * setStateCard                - upserts a state card into the ledger
 * deleteStateCard             - removes a state card entry
 * rekeyStateLedgerCard        - moves a state card to a new key after a type change
 * clearStateLedger            - empties the entire ledger
 * runStateCardExtraction      - runs the extraction pass for the current message window
 * injectStateLedger           - pushes the current-state block into the prompt
 * loadAndInjectStateLedger    - restores and re-injects on chat load
 */

import {
  setExtensionPrompt,
  extension_prompt_types,
  extension_prompt_roles,
} from '../../../../script.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatMetadata } from './catchup-transaction.js';
import { executeFeaturePersistence, prepareFeaturePersistenceCommand }
  from './feature-persistence.js';
import { assignCandidateIdentity } from './candidate-identity.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { MODULE_NAME, META_KEY, PROMPT_KEY_STATE_LEDGER, estimateTokens } from './constants.js';
import { buildStateCardPrompt } from './prompts.js';
import { parseStateCardResponse } from './parsers.js';
import { loadCharacterEntityRegistry, loadSessionEntityRegistry } from './graph-migration.js';
import { generateMemoryExtract } from './generate.js';
import { applyPromptOverride, PROMPT_TASKS } from './prompt-config.js';
import { smLog } from './logging.js';
import { invalidateUnifiedCache } from './unified-inject.js';
import { MACRO_NAMES, setMacroContent, isMacroActive } from './macros.js';
import { reportTierTrimStats } from './trim-stats.js';
import { buildCanonicalRoster, buildStableLedgerKey, formatCanonicalRosterForPrompt, reconcileCanonicalLedger, resolveCanonicalCharacterName } from './canonical-entities.js';
import { isGeneratedRecordApproved, validateGeneratedRecord } from './record-validation.js';

// ---- Field schema -----------------------------------------------------------

/**
 * Ordered field names per entity type. Order determines injection sequence -
 * the most salient fields appear first.
 */
export const STATE_CARD_FIELDS = {
  character: ['location', 'injuries', 'outfit_disguise', 'mood', 'active_goal', 'carried_items'],
  object: ['owner', 'location', 'condition', 'status'],
  place: ['occupants', 'hazards', 'political_control', 'damage', 'accessibility'],
  faction: ['leadership', 'objective', 'alliances', 'hostility_level'],
};

/** Entity types that can carry a state card. Concept and unknown are excluded. */
export const STATE_CARD_TYPES = new Set(['character', 'object', 'place', 'faction']);

/**
 * Builds the chatMetadata key for a given entity name and type.
 * @param {string} name
 * @param {string} type
 * @returns {string}
 */
function ledgerKey(name, type) {
  return `${name.toLowerCase().trim()}|${type}`;
}

function stableLedgerKey(name, type) {
  return buildStableLedgerKey(name, type, buildCanonicalRoster(getContext()));
}

// ---- Feature gate -----------------------------------------------------------

/**
 * Returns true when state ledger extraction is active.
 *
 * @returns {boolean}
 */
export function isStateLedgerEnabled() {
  const s = extension_settings[MODULE_NAME];
  if (!s) return false;
  return !!s.state_ledger_enabled;
}

// ---- Storage ----------------------------------------------------------------

/**
 * Returns the full state ledger map from chatMetadata.
 * Keys are `name|type`; values are field objects.
 *
 * @returns {Object}
 */
export function loadStateLedger() {
  const context = getContext();
  return context.chatMetadata?.[META_KEY]?.state_ledger ?? {};
}

/**
 * Persists the full state ledger map to chatMetadata.
 *
 * @param {Object} ledger
 * @returns {Promise<void>}
 */
export async function saveStateLedger(ledger) {
  const context = getContext();
  if (!context.chatMetadata) context.chatMetadata = {};
  if (!context.chatMetadata[META_KEY]) context.chatMetadata[META_KEY] = {};
  const metadata = context.chatMetadata[META_KEY];
  const stagedRecords = Object.entries(ledger ?? {}).map(([key, value]) => ({ ...value, key }));
  const workflowId = metadata.active_catchup_run_id
    ?? context.chatId ?? context.groupId ?? 'interactive-state-ledger';
  const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
    feature: 'state_ledger', operation: 'replace_state_ledger', records: stagedRecords,
    source_provenance: { validation: 'state_card_schema_and_grounding' } });
  const stagedLedger = Object.fromEntries(stagedRecords.map(({ key, ...value }) => [key, value]));
  await executeFeaturePersistence({ command,
    snapshot: () => cloneSerializableDomain(metadata.state_ledger ?? {}, {
      path: '$.feature_snapshot.state_ledger', stage: 'feature_snapshot', operation_type: 'state_ledger',
    }),
    apply: () => { metadata.state_ledger = stagedLedger; },
    persist: () => saveChatMetadata(context),
    restore: (before) => { metadata.state_ledger = before; }, receipt_container: metadata });
}

/**
 * Returns the fields object for the given entity, or null if no card exists.
 *
 * @param {string} name
 * @param {string} type
 * @returns {Object|null}
 */
export function getStateCard(name, type) {
  const ledger = loadStateLedger();
  return ledger[stableLedgerKey(name, type)] ?? ledger[ledgerKey(name, type)] ?? null;
}

/**
 * Upserts a state card into the ledger. Merges fields on top of any existing
 * card rather than replacing it - sparse update semantics.
 *
 * @param {string} name
 * @param {string} type
 * @param {Object} fields - Partial or full field object for this entity type.
 * @returns {Promise<void>}
 */
export async function setStateCard(name, type, fields) {
  const ledger = loadStateLedger();
  const resolution = resolveCanonicalCharacterName(name, buildCanonicalRoster(getContext()));
  const key = stableLedgerKey(name, type);
  ledger[key] = {
    ...(ledger[key] ?? {}),
    ...fields,
    _name: resolution.canonicalName ?? name,
    _canonical_card_id: resolution.canonicalId ?? null,
  };
  await saveStateLedger(ledger);
}

/**
 * Removes the state card for the given entity from the ledger.
 * No-op if the entity has no card.
 *
 * @param {string} name
 * @param {string} type
 * @returns {Promise<void>}
 */
export async function deleteStateCard(name, type) {
  const ledger = loadStateLedger();
  const key = stableLedgerKey(name, type);
  if (!(key in ledger)) return;
  delete ledger[key];
  await saveStateLedger(ledger);
}

/**
 * Migrates a state card to a new key when an entity's type is changed.
 * The card's field values are preserved as-is - the new type's schema may
 * differ but free-text fields carry over without loss.
 *
 * @param {string} name
 * @param {string} oldType
 * @param {string} newType
 * @returns {Promise<void>}
 */
export async function rekeyStateLedgerCard(name, oldType, newType) {
  const ledger = loadStateLedger();
  const oldKey = stableLedgerKey(name, oldType);
  if (!(oldKey in ledger)) return;
  // If the new type is not a state-card type (e.g. 'concept', 'unknown'),
  // discard the card rather than storing it under an unreachable key.
  if (!STATE_CARD_TYPES.has(newType)) {
    delete ledger[oldKey];
  } else {
    const newKey = stableLedgerKey(name, newType);
    ledger[newKey] = ledger[oldKey];
    delete ledger[oldKey];
  }
  await saveStateLedger(ledger);
}

/** Updates a ledger card's display label after its entity is renamed. */
export async function renameStateLedgerEntity(oldName, newName, type) {
  const ledger = loadStateLedger();
  const oldKey = stableLedgerKey(oldName, type);
  const newKey = stableLedgerKey(newName, type);
  const fields = ledger[oldKey] ?? ledger[ledgerKey(oldName, type)];
  if (!fields) return false;
  ledger[newKey] = { ...fields, _name: newName };
  if (oldKey !== newKey) delete ledger[oldKey];
  delete ledger[ledgerKey(oldName, type)];
  await saveStateLedger(ledger);
  return true;
}

/**
 * Empties the entire state ledger. Called on Fresh Start and Clear Memories.
 *
 * @returns {Promise<void>}
 */
export async function clearStateLedger() {
  await saveStateLedger({});
}

/** Safely merges legacy name variants into canonical character-card ledger keys. */
export async function reconcileStateLedgerCanonicalNames() {
  const ledger = loadStateLedger();
  const roster = buildCanonicalRoster(getContext());
  const reconciled = reconcileCanonicalLedger(ledger, roster);
  for (const [key, fields] of Object.entries({ ...reconciled })) {
    const separator = key.lastIndexOf('|');
    if (separator < 1 || key.startsWith('card:')) continue;
    const name = key.slice(0, separator);
    const type = key.slice(separator + 1);
    const stableKey = stableLedgerKey(name, type);
    if (stableKey === key) continue;
    reconciled[stableKey] = { ...fields, ...(reconciled[stableKey] ?? {}) };
    delete reconciled[key];
  }
  const changed = JSON.stringify(reconciled) !== JSON.stringify(ledger);
  if (changed) {
    await saveStateLedger(reconciled);
    smLog('[Smart Memory Enhanced] State Ledger reconciled canonical name variants.');
  }
  return changed;
}

// ---- Extraction -------------------------------------------------------------

/**
 * Runs the state card extraction pass for the current message window.
 *
 * Builds an entity list from both LT and session registries, runs the model
 * against the recent messages, parses the response, and merges the results
 * into the stored ledger as sparse updates.
 *
 * @param {string|null} characterName - Card character name for LT registry lookup.
 * @param {Object[]} messages - Recent messages to extract state from.
 * @param {Function|null} [abortCheck] - Optional zero-arg function; if it returns true the write is skipped (chat switched).
 * @returns {Promise<number>} Number of entity cards updated.
 */
export async function runStateCardExtraction(characterName, messages, abortCheck = null) {
  if (!isStateLedgerEnabled()) return 0;

  // State-card output currently has no source-reference contract. Until the
  // ledger parser can validate message evidence, treating it as grounded would
  // let an unverified provider response alter structured state.
  if (extension_settings[MODULE_NAME]?.state_ledger_requires_grounding !== false) {
    smLog('[Smart Memory Enhanced] State ledger extraction skipped: source grounding is required.');
    return 0;
  }

  try {
    await reconcileStateLedgerCanonicalNames();
    const chatExcerpt = messages
      .filter((m) => m.mes && !m.is_system)
      .map((m) => `${m.name}: ${m.mes}`)
      .join('\n\n');

    if (!chatExcerpt.trim()) return 0;

    // Build entity list from both registries, filtered to types in scope.
    const ltEntities = characterName ? loadCharacterEntityRegistry(characterName) : [];
    const sessionEntities = loadSessionEntityRegistry();
    const seen = new Set();
    const entityList = [];
    for (const e of [...ltEntities, ...sessionEntities]) {
      if (!STATE_CARD_TYPES.has(e.type)) continue;
      const k = ledgerKey(e.name, e.type);
      if (seen.has(k)) continue;
      seen.add(k);
      entityList.push({ name: e.name, type: e.type });
    }

    if (entityList.length === 0) return 0;

    const prompt = buildStateCardPrompt(chatExcerpt, entityList, formatCanonicalRosterForPrompt(buildCanonicalRoster(getContext())));

    const response = await generateMemoryExtract(applyPromptOverride(prompt, PROMPT_TASKS.STATE_LEDGER, characterName), { task: 'state-ledger', responseLength: 400 });
    smLog('[Smart Memory Enhanced] State ledger raw response:', response);

    if (!response || response.trim().toUpperCase() === 'NONE') return 0;

    const updates = parseStateCardResponse(response);
    if (updates.size === 0) {
      smLog('[Smart Memory Enhanced] State ledger extraction produced no parseable updates.');
      return 0;
    }

    // Merge updates into the existing ledger.
    if (abortCheck?.()) return 0;
    const ledger = loadStateLedger();
    const roster = buildCanonicalRoster(getContext());
    const sourceMessageIndices = messages.map((message) => Number.isInteger(message.__sme_original_index)
      ? message.__sme_original_index : getContext().chat.indexOf(message)).filter((index) => Number.isInteger(index) && index >= 0);
    let count = 0;
    for (const [key, fields] of updates) {
      const [rawName, type] = key.split('|');
      const resolution = resolveCanonicalCharacterName(rawName, roster, [...ltEntities, ...sessionEntities]);
      if (resolution.status === 'ambiguous' || resolution.status === 'rejected') {
        smLog(`[Smart Memory Enhanced] State Ledger candidate "${rawName}" skipped: ${resolution.reason}`);
        continue;
      }
      const canonicalKey = stableLedgerKey(resolution.canonicalName ?? rawName, type);
      const record = {
        ...(ledger[canonicalKey] ?? {}),
        ...fields,
        _name: resolution.canonicalName ?? rawName,
        _canonical_card_id: resolution.canonicalId ?? null,
        source_message_indices: sourceMessageIndices,
        parent_memory_ids: [],
      };
      assignCandidateIdentity(record, `state-ledger-candidate:${canonicalKey}`);
      validateGeneratedRecord(record);
      ledger[canonicalKey] = record;
      count++;
    }
    await saveStateLedger(ledger);

    smLog(`[Smart Memory Enhanced] State ledger: updated ${count} entity cards.`);
    return count;
  } catch (err) {
    smLog('[Smart Memory Enhanced] State ledger extraction failed:', err.message);
    return 0;
  }
}

// ---- Injection --------------------------------------------------------------

/**
 * Formats one line per entity with non-empty fields, grouped by type.
 * Returns an empty string when the ledger is empty.
 *
 * @param {Object} ledger - The full state ledger map.
 * @returns {string}
 */
function buildStateLedgerBlock(ledger) {
  const entries = Object.entries(ledger).filter(([, fields]) => isGeneratedRecordApproved(fields));
  if (entries.length === 0) return '';

  // Group by type for a readable block.
  const byType = {};
  for (const [key, fields] of entries) {
    const [, type] = key.split('|');
    if (!type || !STATE_CARD_TYPES.has(type)) continue;
    const schema = STATE_CARD_FIELDS[type];
    if (!schema) continue;
    const values = schema.map((f) => fields[f]).filter((v) => v && v.trim());
    if (values.length === 0) continue;
    const displayName = fields._name || key.split('|')[0].replace(/^name:/, '');
    const line = `${displayName} [${type}]: ${values.join(' | ')}`;
    if (!byType[type]) byType[type] = [];
    byType[type].push(line);
  }

  const lines = [];
  for (const type of ['character', 'object', 'place', 'faction']) {
    if (byType[type]) lines.push(...byType[type]);
  }

  return lines.join('\n');
}

/**
 * Injects the state ledger block into the prompt.
 * Clears the slot when the feature is disabled or the ledger is empty.
 *
 * @param {boolean} [updateTelemetry=false] - Whether to update the token usage bar.
 */
export function injectStateLedger(updateTelemetry = false) {
  const settings = extension_settings[MODULE_NAME];

  const clear = () => {
    setMacroContent(MACRO_NAMES.state_ledger, '');
    setExtensionPrompt(PROMPT_KEY_STATE_LEDGER, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_STATE_LEDGER);
    if (updateTelemetry) updateStateLedgerTelemetry(0);
  };

  if (!isStateLedgerEnabled()) {
    clear();
    return;
  }

  const ledger = loadStateLedger();
  const block = buildStateLedgerBlock(ledger);

  if (!block) {
    clear();
    return;
  }

  // Apply token budget cap.
  const budget = settings.state_ledger_inject_budget ?? 200;
  let content = block;
  const fullTokens = estimateTokens(content);
  if (fullTokens > budget) {
    const blockLines = content.split('\n');
    while (blockLines.length > 1 && estimateTokens(blockLines.join('\n')) > budget) {
      blockLines.pop();
    }
    content = blockLines.join('\n');
  }
  reportTierTrimStats(PROMPT_KEY_STATE_LEDGER, estimateTokens(content), fullTokens);

  setMacroContent(MACRO_NAMES.state_ledger, content);
  if (isMacroActive(MACRO_NAMES.state_ledger)) {
    setExtensionPrompt(PROMPT_KEY_STATE_LEDGER, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_STATE_LEDGER);
  } else {
    setExtensionPrompt(
      PROMPT_KEY_STATE_LEDGER,
      content,
      settings.state_ledger_position ?? extension_prompt_types.IN_CHAT,
      settings.state_ledger_depth ?? 1,
      false,
      settings.state_ledger_role ?? extension_prompt_roles.SYSTEM,
    );
  }

  invalidateUnifiedCache(PROMPT_KEY_STATE_LEDGER);
  if (updateTelemetry) updateStateLedgerTelemetry(estimateTokens(content));
}

/**
 * Restores and re-injects the state ledger on chat load or character change.
 * No extraction is run - only the stored ledger is re-injected.
 */
export function loadAndInjectStateLedger() {
  injectStateLedger(false);
}

// ---- Telemetry (token usage bar) --------------------------------------------

/**
 * Updates the state ledger slice of the token usage bar.
 * No-op when the bar element is not present in the DOM.
 *
 * @param {number} tokens - Estimated token count of the injected block.
 */
function updateStateLedgerTelemetry(tokens) {
  const el = document.querySelector('.sm-token-bar-state_ledger');
  if (!el) return;
  el.style.setProperty('--sm-tokens', tokens);
  el.setAttribute('data-tokens', tokens);
}
