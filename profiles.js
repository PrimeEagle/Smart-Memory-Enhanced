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
 * Stateful character and world profiles regenerated from graph state.
 *
 * Profiles are compact snapshots injected every turn at low token cost as stable
 * anchors for the AI. They are regenerated from stored memories on a schedule
 * so they stay coherent even after compaction removes older messages. A tightly
 * bounded raw-chat check may additionally validate explicit speaker-relative
 * relationship facts; raw prose is never otherwise used as profile content.
 * Profile generation is a single sequential model call that produces all three
 * sections at once to minimise round-trips on local hardware.
 *
 * Stored in chatMetadata.smartMemoryEnhanced.profiles as a per-character map:
 *   { [characterName]: { character_state, world_state, relationship_matrix, generated_at } }
 *
 * In group chats each member has their own entry so switching the character
 * selector in the settings panel shows the correct character's profile.
 *
 * loadProfiles         - returns stored profiles for a character from chatMetadata (null if none)
 * areProfilesStale     - true if a character's profiles are older than the configured threshold
 * generateProfiles     - calls the model and saves the result; returns the profiles
 * injectProfiles       - pushes the specified character's profiles into the prompt
 * clearProfiles        - removes stored profiles and clears the injection slot
 */

import {
  setExtensionPrompt,
  extension_prompt_types,
  extension_prompt_roles,
  saveSettingsDebounced,
} from '../../../../script.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatMetadata } from './catchup-transaction.js';
import { executeFeaturePersistence, prepareFeaturePersistenceCommand }
  from './feature-persistence.js';
import { generateMemoryExtract } from './generate.js';
import { cloneSerializableDomain } from './serializable-domain.js';
import { applyPromptOverride, PROMPT_TASKS } from './prompt-config.js';
import { estimateTokens, MODULE_NAME, META_KEY, PROMPT_KEY_PROFILES,
  SCHEMA_VERSION } from './constants.js';
import { CHARACTER_MEMORY_POLICIES, getCharacterMemoryPolicy, getRelationshipHistoryPair, loadCharacterMemories, loadRelationshipHistory, saveRelationshipHistory, formatMemoriesForPrompt } from './longterm.js';
import { loadSessionMemories } from './session.js';
import { loadSceneHistory } from './scenes.js';
import { loadStateLedger } from './state-ledger.js';
import { loadCharacterEntityRegistry } from './graph-migration.js';
import { buildProfileFormatRepairPrompt, buildProfileGenerationPrompt, buildProfileRelationshipCorrectionPrompt } from './prompts.js';
import { parseProfileOutput } from './parsers.js';
import { smLog } from './logging.js';
import { invalidateUnifiedCache } from './unified-inject.js';
import { buildCanonicalRoster, canonicalizeNarrativeNames, deduplicateIdentityDecisions, formatCanonicalRosterForPrompt, getCanonicalRosterPeople, resolveCanonicalCharacterName } from './canonical-entities.js';
import { MACRO_NAMES, setMacroContent, isMacroActive } from './macros.js';
import { reportTierTrimStats } from './trim-stats.js';
import { isGeneratedRecordApproved, validateGeneratedRecord } from './record-validation.js';
import { validateCitationSemanticSupport } from './grounding.js';
import { extractBoundedFamilyCoreferenceCandidates } from './family-coreference-utils.js';
import {
  CANONICAL_RELATIONSHIP_ROLE_TOKENS,
  deriveTypedRolePersistenceState,
  extractExplicitNamedFamilyCandidates,
  normalizeProfileRoleDescriptorSeparation,
  mergeRelationshipPairEvidence,
  normalizeRelationshipDescriptors,
  relationshipTypeForProfileTarget,
  renderRelationshipMatrixLine,
} from './profile-role-utils.js';
import { isCanonicalProfileSelfTarget } from './profile-self-target-utils.js';
import { deriveProfileCoverageOutcome, describeProfileFormatCorrection } from './profile-recovery-utils.js';

export { CANONICAL_RELATIONSHIP_ROLE_TOKENS, normalizeProfileRoleDescriptorSeparation };

// Default staleness threshold: 30 minutes. Profiles generated within this
// window are considered current and will not be regenerated on chat load.
const DEFAULT_STALE_THRESHOLD_MS = 30 * 60 * 1000;
// ---- Storage ------------------------------------------------------------

/**
 * Returns stored profiles for the given character from chatMetadata, or null if none exist yet.
 * @param {string} characterName
 * @returns {{character_state: string, world_state: string, relationship_matrix: string, generated_at: number}|null}
 */
export function loadProfiles(characterName) {
  if (!characterName) return null;
  const context = getContext();
  const stored = context.chatMetadata?.[META_KEY]?.profiles?.[characterName] ?? null;
  return stored ? normalizeProfileRoleDescriptorSeparation(stored).profile : null;
}

/**
 * Persists profiles for the given character to chatMetadata.
 * @param {{character_state: string, world_state: string, relationship_matrix: string, generated_at: number}} profiles
 * @param {string} characterName
 */
async function saveProfiles(profiles, characterName) {
  if (!characterName) return;
  if ([CHARACTER_MEMORY_POLICIES.READ_ONLY, CHARACTER_MEMORY_POLICIES.DISABLED].includes(getCharacterMemoryPolicy(characterName))) return;
  const context = getContext();
  if (!context.chatMetadata) context.chatMetadata = {};
  if (!context.chatMetadata[META_KEY]) context.chatMetadata[META_KEY] = {};
  const metadata = context.chatMetadata[META_KEY];
  const staged = normalizeProfileRoleDescriptorSeparation(profiles).profile;
  const workflowId = metadata.active_catchup_run_id
    ?? context.chatId ?? context.groupId ?? `interactive-profile:${characterName}`;
  const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
    feature: 'profiles', operation: 'replace_profile', owner: characterName,
    records: [staged], source_provenance: { validation: 'grounded_profile_fields' } });
  await executeFeaturePersistence({ command,
    snapshot: () => cloneSerializableDomain({
      profile: metadata.profiles?.[characterName] ?? null,
      pending: metadata.profile_generation_pending?.[characterName] ?? null,
    }, { path: '$.feature_snapshot.profile', stage: 'feature_snapshot', operation_type: 'profile' }),
    apply: () => {
      metadata.profiles ??= {};
      metadata.profiles[characterName] = staged;
      if (metadata.profile_generation_pending) {
        delete metadata.profile_generation_pending[characterName];
      }
    },
    persist: () => saveChatMetadata(context),
    restore: (before) => {
      metadata.profiles ??= {};
      if (before.profile == null) delete metadata.profiles[characterName];
      else metadata.profiles[characterName] = before.profile;
      if (before.pending != null) {
        metadata.profile_generation_pending ??= {};
        metadata.profile_generation_pending[characterName] = before.pending;
      }
    }, receipt_container: metadata,
  });
}

/** Stores no generated facts—only an actionable, durable profile coverage state. */
async function saveProfileGenerationPending(characterName, reason) {
  const context = getContext();
  context.chatMetadata ??= {};
  context.chatMetadata[META_KEY] ??= { schema_version: SCHEMA_VERSION };
  context.chatMetadata[META_KEY].profile_generation_pending ??= {};
  context.chatMetadata[META_KEY].profile_generation_pending[characterName] = {
    schema_version: 1,
    status: 'pending_generation',
    reason,
    updated_at: Date.now(),
    contains_generated_profile_facts: false,
  };
  await saveChatMetadata(context);
  return context.chatMetadata[META_KEY].profile_generation_pending[characterName];
}

export async function reconcileProfileCanonicalNames(characterName, { roster = null, runtimeSnapshot = null } = {}) {
  const profiles = loadProfiles(characterName);
  if (!profiles) return false;
  // Final reconciliation owns the roster lifecycle.  Reusing its finalized
  // roster prevents profile text from lagging one pass behind registry and
  // redirect repairs that became available earlier in the same transaction.
  const canonicalRoster = roster ?? buildCanonicalRoster(getContext(), { runtimeSnapshot });
  const next = { ...profiles };
  const replacements = [];
  for (const field of ['character_state', 'world_state', 'relationship_matrix']) {
    const narrative = canonicalizeNarrativeNames(next[field], canonicalRoster);
    next[field] = narrative.text;
    replacements.push(...narrative.replacements);
  }
  const matrix = String(next.relationship_matrix ?? '').split('\n').map((line) => {
    const match = line.match(/^\s*([^(:]+?)(?:\s*\(([^)]+)\))?\s*:\s*(.+)$/);
    if (!match) return line;
    const result = resolveCanonicalCharacterName(match[1].trim(), canonicalRoster);
    return result.status === 'ambiguous' || !result.canonicalName ? line : `${result.canonicalName}${match[2] ? ` (${match[2]})` : ''}: ${match[3]}`;
  }).join('\n');
  next.relationship_matrix = matrix;
  const normalizedProfile = normalizeProfileRoleDescriptorSeparation(next);
  Object.assign(next, normalizedProfile.profile);
  if (next.character_state === profiles.character_state
    && next.world_state === profiles.world_state
    && next.relationship_matrix === profiles.relationship_matrix
    && JSON.stringify(next.relationship_matrix_structured ?? []) === JSON.stringify(profiles.relationship_matrix_structured ?? [])) return false;
  next.identity_replacements = deduplicateIdentityDecisions(replacements, 'profile');
  await saveProfiles(next, characterName);
  return true;
}

/** Rewrites references to a duplicate entity after it is merged into another. */
export async function remapProfileEntity(characterName, sourceName, targetName) {
  const profiles = loadProfiles(characterName);
  if (!profiles || !sourceName || sourceName.toLowerCase() === targetName.toLowerCase()) return false;
  const escaped = String(sourceName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\b${escaped}\\b`, 'gi');
  let changed = false;
  const next = { ...profiles };
  for (const key of ['character_state', 'world_state', 'relationship_matrix']) {
    if (typeof next[key] !== 'string') continue;
    const value = next[key].replace(pattern, targetName);
    if (value !== next[key]) { next[key] = value; changed = true; }
  }
  if (changed) await saveProfiles(next, characterName);
  return changed;
}

/**
 * Returns true if stored profiles for the given character are older than the configured
 * threshold or do not exist yet. Used to decide whether to regenerate on chat load.
 * @param {number} [thresholdMs] - Staleness threshold in milliseconds.
 * @param {string} [characterName]
 * @returns {boolean}
 */
export function areProfilesStale(thresholdMs = DEFAULT_STALE_THRESHOLD_MS, characterName) {
  const profiles = loadProfiles(characterName);
  if (!profiles) return true;
  return Date.now() - (profiles.generated_at ?? 0) > thresholdMs;
}

/** Drops only profile fields that have no lexical support in approved current memories. */
export function retainGroundedProfileFields(parsed, sourceMemories = []) {
  const profiles = { ...parsed };
  const sourceMessages = sourceMemories.map((memory) => ({ mes: memory?.content ?? '' }));
  const rejected = [];
  for (const field of ['character_state', 'world_state', 'relationship_matrix']) {
    const content = String(profiles[field] ?? '').trim();
    if (!content) continue;
    const support = validateCitationSemanticSupport({ content }, sourceMessages);
    if (support.checked && !support.supported) {
      profiles[field] = '';
      rejected.push(field);
    }
  }
  return { profiles, rejected };
}

/** Removes immediate-state lines contradicted by the newest scene or State Ledger evidence. */
export function omitStaleCurrentProfileLines(parsed, currentEvidence = '') {
  const profiles = { ...parsed };
  const evidenceWords = new Set((String(currentEvidence).toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((word) => word.length >= 4));
  if (!evidenceWords.size) return { profiles, dropped: [] };
  const currentLabels = /^(?:location|emotional posture|active fears|goals|threats|unresolved)\s*:/i;
  const dropped = [];
  for (const field of ['character_state', 'world_state']) {
    const lines = String(profiles[field] ?? '').split('\n');
    const kept = lines.filter((line) => {
      if (!currentLabels.test(line)) return true;
      const terms = (line.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((word) => word.length >= 4 && !/^(?:location|emotional|posture|active|fears|goals|threats|unresolved|identified)$/.test(word));
      if (!terms.length || terms.some((term) => evidenceWords.has(term))) return true;
      dropped.push({ field, line });
      return false;
    });
    profiles[field] = kept.join('\n').trim();
  }
  return { profiles, dropped };
}

/**
 * Keeps relationship-matrix entries only when the established history supports
 * both the pair and at least one exact current descriptor. A relationship pair
 * is not evidence for a stronger or different status.
 */
function rosterEntries(roster) {
  return getCanonicalRosterPeople(roster);
}

/** Deduplicate repeated observations without collapsing distinct sources. */
function deduplicateRelationshipEvidence(pairs = []) {
  const duplicatesBySourceClass = {};
  const duplicatesByPair = {};
  const seen = new Set();
  const unique = [];
  for (const pair of pairs) {
    const sourceIds = [...new Set(pair?.relationship_type_source_ids ?? [])].sort();
    const key = [pair?.subject, pair?.target, pair?.relationship_type ?? '', pair?.relationship_type_source ?? '', sourceIds.join(','), ...(pair?.source_message_indices ?? [])].join('|');
    if (seen.has(key)) {
      const sourceClass = pair?.relationship_type_source ?? 'unknown';
      const pairKey = `${pair?.subject ?? 'unknown'}→${pair?.target ?? 'unknown'}`;
      duplicatesBySourceClass[sourceClass] = (duplicatesBySourceClass[sourceClass] ?? 0) + 1;
      duplicatesByPair[pairKey] = (duplicatesByPair[pairKey] ?? 0) + 1;
      continue;
    }
    seen.add(key);
    unique.push(pair);
  }
  return {
    unique,
    diagnostics: {
      raw_observation_count: pairs.length,
      unique_observation_count: unique.length,
      duplicate_observations_suppressed: pairs.length - unique.length,
      duplicates_by_source_class: duplicatesBySourceClass,
      duplicates_by_pair: duplicatesByPair,
      distinct_supporting_source_count: new Set(unique.flatMap((pair) => pair.relationship_type_source_ids ?? []).filter(Boolean)).size,
    },
  };
}

export function extractCardRelationshipFacts(roster = []) {
  const statusPattern = 'husband|wife|ex-husband|ex-wife|partner|sister-in-law|brother-in-law|sibling-in-law|sibling|sister|brother|twin|mother|father|parent|daughter|son|friend|roommate';
  const resolve = (name) => resolveCanonicalCharacterName(name, roster);
  const normalizeCardRole = (relationshipType, subjectName) => {
    if (relationshipType.toLowerCase() !== 'twin') return relationshipType.toLowerCase();
    const subject = rosterEntries(roster).find((entry) => String(entry.canonicalName ?? '').toLowerCase() === String(subjectName ?? '').toLowerCase());
    const cardText = `${subject?.descriptionExcerpt ?? ''}\n${subject?.relationshipFactExcerpt ?? ''}`;
    // “Twin” establishes siblinghood. Convert it to the gendered sibling role
    // only when the same authoritative card explicitly identifies its owner
    // as female; otherwise retain the neutral, safe `sibling` role.
    return /\b(?:gender|sex)\s*:\s*female\b|\bfemale\b/i.test(cardText) ? 'sister' : 'sibling';
  };
  const facts = [];
  const addFact = (entry, subjectName, targetName, relationshipType) => {
    const subject = resolve(subjectName);
    const target = resolve(targetName);
    if (subject.status !== 'resolved' || target.status !== 'resolved' || subject.canonicalName === target.canonicalName) return;
    const isPersonaFact = entry?.source === 'user-persona' || entry?.source === 'historical-persona';
    facts.push({
      subject: subject.canonicalName.toLowerCase(),
      target: target.canonicalName.toLowerCase(),
      relationship_type: normalizeCardRole(relationshipType, subject.canonicalName),
      relationship_type_source: isPersonaFact ? 'persona_fact' : 'card_fact',
      relationship_type_confidence_class: 'authoritative',
      relationship_type_source_ids: [`${isPersonaFact ? 'persona' : 'card'}:${entry?.id ?? entry?.canonical_card_id ?? entry?.canonicalName ?? 'unknown'}`],
      relationship_type_direction: 'subject_to_target',
      descriptors: [],
    });
  };
  for (const entry of rosterEntries(roster)) {
    const description = String(entry?.relationshipFactExcerpt ?? entry?.descriptionExcerpt ?? '');
    for (const match of description.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)\\s+(?:is|was)\\s+(?:the\\s+)?(${statusPattern})\\s+of\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)`, 'gi'))) {
      addFact(entry, match[1], match[3], match[2]);
    }
      // Common card phrasing: "Alex Rivera, Morgan Lee's wife" or
      // "Alex Rivera is Morgan Lee's daughter". These are explicit
    // directional facts, not descriptive inference.
    for (const match of description.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)\\s*(?:,|is)\\s*([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)'s\\s+(${statusPattern})\\b`, 'gi'))) {
      addFact(entry, match[1], match[2], match[3]);
    }
    for (const match of description.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)'s\\s+(${statusPattern})\\s+is\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)`, 'gi'))) {
      addFact(entry, match[3], match[1], match[2]);
    }
    // Card descriptions commonly state the owner role without repeating the
    // owner's name, e.g. "Mother of Alex Rivera and Jamie Rivera."
    // The owner is an authoritative participant; the named target remains
    // explicit, so this is safe and does not use surname or pronoun inference.
    for (const match of description.matchAll(new RegExp(`(?:^|[.\\n;])\\s*(?:relationship(?:s)?\\s*:\\s*)?(?:the\\s+)?(${statusPattern})\\s+of\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)(?:\\s+(?:and|,)\\s*([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*))?`, 'gi'))) {
      addFact(entry, entry.canonicalName, match[2], match[1]);
      if (match[3]) addFact(entry, entry.canonicalName, match[3], match[1]);
    }
    // Card shorthand such as “Kyler Covington's twin.” is still an explicit
    // owner-relative fact. It is not a pronoun or surname inference.
    for (const match of description.matchAll(new RegExp(`(?:^|[.\\n;])\\s*([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)'s\\s+(${statusPattern})\\b`, 'gi'))) {
      addFact(entry, entry.canonicalName, match[1], match[2]);
    }
  }
  return facts;
}

