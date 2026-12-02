import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('provider failures: transient server and network failures are retried, while bad requests are not', () => {
  const source = read('generate.js');
  const transient = source.slice(source.indexOf('function isTransientProviderError'), source.indexOf('function retryAfterMs'));
  assert.match(transient, /status === 429 \|\| status === 502 \|\| status === 503 \|\| status === 504/);
  assert.doesNotMatch(transient, /status === 400/);
  assert.match(source, /function providerErrorChain/);
  assert.match(source, /function providerErrorStatus/);
  assert.match(source, /api request failed/);
  assert.match(source, /Caused by:/);
  assert.match(source, /attempt >= maxRetries/);
  assert.match(source, /retryListeners\.forEach/);
});

test('compaction uses the context-window guard for both first and incremental summaries', () => {
  const compaction = read('compaction.js');
  assert.match(compaction, /async function summarizeInBoundedPasses/);
  assert.match(compaction, /const inputBudget = getMemoryInputBudget\(responseLength\)/);
  assert.match(compaction, /candidateInputBudget = recoveryPlanPending \? fullInputBudget : inputBudget/);
  assert.match(compaction, /estimateTokens\(candidatePrompt\) > candidateInputBudget/);
  assert.match(compaction, /Preserve an exceptionally long message by splitting it/);
  assert.match(compaction, /let low = 1/);
  assert.match(compaction, /pending\.unshift\(\{ \.\.\.message, mes: remainder/);
  assert.match(compaction, /export function capSummaryToBudget/);
  assert.match(compaction, /const summary = capSummaryToBudget\(/);
  const incremental = compaction.slice(
    compaction.indexOf('if (existingSummary && summaryEnd > 0'),
    compaction.indexOf('// Full compaction:'),
  );
  assert.match(incremental, /summarizeInBoundedPasses/);
});

test('chat-save failures: catch-up persistence is staged and rolls back failed commits', () => {
  const source = read('catchup-transaction.js');
  const longterm = read('longterm.js');
  const graph = read('graph-migration.js');
  const epistemic = read('epistemic.js');
  const scenes = read('scenes.js');
  const compaction = read('compaction.js');
  const settings = read('settings.js');
  assert.match(source, /metadataDirty: false/);
  assert.match(source, /activeTransaction\.metadataDirty = true/);
  assert.match(source, /await saveGroupChatDirect\(transaction\.context\)/);
  assert.match(source, /await saveChat\(\)/);
  assert.match(source, /rollbackCatchUpTransaction\(transaction\)/);
  assert.match(longterm, /await saveChatMetadata\(context\)/);
  assert.match(graph, /executeFeaturePersistence/);
  assert.match(graph, /persist: \(\) => saveChatMetadata\(context\)/);
  assert.match(epistemic, /executeFeaturePersistence/);
  assert.match(epistemic, /persist: \(\) => saveChatMetadata\(context\)/);
  assert.match(scenes, /await saveChatMetadata\(context\)/);
  assert.match(compaction, /executeFeaturePersistence/);
  assert.match(compaction, /persist: \(\) => saveChatMetadata\(context\)/);
  assert.match(settings, /finalTransaction = beginRunTransaction\('finalization'\)/);
  assert.match(settings, /final persistence error/);
  assert.match(settings, /runStagedChatCleanup/);
  assert.match(settings, /Fresh Start persistence failed/);
  assert.match(settings, /Forget This Chat persistence failed/);
  assert.match(settings, /Clear session persistence failed/);
});

test('startup never saves recap metadata before SillyTavern has selected a chat', () => {
  const recap = read('recap.js');
  const updateLastActive = recap.slice(recap.indexOf('export async function updateLastActive'), recap.indexOf('/**\n * Checks whether a recap'));
  assert.match(updateLastActive, /if \(!context\.chatId && !groupChatId\) return false/);
  assert.ok(
    updateLastActive.indexOf('if (!context.chatId && !groupChatId) return false')
      < updateLastActive.indexOf('context.chatMetadata[META_KEY].lastActive'),
    'The no-chat guard must run before metadata is mutated.',
  );
});

test('Enhanced macros use an independent namespace beside the original extension', () => {
  const macros = read('macros.js');
  assert.match(macros, /shortterm: 'smartmemory-enhanced-shortterm'/);
  assert.match(macros, /unified: 'smartmemory-enhanced-unified'/);
  assert.doesNotMatch(macros, /:\s*'smartmemory-(?!enhanced-)/);
});

test('Enhanced slash commands and global UI hooks use independent names', () => {
  const index = read('index.js');
  const ui = read('ui.js');
  const css = read('style.css');
  assert.match(index, /name: 'sme-check'/);
  assert.match(index, /name: 'sme-search'/);
  assert.doesNotMatch(index, /name: 'sm-/);
  assert.match(ui, /sme-tooltip/);
  assert.match(ui, /sme-read-only/);
  assert.match(css, /#sme-tooltip/);
  assert.match(css, /body\.sme-read-only/);
});

test('catch-up records one safe, named terminal profile outcome when output remains unparseable', () => {
  const profiles = read('profiles.js');
  const settings = read('settings.js');
  assert.match(profiles, /options\.throwOnFailure/);
  assert.match(profiles, /options\.onTerminal\?\./);
  assert.match(profiles, /profile_identity: characterName/);
  assert.match(profiles, /saveProfileGenerationPending/);
  assert.match(profiles, /profile_coverage_outcome: coverageOutcome/);
  assert.match(profiles, /describeProfileFormatCorrection/);
  assert.match(profiles, /error_tier: 'profiles'/);
  assert.match(profiles, /return loadProfiles\(characterName\);/);
  assert.match(settings, /onTerminal: \(detail\) => \{ profileTerminal = detail; \}/);
  assert.match(settings, /summarizeProfileCompletion/);
  assert.match(settings, /sme_profiles_regenerate_pending/);
  assert.match(settings, /profile_terminal_accounting_reconciles/);
  assert.match(settings, /profile_coverage_complete/);
  for (const file of ['index.js', 'settings.js', 'longterm.js', 'session.js', 'profiles.js']) {
    assert.doesNotMatch(read(file), /\[SmartMemory\]/);
  }
});

test('profile recovery repairs formatting once without replacing source evidence', () => {
  const profiles = read('profiles.js');
  const prompts = read('prompts.js');
  assert.match(profiles, /let parsed = parseProfileOutput\(response, \{ requireAll: true \}\)/);
  assert.match(profiles, /buildProfileFormatRepairPrompt\(response\)/);
  assert.match(profiles, /parseProfileOutput\(repaired, \{ requireAll: true \}\)/);
  assert.match(profiles, /const requestProfile = options\.request \?\? generateMemoryExtract/);
  assert.match(profiles, /format_correction_provider_error/);
  assert.match(profiles, /canonicalizeNarrativeNames\(parsed\[field\], roster\)/);
  assert.match(prompts, /\[PROFILE FORMAT REPAIR\]/);
  assert.match(prompts, /Copy only claims already present/);
});

test('derived resolved summaries have an in-panel review queue', () => {
  const ui = read('ui.js');
  assert.match(ui, /Resolved Arc Summary Review/);
  assert.match(ui, /Review Resolved Summaries/);
  assert.match(ui, /target\.validation_status = approved \? 'approved' : 'rejected'/);
});

test('generated prose rewrites only deterministic card or persona aliases before storage', () => {
  assert.match(read('longterm.js'), /canonicalizeNarrativeNames\(mem\.content, narrativeRoster\)/);
  assert.match(read('session.js'), /canonicalizeNarrativeNames\(mem\.content, canonicalRoster\)/);
});

test('catch-up diagnostics report derived arc-summary verification outcomes', () => {
  const settings = read('settings.js');
  assert.match(settings, /arc_summary_verification: summarizeArcSummaryVerification\(loadArcSummaries\(\), loadArcs\(\)\)/);
  assert.match(settings, /arcResolution: summarizeArcStatusResolution\(loadArcs\(\), runResult\.arcResolution\)/);
  assert.match(settings, /identityResolutionDetails/);
  assert.match(settings, /preverification: \{\}/);
  assert.doesNotMatch(settings, /legacy_unverified/);
});

test('final catch-up reconciliation runs inside the staged transaction and quarantines non-resolved summaries', () => {
  const settings = read('settings.js');
  assert.match(settings, /async function runFinalIntegrityReconciliation/);
  assert.match(settings, /resolution_reclassified/);
  assert.match(settings, /await runFinalIntegrityReconciliation\(characterName\)/);
  assert.match(settings, /finalReconciliation: runResult\.finalReconciliation/);
  assert.match(settings, /profiles: restoredProfiles/);
  assert.match(settings, /prior_fields_preserved/);
});

test('automatic and manual canon generation count only approved derived summaries', () => {
  assert.match(read('index.js'), /loadArcSummaries\(\)\.filter\(isRecordApprovedForPropagation\)\.length/);
  assert.match(read('settings.js'), /verified resolved arc summary/);
  assert.match(read('ui.js'), /loadArcSummaries\(\)\.filter\(isRecordApprovedForPropagation\)\.length/);
});

test('arc resolution is classified before a summary can be generated or an arc removed', () => {
  const arcs = read('arcs.js');
  const prompts = read('prompts.js');
  assert.match(arcs, /export async function classifyArcResolution/);
  assert.match(arcs, /if \(decision\.status !== 'resolved'\)/);
  assert.match(arcs, /if \(decision\.status === 'resolved'\) \{[\s\S]*resolvedArcObjects\.push/);
  assert.match(prompts, /\[ARC RESOLUTION CLASSIFIER\]/);
  assert.match(prompts, /INSUFFICIENT_EVIDENCE/);
});

test('resolved arc summaries use only classifier-linked evidence', () => {
  const arcs = read('arcs.js');
  assert.match(arcs, /const decisionSources = new Set\(resolvedArc\?\.resolution_decision/);
  assert.match(arcs, /filter\(\(scene\) => \(scene\.source_message_indices/);
  assert.match(arcs, /resolution_decision: \{/);
});

test('arc prompts canonicalize deterministic aliases before model generation', () => {
  const arcs = read('arcs.js');
  assert.match(arcs, /const chatHistory = canonicalizeNarrativeNames\(rawChatHistory/);
  assert.match(arcs, /const evidence = canonicalizeNarrativeNames\(rawEvidence, roster\)\.text/);
});

test('protected prompts prohibit aliases, synthetic identities, and premature arc resolution', () => {
  const prompts = read('prompts.js');
  assert.match(prompts, /partial progress, emotional reaction, or new information alone never resolves an arc/);
  assert.match(prompts, /old persona names, inferred surnames, collective labels, or parenthetical identity labels/);
  assert.match(prompts, /Historical source-used names may remain in memory prose only when explicitly present/);
  assert.match(prompts, /structured participant list MUST use canonical roster identities/);
  assert.match(prompts, /Completed confessions, completed decisions, static relationship states/);
  assert.match(prompts, /short-name and full-name variant as separate people/);
  assert.match(prompts, /parenthetical disambiguated names/);
  assert.match(prompts, /export function buildSceneSummaryPrompt/);
  assert.match(read('scenes.js'), /buildSceneSummaryPrompt\(sceneText\.slice/);
});

test('session and scene prompts preserve canonical structured identities', () => {
  const prompts = read('prompts.js');
  assert.match(prompts, /Do not create separate people from case variants, short-name variants/);
  assert.match(prompts, /Historical source-used names may remain in memory prose only when explicitly present/);
  assert.match(prompts, /\[CHARACTERS\][\s\S]*Canonical Name One/);
});

test('epistemic knowledge requires explicit evidence rather than implied certainty', () => {
  const prompts = read('prompts.js');
  const epistemic = read('epistemic.js');
  assert.match(prompts, /\[knows\] requires explicit confirmation/);
  assert.match(prompts, /implication, tone, inference/);
  assert.match(epistemic, /hasUnsupportedKnowledgeQualifier/);
  assert.match(epistemic, /unsupported inference/);
});

test('profiles keep only current, evidence-supported fields', () => {
  const profiles = read('profiles.js');
  const prompts = read('prompts.js');
  assert.match(profiles, /export function retainGroundedProfileFields/);
  assert.match(profiles, /validateCitationSemanticSupport/);
  assert.match(profiles, /field_grounding_rejections/);
  assert.match(profiles, /omitStaleCurrentProfileLines/);
  assert.match(profiles, /retainKnownProfileRelationships/);
  assert.match(profiles, /preserved_prior_fields/);
  assert.match(prompts, /when two facts conflict, use the later active fact/);
});

test('relationship reconciliation merges duplicate canonical pair evidence instead of keeping the first pair only', () => {
  const longterm = read('longterm.js');
  assert.match(longterm, /supporting_source_indices: mergeList/);
  assert.match(longterm, /updatedAt: Math\.max/);
  assert.match(longterm, /Object\.entries\(history\)\.sort/);
  assert.match(longterm, /export function reconcileRelationshipHistoryMap/);
  assert.match(longterm, /const historicalDisplayNames = \[subject, target\]/);
  assert.match(longterm, /historical_display_names: mergeList\(state\.historical_display_names, historicalDisplayNames\)/);
  assert.match(read('ui.js'), /localRelationshipPairsMerged/);
});

test('obsolete derived-summary records are rejected instead of migrated on chat load', () => {
  assert.doesNotMatch(read('arcs.js'), /migrateLegacyArcSummaries/);
  assert.doesNotMatch(read('index.js'), /migrateLegacyArcSummaries/);
  assert.match(read('arcs.js'), /assertCurrentArcSummaryRecord/);
  assert.match(read('arcs.js'), /arc_summary_schema_mismatch/);
});

test('editing a derived arc summary re-verifies it against saved evidence', () => {
  assert.match(read('arcs.js'), /export async function reverifyArcSummary/);
  assert.match(read('ui.js'), /Save & Reverify/);
  assert.match(read('ui.js'), /await reverifyArcSummary\(target\)/);
  assert.match(read('ui.js'), /Reverify All/);
});

test('canonical reconciliation safely rewrites deterministic aliases in existing stored prose', () => {
  const ui = read('ui.js');
  assert.match(ui, /const rewriteStoredNarratives/);
  assert.match(ui, /narrative_rewrites: longtermRewrites \+ finalizedLongtermRewrites \+ sessionRewrites/);
  assert.match(read('profiles.js'), /for \(const field of \['character_state', 'world_state', 'relationship_matrix'\]\)/);
  assert.match(ui, /for \(const \[localName, localRegistry\] of Object\.entries\(meta\.card_local_entities/);
  assert.match(ui, /card_local_reports: localReports/);
  assert.match(ui, /Object\.keys\(meta\.profiles \?\? \{\}\)/);
  assert.match(ui, /profiles_reconciled: profilesReconciled/);
  assert.match(ui, /relationship_stores_reconciled/);
  assert.match(ui, /epistemic_stores_reconciled/);
  assert.match(ui, /synthetic_review_names_removed/);
});

test('historical persona names remain durable aliases of the active persona identity', () => {
  const graph = read('graph-migration.js');
  const canonical = read('canonical-entities.js');
  assert.match(graph, /historical_persona_names/);
  assert.match(graph, /rosterEntry\?\.source === 'user-persona'/);
  assert.match(canonical, /Historical active persona name/);
  assert.match(graph, /flattened_to_active_persona/);
});

test('profile relationship descriptors are independently validated against established pair history', () => {
  const profiles = read('profiles.js');
  const prompts = read('prompts.js');
  assert.match(profiles, /Validate each generated descriptor independently/);
  assert.match(profiles, /unsupported_relationship_descriptor/);
  assert.match(profiles, /controlled_descriptor_synonym/);
  assert.match(profiles, /pair\?\.descriptors\.includes\(token\) \? token/);
  assert.match(profiles, /pair\.descriptors\.join\(', '\)/);
  assert.match(profiles, /extractCardRelationshipFacts/);
  assert.match(profiles, /extractGroundedRelationshipFacts/);
  assert.match(profiles, /mergeRelationshipPairEvidence\(cardPair, historyPair, groundedPair, rawChatPair\)/);
  assert.match(profiles, /priorRelationshipCheck/);
  assert.match(profiles, /relationship_matrix: ''/);
  assert.match(profiles, /never an\s+\/\/ authority for durable relationship labels/);
  assert.doesNotMatch(profiles, /groundedRelationshipRecords = \[\s*\.\.\.longtermMemories,\s*\.\.\.sessionMemories,\s*\.\.\.loadSceneHistory/);
  assert.match(prompts, /RELATIONSHIP HISTORY \(authoritative current descriptors\)/);
  assert.match(prompts, /one or more comma-separated descriptors copied character-for-character/);
  assert.match(prompts, /entity type .* never a relationship status/i);
  assert.match(profiles, /contradictory_state_lines/);
});

test('profile current-state speculation is omitted instead of being stored as fact', () => {
  const profiles = read('profiles.js');
  const prompts = read('prompts.js');
  const settings = read('settings.js');
  assert.match(profiles, /export function omitSpeculativeProfileLines/);
  assert.match(profiles, /speculative_field_rejections/);
  assert.match(profiles, /rumou\?red\|implied\|seems/);
  assert.match(prompts, /Never phrase a current-state claim as speculation/);
  assert.match(settings, /speculative_fields_dropped/);
});

test('profile validation accepts a roster object and provider failures retain safe request diagnostics', () => {
  const profiles = read('profiles.js');
  const generate = read('generate.js');
  const settings = read('settings.js');
  assert.match(profiles, /function rosterEntries\(roster\)/);
  assert.match(profiles, /rosterEntries\(roster\)/);
  assert.match(profiles, /getCanonicalRosterPeople/);
  assert.match(generate, /sme_request_diagnostics/);
  for (const field of ['endpoint_category', 'model_name', 'message_roles', 'first_role', 'last_role', 'adjacent_same_role_messages_merged', 'stop_field_present', 'sanitized_provider_error', 'prompt_fingerprint', 'structured_output_expected']) {
    assert.match(generate, new RegExp(field));
  }
  assert.match(generate, /estimated_input_tokens/);
  assert.match(generate, /likely_cause/);
  assert.match(settings, /providerFailures/);
});

test('run completion distinguishes operational success from tier-quality degradation', () => {
  const settings = read('settings.js');
  assert.match(settings, /quality: \{ status: 'clean', reasons: \[\] \}/);
  assert.match(settings, /session_provenance_quarantine_majority/);
  assert.match(settings, /resolved_arcs_without_persisted_summaries/);
  assert.match(settings, /quality: runResult\.quality/);
  assert.match(settings, /Data quality degraded:/);
});

test('final catch-up stage order builds scenes before one complete arc pass and reconciliation', () => {
  const settings = read('settings.js');
  const sceneStage = settings.indexOf("setStatusMessage('Detecting scene breaks...')");
  const arcStage = settings.indexOf('await extractArcs(allMessages, characterName');
  const profileStage = settings.indexOf('const profiles = await generateProfiles(name, () => ctrl.catchUpCancelled, {');
  const reconcileStage = settings.indexOf('await runFinalIntegrityReconciliation(characterName)');
  const stagedCommit = settings.lastIndexOf('commitRunTransaction(finalTransaction)');
  assert.ok(sceneStage >= 0 && sceneStage < arcStage);
  assert.ok(arcStage < profileStage && profileStage < reconcileStage);
  assert.ok(reconcileStage < stagedCommit);
  assert.doesNotMatch(settings, /await extractArcs\(chunk, characterName/);
});

test('final arc extraction bounds long chats and exports request diagnostics', () => {
  const arcs = read('arcs.js');
  const settings = read('settings.js');
  assert.match(arcs, /export function selectArcExtractionWindow\(messages, tokenBudget\)/);
  assert.match(arcs, /getMemoryInputBudget\(responseLength\) \* 0\.7/);
  assert.match(arcs, /omittedMessages: Math\.max\(0, eligible\.length - kept\.length\)/);
  assert.match(settings, /arcExtraction: runResult\.arcExtraction/);
  assert.match(settings, /provider_failures: runResult\.providerFailures/);
});

test('late catch-up stages isolate non-critical failures and retain diagnostics', () => {
  const scenes = read('scenes.js');
  const settings = read('settings.js');
  assert.match(scenes, /const aText = String\(a \?\? ''\)/);
  assert.match(scenes, /Scene similarity embeddings unavailable; using text fallback/);
  assert.match(scenes, /detectSceneBreakAI\(messageText, previousMessageText, onError = null\)/);
  assert.match(settings, /runNonfatalPresentationTask/);
  assert.match(settings, /final reconciliation error/);
  assert.match(settings, /reconciliationSnapshot/);
  assert.match(settings, /commitMemorizeDiagnostics/);
  assert.match(settings, /observeMemorizeDiagnostics/);
  assert.doesNotMatch(settings, /latestExportDiagnostics\s*=\s*diagnostics\s*;/);
  assert.match(read('memorize-diagnostic-publication.js'), /final_persistence_error/);
  assert.match(read('memorize-diagnostic-publication.js'), /fatal_run_error_count/);
  assert.match(settings, /normalizeRunStatusReport/);
  assert.match(settings, /scene_detection_candidate_fallbacks/);
  assert.match(settings, /warningsSuppressed/);
  assert.match(settings, /warnings_suppressed/);
});

test('completed-run lifecycle, severity UI, and targeted repair share one classifier', () => {
  const settings = read('settings.js');
  const html = read('settings.html');
  const css = read('style.css');
  const status = read('run-status-utils.js');
  assert.match(settings, /normalizeRunStatusReport/);
  assert.match(settings, /Object\.assign\(diagnostics, normalizeRunStatusReport\(diagnostics\)\)/);
  assert.doesNotMatch(settings, /catchUpErrorCount > 0\s*\?\s*\(runResult\.completedChunks/);
  assert.match(html, /id="sme_run_outcome_summary"/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(css, /sme_outcome_success/);
  assert.match(css, /sme_outcome_warning/);
  assert.match(css, /sme_outcome_error/);
  assert.match(settings, /Retry \$\{eligible\.length\} Failed Memory Extraction/);
  assert.match(status, /terminal_unresolved_obligations/);
  assert.match(status, /finalization_committed/);
  assert.match(status, /Completed with \$\{unresolvedCount\} error/);
});

test('final reconciliation builds a persona-aware roster that includes approved chat-local characters', () => {
  const ui = read('ui.js');
  const canonical = read('canonical-entities.js');
  const settings = read('settings.js');
  assert.match(ui, /const context = getContext\(\);/);
  assert.match(ui, /buildCanonicalRoster\(context, \{\s*includeChatLocalApproved: true,\s*runtimeSnapshot,\s*\}\)/);
  assert.match(canonical, /export function buildCanonicalRoster/);
  assert.match(canonical, /scope\.activePersona/);
  assert.match(canonical, /source: 'user-persona'/);
  assert.match(settings, /power_user\.personas/);
  assert.match(settings, /user_avatar/);
  assert.match(settings, /getLivePersonaCaptureContext\(catchUpContext\)/);
  assert.match(settings, /finalReconciliation\.attempted = \(ctrl\.catchUpCancelled \|\| resumableFinalizationFailure\) \? 0 : 1/);
  assert.match(settings, /finalReconciliation\.completed = 1/);
  assert.match(settings, /finalReconciliation\.rolled_back = true/);
  assert.match(settings, /active_persona_stable_id_present/);
  assert.match(settings, /active_persona_snapshot_present/);
  assert.match(settings, /active_persona_roster_entry_present/);
  assert.match(settings, /active_persona_roster_entry_missing/);
  assert.match(ui, /relationshipIntegrityErrors/);
});

test('arc panel refresh has its own canonical roster outside final reconciliation', () => {
  const ui = read('ui.js');
  const renderer = ui.slice(ui.indexOf('export function updateArcsUI()'), ui.indexOf('export function updateProfilesUI'));
  assert.match(renderer, /const roster = buildCanonicalRoster\(ctx/);
  assert.match(renderer, /const arcs = loadArcs\(\{ roster \}\)/);
  assert.doesNotMatch(renderer, /finalizedRoster/);
});

test('known structural relationship roles survive a profile-model omission without fabricated descriptors', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /not_generated_role_structurally_present/);
  assert.match(profiles, /generatedRelationshipTargets/);
  assert.match(profiles, /descriptive_field_generated: false/);
  assert.match(profiles, /generated_and_resolved/);
});

test('explicit named family facts are persisted as typed Relationship History evidence before profile validation', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /persistExplicitFamilyRelationshipFacts/);
  assert.match(profiles, /extractExplicitNamedFamilyCandidates\(rawChatMessages\)/);
  assert.match(profiles, /upgradesGenericParent/);
  assert.match(profiles, /conflicting_family_role/);
  assert.match(profiles, /relationship_type_source: upgradesGenericParent/);
  assert.match(profiles, /saveRelationshipHistory\(characterName, relationshipHistory\)/);
});

test('explicit card twin facts become a safe sibling role only with explicit card gender evidence', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /sibling\|sister\|brother\|twin/);
  assert.match(profiles, /relationshipType\.toLowerCase\(\) !== 'twin'/);
  assert.match(profiles, /gender\|sex/);
  assert.match(profiles, /\? 'sister' : 'sibling'/);
});

test('scene diagnostics export the canonical analysis separately from retained raw run history', () => {
  const settings = read('settings.js');
  assert.match(settings, /scene_stability_analysis/);
  assert.match(settings, /canonical comparison object/);
});

test('final diagnostics retain rejected identity candidates and a successful arc outcome', () => {
  const settings = read('settings.js');
  const arcs = read('arcs.js');
  const ui = read('ui.js');
  assert.match(settings, /arcExtraction\.terminal_outcome/);
  assert.doesNotMatch(settings, /arcExtraction\.terminalOutcome/);
  assert.match(arcs, /completed_with_candidates/);
  assert.match(arcs, /completed_no_candidates/);
  assert.match(ui, /rejected_unsafe_merges/);
  assert.match(ui, /unsafe_merge_candidates_rejected/);
  assert.match(ui, /review_items_created/);
  assert.match(settings, /sme_reconciliation_diagnostics/);
  assert.match(settings, /A rollback reverses durable changes, not the compact evidence/);
  assert.match(settings, /finalReconciliation\.unsafe_merge_candidates_rejected/);
  assert.match(settings, /finalReconciliation\.safe_merge_candidates_completed/);
});

test('exact identity reconciliation refuses a different scoped target before any merge', () => {
  const graph = read('graph-migration.js');
  const settings = read('settings.js');
  assert.match(graph, /stored_card_id_name_conflict/);
  assert.match(graph, /exact_target_name_mismatch/);
  assert.match(graph, /source_target_name_equal/);
  assert.match(graph, /Exact canonical card match rejected because source and proposed target are different canonical identities/);
  assert.match(graph, /validateExactCanonicalProposal/);
  assert.match(graph, /Authoritative card self-resolution/);
  assert.match(graph, /Never search neighbouring/);
  assert.match(settings, /Finalize the one canonical arc outcome before evaluating quality/);
  assert.ok(settings.indexOf('Finalize the one canonical arc outcome before evaluating quality') < settings.indexOf('const qualityReasons = []'));
});

test('final integrity aggregates logical review patterns and classifies text-link repairs', () => {
  const ui = read('ui.js');
  const settings = read('settings.js');
  const graph = read('graph-migration.js');
  assert.match(settings, /logical_review_items/);
  assert.match(settings, /unsafe identity merge pattern/);
  assert.match(settings, /source_store.*source_record_id/);
  assert.match(settings, /terminal_key/);
  assert.match(settings, /makeTerminalObservationKey/);
  assert.match(settings, /missing_terminal_keys/);
  assert.doesNotMatch(settings, /\['no_text_identity_mismatches'/);
  assert.doesNotMatch(ui, /text_link_repair_counters/);
  assert.match(ui, /entity_link_repairs/);
  assert.match(ui, /structurallySupported/);
  assert.match(ui, /identity_integrity_status = 'repaired'/);
  assert.match(ui, /persona_aliases_already_resolved/);
  assert.match(ui, /const normalizeIdentityName =/);
  assert.match(graph, /isEntityRolePlaceholder/);
  assert.match(graph, /role_placeholder_entity/);
});

test('repair diagnostics are idempotent and scene boundaries retain their source', () => {
  const ui = read('ui.js');
  const settings = read('settings.js');
  assert.match(ui, /identity_link_repair_audit/);
  assert.match(ui, /duplicate_observations_suppressed/);
  assert.match(ui, /reobserved_previously_quarantined/);
  assert.match(ui, /actual_logical_mutations_this_run/);
  assert.match(ui, /actual_physical_store_mutations_this_run/);
  assert.match(settings, /heuristic_break_candidates/);
  assert.match(settings, /boundary_candidates_evaluated/);
  assert.match(settings, /average_candidates_per_request/);
  assert.match(settings, /detectSceneBreakAIBatch\(aiCandidates/);
  assert.match(settings, /batch_size_target: 12/);
  assert.match(read('scenes.js'), /export async function detectSceneBreakAIBatch/);
  assert.doesNotMatch(read('scenes.js'), /legacy_indexed_lines|recoveredLegacyLines/);
  assert.match(read('scenes.js'), /recovered_after_smaller_batch_retry/);
  assert.match(read('scenes.js'), /smaller_batch_retries/);
  assert.match(read('scenes.js'), /candidate_dispositions/);
  assert.match(read('scenes.js'), /terminal_outcome/);
  assert.match(read('prompts.js'), /Return ONLY this JSON object/);
  assert.match(read('prompts.js'), /candidate_id/);
  assert.match(read('prompts.js'), /REQUESTED_CANDIDATE_IDS/);
  assert.match(read('prompts.js'), /CANDIDATE_ID:/);
  assert.match(read('prompts.js'), /Confidence is optional/);
  assert.match(read('scenes.js'), /confidence_missing/);
  assert.match(read('prompts.js'), /buildSceneDetectBatchPrompt/);
  assert.match(settings, /ai_breaks_added/);
  assert.match(settings, /final_break_indices/);
  assert.match(settings, /scene_boundary_source/);
  assert.match(settings, /boundary_source: boundarySource/);
  assert.match(settings, /fallback_breaks_added/);
  assert.match(settings, /ai_decisions_invalid/);
  assert.match(settings, /attempt_invalid_decisions/);
  assert.match(settings, /ai_result_disposition === 'missing_ai_decision'/);
  assert.match(settings, /ai-batch-recovered/);
  assert.match(settings, /ai_breaks_rejected_by_deterministic_gate/);
  assert.match(settings, /evaluateDeterministicSceneGate/);
  assert.match(settings, /deterministic-positive-rescue/);
  assert.match(settings, /scene_transition_evaluation/);
  assert.match(settings, /observed_state_delta/);
  assert.match(read('scene-gate-utils.js'), /deterministic_positive_rescue_eligible/);
  assert.match(read('scene-gate-utils.js'), /accepted_deterministic_positive_rescue/);
  assert.match(read('scene-gate-utils.js'), /gate_evidence/);
  assert.match(read('scene-gate-utils.js'), /gate_input_hash/);
  assert.match(settings, /minimum_length_rejections/);
  assert.match(settings, /terminal_break_disposition === 'rejected_deterministic_gate'/);
  assert.match(settings, /initial_ai_break_proposals/);
  assert.match(settings, /terminal_break_accounting_reconciled/);
  assert.match(settings, /gate_signal_counts/);
  assert.match(settings, /first_pass_logical_mutations/);
  assert.match(settings, /second_pass_logical_mutations/);
  assert.match(settings, /stale_references_after_second_pass/);
  assert.match(settings, /candidate_context_hashes/);
  assert.match(settings, /candidate_context_hash_summary_source/);
  assert.match(settings, /candidate_context_summary_consistent/);
  assert.doesNotMatch(settings, /legacy_candidate_context_hash_summary|candidate_context_summary_migration/);
  assert.match(read('scene-stability-utils.js'), /gate_snapshot_coverage_by_run/);
  assert.match(settings, /request_efficiency_history/);
  assert.match(settings, /prior_request_metric_unavailable/);
  assert.match(settings, /boundary_comparison/);
  assert.match(read('scene-stability-utils.js'), /shifted_boundaries/);
  assert.match(read('scene-stability-utils.js'), /comparison_tolerance_messages: tolerance/);
  assert.match(read('scene-gate-utils.js'), /terminal_break_disposition: 'accepted_final_break'/);
  assert.match(settings, /gate_rejections_by_reason/);
  assert.match(settings, /comparablePriorRun/);
  assert.match(settings, /prompt_shape_hash === sceneAudit\.prompt_shape_hash/);
  assert.match(read('scenes.js'), /adaptive_batch_adjustments/);
  assert.match(read('scenes.js'), /adaptive_ceiling_effectiveness/);
  assert.match(read('scenes.js'), /batch_size_observations/);
  assert.match(read('scenes.js'), /recommended_operating_batch_size/);
  assert.match(read('scenes.js'), /highest_size_with_any_full_success/);
  assert.match(read('scenes.js'), /qualified_stability_status/);
  assert.match(read('profiles.js'), /descriptor_direction_policy/);
  assert.match(read('profiles.js'), /reverse_pair_evidence_checked/);
  assert.match(read('profiles.js'), /deduplicateRelationshipEvidence/);
  assert.match(read('profiles.js'), /family_role_evidence_deduplication/);
  assert.match(read('profiles.js'), /typed_card_facts_unique/);
  assert.match(read('profiles.js'), /typed_role_fact_persisted/);
  assert.match(read('profiles.js'), /descriptor_only_record_present/);
  assert.match(read('profiles.js'), /parent_role_source_audit/);
  assert.match(read('profiles.js'), /relationship_history_counts/);
  assert.match(read('profiles.js'), /reverse_pair_evidence_count/);
  assert.match(read('profiles.js'), /unresolved_no_explicit_evidence/);
  assert.match(read('profiles.js'), /trace_validation/);
  assert.match(read('profiles.js'), /parent_role_without_explicit_source/);
  assert.match(read('profiles.js'), /subject_canonical_id/);
  assert.match(read('profiles.js'), /target_canonical_id/);
  assert.match(read('profiles.js'), /coreference_observation_missing_canonical_participant/);
  assert.match(settings, /family_role_persistence_summary/);
  assert.match(settings, /family_role_trace_validation_failures/);
  assert.match(settings, /relationship_history_counts/);
  assert.match(settings, /profile_relationship_quality_breakdown/);
  assert.match(settings, /profile_relationship_placeholders_dropped/);
  assert.match(read('ui.js'), /repair_recurrence_source/);
  assert.match(read('scenes.js'), /root_batch_summary/);
  assert.match(read('scenes.js'), /attempt_level_confidence_observations/);
  assert.match(read('scenes.js'), /terminal_candidate_confidence_outcomes/);
  assert.doesNotMatch(read('scenes.js'), /confidence_outcomes_scope|terminal_candidate_confidence_outcomes_scope/);
  assert.match(read('scenes.js'), /adaptive_request_summary/);
  assert.doesNotMatch(read('scenes.js'), /\b(?:adaptive_root_requests|multi_candidate_provider_requests)\b/);
  assert.match(read('scenes.js'), /confidence_invalid/);
  assert.match(read('scenes.js'), /confidence_not_returned/);
  assert.match(settings, /data_quality_status/);
  assert.match(settings, /operational_status/);
  assert.match(settings, /maintenance_actions/);
  assert.match(read('graph-migration.js'), /entity_link_provenance/);
  assert.doesNotMatch(read('graph-migration.js'), /legacy:\$\{normalized\.id\}/);
  assert.doesNotMatch(read('graph-migration.js'), /creation_method: 'unknown_legacy'/);
  assert.match(read('graph-migration.js'), /link_created_run_id/);
  assert.match(read('graph-migration.js'), /creation_method/);
  assert.match(read('longterm.js'), /entity_link_stage \?\?= 'longterm_extraction'/);
  assert.match(read('session.js'), /entity_link_stage \?\?= 'session_extraction'/);
  assert.match(read('scenes.js'), /entity_creation_method \?\?= 'scene_participant'/);
  assert.match(read('arcs.js'), /entity_creation_method \?\?= 'arc_participant'/);
  assert.match(read('epistemic.js'), /entity_creation_method \?\?= 'perspective_subject'/);
  assert.match(ui, /invalid_links_created_current_run/);
  assert.match(ui, /invalid_links_repaired_final_stage/);
  assert.match(ui, /current_run_stage_trace/);
  assert.match(settings, /scene_comparison_tolerance/);
  assert.match(read('scene-stability-utils.js'), /current_ai_decision/);
  assert.match(read('scene-stability-utils.js'), /current_gate_result/);
  assert.match(settings, /makeSceneStabilitySnapshot/);
  assert.match(settings, /scene_stability_history/);
  assert.match(settings, /slice\(-3\)/);
});

test('final diagnostics separate historic identity review items and report one truthful stale-reference reason', () => {
  const settings = read('settings.js');
  const ui = read('ui.js');
  assert.match(settings, /identity_review: \{ existing_at_start:/);
  assert.doesNotMatch(settings, /identity_review: \{ existing_at_start: settings\./);
  assert.match(settings, /created_this_run/);
  assert.match(settings, /stale_entity_references_remaining/);
  assert.doesNotMatch(settings, /cross_store_stale_entity_references/);
  assert.match(ui, /repaired_stale_entity_references/);
  assert.match(ui, /reference_field_path/);
  assert.match(ui, /repair_result: target \? 'rewritten' : 'not_safe_to_infer'/);
  assert.match(ui, /referenceRedirects/);
  assert.match(ui, /reference_rewrite_revision/);
  assert.match(ui, /final_audit_revision/);
});

test('profile section totals derive once from terminal profile attempts', () => {
  const settings = read('settings.js');
  const profiles = read('profiles.js');
  assert.match(settings, /runResult\.profiles\.attempts\.reduce/);
  assert.match(profiles, /character_state_detected/);
  assert.match(profiles, /relationship_matrix_detected/);
  assert.match(profiles, /controlled_descriptor_synonym/);
});

test('profile disposition counters are derived once from field_validation', () => {
  const settings = read('settings.js');
  const profileStage = settings.slice(settings.indexOf('// Generate character & world profiles once'), settings.indexOf('// Re-injection and panel refresh'));
  assert.match(profileStage, /field_validation is the sole accumulator/);
  assert.match(profileStage, /relationship_conflicts_dropped = runResult\.profiles\.fields\.dropped_conflict/);
  assert.match(profileStage, /prior_fields_preserved = runResult\.profiles\.fields\.preserved_prior/);
});

test('profile relationship diagnostics retain terminal descriptor and field outcomes separately', () => {
  const profiles = read('profiles.js');
  const settings = read('settings.js');
  assert.match(profiles, /profile_descriptor_traces/);
  assert.match(profiles, /profile_descriptor_terminal_outcomes/);
  assert.match(profiles, /profile_field_terminal_outcomes/);
  assert.match(profiles, /sister\|brother\|mother\|father/);
  assert.match(profiles, /pair\.descriptors\.length \|\| pair\.relationship_type/);
  assert.match(profiles, /accepted_exact/);
  assert.match(profiles, /accepted_normalized_synonym/);
  assert.match(profiles, /saved_with_partial_descriptors/);
  assert.match(profiles, /dropped_no_supported_descriptors/);
  assert.match(profiles, /rejectedDescriptorsInSavedFields/);
  assert.match(settings, /unsupported model-generated relationship descriptor/);
  assert.match(settings, /unsupported model-generated relationship field/);
});

test('grounded relationship parsing accepts explicit named possessive facts with provenance', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /grounded_source_evidence/);
  assert.match(profiles, /relationship_type_source_ids/);
  assert.match(profiles, /Kyler is Taylor's sister/);
  assert.match(profiles, /Taylor's sister is Kyler/);
  assert.match(profiles, /Do not resolve pronouns here/);
});

test('explicit card-owner family facts retain source provenance and target-relative role direction', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /Mother of Alex Rivera and Jamie Rivera/);
  assert.match(profiles, /isPersonaFact \? 'persona' : 'card'/);
  assert.match(profiles, /relationshipTypeForProfileTarget/);
  assert.match(profiles, /profile_to_target_inverted/);
  assert.match(profiles, /candidate_evidence/);
  assert.match(profiles, /rejected_evidence/);
  assert.match(profiles, /terminal_outcome/);
  assert.match(profiles, /relationship_type_candidate_evidence/);
  assert.match(profiles, /relationship_type_rejected_evidence/);
  assert.match(profiles, /explicit_named_chat_participant/);
  assert.match(profiles, /explicit_grounded_participant/);
  assert.match(profiles, /same bounded message/);
  assert.match(profiles, /const parentPair/);
  assert.doesNotMatch(profiles, /sharedSurname/);
  assert.match(profiles, /Never complete one parent's name from the other's surname/);
  assert.match(profiles, /same-message possessive kinship/);
  assert.match(profiles, /nearest explicit name supplies the antecedent/);
  assert.match(profiles, /grounded-entity-registry/);
  assert.match(profiles, /relationshipRoster/);
  assert.match(profiles, /return stored \? normalizeProfileRoleDescriptorSeparation/);
  assert.match(profiles, /const staged =\s*normalizeProfileRoleDescriptorSeparation\(profiles\)\.profile/);
  assert.match(profiles, /prepareFeaturePersistenceCommand/);
  assert.match(profiles, /metadata\.profiles\[characterName\] = staged/);
  assert.match(profiles, /rejected_placeholder/);
  assert.match(profiles, /placeholder_relationship_descriptor/);
});

test('profile relationship validation can use bounded raw-chat speaker context', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /extractRawChatRelationshipFacts/);
  assert.match(profiles, /grounded_raw_chat_evidence/);
  assert.match(profiles, /persona_fact/);
  assert.match(profiles, /relationship_evidence_coverage/);
  assert.match(profiles, /source_precedence: \['card_fact', 'persona_fact', 'approved_relationship_history', 'grounded_source_evidence', 'grounded_raw_chat_evidence'\]/);
  assert.ok(profiles.includes("you\\\\s+are|you're|you've\\\\s+been"));
  assert.match(profiles, /nearestNamedRosterPeople/);
  assert.match(profiles, /Do not turn \*ungrounded\* possessive family pronouns/);
  assert.match(profiles, /named subject and a same-message, explicit named antecedent/);
  assert.match(profiles, /rawChatMessages = profileContext\.chat \?\? \[\]/);
  assert.match(profiles, /relationshipHistory, relationshipRoster, groundedRelationshipRecords, rawChatMessages/);
});

test('profile relationship validation merges a typed direct fact with descriptor-only history', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /mergeRelationshipPairEvidence/);
  assert.match(read('profile-role-utils.js'), /without letting descriptors hide a role/);
  assert.match(profiles, /cardPair, historyPair, groundedPair, rawChatPair/);
  assert.match(profiles, /Normalize per token/);
});

test('model-generated relationship descriptors cannot create a canonical family type', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /not a canonical family type by itself/);
  assert.match(profiles, /relationshipTypeForProfileTarget/);
  assert.match(profiles, /includes\(pair\?\.relationship_type\)/);
  assert.match(read('profile-role-utils.js'), /CANONICAL_RELATIONSHIP_ROLE_TOKENS/);
  assert.match(profiles, /CANONICAL_RELATIONSHIP_ROLE_TOKENS/);
});

test('explicit grounded in-law types are supported without family-graph inference', () => {
  const profiles = read('profiles.js');
  assert.match(profiles, /sister-in-law\|brother-in-law\|sibling-in-law/);
  assert.match(profiles, /grounded_source_evidence/);
});

test('entity repair status counts current durable mutations separately from repeated observations', () => {
  const ui = read('ui.js');
  const settings = read('settings.js');
  assert.match(ui, /actual_logical_mutations_this_run/);
  assert.match(ui, /repair_origin_summary/);
  assert.match(ui, /repair_recurrence_groups/);
  assert.match(ui, /origin_classification/);
  assert.match(settings, /repair_history/);
  assert.match(settings, /repair_volume_changed/);
  assert.match(settings, /repair_volume_delta/);
  assert.match(ui, /physical_store_mutations_this_run/);
  assert.match(ui, /const directRewriteKey/);
  assert.match(ui, /entityLinkRepairs\.actual_logical_mutations_this_run\+\+/);
  assert.match(ui, /reconciliation_write_accounting/);
  assert.match(ui, /summarizeCardLocalMemoryChanges/);
  assert.match(ui, /reobserved_already_repaired/);
  assert.match(ui, /reobserved_previously_quarantined/);
  assert.match(ui, /link_created_run_id/);
  assert.match(ui, /source_candidate_id/);
  assert.match(settings, /entityLinkRepairs\.actual_logical_mutations_this_run/);
  assert.match(settings, /const integrityRepairs = runResult\.finalReconciliation/);
});

test('developer tooling exposes a provider-free canonical idempotence check', () => {
  const settings = read('settings.js');
  const html = read('settings.html');
  assert.match(settings, /forceIdempotenceCheck/);
  assert.match(settings, /if \(isCatchUpRunning\(\)\) return;/);
  assert.match(settings, /#sme_cancel_catch_up'\)\.hide\(\)\.prop\('disabled', false\)/);
  assert.match(settings, /Completion must become observable before optional runtime cleanup/);
  assert.match(settings, /cleanupMemorizeRuntime\(controllerRuntime/);
  assert.match(settings, /Cleanup warning \(\$\{warning\.resource_name\}/);
  assert.match(settings, /#sme_run_idempotence_check'\)\.prop\('disabled', true\)/);
  assert.match(settings, /#sme_run_idempotence_check'\)\.prop\('disabled', false\)/);
  assert.match(settings, /renderIdempotenceResult\(savedResult\);\s*\$\('#sme_export_diagnostics'\)\.prop\('disabled', !getExportableDiagnostics\(\)\);/s);
  assert.match(settings, /ctrl\.extractionRunning = false;\s*ctrl\.compactionRunning = false;\s*catchUpUiRunning = false;\s*ctrl\.catchUpCancelled = false;\s*ctrl\.catchUpStopReason = null;\s*await cleanupMemorizeRuntime\(controllerRuntime/s);
  assert.match(settings, /Every catch-up needs one local stabilization audit/);
  assert.match(settings, /automatic_post_catchup_stabilization/);
  assert.match(settings, /automatic_stabilization_hash_timeline/);
  assert.match(settings, /automatic_stabilization_component_hash_diff/);
  assert.match(settings, /automatic_stabilization_interpass_diff/);
  assert.match(settings, /Automatic stabilization converged/);
  assert.match(settings, /single_staged_precommit_comparison/);
  assert.match(settings, /automatic_stabilization: runResult\.finalReconciliation/);
  assert.match(settings, /manual_idempotence: catchUpContext\.chatMetadata/);
  assert.match(settings, /final_scene_boundary_evidence/);
  assert.match(settings, /cluster_members_accounting_reconciled/);
  assert.match(settings, /finalReconciliation\.stabilization/);
  assert.match(settings, /manual_developer_idempotence_check/);
  assert.match(settings, /Verbose logging increases local diagnostics only/);
  assert.match(settings, /Comparison available:/);
  assert.match(settings, /result\.final_state_audit = secondPass\.integrity_audit/);
  assert.match(settings, /reconciliation\.integrity_audit = result\.integrity_audit/);
  assert.match(settings, /final_state_consistency/);
  assert.match(settings, /finalReconciliation\.final_state_consistency = reconciliation\.final_state_consistency/);
  assert.match(settings, /developer_manual_command/);
  assert.match(settings, /#sme_run_idempotence_check/);
  assert.match(settings, /developer_idempotence_check/);
  assert.match(settings, /deriveIdempotenceResult/);
  assert.match(settings, /deriveAutomaticStabilizationResult/);
  assert.match(settings, /unaccounted_mutations_after_second_pass/);
  assert.match(settings, /unsafe_merge_candidates_after_second_pass === 0/);
  assert.match(settings, /unresolved_integrity_failures_after_second_pass === 0/);
  assert.match(settings, /maximumStabilizationPasses/);
  assert.match(settings, /automatic_stabilization_passes/);
  assert.match(settings, /literal_second_pass_logical_mutations/);
  assert.match(settings, /final_verification_pass_logical_mutations/);
  assert.doesNotMatch(settings, /second_pass_compatibility_semantics/);
  assert.doesNotMatch(settings, /automatic_stabilization_second_pass_writes/);
  assert.match(settings, /literal_pass_2_writes/);
  assert.match(settings, /Automatic stabilization converged on pass/);
  assert.match(settings, /final verification pass produced/);
  assert.match(settings, /stabilization_dependency_trace/);
  assert.match(settings, /post_automatic_manual_maintenance_diff/);
  assert.match(settings, /post_automatic_manual_dependency_trace/);
  assert.match(settings, /canonical_persona_context = cloneSerializableDomain\(canonicalRuntimeContext/);
  assert.match(settings, /second_pass_input_hash: finalVerificationComparison\.first_hash/);
  assert.match(settings, /second_pass_output_hash: finalVerificationComparison\.second_hash/);
  assert.match(read('ui.js'), /getFinalizedCanonicalPersonaContext\(context\)/);
  assert.match(settings, /post_finalization_precommit/);
  assert.match(settings, /post_automatic_finalization_dependency_trace/);
  assert.match(settings, /preCommitAutomaticReconciliation = await runFinalIntegrityReconciliation/);
  assert.match(settings, /scene_boundary_source_audit/);
  assert.match(settings, /provider_proposal: candidate\.decision === true \? 'break' : 'no_break'/);
  assert.match(settings, /final_source: candidate\.deterministic_positive_rescue_used/);
  assert.match(settings, /scene_rejected_break_audit/);
  assert.match(settings, /grounded_explicit_transition_support/);
  assert.match(settings, /grounded_implied_transition_support/);
  assert.match(settings, /idempotence_result_lifecycle/);
  assert.match(settings, /buildIdempotenceLifecycleLedger/);
  assert.match(settings, /idempotence_lifecycle_ledger/);
  assert.match(settings, /developer_idempotence_check = finalResult/);
  assert.match(settings, /durable_state_hash_before/);
  assert.match(settings, /function snapshotIdempotenceDurableState/);
  assert.match(settings, /cloneSerializableDomain\(state/);
  assert.match(settings, /durableStateAfterFirstPass = snapshotIdempotenceDurableState\(metadataAfterFirstPass\)/);
  assert.match(settings, /durableStateAfterSecondPass = snapshotIdempotenceDurableState\(metadataAfterSecondPass\)/);
  assert.doesNotMatch(read('ui.js'), /applyGraphDefaults\(record\)/);
  assert.match(read('ui.js'), /deriveDurableWriteAccounting/);
  assert.match(read('ui.js'), /durable_write_trace/);
  assert.doesNotMatch(read('ui.js'), /normalize_graph_defaults/);
  assert.match(read('idempotence-utils.js'), /metadata_only_changes/);
  assert.match(read('profiles.js'), /profile_relationship_self_targets_rejected/);
  assert.match(read('profiles.js'), /rejected_self_relationship_target/);
  assert.match(settings, /renderIdempotenceResult/);
  assert.match(settings, /Second pass:/);
  assert.match(settings, /stale_reference_summary/);
  assert.match(settings, /Remaining reference categories:/);
  assert.match(html, /id="sme_run_idempotence_check"/);
  assert.match(html, /id="sme_idempotence_result"/);
  assert.match(html, /without provider calls/);
  const idempotenceStart = settings.indexOf('async function runFinalIntegrityReconciliation');
  const idempotenceRunner = settings.slice(idempotenceStart, settings.indexOf('return result;', idempotenceStart) + 'return result;'.length);
  assert.doesNotMatch(idempotenceRunner, /generateMemoryExtract|detectSceneBreak|generateProfiles|extractAndStoreMemories/);
});

test('tagged extraction prompts use one canonical cited modifier grammar', () => {
  const prompts = read('prompts.js');
  assert.match(prompts, /\[type:score:expiration:entity=Name\/type:sources=0,2\]/);
  assert.match(prompts, /sources field is mandatory/i);
  assert.match(prompts, /one equals sign after each key/);
  const sessionPrompt = prompts.slice(prompts.indexOf('export function buildSessionExtractionPrompt'), prompts.indexOf('// ---- Scene break detection'));
  const longtermPrompt = prompts.slice(prompts.indexOf('export function buildExtractionPrompt'), prompts.indexOf('// ---- Supersession confirmation'));
  assert.doesNotMatch(`${sessionPrompt}\n${longtermPrompt}`, /:source=/);
});

test('recovered Session failures are historical while exhausted candidates remain safe notices', () => {
  const settings = read('settings.js');
  assert.match(settings, /session_malformed_provider_output_recovered/);
  assert.match(settings, /all affected obligations recovered automatically/);
  assert.match(settings, /severity: Number\(providerAttemptSummary.*historical_recovered/s);
  assert.match(settings, /generation_quality_status: projectedOperationalStatus !== 'completed'/);
  assert.match(settings, /not_evaluated_incomplete/);
  assert.match(settings, /completed_recovered_errors/);
  assert.match(settings, /session_candidate_provenance_safely_rejected/);
  assert.match(settings, /persisted_ungrounded_records: 0/);
});

test('chat load restores diagnostics export availability from persisted metadata', () => {
  const index = read('index.js');
  assert.match(index, /restoredDiagnostics/);
  assert.match(index, /restoredFreshStartAudit/);
  assert.match(index, /restoredDeveloperCheck/);
  assert.match(index, /#sme_export_diagnostics'\)\.prop\('disabled', !\(restoredDiagnostics \|\| restoredFreshStartAudit \|\| restoredDeveloperCheck\)\)/);
});

test('scene provider attempts use globally unique parented request lineage and reconciled counters', () => {
  const scenes = read('scenes.js');
  const settings = read('settings.js');
  assert.match(scenes, /next_attempt_id/);
  assert.match(scenes, /request_attempt_id/);
  assert.match(scenes, /root_batch_id/);
  assert.match(scenes, /parent_attempt_id/);
  assert.match(scenes, /initial_batch_requests/);
  assert.match(scenes, /partial_retry_requests/);
  assert.match(scenes, /single_candidate_retry_requests/);
  assert.match(scenes, /partial_response_recovery/);
  assert.match(scenes, /provider_omitted_candidate_decisions/);
  assert.match(scenes, /describeTargetedProviderRecovery/);
  assert.match(settings, /recovered_decision_retained_final_boundary/);
  assert.match(settings, /recovered_decision_did_not_retain_final_boundary/);
  assert.match(scenes, /format_repair_requests/);
  assert.match(scenes, /total_provider_requests/);
});

test('final reconciliation uses one cross-store entity merge operation before structured-store repair', () => {
  const graph = read('graph-migration.js');
  const ui = read('ui.js');
  const settings = read('settings.js');
  assert.match(graph, /export function mergeCanonicalEntityAcrossStores/);
  assert.match(graph, /Different authoritative character cards cannot merge/);
  assert.match(graph, /card-backed identity cannot merge with an unrelated grounded NPC/);
  assert.match(graph, /A persisted card ID is authoritative/);
  assert.match(graph, /split\(\/\\s\+\(\?:&\|and\)\\s\+\/i\)/);
  assert.match(graph, /both sides independently resolve/);
  assert.match(graph, /card_local_entities/);
  assert.match(graph, /card_local_memories/);
  assert.match(graph, /old_canonical_id/);
  assert.match(graph, /replacement_canonical_id/);
  assert.match(graph, /references_rewritten/);
  assert.match(ui, /mergeCanonicalEntityAcrossStores\(merge\.sourceId, merge\.targetId, context\)/);
  assert.match(ui, /malformedSelfCardIdentitiesCleared/);
  assert.match(ui, /exact_grounded_name_cross_store_type_normalization/);
  assert.match(ui, /liveRegistryIds/);
  assert.match(ui, /normalizePersonaReference/);
  assert.match(ui, /\^\(\?:persona:\)\+\/i/);
  assert.match(ui, /getFinalizedCanonicalPersonaContext\(context\)/);
  assert.match(ui, /summarizeCanonicalPersonaContext\(runtimeSnapshot\)/);
  assert.match(ui, /reconcileCanonicalEntityRegistry\(sessionEntities, context, sessionMemories, \{ runtimeSnapshot \}\)/);
  assert.match(ui, /reconcileEpistemicCanonicalNames\(storeName, \{ runtimeSnapshot \}\)/);
  assert.match(ui, /registry_reconciliation_context_trace/);
  assert.match(ui, /fallback_used_in_mainline: false/);
  assert.match(graph, /memories = \[\], \{ runtimeSnapshot = null \} = \{\}/);
  assert.match(graph, /buildCanonicalRoster\(context, \{ runtimeSnapshot \}\)/);
  assert.match(read('epistemic.js'), /reconcileEpistemicCanonicalNames\(characterName, \{ runtimeSnapshot = null \} = \{\}\)/);
  assert.match(settings, /persona_reconciliation_input_comparison/);
  assert.match(settings, /registry_reconciliation_context_trace/);
  assert.match(settings, /automatic_context_fingerprint/);
  assert.match(settings, /manual_context_fingerprint/);
  assert.match(ui, /runtimeSnapshot,/);
  assert.match(ui, /registryGroups\.flat\(\)\.flatMap/);
  assert.match(ui, /integrity_audit/);
  assert.match(ui, /stale_entity_references/);
  assert.match(ui, /blocked_unsafe_identity_merges/);
  assert.match(ui, /reserve an unsafe rollback for a corrupted card-backed record/);
  assert.match(ui, /getRelationshipHistoryPair,/);
  assert.match(ui, /classifyRelationshipPairSafety\(key, state, finalizedRoster\)/);
  assert.match(ui, /state-ledger/);
  assert.match(ui, /_canonical_card_id/);
  assert.match(ui, /resolvedReviewItemsRemoved/);
  assert.match(ui, /targetExists/);
  assert.match(settings, /finalReconciliation\.integrity_audit/);
  assert.match(settings, /unsafe_identity_merge_blocked/);
  assert.match(settings, /resolved_review_items_removed/);
  assert.match(settings, /unresolved_review_categories/);
});

test('final reconciliation canonicalizes scene and arc participant lists while retaining historical display names', () => {
  const ui = read('ui.js');
  const settings = read('settings.js');
  assert.match(ui, /const rewriteParticipantLists/);
  assert.match(ui, /display_name_at_time/);
  assert.match(ui, /participant_lists_rewritten/);
  assert.match(ui, /unresolvedRelationshipPairKeyRecords/);
  assert.match(ui, /safety\.reason/);
  assert.match(ui, /historical_persona_alias_records_retained/);
  assert.match(ui, /Imported-chat author recovery deliberately retains its stable/);
  assert.match(settings, /participant_lists_rewritten/);
  assert.match(settings, /persona_roster_size/);
  assert.doesNotMatch(settings, /participantListsRewritten|personaRosterSize/);
});

test('automatic reconciliation rebuilds the finalized roster before durable narrative, participant, and profile rewrites', () => {
  const ui = read('ui.js');
  const profiles = read('profiles.js');
  assert.match(ui, /const finalizedRoster = buildCanonicalRoster\(context, \{/);
  assert.match(ui, /const finalizedLongtermRewrites = await rewriteFinalizedStoredNarratives/);
  assert.match(ui, /const finalizedSessionRewrites = await rewriteFinalizedStoredNarratives/);
  assert.match(ui, /canonicalizeStructuredParticipants\(original, finalizedRoster\)/);
  assert.match(ui, /reconcileProfileCanonicalNames\(profileName, \{ roster: finalizedRoster, runtimeSnapshot \}\)/);
  assert.match(ui, /loadArcs\(\{ roster: finalizedRoster \}\)/);
  assert.match(ui, /saveArcs\(arcs, \{ roster: finalizedRoster \}\)/);
  assert.match(ui, /passed_from_outer_finalized_roster/);
  assert.match(profiles, /reconcileProfileCanonicalNames\(characterName, \{ roster = null, runtimeSnapshot = null \} = \{\}\)/);
  assert.match(profiles, /const canonicalRoster = roster \?\? buildCanonicalRoster/);
  assert.match(read('arcs.js'), /export function loadArcs\(\{ roster = null \} = \{\}\)/);
});

test('relationship reconciliation requires stable canonical participants and preserves combined legacy evidence', () => {
  const longterm = read('longterm.js');
  const ui = read('ui.js');
  assert.match(longterm, /classifyRelationshipPairSafety\(key, state, roster\)/);
  assert.match(longterm, /manual_approval_state/);
  assert.match(longterm, /descriptor_removals/);
  assert.match(ui, /persistentRelationshipPairsMerged/);
  assert.match(longterm, /quarantined_unresolved_identity/);
  assert.match(longterm, /excluded_from_injection: true/);
  assert.match(longterm, /compactRelationshipProvenance/);
  for (const field of ['supporting_source_indices', 'supporting_source_ranges', 'latest_update_indices', 'latest_update_range', 'representative_support_indices', 'representative_support_ranges', 'historical_evidence_count', 'historical_evidence_digest', 'provenance_audit']) {
    assert.match(longterm, new RegExp(field));
  }
  for (const field of ['source_record_ids', 'parent_memory_ids', 'evidence_ranges', 'manual_edits', 'validation_issues']) {
    assert.match(longterm, new RegExp(`${field}: mergeList`));
  }
});

test('session extraction repairs citation-only omissions once and never persists uncited candidates', () => {
  const session = read('session.js');
  const prompts = read('prompts.js');
  const settings = read('settings.js');
  assert.match(prompts, /Every output item MUST include one or more source message indices/);
  assert.match(session, /SESSION CITATION REPAIR/);
  assert.match(session, /session-citation-repair-single-candidate/);
  assert.match(session, /citation_repair_adaptive_retry/);
  assert.match(session, /pretty-printed array/);
  assert.match(session, /Do not add, remove, reword, or combine memories/);
  assert.match(session, /const citedCandidates = parsedCandidates\.filter/);
  assert.match(session, /recoverMalformedTaggedOutput/);
  assert.match(session, /malformed_output_repartition/);
  assert.match(settings, /sessionExtraction: \{/);
  assert.match(settings, /session_malformed_provider_output/);
  for (const disposition of ['accepted_validated', 'accepted_after_citation_repair', 'missing_provenance', 'semantic_support_rejected', 'malformed_candidate', 'duplicate_same_pass', 'duplicate_existing']) {
    assert.match(settings, new RegExp(disposition));
    assert.match(session, new RegExp(`recordDisposition\\('${disposition}'`));
  }
  for (const providerOutcome of ['provider_or_parser_error', 'provider_returned_none']) assert.match(settings, new RegExp(providerOutcome));
  assert.match(session, /rejectedByValidation/);
  assert.match(session, /session_citation_pipeline/);
  assert.match(session, /candidate_terminal_records/);
  assert.match(session, /candidate_id/);
  assert.match(session, /parsedCandidateCount - terminalCandidateCount/);
  assert.match(settings, /sessionTerminalTotal/);
  assert.match(settings, /name !== 'provider_returned_none'/);
  assert.match(settings, /terminalReconciled/);
  for (const repairField of ['repairEligible', 'repairProviderError', 'repairReturnedNone', 'repairMalformed', 'repairStillInvalid', 'repairSemanticallyUnsupported', 'repairAccepted']) {
    assert.match(settings, new RegExp(repairField));
  }
});

test('resolved arc classifications receive one traceable terminal summary outcome', () => {
  const arcs = read('arcs.js');
  const settings = read('settings.js');
  assert.match(arcs, /traceArcTerminal/);
  for (const status of ['generator_none', 'preverification_rejected', 'verification_ambiguous', 'verification_unsupported', 'provider_error', 'persisted']) {
    assert.match(arcs, new RegExp(`'${status}'`));
  }
  assert.match(settings, /arcPipeline: \{ classifiedResolved: 0/);
  assert.match(settings, /arcPipeline: runResult\.arcPipeline/);
  assert.match(settings, /arcExtraction: \{ attempted: 0/);
  assert.match(arcs, /arcExtraction\.provider_error/);
  assert.doesNotMatch(arcs, /arcExtraction\.(?:providerError|acceptedOpenThreads|participantRepairs)/);
  assert.match(arcs, /malformed_request/);
});

test('catch-up metadata writers cannot bypass staged saving', () => {
  const transaction = read('catchup-transaction.js');
  const writerFiles = [
    'longterm.js',
    'session.js',
    'arcs.js',
    'state-ledger.js',
    'scenes.js',
    'epistemic.js',
    'profiles.js',
    'canon.js',
    'compaction.js',
    'graph-migration.js',
  ];

  assert.match(transaction, /function belongsToActiveTransaction\(context\)/);
  assert.match(transaction, /context\.chatMetadata === activeContext\.chatMetadata/);
  assert.match(transaction, /\(context\.chatId \?\? null\) === \(activeContext\.chatId \?\? null\)/);
  assert.doesNotMatch(transaction, /context === activeContext \|\| activeTransaction/);
  for (const file of writerFiles) {
    const source = read(file);
    assert.match(source, /saveChatMetadata/);
    assert.doesNotMatch(source, /context\.saveMetadata/);
  }
});

test('scene archive: retention, injection, provenance, and audit use separate current settings', () => {
  const settings = read('settings.js');
  const scenes = read('scenes.js');
  const ui = read('ui.js');
  assert.match(settings, /scene_archive_max: 100/);
  assert.match(settings, /scene_inject_count: 5/);
  assert.doesNotMatch(settings, /const hadSceneInjectCount/);
  assert.doesNotMatch(settings, /scene_max_history/);
  assert.match(settings, /Scenes: \$\{sceneAudit\.candidates\} detected/);
  assert.match(scenes, /trimSceneArchive/);
  assert.match(scenes, /selectScenesForInjection\([\s\S]*settings\.scene_inject_count/);
  assert.match(scenes, /prepareFeaturePersistenceCommand/);
  assert.match(scenes, /metadata\.sceneHistory = staged/);
  assert.match(scenes, /metadata\.sceneHistory = before/);
  assert.match(ui, /sme_jump_scene/);
  assert.match(ui, /sme_resummarize_scene/);
  assert.match(ui, /source_start_index/);
  assert.match(settings, /isDuplicateScene\(sceneResult\.summary\)/);
  assert.match(settings, /character_participants: sceneResult\.characterParticipants/);
  assert.match(settings, /sceneResult\?\.summary/);
  assert.match(scenes, /canonicalizeStructuredParticipants/);
});

test('cross-tier grounding: scenes, arcs, profiles, and epistemic entries validate before injection', () => {
  const scenes = read('scenes.js');
  const arcs = read('arcs.js');
  const profiles = read('profiles.js');
  const epistemic = read('epistemic.js');
  for (const source of [scenes, arcs, profiles, epistemic]) assert.match(source, /validateGeneratedRecord/);
  assert.match(scenes, /history\.filter\(isGeneratedRecordApproved\)/);
  assert.match(arcs, /isGeneratedRecordApproved\(a\)/);
  assert.match(profiles, /!isGeneratedRecordApproved\(profiles\)/);
  assert.match(epistemic, /loadEpistemicKnowledge\(characterName\)\.filter\(isGeneratedRecordApproved\)/);
});

test('integrity round: primary provenance is prepared before verification and consolidation flattens temporary parents', () => {
  const longterm = read('longterm.js');
  const session = read('session.js');
  const validation = read('record-validation.js');
  assert.match(longterm, /applyDirectProvenance\(parsed, sourceMessages, provenanceWindowStart/);
  assert.match(session, /const sourceMessages = recentMessages\.filter\(\(m\) => m\.mes && !m\.is_system\)/);
  assert.match(session, /applyDirectProvenance\(citedCandidates, sourceMessages, provenanceWindowStart/);
  assert.match(validation, /prepareRecordForValidation/);
  assert.match(validation, /flattenConsolidationProvenance/);
  assert.match(validation, /disposable extraction candidates/);
});

test('integrity round: secondary evidence promotes entities and canonical reconciliation runs automatically', () => {
  const longterm = read('longterm.js');
  const epistemic = read('epistemic.js');
  const graph = read('graph-migration.js');
  const ui = read('ui.js');
  assert.match(epistemic, /A named, approved epistemic record is independent grounded evidence/);
  assert.match(epistemic, /resolveEntityNames\(entry, names/);
  assert.match(epistemic, /subject_canonical_card_id/);
  assert.match(epistemic, /target_canonical_card_id/);
  assert.match(epistemic, /subject_display_name_at_time/);
  assert.match(epistemic, /const resolvedTarget = resolveCanonicalCharacterName\(targetName, roster\)/);
  assert.match(ui, /subject_canonical_card_id/);
  assert.match(ui, /target_canonical_card_id/);
  assert.match(ui, /store: `epistemic:\$\{storeName\}`/);
  assert.match(longterm, /Relationship History is independently grounded evidence/);
  assert.match(longterm, /reconcileCanonicalEntityRegistry\(entityRegistry, getContext\(\), finalActive\)/);
  assert.ok(
    longterm.indexOf('const relHistory = loadRelationshipHistory(characterName);')
      < longterm.indexOf('for (const [pairKey, relationship] of Object.entries(relHistory))'),
    'Relationship history must remain available to the later promotion pass.',
  );
  assert.match(graph, /e\.memory_ids\.length > 0 \|\| \(e\.source_record_ids\?\.length/);
  assert.match(graph, /export function compactEntityProvenance/);
  assert.match(graph, /representative_evidence_ranges/);
  assert.match(graph, /function buildMergeDecision/);
  assert.match(graph, /exact_card_name_assertion_failed/);
  assert.match(ui, /allowed_cross_store_representation/);
  assert.match(ui, /Store-local representations are allowed/);
  assert.match(ui, /unrelated_store_maintenance_warning/);
  assert.match(read('canonical-entities.js'), /Relationship History represents two individual people/);
  assert.match(longterm, /Relationship display labels conflict with their stored canonical identity IDs/);
  assert.match(read('arcs.js'), /Direct evidence means messages actually supplied to this provider call/);
  assert.match(read('arcs.js'), /inherited_source_ranges/);
  assert.match(read('profiles.js'), /dropped_invalid_label/);
  assert.match(read('prompts.js'), /\[EntityName\]: \["exact descriptor", "second exact descriptor"\]/);
  assert.match(read('prompts.js'), /CHARACTER CARD RELATIONSHIP FACTS \(highest priority\)/);
  assert.match(read('profiles.js'), /extractCardRelationshipFacts\(roster\)/);
  assert.match(read('canonical-entities.js'), /relationshipFactExcerpt/);
  assert.match(longterm, /const sessionEntityRegistry = loadSessionEntityRegistry\(\)/);
  assert.match(longterm, /\[\.\.\.entityRegistry, \.\.\.sessionEntityRegistry\]/);
  assert.match(read('settings.js'), /const terminalsBySource = new Map\(\)/);
  assert.match(read('settings.js'), /missing_source_record_id/);
  assert.match(read('settings.js'), /maintenance_actions/);
  assert.match(read('settings.js'), /entity_links_repaired/);
  assert.match(ui, /card_identity_mismatches/);
  assert.match(ui, /authoritative_name: authoritative\.canonicalName/);
  assert.match(ui, /text_identity_mismatches/);
  assert.match(ui, /Suppressed an entity link that lacked a finalized authoritative registry target/);
  assert.match(read('graph-migration.js'), /manual_identity_decision/);
  assert.match(ui, /userApproved: true/);
  assert.match(ui, /requiresIdentityConfirmation/);
  assert.match(ui, /Use Rename instead when the entities are not the same person/);
  assert.match(ui, /Authoritative card or persona identity/);
  assert.match(ui, /Rename the source character card or persona instead/);
  assert.match(graph, /off-roster ID as a generic NPC/);
  assert.match(graph, /left\.id && right\.id && left\.id !== right\.id/);
  assert.match(ui, /unrelated_store_integrity/);
  assert.match(ui, /not reconciled as part of this chat's/);
});

test('integrity round: resolved arcs inherit evidence, profiles fail safely, and short summaries stay factual', () => {
  const arcs = read('arcs.js');
  const profiles = read('profiles.js');
  const epistemic = read('epistemic.js');
  const prompts = read('prompts.js');
  assert.match(arcs, /derivation_type: 'resolved-arc-summary'/);
  assert.match(arcs, /parent_arc_id: result\.parentArcId/);
  assert.match(profiles, /preserving the prior profile/);
  assert.match(profiles, /evidence_ids/);
  assert.match(profiles, /resolution\.status === 'ambiguous' \|\| resolution\.status === 'rejected'/);
  assert.match(epistemic, /\['ambiguous', 'rejected'\]\.includes\(subject\.status\)/);
  assert.doesNotMatch(prompts.slice(prompts.indexOf('export function buildSummaryPrompt'), prompts.indexOf('// ---- Short-term: progressive update')), /Next Beat/);
  assert.doesNotMatch(prompts.slice(prompts.indexOf('export function buildSummaryPrompt'), prompts.indexOf('// ---- Short-term: progressive update')), /User's Direction/);
  const arcPrompt = prompts.slice(prompts.indexOf('export function buildArcSummaryPrompt'));
  assert.match(arcPrompt, /Do not introduce new people/);
  assert.match(arcPrompt, /\[CANONICAL PARTICIPANTS\]/);
});

test('operational workflow: Memorize Chat has a no-save workload preview and exports compact diagnostics', () => {
  const settings = read('settings.js');
  const html = read('settings.html');
  assert.match(html, /sme_preview_catch_up/);
  assert.match(html, /sme_export_diagnostics/);
  assert.match(html, /sme_catch_up_eta/);
  assert.match(settings, /Preview complete - no memories or entities were saved/);
  assert.match(settings, /Preview is a fast provider preflight/);
  assert.match(settings, /const longterm = await extractAndStoreMemories/);
  assert.match(settings, /catch_up_diagnostics/);
  assert.match(settings, /source_start_index/);
  assert.match(settings, /parser_debris_cleanup/);
  assert.match(settings, /raw provider output/);
  assert.match(settings, /reconcileCanonicalEntities\(characterName(?:, \{ reconciliationStage: '(?:first|second)_pass' \})?\)/);
  assert.match(settings, /identityResolution/);
  assert.match(settings, /Estimated total time remaining/);
  assert.match(settings, /catch_up_timing_history/);
  assert.match(settings, /Finalizing: /);
  assert.match(settings, /finalization_phase_durations/);
  assert.match(settings, /finalizationEtaRefreshTimer/);
  assert.match(settings, /15_000/);
  assert.match(settings, /deferred-transition-alignment/);
  assert.match(read('scene-gate-utils.js'), /shouldDeferSceneBoundaryToNextMessage/);
  assert.match(settings, /aiRequestedBreak: settings\.scene_ai_detect \? aiRequestedBreak : heuristicBreak/);
});

test('profile prompt requires exact authoritative descriptors and family traces explain withheld roles', () => {
  const prompts = read('prompts.js');
  const profiles = read('profiles.js');
  assert.match(prompts, /comma-separated descriptors copied character-for-character/);
  assert.match(prompts, /Do not invent synonyms/);
  assert.match(profiles, /withheld_missing_grounded_evidence/);
  assert.match(profiles, /action_needed/);
  assert.match(read('settings.js'), /role_resolution_status: trace\.role_resolution_status/);
});

test('page-instance accounting spans source work, finalization, export, and completed-run cleanup', () => {
  const settings = read('settings.js');
  assert.match(settings, /reconcilePageRunInstance\(metadata, checkpoint, priorMarker, pageInstanceId,[\s\S]*startupEvidence/);
  assert.match(settings, /updateActivePageMarker\(checkpoint, 'source_extraction', 'in_flight'\)/);
  assert.match(settings, /updateActivePageMarker\(checkpoint, key, 'in_flight'\)/);
  assert.match(settings, /page_run_lifecycle: summarizePageRunLifecycle/);
  assert.match(settings, /clearPageRunMarker\(localStorage, pageRunScope\(catchUpContext\), catchUpRunId\)/);
  assert.match(read('idempotence-utils.js'), /'page_run_lifecycle', 'live_memory_health'/);
});

test('compaction records observed responses separately from interrupted requests', () => {
  const compaction = read('compaction.js');
  const settings = read('settings.js');
  assert.match(compaction, /state: 'in_flight', response_present: null/);
  assert.match(compaction, /state: 'response_observed', response_present: Boolean\(result\?\.trim\(\)\)/);
  assert.match(settings, /observed_empty_response_after_bounded_retry/);
  assert.match(settings, /compaction_request_audit: runResult\.compactionRequestAudit/);
});

test('scene recovery diagnostics distinguish response presence from parser failure', () => {
  const scenes = read('scenes.js');
  const settings = read('settings.js');
  assert.match(scenes, /response_present/);
  assert.match(scenes, /parser_failure_reason/);
  assert.match(scenes, /empty_provider_response/);
  assert.match(settings, /completed_with_deterministic_fallbacks/);
  assert.match(settings, /code: 'scene_detection_candidate_fallbacks',[\s\S]*severity: 'notice'/);
});

test('short-term compaction retries a genuine empty response once', () => {
  const compaction = read('compaction.js');
  assert.match(compaction, /shortterm_compaction_adapted_empty_retry/);
  assert.match(compaction, /after one bounded retry/);
});

test('trusted OpenAI-compatible DNS endpoints may stream directly with a proxy fallback', () => {
  const generate = read('generate.js');
  const settings = read('settings.js');
  const html = read('settings.html');
  assert.match(settings, /openai_compat_direct_streaming: false/);
  assert.match(settings, /sme_openai_compat_direct_streaming/);
  assert.match(html, /Use direct streaming for this trusted endpoint/);
  assert.match(generate, /openai_compat_direct_streaming === true/);
  assert.match(generate, /Direct streaming endpoint unavailable; falling back to SillyTavern proxy/);
  assert.match(generate, /responseStreams = false/);
});

test('Memorize Chat feeds active Long-Term and Session extraction health into the live health card', () => {
  const settings = read('settings.js');
  const ui = read('ui.js');
  assert.match(settings, /function createLiveHealth\(context, tier, messages, triggerReason = 'manual_extract_now'\)/);
  assert.match(settings, /createLiveHealth\(\s*catchUpContext, 'longterm', chunk, 'memorize_chat_catch_up'\)/);
  assert.match(settings, /createLiveHealth\(catchUpContext, 'session', chunk, 'memorize_chat_catch_up'\)/);
  assert.match(settings, /updateLiveMemoryHealthUI\(\);/);
  assert.match(ui, /last_extraction_event\?\.source_range/);
  assert.match(ui, /latest injection/);
  assert.match(ui, /preparing request/);
});

test('dry run: primary extraction returns grounded candidates before persistence', () => {
  const longterm = read('longterm.js');
  const session = read('session.js');
  assert.match(longterm, /if \(options\.dryRun\) \{/);
  assert.match(session, /if \(options\.dryRun\) \{/);
  assert.match(longterm, /dryRun: true/);
  assert.match(session, /validation_issues/);
});

test('dry run: story arc candidates are analyzed before any arc-save path', () => {
  const arcs = read('arcs.js');
  const settings = read('settings.js');
  assert.match(arcs, /if \(options\.dryRun\) \{/);
  assert.match(arcs, /resolved_candidates/);
  assert.match(settings, /extractArcs\(messages, characterName, null, \{ dryRun: true \}\)/);
});

test('secondary tiers: relationship history, State Ledger, and canon use approved evidence only', () => {
  const relationships = read('longterm.js');
  const ledger = read('state-ledger.js');
  const canon = read('canon.js');
  assert.match(relationships, /relationshipRecord\.supporting_source_indices/);
  assert.match(relationships, /isGeneratedRecordApproved\(state\)/);
  assert.match(ledger, /source_message_indices: sourceMessageIndices/);
  assert.match(ledger, /Object\.entries\(ledger\)\.filter\(\(\[, fields\]\) => isGeneratedRecordApproved\(fields\)\)/);
  assert.match(canon, /allArcSummaries\.filter\(isRecordApprovedForPropagation\)/);
  assert.match(canon, /isGrounded\(m\)/);
});

test('chat-local cleanup: Forget This Chat and Fresh Start remove every chat-local store', () => {
  const settings = read('settings.js');
  const freshStartState = read('fresh-start-state.js');
  const canon = read('canon.js');
  for (const key of ['card_local_memories', 'card_local_relationships', 'card_local_epistemic', 'card_local_entities', 'card_local_canon']) {
    assert.match(settings, new RegExp(`'${key}'`));
  }
  assert.match(settings, /clearChatLocalCharacterData\(context\);/);
  assert.match(settings, /for \(const memberName of freshStartCharacterNames\)/);
  assert.match(freshStartState, /'provider_completion_journal'/);
  assert.match(canon, /metadata\?\.\[META_KEY\]\?\.card_local_canon/);
  assert.doesNotMatch(canon, /metadata\?\.\[MODULE_NAME\]\?\.card_local_canon/);
});

test('Fresh Start refreshes cleared personal prompt slots before updating token usage', () => {
  const settings = read('settings.js');
  const freshStartState = read('fresh-start-state.js');
  const projections = read('memorize-projections.js');
  const freshStart = settings.slice(settings.indexOf("$('#sme_fresh_start_button')"), settings.indexOf('// ---- Embedding deduplication'));
  assert.match(freshStart, /freshStartCharacterNames/);
  assert.match(freshStart, /for \(const memberName of freshStartCharacterNames\)/);
  assert.match(freshStart, /clearCharacterMemories\(memberName\)/);
  assert.match(freshStart, /await clearProfiles\(memberName\)/);
  assert.match(freshStart, /clearCharacterDurableDataForFreshStart\(memberName\)/);
  assert.match(freshStart, /clearFreshStartRunMetadata\(context, freshStartCharacterNames\)/);
  assert.match(freshStart, /latestExportDiagnostics = null/);
  assert.match(freshStart, /refreshTargetedReplayUI\(\);/);
  assert.match(freshStart, /updateLiveMemoryHealthUI\(\);/);
  assert.match(freshStart, /updateContinuityHealthUI\(\);/);
  assert.match(freshStart, /fresh_start_postcondition_audit/);
  assert.match(freshStart, /current_chat_identity_reviews_removed/);
  assert.match(freshStart, /sme_export_diagnostics/);
  assert.match(settings, /preRunFreshStartAudit/);
  assert.match(settings, /catch_up_recovery: recovery/);
  assert.match(projections, /createCompactFailureDiagnostics\(current, createdAt\)/);
  assert.match(projections, /provider_calls_during_audit: 0/);
  assert.match(freshStartState, /'entity_redirects'/);
  assert.match(freshStartState, /'developer_idempotence_check'/);
  assert.match(freshStartState, /'live_memory_health'/);
  assert.match(freshStartState, /'targeted_extraction_replay'/);
  assert.match(settings, /removeAttr\('aria-label'\)/);
  assert.match(settings, /\$headerStatus\.removeClass\('sme_status_warning sme_status_error'\)/);
  assert.match(settings, /remainingReviewQueue/);
  assert.doesNotMatch(freshStart, /group\.disabled_members/);
  assert.match(freshStart, /clearChatLocalCharacterData\(context\);/);
  assert.match(freshStart, /injectRelationshipHistory\(characterName\)/);
  assert.match(freshStart, /injectEpistemicKnowledge\(characterName, characterName\)/);
  assert.match(freshStart, /injectCanon\(characterName\)/);
  assert.ok(freshStart.indexOf('injectRelationshipHistory(characterName)') < freshStart.indexOf('updateTokenDisplay()'));
});

test('arc diagnostics distinguish staged candidates from durable final arcs', () => {
  const arcs = read('arcs.js');
  const settings = read('settings.js');
  assert.match(arcs, /persisted_final_arcs/);
  assert.match(arcs, /rejected_before_persistence/);
  assert.match(arcs, /retainedFinalNew/);
  assert.match(settings, /summarizeArcRecordAccounting/);
  assert.match(settings, /arc_record_accounting/);
  assert.match(settings, /authoritative_records/);
  assert.match(settings, /accounting_reconciled/);
});

test('long-chat scene prefilter requires transition evidence and never promotes cadence alone', () => {
  const scenes = read('scenes.js');
  assert.match(scenes, /Cadence is observability only/);
  assert.match(scenes, /directContinuation/);
  assert.match(scenes, /cadence_checkpoints_rejected_locally/);
  assert.match(scenes, /Do not promote ordinary arrival\/departure verbs by themselves/);
  assert.doesNotMatch(scenes, /const strong =[^\n]*arrived at/);
});

test('session provenance maps prompt-visible messages and repairs partial citation omissions', () => {
  const session = read('session.js');
  assert.match(session, /const sourceMessages = recentMessages\.filter/);
  assert.match(session, /const uncitedCandidates = parsedCandidates\.filter/);
  assert.match(session, /repairEligibleCount = uncitedCandidates\.length/);
  assert.match(session, /applyDirectProvenance\(citedCandidates, sourceMessages/);
  assert.match(session, /provenanceMapping/);
  assert.match(session, /originalsByExactRecord/);
  assert.match(session, /parserRecoveries/);
  assert.match(session, /citation_repair_matching/);
  assert.match(session, /The stored candidate is authoritative/);
  assert.match(session, /parseRepairAssociations/);
  assert.match(session, /JSON\.parse\(line\)/);
  assert.match(session, /_repair_association_only/);
  assert.match(session, /contentRewritesIgnored/);
  assert.match(session, /The stored candidate is authoritative/);
  // Per-chunk diagnostics run even if a provider returns NONE or no repair
  // candidates, so this counter must be declared outside the response branch.
  assert.match(session, /let claimHashRecoveries = 0;/);
});

test('changing the Short-Term Memory budget reinjects the current summary before refreshing token usage', () => {
  const settings = read('settings.js');
  const budgetHandler = settings.slice(
    settings.indexOf("$('#sme_compaction_response_length')"),
    settings.indexOf("$('#sme_compaction_template')"),
  );
  assert.match(budgetHandler, /injectSummary\(\$\('#sme_current_summary'\)\.val\(\)\)/);
  assert.match(budgetHandler, /injectSummary\(\$\('#sme_current_summary'\)\.val\(\)\);\s*updateTokenDisplay\(\);/);
});

test('manual budget allocation uses visible injected usage plus headroom and includes Short-Term Memory', () => {
  const settings = read('settings.js');
  const html = read('settings.html');
  assert.match(settings, /function allocateBudgetsFromCurrentUsage/);
  assert.match(settings, /getTierTrimStats\(tier\.promptKey\)\?\.injected/);
  assert.match(settings, /roundToFifty\(injected \* 1\.1\)/);
  assert.match(settings, /getTierTrimStats\(PROMPT_KEY_SHORT\)\?\.injected/);
  assert.match(settings, /roundToFifty\(shortTermInjected \* 1\.1\)/);
  assert.match(settings, /#sme_allocate_budgets_from_usage/);
  assert.match(html, /Allocate Budgets From Current Usage/);
});

test('entity safeguards: reconciliation reports decisions, retains review candidates, and preserves aliases on rename', () => {
  const graph = read('graph-migration.js');
  const ui = read('ui.js');
  assert.match(graph, /rejected_unsafe_merges/);
  assert.match(graph, /unsafe_merge_candidates_rejected/);
  assert.match(graph, /rejected_unsafe_identity_merge/);
  assert.match(graph, /candidate_normalized_name/);
  assert.match(graph, /identity_review_queue/);
  assert.match(graph, /unmatched_review/);
  assert.match(graph, /grounded_unknown_preserved/);
  assert.match(ui, /currentLiveRecordIds/);
  assert.match(ui, /identity_review_impact/);
  assert.match(ui, /ambiguous_short_alias.*live_links_affected === 0/s);
  assert.match(ui, /unrelatedStoreScopeAudit/);
  assert.match(ui, /unrelated_store_scope_audit/);
  const rename = graph.slice(graph.indexOf('export function renameEntityById'), graph.indexOf('export function deleteEntityById'));
  assert.match(rename, /aliases = \[\.\.\.new Set\(\[\.\.\.\(entity\.aliases \?\? \[\]\), oldName\]\)\]/);
  assert.match(rename, /if \(conflict\) return \{ renamed: false/);
  assert.match(rename, /Use Merge instead/);
  assert.match(graph, /function hasAuthoritativeIdentity/);
  assert.match(rename, /hasAuthoritativeIdentity\(entity\)/);
  assert.match(rename, /Rename the character card or persona instead/);
  assert.match(graph, /authoritative character type/);
  assert.match(graph, /retained from their authoritative source/);
  assert.match(read('ui.js'), /Authoritative card and persona entities cannot be deleted here/);
  assert.match(graph, /function canAbsorbSourceIntoTarget/);
  assert.match(graph, /Merge the candidate into the card instead/);
  assert.match(read('ui.js'), /Keep it as the merge target and merge the candidate into it instead/);
  const mergeById = graph.slice(graph.indexOf('function mergeInRegistry'), graph.indexOf('export function mergeEntitiesById'));
  assert.match(mergeById, /source_record_ids = \[\.\.\.new Set/);
  assert.match(mergeById, /Object\.assign\(target, compactEntityProvenance\(target\)\)/);
  const nameMerge = graph.slice(graph.indexOf('export function mergeEntitiesByName'), graph.indexOf('// ---- Character card entity seeding'));
  assert.match(nameMerge, /const safety = safeCanonicalMerge\(source, target, roster\)/);
  assert.match(nameMerge, /An authoritative card or persona identity cannot be renamed by a name-based merge/);
});

test('review UI: grounding and identity reviews use dialogs that clean up without closing the extensions panel', () => {
  const ui = read('ui.js');
  const scenes = read('scenes.js');
  const arcs = read('arcs.js');
  assert.match(ui, /sme_open_review_queue/);
  assert.match(ui, /dialog\.showModal\(\)/);
  assert.match(ui, /dialog\.addEventListener\('close', \(\) => dialog\.remove\(\)/);
  assert.match(ui, /event\.stopPropagation\(\)/);
  assert.match(ui, /Review identity candidates/);
  assert.match(ui, /Suggested canonical identity/);
  assert.match(ui, /Evidence records/);
  assert.match(scenes, /recordIdentityReviewCandidate/);
  assert.match(arcs, /recordIdentityReviewCandidate/);
});

test('per-character policies: full, chat-local, read-only, and disabled policies remain available', () => {
  const settings = read('settings.html');
  for (const policy of ['full', 'chat_local', 'read_only', 'disabled']) {
    assert.match(settings, new RegExp(`value="${policy}"`));
  }
  const longterm = read('longterm.js');
  assert.match(longterm, /CHARACTER_MEMORY_POLICIES\.READ_ONLY, CHARACTER_MEMORY_POLICIES\.DISABLED/);
  assert.match(longterm, /CHARACTER_MEMORY_POLICIES\.CHAT_LOCAL/);
});

test('Prompt Studio assignment labels stay beside their matching dropdowns and identify the selected character', () => {
  const html = read('settings.html');
  const assignments = html.slice(html.indexOf('Preset assignments'), html.indexOf('Prompt Preset'));
  assert.ok(assignments.indexOf('sme_prompt_global_profile') < assignments.indexOf('sme_prompt_chat_profile'));
  assert.ok(assignments.indexOf('sme_prompt_chat_profile') < assignments.indexOf('sme_prompt_character_profile'));
  assert.match(assignments, /sme_prompt_character_profile_label/);
  const settings = read('settings.js');
  assert.match(settings, /#sme_prompt_character_profile_label'\)\.text\(characterName \? `Character: \$\{characterName\}`/);
  const css = read('style.css');
  assert.match(css, /\.sme_prompt_assignment_row \{[\s\S]*grid-template-columns/);
});

test('Prompt Studio offers a read-only live inspector built from current evidence and the scoped effective prompt', () => {
  const html = read('settings.html');
  const settings = read('settings.js');
  const promptConfig = read('prompt-config.js');
  assert.match(html, /sme_prompt_inspect_live/);
  assert.match(settings, /getLivePromptInspection/);
  assert.match(settings, /LIVE PROMPT INSPECTOR/);
  assert.match(promptConfig, /export function getLivePromptInspection/);
  assert.match(promptConfig, /applyPromptOverride\(prompt, task, activeCharacter\)/);
  assert.match(promptConfig, /buildCanonicalRoster\(context\)/);
});

test('live prompt inspection preserves protected Session, Arc, and Profile contracts after scoped composition', () => {
  const promptConfig = read('prompt-config.js');
  const prompts = read('prompts.js');
  const arcs = read('arcs.js');
  assert.match(promptConfig, /buildSessionExtractionPrompt\(chat, session, longterm, roster\)/);
  assert.match(promptConfig, /buildArcExtractionPrompt\(chat, arcs\.map[\s\S]*roster\)/);
  assert.match(promptConfig, /buildProfileGenerationPrompt\(activeCharacter, longterm, session, registry, roster, relationships\)/);
  assert.match(promptConfig, /return \{\s+prompt: applyPromptOverride/);
  assert.match(prompts, /Every output item MUST include one or more source message indices/);
  assert.match(prompts, /An arc must state what remains unresolved, pending, unknown, promised, required, or undecided/);
  assert.match(prompts, /Never phrase a current-state claim as speculation/);
  assert.match(arcs, /buildArcExtractionPrompt\(chatHistory, existingText, formatCanonicalRosterForPrompt/);
});

test('memory and navigation sections have distinct theme-neutral header icons', () => {
  const html = read('settings.html');
  for (const [marker, icon] of [
    ['sme_longterm_enabled', 'fa-brain'],
    ['sme_session_enabled', 'fa-layer-group'],
    ['sme_compaction_enabled', 'fa-file-lines'],
    ['sme_scene_enabled', 'fa-map-location-dot'],
    ['sme_arcs_enabled', 'fa-book-open'],
    ['sme_consolidate_enabled', 'fa-compress'],
    ['sme_canon_enabled', 'fa-scroll'],
    ['sme_profiles_enabled', 'fa-user-group'],
    ['sme_relationships_enabled', 'fa-heart-pulse'],
    ['sme_epistemic_enabled', 'fa-user-secret'],
    ['sme_state_ledger_enabled', 'fa-clipboard-list'],
    ['sme_recap_enabled', 'fa-clock-rotate-left'],
    ['Entity Registry', 'fa-diagram-project'],
    ['Continuity Checker', 'fa-shield-halved'],
    ['Prompt Studio', 'fa-wand-magic-sparkles'],
    ['Configuration', 'fa-sliders'],
    ['Developer', 'fa-code'],
  ]) {
    const sectionIndex = html.lastIndexOf(marker);
    const nearby = html.slice(Math.max(0, sectionIndex - 250), sectionIndex);
    assert.match(nearby, new RegExp(`${icon} sme_section_icon`));
  }
  const css = read('style.css');
  assert.match(css, /\.sme_section_icon \{[\s\S]*opacity: 0\.72/);
});

test('every memory settings slider has a validated direct numeric entry field', () => {
  const settings = read('settings.js');
  const html = read('settings.html');
  const css = read('style.css');
  const sliderCount = (html.match(/type="range"/g) ?? []).length;
  assert.ok(sliderCount >= 25);
  assert.match(settings, /#smart_memory_enhanced_settings input\[type="range"\]/);
  assert.match(settings, /isValidRangeValue/);
  assert.match(settings, /Number\.isFinite\(value\) \|\| value < min \|\| value > max/);
  assert.match(settings, /rawValue === '' \? Number\.NaN : Number\(rawValue\)/);
  assert.match(settings, /\$slider\.val\(normalized\)\.trigger\('input'\)\.trigger\('change'\)/);
  assert.match(settings, /\$entry\.on\('input\.smeDirectRange'[\s\S]*applyEntryValue\(\)/);
  assert.match(settings, /displayed-but-unsaved value/);
  assert.match(settings, /function refreshDirectRangeInputs\(\)/);
  assert.match(css, /\.sme_range_direct_input/);
});

test('Memorize Chat cancellation aborts active memory work and preserves the prior checkpoint boundary', () => {
  const generate = read('generate.js');
  const settings = read('settings.js');
  assert.match(generate, /memoryCancellationEpoch/);
  assert.match(generate, /while \(requestQueue\.length\) requestQueue\.shift\(\)\.resolve\(''\)/);
  assert.match(generate, /if \(cancellationEpoch !== memoryCancellationEpoch\) return ''/);
  assert.match(settings, /abortCurrentMemoryGeneration\(\);\s*\/\/ Direct-fetch sources are aborted immediately/);
  assert.match(settings, /if \(ctrl\.catchUpCancelled\) \{\s*settleActiveRunTransaction\(ctrl\.catchUpStopReason \?\? 'chunk_cancelled'\);\s*break;/);
  assert.match(settings, /extractArcs\(allMessages, characterName, \(\) => ctrl\.catchUpCancelled/);
  assert.match(settings, /if \(!ctrl\.catchUpCancelled && settings\.compaction_enabled\)/);
  assert.match(settings, /generateProfiles\(name, \(\) => ctrl\.catchUpCancelled/);
  const arcs = read('arcs.js');
  assert.match(arcs, /const response = await generateMemoryExtract\([\s\S]*?if \(abortCheck\?\.\(\)\) return 0;/);
  assert.match(arcs, /const result = await generateArcSummary\(resolved, messages\);\s*if \(abortCheck\?\.\(\)\) return 0;/);
});

test('long-chat extraction preflights final prompts and records bounded overflow coverage', () => {
  const longterm = read('longterm.js');
  const session = read('session.js');
  const settings = read('settings.js');
  const generate = read('generate.js');
  for (const source of [longterm, session]) {
    assert.match(source, /getMemoryRequestBudget/);
    assert.match(source, /makeExtractionPreflight/);
    assert.match(source, /partitionSourceWindow/);
    assert.match(source, /isEstimatedContextOverflow/);
    assert.match(source, /prevented_preflight_context_overflow/);
    assert.match(source, /provider_reported_context_overflow/);
    assert.match(source, /single_message_exceeds_context_budget/);
    assert.match(source, /physical_provider_outcome: providerRequestWasSent \? 'context_overflow'/);
    assert.match(source, /sourceWindowFingerprint/);
  }
  assert.match(generate, /persistRuntimeContextLimit/);
  assert.match(generate, /runtime_context_limits/);
  assert.match(generate, /effectiveContextLimit/);
  assert.match(generate, /protocolOverhead: 256/);
  assert.match(settings, /extractionCoverage/);
  assert.match(settings, /summarizeExtractionCoverage/);
  assert.match(settings, /extraction_coverage_incomplete/);
  assert.match(settings, /extraction_coverage: runResult\.extractionCoverage/);
  assert.match(settings, /extractAndStoreMultiOwnerMemories/);
  assert.match(settings, /mutateAndCheckpointCatchUpTransaction/);
  assert.match(settings, /createCatchUpTransactionLease/);
  assert.match(settings, /getCompletedRecoveryChildKeys/);
  assert.match(settings, /completed_child_keys: completedOverflowChildren/);
  assert.match(session, /execution\.recovery\.completed_child_keys/);
  assert.match(longterm, /execution\.recovery\.completed_child_keys/);
  assert.match(settings, /getAuthoritativeTierRangeStatus/);
});

test('Memorize Chat checkpoints only committed chunks and exposes guarded recovery', () => {
  const settings = read('settings.js');
  const projections = read('memorize-projections.js');
  const obligationLedger = read('memorize-obligation-ledger.js');
  const shortTermRecovery = read('shortterm-recovery-utils.js');
  const html = read('settings.html');
  const index = read('index.js');
  assert.match(html, /sme_resume_catch_up/);
  assert.match(html, /sme_catch_up_recovery_status/);
  assert.match(settings, /catch_up_checkpoint/);
  assert.match(settings, /validateCatchUpResumeSource/);
  assert.match(settings, /recoveryTraversalPolicy = 'completion_first_traversal'/);
  assert.match(settings, /sourceTraversalOffset = Math\.max\(sourceTraversalOffset, processed\)/);
  assert.doesNotMatch(settings, /checkpointForCommit\.source_traversal_offset/);
  assert.match(settings, /earliestPendingOffset/);
  assert.match(obligationLedger, /completion_gate_satisfied/);
  assert.match(settings, /rebuildMemorizeManifestProjection/);
  assert.match(settings, /getAuthoritativeTierRangeStatus/);
  assert.match(settings, /tier_coverage_incomplete/);
  assert.match(settings, /exactPendingObligation/);
  assert.match(projections, /Next action:/);
  assert.match(settings, /canonical_pending_obligation_has_no_executable_action/);
  assert.match(settings, /const logicalRunAtDiagnosticBuild = summarizeCatchUpRunManifest/);
  assert.match(settings, /chunks: runResult\.chunks\.slice\(-64\)/);
  assert.match(settings, /chunk_history_retention/);
  assert.doesNotMatch(settings, /current_attempt_chunks: runResult\.chunks/);
  assert.match(settings, /scope: 'cumulative_logical_run_across_attempts'/);
  assert.match(settings, /full cumulative coverage confirmed/);
  assert.match(settings, /source_message_count: Math\.max\(0, total - resumeOffset\)/);
  assert.match(settings, /timing_scope: 'current_attempt_plus_finalization_only'/);
  assert.match(projections, /Incomplete Memorize Chat run available:/);
  assert.match(shortTermRecovery, /Resumed Automatically/);
  assert.match(projections, /Resumed automatically — processing continues/);
  assert.match(settings, /let catchUpUiRunning = false/);
  assert.match(settings, /selectRunOutcomePresentation\(report/);
  assert.match(projections, /if \(running \|\| !status \|\| status\.lifecycle_status === 'not_run'\)/);
  assert.match(settings, /ctrl\.compactionRunning = true;\s*catchUpUiRunning = true;[\s\S]*refreshRunOutcomeUI\(\)/);
  assert.match(settings, /ctrl\.compactionRunning = false;\s*catchUpUiRunning = false;/);
  assert.match(settings, /after the same transaction succeeds/);
  assert.match(settings, /delete catchUpContext\.chatMetadata\[META_KEY\]\.catch_up_checkpoint/);
  assert.match(settings, /sme:chat-changed\.sme-catchup-recovery/);
  assert.match(index, /\$\(document\)\.trigger\('sme:chat-changed'\)/);
});

test('finalization phases commit independently and resume their saved settings snapshot', () => {
  const settings = read('settings.js');
  const compaction = read('compaction.js');
  const projections = read('memorize-projections.js');
  assert.match(settings, /function snapshotMemorizeRunSettings/);
  assert.match(settings, /CATCH_UP_SETTINGS_SIDECAR_KEY/);
  assert.match(settings, /CATCH_UP_SETTINGS_STORAGE_PREFIX/);
  assert.match(settings, /matchingCatchUpSettingsSidecar/);
  assert.match(settings, /readCatchUpSettingsStorage/);
  assert.match(settings, /writeCatchUpSettingsStorage/);
  assert.match(settings, /persistSettingsImmediately/);
  assert.match(settings, /run_settings_snapshot/);
  assert.doesNotMatch(settings, /run_settings_snapshot_updated_at/);
  assert.match(settings, /recoverySettingsSidecar\?\.settings \?\? resumableCheckpoint\?\.run_settings_snapshot/);
  assert.match(settings, /const commitFinalizationPhase/);
  assert.match(settings, /hasCompletedFinalizationPhase\('shortterm_extraction'\)/);
  assert.match(settings, /commitFinalizationPhase\('shortterm_extraction'\)/);
  assert.match(projections, /completed_phase_count/);
  assert.match(settings, /restored_from_recovery_checkpoint/);
  assert.match(settings, /skipped_not_applicable_for_fresh_start/);
  assert.match(settings, /commitShortTermPass/);
  assert.match(settings, /shortterm_compaction_progress/);
  assert.match(settings, /checkpointEachPass: true/);
  assert.match(compaction, /checkpointEachPass = false/);
  assert.match(compaction, /shortterm_compaction_checkpoint/);
  assert.match(compaction, /await onPassCommitted/);
});

test('token budgets have a synchronous safety copy both before and during Memorize Chat', () => {
  const settings = read('settings.js');
  assert.match(settings, /BUDGET_SETTINGS_STORAGE_KEY/);
  assert.match(settings, /persistBudgetSettingsSafetySnapshot/);
  assert.match(settings, /restoreBudgetSettingsSafetySnapshot/);
  assert.match(settings, /\^generation_budget\$/);
  assert.match(settings, /Apply this after defaults but before UI binding/);
  assert.match(settings, /This is intentionally independent of an active checkpoint/);
  assert.match(settings, /preserveManualBudgetOverride/);
  assert.match(settings, /event\?\.originalEvent/);
  assert.match(settings, /\/_inject_budget\$\/\.test/);
  assert.match(settings, /Auto-tune budgets was turned off to preserve your manual budget values/);
});

test('expanded memory sections retain a clear header-to-content hierarchy', () => {
  const css = read('style.css');
  assert.match(css, /details\.sm-section > summary[\s\S]*font-size: 0\.82em/);
  assert.match(css, /details\.sm-section\[open\] > summary/);
  assert.match(css, /details\.sm-section > \.sm-section-content[\s\S]*margin: 0 4px 2px 10px/);
  assert.match(css, /border-left: 2px solid/);
  assert.match(css, /font-size: 0\.93em/);
});

test('pre-run diagnostics and automatic stabilization share the durable semantic projection', () => {
  const settings = read('settings.js');
  const idempotence = read('idempotence-utils.js');
  assert.match(settings, /pre_run_state_audit/);
  assert.match(settings, /run_origin/);
  assert.match(settings, /story_arc_change_summary/);
  assert.match(settings, /buildFinalStateConsistency/);
  assert.match(settings, /DURABLE_SEMANTIC_PROJECTION_VERSION/);
  assert.match(idempotence, /buildCanonicalDurableSemanticState/);
  assert.match(idempotence, /projectStoryArcSemantic/);
  assert.match(idempotence, /summarizeStoryArcChanges/);
});

test('final reconciliation revisits card-local relationships after the finalized roster exists', () => {
  const ui = readFileSync(new URL('../ui.js', import.meta.url), 'utf8');
  const finalizedRoster = ui.indexOf('const finalizedRoster = buildCanonicalRoster');
  const postMergeRelationshipPass = ui.indexOf('reconcileRelationshipHistoryMap(history, finalizedRoster)', finalizedRoster);
  const integrityAudit = ui.indexOf('const relationshipPairKeyIssues', postMergeRelationshipPass);
  assert.ok(finalizedRoster >= 0);
  assert.ok(postMergeRelationshipPass > finalizedRoster);
  assert.ok(integrityAudit > postMergeRelationshipPass);
});

test('ambiguous dangling memory entity links are withheld without identity guessing', () => {
  const ui = read('ui.js');
  const settings = read('settings.js');
  assert.match(ui, /withheld_ambiguous_entity_reference/);
  assert.match(ui, /withheld_entity_links/);
  assert.match(ui, /withheld_without_guessing/);
  assert.match(ui, /delete record\.entity_link_provenance\[entityId\]/);
  assert.match(settings, /unresolved_signature/);
  assert.match(settings, /reachedUnrepairableFixedPoint/);
});

test('compaction empty retries retain privacy-safe transport evidence and resume boundaries', () => {
  const generate = read('generate.js');
  const compaction = read('compaction.js');
  const settings = read('settings.js');
  assert.match(generate, /response_envelope_present/);
  assert.match(generate, /content_field_present/);
  assert.match(generate, /reported_output_tokens/);
  assert.match(compaction, /shortterm_compaction_adapted_empty_retry/);
  assert.match(compaction, /retry_reason: 'observed_empty_content'/);
  assert.match(compaction, /retry_of_request_id/);
  assert.match(settings, /page_instance_id: pageInstanceId/);
  assert.match(settings, /pending_tail_start/);
  assert.match(settings, /finalization_phase_resumable: Number\.isInteger\(shorttermCheckpoint\?\.summary_end\)/);
  assert.match(settings, /!resumableFinalizationFailure\) await commitFinalizationPhase\('shortterm_extraction'\)/);
  assert.match(settings, /terminalReasonCode = resumableFinalizationFailure/);
});

test('context-limited empty compaction partitions input and refuses exhausted equivalent resumes', () => {
  const compaction = read('compaction.js');
  const settings = read('settings.js');
  assert.match(compaction, /adaptation = adaptedResponseLength > responseLength[\s\S]*'partitioned_input_scope'/);
  assert.match(compaction, /const firstHalf = completedChunk\.slice\(0, midpoint\)/);
  assert.match(compaction, /await summarizeChunk\(partitionDepth \+ 1\)/);
  assert.match(compaction, /adaptation_unavailable/);
  assert.match(compaction, /pending_tail_start: nextSummaryEnd/);
  assert.match(compaction, /summary_hash: summaryFingerprint\(summary\)/);
  assert.match(settings, /resumed_after_phase_failure/);
  assert.match(settings, /operator_action_required/);
  assert.match(settings, /evaluateShortTermResumeEligibility/);
  assert.match(settings, /Resume was not started \(\$\{formatDiagnosticIdentifier\(resumeEligibility\.decision/);
  assert.match(settings, /no provider request because plan validation failed/);
  assert.match(settings, /requiredFinalizationComplete/);
  assert.match(settings, /status: 'blocked_by_upstream_phase'/);
  assert.match(settings, /result_scope: \['in_progress', 'awaiting_manual_resume', 'blocked_recovery_change_required'\]/);
});

test('persisted Short-Term recovery plans control effective provider input and export distinct adaptation evidence', () => {
  const compaction = read('compaction.js');
  const settings = read('settings.js');
  assert.match(compaction, /plannedMaxMessages/);
  assert.match(compaction, /candidate\.length > plannedMaxMessages/);
  assert.match(compaction, /Persisted Short-Term recovery plan does not match the effective provider input/);
  assert.match(compaction, /effective_source_fingerprint/);
  assert.match(compaction, /actual_request_signature/);
  assert.match(compaction, /adaptation_applied_to_this_request/);
  assert.match(compaction, /adaptation_planned_for_next_request/);
  assert.match(settings, /shortterm_recovery_plan/);
  assert.match(settings, /recoveryPlan: activePlan/);
  assert.match(settings, /prior_equivalent_failure_signatures/);
  assert.match(settings, /persistAndVerifyRecoveryPlan/);
  assert.match(settings, /recovery_plan_persistence_verification_failed/);
  assert.match(settings, /smaller_segment_successor_persisted/);
  assert.match(settings, /last_failed_request/);
  assert.match(settings, /recovery_ladder/);
  assert.match(settings, /shortterm_recovery_plan_history/);
  assert.match(settings, /shortterm_post_commit_recovery_marker/);
  assert.match(settings, /reconstruct_successor_from_committed_boundary/);
  assert.match(settings, /successor_plan_persistence_failed_after_commit/);
  assert.match(settings, /predecessor_committed_summary_hash/);
  assert.match(settings, /successor_parent_summary_hash/);
  assert.match(settings, /lifecycle_state: 'consumed_successfully'/);
  assert.match(settings, /integrity_audit_invalid_status/);
  assert.doesNotMatch(settings, /\['integrity_audit_consistent'/);
  assert.match(compaction, /stopAfterRecoveryPlanCommit/);
  assert.match(compaction, /SHORTTERM_COMPACTION_PROMPT_SHAPE_VERSION/);
  assert.match(compaction, /buildCompactionRequestSignature/);
});

test('page lifecycle, provider envelopes, and long-run diagnostics stay evidence-based and bounded', () => {
  const settings = read('settings.js');
  const lifecycle = read('page-run-lifecycle.js');
  const generate = read('generate.js');
  assert.match(lifecycle, /document_was_discarded/);
  assert.match(lifecycle, /page_instance_replaced_cause_unavailable/);
  assert.match(settings, /visibilityState === 'hidden'/);
  assert.match(settings, /listenLifecycle\(document, 'freeze'/);
  assert.match(settings, /persistLifecycleCheckpoint/);
  assert.match(generate, /classification:/);
  assert.match(generate, /contentDeltaCount/);
  assert.match(generate, /classification: 'request_aborted'/);
  assert.match(settings, /runResult\.chunks = runResult\.chunks\.slice\(-512\)/);
  assert.match(settings, /sceneAudit\.batch_attempts = \(sceneAudit\.batch_attempts \?\? \[\]\)\.slice\(-256\)/);
});

test('resumed terminal summaries and persona proof remain explicit instead of becoming fabricated zeroes', () => {
  const settings = read('settings.js');
  assert.match(settings, /completed_terminal_summary_incomplete/);
  assert.match(settings, /restoredProfiles/);
  assert.match(settings, /compact_summary_only/);
  assert.match(settings, /final_boundary_fingerprint/);
  assert.match(settings, /persona_audit_proof/);
  assert.match(settings, /active_persona_roster_audit_proof_unavailable/);
});

test('resume preserves cumulative coverage and explicit blocked phase dispositions', () => {
  const settings = read('settings.js');
  const recovery = read('catchup-recovery-utils.js');
  assert.match(settings, /full_cumulative_coverage_confirmed: diagnostics\.logical_run\.full_cumulative_coverage_confirmed/);
  assert.match(settings, /blocked_by_upstream_phase/);
  assert.doesNotMatch(settings, /post_extraction_reconciliation/);
  assert.match(recovery, /completed_phase_summaries/);
  assert.match(recovery, /phase_dispositions/);
  assert.match(recovery, /shortterm_recovery/);
});

test('relationship integrity diagnostics reconcile record and distinct-key debt counts', () => {
  const ui = read('ui.js');
  const profiles = read('profiles.js');
  assert.match(ui, /relationship_pair_key_normalization/);
  assert.match(ui, /distinct_noncanonical_key_count/);
  assert.match(ui, /direction_preserved: true/);
  assert.match(profiles, /const authorizingEvidence = evidencePairs\.filter/);
  assert.match(profiles, /relationship_type_source_ids/);
  assert.match(profiles, /tracedRelationshipType/);
});

test('catch-up keeps a rough finalization ETA after the chunk phase completes', () => {
  const settings = read('settings.js');
  assert.match(settings, /const finalizationTiming =/);
  assert.match(settings, /const updateFinalizationEta =/);
  assert.match(settings, /rough remaining estimate/);
  assert.match(settings, /activeEstimateExceeded/);
  assert.match(settings, /has exceeded its observed estimate/);
  assert.match(settings, /onMemoryRequestProgress/);
  assert.match(settings, /Current provider request/);
  assert.match(settings, /source messages safely committed across/);
  assert.match(settings, /deriveShortTermPhaseProgress/);
  assert.match(settings, /live token progress is unavailable/);
  assert.match(settings, /streamedTokenRate/);
  assert.match(read('generate.js'), /onMemoryRequestProgress/);
  assert.match(read('generate.js'), /readOllamaStream/);
  assert.match(read('generate.js'), /readOpenAiStream/);
  assert.match(settings, /updateFinalizationEta\('short-term memory extraction'\)/);
  assert.match(settings, /updateFinalizationEta\('final identity reconciliation and save'\)/);
});

test('scene transition alignment runs before gate acceptance and never bypasses the aligned opening gate', () => {
  const settings = read('settings.js');
  const loop = settings.slice(settings.indexOf('for (let msgIdx = 0; msgIdx < allMessages.length; msgIdx++)'), settings.indexOf('// Summarize any remaining messages after the last break'));
  assert.ok(loop.indexOf('shouldDeferSceneBoundaryToNextMessage') < loop.indexOf('const gate = evaluateDeterministicSceneGate'));
  assert.match(loop, /const isDeferredBoundary = Boolean\(deferredSceneBoundary && requestedBreak\)/);
  assert.match(loop, /const isBreak = requestedBreak/);
});

test('scene prefilter admits strong deterministic seams locally while keeping provider batching bounded', () => {
  const scenes = read('scenes.js');
  const settings = read('settings.js');
  assert.match(scenes, /const deterministicSignals = deriveSceneContinuitySignals\(previous, current(?:, \{ candidate_seam_index: index \})?\)/);
  assert.match(scenes, /deterministicStrongAdmission/);
  assert.match(scenes, /strong_transition_candidates_admitted/);
  assert.match(scenes, /strong_transition_candidates_skipped/);
  assert.match(scenes, /all_strong_candidates_admitted/);
  assert.match(scenes, /deterministic_admission_used/);
  assert.match(settings, /strong_candidate_admission: selectionByCandidateId/);
  assert.match(scenes, /detectSceneBreakAIBatch/);
});

test('scene diagnostics distinguish grounded relocation coverage gaps from generic observed deltas', () => {
  const settings = read('settings.js');
  const gate = read('scene-gate-utils.js');
  assert.match(gate, /grounded_relocation_detected/);
  assert.match(gate, /new_setting_activity_detected/);
  assert.match(gate, /pending_relocation_opening/);
  assert.match(settings, /pending_grounded_relocation_opening/);
  assert.match(settings, /completed_relocation_evidence/);
  assert.match(settings, /transition_evidence_coverage_risk/);
});

test('Session extraction imports chat identity and distinguishes pre-request internal failures', () => {
  const session = read('session.js');
  const tierPipeline = read('memorize-tier-pipeline.js');
  assert.match(session, /extension_prompt_roles,\s*getCurrentChatId,/);
  assert.match(session, /chatId: getCurrentChatId\(\)/);
  assert.match(tierPipeline, /chat_id: chatId/);
  assert.match(session, /const preRequestInternalFailure = !malformedExhausted && !providerRequestSent/);
  assert.match(session, /request_not_sent_internal_error/);
  assert.match(session, /sessionDiagnostics\.internalFailures/);
});

test('incomplete source tiers pause safely and block definitive final reconciliation', () => {
  const settings = read('settings.js');
  assert.match(settings, /const terminalReasonCode = recoveryBlocked/);
  assert.match(settings, /ctrl\.catchUpStopReason = terminalReasonCode/);
  assert.match(settings, /runResult\.finalReconciliation\.attempted = \(ctrl\.catchUpCancelled \|\| resumableFinalizationFailure\) \? 0 : 1/);
  assert.match(settings, /blocked_by: 'source_extraction'/);
  assert.match(settings, /invalidatePrematureFinalization\(checkpoint\)/);
  assert.match(settings, /Memorize Chat paused safely because one memory tier is incomplete/);
  assert.match(settings, /ctrl\.catchUpStopReason = 'manual_cancel'/);
});

test('source-tier coverage becomes complete only after a terminal parse or persistence outcome', () => {
  for (const file of ['longterm.js', 'session.js']) {
    const source = read(file);
    const requestStart = source.indexOf('response = await generateMemoryExtract(prompt');
    const requestEnd = source.indexOf('} catch (err)', requestStart);
    assert.doesNotMatch(source.slice(requestStart, requestEnd), /recordExtractionCoverage/);
    const saveCall = file === 'longterm.js'
      ? source.indexOf('saveCharacterMemories(characterName, [...finalActive, ...updatedRetired])')
      : source.indexOf('await (options.persistSessionMemories ?? saveSessionMemories)([...finalActive, ...updatedRetired])');
    const durableCoverage = source.indexOf("recordCompletedCoverage('completed_and_persisted')", saveCall);
    assert.ok(saveCall >= 0 && durableCoverage > saveCall);
  }
});

test('Memorize Chat exposes blocked recovery and central malformed-recovery diagnostics', () => {
  const settings = read('settings.js');
  const projections = read('memorize-projections.js');
  assert.match(projections, /Blocked — recovery change required/);
  assert.match(settings, /selectRecoveryPresentation/);
  assert.match(settings, /buildCentralMalformedRecoverySummary/);
  assert.match(settings, /malformed_recovery: centralMalformedRecovery/);
  assert.doesNotMatch(settings, /checkpointForCommit\.recovery_blocked/);
  assert.doesNotMatch(settings, /change_provider_configuration_or_install_updated_build/);
  assert.match(settings, /stop_blocked/);
  assert.match(settings, /reconcileProviderRecoveryWindowsFromLedger/);
  assert.match(settings, /resumeEligibility: checkpointRecovery\.resume_preflight/);
  assert.doesNotMatch(settings, /next_eligible_recovery_action: 'changed_configuration_retry'/);
  assert.doesNotMatch(settings, /rawCheckpoint\.recovery_blocked|checkpoint\.recovery_blocked/);
  assert.match(read('memorize-domain-dtos.js'),
    /configuration_signature: nullable\(item\.configuration_signature\)/);
});
