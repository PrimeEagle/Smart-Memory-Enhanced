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
 * Layer 3 canon summary: stable per-character narrative document.
 *
 * Canon is a manually-triggered prose narrative compiled from resolved arc
 * summaries and high-importance long-term memories. It covers who the character
 * is, what has happened, and the current state of key relationships. Stored in
 * extension_settings so it persists across sessions. Injected via its own
 * dedicated slot (smart_memory_enhanced_canon) independently of the compaction summary,
 * so both coexist and neither overwrites the other.
 *
 * loadCanon     - returns the stored canon for a character (or null)
 * saveCanon     - persists the canon to extension_settings
 * clearCanon    - removes the canon for a character and clears its slot
 * generateCanon - builds and stores a new canon summary
 * injectCanon   - injects canon into the prompt via its own slot
 */

import {
  setExtensionPrompt,
  extension_prompt_types,
  extension_prompt_roles,
  saveSettingsDebounced,
} from '../../../../script.js';
import { generateMemoryExtract } from './generate.js';
import { applyPromptOverride, PROMPT_TASKS } from './prompt-config.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatMetadata } from './catchup-transaction.js';
import { executeFeaturePersistence, executeFeaturePersistenceSync,
  prepareFeaturePersistenceCommand } from './feature-persistence.js';
import { estimateTokens, META_KEY, MODULE_NAME, PROMPT_KEY_CANON,
  SCHEMA_VERSION } from './constants.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { buildCanonSummaryPrompt } from './prompts.js';
import { CHARACTER_MEMORY_POLICIES, getCharacterMemoryPolicy, loadCharacterMemories } from './longterm.js';
import { loadArcSummaries } from './arcs.js';
import { smLog } from './logging.js';
import { invalidateUnifiedCache } from './unified-inject.js';
import { MACRO_NAMES, setMacroContent, isMacroActive } from './macros.js';
import { reportTierTrimStats } from './trim-stats.js';
import { isRecordApprovedForPropagation } from './record-validation.js';
import { isGrounded } from './grounding.js';

// ---- Storage ------------------------------------------------------------

/**
 * Returns the stored canon summary for a character, or null if none exists.
 * @param {string} characterName
 * @returns {{text: string, ts: number}|null}
 */
export function loadCanon(characterName) {
  if (!characterName) return null;
  if (getCharacterMemoryPolicy(characterName) === CHARACTER_MEMORY_POLICIES.CHAT_LOCAL) {
    const metadata = getContext().chatMetadata;
    return metadata?.[META_KEY]?.card_local_canon?.[characterName] ?? null;
  }
  return extension_settings[MODULE_NAME]?.characters?.[characterName]?.canon ?? null;
}

/**
 * Persists a canon summary for a character to extension_settings.
 * Merges with the existing character object so memories and entity registry
 * are not overwritten.
 *
 * @param {string} characterName
 * @param {string} text - The generated canon summary text.
 */