/**
 * Persists only explicit, fully named raw-chat family facts as typed
 * Relationship History records. This is deliberately narrower than general
 * relationship extraction: it never uses surnames, pronouns, descriptors, or
 * scene summaries, and it does not override a higher-precedence existing
 * card, persona, or manual role.
 */
export function persistExplicitFamilyRelationshipFacts(history = {}, roster = [], rawChatMessages = []) {
  const precedence = { grounded_raw_chat_evidence: 1, grounded_source_evidence: 2, approved_relationship_history: 3, persona_fact: 4, card_fact: 5, manual: 6 };
  const result = { changed: false, persisted: [], rejected: [], family_coreference_trace: [] };
  // Spouse roles are directional labels for one symmetric, explicitly stated
  // relationship.  A source that says "Paul is Alissa's husband" also
  // directly supports "Alissa is Paul's wife"; keeping both records prevents
  // profile generation from depending on which person happened to be parsed
  // as the subject.  This deliberately does not infer a role from a name.
  const inverseSpouseRole = {
    husband: 'wife',
    wife: 'husband',
    'ex-husband': 'ex-wife',
    'ex-wife': 'ex-husband',
    partner: 'partner',
  };
  const addDirectionalSpouseInverse = (candidate) => {
    const relationshipType = String(candidate?.relationship_type ?? '').toLowerCase();
    const inverseType = inverseSpouseRole[relationshipType];
    if (!inverseType) return [candidate];
    return [candidate, {
      ...candidate,
      subject: candidate.target,
      target: candidate.subject,
      relationship_type: inverseType,
      relationship_type_direction: 'inverse_from_explicit_spouse_fact',
      inverse_of_explicit_spouse_fact: true,
    }];
  };
  const resolveParticipant = (name) => {
    const resolved = resolveCanonicalCharacterName(name, roster);
    if (resolved.status === 'resolved') return resolved;
    const explicit = String(name ?? '').trim();
    return /^[A-Z][\w'-]+(?:\s+[A-Z][\w'-]*)+$/.test(explicit)
      ? { status: 'explicit_named_chat_participant', canonicalName: explicit }
      : resolved;
  };
  // Card facts and explicitly named chat facts share one durable pipeline.
  // Previously the card parser fed profile validation only as transient
  // evidence, so a correct twin fact disappeared before save/reload.
  const candidates = [
    ...extractCardRelationshipFacts(roster).map((fact) => ({
      ...fact,
      source_class: fact.relationship_type_source,
      source_index: null,
      source_ids: fact.relationship_type_source_ids ?? [],
    })),
    ...extractExplicitNamedFamilyCandidates(rawChatMessages).map((fact) => ({
      ...fact,
      source_class: 'grounded_raw_chat_evidence',
      source_ids: [`chat-message:${fact.source_index}`],
    })),
    ...extractBoundedFamilyCoreferenceCandidates(rawChatMessages)
      .filter((fact) => fact.evidence_strength === 'direct')
      .map((fact) => ({
        ...fact,
        source_class: 'grounded_raw_chat_evidence',
        source_index: fact.source_message_indices[0],
        source_ids: fact.source_message_indices.map((messageIndex) => `chat-message:${messageIndex}`),
        creation_stage: 'bounded_family_coreference',
      })),
  ].flatMap(addDirectionalSpouseInverse);
  for (const candidate of candidates) {
    const subject = resolveParticipant(candidate.subject);
    const target = resolveParticipant(candidate.target);
    if (!['resolved', 'explicit_named_chat_participant'].includes(subject.status)
      || !['resolved', 'explicit_named_chat_participant'].includes(target.status)
      || subject.canonicalName === target.canonicalName) {
      result.rejected.push({ ...candidate, reason: 'participant_not_uniquely_resolved' });
      continue;
    }
    const pair = getRelationshipHistoryPair(subject.canonicalName, target.canonicalName, roster);
    const existing = history[pair.key] ?? {};
    const existingType = String(existing.relationship_type ?? existing.canonical_relationship_type ?? '').trim().toLowerCase() || null;
    const existingSource = existing.relationship_type_source ?? 'approved_relationship_history';
    const candidateSource = candidate.source_class ?? 'grounded_raw_chat_evidence';
    const upgradesGenericParent = existingType === 'parent' && ['mother', 'father'].includes(candidate.relationship_type);
    const wouldDowngradeGenderedParent = ['mother', 'father'].includes(existingType) && candidate.relationship_type === 'parent';
    if (existingType && existingType !== candidate.relationship_type
      && !upgradesGenericParent && !wouldDowngradeGenderedParent
      && (precedence[existingSource] ?? 3) > (precedence[candidateSource] ?? 1)) {
      result.rejected.push({ ...candidate, reason: 'higher_precedence_role_exists', existing_relationship_type: existingType });
      continue;
    }
    if (existingType && existingType !== candidate.relationship_type
      && !upgradesGenericParent && !wouldDowngradeGenderedParent) {
      result.rejected.push({ ...candidate, reason: 'conflicting_family_role', existing_relationship_type: existingType });
      continue;
    }
    const selectedType = upgradesGenericParent ? candidate.relationship_type : existingType ?? candidate.relationship_type;
    const next = {
      ...existing,
      subject_name: pair.subject.displayName,
      target_name: pair.target.displayName,
      subject_canonical_card_id: pair.subject.cardId,
      target_canonical_card_id: pair.target.cardId,
      subject_canonical_persona_id: pair.subject.personaId,
      target_canonical_persona_id: pair.target.personaId,
      relationship_type: selectedType,
      relationship_type_source: upgradesGenericParent || !existingType ? candidateSource : existingSource,
      relationship_type_confidence_class: upgradesGenericParent || !existingType
        ? (candidateSource === 'card_fact' || candidateSource === 'persona_fact' ? 'authoritative' : 'grounded')
        : (existing.relationship_type_confidence_class ?? 'grounded'),
      relationship_type_source_ids: [...new Set([...(existing.relationship_type_source_ids ?? []), ...(candidate.source_ids ?? [])])],
      relationship_type_direction: 'subject_to_target',
      supporting_source_indices: [...new Set([...(existing.supporting_source_indices ?? []), candidate.source_index].filter(Number.isInteger))].sort((a, b) => a - b),
      latest_update_indices: Number.isInteger(candidate.source_index) ? [candidate.source_index] : (existing.latest_update_indices ?? []),
      creation_stage: existing.creation_stage ?? (candidateSource === 'card_fact' || candidateSource === 'persona_fact' ? 'explicit_card_family_fact' : 'explicit_named_family_fact'),
      validation_state: existing.validation_state ?? 'validated',
      persistence_revision: Math.max(1, Number(existing.persistence_revision ?? 1)),
      approval_status: existing.approval_status ?? 'grounded',
      updatedAt: Date.now(),
    };
    const changed = JSON.stringify(existing) !== JSON.stringify(next);
    if (changed) {
      next.persistence_revision = Number(existing.persistence_revision ?? 0) + 1;
      history[pair.key] = next;
      result.changed = true;
    }
    const trace = {
      source_message_indices: candidate.source_message_indices ?? [candidate.source_index].filter(Number.isInteger),
      evidence_window_size: candidate.evidence_window_size ?? 1,
      evidence_pattern: candidate.evidence_pattern ?? 'named_direct_statement',
      speaker_resolved: Boolean(candidate.speaker_resolved),
      addressee_resolved: Boolean(candidate.addressee_resolved),
      possessor_resolved: Boolean(candidate.possessor_resolved),
      named_candidates: [pair.subject.displayName, pair.target.displayName],
      candidate_count: 2,
      participant_set_stable: true,
      scene_boundary_crossed: false,
      ambiguity_detected: false,
      evidence_strength: candidate.evidence_strength ?? 'direct',
      corroborating_observation_count: 1,
      promoted_to_typed_role: changed || Boolean(existingType),
      rejection_reason: null,
    };
    result.family_coreference_trace.push(trace);
    result.persisted.push({ subject: pair.subject.displayName, target: pair.target.displayName, relationship_type: next.relationship_type, source_class: candidateSource, source_message_index: candidate.source_index, persisted: changed, family_coreference_trace: trace });
  }
  return result;
}

function extractGroundedRelationshipFacts(records = [], roster = []) {
  const statusPattern = 'husband|wife|ex-husband|ex-wife|partner|sister-in-law|brother-in-law|sibling-in-law|sibling|sister|brother|mother|father|parent|daughter|son|friend|roommate';
  const resolve = (name) => resolveCanonicalCharacterName(name, roster);
  const resolveExplicitParticipant = (name) => {
    const resolved = resolve(name);
    if (resolved.status === 'resolved') return resolved;
    const explicit = String(name ?? '').trim();
    return /^[A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)+$/.test(explicit)
      ? { status: 'explicit_grounded_participant', canonicalName: explicit }
      : resolved;
  };
  const facts = [];
  const addFact = (record, subjectName, targetName, relationshipType) => {
    const subject = resolveExplicitParticipant(subjectName);
    const target = resolveExplicitParticipant(targetName);
    if (!['resolved', 'explicit_grounded_participant'].includes(subject.status)
      || !['resolved', 'explicit_grounded_participant'].includes(target.status)
      || subject.canonicalName === target.canonicalName) return;
    // A grounded memory record can be traced back to its stored evidence.
    // Do not resolve pronouns here: relationship types are durable facts and
    // must have two explicitly named, unambiguous participants.
    const sourceIds = [
      ...(Array.isArray(record?.source_message_ids) ? record.source_message_ids : []),
      ...(Array.isArray(record?.source_memory_ids) ? record.source_memory_ids : []),
      record?.source_message_id,
      record?.source_memory_id,
      record?.id,
    ].filter(Boolean).map(String);
    facts.push({
      subject: subject.canonicalName.toLowerCase(),
      target: target.canonicalName.toLowerCase(),
      relationship_type: relationshipType.toLowerCase(),
      relationship_type_source: 'grounded_source_evidence',
      relationship_type_confidence_class: 'grounded',
      relationship_type_source_ids: [...new Set(sourceIds)],
      descriptors: [relationshipType.toLowerCase()],
    });
  };
  for (const record of records) {
    const text = String(record?.content ?? record?.summary ?? '');
    for (const match of text.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)\\s+(?:is|was)\\s+(?:the\\s+)?(${statusPattern})\\s+of\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)`, 'gi'))) {
      addFact(record, match[1], match[3], match[2]);
    }
    // Direct possessive forms are equally explicit when both names appear:
    // "Kyler is Taylor's sister" and "Taylor's sister is Kyler". These
    // occur naturally in grounded extraction output from ordinary dialogue.
    for (const match of text.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)\\s+(?:is|was)\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)'s\\s+(${statusPattern})\\b`, 'gi'))) {
      addFact(record, match[1], match[2], match[3]);
    }
    for (const match of text.matchAll(new RegExp(`\\b([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)'s\\s+(${statusPattern})\\s+(?:is|was)\\s+([A-Z][\\w'-]*(?:\\s+[A-Z][\\w'-]*)*)`, 'gi'))) {
      addFact(record, match[3], match[1], match[2]);
    }
  }
  return facts;
}

/**
 * Finds the nearest explicitly named roster people before a contextual
 * reference. This is intentionally lexical and local: no model output or
 * long-range pronoun inference is allowed to create a durable relationship.
 */
function nearestNamedRosterPeople(text, beforeIndex, roster = [], limit = 320) {
  const windowStart = Math.max(0, beforeIndex - limit);
  const window = String(text ?? '').slice(windowStart, beforeIndex);
  const mentions = [];
  for (const entry of rosterEntries(roster)) {
    const references = [...new Set([entry.canonicalName, ...(entry.aliases ?? [])].map((value) => String(value ?? '').trim()).filter(Boolean))];
    let nearest = -1;
    for (const reference of references) {
      const matcher = new RegExp(`(^|[^a-z])${escapeRegExp(reference)}(?=$|[^a-z])`, 'ig');
      let match;
      while ((match = matcher.exec(window))) nearest = Math.max(nearest, match.index + match[1].length);
    }
    if (nearest >= 0) mentions.push({ entry, index: windowStart + nearest });
  }
  return mentions.sort((left, right) => right.index - left.index);
}

/**
 * Extracts a small class of explicit contextual facts from the live chat.
 * "You are her husband" is accepted only when "you" is the active persona
 * and the nearest preceding named roster person supplies an unambiguous
 * antecedent.  This keeps direct source evidence available even if memory
 * extraction rewrites the original dialogue without speaker metadata.
 */