export function saveCanon(characterName, text) {
  if (!characterName || !text) return;
  const policy = getCharacterMemoryPolicy(characterName);
  if ([CHARACTER_MEMORY_POLICIES.READ_ONLY, CHARACTER_MEMORY_POLICIES.DISABLED].includes(policy)) return;
  const context = getContext();
  const record = { id: `canon:${characterName}`, text, ts: Date.now() };
  const workflowId = context.chatMetadata?.[META_KEY]?.active_catchup_run_id
    ?? context.chatId ?? context.groupId ?? `interactive-canon:${characterName}`;
  const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
    feature: 'canon', operation: 'replace_canon', owner: characterName, records: [record] });
  if (policy === CHARACTER_MEMORY_POLICIES.CHAT_LOCAL) {
    context.chatMetadata ??= {};
    context.chatMetadata[META_KEY] ??= { schema_version: SCHEMA_VERSION };
    const metadata = context.chatMetadata[META_KEY];
    executeFeaturePersistence({ command,
      snapshot: () => cloneSerializableDomain(metadata.card_local_canon?.[characterName] ?? null, {
        path: '$.feature_snapshot.canon', stage: 'feature_snapshot', operation_type: 'canon',
      }),
      apply: () => { (metadata.card_local_canon ??= {})[characterName] = record; },
      persist: () => saveChatMetadata(context),
      restore: (before) => {
        metadata.card_local_canon ??= {};
        if (before == null) delete metadata.card_local_canon[characterName];
        else metadata.card_local_canon[characterName] = before;
      }, receipt_container: metadata,
    }).catch((err) => smLog('[Smart Memory Enhanced] Failed to save chat-local canon:', err));
    return;
  }
  if (!extension_settings[MODULE_NAME].characters) {
    extension_settings[MODULE_NAME].characters = {};
  }
  const settings = extension_settings[MODULE_NAME];
  executeFeaturePersistenceSync({ command,
    snapshot: () => settings.characters[characterName] ?? null,
    apply: () => {
      settings.characters[characterName] = {
        ...(settings.characters[characterName] ?? {}),
        schema_version: SCHEMA_VERSION, canon: record,
      };
    }, persist: () => { saveSettingsDebounced(); },
    restore: (before) => {
      if (before === null) delete settings.characters[characterName];
      else settings.characters[characterName] = before;
    }, receipt_container: settings });
}

/**
 * Removes the canon summary for a character from extension_settings and clears
 * the injection slot so nothing stale remains in the prompt.
 * @param {string} characterName
 */
export function clearCanon(characterName) {
  if (!characterName) return;
  const policy = getCharacterMemoryPolicy(characterName);
  if ([CHARACTER_MEMORY_POLICIES.READ_ONLY, CHARACTER_MEMORY_POLICIES.DISABLED].includes(policy)) return;
  const context = getContext();
  const workflowId = context.chatMetadata?.[META_KEY]?.active_catchup_run_id
    ?? context.chatId ?? context.groupId ?? `interactive-canon:${characterName}`;
  const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
    feature: 'canon', operation: 'clear_canon', owner: characterName, records: [] });
  if (policy === CHARACTER_MEMORY_POLICIES.CHAT_LOCAL) {
    const metadata = context.chatMetadata?.[META_KEY];
    if (metadata?.card_local_canon?.[characterName]) {
      executeFeaturePersistence({ command,
        snapshot: () => cloneSerializableDomain(metadata.card_local_canon[characterName], {
          path: '$.feature_snapshot.canon', stage: 'feature_snapshot', operation_type: 'canon',
        }),
        apply: () => { delete metadata.card_local_canon[characterName]; },
        persist: () => saveChatMetadata(context),
        restore: (before) => { (metadata.card_local_canon ??= {})[characterName] = before; },
        receipt_container: metadata,
      }).catch((err) => smLog('[Smart Memory Enhanced] Failed to clear chat-local canon:', err));
    }
  } else {
    const settings = extension_settings[MODULE_NAME];
    if (settings?.characters?.[characterName]?.canon) {
      executeFeaturePersistenceSync({ command,
        snapshot: () => settings.characters[characterName],
        apply: () => { delete settings.characters[characterName].canon; },
        persist: () => { saveSettingsDebounced(); },
        restore: (before) => { settings.characters[characterName] = before; },
        receipt_container: settings });
    }
  }
  setExtensionPrompt(PROMPT_KEY_CANON, '', extension_prompt_types.NONE, 0);
  invalidateUnifiedCache(PROMPT_KEY_CANON);
}

// ---- Generation ---------------------------------------------------------

/**
 * Generates a canon summary for the given character from arc summaries and
 * high-importance long-term memories, then persists and returns the text.
 *
 * Returns null (with a log message) when no arc summaries exist yet.
 * Manual trigger only on local hardware. Profile B may call this automatically
 * after each arc closes, but that is handled by the caller.
 *
 * @param {string} characterName
 * @returns {Promise<string|null>} The generated canon text, or null on failure.
 */