function extractRawChatRelationshipFacts(messages = [], roster = []) {
  // This speaker-relative form has an explicit subject (the active persona),
  // but its possessive target can still be ambiguous in a group transcript.
  // Limit it to spouse/partner roles; family roles require named evidence.
  const speakerRelativeSpousePattern = 'husband|wife|ex-husband|ex-wife|partner';
  const persona = rosterEntries(roster).find((entry) => entry.source === 'user-persona');
  if (!persona) return [];
  const resolve = (name) => resolveCanonicalCharacterName(name, roster);
  const resolveExplicitParticipant = (name) => {
    const resolved = resolve(name);
    if (resolved.status === 'resolved') return resolved;
    // A direct, full proper name in the chat can be relationship evidence even
    // when the person has no active character card. This does not create an
    // alias or merge an identity; it merely preserves the explicitly named
    // relationship target in this profile projection.
    const explicit = String(name ?? '').trim();
    return /^[A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)+$/.test(explicit)
      ? { status: 'explicit_named_chat_participant', canonicalName: explicit }
      : resolved;
  };
  const facts = [];
  const addFact = (subjectName, targetName, relationshipType, sourceIndex) => {
    const subject = resolveExplicitParticipant(subjectName);
    const target = resolveExplicitParticipant(targetName);
    if (!['resolved', 'explicit_named_chat_participant'].includes(subject.status)
      || !['resolved', 'explicit_named_chat_participant'].includes(target.status)
      || subject.canonicalName === target.canonicalName) return;
    facts.push({
      subject: subject.canonicalName.toLowerCase(),
      target: target.canonicalName.toLowerCase(),
      relationship_type: relationshipType.toLowerCase(),
      relationship_type_source: 'grounded_raw_chat_evidence',
      relationship_type_confidence_class: 'grounded',
      relationship_type_source_ids: [`chat-message:${sourceIndex}`],
      descriptors: [relationshipType.toLowerCase()],
    });
  };
  for (const candidate of extractExplicitNamedFamilyCandidates(messages)) {
    addFact(candidate.subject, candidate.target, candidate.relationship_type, candidate.source_index);
  }
  for (const candidate of extractBoundedFamilyCoreferenceCandidates(messages)) {
    if (candidate.evidence_strength !== 'direct') continue;
    addFact(candidate.subject, candidate.target, candidate.relationship_type, candidate.source_message_indices?.[0]);
  }
  for (const [arrayIndex, message] of (messages ?? []).entries()) {
    if (message?.is_system) continue;
    const text = String(message?.mes ?? '');
    if (!text.trim()) continue;
    const sourceIndex = Number.isInteger(message?.__sme_original_index) ? message.__sme_original_index : arrayIndex;
    // Speaker-relative spouse wording: resolve "you" only to the
    // active persona, then resolve her/his to the nearest earlier named card.
    for (const match of text.matchAll(new RegExp(`\\b(?:you\\s+are|you're|you've\\s+been)\\s+(?:her|his)\\s+(${speakerRelativeSpousePattern})\\b`, 'ig'))) {
      const target = nearestNamedRosterPeople(text, match.index, roster)
        .find((candidate) => candidate.entry.canonicalName !== persona.canonicalName)?.entry;
      if (target) addFact(persona.canonicalName, target.canonicalName, match[1], sourceIndex);
    }
    // Named family statements are safe when every participant is named in the
    // same bounded message. Do not generalize this to pronouns, surnames, or
    // scene summaries: those remain intentionally non-authoritative.
    // Explicit fully named statements were parsed above. Contextual forms
    // below remain tightly bounded to this individual message.
    // A tightly bounded dialogue form used by imported group chats: a single
    // message introduces exactly two explicit names as a pair, then explicitly
    // addresses them as Mom and Dad while naming the child speaker. The order
    // is anchored by the named introduction ("Morgan and Casey ..."); no
    // pronoun resolution, surname matching, or cross-message carry-over is
    // allowed. This preserves an explicit raw-chat fact when the parents are
    // not represented by active character cards.
    const parentPair = text.match(/\b([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\s+and\s+([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\s+(?:were|are|stood|arrived|entered)\b/i);
    const namedMom = text.match(/["\u201C](?:Mom|Mother)[,!]?[\u201D"]\s*,?\s*([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\s+(?:said|asked|called|replied)/i);
    const namedDad = text.match(/["\u201C](?:Dad|Father)[,.!]?[\u201D"]\s*,?\s*(?:we\s+)?(?:weren't|were|are|said|asked|replied)/i);
    if (parentPair && namedMom && namedDad) {
      // Never complete one parent's name from the other's surname. A unique
      // roster alias may resolve a first name, but married or family names are
      // not evidence of identity or relationship by themselves.
      const namedMother = parentPair[1];
      addFact(namedMother, namedMom[1], 'mother', sourceIndex);
      addFact(parentPair[2], namedMom[1], 'father', sourceIndex);
      // A named subject plus a same-message possessive kinship term has an
      // explicit local antecedent here: the previously introduced parent
      // pair. This is deliberately not a general cross-message pronoun rule.
      for (const match of text.matchAll(/\b([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\b[^.!?]{0,180}\b(?:her|his)\s+(mother|father)\b/gi)) {
        const relation = match[2].toLowerCase();
        addFact(relation === 'mother' ? namedMother : parentPair[2], match[1], relation, sourceIndex);
      }
    }
    // Likewise, a named person referring to "her/his sister" or brother is
    // accepted only when another named roster person appears earlier in that
    // same message. The nearest explicit name supplies the antecedent; no
    // global pronoun memory or surname heuristic is involved.
    for (const match of text.matchAll(/\b([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\b[^.!?]{0,180}\b(?:her|his)\s+(sister|brother|sibling)\b/gi)) {
      const subject = resolveExplicitParticipant(match[1]);
      if (!['resolved', 'explicit_named_chat_participant'].includes(subject.status)) continue;
      const antecedent = nearestNamedRosterPeople(text, match.index, roster, 240)
        .find((candidate) => candidate.entry.canonicalName !== subject.canonicalName)?.entry;
      if (antecedent) addFact(subject.canonicalName, antecedent.canonicalName, match[2], sourceIndex);
    }
    for (const match of text.matchAll(/\b([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)\b[^.!?]{0,180}\b(?:her|his)\s+(mother|father)\b/gi)) {
      const subject = resolveExplicitParticipant(match[1]);
      if (!['resolved', 'explicit_named_chat_participant'].includes(subject.status)) continue;
      const antecedent = nearestNamedRosterPeople(text, match.index, roster, 240)
        .find((candidate) => candidate.entry.canonicalName !== subject.canonicalName)?.entry;
      if (antecedent) addFact(antecedent.canonicalName, subject.canonicalName, match[2], sourceIndex);
    }
    // Do not turn *ungrounded* possessive family pronouns (for example "her
    // sister") into durable facts. The two bounded forms above require a
    // named subject and a same-message, explicit named antecedent; anything
    // else can be clear to a reader yet still be ambiguous in a group
    // transcript, especially across differing married surnames. Explicit
    // named family statements are handled separately by the named
    // grounded/card parsers above.
  }
  return facts;
}

export function retainKnownProfileRelationships(parsed, characterName, relationshipHistory = {}, roster = [], groundedRecords = [], rawChatMessages = []) {
  const profiles = { ...parsed };
  const historyPairs = Object.values(relationshipHistory ?? {})
    .map((state) => ({
      subject: String(state?.subject_name ?? '').toLowerCase(),
      target: String(state?.target_name ?? '').toLowerCase(),
      relationship_type: String(state?.relationship_type ?? state?.canonical_relationship_type ?? '').trim().toLowerCase() || null,
      relationship_type_source: state?.relationship_type_source ?? 'approved_relationship_history',
      relationship_type_source_ids: state?.relationship_type_source_ids ?? [],
      source_message_indices: state?.supporting_source_indices ?? [],
      relationship_type_confidence_class: state?.relationship_type ? 'authoritative' : null,
      descriptors: (state?.descriptors ?? []).map((descriptor) => String(typeof descriptor === 'string' ? descriptor : descriptor?.word ?? '').trim().toLowerCase()).filter(Boolean),
    }))
    .filter((pair) => pair.subject && pair.target && (pair.descriptors.length || pair.relationship_type));
  const cardPairs = extractCardRelationshipFacts(roster);
  const groundedPairs = extractGroundedRelationshipFacts(groundedRecords, roster);
  const rawChatPairs = extractRawChatRelationshipFacts(rawChatMessages, roster);
  const boundedCoreferenceFacts = extractBoundedFamilyCoreferenceCandidates(rawChatMessages);
  // Keep the diagnostic compact and privacy-safe: counts and source classes
  // explain why a role may be accepted without exporting card text, memory
  // text, or raw chat.  This also makes an absence of usable evidence
  // distinguishable from a parser/model omission.
  const relationship_evidence_coverage = {
    card_fact_pairs: cardPairs.filter((pair) => pair.relationship_type_source === 'card_fact').length,
    persona_fact_pairs: cardPairs.filter((pair) => pair.relationship_type_source === 'persona_fact').length,
    approved_history_pairs: historyPairs.length,
    grounded_memory_pairs: groundedPairs.length,
    bounded_raw_chat_pairs: rawChatPairs.length,
    total_pairs: cardPairs.length + historyPairs.length + groundedPairs.length + rawChatPairs.length,
    source_precedence: ['card_fact', 'persona_fact', 'approved_relationship_history', 'grounded_source_evidence', 'grounded_raw_chat_evidence'],
  };
  const relationship_history_counts = {
    descriptor_only_records: historyPairs.filter((pair) => !pair.relationship_type && pair.descriptors.length > 0).length,
    typed_role_only_records: historyPairs.filter((pair) => pair.relationship_type && pair.descriptors.length === 0).length,
    typed_role_with_descriptor_records: historyPairs.filter((pair) => pair.relationship_type && pair.descriptors.length > 0).length,
    invalid_or_empty_records: Object.values(relationshipHistory ?? {}).length - historyPairs.length,
    by_pair: Object.fromEntries(historyPairs.map((pair) => {
      const key = `${pair.subject}|${pair.target}`;
      const kind = !pair.relationship_type ? 'descriptor_only' : pair.descriptors.length ? 'typed_role_with_descriptors' : 'typed_role_only';
      return [key, { record_kind: kind, descriptor_count: pair.descriptors.length, typed_role_present: Boolean(pair.relationship_type) }];
    })),
  };
  if (!historyPairs.length && !cardPairs.length && !groundedPairs.length && !rawChatPairs.length) {
    const lines = String(profiles.relationship_matrix ?? '').split('\n').filter(Boolean);
    const descriptor_terminal_outcomes = lines.flatMap((line) => String(line).split(':').slice(1).join(':').split(',').map((value) => value.trim()).filter(Boolean).map((descriptor) => ({
      relationship_target: String(line).split(':')[0]?.trim().toLowerCase() || null,
      generated_descriptor: descriptor, normalized_descriptor: null, authoritative_descriptors: [], disposition: 'rejected_unsupported',
      reason_code: 'no_authoritative_relationship_evidence', normalization_rule: null,
    })));
    const field_terminal_outcomes = lines.map((line) => ({
      relationship_target: String(line).split(':')[0]?.trim().toLowerCase() || null,
      canonical_relationship_type: null,
      generated_descriptors: String(line).split(':').slice(1).join(':').split(',').map((value) => value.trim()).filter(Boolean),
      accepted_descriptors: [], rejected_descriptors: [], preserved_authoritative_descriptors: [], final_saved_descriptors: [],
      field_terminal_outcome: 'dropped_no_supported_descriptors',
    }));
    return { profiles: { ...profiles, relationship_matrix: '' }, rejected: lines, rejection_details: [], descriptor_traces: descriptor_terminal_outcomes, descriptor_terminal_outcomes, field_terminal_outcomes, relationship_evidence_coverage, relationship_history_counts };
  }
  const self = String(characterName ?? '').toLowerCase();
  const rejected = [];
  let normalized = 0;
  let invalidLabel = 0;
  const rejectionDetails = [];
  const descriptorTraces = [];
  const descriptorTerminalOutcomes = [];
  const fieldTerminalOutcomes = [];
  let rejectedPlaceholder = 0;
  const unsupportedReason = (token) => {
    if (/\b(?:and|but|because|with|while)\b/i.test(token)) return 'unsupported_compound_value';
    if (/\s/.test(token.trim())) return 'extra_prose';
    return 'semantic_unsupported_value';
  };
  profiles.relationship_matrix = String(profiles.relationship_matrix ?? '').split('\n').map((line) => {
    const match = line.match(/^\s*([^(:]+?)(?:\s*\([^)]+\))?\s*:\s*(.+)$/);
    if (!match) return line;
    const entity = match[1].trim().toLowerCase();
    // A profile cannot meaningfully carry a relationship entry to itself.
    // Drop this model formatting artifact before it can create a misleading
    // unresolved trace or quality warning.
    const resolvedEntity = resolveCanonicalCharacterName(match[1].trim(), roster);
    const ownerResolution = resolveCanonicalCharacterName(characterName, roster);
    if (isCanonicalProfileSelfTarget({
      ownerCanonicalId: ownerResolution.canonicalId ?? self,
      ownerCanonicalName: ownerResolution.canonicalName ?? characterName,
      targetLabel: match[1].trim(),
      targetResolution: resolvedEntity,
    })) {
      rejected.push(line);
      rejectionDetails.push({
        owner_canonical_id: ownerResolution.canonicalId ?? self,
        target_canonical_id: resolvedEntity.canonicalId ?? self,
        normalized_target_label: entity,
        rejection_stage: 'profile_relationship_validation',
        reason: 'self_relationship_target',
        terminal_outcome: 'rejected_self_relationship_target',
        persisted: false,
        included_in_family_aggregates: false,
      });
      return '';
    }
    // Accept the complete valid confidence range, including 1.0. Leaving a
    // trailing annotation turns an otherwise exact descriptor (for example
    // "open [confidence: 1.0]") into a false mismatch.
    const rawStatus = match[2]
      .replace(/\[confidence:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\]/ig, '')
      .replace(/\s*;\s*confidence:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)(?=\s*(?:,|$))/ig, '')
      .trim();
    const status = rawStatus.toLowerCase();
    const cardPair = cardPairs.find((candidate) => (candidate.subject === self && candidate.target === entity) || (candidate.target === self && candidate.subject === entity));
    const historyPair = historyPairs.find((candidate) => (candidate.subject === self && candidate.target === entity) || (candidate.target === self && candidate.subject === entity));
    const groundedPair = groundedPairs.find((candidate) => (candidate.subject === self && candidate.target === entity) || (candidate.target === self && candidate.subject === entity));
    const rawChatPair = rawChatPairs.find((candidate) => (candidate.subject === self && candidate.target === entity) || (candidate.target === self && candidate.subject === entity));
    // Source precedence is intentional: direct card facts, approved typed
    // history, grounded memory, then bounded raw-chat facts. Descriptor-only
    // values never provide a relationship role.
    const pair = mergeRelationshipPairEvidence(cardPair, historyPair, groundedPair, rawChatPair);
    const profileRelationshipType = relationshipTypeForProfileTarget(pair, self, entity);
    if (/^\s*(?:character|person|npc|user|persona|entity|unknown relationship)\b/i.test(status)) {
      rejected.push(line);
      const outcome = { relationship_target: entity, generated_descriptor: status, normalized_descriptor: null, authoritative_descriptors: pair?.descriptors ?? [], disposition: 'rejected_malformed', reason_code: 'invalid_relationship_label', normalization_rule: null };
      descriptorTraces.push(outcome);
      descriptorTerminalOutcomes.push(outcome);
      fieldTerminalOutcomes.push({ relationship_target: entity, canonical_relationship_type: profileRelationshipType, generated_descriptors: [status], accepted_descriptors: [], rejected_descriptors: [status], preserved_authoritative_descriptors: pair?.descriptors ?? [], final_saved_descriptors: [], field_terminal_outcome: 'dropped_no_supported_descriptors' });
      rejectionDetails.push({ section: 'relationship_matrix', field_path: entity, generated_value: status, authoritative_value: pair?.descriptors ?? [], disposition: 'dropped_invalid_label', reason_code: 'invalid_relationship_label' });
      invalidLabel++;
      return '';
    }
    // A deliberately small, one-way synonym table handles common local-model
    // wording without permitting fuzzy semantic approval. Every replacement
    // must still be present in the authoritative pair vocabulary.
    const descriptorSynonyms = { appreciative: 'grateful', trusting: 'open', caring: 'affectionate', reassuring: 'supportive' };
    let serializedDescriptorValues = null;
    if (/^\s*\[.*\]\s*$/.test(rawStatus)) {
      try {
        const candidate = JSON.parse(rawStatus);
        if (Array.isArray(candidate) && candidate.every((value) => typeof value === 'string')) serializedDescriptorValues = candidate;
      } catch { /* Classified as serialization/prose rejection below. */ }
    }
    const descriptorSerializationError = /^\s*\[/.test(rawStatus) && serializedDescriptorValues === null;
    const descriptorTokens = (serializedDescriptorValues ?? status.split(',')).map((value) => String(value).toLowerCase()
      // Local models often attach a confidence score to only the final
      // comma-separated descriptor. Normalize per token so the annotation
      // cannot survive a whole-line formatting variation.
      .replace(/\s*;\s*confidence\s*:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\s*$/ig, '')
      .replace(/\s*\[confidence\s*:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\]\s*$/ig, '')
      .trim()).filter(Boolean);
    const rawDescriptorTokens = (serializedDescriptorValues ?? rawStatus.split(',')).map((value) => String(value)
      .replace(/\s*;\s*confidence\s*:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\s*$/ig, '')
      .replace(/\s*\[confidence\s*:\s*(?:0(?:\.\d+)?|1(?:\.0+)?)\]\s*$/ig, '')
      .trim()).filter(Boolean);
    const placeholderDescriptors = new Set(['unknown', 'none', 'n/a', 'not specified', 'unsure', 'unclear']);
    // Exact authoritative vocabulary always wins. A synonym is only a fallback
    // for a token that is not already an approved descriptor (for example,
    // authoritative "trusting" must never be rewritten to "open").
    const normalizedTokens = descriptorTokens.map((token) => pair?.descriptors.includes(token) ? token : (descriptorSynonyms[token] ?? token));
    if (pair && descriptorTokens.length) {
      // Validate each generated descriptor independently. A mixed line such as
      // "wary, appreciative" must not discard the grounded "appreciative"
      // part merely because "wary" lacks support; likewise it must never let
      // an unsupported descriptor through simply because one sibling is valid.
      const accepted = [];
      const rejectedDescriptors = [];
      descriptorTokens.forEach((token, index) => {
        const canonical = normalizedTokens[index];
        if (pair.descriptors.includes(canonical)) {
          if (!accepted.includes(canonical)) accepted.push(canonical);
          const caseOrSpacingNormalized = canonical === token && rawDescriptorTokens[index] !== token;
          const outcome = { relationship_target: entity, generated_descriptor: rawDescriptorTokens[index] ?? token, normalized_descriptor: canonical !== (rawDescriptorTokens[index] ?? token) ? canonical : null, authoritative_descriptors: pair.descriptors, disposition: canonical !== token ? 'accepted_normalized_synonym' : caseOrSpacingNormalized ? 'accepted_normalized_case_spacing' : 'accepted_exact', reason_code: canonical !== token ? 'controlled_descriptor_synonym' : caseOrSpacingNormalized ? 'case_spacing_normalization' : 'authoritative_exact_match', normalization_rule: canonical !== token ? 'controlled_descriptor_synonym' : caseOrSpacingNormalized ? 'case_spacing_normalization' : null };
          descriptorTraces.push(outcome);
          descriptorTerminalOutcomes.push(outcome);
          if (canonical !== token || caseOrSpacingNormalized) {
            normalized++;
            rejectionDetails.push({ section: 'relationship_matrix', field_path: entity, generated_value: rawDescriptorTokens[index] ?? token, normalized_descriptor: canonical, normalization_rule: canonical !== token ? 'controlled_descriptor_synonym' : 'case_spacing_normalization', authoritative_descriptors: pair.descriptors, disposition: canonical !== token ? 'accepted_normalized_synonym' : 'accepted_normalized_case_spacing', reason_code: canonical !== token ? 'controlled_descriptor_synonym' : 'case_spacing_normalization' });
          }
          return;
        }
        const placeholder = placeholderDescriptors.has(token);
        const rejectionCategory = descriptorSerializationError ? 'serialization_error' : unsupportedReason(token);
        const outcome = { relationship_target: entity, generated_descriptor: token, normalized_descriptor: null, authoritative_descriptors: pair.descriptors, disposition: placeholder ? 'rejected_placeholder' : 'rejected_unsupported', reason_code: placeholder ? 'placeholder_relationship_descriptor' : rejectionCategory, rejection_category: placeholder ? 'semantic_unsupported_value' : rejectionCategory, normalization_rule: null };
        descriptorTraces.push(outcome);
        descriptorTerminalOutcomes.push(outcome);
        rejectedDescriptors.push(token);
        if (placeholder) rejectedPlaceholder++;
      });
      if (accepted.length) {
        // Profiles are a guarded projection, not a relationship-history
        // editor. Preserve the complete authoritative set and merely record
        // which model-proposed descriptors were accepted or rejected.
        // A descriptor such as "sister" emitted by the relationship model is
        // not a canonical family type by itself. Only a typed card, grounded
        // source, or explicitly typed approved record may establish that role.
        fieldTerminalOutcomes.push({ relationship_target: entity, canonical_relationship_type: profileRelationshipType, generated_descriptors: descriptorTokens, accepted_descriptors: accepted, rejected_descriptors: rejectedDescriptors, preserved_authoritative_descriptors: pair.descriptors, final_saved_descriptors: pair.descriptors, field_terminal_outcome: rejectedDescriptors.length ? 'saved_with_partial_descriptors' : 'saved_with_all_descriptors' });
        return `${match[1].trim()}: ${pair.descriptors.join(', ')}`;
      }
      fieldTerminalOutcomes.push({ relationship_target: entity, canonical_relationship_type: profileRelationshipType, generated_descriptors: descriptorTokens, accepted_descriptors: [], rejected_descriptors: rejectedDescriptors, preserved_authoritative_descriptors: pair.descriptors, final_saved_descriptors: [], field_terminal_outcome: 'dropped_no_supported_descriptors' });
      rejected.push(line);
      return '';
    }
    // “Partner” is weaker than an established spouse status. Normalize the
    // generated synonym only when the canonical relationship evidence gives a
    // precise current descriptor; never infer a stronger relationship.
    const precise = ['husband', 'wife', 'ex-husband', 'ex-wife'].includes(pair?.relationship_type)
      ? pair.relationship_type
      : null;
    if (precise && /\b(?:partner|family|character|person)\b/i.test(status)) {
      normalized++;
      const outcome = { relationship_target: entity, generated_descriptor: status, normalized_descriptor: precise, authoritative_descriptors: pair.descriptors, disposition: 'accepted_normalized_synonym', reason_code: 'controlled_relationship_type_synonym', normalization_rule: 'controlled_relationship_type_synonym' };
      descriptorTraces.push(outcome);
      descriptorTerminalOutcomes.push(outcome);
      fieldTerminalOutcomes.push({ relationship_target: entity, canonical_relationship_type: profileRelationshipType ?? precise, generated_descriptors: [status], accepted_descriptors: [precise], rejected_descriptors: [], preserved_authoritative_descriptors: pair.descriptors, final_saved_descriptors: pair.descriptors, field_terminal_outcome: 'saved_with_all_descriptors' });
      return line.replace(/\b(?:partner|family|character|person)\b/i, precise);
    }
    rejected.push(line);
    for (const token of descriptorTokens) {
      const placeholder = placeholderDescriptors.has(token);
      // A descriptor that merely lacks support is not a conflict.  Reserve
      // conflict outcomes for an explicit contradiction with authoritative
      // evidence, so diagnostics do not overstate ordinary parser rejection.
      const rejectionCategory = descriptorSerializationError ? 'serialization_error' : unsupportedReason(token);
      const outcome = { relationship_target: entity, generated_descriptor: token, normalized_descriptor: null, authoritative_descriptors: pair?.descriptors ?? [], disposition: placeholder ? 'rejected_placeholder' : 'rejected_unsupported', reason_code: placeholder ? 'placeholder_relationship_descriptor' : (pair ? rejectionCategory : 'no_authoritative_relationship_pair'), rejection_category: placeholder ? 'semantic_unsupported_value' : (pair ? rejectionCategory : 'semantic_unsupported_value'), normalization_rule: null };
      descriptorTraces.push(outcome);
      descriptorTerminalOutcomes.push(outcome);
      if (placeholder) rejectedPlaceholder++;
    }
    fieldTerminalOutcomes.push({ relationship_target: entity, canonical_relationship_type: profileRelationshipType, generated_descriptors: descriptorTokens, accepted_descriptors: [], rejected_descriptors: descriptorTokens, preserved_authoritative_descriptors: pair?.descriptors ?? [], final_saved_descriptors: [], field_terminal_outcome: 'dropped_no_supported_descriptors' });
    rejectionDetails.push({ section: 'relationship_matrix', field_path: entity, generated_value: status, authoritative_value: pair?.descriptors ?? [], disposition: 'dropped_unsupported', reason_code: 'unsupported_relationship_descriptor' });
    return '';
  }).filter(Boolean).join('\n');
  // A model may put a legally established relationship in the matrix but still
  // call it "unresolved" in the free-form state fields.  Do not preserve that
  // contradiction when the same counterpart has an exact spouse descriptor.
  const establishedPartners = [cardPairs, historyPairs, groundedPairs, rawChatPairs]
    .flat()
    .filter((pair) => pair.subject === self || pair.target === self)
    .filter((pair) => ['husband', 'wife', 'ex-husband', 'ex-wife'].includes(pair.relationship_type))
    .map((pair) => pair.subject === self ? pair.target : pair.subject);
  const contradictory = /\b(?:unresolved|uncertain|pending|unknown)\b/i;
  const relationshipIssue = /\b(?:divorc(?:e|ed|ing)|marri(?:age|ed)|spous(?:e|al)|husband|wife|partner)\b/i;
  let contradictoryStateLines = 0;
  for (const field of ['character_state', 'world_state']) {
    profiles[field] = String(profiles[field] ?? '').split('\n').filter((line) => {
      const namesEstablished = establishedPartners.some((partner) => new RegExp(`(^|[^a-z])${escapeRegExp(partner)}(?=$|[^a-z])`, 'i').test(line));
      if (!namesEstablished || !contradictory.test(line) || !relationshipIssue.test(line)) return true;
      rejected.push(line);
      contradictoryStateLines++;
      return false;
    }).join('\n').trim();
  }
 // Persist a structured, role-separated projection alongside the compatible
 // text matrix. A role is emitted only from independently grounded pair
 // evidence; descriptor words never establish one.
 const rawEvidencePairs = [cardPairs, historyPairs, groundedPairs, rawChatPairs].flat();
 const familyEvidence = deduplicateRelationshipEvidence(rawEvidencePairs);
 const evidencePairs = familyEvidence.unique;
 const evidenceForTarget = (target) => mergeRelationshipPairEvidence(...evidencePairs.filter((pair) =>
 (pair.subject === self && pair.target === target) || (pair.target === self && pair.subject === target)));
 // The profile model is allowed to omit a relationship's descriptive state,
 // but it must not erase a deterministic role already established by typed
 // evidence. Add a structural-only outcome for every such target so it is
 // serialized and diagnosable without fabricating descriptors.
 const generatedRelationshipTargets = new Set(fieldTerminalOutcomes
   .map((outcome) => String(outcome?.relationship_target ?? '').trim().toLowerCase())
   .filter(Boolean));
 for (const pair of evidencePairs) {
   if (!pair?.relationship_type || (pair.subject !== self && pair.target !== self)) continue;
   const target = pair.subject === self ? pair.target : pair.subject;
   if (!target || generatedRelationshipTargets.has(target)) continue;
   const role = relationshipTypeForProfileTarget(pair, self, target);
   if (!role) continue;
   generatedRelationshipTargets.add(target);
   fieldTerminalOutcomes.push({
     relationship_target: target,
     canonical_relationship_type: role,
     generated_descriptors: [],
     accepted_descriptors: [],
     rejected_descriptors: [],
     preserved_authoritative_descriptors: pair.descriptors ?? [],
     final_saved_descriptors: pair.descriptors ?? [],
     descriptive_field_generated: false,
     field_terminal_outcome: 'not_generated_role_structurally_present',
   });
 }
 const structuredByTarget = new Map();
 for (const outcome of fieldTerminalOutcomes) {
 const target = String(outcome.relationship_target ?? '').trim().toLowerCase();
 if (!target || structuredByTarget.has(target)) continue;
 const evidence = evidenceForTarget(target);
 const relationshipType = outcome.canonical_relationship_type ?? relationshipTypeForProfileTarget(evidence, self, target) ?? null;
 const sourceIds = [...new Set(evidence?.relationship_type_source_ids ?? [])].filter(Boolean);
 const tracedRelationshipType = relationshipType && CANONICAL_RELATIONSHIP_ROLE_TOKENS.has(relationshipType) && !sourceIds.length
   ? null
   : relationshipType;
 const cleaned = normalizeRelationshipDescriptors(
 outcome.final_saved_descriptors?.length ? outcome.final_saved_descriptors : evidence?.descriptors ?? [],
 tracedRelationshipType,
 );
 structuredByTarget.set(target, {
 target,
 canonical_relationship_type: tracedRelationshipType,
 relationship_type_source: tracedRelationshipType ? (evidence?.relationship_type_source ?? 'unresolved') : 'unresolved',
 relationship_type_source_id: tracedRelationshipType ? sourceIds[0] : null,
 relationship_type_direction: tracedRelationshipType ? (evidence?.subject === target ? 'target_to_profile' : 'profile_to_target_inverted') : null,
 relationship_type_confidence_class: tracedRelationshipType ? (evidence?.relationship_type_confidence_class ?? 'unresolved') : 'unresolved',
 relationship_descriptors: cleaned.descriptors,
 role_tokens_removed_from_descriptors: cleaned.removed,
 });
 }
 const relationship_matrix_structured = [...structuredByTarget.values()];
 if (relationship_matrix_structured.length) {
 profiles.relationship_matrix = relationship_matrix_structured
 .map((entry) => renderRelationshipMatrixLine(entry.target, { relationship_type: entry.canonical_relationship_type }, entry.relationship_descriptors))
 .join('\n');
 }
 const profile_role_tokens_removed = relationship_matrix_structured.reduce((count, entry) => count + entry.role_tokens_removed_from_descriptors.length, 0);
 const profile_fields_normalized_for_role_separation = relationship_matrix_structured.filter((entry) => entry.role_tokens_removed_from_descriptors.length).length;
 const roleResolutionTraceRecords = relationship_matrix_structured.map((entry) => {
   const target = String(entry.target ?? '').toLowerCase();
   const evidence = evidenceForTarget(target);
   const pairKey = evidence ? getRelationshipHistoryPair(self, target, roster).key : null;
   // A trace belongs to the profile target, so count the fact directed from
   // that target to this profile.  The reverse relationship may be relevant
   // evidence for a symmetric role, but it is not another observation of the
   // same target-relative fact.
   const isTargetRelativePair = (pair) => pair.subject === target && pair.target === self;
   const countBySource = (source) => evidencePairs
     .filter(isTargetRelativePair)
     .filter((pair) => pair.relationship_type_source === source).length;
   const outcome = fieldTerminalOutcomes.find((item) => String(item.relationship_target ?? '').toLowerCase() === target);
   const pairHistoryRecords = historyPairs.filter(isTargetRelativePair);
   const descriptorOnlyRecordPresent = pairHistoryRecords.some((pair) => !pair.relationship_type && pair.descriptors.length);
   const typedRoleEvidenceAvailable = Boolean(evidence?.relationship_type);
   const typedRolePersistence = deriveTypedRolePersistenceState(pairHistoryRecords);
   const selectedRole = entry.canonical_relationship_type;
   // Bind the trace to the exact directional evidence that authorizes the
   // selected target-relative role. This also covers a safely inverted stored
   // pair without claiming descriptor-only history supplied a family role.
   const authorizingEvidence = evidencePairs.filter((pair) =>
     ((pair.subject === target && pair.target === self) || (pair.subject === self && pair.target === target))
       && relationshipTypeForProfileTarget(pair, self, target) === selectedRole
       && (pair.relationship_type_source_ids ?? []).length > 0);
   const parentEvidence = authorizingEvidence.filter(() => ['parent', 'mother', 'father'].includes(selectedRole));
   const coreferenceTrace = boundedCoreferenceFacts
     .map((fact) => {
       const subjectResolution = resolveCanonicalCharacterName(fact.subject, roster);
       const targetResolution = resolveCanonicalCharacterName(fact.target, roster);
       return { fact, subjectResolution, targetResolution };
     })
     .filter(({ fact, subjectResolution, targetResolution }) => {
       const subject = subjectResolution.canonicalName ?? String(fact.subject);
       const targetName = targetResolution.canonicalName ?? String(fact.target);
       return String(subject).toLowerCase() === target && String(targetName).toLowerCase() === self;
     })
     .map(({ fact, subjectResolution, targetResolution }) => ({
       local_subject_label: fact.subject,
       local_target_label: fact.target,
       subject_canonical_id: subjectResolution.canonicalId ?? `name:${String(fact.subject).toLowerCase()}`,
       target_canonical_id: targetResolution.canonicalId ?? `name:${String(fact.target).toLowerCase()}`,
       subject_resolution_method: subjectResolution.status === 'resolved' ? (String(fact.subject).toLowerCase() === String(subjectResolution.canonicalName).toLowerCase() ? 'exact_canonical_name' : 'unique_short_name') : 'name_backed_entity',
       target_resolution_method: targetResolution.status === 'resolved' ? (String(fact.target).toLowerCase() === String(targetResolution.canonicalName).toLowerCase() ? 'exact_canonical_name' : 'unique_short_name') : 'name_backed_entity',
       source_message_indices: fact.source_message_indices,
       evidence_window_size: fact.evidence_window_size,
       evidence_pattern: fact.evidence_pattern,
       speaker_resolved: fact.speaker_resolved,
       addressee_resolved: fact.addressee_resolved,
       possessor_resolved: fact.possessor_resolved,
       named_candidates: [fact.subject, fact.target],
       candidate_count: 2,
       participant_set_stable: true,
       scene_boundary_crossed: false,
       ambiguity_detected: false,
       evidence_strength: fact.evidence_strength,
       corroborating_observation_count: 1,
       promoted_to_typed_role: ['direct', 'strongly_corroborated', 'corroborated'].includes(fact.evidence_strength),
       rejection_reason: null,
     }));
   const parentRoleExpectationStatus = selectedRole === 'parent' ? 'resolved_generic_parent'
     : ['mother', 'father'].includes(selectedRole) ? 'resolved_gendered_parent'
       : ['mother', 'father', 'parent'].some((role) => parentEvidence.some((pair) => pair.relationship_type === role)) ? 'verified_from_source'
         : 'unresolved_no_explicit_evidence';
   return {
     profile_owner: self,
     relationship_target: target,
     card_source_available: cardPairs.some(isTargetRelativePair),
     card_fact_detected: countBySource('card_fact') > 0 || countBySource('persona_fact') > 0,
     raw_chat_fact_detected: countBySource('grounded_raw_chat_evidence') > 0,
     grounded_memory_fact_detected: countBySource('grounded_source_evidence') > 0,
     parsed_directed_facts: evidencePairs.filter(isTargetRelativePair)
       .filter((pair) => pair.relationship_type)
       .map((pair) => ({ subject: pair.subject, target: pair.target, relationship_type: pair.relationship_type, source_class: pair.relationship_type_source })),
     canonical_pair_key: pairKey,
     source_counts: {
       typed_card_observations_raw: rawEvidencePairs.filter((pair) => isTargetRelativePair(pair) && pair.relationship_type_source === 'card_fact').length,
       typed_card_facts_unique: countBySource('card_fact'),
       typed_card: countBySource('card_fact'),
       typed_persona: countBySource('persona_fact'),
       manual: countBySource('manual'),
       typed_relationship_history: countBySource('approved_relationship_history'),
       grounded_memory: countBySource('grounded_source_evidence'),
       raw_chat: countBySource('grounded_raw_chat_evidence'),
       descriptor_only: pairHistoryRecords.filter((pair) => !pair.relationship_type && pair.descriptors.length).length,
       rejected_unsafe: 0,
     },
     candidate_roles: typedRoleEvidenceAvailable ? [relationshipTypeForProfileTarget(evidence, self, target)] : [],
       selected_role: selectedRole,
     selected_source_class: authorizingEvidence[0]?.relationship_type_source ?? entry.relationship_type_source,
     selected_source_id: authorizingEvidence[0]?.relationship_type_source_ids?.[0] ?? entry.relationship_type_source_id,
     relationship_record_present: pairHistoryRecords.length > 0,
     descriptor_only_record_present: descriptorOnlyRecordPresent,
     ...typedRolePersistence,
     relationship_history_record_kind: !pairHistoryRecords.length ? 'empty_or_invalid'
       : pairHistoryRecords.some((pair) => pair.relationship_type && pair.descriptors.length) ? 'typed_role_with_descriptors'
         : pairHistoryRecords.some((pair) => pair.relationship_type) ? 'typed_role_only'
           : 'descriptor_only',
     parent_role_source_audit: {
       relationship_owner: self,
       relationship_target: target,
       card_fact_count: countBySource('card_fact'),
       persona_fact_count: countBySource('persona_fact'),
       typed_relationship_history_count: countBySource('approved_relationship_history'),
       grounded_memory_count: countBySource('grounded_source_evidence'),
       raw_chat_count: countBySource('grounded_raw_chat_evidence'),
       direct_named_fact_count: 0,
       direct_address_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'direct_address_kinship').length,
       adjacent_introduction_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'adjacent_family_introduction').length,
       speaker_relative_reference_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'speaker_relative_parent_reference').length,
       narrative_apposition_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'narrative_kinship_apposition').length,
       first_person_parent_reference_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'first_person_plural_parent_reference').length,
       third_person_parent_reference_count: coreferenceTrace.filter((fact) => fact.evidence_pattern === 'third_person_plural_parent_reference').length,
       unique_evidence_count: coreferenceTrace.length,
       corroboration_score: coreferenceTrace.reduce((score, fact) => score + (fact.evidence_strength === 'direct' ? 3 : fact.evidence_strength === 'corroborated' ? 2 : 1), 0),
       strongest_evidence_strength: coreferenceTrace.some((fact) => fact.evidence_strength === 'direct') ? 'direct' : coreferenceTrace[0]?.evidence_strength ?? null,
       generic_parent_fact_count: parentEvidence.filter((pair) => pair.relationship_type === 'parent').length,
       gendered_parent_fact_count: parentEvidence.filter((pair) => ['mother', 'father'].includes(pair.relationship_type)).length,
       unsafe_or_ambiguous_count: 0,
       strongest_available_source: parentEvidence[0]?.relationship_type_source ?? null,
       source_sufficient_for_role: Boolean(parentEvidence.length),
       source_sufficient_for_generic_parent: parentEvidence.some((pair) => ['parent', 'mother', 'father'].includes(pair.relationship_type)),
       source_sufficient_for_gendered_parent: parentEvidence.some((pair) => ['mother', 'father'].includes(pair.relationship_type)),
     selected_role: selectedRole,
       unresolved_reason: selectedRole ? null : (parentEvidence.length ? null : (coreferenceTrace.length ? 'unresolved_insufficient_corroboration' : 'unresolved_no_family_evidence')),
     },
     // Keep the terminal reason at the trace root as well as in the parent
     // audit.  Consumers should never have to infer a resolution from an
     // empty evidence array or from a persistence flag.
     unresolved_reason: selectedRole ? null : (parentEvidence.length ? null : (coreferenceTrace.length ? 'unresolved_insufficient_corroboration' : 'unresolved_no_family_evidence')),
     parent_role_expectation_status: parentRoleExpectationStatus,
     descriptor_direction_policy: 'directional_evidence_required',
     reverse_pair_evidence_checked: true,
     reverse_pair_evidence_count: historyPairs.filter((pair) => pair.subject === target && pair.target === self && pair.descriptors.length > 0).length,
     symmetric_descriptor_rule_applied: false,
     symmetric_rule_applied: false,
     descriptor_support_source: evidence?.descriptors?.length ? (evidence.relationship_type_source ?? 'relationship_history') : null,
     family_coreference_trace: coreferenceTrace,
     rejected_candidates: [],
     terminal_outcome: outcome?.field_terminal_outcome === 'not_generated_role_structurally_present' ? 'not_generated_role_structurally_present' : selectedRole ? 'generated_and_resolved' : 'generated_but_role_unresolved',
     persistence_stage_verified: Boolean(entry.relationship_type_source_id),
   };
 });
 // Keep the diagnostic trace internally self-checking.  This does not alter
 // relationship data; it makes a contradictory persistence report visible
 // before it can be mistaken for a successful role migration.
 const role_resolution_trace = roleResolutionTraceRecords.map((trace) => {
   const failures = [];
   if (trace.typed_role_fact_persisted && !trace.selected_source_id) failures.push('persisted_role_missing_source_id');
   if (trace.typed_role_fact_reload_verified && !trace.typed_role_fact_persisted) failures.push('reload_verified_without_persisted_role');
   if (['parent', 'mother', 'father'].includes(trace.selected_role) && !trace.parent_role_source_audit.source_sufficient_for_role) failures.push('parent_role_without_explicit_source');
   if (trace.relationship_history_record_kind === 'descriptor_only' && trace.typed_role_fact_persisted) failures.push('typed_role_claimed_against_descriptor_only_record');
   for (const observation of trace.family_coreference_trace ?? []) {
     if (!observation.subject_canonical_id || !observation.target_canonical_id) failures.push('coreference_observation_missing_canonical_participant');
     if (String(observation.local_target_label ?? '').toLowerCase() === String(observation.local_subject_label ?? '').toLowerCase()) failures.push('coreference_self_relationship_candidate');
     if (observation.rejection_reason) failures.push(`coreference_observation_rejected:${observation.rejection_reason}`);
   }
   const evidenceMissing = !trace.parent_role_source_audit?.source_sufficient_for_role;
   const roleWithheld = !trace.selected_role && evidenceMissing;
   const priorRolePreserved = Boolean(trace.typed_role_fact_persisted && trace.typed_role_fact_reload_verified);
   return {
     ...trace,
     role_resolution_status: priorRolePreserved ? 'preserved_and_verified' : roleWithheld ? 'withheld_missing_grounded_evidence' : trace.selected_role ? 'resolved' : 'unresolved',
     evidence_missing: evidenceMissing,
     action_needed: failures.length ? 'inspect_trace_consistency' : roleWithheld ? 'none_unless_grounded_relationship_evidence_is_available' : 'none',
     trace_validation: { passed: failures.length === 0, failures },
   };
 });
 return { profiles: { ...profiles, relationship_matrix_structured, role_resolution_trace, family_role_pipeline_trace: role_resolution_trace }, rejected, rejection_details: rejectionDetails, descriptor_traces: descriptorTraces, descriptor_terminal_outcomes: descriptorTerminalOutcomes, role_resolution_trace, family_role_pipeline_trace: role_resolution_trace, family_role_evidence_deduplication: familyEvidence.diagnostics, relationship_history_counts, field_terminal_outcomes: fieldTerminalOutcomes.map((outcome) => {
 const target = String(outcome.relationship_target ?? '').toLowerCase();
 const entry = structuredByTarget.get(target);
 const evidence = evidenceForTarget(target);
 const terminal = entry?.canonical_relationship_type
   ? (outcome.field_terminal_outcome === 'not_generated_role_structurally_present'
     ? 'not_generated_role_structurally_present'
     : 'generated_and_resolved')
   : evidence ? 'unresolved_ambiguous'
     : outcome.field_terminal_outcome === 'dropped_no_supported_descriptors' ? 'unresolved_no_evidence' : 'rejected_unsafe_inference';
 const candidateEvidence = evidence ? [{
   canonical_relationship_type: relationshipTypeForProfileTarget(evidence, self, target) ?? null,
   relationship_type_source: evidence.relationship_type_source ?? null,
   relationship_type_source_id: evidence.relationship_type_source_ids?.[0] ?? null,
   relationship_type_direction: evidence.subject === target ? 'target_to_profile' : 'profile_to_target_inverted',
   relationship_descriptors: evidence.descriptors ?? [],
 }] : [];
 const rejectedEvidence = (outcome.rejected_descriptors ?? []).map((descriptor) => ({ descriptor, reason_code: terminal === 'unresolved_no_evidence' ? 'no_authoritative_relationship_pair' : 'unsupported_relationship_descriptor' }));
 return {
   ...outcome,
   canonical_relationship_type: entry?.canonical_relationship_type ?? outcome.canonical_relationship_type ?? null,
   relationship_type_source: entry?.relationship_type_source ?? (evidence?.relationship_type_source ?? null),
   relationship_type_source_id: entry?.relationship_type_source_id ?? (evidence?.relationship_type_source_ids?.[0] ?? null),
   relationship_type_direction: entry?.relationship_type_direction ?? (evidence ? (evidence.subject === target ? 'target_to_profile' : 'profile_to_target_inverted') : null),
   relationship_type_confidence_class: entry?.relationship_type_confidence_class ?? (evidence?.relationship_type_confidence_class ?? null),
   candidate_evidence: candidateEvidence,
   rejected_evidence: rejectedEvidence,
   terminal_outcome: terminal,
   relationship_type_candidate_evidence: candidateEvidence,
   relationship_type_rejected_evidence: rejectedEvidence,
   relationship_type_terminal_outcome: terminal,
   role_tokens_removed_from_descriptors: entry?.role_tokens_removed_from_descriptors ?? [],
   final_saved_descriptors: entry?.relationship_descriptors ?? outcome.final_saved_descriptors,
 };
 }), normalized, invalid_label: invalidLabel, rejected_placeholder: rejectedPlaceholder, contradictory_state_lines: contradictoryStateLines, profile_role_tokens_removed, profile_fields_normalized_for_role_separation, relationship_evidence_coverage };
}

/** Drops present-state profile lines framed as speculation rather than evidence. */
export function omitSpeculativeProfileLines(parsed) {
  const profiles = { ...parsed };
  const speculative = /\b(?:perhaps|possibly|probably|likely|apparently|presumably|rumou?red|implied|seems?|appears?|might|may\s+(?:be|have|still|not)|could\s+be)\b/i;
  const dropped = [];
  for (const field of ['character_state', 'world_state']) {
    const lines = String(profiles[field] ?? '').split('\n');
    profiles[field] = lines.filter((line) => {
      if (!speculative.test(line)) return true;
      dropped.push({ field, line });
      return false;
    }).join('\n').trim();
  }
  return { profiles, dropped };
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---- Generation ---------------------------------------------------------

/**
 * Calls the model to regenerate character/world profiles from stored memories
 * and saves the result to chatMetadata.
 *
 * Loads active long-term memories, session memories, and the character entity
 * registry. Passes them all to buildProfileGenerationPrompt in one call.
 * Returns null and logs a warning if the model produces unparseable output.
 *
 * @param {string} characterName - Active character name.
 * @param {Function|null} [abortCheck] - Optional zero-arg function; if it returns true the write is skipped (chat switched).
 * @param {{throwOnFailure?: boolean, onTerminal?: Function, request?: Function}} [options]
 * Lets a transactional caller receive one privacy-safe terminal record for
 * each profile attempt. Raw provider output is never included in that record.
 * @returns {Promise<{character_state: string, world_state: string, relationship_matrix: string, generated_at: number}|null>}
 */
export async function generateProfiles(characterName, abortCheck = null, options = {}) {
  const settings = extension_settings[MODULE_NAME];
  if (!settings.profiles_enabled || !characterName || [CHARACTER_MEMORY_POLICIES.READ_ONLY, CHARACTER_MEMORY_POLICIES.DISABLED].includes(getCharacterMemoryPolicy(characterName))) return null;

  // Only pass active (non-retired) memories to the profile prompt.
  const longtermMemories = loadCharacterMemories(characterName).filter((m) => !m.superseded_by && isGeneratedRecordApproved(m));
  const sessionMemories = loadSessionMemories().filter((m) => !m.superseded_by && isGeneratedRecordApproved(m));

  if (longtermMemories.length === 0 && sessionMemories.length === 0) {
    // Nothing stored yet - skip generation rather than producing empty profiles.
    return null;
  }

  const ltText = formatMemoriesForPrompt(longtermMemories);
  const sessText =
    sessionMemories.length > 0
      ? sessionMemories.map((m) => `[${m.type}] ${m.content}`).join('\n')
      : '';

  // Pass entity registry names for the relationship matrix. Only character and
  // place entities are useful here - concepts and objects clutter the output.
  const entityRegistry = loadCharacterEntityRegistry(characterName);
  const relationshipHistory = loadRelationshipHistory(characterName);
  const entities = entityRegistry
    .filter((e) => e.type === 'character' || e.type === 'place')
    .map((e) => ({ name: e.name, type: e.type }));

  const profileContext = getContext();
  const roster = buildCanonicalRoster(profileContext);
  // The active group roster deliberately excludes inactive cards, but an
  // already-grounded character entity may still be a named relationship
  // target. Add it only as reference evidence; it never changes group-card
  // injection, policy, or identity ownership.
  const relationshipRoster = {
    ...roster,
    characters: [...(roster.characters ?? []), ...entityRegistry
      .filter((entry) => entry?.type === 'character' && entry?.name)
      .filter((entry) => !(roster.characters ?? []).some((card) => card.canonicalName?.toLowerCase() === String(entry.name).toLowerCase()))
      .map((entry) => ({ canonicalName: String(entry.name), id: entry.canonical_id ?? entry.canonical_card_id ?? `grounded:${String(entry.name).toLowerCase()}`, aliases: [], source: 'grounded-entity-registry' }))],
  };
  const rawChatMessages = profileContext.chat ?? [];
  const profileCardId = roster.characters?.find((entry) => entry.canonicalName === characterName)?.id ?? null;
  const emitTerminal = (detail = {}) => options.onTerminal?.({
    profile_identity: characterName,
    profile_card_id: profileCardId,
    request_attempted: false,
    request_completed: false,
    provider_error: null,
    returned_none: false,
    raw_output_length: 0,
    normalized_output_length: 0,
    sections_detected: [],
    missing_required_sections: [],
    invalid_required_sections: [],
    character_state_detected: false,
    world_state_detected: false,
    relationship_matrix_detected: false,
    parser_path: [],
    formatting_repair_attempted: false,
    formatting_repair_succeeded: false,
    format_correction_attempted: false,
    format_correction_request_count: 0,
    format_correction_provider_outcome: 'not_attempted',
    format_correction_parser_outcome: 'not_attempted',
    parse_error_code: null,
    terminal_outcome: 'returned_none',
    saved: false,
    prior_profile_preserved: false,
    profile_coverage_outcome: 'unresolved',
    usable_profile_after_run: false,
    pending_generation_state: false,
    error_tier: 'profiles',
    error_stage: null,
    severity: 'error',
    affects_operational_status: true,
    ...detail,
  });
  const inspectStructure = (value) => {
    const raw = String(value ?? '');
    const normalized = raw
      .replace(/```(?:xml|markdown|text)?\s*/gi, '')
      .trim();
    const sections = ['character_state', 'world_state', 'relationship_matrix'].filter((key) => {
      const label = key.replace('_', '[ _-]*');
      return new RegExp(`(?:<\\s*${label}|(?:^|\\n)\\s*(?:#{1,6}\\s*)?(?:\\*{1,2}\\s*)?${label.replace('[ _-]*', '[ _-]*')})`, 'i').test(normalized);
    });
    const loose = parseProfileOutput(normalized) ?? {};
    const validSections = sections.filter((key) => String(loose[key] ?? '').trim().length > 0);
    return {
      raw_output_length: raw.length,
      normalized_output_length: normalized.length,
      sections_detected: sections,
      missing_required_sections: ['character_state', 'world_state', 'relationship_matrix'].filter((key) => !sections.includes(key)),
      invalid_required_sections: sections.filter((key) => !validSections.includes(key)),
    };
  };
  const prompt = buildProfileGenerationPrompt(
    characterName,
    ltText,
    sessText,
    entities,
    formatCanonicalRosterForPrompt(roster),
    relationshipHistory,
    extractCardRelationshipFacts(roster),
  );
  const requestProfile = options.request ?? generateMemoryExtract;

  if (abortCheck?.()) {
    emitTerminal({ terminal_outcome: 'skipped_due_to_cancellation', profile_coverage_outcome: 'preserved_prior', prior_profile_preserved: Boolean(loadProfiles(characterName)), usable_profile_after_run: Boolean(loadProfiles(characterName)), error_stage: 'cancelled', severity: 'none', affects_operational_status: false });
    return loadProfiles(characterName);
  }

  try {
    const response = await requestProfile(applyPromptOverride(prompt, PROMPT_TASKS.PROFILES, characterName), {
      task: 'profiles',
      responseLength: settings.profiles_response_length ?? 600,
    });

    smLog('[Smart Memory Enhanced] Profile generation response:', response);

    if (abortCheck?.()) {
      emitTerminal({ request_attempted: true, request_completed: true, terminal_outcome: 'skipped_due_to_cancellation', profile_coverage_outcome: loadProfiles(characterName) ? 'preserved_prior' : 'safe_pending_or_fallback', prior_profile_preserved: Boolean(loadProfiles(characterName)), usable_profile_after_run: Boolean(loadProfiles(characterName)), error_stage: 'cancelled', severity: 'none', affects_operational_status: false });
      return loadProfiles(characterName);
    }
    if (!response) {
      emitTerminal({ request_attempted: true, request_completed: true, returned_none: true, terminal_outcome: 'unresolved', profile_coverage_outcome: 'unresolved', error_stage: 'initial_provider_response' });
      return null;
    }

    const initialStructure = inspectStructure(response);
    let parsed = parseProfileOutput(response, { requireAll: true });
    let parserPath = ['strict'];
    let repaired = null;
    let correctionProviderError = null;
    let formatCorrectionSucceeded = false;
    // Local models sometimes retain usable facts but miss the parser contract.
    // A single formatting-only repair preserves that evidence without allowing a
    // second model call to invent a replacement profile.
    if (!parsed) {
      try {
        // This request contains only the malformed response and the immutable
        // schema contract. It is a format re-emission, never new generation.
        repaired = await requestProfile(
          applyPromptOverride(buildProfileFormatRepairPrompt(response), PROMPT_TASKS.PROFILES, characterName),
          { task: 'profile-format-repair', responseLength: settings.profiles_response_length ?? 600 },
        );
        parsed = parseProfileOutput(repaired, { requireAll: true });
        formatCorrectionSucceeded = Boolean(parsed);
      } catch (err) {
        correctionProviderError = String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 240);
      }
      parserPath.push('format_repair', 'strict_repair');
      if (parsed) smLog('[Smart Memory Enhanced] Recovered profile output with a format-only repair.');
    }
    // Explicit partial-profile policy: only Character State + World State can
    // be saved partially. Relationship Matrix is retained from an existing
    // approved profile when possible, never silently erased.
    let partialProfile = false;
    if (!parsed) {
      const partialCandidate = parseProfileOutput(repaired || response);
      parserPath.push('partial_recovery');
      if (partialCandidate?.character_state && partialCandidate?.world_state) {
        parsed = partialCandidate;
        partialProfile = true;
      }
    }
    if (!parsed) {
      const prior = loadProfiles(characterName);
      let pending = null;
      if (!prior) pending = await saveProfileGenerationPending(characterName, 'unparseable_required_sections_after_format_correction');
      const coverageOutcome = deriveProfileCoverageOutcome({
        hasPriorProfile: Boolean(prior),
        hasSafePendingState: Boolean(pending),
      });
      const correctionDiagnostics = describeProfileFormatCorrection({
        attempted: true,
        response: repaired,
        providerError: correctionProviderError,
        strictParsed: false,
      });
      console.warn(`[Smart Memory Enhanced] ${characterName} profile output remained unparseable after a bounded format correction.`);
      emitTerminal({
        request_attempted: true, request_completed: true,
        ...inspectStructure(repaired || response), parser_path: parserPath,
        response_non_empty: true,
        initial_parser_outcome: 'unparseable_required_sections',
        initial_missing_required_sections: initialStructure.missing_required_sections,
        initial_invalid_required_sections: initialStructure.invalid_required_sections,
        ...correctionDiagnostics,
        format_correction_provider_error: correctionProviderError,
        formatting_repair_attempted: true, formatting_repair_succeeded: false,
        parse_error_code: 'unparseable_required_sections', terminal_outcome: coverageOutcome,
        profile_coverage_outcome: coverageOutcome,
        prior_profile_preserved: Boolean(prior),
        pending_generation_state: Boolean(pending),
        usable_profile_after_run: Boolean(prior),
        error_stage: 'format_correction',
        severity: coverageOutcome === 'unresolved' ? 'error' : 'notice',
        affects_operational_status: coverageOutcome === 'unresolved',
      });
      return prior;
    }
    const profileFields = ['character_state', 'world_state', 'relationship_matrix'];
    const hasGroundedField = profileFields.some((field) => {
      const value = String(parsed[field] ?? '').trim();
      return value.length > 0 && !/^(?:unknown|none|none identified)$/i.test(value);
    });
    if (!hasGroundedField) {
      // An empty or placeholder-only response must never erase a useful,
      // previously approved profile.
      smLog('[Smart Memory Enhanced] Profile generation produced no supported fields; preserving the prior profile.');
      const prior = loadProfiles(characterName);
      const pending = prior ? null : await saveProfileGenerationPending(characterName, 'placeholder_only_profile');
      const coverageOutcome = deriveProfileCoverageOutcome({ hasPriorProfile: Boolean(prior), hasSafePendingState: Boolean(pending) });
      emitTerminal({ request_attempted: true, request_completed: true, ...initialStructure, parser_path: parserPath,
        response_non_empty: true, parse_error_code: 'placeholder_only_profile', terminal_outcome: coverageOutcome,
        profile_coverage_outcome: coverageOutcome, prior_profile_preserved: Boolean(prior),
        pending_generation_state: Boolean(pending), usable_profile_after_run: Boolean(prior),
        error_stage: 'profile_grounding_validation', severity: 'notice', affects_operational_status: false });
      return prior;
    }

    const identityReplacements = [];
    for (const field of ['character_state', 'world_state', 'relationship_matrix']) {
      const narrative = canonicalizeNarrativeNames(parsed[field], roster);
      parsed[field] = narrative.text;
      identityReplacements.push(...narrative.replacements);
    }
    parsed.relationship_matrix = parsed.relationship_matrix
      .split('\n')
      .map((line) => {
        const match = line.match(/^\s*([^(:]+?)(?:\s*\(([^)]+)\))?\s*:\s*(.+)$/);
        if (!match) return line;
        const resolution = resolveCanonicalCharacterName(match[1].trim(), roster, entityRegistry);
        // A guessed or contradictory card identity must not become durable
        // profile state. Exact/approved aliases are canonicalized; unknown
        // non-card entities remain readable under their supplied name.
        if (resolution.status === 'ambiguous' || resolution.status === 'rejected') return '';
        return `${resolution.canonicalName ?? match[1].trim()}${match[2] ? ` (${match[2]})` : ''}: ${match[3]}`;
      })
      .filter(Boolean)
      .join('\n');

    // The prompt receives only active records (superseded records were
    // excluded above), so the latest supported fact can replace older state.
    // A field that introduces unrelated terms is omitted instead of silently
    // becoming current profile truth.
    const fieldGrounding = retainGroundedProfileFields(parsed, [...longtermMemories, ...sessionMemories]);
    parsed = fieldGrounding.profiles;
    const priorProfiles = loadProfiles(characterName);
    const preservedPriorFieldNames = [];
    if (partialProfile && !String(parsed.relationship_matrix ?? '').trim() && String(priorProfiles?.relationship_matrix ?? '').trim()) {
      parsed.relationship_matrix = priorProfiles.relationship_matrix;
      preservedPriorFieldNames.push('relationship_matrix');
    }
    for (const field of fieldGrounding.rejected) {
      const prior = String(priorProfiles?.[field] ?? '').trim();
      if (!prior) continue;
      parsed[field] = prior;
      preservedPriorFieldNames.push(field);
    }
    const currentEvidence = [
      ...loadSceneHistory().slice(-2).map((scene) => scene.summary),
      ...Object.values(loadStateLedger()).map((card) => JSON.stringify(card ?? {})),
    ].join('\n');
    const temporalCheck = omitStaleCurrentProfileLines(parsed, currentEvidence);
    parsed = temporalCheck.profiles;
    const speculationCheck = omitSpeculativeProfileLines(parsed);
    parsed = speculationCheck.profiles;
    const groundedRelationshipRecords = [
      ...longtermMemories,
      ...sessionMemories,
    ];
    // Scene summaries are generated narrative derivatives. They can preserve
    // source-era wording (including historical aliases), but are never an
    // authority for durable relationship labels such as spouse or ex-spouse.
    // Only directly grounded memory records, card facts, and Relationship
    // History may validate the profile relationship matrix.
    const explicitFamilyPersistence = persistExplicitFamilyRelationshipFacts(relationshipHistory, relationshipRoster, rawChatMessages);
    if (explicitFamilyPersistence.changed) {
      saveRelationshipHistory(characterName, relationshipHistory);
      // Full-card Relationship History lives in extension settings; chat-local
      // storage saves inside saveRelationshipHistory itself. Request both
      // persistence paths here so explicit family facts are durable before
      // the profile projection is saved.
      saveSettingsDebounced();
    }
    let relationshipCheck = retainKnownProfileRelationships(parsed, characterName, relationshipHistory, relationshipRoster, groundedRelationshipRecords, rawChatMessages);
    parsed = relationshipCheck.profiles;
    const rejectedDescriptorCount = (check) => (check?.descriptor_terminal_outcomes ?? [])
      .filter((entry) => String(entry?.disposition ?? '').startsWith('rejected_')).length;
    const correctionFields = (relationshipCheck.field_terminal_outcomes ?? [])
      .filter((entry) => (entry?.rejected_descriptors ?? []).length && (entry?.preserved_authoritative_descriptors ?? []).length)
      .map((entry) => ({
        field_path: entry.relationship_target,
        authoritative_value: entry.preserved_authoritative_descriptors,
      }));
    const rejectedDescriptorsBeforeCorrection = rejectedDescriptorCount(relationshipCheck);
    const relationshipFormatCorrection = {
      attempted: false, succeeded: false, failed: false,
      rejected_field_count_before: correctionFields.length,
      rejected_field_count_after: correctionFields.length,
      rejected_descriptor_count_before: rejectedDescriptorsBeforeCorrection,
      rejected_descriptor_count_after: rejectedDescriptorsBeforeCorrection,
      scope: 'rejected_relationship_fields_only',
    };
    if (correctionFields.length) {
      relationshipFormatCorrection.attempted = true;
      try {
        const correction = await requestProfile(applyPromptOverride(
          buildProfileRelationshipCorrectionPrompt(correctionFields),
          PROMPT_TASKS.PROFILES,
          characterName,
        ), { task: 'profile-relationship-correction', responseLength: Math.min(Number(settings.profiles_response_length ?? 600), 600) });
        const correctedPartial = parseProfileOutput(correction) ?? {};
        const acceptedMatrix = String(parsed.relationship_matrix ?? '').trim();
        const correctedMatrix = String(correctedPartial.relationship_matrix ?? '').trim();
        const correctedCandidate = { ...parsed, relationship_matrix: [acceptedMatrix, correctedMatrix].filter(Boolean).join('\n') };
        const correctedCheck = retainKnownProfileRelationships(correctedCandidate, characterName, relationshipHistory, relationshipRoster, groundedRelationshipRecords, rawChatMessages);
        const correctedRejectedDescriptors = rejectedDescriptorCount(correctedCheck);
        relationshipFormatCorrection.rejected_descriptor_count_after = correctedRejectedDescriptors;
        relationshipFormatCorrection.rejected_field_count_after = (correctedCheck.field_terminal_outcomes ?? [])
          .filter((entry) => (entry?.rejected_descriptors ?? []).length).length;
        if (correctedMatrix && correctedRejectedDescriptors < rejectedDescriptorsBeforeCorrection) {
          relationshipCheck = correctedCheck;
          parsed = correctedCheck.profiles;
          relationshipFormatCorrection.succeeded = true;
        } else {
          relationshipFormatCorrection.failed = true;
          relationshipFormatCorrection.failure_reason = correctedMatrix
            ? 'correction_remained_unsupported' : 'correction_missing_relationship_matrix';
        }
      } catch (error) {
        relationshipFormatCorrection.failed = true;
        relationshipFormatCorrection.failure_reason = 'correction_request_failed';
        relationshipFormatCorrection.normalized_error_type = error?.name ?? 'Error';
      }
    }
    if (relationshipCheck.rejected.length) {
      const priorRelationshipCheck = retainKnownProfileRelationships(priorProfiles ?? {}, characterName, relationshipHistory, relationshipRoster, groundedRelationshipRecords, rawChatMessages);
      const priorMatrix = String(priorRelationshipCheck.profiles.relationship_matrix ?? '').trim();
      if (priorMatrix) {
        parsed.relationship_matrix = priorMatrix;
        if (!preservedPriorFieldNames.includes('relationship_matrix')) preservedPriorFieldNames.push('relationship_matrix');
      }
    }
    if (fieldGrounding.rejected.length) {
      smLog(`[Smart Memory Enhanced] Omitted unsupported profile fields: ${fieldGrounding.rejected.join(', ')}.`);
    }
    if (!profileFields.some((field) => String(parsed[field] ?? '').trim())) {
      smLog('[Smart Memory Enhanced] Profile generation had no grounded fields; preserving the prior profile.');
      const pending = priorProfiles ? null : await saveProfileGenerationPending(characterName, 'profile_fields_empty_after_validation');
      const coverageOutcome = deriveProfileCoverageOutcome({ hasPriorProfile: Boolean(priorProfiles), hasSafePendingState: Boolean(pending) });
      emitTerminal({ request_attempted: true, request_completed: true, ...initialStructure, parser_path: parserPath,
        response_non_empty: true, parse_error_code: 'profile_fields_empty_after_validation', terminal_outcome: coverageOutcome,
        profile_coverage_outcome: coverageOutcome, prior_profile_preserved: Boolean(priorProfiles),
        pending_generation_state: Boolean(pending), usable_profile_after_run: Boolean(priorProfiles),
        error_stage: 'profile_grounding_validation', severity: 'notice', affects_operational_status: false });
      return priorProfiles;
    }

    const profileDescriptorTerminalOutcomes = relationshipCheck.descriptor_terminal_outcomes ?? [];
    const profileFieldTerminalOutcomes = relationshipCheck.field_terminal_outcomes ?? [];
    const rejectedRelationshipDescriptors = profileDescriptorTerminalOutcomes.filter((entry) => String(entry.disposition ?? '').startsWith('rejected_'));
    const rejectedRelationshipFields = profileFieldTerminalOutcomes.filter((entry) => entry.field_terminal_outcome === 'dropped_no_supported_descriptors');
    // A descriptor inside a wholly dropped field is represented by the field
    // outcome in user-facing status. Only rejected siblings of a field that
    // was actually saved are a separate descriptor-level warning.
    const rejectedDescriptorsInSavedFields = profileFieldTerminalOutcomes
      .filter((entry) => entry.field_terminal_outcome === 'saved_with_partial_descriptors')
      .flatMap((entry) => entry.rejected_descriptors ?? []);
    const profiles = {
      ...parsed,
      generated_at: Date.now(),
      parent_memory_ids: [...longtermMemories, ...sessionMemories].map((memory) => memory.id).filter(Boolean),
      source_memory_ids: [...longtermMemories, ...sessionMemories].map((memory) => memory.id).filter(Boolean),
      evidence_ids: [...longtermMemories, ...sessionMemories].map((memory) => memory.id).filter(Boolean),
      identity_replacements: deduplicateIdentityDecisions(identityReplacements, 'profile'),
      field_grounding_rejections: fieldGrounding.rejected,
      preserved_prior_fields: preservedPriorFieldNames,
      stale_field_rejections: temporalCheck.dropped.map((entry) => entry.field),
      speculative_field_rejections: speculationCheck.dropped.map((entry) => entry.field),
      relationship_field_rejections: rejectedRelationshipFields.length,
      relationship_dropped_field_descriptor_count: rejectedRelationshipFields.reduce((total, entry) => total + (entry.rejected_descriptors?.length ?? entry.generated_descriptors?.length ?? 0), 0),
      relationship_descriptor_rejections: rejectedDescriptorsInSavedFields.length,
      profile_descriptor_traces: relationshipCheck.descriptor_traces ?? [],
      relationship_history_counts: relationshipCheck.relationship_history_counts ?? null,
      // Informational only: malformed model self-pairs are removed before
      // Relationship History, family traces, quality counters, or review work.
      profile_relationship_self_targets_rejected: (relationshipCheck.rejection_details ?? [])
        .filter((entry) => entry?.reason === 'self_relationship_target')
        .map((entry) => ({ ...entry })),
      profile_descriptor_terminal_outcomes: profileDescriptorTerminalOutcomes,
      profile_field_terminal_outcomes: profileFieldTerminalOutcomes.map((detail) => ({
        profile_identity: characterName,
        profile_card_id: roster.characters?.find((entry) => entry.canonicalName === characterName)?.id ?? null,
        ...detail,
      })),
      relationship_field_validation: {
        saved_with_all_descriptors: profileFieldTerminalOutcomes.filter((entry) => entry.field_terminal_outcome === 'saved_with_all_descriptors').length,
        saved_with_partial_descriptors: profileFieldTerminalOutcomes.filter((entry) => entry.field_terminal_outcome === 'saved_with_partial_descriptors').length,
        preserved_authoritative_value: profileFieldTerminalOutcomes.filter((entry) => entry.field_terminal_outcome === 'preserved_authoritative_value').length,
        dropped_no_supported_descriptors: rejectedRelationshipFields.length,
      },
      relationship_format_correction: relationshipFormatCorrection,
      explicit_family_role_persistence: explicitFamilyPersistence,
      field_validation: {
        accepted_exact: Math.max(0, profileFields.length - fieldGrounding.rejected.length - temporalCheck.dropped.length - speculationCheck.dropped.length - rejectedRelationshipFields.length),
        accepted_normalized: relationshipCheck.normalized ?? 0,
        preserved_prior: preservedPriorFieldNames.length,
        dropped_conflict: rejectedRelationshipDescriptors.filter((entry) => entry.disposition === 'rejected_conflict').length,
        dropped_speculative: speculationCheck.dropped.length,
        dropped_invalid_label: rejectedRelationshipDescriptors.filter((entry) => entry.reason_code === 'invalid_relationship_label').length,
        dropped_unsupported: fieldGrounding.rejected.length + rejectedRelationshipDescriptors.filter((entry) => entry.disposition === 'rejected_unsupported').length,
        dropped_malformed: rejectedRelationshipDescriptors.filter((entry) => entry.disposition === 'rejected_malformed').length,
      },
    };
    validateGeneratedRecord(profiles, { allowDerived: true, parentStore: [...longtermMemories, ...sessionMemories] });
    if (!isGeneratedRecordApproved(profiles)) {
      smLog('[Smart Memory Enhanced] Profile generation failed grounding validation; preserving the prior profile.');
      const pending = priorProfiles ? null : await saveProfileGenerationPending(characterName, 'grounding_rejected_profile');
      const coverageOutcome = deriveProfileCoverageOutcome({ hasPriorProfile: Boolean(priorProfiles), hasSafePendingState: Boolean(pending) });
      emitTerminal({ request_attempted: true, request_completed: true, ...initialStructure, parser_path: parserPath, formatting_repair_attempted: Boolean(repaired), formatting_repair_succeeded: Boolean(repaired && parseProfileOutput(repaired, { requireAll: true })), parse_error_code: 'grounding_rejected', terminal_outcome: coverageOutcome, profile_coverage_outcome: coverageOutcome, prior_profile_preserved: Boolean(priorProfiles), pending_generation_state: Boolean(pending), usable_profile_after_run: Boolean(priorProfiles), error_stage: 'profile_grounding_validation', severity: 'notice', affects_operational_status: false });
      return loadProfiles(characterName);
    }
    if (abortCheck?.()) {
      emitTerminal({ request_attempted: true, request_completed: true, terminal_outcome: 'skipped_due_to_cancellation', profile_coverage_outcome: priorProfiles ? 'preserved_prior' : 'safe_pending_or_fallback', prior_profile_preserved: Boolean(priorProfiles), usable_profile_after_run: Boolean(priorProfiles), error_stage: 'cancelled', severity: 'none', affects_operational_status: false });
      return priorProfiles;
    }
    await saveProfiles(profiles, characterName);
    const finalStructure = inspectStructure(repaired || response);
    emitTerminal({ request_attempted: true, request_completed: true, ...finalStructure,
      character_state_detected: finalStructure.sections_detected.includes('character_state'),
      world_state_detected: finalStructure.sections_detected.includes('world_state'),
      relationship_matrix_detected: finalStructure.sections_detected.includes('relationship_matrix'),
      parser_path: parserPath,
      response_non_empty: true,
      ...describeProfileFormatCorrection({ attempted: parserPath.includes('format_repair'), response: repaired, strictParsed: formatCorrectionSucceeded }),
      formatting_repair_attempted: parserPath.includes('format_repair'),
      formatting_repair_succeeded: formatCorrectionSucceeded,
      terminal_outcome: formatCorrectionSucceeded ? 'saved_after_format_correction' : 'saved_initial',
      profile_coverage_outcome: formatCorrectionSucceeded ? 'saved_after_format_correction' : 'saved_initial',
      saved: true, usable_profile_after_run: true, error_stage: null, severity: 'none', affects_operational_status: false, prior_profile_preserved: preservedPriorFieldNames.length > 0 });
    return profiles;
  } catch (err) {
    console.error('[Smart Memory Enhanced] Profile generation failed:', err);
    if (!err?.sme_profile_malformed_output) {
      const prior = loadProfiles(characterName);
      const pending = !prior && !abortCheck?.() ? await saveProfileGenerationPending(characterName, 'provider_failure') : null;
      emitTerminal({ request_attempted: true, provider_error: String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 240), parse_error_code: 'provider_or_persistence_error', terminal_outcome: abortCheck?.() ? 'skipped_due_to_cancellation' : 'provider_failure', profile_coverage_outcome: prior ? 'preserved_prior' : pending ? 'safe_pending_or_fallback' : 'unresolved', prior_profile_preserved: Boolean(prior), pending_generation_state: Boolean(pending), usable_profile_after_run: Boolean(prior), error_stage: abortCheck?.() ? 'cancelled' : 'provider_or_persistence', error_tier: 'profiles', severity: abortCheck?.() ? 'none' : 'notice', affects_operational_status: false });
    }
    if (options.throwOnFailure) throw err;
    return null;
  }
}

// ---- Injection ----------------------------------------------------------

/**
 * Formats profiles into a compact text block for prompt injection.
 * Sections with empty content are omitted so the block stays short when
 * the model only populated some sections.
 * @param {{character_state: string, world_state: string, relationship_matrix: string}} profiles
 * @param {number} budget - Token budget for the profiles block.
 * @returns {string}
 */
function formatProfiles(profiles, budget) {
  // Build sections in priority order: character_state is least important
  // (drop first to preserve relationship context), relationship_matrix last.
  const sections = [
    { key: 'character_state', label: 'Character state:' },
    { key: 'world_state', label: 'World state:' },
    { key: 'relationship_matrix', label: 'Relationships:' },
  ];

  // Start with all non-empty sections as a mutable array of text blocks.
  // Trimming rebuilds from the array rather than text-replacing, so repeated
  // phrasings across sections cannot cause partial removal.
  const activeParts = sections
    .filter(({ key }) => profiles[key])
    .map(({ key, label }) => `${label}\n${profiles[key]}`);

  // Drop sections from the front (least important first) until under budget.
  while (estimateTokens(activeParts.join('\n\n')) > budget && activeParts.length > 1) {
    activeParts.shift();
  }

  return activeParts.join('\n\n');
}

/**
 * Injects the given character's stored profiles into the prompt via setExtensionPrompt.
 * Clears the slot if profiles are disabled, the character is unknown, or nothing is stored.
 * @param {string} [characterName]
 */
export function injectProfiles(characterName) {
  const settings = extension_settings[MODULE_NAME];

  if (!settings.profiles_enabled || getCharacterMemoryPolicy(characterName) === CHARACTER_MEMORY_POLICIES.DISABLED) {
    setMacroContent(MACRO_NAMES.profiles, '');
    setExtensionPrompt(PROMPT_KEY_PROFILES, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_PROFILES);
    return;
  }

  const profiles = loadProfiles(characterName);
  if (!profiles || !isGeneratedRecordApproved(profiles)) {
    setMacroContent(MACRO_NAMES.profiles, '');
    setExtensionPrompt(PROMPT_KEY_PROFILES, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_PROFILES);
    return;
  }

  const budget = settings.profiles_inject_budget ?? 200;
  const sections = [
    profiles.character_state,
    profiles.world_state,
    profiles.relationship_matrix,
  ].filter(Boolean);
  const fullTokens = estimateTokens(sections.join('\n\n'));
  const text = formatProfiles(profiles, budget);

  if (!text) {
    setMacroContent(MACRO_NAMES.profiles, '');
    setExtensionPrompt(PROMPT_KEY_PROFILES, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_PROFILES);
    return;
  }

  const template = settings.profiles_template ?? '{{profiles}}';
  const content = template.replace('{{profiles}}', text);
  reportTierTrimStats(PROMPT_KEY_PROFILES, estimateTokens(content), fullTokens);

  setMacroContent(MACRO_NAMES.profiles, content);
  if (isMacroActive(MACRO_NAMES.profiles)) {
    setExtensionPrompt(PROMPT_KEY_PROFILES, '', extension_prompt_types.NONE, 0);
    invalidateUnifiedCache(PROMPT_KEY_PROFILES);
    return;
  }

  setExtensionPrompt(
    PROMPT_KEY_PROFILES,
    content,
    settings.profiles_position ?? extension_prompt_types.IN_PROMPT,
    settings.profiles_depth ?? 1,
    false,
    settings.profiles_role ?? extension_prompt_roles.SYSTEM,
  );
}

/**
 * Clears stored profiles from chatMetadata and removes the injection slot.
 * If characterName is provided, only that character's entry is removed.
 * If omitted, all profiles for the chat are removed.
 * @param {string} [characterName]
 */
export async function clearProfiles(characterName) {
  const context = getContext();
  const metadata = context.chatMetadata?.[META_KEY];
  const hasProfile = characterName
    ? Boolean(metadata?.profiles?.[characterName] || metadata?.profile_generation_pending?.[characterName])
    : Boolean(metadata?.profiles || metadata?.profile_generation_pending);
  if (metadata && hasProfile) {
    const workflowId = metadata.active_catchup_run_id
      ?? context.chatId ?? context.groupId ?? `interactive-profile:${characterName ?? 'all'}`;
    const command = prepareFeaturePersistenceCommand({ workflow_id: workflowId,
      feature: 'profiles', operation: characterName ? 'clear_profile' : 'clear_profiles',
      owner: characterName ?? null, records: [] });
    await executeFeaturePersistence({ command,
      snapshot: () => cloneSerializableDomain({
        profiles: metadata.profiles ?? null,
        pending: metadata.profile_generation_pending ?? null,
      }, { path: '$.feature_snapshot.profiles', stage: 'feature_snapshot', operation_type: 'profiles' }),
      apply: () => {
        if (characterName) {
          if (metadata.profiles) delete metadata.profiles[characterName];
          if (metadata.profile_generation_pending) delete metadata.profile_generation_pending[characterName];
        } else {
          delete metadata.profiles;
          delete metadata.profile_generation_pending;
        }
      },
      persist: () => saveChatMetadata(context),
      restore: (before) => {
        if (before.profiles === null) delete metadata.profiles;
        else metadata.profiles = before.profiles;
        if (before.pending === null) delete metadata.profile_generation_pending;
        else metadata.profile_generation_pending = before.pending;
      }, receipt_container: metadata,
    });
  }
  setExtensionPrompt(PROMPT_KEY_PROFILES, '', extension_prompt_types.NONE, 0);
  invalidateUnifiedCache(PROMPT_KEY_PROFILES);
}