export async function generateCanon(characterName) {
  if (!characterName) return null;
  if ([CHARACTER_MEMORY_POLICIES.READ_ONLY, CHARACTER_MEMORY_POLICIES.DISABLED].includes(getCharacterMemoryPolicy(characterName))) return null;

  const settings = extension_settings[MODULE_NAME];
  const allArcSummaries = loadArcSummaries();
  const arcSummaries = allArcSummaries.filter(isRecordApprovedForPropagation);
  if (arcSummaries.length === 0) {
    smLog(`[Smart Memory Enhanced] Canon generation skipped - ${allArcSummaries.length} resolved summaries available, 0 approved for propagation.`);
    return null;
  }

  // Use high-importance (importance >= 2) long-term memories as the foundation.
  // Cap at 30 to keep the prompt cost manageable on local hardware.
  const memories = loadCharacterMemories(characterName)
    .filter((m) => !m.superseded_by && (m.importance ?? 1) >= 2 && isGrounded(m))
    .slice(0, 30);
  const memoriesText = memories.map((m) => `[${m.type}] ${m.content}`).join('\n');

  const arcTexts = arcSummaries.map((s) => s.summary);
  const prompt = buildCanonSummaryPrompt(characterName, arcTexts, memoriesText);

  const response = await generateMemoryExtract(applyPromptOverride(prompt, PROMPT_TASKS.CANON, characterName), {
    task: 'canon-summary',
    responseLength: settings.canon_response_length ?? 600,
  });

  if (!response?.trim()) return null;

  const text = response.trim();
  saveCanon(characterName, text);
  smLog(
    `[Smart Memory Enhanced] Canon summary generated for "${characterName}" (${estimateTokens(text)} tokens).`,
  );
  return text;
}

// ---- Injection ----------------------------------------------------------

/**
 * Injects the canon summary into the prompt via its own dedicated slot
 * (smart_memory_enhanced_canon), independent of the compaction summary slot.
 * Clears the slot if no canon exists or canon is not stored for this character.
 *
 * @param {string} characterName
 */
export function injectCanon(characterName) {
  const settings = extension_settings[MODULE_NAME];

  if (!(settings.canon_enabled ?? true) || getCharacterMemoryPolicy(characterName) === CHARACTER_MEMORY_POLICIES.DISABLED) {
    setMacroContent(MACRO_NAMES.canon, '');
    setExtensionPrompt(PROMPT_KEY_CANON, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_CANON);
    return;
  }

  const canon = loadCanon(characterName);
  if (!canon) {
    setMacroContent(MACRO_NAMES.canon, '');
    setExtensionPrompt(PROMPT_KEY_CANON, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_CANON);
    return;
  }

  // Trim to the canon token budget.
  const budget = settings.canon_inject_budget ?? 800;
  let text = canon.text;
  const fullTokens = estimateTokens(text);
  while (estimateTokens(text) > budget) {
    const lastPeriod = text.lastIndexOf('.', text.length - 2);
    if (lastPeriod < 0) {
      // No sentence boundary found (e.g. bullet-only canon) - hard-truncate
      // proportionally so the budget is still respected.
      text = text.slice(0, Math.round(text.length * (budget / estimateTokens(text)))).trim();
      break;
    }
    text = text.slice(0, lastPeriod + 1).trim();
  }

  const template = settings.canon_template ?? 'Character history:\n{{canon}}';
  const content = template.replace('{{canon}}', text);
  reportTierTrimStats(PROMPT_KEY_CANON, estimateTokens(content), fullTokens);

  setMacroContent(MACRO_NAMES.canon, content);
  if (isMacroActive(MACRO_NAMES.canon)) {
    setExtensionPrompt(PROMPT_KEY_CANON, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_CANON);
    return;
  }

  setExtensionPrompt(
    PROMPT_KEY_CANON,
    content,
    settings.canon_position ?? extension_prompt_types.IN_PROMPT,
    settings.canon_depth ?? 0,
    false,
    settings.canon_role ?? extension_prompt_roles.SYSTEM,
  );
}
