# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.129] - 2026-12-31

- Added opt-in server routing for OpenAI-compatible Memory LLM requests. SillyTavern connects to the provider, including loopback addresses, and streams progress for the Memorize Chat ETA.
- Added same-origin embedding routes for LM Studio and Ollama. The optional authenticated Nginx includes and setup instructions are in `deployment/nginx`. No SillyTavern source changes are required.
- Added integration tests for streamed and non-streamed replies, empty streams, server-side embedding batches, and cache reuse.

## [0.9.128] - 2026-12-31

- Added **Check Provider Access** for Memorize Chat runs blocked by HTTP 401 or 403. A short test prompt checks the configured provider without sending chat messages. A successful check and checkpoint save enable manual Resume.
- Resume retries only the denied extraction, preserving completed work and request counts. Failed checks, changed source messages, failed saves and exhausted request limits cannot reopen the run.
- Added integration tests for provider checks, checkpoint reloads, repeated denials and recovery of a blocked Long-Term child.

## [0.9.127] - 2026-12-29

- Fixed Memorize Chat Resume for split Long-Term requests. The parent now aggregates its saved children instead of sending the original request again. Resume skips completed children and Session work, requests only missing owners, and preserves each child's request limit.
- Recovery verifies the saved child identities and source windows before dispatch. An exhausted child can be reviewed locally against its own messages without another provider request.
- Added reload tests for partial owner coverage, completed siblings, exhausted budgets, invalid partitions, and checkpoint advancement.

## [0.9.126] - 2026-12-29

- Memorize Chat stages redundant reply receipts and pre-write owner heartbeats when the matching reply or persistence plan is already durable. Progress-only callbacks avoid copying the entire metadata journal.
- Diagnostics now include `memorize_timing.checkpoint_callbacks` with saved and staged counts by callback.
- Live exports report the active attempt separately from the previous exit. The controller, page, run and transaction must match before a saved heartbeat counts as live.
- Added integration coverage for live exports, stale ownership after reload, failed pre-dispatch saves and local write recovery without repeated provider calls.

## [0.9.125] - 2026-12-28

- Memorize Chat now offers **Review Missing Owners** when a Long-Term batch reaches its request limit with missing owner coverage and no rejected or disputed records.
- The review checks the original messages locally. If the evidence is ambiguous, it asks for explicit confirmation of no new memory for the affected character. Canceling preserves the checkpoint.
- The review preserves verified writes and the original request limit. It does not send an additional provider request for that batch or create a missing memory.
- Added integration tests for local and operator-confirmed decisions, changed source rejection, saved coverage, and recovery after reload.

## [0.9.124] - 2026-12-28

- Memorize Chat diagnostics now retain the last 16 provider waits that exceeded their scheduled duration by more than five seconds, independently of the ordinary timing history.
- Each record in `memorize_timing.long_waits` includes the task, source range when available, scheduled and actual duration, visibility and freeze/resume events, and any pacing deadline extension caused by other provider completions.
- Added task labels for trigger generation, consolidation and other previously unnamed requests. Timing observations require no extra checkpoint writes and contain no chat text.
- Added integration coverage for late timers, overlapping provider completions and timing history rollover.

## [0.9.123] - 2026-12-28

- Memorize Chat counts time spent processing results and saving checkpoints toward the minimum wait between provider requests. A zero setting disables the wait. Transient retries retain their backoff and request limits.
- Long-Term batches up to eight uncertain memory pairs within the input budget. Missing or conflicting decisions receive individual checks. Failed or paused requests do not trigger a burst of follow-ups.
- Diagnostics now include `memorize_timing.tasks` with per-task counts and durations for provider calls, queue waits, pacing and retry backoff, without prompt text or arbitrary task labels.
- Added integration coverage for pacing, pause, retry backoff, batched verification, context limits and diagnostic privacy.

## [0.9.122] - 2026-12-27

- Restored bounded retries for transient SillyTavern 1.20 chat integrity conflicts on both native saves and Memorize Chat checkpoints, including compressed requests.
- Retries keep the original payload and the save queue in order. They stop when the chat changes or the request expires. Persistent conflicts still reach SillyTavern's warning; the extension never forces an overwrite.
- Added integration tests for retry limits, queue ordering, chat changes and checkpoint rollback.

## [0.9.121] - 2026-12-27

- Memorize Chat combines preparation updates with the next required checkpoint. The Long-Term integration test now reaches provider dispatch with three durable writes instead of eight. Registration, dispatch, response retention and verified writes retain their recovery safeguards.
- Diagnostics now include `memorize_timing` for the current browser page, covering chat saves, queue waits, local processing, provider calls and retry delays. Some timings overlap.
- SillyTavern 1.20.1 group and individual chat checkpoints require server acknowledgment and check for chat switches or reloads. Timed-out queued saves cannot run later or overtake a pending write.
- Chat-only checkpoints no longer schedule unchanged settings saves. Added integration tests for failed dispatch checkpoints, save timeouts, chat reloads and timing exports.

## [0.9.120] - 2026-12-27

- Memorize Chat stops after the first HTTP 403 or other non-retryable provider refusal. It preserves committed work and blocks repeat requests, including automatic Resume after reload. Transient failures retain their retry limits.
- Recovery status identifies the HTTP refusal and suggests checking the provider URL, credentials and portal access rules. Diagnostics distinguish direct and proxied requests without exposing URLs or credentials.
- Long-Term quarantines duplicate claims across owners with overlapping citations, even when categories differ. Recovery reviews only the affected owners against the cited messages and preserves verified work.
- Improved SillyTavern 1.20 compatibility by serializing chat saves, retrying transient integrity conflicts and handling brief embedding connection failures.
- Added integration coverage for direct and proxied HTTPS refusals, interrupted recovery, checkpoint reload and disputed ownership.

## [0.9.119] - 2026-12-18

- Memorize Chat now continues automatically from a saved checkpoint when the same safety checks used by **Resume Incomplete Run** authorize the next action. It keeps the same logical run and request limits.
- Automatic continuation stops when recovery is blocked or returns to the same checkpoint without progress. **Pause now** and **Stop after checkpoint** still require manual Resume.
- Saved finalization phases and Short-Term summary progress count as forward progress, even if the source message offset stays the same.
- Added integration coverage for automatic continuation after malformed Session output, preservation of completed work, and enforcement of the provider request cap.

## [0.9.118] - 2026-12-10

- Fixed a Memorize Chat recovery dead end when a Session window exhausted its request budget and was too small to split into two multi-message windows. Resume can now save a plan of one-message recovery steps without retrying the exhausted window or repeating completed work.
- One-message recovery asks the model for a claim or an explicit no-update response; Smart Memory Enhanced supplies the source citation and metadata. Each step still has a bounded request budget.
- Resume, diagnostics, and the Session controller now select pending work in source order, so a later sibling no longer hides an earlier blocker.
- Structured JSON retry diagnostics identify rejected fields and citation errors without exposing chat text. Added integration coverage for interrupted recovery, saved-leaf reuse, and the request cap.

## [0.9.117] - 2026-12-09

- Fixed Memorize Chat getting stuck on **Repairing Incomplete Run** after a reboot or browser restart. Startup reconciles stale controller, transaction, and provider state and saves the repair before enabling Resume or sending more requests.
- Resume preserves committed work, processes saved provider replies locally, and retries only unfinished work when no reply was saved. Requests that were registered but never sent do not count against the transmission limit.
- Recovery supports unfinished runs with a backlog, reports repair-save failures explicitly, and uses a browser lock where available to avoid taking over a run owned by another tab.
- Added integration coverage for interrupted Long-Term owner recovery, reuse of a retained reply, unsent requests, and a failed repair save.

## [0.9.116] - 2026-12-08

- Replaced Memorize Chat's Cancel button with **Pause now** and **Stop after checkpoint**. Pause now abandons the in-flight reply; stopping after a checkpoint lets the current unit finish and save. Both preserve completed work and wait for manual Resume, even after reloading.
- Late replies from providers that cannot abort are ignored. A resumed run on the same page waits for the abandoned request to settle before sending a new one.
- New Long-Term and Session source windows and Short-Term summary passes use smaller batches so there is less work between checkpoints. Existing recovery ranges and the configured Short-Term output budget are preserved.
- Main API and WebLLM no longer append the active chat to an already bounded Short-Term summary prompt. Added integration coverage for both stop modes, exact resume boundaries, and bounded provider prompts.

## [0.9.115] - 2026-12-08

- Fixed a Memorize Chat failure where the structured output schema allowed Long-Term records with empty source citations. Long-Term and Session JSON extraction now require at least one integer citation within the supplied source window.
- Local validation rejects malformed or out-of-range citations instead of coercing or silently discarding them. An owner marked both rejected and no-update remains pending rather than being treated as complete.
- Long-Term owner recovery asks the provider to identify supporting messages before writing claims. It still requests only unresolved owners, preserves saved work, and honors the same request limits.
- Added integration tests for malformed citations, owner-scoped Resume after reload, and checkpoint advancement without duplicate writes.

## [0.9.114] - 2026-12-07

- Session extraction now splits a source window after repeated output-format failures instead of attempting a fourth provider request for the original window.
- Resume can split an exhausted Session window locally when the saved source still matches and no partial records or unresolved fragments would be replayed. Completed sibling work is preserved.
- Added integration tests for the three-failure sequence and for interruptions before and after saving the split.

## [0.9.113] - 2026-12-07

- Memorize Chat now resumes Long-Term recovery for only the owners still needing a result, without re-requesting or rewriting completed owners.
- A saved record or a verified no-update result for every required owner now closes earlier malformed fragments in the same commit. Session recovery also records the exact fragments it resolved.
- Resume and provider dispatch now enforce the same durable request limit. Reloading cannot reset the limit, and local journal replay remains available when no provider call is needed.
- Added integration coverage for owner recovery after save and reload, verified no-update results, and exhausted request budgets.

## [0.9.112] - 2026-12-06

- Fixed a Memorize Chat Resume blocker when every Session candidate in a reply was rejected. Parser evidence, validation outcomes, and the next recovery action now commit together, without replaying completed Long-Term work.
- Session replies keep distinct candidate identities across provider retries. Duplicate-only replies and failed saves no longer claim downstream acceptance that hasn't been settled.
- Malformed Session candidates can be repaired locally from a single unambiguous excerpt in their cited messages, without re-extracting valid or duplicate items. Diagnostics report the length, rejection reason, and repair result without exposing the text.
- Session and Long-Term extraction prompts now state the same claim lengths enforced by validation. Added integration tests for rejected replies, save and reload, safe Resume, and diagnostic export.

## [0.9.111] - 2026-12-02

- Fixed false Session accounting warnings after a partial citation repair. Candidates still missing citations are counted as rejected, and the summary and detailed export use the same per-candidate outcomes.
- Session diagnostics now distinguish parsed candidates from work units created by splitting a candidate, and no longer report validation as a successful save.
- Recovery steps that do not send a provider request no longer count as new malformed Session replies.
- Added integration coverage for partial citation repair, empty and malformed replies, provider and verifier failures, and diagnostic export after saving and reloading.

## [0.9.110] - 2026-12-02

- Fixed a disabled **Resume Incomplete Run** button when a valid Memorize Chat checkpoint had no pending extraction obligation, including before the first chunk was committed.
- Resume now follows the authorized action: source traversal and ordinary finalization no longer require a Short-Term recovery plan. Plan-driven recovery still validates its saved evidence.
- The Resume button, handler, and diagnostics now agree on availability. Both full and compact diagnostics explain real blockers instead of advertising an action that cannot run.
- Added integration coverage for saved checkpoints, reload, first-chunk selection, interrupted finalization, active transactions, and stale provider history.

## [0.9.109] - 2026-12-01

- The provider journal now distinguishes attempts that required no write from attempts missing a persistence disposition. Recovered malformed parent attempts no longer trigger false consistency warnings; genuinely missing writes or unverified ledger acknowledgements are still flagged.
- Older terminal attempts no longer make active retries look stuck. Live Memory Health only marks an event complete when the journal verifies successful persistence for the matching event or source range.
- Added integration coverage for clean journal reconciliation after Long-Term and Session recovery, checkpointing, reload, and export.

## [0.9.108] - 2026-11-30

- Fixed provider-journal reconciliation incorrectly rejecting acknowledgements for already-committed Long-Term records and Session no-update results. Reconciliation now uses the exact kernel receipt and still rejects missing or contradictory evidence.
- Later provider observations no longer overwrite a verified terminal persistence disposition.
- Added integration coverage for checkpointing, reload, export, and repeated reconciliation without resending requests or rewriting records.

## [0.9.107] - 2026-11-30

- Fixed full Memorize Chat diagnostics after successful completion removes the recovery checkpoint. The export now explicitly reports that Resume is unavailable instead of emitting an undefined recovery field.
- Historical provider audit entries can no longer make a completed run appear resumable. An active transaction still disables Resume while it owns an incomplete checkpoint.
- Added integration coverage for committing a completed run, reloading it without a checkpoint, and downloading the full diagnostics.

## [0.9.106] - 2026-11-30

- Fixed full Memorize Chat diagnostics when AI scene detection ran. Scene batch audits now export plain data instead of the runtime decision map, while preserving parse failures, retry evidence, and request counts.
- Final diagnostics now include the extension build identity, even if export falls back to the compact report.
- Added integration coverage for saving and reloading full scene diagnostics after normal decoding, targeted retries, format repair, and malformed-response fallback.

## [0.9.105] - 2026-11-29

- A diagnostics export failure no longer makes a committed Memorize Chat run appear to have failed. The compact export preserves committed coverage, finalization status, and known quality findings.
- Compact exports report the projection exception separately from any run failure, including the invalid field path when available, without exporting raw provider responses.
- Added integration tests for compact diagnostics after a successful final save, a rejected final save, and an invalid live diagnostics overlay.

## [0.9.104] - 2026-11-29

- Fixed a Short-Term finalization error after source extraction completed. The summary writer now saves the candidate identity from the validated persistence command instead of writing an undefined value into chat metadata.
- Memorize Chat now rejects non-serializable staged metadata before checkpoint and commit writes, preserving the last safe boundary and reporting the exact invalid field.
- Added integration tests for invalid metadata at both save boundaries and for reloading a saved Short-Term summary and processing only the unsummarized tail.

## [0.9.103] - 2026-11-29

- Fixed a Memorize Chat blocker where splitting an oversized Session candidate copied its record ID, causing the write to be rejected. Each resulting record now gets a stable storage ID and a separate citation key while retaining its link to the original parser candidate.
- Added integration tests for replay after an interrupted Session write, without duplicate records or a repeated extraction request. The tests also verify that a repaired citation for one record does not carry over to another.

## [0.9.102] - 2026-11-28

- Memorize Chat now splits a Session source window when a structured retry returns truncated JSON, before spending another attempt on the same window. Split limits still apply, and completed Long-Term work is not repeated.
- Resume and exported diagnostics now agree on the settled recovery decision. When Resume is blocked, the export keeps the original failure and reports the blocker without advertising an executable action.
- Added integration coverage for interruption before the split is saved and after the first child is committed. Both paths resume without repeating committed work or duplicating records.

## [0.9.101] - 2026-11-27

- Session Resume and execution share one action registry for provider dispatch, retained-reply replay, and child aggregation. An unsupported action is blocked explicitly and never falls through to a provider request.
- Recovery integration tests now reload a saved checkpoint and let the production Session action controller select and execute both local replay and provider retry. They verify the durable offset advances without rerunning committed Long-Term work.

## [0.9.100] - 2026-11-27

- Save provider reply retention and the response-received ledger transition together for Session and Long-Term extraction. Interrupted downstream work replays the exact retained reply when available, or retries only the unfinished request if the reply never reached disk.
- Added fault injection for an HTTP 500 at the response checkpoint and a receipt failure after it. Both paths preserve the committed sibling and can advance coverage without repeating it.

## [0.9.99] - 2026-11-26

- Session classifies inserts by durable record ID rather than by mutable prose. Canonical rewrites of existing memories no longer require candidate provenance from the current reply. True write-plan validation failures retain the exact obligation, reason, and stage.
- Added a second-chunk regression covering an existing memory rewrite alongside a new cited record, with only the new record in the current attempt's durable candidate mapping.

## [0.9.98] - 2026-11-26

- Stop Memorize Chat immediately when a chunk save rolls back. Preserve the original group-save HTTP error and stage, discard unsaved records, and settle the restored checkpoint for Resume instead of committing a closed transaction.
- Added HTTP 500 regressions for both mid-chunk checkpoint and final chunk saves. Both verify that the previous durable offset survives and a fresh transaction can advance it without duplicating records.

## [0.9.97] - 2026-11-26

- Session retains provider replies before local writes and can replay the exact reply after a writer failure. Internal recovery settles each failed attempt before preparing the next registration, preserving its kernel acknowledgement and safe transport details.
- Feature persistence no longer adds candidate identity to immutable source records; the command owns its identity mapping. Long-Term storage adapters receive their own copy of the planned registry and records.
- Session record parsing represents an absent citation claim hash explicitly. Controller exits fingerprint the stack before freezing the diagnostic record, preserving the underlying failure.
- Long-Term recovery can complete the exact retained reply after a local storage failure without another provider call. The first-chunk integration test exercises the real registry writer, the Session memory writer, and both record-producing replies.
- Added regression coverage for Session write failure and reload, and for malformed output followed by an HTTP 503 and successful recovery. Live SillyTavern verification remains pending.

## [0.9.96] - 2026-11-25

- Settle controller-managed provider transport failures with the exact kernel receipt in the same checkpoint transaction. Compact diagnostics now retain the failure stage, safe exception class, and HTTP status when available, without copying provider response bodies.
- Added Long-Term and Session HTTP 503 → reload → successful retry integration cases. They verify the failed request leaves coverage unchanged, retry advances the saved checkpoint from 0 to 20, and a previously committed Long-Term record is not duplicated. Live SillyTavern verification remains pending.

## [0.9.95] - 2026-11-25

- Multi-owner Long-Term extraction now records the canonical dispatch transition before calling the provider. A later local receipt failure preserves the saved provider reply and is not classified as a transport failure.
- Resume now uses the same recovery preflight as the panel and reads source coverage from the current run manifest. Removed the old Short-Term finalization checkpoint repair.
- Full and compact diagnostics now read the current provider-audit projection. Compact exports include bounded, content-free attempt outcomes and distinguish unavailable transmission evidence from a known unsent attempt.
- Save the authoritative controller exit with the first diagnostic publication so the original error survives reload without relying on a cleanup save.
- Added a first-chunk integration gate using both real extraction adapters and a simulated group-save endpoint. It checks that reload selects only the unfinished tier, that the durable offset advances from 0 to 20, and that the saved Long-Term record is not duplicated. Live browser verification remains pending.

## [0.9.94] - 2026-11-25

- Added scripted host-persistence coverage for saving provider registration before dispatch, rejecting dispatch after a failed save, and reopening the last saved checkpoint without accepting stale callbacks.
- Export Diagnostics falls back to compact JSON when full report validation fails, preserves the original run error, and releases the temporary download URL even when download initiation fails.
- Removed duplicate scene request and confidence counters, including double counting when a parent batch adopts a retry decision.
- Browser-level Fresh Start, repeated Resume, and diagnostic download verification remain pending.

- Removed the obsolete `buildCanonicalCharacterRoster` compatibility API. All production identity consumers now use the single `buildCanonicalRoster` entry point, with an architecture gate preventing the duplicate builder name from returning.
- Collapsed canonical-roster entries to one JavaScript domain shape (`id`, `canonicalName`, `source`, aliases, and excerpts). The builder no longer emits duplicate `canonical_id`, `canonical_name`, or `source_type` aliases; persisted identity DTOs remain independently schema-owned.
- Removed array, `Map`, and `people` compatibility containers from canonical-roster readers. Identity helpers now require the single current `{ characters: [...] }` contract and fail closed with `SME_CANONICAL_ROSTER_SCHEMA_UNSUPPORTED` on structural drift.
- Removed synthetic `legacy-durable:*` provider-audit identities and the count-only partial-persistence API. Long-Term, Session, malformed recovery, and replay paths now carry actual durable record IDs into recovery accounting, with partial counts derived from those identities.
- Removed camelCase Arc Extraction and final-reconciliation diagnostic aliases. Those projections now publish only their canonical snake_case fields, eliminating duplicate counter maintenance and two double-increment defects in Arc `returned_none` and `provider_error` accounting.
- Removed the obsolete `scene_max_history` setting entirely. Scene archive retention and injection now expose only their distinct current settings, without retaining a dormant migration-source key.
- Removed the provider audit’s compatibility translation from `missing_tagged_records` to `prose_around_structured_output`. Tagged-record requests now retain the precise parser reason consistently through recovery and diagnostics.
- Simplified idempotence ownership: chat metadata keeps the persisted `developer_idempotence_check`, while diagnostics publish only top-level `manual_idempotence` and `automatic_stabilization`. Removed redundant developer/manual copies and the ambiguous `finalReconciliation.idempotence` slot that could overwrite automatic stabilization meaning.
- Renamed scene-recovery comparison diagnostics to describe current evidence directly: missing compact metrics are no longer labelled “legacy,” and prior-run request comparison now reports comparable/not-comparable status rather than compatibility terminology.
- Removed the obsolete persona fallback from SillyTavern’s character-side `name2` field. Canonical persona identity now comes only from explicit persona/runtime state, the current `name1` user field, or grounded imported authorship evidence.
- Split partial-output accounting into two explicit quantities: parser-accepted candidates and durable partial records derived from durable record IDs. Removed the ambiguous `accepted_partial_record_count` projection so recovery eligibility, diagnostics, and coverage cannot confuse parser evidence with persistence truth.
- Removed the duplicate `accepted_record_ids` recovery-window alias. Recovery restoration, eligibility, audit summaries, Session verification, and retirement now use only the identity-backed `durably_persisted_record_ids` contract.
- Consolidated Memorize recovery onto one executable kernel-action vocabulary. Recovery intent and stage remain descriptive evidence, while `next_eligible_action` now contains only canonical commands; the kernel no longer accepts historical action aliases.
- Removed the duplicate `tier_obligations` and `owner_obligations` manifest stores and their mutation/query APIs. Tier and owner recovery state now comes only from the canonical obligation ledger; diagnostics derive sibling-owner presentation from that authority without persisting a second lifecycle model.
- Removed the unused `recordCommittedCatchUpRange` projection mutator. Durable coverage is established by ledger-backed persistence and rebuilt as a read model; current run manifests reject obsolete schema versions with a Fresh Start requirement instead of normalizing them in place.
- Removed persisted `authoritative_resume_selection` state from the run manifest. The controller now consumes the selection returned directly by the canonical ledger projection, preventing a cached read model from becoming a second execution authority.
- Removed persisted `checkpoint.authoritative_recovery` state. Recovery authority is now derived at the controller/UI boundary from current ledger, provider, heartbeat, and transaction evidence; diagnostics may retain the resulting read model without feeding it back into execution.
- Removed persisted `checkpoint.resume_eligibility` state. Resume eligibility now remains a local controller/UI decision derived from current authority; checkpoint status records the durable lifecycle outcome without caching a second actionable decision.
- Removed persisted `checkpoint.recovery_blocked` state. Blocked obligations, reasons, configuration signatures, and executable recovery actions now project exclusively from the canonical obligation ledger and provider evidence; checkpoint status retains only the durable lifecycle outcome.
- Removed write-only checkpoint repair and traversal projections (`authority_projection_reconciliation`, `lifecycle_journal_reconciliation`, runtime repair summaries, traversal policy, and recovery-sweep labels). Crash recovery now persists only the ledger and source offsets that execution actually consumes; diagnostics derive repair state from current evidence.
- Made provider-completion consistency a diagnostics-time projection instead of persisted checkpoint state, and reduced stale-controller audit persistence to its schema-owned evidence DTO. Stale-controller reconciliation no longer embeds repair summaries or another cached Resume decision.
- Removed the unused stale-controller checkpoint audit, last-committed source-index markers, and duplicate checkpoint `committed_chunks` scalar. Resume progress and diagnostic snapshot identity now read the run manifest’s canonical cumulative chunk count.
- Replaced persisted `resume_progress_in_flight` with invocation-local controller state. Only the completed, durable Resume progress comparison remains in the checkpoint for repeated-no-progress protection.
- Removed checkpoint-level source count, source-end, and run-settings timestamp aliases. Resume validation, recovery authority, and diagnostics now read the manifest’s single canonical source window; the settings snapshot remains the only persisted settings recovery value.
- Removed the persisted source-traversal cursor. The authority projection now derives the furthest traversed processing offset from canonical root-obligation windows, while the controller keeps only an invocation-local cursor during recovery sweeps; the contiguous safe checkpoint remains independently ledger-derived.
- Removed the cached checkpoint operational-pause record. Pause execution evidence remains invocation-local, while Resume summaries and terminal reasons now project the pause directly from the canonical obligation lifecycle and provider audit.
- Removed persisted recovery-child manifests and their controller callback. Child registration, state, parentage, consistency checks, and Resume selection now use the canonical obligation tree directly instead of maintaining a diagnostic mirror.
- Removed the duplicate context-overflow completion store. Recovery scheduler skip keys now derive from terminal canonical child obligations after restart, with only a local current-invocation key set retained while a scheduler is active.
- Converted persona audit proof into an invocation-local projection of the persisted canonical runtime context. Final reconciliation and diagnostics retain the proof without storing a second checkpoint copy of the same identity facts.
- Removed duplicate checkpoint storage for secondary controller-finalization failures. The canonical controller-exit diagnostic now owns that bounded evidence without copying it into recovery state.
- Removed checkpoint persistence for stale-lease callback observations and optional cleanup warnings. Both remain bounded to the controller invocation that observed them; neither can influence Resume authority or durable memory coverage.
- Removed the duplicate checkpoint controller-failure record. Primary failure identity, stage, transaction context, and bounded error details now have one durable owner in the canonical controller-exit ledger evidence.
- Removed dead compatibility-era imports, destructured values, aliases, and diagnostic locals across Memorize, profiles, scenes, relationships, and UI integrity checks. Production lint now runs with a zero-warning release gate instead of retaining a standing unused-code warning baseline.
- Removed the parallel text-link repair counter model and legacy-labelled integrity projections. Final reconciliation now publishes one canonical entity-link repair account plus present-tense unrelated-store, preexisting-record, and reobserved-repair diagnostics.
- Removed relationship-history provenance aliases and migration metadata. Current relationship records require explicit participant labels and use only `supporting_source_indices` plus `latest_update_indices`; the current state-card type-change operation is now named as a rekey rather than a migration.
- Removed range-to-index provenance fallback, the legacy-labelled relationship key-debt projection, and duplicate profile relationship/camelCase summaries. Source indices now exclusively generate display ranges, while profile diagnostics retain one canonical terminal-outcome collection and snake_case counters.
- Removed the idempotence fallback and writer for a stored durable-change boolean, along with the duplicate final-hash aliases. Current idempotence results require both canonical durable semantic hashes, derive convergence directly from that comparison, and fail closed with `durable_state_hashes_missing` when it is unavailable.
- Removed the former line-oriented scene-provider response contract and duplicate confidence-scope aliases. Scene detection now accepts only its current JSON response shape, while malformed output follows the existing bounded repair, smaller-batch retry, and deterministic fallback path; confidence diagnostics expose one attempt-level collection and one terminal-candidate collection.
- Removed the final graph-record read-time upgrade path. Current graph records are now constructed only at creation boundaries; reconciliation no longer manufactures missing IDs or link provenance, and idempotence projections fail closed on records without current identities instead of masking them with deterministic legacy defaults.
- Split Scene History construction from persisted-record validation. Scene loads and saves no longer synthesize deterministic IDs or legacy grounding states; non-current scene records now fail closed with a Fresh Start requirement.
- Removed Scene Stability gate-output and run-identity migration. Stability history now requires durable run IDs, compares only the current structured gate schema, reports schema coverage directly, and no longer publishes legacy migration progress or duplicate compatibility aliases.
- Simplified run-failure and provider-audit projections by removing the permanently empty superseded/migrated bucket and obsolete legacy-labelled aliases. Missing bounded diagnostic detail is now reported directly as pruned or unrecorded.
- Renamed the completed-run failure projection to `physical_failure_observation_count`, matching its authoritative accounting source and removing the last historical-failure alias from UI status projections.
- Routed feature clears for long-term memories, relationship history, epistemic knowledge, Canon, profiles, Story Arcs, arc summaries, and the session entity registry through the shared rollback-capable persistence boundary. Empty snapshot replacements are now recorded as durable clears instead of being mislabeled as explicit no-update outcomes.
- Removed startup settings migrations for obsolete template, scene-budget, compaction-budget, arc-budget, and consolidation field layouts. Current defaults now fill only absent current fields and never reinterpret an existing current value as a legacy sentinel.
- Advanced live-memory-health diagnostics to schema 3, replaced the legacy unknown-outcome label with the current `outcome_unknown` state, and removed the obsolete `legacy_field_name` projection marker.
- Replaced idempotence-result migration with a current-schema projection. Obsolete result schemas now fail closed instead of being rewritten, and current stored-verdict disagreement is reported directly as `stored_verdict_mismatch`.
- Replaced the misleading `automatic_stabilization_second_pass_writes` compatibility field with `reconciliation_write_accounting`, retained the explicitly scoped `literal_pass_2_writes`, and removed compatibility-semantics annotations.
- Renamed profile role cleanup from migration terminology to current-data normalization and renamed its diagnostic counter accordingly.
- Replaced legacy Arc Summary quarantine/backfill with a current verified-record assertion. Missing identity or verification fields now require Fresh Start instead of being synthesized during reads.
- Removed the backward-compatible durable-idempotence canonicalizer export; all consumers now use the single explicitly named semantic-state projection.
- Removed the list-only Continuity and contradiction-parser compatibility APIs. Production callers now consume the typed continuity verdict directly.
- Removed the untagged Scene Summary prompt fallback; scene summaries now require the current `[SCENE]...[/SCENE]` contract and malformed output proceeds through ordinary recovery.
- Removed duplicate run-status compatibility projections. Error accounting now exposes only `physical_failure_observations`, and normalized reports no longer retain a parallel legacy-status object.
- Added current Long-Term/Session record assertions and removed read-time Session ID synthesis. Manual memory creation now establishes graph identity before persistence; obsolete records require Fresh Start.
- Removed flat Relationship History descriptor conversion from the read path. Descriptor records must now use the current `{word, magnitude}` structure or fail closed with a Fresh Start requirement.

### Added

- Added an executable architecture release gate covering whole-state plain-data
  validation, provider registration/dispatch ordering, startup without prior
  heartbeat state, independent real-time persistence, and deterministic
  9,434-message finalization/idempotence replay.
- Added reusable fault injection across 18 execution boundaries, with assertions
  for transaction settlement, root-error preservation, Resume/UI agreement, and
  full/compact diagnostic serialization. Every boundary is also exercised under
  manual cancellation and page replacement.
- Added a shared production Fresh Start run-state reset used by both the UI and
  the startup release gate, proving that stale execution state is removed while
  unrelated chat data is preserved before the first provider dispatch.
- Added canonical controller-exit, transaction-snapshot, provider-registration,
  and bounded diagnostic-error DTOs, plus a design note documenting authority,
  effects, persistence, recovery, diagnostics, and UI projection boundaries.
- Added schema-owned stale-controller, unresolved-obligation, and compact
  failure-diagnostic DTOs with strict plain-data validation and stable nullable
  semantics.
- Added a schema-owned full diagnostics publication boundary with stable build,
  run, controller, provider-attempt, root-error, and transmission identities.
- Added a distinct durable `provider_registered` lifecycle stage and explicit
  provider-transmission evidence so diagnostics no longer count attempt
  allocation as a physical request.

### Changed

- Provider registration now snapshots audit and journal state, durably commits
  a fully validated proposed audit/journal/ledger aggregate inside the leased
  transaction, and publishes it only after durable success. Registration no
  longer mutates authoritative metadata before persistence.
- Leased metadata mutations now restore their pre-mutation aggregate when
  validation or checkpoint persistence throws, preventing partial ledger,
  audit, or journal publication.
- Durable cloning boundaries no longer permit `undefined`; transport, recovery,
  and diagnostic producers normalize their optional values before validation.
- Malformed-output recovery no longer reads hidden or non-enumerable recovery
  payloads from provider audit entries; callers supply canonical recovery state
  explicitly.
- Session and Long-Term now share a pre-transmission failure boundary that
  preserves the original exception and explicitly prevents provider retry for
  registration, receipt, or dispatch-publication failures that occur before a
  provider call.
- Persisted Short-Term recovery plans must now match the current schema and
  carry their configuration signature. Older or unsigned incomplete-run state
  fails closed with Fresh Start required instead of being rewritten in place.
- Removed the reachable Short-Term missing-plan and false-failure migration
  paths. Missing or incompatible incomplete-run state now has one clean-break
  result—Fresh Start required—and reconciliation reports inconsistent retained
  evidence without rewriting it from aggregate counters.
- Completed-run diagnostics are now validated and cloned only at their final
  publication boundary. A projection defect cannot abort the core commit; it
  produces an independently validated compact diagnostic-failure export.
- Continuity Check outcomes and unified-injection token accounting now cross
  schema-owned immutable read-model boundaries. Continuity failures expose a
  bounded diagnostic DTO instead of a live `Error`, and callers can no longer
  mutate injection's internal token-breakdown state.
- Unified injection now constructs and validates a complete read-only selection
  plan before mutating prompt slots. The plan records ordering, exact-content
  deduplication, upstream-budget accounting, placement, rejection reasons, and
  privacy-safe provenance; it also includes Triggered, Relationship,
  Epistemic, and State Ledger content that the former seven-tier merge omitted.
- Continuity Check now consumes canonical evidence records with stable candidate
  or source identities. Budget selection exports only content-free evidence
  identities, source ownership, record type, counts, and token estimates rather
  than maintaining anonymous prose blocks as an alternate fact model.
- Story Arc, Canon, Epistemic, entity-registry, Long-Term, Session, State
  Ledger, Scene, Profile, and Short-Term feature rollback snapshots now use the
  strict serializable-domain clone with named operation paths. Raw browser
  `structuredClone` failures can no longer escape those persistence boundaries
  without the offending path and stage.
- Removed every remaining direct production use of `structuredClone` from
  feature receipts, recovery manifests, run-status normalization, provider
  configuration projections, checkpoint/controller state, obligation reads,
  and final-reconciliation snapshots. An executable gate now reserves the raw
  clone primitive exclusively for `serializable-domain.js` after validation.
- Removed the obsolete Short-Term attempt-accounting compatibility fallback.
  Incomplete runs with an older accounting schema now fail closed with a Fresh
  Start requirement instead of importing an inexact physical-attempt count.
- Removed legacy attempt-label and Short-Term recovery-migration aliases from
  the canonical run diagnostics projection; it now reports only durable current
  attempt types and current-schema recovery state.
- Replaced provider-generation unlimited character bounds with an explicit
  nullable bound so the provider path no longer creates non-finite sentinels.
- Browser-side page-run recovery now accepts only the current marker schema;
  stale experimental markers are ignored instead of being interpreted as
  current interruption evidence.
- Targeted replay now requires current configuration evidence and a current
  checkpoint schema. Unsigned old obligations are ineligible, stale replay
  checkpoints require Fresh Start, and checkpoint updates omit transient
  command flags instead of persisting `undefined`.
- Character memories, relationship history, entity registries, Canon,
  Epistemic knowledge, and persistent character/group arcs now execute through
  the shared synchronous feature-persistence boundary. Feature modules can no
  longer publish a durable receipt without running the corresponding settings
  write and rollback contract.
- Stored character/chat memory entry points now validate the current schema and
  reject older test stores instead of invoking the historical migration ladder.
  New stores are schema-stamped at creation, and the automatic legacy Arc
  Summary rewrite has been removed from chat startup.
- Deleted the obsolete version-by-version character/chat migration functions,
  registries, and runner, and renamed the remaining startup entry points to
  describe their actual current-schema validation responsibility.

### Fixed

- Fixed controller exits dropping the original exception code when normalizing
  a recovery reason, so compact failure diagnostics retain both the canonical
  reason and the first root error identity.
- Fixed missing controller heartbeats persisting `Infinity` as an unavailable
  age and preventing a new Memorize Chat transaction from starting.
- Fixed malformed-recovery diagnostics emitting an explicit undefined
  `root_obligation_id` for canonical obligations.
- Fixed transport-failure persistence commands emitting an undefined parser
  outcome and fixed default provider attempts emitting an undefined recovery
  stage.
- Fixed generic provider-registration wrappers obscuring the originating
  serialization path, type, and failure stage.
- Fixed Session marking a request as sent before durable dispatch publication,
  and fixed Session/Long-Term classifying local dispatch-publication failures as
  provider transport failures.

## [0.9.93] - 2026-11-19

### Added

- Added a recursive plain-data boundary validator that reports the exact
  property path, value type, operation, obligation, and stage for callbacks,
  promises, accessors, class instances, cycles, and other runtime-only values.
- Added an operation-type effect executor whose runtime adapter registry is
  separate from immutable plans and which validates a complete plan aggregate
  before the first effect and every receipt before publication.
- Added sequential aggregate-effect execution with exact before/effect/after
  fault stages, completed receipts, pending plan IDs, and cancellation await
  points between owner writes.
- Added a production persistence architecture gate covering every durable
  writer, forbidden JSON-clone fallbacks, private retained plans, local replay,
  callback-free outcomes, and duplicate root-error prevention.

### Changed

- Multi-owner Long-Term persistence now produces plain owner plans, executes
  them through the runtime-only adapter registry, and exposes plain owner
  receipts in tier outcomes instead of returning callback-bearing results.
- Tier outcomes, run outcomes, persistence commands, provider-completion
  journal entries, and feature-persistence receipts now enforce the shared
  serializable-domain contract at their construction boundaries.
- Memorize authority, provider-attempt, live-health, and reconciliation UI
  projections now reject invalid runtime values instead of silently dropping
  them through JSON fallback cloning.
- Local serialization/programming failures are non-resumable, explicitly
  provider-independent, and cannot select a provider retry action.
- Provider journal schema 8 privately retains validated multi-owner effect
  plans until completion while diagnostics export only their availability and
  count. Incomplete state from schema 7 intentionally requires Fresh Start.
- Multi-owner Resume now replays the exact current-run journaled response and
  reports zero new provider requests before rebuilding and idempotently
  executing its local plans.
- Action-dispatch results, unit-of-work state, recovery capsules, diagnostic
  snapshots, and kernel diagnostics now enforce the same plain-data boundary.
- The action selector, execution aggregate, obligation projection, provider
  attempt audit, tier completion receipt, transaction snapshot/settlement,
  recovery manifest, and deterministic replay harness now validate through
  that boundary instead of relying on raw `structuredClone` failures.

### Fixed

- Fixed the v0.9.92 `DataCloneError` where a deferred Long-Term `commit`
  closure survived successful storage and was then passed into
  `createMemorizeTierOutcome()`.
- Fixed downstream local failures being recorded as pending provider recovery,
  which caused Resume to repeat provider work after the provider response had
  already completed.
- Fixed Long-Term controller handling adding a derivative “multi-owner recovery
  failure” after the extraction path had already recorded the root exception.

## [0.9.92] - 2026-11-17

### Added

- Added an immutable controller persistence-command contract containing exact
  workflow/controller/transaction/work-item identity, accepted candidate IDs,
  durable record mappings, per-record provenance and idempotency, transition
  intent, checkpoint effect, and journal receipt identity.
- Added a typed `candidate_identity` envelope that survives Session and
  Long-Term normalization, repair, deduplication, owner partitioning, and
  active/retired merging.
- Added explicit persistence saga phases for prepared commands, storage start
  and confirmation, pending canonical receipts, committed receipts, and
  compensation-required storage failures.
- Added a domain-neutral feature-persistence adapter so finalization,
  real-time, and reconciliation writers use the same validated command,
  rollback, idempotency-receipt, and observer-isolation primitives without
  joining the Memorize obligation graph.

### Changed

- Session and production multi-owner Long-Term now validate the complete
  canonical command before changing their memory stores. Multi-owner writes
  prepare every owner result and defer all owner commits until the aggregate
  command validates.
- Transaction leases now separate immutable owner/generation/page/cancellation
  identity from mutable revision. Expected same-owner revision advancement is
  rebased; genuine ownership or generation changes remain stale rejections.
- Provider journal schema 7 retains parser/validation candidate IDs, durable
  mappings, provenance, command receipts, checkpoint effects, and persistence
  receipt identity required for deterministic local replay.
- Resume presentation and controller eligibility now fail closed over the same
  base invariant decision. An executable later sibling cannot hide an invalid
  earlier obligation.
- Diagnostics retain one bounded current-attempt chunk table (64 entries with
  truncation metadata) instead of three duplicate full chunk arrays.
- Current execution-kernel, execution-context, unit-of-work, transaction-lease,
  and provider-journal schemas intentionally require **Fresh Start** for an
  incomplete run created by an earlier build.
- Session snapshots, chat-local and character Long-Term stores, Relationship
  History, profiles, scenes, Story Arcs and persistent arcs, State Ledger,
  epistemic knowledge, canon, entity registries, and Short-Term pass/final
  summaries now validate a complete persistence command before mutation.
- Independent commands now carry explicit workflow/controller/transaction,
  work-item, source-range, source-fingerprint, transition, checkpoint, and
  receipt identities instead of using a weaker feature-specific contract.
- Candidate identity is persisted on generated scene, arc, epistemic, State
  Ledger, Session, Long-Term, relationship, entity, profile, and summary
  records; save boundaries supply a deterministic identity only for
  user-authored or pre-existing records that did not originate in a parser.

### Removed

- Removed revision-only transaction lease rejection, post-write discovery of
  Session candidate mappings, immediate per-owner Long-Term writes before
  aggregate validation, duplicate current-attempt chunk exports, and the
  derivative “Session recovery incomplete” root error after an engine error.
- Removed direct unvalidated writes from the migrated feature stores and the
  assumption that settings-backed writers were exempt from persistence-command
  validation.

### Fixed

- Fixed the v0.9.91 failure where Session storage could commit child 340–349
  before `SME_DURABLE_RECORD_MAPPING_REQUIRED`, leaving that child in a
  non-actionable state while Resume incorrectly advertised sibling 350–359.
- Fixed ordinary same-controller transaction progress being recorded as nine
  false `transaction_lease_revision_mismatch` callbacks.
- Fixed provider journals recording durable IDs without the corresponding
  candidate map, provenance, validation identity, and checkpoint effect.
- Fixed failed feature storage leaving an in-memory success receipt behind
  after its domain state had been rolled back.

## [0.9.91] - 2026-11-17

### Added

- Added a canonical durable action engine that selects one exact obligation
  leaf, rereads the obligation graph after every bounded action, traverses
  siblings, and aggregates completed parents without provider replay.
- Added a production-path architecture inventory and nested Session recovery
  regression coverage for uninterrupted execution and crash/Resume after a
  committed grandchild.
- Added durable recovery-dimension and budget-state fields to the current
  obligation schema, plus the typed `transport_retryable` tier outcome.

### Changed

- Memorize Chat Session recovery now declares malformed/context-overflow
  children and yields control to the controller-owned action loop. Initial
  execution and Resume use the same graph selector, including exact nested
  leaf dispatch and local parent aggregation.
- The current obligation schema is intentionally incompatible with incomplete
  pre-change runs; use **Fresh Start** once after upgrading rather than
  reconstructing legacy recovery state.
- Truncated-output recovery retains its changed-dimension ladder (compact
  contract, structured JSON, smaller source range, and single-source decision)
  while durable child selection is controller-owned.

### Removed

- Removed the Memorize Chat controller's Session one-shot call followed by a
  hardcoded zero-attempt recovery decision.
- Removed Session's recursive child and partial-fragment execution from the
  controller-owned Memorize path; registered recovery work is now durable
  graph state rather than JavaScript call-stack state.

### Fixed

- Fixed the v0.9.90 nested Session failure where 30–34 committed but the
  executable 35–39 sibling remained unattempted and was reported as
  `SME_MALFORMED_PROVIDER_OUTPUT`.
- Fixed malformed/truncated provider output being categorized as an internal
  invariant failure, known recovery resumes being labeled unknown, and the
  central malformed-recovery summary reporting zero unresolved work while the
  canonical ledger still contained pending obligations.

## [0.9.90] - 2026-11-17

### Added

- Added typed tier outcomes and one canonical recovery-scheduler decision model
  for automatic dispatch, obligation commit, user pause, blocking,
  cancellation, and terminal failure.
- Added progressive multi-owner recovery tests covering exact shrinking owner
  subsets, duplicate-free persistence, automatic completion, and real recovery
  budget exhaustion.

### Changed

- Long-Term missing-owner coverage now remains active controller work. Valid
  owner results are persisted, the scheduler automatically requests only the
  missing owners, merges their coverage, and continues the chunk without a
  manual Resume.
- Session and Long-Term now cross the controller boundary through the same
  immutable typed-outcome and canonical scheduler decision contract. Expected
  Session pauses and blockers are data; unexpected faults remain exceptions.
- Chunk projections now distinguish Long-Term owner recovery, Session fragment
  recovery, multiple-tier recovery, blocking, and committed coverage.

### Fixed

- Fixed expected partial Long-Term output being thrown as an operational-pause
  exception and converted into `awaiting_manual_resume` despite having an exact
  executable recovery action.
- Fixed every operational pause being recorded as
  `recovery_budget_exhausted`; that lifecycle event is now reserved for a
  genuinely consumed budget, while other pauses retain their exact reason and
  action.
- Fixed missing-owner recovery being mislabeled as unresolved-fragment recovery
  in pause and chunk-status projections.

## [0.9.89] - 2026-11-16

### Added

- Added explicit multi-owner Long-Term coverage state for required, accepted,
  explicit-no-update, rejected, missing, durably persisted, and recovery-owner
  subsets. Resume now requests only the exact owners still missing coverage.
- Added a non-fatal diagnostic observer boundary and frozen-graph contract
  tests covering run manifests, provider audits, execution-kernel diagnostics,
  recovery projections, and UI/status observer failures.
- Added saga settlement evidence distinguishing rollback before any durable
  boundary from rollback to a boundary that preserves idempotent sub-writes.

### Changed

- Execution aggregate validation is now read-only. Mutable kernel
  initialization remains confined to aggregate creation and command-owned
  clones, so immutable diagnostic snapshots never enter an `ensure` mutation
  path.
- Missing multi-owner coverage now uses the exact
  `recover_missing_owner_coverage` command and reason instead of pretending
  that zero unresolved fragments require fragment recovery.
- Provider-attempt summaries project from private copies and current-schema
  run-status normalization no longer invokes legacy audit migration.
- Multi-owner persistence now calls the Long-Term store only for owners with
  accepted records. Explicit no-update owners receive structural receipts;
  omitted owners remain untouched until exact-owner recovery.

### Removed

- Removed the obsolete provider-attempt state and exported-summary migration
  implementations. Incompatible active execution state now has one behavior:
  reject it with a Fresh Start requirement.

### Fixed

- Fixed finalization passing a recursively frozen diagnostic snapshot through
  `summarizeCatchUpRunManifest` → `ensureCatchUpRunManifest` →
  `ensureMemorizeExecutionAggregate`, which reassigned
  `execution_kernel.schema_version` and raised a read-only-property
  `TypeError`.
- Fixed diagnostic projection failures escaping into the controller, rolling
  back finalization, and relabeling otherwise valid memory work as an internal
  execution failure.
- Fixed partial multi-owner responses persisting valid owners while losing the
  owner-coverage reason needed to resume without regenerating those records.
- Fixed omitted owners being passed through empty Long-Term persistence, which
  could age existing memories even though that owner had no accepted output.

## [0.9.88] - 2026-11-15

### Added

- Added an immutable Memorize Chat operation context carried by Long-Term
  failures, including run, controller, transaction, obligation, owner, source,
  action-handler, and provider-policy identity.
- Added a production ESLint `no-undef` gate and focused regression coverage for
  early-run provider policy, typed error origin, atomic rollback settlement,
  immutable operation context, and frozen diagnostic snapshots.
- Added one frozen post-settlement diagnostic snapshot identity with explicit
  logical-run, aggregate, transaction, and checkpoint revisions plus
  consistency validation.
- Added a production multi-owner Long-Term adapter. One structured provider
  response is locally validated and partitioned into isolated per-character
  persistence operations with exact source provenance and explicit no-update
  coverage.

### Changed

- Provider amplification is now evaluated at safe source boundaries after a
  bootstrap sample. An active recovery frontier retains its bounded per-leaf
  budget and cannot be stranded by an unstable early-run ratio.
- Coverage records are read-only terminal evidence during journal
  reconciliation; they can no longer create or reorder recovery children.
- Memorize Chat errors use explicit typed origins for internal, programming,
  transport, provider-output, validation, persistence, policy-pause,
  cancellation, stale-callback, external-blocker, and diagnostic failures.
- Policy refusal is returned as an operational pause rather than being wrapped
  as provider-attempt registration or transport failure.
- Memorize Chat now dispatches one base Long-Term request for the complete
  applicable owner set and one base Session request per source chunk. The
  combined Long-Term output allowance scales from the configured per-owner
  allowance while remaining capped by the generation budget.

### Removed

- Removed the legacy end-of-source malformed-output sweep and its diagnostic
  compatibility projection. Provider-audit projections can no longer select
  or dispatch recovery work.
- Removed the production loop that sent the complete source chunk separately
  for every character and consolidated each owner after every chunk.

### Fixed

- Fixed Long-Term's outer failure boundary referencing `rootObligationId` and
  `range` before those block-local values existed.
- Fixed the controller failure path referencing the block-local `total` value
  after an early exception.
- Fixed rollback and checkpoint settlement being persisted independently,
  which could leave a rolled-back transaction paired with an in-progress
  checkpoint.
- Fixed stale-controller and developer-idempotence UI paths referencing
  undefined production identifiers.
- Fixed diagnostics combining post-Resume sections from different semantic
  revisions and misattributing local lifecycle failures to provider transport.

### Known limitations

- The new production multi-owner path is covered by deterministic provider,
  partition, lifecycle, and controller-wiring tests but has not yet completed a
  live SillyTavern long-chat replay.

## [0.9.87] - 2026-11-13

### Added

- Added a closed Memorize Chat action dispatcher and durable action receipts
  for selection, execution start, attempt registration, provider request and
  response, atomic command commit, and checkpoint advancement. Resume progress
  now reports an action as executed only when a matching receipt exists.
- Added exact current-run completion lookup keyed by logical run, frontier
  leaf, physical attempt, command, source fingerprint, and controller
  generation, plus privacy-safe runtime rejection context.
- Added a strict multi-owner Long-Term response contract and pure partitioner
  that validate allowed owners, source provenance, explicit no-update owners,
  and cross-owner duplicate assignments before any record is accepted.

### Changed

- Session and Long-Term now execute network dispatch and journal replay through
  the closed kernel action dispatcher and no longer consult retained evidence
  before registering a provider attempt.
- Session and Long-Term can replay a journaled response only for the current
  logical run's exact frontier leaf and physical attempt. That replay performs
  no network request and remains idempotent through the atomic command ID.
- Provider completion journals and execution kernels use new clean schemas.
  Incompatible incomplete test runs are intentionally unsupported and require
  Fresh Start; no legacy migration or compatibility adapter is provided.
- Fresh Start now deletes the active provider completion journal along with
  the checkpoint, execution aggregate, controller state, and recovery state.
- Resume no-progress comparison now includes the action-handler revision,
  durable action receipts, exact attempt count, checkpoint, coverage, and
  pending-obligation count.

### Removed

- Removed cross-logical-run provider-response adoption, retained-evidence
  ranking/revalidation, retained-evidence lifecycle events, and the independent
  `retained-evidence-plan.js` execution authority.

### Fixed

- Fixed a new Session obligation being blocked before provider dispatch when a
  historical run contained an identical source range and fingerprint.
- Fixed local lifecycle/action failures being categorized as provider transport
  failures merely because their error codes contained the word `provider`.
- Fixed runtime rejection diagnostics omitting the bounded error message,
  subsystem, phase, obligation, attempt, selected action, controller invocation,
  page instance, progress impact, recovery state, and repeat timing.
- Fixed provider-journal inspection and export creating or mutating active
  state. They are now pure, non-throwing projections for absent or incompatible
  journals.

## [0.9.86] - 2026-11-13

### Added

- Added a canonical Memorize Chat execution kernel around the existing
  obligation aggregate. One idempotent provider-completion command now owns the
  exact run, frontier leaf, physical attempt, response, parser outcome,
  validation outcome, durable candidate mappings, recovery capsule, and
  terminal disposition.
- Added a journaled unit-of-work boundary for record persistence, aggregate
  revision, command receipt, and checkpoint advancement. Replayed commands are
  no-ops, and checkpoint updates that cross a nonterminal frontier leaf fail
  closed.
- Added durable, privacy-preserving recovery capsules. They retain exact source
  range/fingerprint, accepted fingerprints, durable record mappings, rejected
  fragment identities, provider profile, payload-availability flags, and a
  deterministic source-regeneration recipe without exporting private provider
  text.
- Added one canonical kernel status projection used by recovery authority,
  Resume, UI, and diagnostics, plus a non-throwing post-commit diagnostic
  observer and compact normalized diagnostic tables/events.
- Added an adaptive provider policy with native structured JSON as the primary
  Session/Long-Term protocol where supported, a three-transmission leaf limit,
  a run amplification guard, measured recovery-stage results, and conservative
  source-repartition eligibility.
- Added a redacted five-error regression fixture and deterministic tests for exact
  leaf/attempt identity, missing private payload recovery, duplicate/late
  completion, crash replay, checkpoint safety, parent/child frontier rules,
  clean-start initialization, observer isolation, native JSON, a 200-message run,
  and a synthetic 9,434-message run.
- Documented the characterized failure call graph, competing writers, target
  component boundaries, canonical model, commands, invariants, transaction
  boundary, crash/replay behavior, clean-start policy, and status derivation in
  `docs/memorize-chat-execution-kernel.md`.

### Changed

- Session and Long-Term successful completion paths now enter through the same
  atomic kernel hook instead of independently emitting parser, validation,
  staging, and persistence transitions.
- Every new Memorize Chat run creates its execution kernel at manifest creation.
  Controller-managed extraction fails closed if the kernel completion hook is
  absent; there is no legacy controller authority fallback.
- Providers with native schema support now receive a simple JSON-record
  contract on the initial request rather than first traversing the dense tagged
  modifier grammar. Compatibility providers retain the tagged parser and its
  conservative deterministic normalizers.
- Production malformed-output recovery is bounded to two additional
  transmissions after the original request, switches representation for
  structural failures, and no longer repartitions a source range merely
  because tags or modifiers were malformed. Context, source complexity, or
  output-size evidence is required.
- Compatibility providers without native schema enforcement now switch from a
  failed tagged contract to a plain, simple JSON-record contract within the
  same bounded recovery epoch. They no longer spend the second recovery call
  repeating the source prompt in another tagged representation.
- Resume authority now lets the committed kernel projection outrank retained
  planner snapshots and recovery-window guesses. “Resume available” requires
  the selected action to be executable from durable inputs.
- Diagnostic exports now include a compact kernel projection with normalized
  obligation, attempt, and recovery-capsule tables; bounded semantic events;
  invariant results; and explicit private/source-backed recovery availability.
- The live exception-to-outcome boundary now uses canonical current reason
  codes directly. The former legacy-named adapter and recovery-budget alias
  were removed, so controller, UI, and diagnostic status no longer depend on
  compatibility terminology.

### Fixed

- Fixed Session 40–59 and 80–99 becoming permanently blocked when accepted
  records and rejected-fragment IDs survived but private rejected text did not.
  Resume now reloads and fingerprint-verifies the exact source window,
  regenerates only that range, excludes already durable candidates/records,
  and deduplicates the replacement result.
- Fixed parser or validation evidence being attached to a root or sibling leaf
  while the physical response belonged to a recovery child. Atomic completion
  verifies one exact attempt/leaf pair and locally supplies any missing earlier
  projection stages in legal order.
- Fixed fully rejected or partially accepted validation outcomes inheriting the
  entire parser-accepted candidate set as downstream-accepted. The kernel now
  preserves the validator's explicit accepted subset and cannot assign one
  candidate conflicting accepted/rejected terminal dispositions.
- Fixed a late provider completion being correctly rejected by the kernel but
  then promoted to an application exception by the tier adapter. The first late
  callback is now recorded as a bounded diagnostic observation without
  reopening the terminal leaf; replaying that command is a no-op.
- Fixed contradictory blocked/resumable/controller/UI states. Durable blockers
  now outrank inferred plans, expected malformed output is a typed recovery
  outcome, and only unexpected invariant or persistence failures remain current
  application errors.
- Removed versioned Memorize Chat checkpoint migrations, legacy obligation
  reconstruction, legacy recovery authority fallback, and their version-pinned
  migration fixtures and validators. This project now supports only the current
  execution-kernel schema; incompatible saved runs must be discarded with
  Fresh Start rather than repaired in place.
- Provider-completion journals now reject both non-current schema versions and
  incomplete current-schema containers without rewriting either input. The
  resulting blocker explicitly requires Fresh Start.

### Recovery policy

- Crash recovery remains supported for runs created by the current schema.
  Provider completion replay, stale-controller settlement, exact source-backed
  regeneration, and idempotent record persistence operate only through the
  current execution kernel.
- Private response bodies remain local and optional. Source-backed recovery is
  blocked only when neither the private payload nor a fingerprint-matching
  source window is available.

## [0.9.85] - 2026-11-08

### Added

- Added an explicit owner/applicability proof to retained provider evidence,
  canonical adoption, Resume authority, journal exports, and lifecycle events.
  Long-Term evidence now requires the exact owner scope, Session evidence
  requires chat scope, and an explicit irrelevant/non-substantive decision
  cannot be overridden by matching request identity.
- Added a journal-owned retained-evidence decision effect and a semantic
  `retained_provider_evidence_reopened` transition. Immutable planner snapshots
  remain read-only while canonical state is reopened before parser,
  validation, or persistence continuation.
- Added production-path regression coverage, a minimized frozen-snapshot
  fixture, and a supplied-export release gate for the 9,434-message v0.9.84
  failure.

### Changed

- Retained-evidence planning is now a pure immutable decision boundary.
  Decision audits are appended through the provider-completion journal under
  the active controller transaction lease instead of being written onto the
  selected planner snapshot.
- Local effect-boundary failures are classified separately from provider
  transport failures. Resolved local failures remain available as historical
  diagnostics but no longer inflate the active error count or provider-fault
  accounting.
- Diagnostic projection now strips private retained provider response text and
  parsed record bodies from embedded recovery plans while preserving structural
  counts, owner/applicability proof, attempt identity, and lifecycle evidence.

### Fixed

- Fixed `Cannot add property retained_evidence_decisions, object is not
  extensible`, which occurred after v0.9.84 correctly froze its retained-
  evidence plan but the tier pipeline attempted to mutate the frozen cloned
  journal entry. The failure happened before any provider request.
- Fixed retained responses adopted from prior runs remaining in
  `pending_recovery` without a legal transition back to downstream processing,
  which made Resume repeat the same action and trigger
  `resume_no_progress_same_action`.
- Added an idempotent, zero-provider-call v0.9.84 migration that validates each
  adopted response against its exact owner scope, preserves valid adoption and
  durable-record identity, removes invalid adoption relationships, resolves
  the repeated local frozen-object errors, clears only the matching stale
  no-progress block, and recomputes Resume authority. A second migration pass
  makes no changes.
- Fixed legacy request-owner labels being treated as sufficient proof of record
  applicability. Parsed Long-Term records must target the requested owner (or
  carry a persisted semantic applicability proof); otherwise the retained
  response is rejected and the exact obligation is safely regenerated.

## [0.9.84] - 2026-11-06

### Added

- Added one immutable retained-evidence plan that records the canonical
  obligation and revision, physical evidence origin, current-run adoption
  relationship, evidence fitness, downstream cursor, exact lifecycle
  operation, provider/persistence requirements, blockers, candidate ordering,
  and application result. Selection, application-time revalidation, Resume
  eligibility, authoritative recovery, Session extraction, UI projection, and
  diagnostics now consume this shared decision.
- Added durable evidence-adoption relationships without rewriting a historical
  provider attempt's origin run, plus a pure Resume progress audit that compares
  obligation revisions, exact actions, downstream cursors, provider attempts,
  committed coverage, and pending counts. An unchanged Resume is now blocked as
  `resume_no_progress_same_action` until canonical state actually changes.
- Added a minimized redacted v0.9.83 retained-evidence fixture and focused
  regressions for adoption idempotence, monotonic recovery, verified candidate
  precedence, validated no-update evidence, UI/controller agreement, no-progress
  blocking, local-error accounting, legacy consolidation, journal repair, and
  migration convergence.

### Changed

- Retained evidence is ranked by verified usability rather than timestamp. A
  newer `completed_no_candidates` entry can replace earlier usable evidence
  only when parser and validation explicitly accept no candidates, persistence
  is settled as not required, and the ledger transition is verified.
- Canonical obligation state is now monotonic across repeat evidence
  observations. Evidence already adopted into an obligation with durable
  partial records and unresolved fragments routes directly to provider-backed
  fragment recovery; observing the same adoption again is an idempotent local
  no-op rather than a backward transition.
- Current local lifecycle and retained-evidence failures are exported and
  counted separately from provider transport failures. They remain unresolved
  until repaired, participate in terminal status, and can become the
  controller's preserved primary failure when they prevent progress.

### Fixed

- Fixed the v0.9.83 Session Resume loop where the 40–59 and 80–99 provider
  responses were repeatedly treated as unadopted prior-run evidence after their
  accepted records had already been persisted. Both now retain their exact
  durable records and fragment sets and resume with
  `recover_unresolved_partial_output_fragments`.
- Fixed 120–139 choosing a newer response with no private, parser, validation,
  persistence, or verified no-update evidence over the earlier usable partial
  response. Candidate precedence now selects the strongest verified exact
  evidence and exposes why every alternative was rejected or superseded.
- Added an idempotent zero-call v0.9.83 repair that removes parallel `:legacy`
  Session obligations when a fingerprinted canonical obligation exists,
  reconstructs adoption relationships, preserves committed work and attempt
  history, and reconciles pending completion-journal persistence only from
  canonical durable record IDs. A second pass performs no mutations.
- Fixed base Resume eligibility and authoritative recovery disagreeing about
  adoption versus fragment recovery, misleading `provider_request_not_started`
  exits after local lifecycle failures, false zero-unresolved-error summaries,
  and local reconciliation errors being counted as provider transport failures.

## [0.9.83] - 2026-11-06

### Added

- Added immutable transaction leases carrying logical-run, controller-instance,
  transaction revision/generation, obligation, attempt, and callback identity.
  Every asynchronous Memorize Chat persistence callback now validates its lease
  before mutating metadata and again before checkpoint persistence; late work is
  retained as a bounded `stale_lease_mutation_rejected` diagnostic instead of
  changing a rolled-back or replacement transaction.
- Added an explicit provider-attempt lifecycle state machine and state history,
  including durable controller/transaction ownership and the terminal
  `interrupted_completion_unknown` outcome. Schema-12 attempts receive an
  honest, zero-call lifecycle migration when their prior terminal state is
  known.
- Added one pure recovery-authority projection shared by the controller, Resume
  eligibility, recovery panel, and diagnostics, plus a non-throwing controller
  finalizer that preserves the primary failure while retaining bounded
  secondary cleanup failures.
- Added a redacted v0.9.82 controller/transaction failure fixture, a read-only
  supplied-export validator, and focused regressions for stale callbacks,
  orphan settlement, exact recovery selection, UI/controller agreement,
  ownership diagnostics, failure-safe finalization, and migration idempotence.

### Changed

- Long-Term and Session provider attempts now inherit the active controller and
  transaction lease identity through their shared execution context. Provider
  completion journal exports include the same ownership fields, while recovery
  exports expose the exact pending obligation, exact recovery stage, terminal
  obligation preservation, stale callback decisions, and secondary finalizer
  failures.
- Recovery UI states now distinguish actively running, automatically repairing,
  awaiting safe Resume, blocked, and completed states using the same
  authoritative projection as the backend. An authorized Resume names the
  exact next action and explicitly preserves completed sibling obligations.
- Historical provider evidence from another identified logical run is now
  informational and cannot become a current runtime blocker. Legacy evidence
  without a run ID remains usable only when attempt, obligation, source
  fingerprint, and lineage identities match exactly.

### Fixed

- Fixed the supplied failure where a Long-Term provider callback remained
  physically `running` after its transaction rolled back and controller closed,
  while the checkpoint stayed `in_progress`. The migration settles only that
  exact attempt as completion-unknown, preserves the completed Alex and Aster
  obligations, and offers Lillian's next safe
  `malformed_source_repartition` action without making a provider call.
- Fixed controller cleanup replacing the original checkpoint-persistence error
  with a `ReferenceError` from catch-only `canResume` and `pending` variables.
  All terminal exits now pass through the single failure-safe finalizer.
- Fixed generic ledger recovery text disagreeing with the detailed provider
  recovery stage, and prevented closed controllers, rolled-back transactions,
  running attempts, and resumable UI states from being projected
  simultaneously.

## [0.9.82] - 2026-11-06

### Added

- Added exact canonical-obligation lookup, per-obligation revisions, and a
  privacy-safe state fingerprint to retained-provider-evidence decisions.
  Selection and application diagnostics now retain both revisions,
  fingerprints, classifications, and the zero-call disposition.
- Added one authoritative action-contract table for provider-call and
  persistence requirements. The obligation projection, Resume eligibility,
  child scheduler, diagnostics, and UI status now consume the same contract and
  fail closed for unknown actions.
- Added a redacted v0.9.81 race fixture and 37 focused regressions covering the
  deliberate selection/application race, complete child initialization,
  terminal-child skipping, sibling dispatch, migration convergence, journal
  synchronization, action contracts, exact lookup, and state fingerprints.

### Changed

- Retained evidence is now re-queried and reclassified against the exact
  canonical leaf immediately before application. If reconciliation completed
  the leaf after selection, application is an idempotent local success instead
  of a rejected attempt to regress terminal coverage.
- Recovery scheduling now consults canonical child state in addition to the
  compatibility completion manifest. A terminal child is skipped even when a
  stale manifest omits it, and the next actionable sibling is registered before
  its provider request is dispatched.
- Newly declared recovery children now begin with the complete contract
  `recovery_child_not_attempted` / `dispatch_provider_request` /
  `complete_recovery_child_coverage` / `initial_child_dispatch`, including an
  explicit provider-call requirement and no persistence requirement.

### Fixed

- Fixed the supplied Session 0–19 stop where prior-run evidence for 0–9 was
  selected before reconciliation, reconciliation made 0–9 terminal, and the
  later adoption rejection aborted the controller before 10–19 could run.
- Fixed the Session 10–19 child being exported as unattempted but unactionable
  because its exact reason and recovery stage were null and its provider-call
  requirement was incorrectly false.
- Added an idempotent v0.9.81 migration that preserves both supplied 0–9 record
  IDs and all Long-Term work, repairs the 10–19 action contract, synchronizes
  terminal journal fields with the ledger, retires the stale adoption error,
  makes zero provider or memory-persistence calls, and performs no mutations on
  its second pass.

## [0.9.81] - 2026-11-05

### Added

- Added a pure retained-evidence provenance selector that distinguishes new
  current-run work, current-run downstream continuation, persisted-partial
  fragment recovery, exact prior-run adoption, terminal evidence, superseded
  attempts, missing private evidence, and identity mismatches.
- Added a first-class downstream cursor and separate physical/logical attempt
  completion fields. Pending-obligation diagnostics now export the producing
  attempt, furthest verified stage, durable-record and unresolved-fragment
  counts, exact next action, provider/persistence requirements, actionability
  reason, replay classification, and supersession status.
- Added a redacted v0.9.80 same-run replay fixture, focused lifecycle and
  migration regressions, and a read-only validator for the supplied diagnostics
  export.

### Changed

- Prior-run evidence adoption now rejects evidence from the active logical run.
  Current-run retained responses continue from their first incomplete local
  stage, while persisted partial records recover only their exact unresolved
  fragments without reparsing, revalidation, or repersistence.
- Parser candidate identities are now attached through an idempotent
  `parser_evidence_enriched` event instead of emitting parser disposition a
  second time. Historical earlier-stage evidence is recorded as a no-op when a
  later verified state already exists.
- Resume actionability is derived from canonical ledger state plus downstream
  cursor. Controller exit, run projection, and Resume now agree on exact
  fragment recovery versus local continuation, prior-run adoption, or a
  missing-private-evidence blocker.

### Fixed

- Fixed the supplied Session 10–19 failure where physical attempt 5 adopted
  itself as prior-run evidence, regressed `pending_recovery` to
  `provider_response_received`, and replayed `parser_partially_accepted` after
  three records were already durable.
- Added an idempotent v0.9.80 migration that preserves all five supplied Session
  records, their candidate mappings, both unresolved fragment identities, and
  physical attempt history while restoring exact fragment recovery. The repair
  makes zero provider or memory-persistence calls and its second pass is
  mutation-free.
- Reclassified six completed Long-Term reconciliation observations and the
  superseded malformed Session attempt as historical rather than current
  invariant violations. Provider-evidence ingress failures are now local
  lifecycle failures, and post-response failures are no longer labeled as
  requests that were never sent.

## [0.9.80] - 2026-11-05

### Added

- Added one exhaustive provider-evidence ingress contract for new dispatch,
  response completion, exact prior-run adoption, pending downstream work,
  parser/validation/persistence dispositions, transport failure, malformed
  settlement, recovery exhaustion, and terminal reconciliation. Every result
  now states whether another provider call or persistence step is required.
- Added an exact v0.9.79 repair fixture covering all six retained Long-Term
  completions, Session accepted attempt 4, malformed attempts 5 and 6, the
  three pre-existing durable Session record IDs and their candidate mappings,
  strict Resume selection, error partitions, and mutation-free second repair.
- Added explicit error-accounting fields for displayed records, lifecycle
  transition rejections, locally repairable reconciliation failures, and the
  intentional distinction between physical failure events and unresolved
  logical obligations.

### Changed

- Resume is reconciliation-first and fail-closed. It repairs journal/audit
  evidence, settles terminal attempts, validates the current ledger/runtime,
  rebuilds compatibility projections, and only then selects work. Exact
  retained evidence is advertised as local reconciliation with
  `provider_call_required: false`; inconsistent state cannot authorize a new
  provider request.
- Long-Term and Session completion replay now adopt exact terminal evidence
  with original run/attempt provenance instead of fabricating a current-run
  provider start. Owner, tier, root/leaf, range, fingerprint, terminal outcome,
  and private evidence must all match.
- Bounded malformed recovery now waits for each terminal physical attempt's
  semantic disposition before registering its successor. Provider transport
  failures, malformed responses, and accepted partial output retain distinct
  lifecycle classifications.

### Fixed

- Removed the equivalent-recovery/null-attempt fallthrough and prevented
  response journaling when neither a registered attempt nor exact retained
  response exists.
- Reused the six supplied Long-Term completions without provider calls and
  continued Session's accepted pending output locally before any equivalent
  regeneration. Missing private evidence now produces a precise local blocker.
- Settled physically terminal Session attempts out of `provider_running`,
  matched recovery by exact child identity, preserved all three durable
  Session records and mappings, and made repeated reconciliation idempotent.
- Corrected recovery presentation so local reconciliation, provider resume,
  and blocked evidence states are distinct; visible lifecycle errors are no
  longer attributed to provider transport.

## [0.9.79] - 2026-11-05

### Added

- Added one immutable root/leaf lifecycle identity contract and a shared
  Session/Long-Term coordinator that validates reducer outcomes at each active
  Memorize Chat boundary. Physical provider attempts now retain both root and
  exact leaf IDs, including an idempotent journal-backed migration for v0.9.78
  attempts that lost their leaf identity in the audit projection.
- Added verified journal acknowledgement states (`applied_verified`,
  `idempotent_duplicate_verified`, `rejected`, `pending_reconciliation`, and
  `not_applicable`) plus a fail-closed reducer receipt contract. Extraction
  callers can request a disposition but can no longer declare a ledger or
  manifest transition applied.
- Added `terminal_attempt_evidence_reconciled`, which validates exact identity,
  range/fingerprint, parser and validation evidence, persistence disposition,
  durable record/candidate mappings, leaf coverage, and later-attempt
  compatibility before locally closing stranded terminal work.
- Added a redacted v0.9.78 attempt-3/7/10 fixture and coordinator integration
  tests covering exact identity migration, false acknowledgement prevention,
  zero-call terminal repair, record preservation, parent gating, and
  mutation-free second reconciliation.

### Changed

- Automatic/manual Resume now repairs terminal journal evidence before
  selecting work. Exact-leaf retry settlement is mandatory; an unresolved
  identity creates a local reconciliation blocker instead of emitting an
  `unknown` settlement or dispatching another provider request.
- Provider-attempt audit schema is now 12, provider-completion journal schema is
  3, and the obligation ledger is schema 6 / implementation 8. Terminal journal
  attempts with pending persistence or unverified ledger acknowledgement now
  expose `reconcile_terminal_attempt_evidence` as a no-provider-call action.
- Compatibility owner/tier/range writers are presentation-only. They no longer
  create, settle, or invalidate canonical obligations; migration and
  `rebuildMemorizeCompatibilityProjection()` remain the only compatibility
  reconstruction boundaries.

### Fixed

- Repaired the supplied v0.9.78 Session 20–39 contradiction without repeating
  provider or persistence work. Attempt 7 now commits 20–29 from its retained
  durable record, attempt 10 remains committed with all three records, and the
  parent aggregates only after both leaves are terminal.
- Repaired terminal Session attempt 3 from its exact audit evidence to an
  explicit validated no-update persistence disposition.
- Removed direct production `ledger_transition: applied` /
  `manifest_transition: applied` assertions from Session and Long-Term paths,
  removed ambiguous root fallback from retry lookup, and prevented rejected
  reducer transitions from advancing downstream lifecycle stages.
- Candidate mappings are now applied as part of the same terminal evidence
  transition, eliminating the prior unknown-record ordering window while still
  refusing to fabricate missing candidate identities.

## [0.9.78] - 2026-11-05

### Added

- Added a documented Memorize Chat authority model and canonical query API.
  The provider-completion journal owns physical attempts, the obligation
  ledger owns logical coverage, and compatibility/UI fields are now one-way
  projections.
- Added an idempotent projection rebuild for tier/owner obligations, tier and
  general committed ranges, committed chunk counts, safe Resume offset, and
  executable next-work selection. Rebuilds perform no provider or memory
  persistence calls.
- Added a redacted v0.9.77 stale-Session-projection fixture plus 41 focused
  regressions and four projection property combinations covering Resume selection,
  strict partial verification, recovery-window retirement, candidate mapping,
  provider event ordering, and exact error partitions.

### Changed

- Resume now reconciles terminal provider completions, journal dispositions,
  parent coverage, stale recovery windows, and compatibility projections before
  selecting a range. Provider dispatch, checkpoint advancement, range blocking,
  and finalization gating read the canonical ledger rather than legacy tier
  arrays.
- Session partial-record verification now requires an exact canonical
  `pending_recovery` root, active unresolved recovery state, durable record
  identities, matching root/range/source fingerprint, and the exact selected
  action. Exact explicit aliases remain supported; loose range matches cannot
  satisfy identity checks.
- Long-Term and Session initial requests now register the physical attempt and
  await the semantic `provider_attempt_started` transition as one dispatch
  boundary. Long-Term durable persistence also retains exact candidate-to-record
  mappings while keeping private candidate fields out of stored memories.
- Provider-attempt audit schema is now 11; obligation-ledger schema is now 5
  with implementation version 7. Failure summaries expose stable retained
  identity sets for recovered, active, paused, unresolved, and migrated
  dispositions.

### Fixed

- Repaired the v0.9.77 contradiction where canonical coverage and the durable
  checkpoint proved 0–59 committed but stale Session compatibility fields
  replayed 40–59. Reconciliation now projects committed count 60 and selects
  normal traversal at 60–79 without re-running provider or persistence work for
  0–59.
- Terminal canonical roots now archive stale provider recovery windows, clear
  active unresolved intent and private fragment payloads, preserve durable IDs
  and historical accounting, and cannot re-enter partial verification.
- Completion-journal evidence now restores the three supplied Session durable
  candidate mappings idempotently. Proven prior transition gaps move to
  reconciled historical observations; unproven current-runtime violations stay
  active.
- Run error accounting now includes recovery-in-progress and
  superseded/migrated categories in the exact failed-obligation partition, and
  a null next action is classified as blocked rather than resumable.
- Compatibility projection now retains original source indices while
  intersecting tier coverage, including chats whose filtered processing offsets
  do not begin at the same numerical index as the source chat.

## [0.9.77] - 2026-11-04

### Added

- Added one idempotent semantic obligation API for Memorize Chat. Session,
  Long-Term, recovery, manifest, pause, and controller paths now report domain
  events; only the reducer, migrations, and deterministic replay harnesses may
  select raw lifecycle states.
- Added durable exact-partition child registration and recursive parent
  aggregation. Repartitioned parents close only after every registered child
  is terminally covered, without a provider call or duplicate persistence.
- Added journal-driven lifecycle reconciliation and a redacted v0.9.75
  `40–59` regression fixture. Terminal child evidence can repair a missed
  ledger projection, preserve durable IDs, advance contiguous coverage, and
  converge with zero mutations on a second pass.

### Fixed

- Recovery retries now settle the prior attempt through response and parser
  disposition, enter typed pending recovery, and only then start the next
  physical attempt. Parser and validation events can no longer skip their
  required evidence boundaries.
- Repaired the v0.9.75 false block in which Session leaves `50–54` and `55–59`
  were committed but parents `50–59` and `40–59` remained stranded in
  `provider_response_received`. Attempts 17/18 and their existing records are
  reused; the safe checkpoint advances from 40 to 60.
- Final controller-exit diagnostics now refresh transaction evidence after
  settlement, so a committed transaction cannot remain displayed as active.
  Terminal completion-journal evidence also closes the corresponding stale
  running live-health event.
- The lifecycle ledger is now schema 4 / implementation 6 and migrates prior
  runtime transition observations to bounded historical evidence before new
  semantic events are applied.

## [0.9.76] - 2026-11-03

### Changed

- Began the Memorize Chat controller cleanup with one typed lifecycle outcome
  contract and centralized reason registry. Expected pause/block results now
  normalize at a compatibility boundary instead of spreading new decorated
  `Error` conventions through the controller.
- Initial and resumed runs now enter through the same single-owner run engine.
  Concurrent invocations receive a typed blocked outcome while unexpected
  exceptions continue to propagate to the existing failure diagnostics.
- Session and Long-Term extraction now consume a named execution context for
  controller identity, provider recovery identity, and durable lifecycle hooks.
  Their provider, obligation, and source-coverage transitions now run through
  one shared tier pipeline.
- Context-overflow and malformed-child recovery now use a bounded iterative
  scheduler with exact skip, allowance, commit, and next-work accounting.
  Recursive private option overrides were removed in favor of the explicit
  execution context.
- Run outcome, recovery-button state, and exported diagnostics now derive from
  pure projection functions. Rendering no longer writes inferred status back
  into the recovery checkpoint, and the obsolete button-event compatibility
  adapter was removed.

## [0.9.75] - 2026-11-03

### Added

- Added the canonical Memorize Chat lifecycle model, an authoritative
  fail-closed obligation reducer, explicit recovery-leaf identity, and a
  versioned/idempotent v0.9.74 ambiguous-parent migration.
- Provider attempt registration and terminal completion now use one shared
  completion journal for both Long-Term and Session extraction. The journal
  records request/recovery identity plus explicit parser, validation,
  persistence, coverage, ledger, and live-health dispositions.
- Added a redacted attempt-399/400 regression fixture and coverage for illegal
  transition rejection, exact child recovery, migration idempotence, journal
  completeness, and controller-heartbeat closure.

### Fixed

- Session recovery no longer treats records persisted for one child range as
  proof that the entire parent range is covered. Committed 280–284 work is
  preserved independently, 285–289 remains an actionable paused leaf, and
  290–299 remains explicitly unattempted.
- `durably_committed -> provider_running` and every other illegal obligation
  transition are rejected before mutation rather than merely logged after the
  corrupting state change.
- Diagnostics refresh completion-journal reconciliation at export time, while
  migrated historical transition observations remain separate from new
  runtime invariant violations.
- Controller exit now settles any active transaction and closes provider,
  transaction, and await-point ownership in the durable heartbeat.

## [0.9.74] - 2026-11-02

### Added

- Provider completion now crosses a durable write-ahead boundary that retains
  the private terminal response before parsing and journals parser, validation,
  canonical persistence, recovery-child, obligation, and live-health
  dispositions by physical attempt ID. Resume replays only missing downstream
  steps and never repeats a terminal successful request.
- Memorize Chat now persists a controller heartbeat with the controller/page,
  transaction, provider attempt, owner/range, cancellation state, and exact
  await point. Staleness requires an old heartbeat plus the absence of every
  registered provider, persistence, save, background, and current-controller
  operation.
- Diagnostics now export a privacy-safe completion-journal projection and name
  terminal-attempt/ledger, manifest-child, persistence, live-health, heartbeat,
  and transaction inconsistencies directly.

### Fixed

- A successful malformed-repartition child can no longer be stranded as both
  `provider_running` and `unattempted` after its physical request is terminal.
  Retained output resumes at validation/persistence; committed records,
  manifest coverage, and ledger state are applied idempotently.
- Recovery continues independent unattempted siblings while an older terminal
  child awaits downstream reconciliation. Legacy v0.9.73 attempts whose raw
  output was never retained are preserved and explicitly paused instead of
  silently repeating the provider request or falsely completing the child.
- Impossible live-health combinations such as `response_received: true` with
  `provider_outcome: not_started` are reconciled to pending child coverage once
  no matching provider operation is active.

## [0.9.73] - 2026-11-02

### Added

- Memorize Chat now has one identity-backed obligation lifecycle for parser
  candidates, rejected fragments, downstream dispositions, duplicate
  candidates, durable records, recovered fragments, and explicit no-update
  decisions. All lifecycle counts are projections of stable ID sets.
- A typed transition table records predecessor state, evidence, durable fields,
  checkpoint effect, and controller-exit effect. Illegal transitions and
  provider reconciliation failures now export exact invariant IDs and affected
  obligations.
- Completion-first source traversal can durably queue unresolved Session
  fragments, continue independent later chunks, and run a mandatory recovery
  sweep before finalization while retaining the contiguous safe checkpoint.
- Deterministic lifecycle property tests, the real four-parser/one-downstream/
  one-durable/five-fragment fixture, and a six-chunk 0–119 canary now gate the
  persisted-record verification and recovery-backlog paths.

### Fixed

- Resume verification no longer treats the parser-accepted candidate count as
  the durable-record expectation. It verifies the exact durable Session record
  IDs, so one committed record is correctly expected even when four candidates
  parsed successfully.
- The v0.9.72 `committed_partial_record_verification_failed` state migrates to
  actionable focused recovery when its exact durable IDs verify. Parser history,
  committed records, five private fragment payloads, and completed Long-Term
  work are preserved without regeneration or duplication.
- Provider recovery windows now separate parser acceptance from durable record
  identities. Starting another recovery epoch cannot inflate or reduce the
  durable set, and the former cross-stage `Math.max()` value is retained only as
  an explicitly scoped parser-history compatibility projection.
- Stable Session candidate IDs and durable record-to-candidate associations now
  survive validation and persistence accounting without leaking transient
  repair identifiers into stored memory records.
- Incomplete runs can no longer report completed generation quality or zero
  current unresolved failures while authoritative pending obligations remain.
  Clean data quality remains a separate statement from operational completion.
- Provider reconciliation now includes recovery-in-progress obligations in its
  disposition partition and never reports `consistent: false` without named
  violated invariants.

## [0.9.72] - 2026-11-01

### Added

- Exhausted Session recovery now persists a new Resume epoch before dispatch,
  selects a fragment-identity decision contract as a genuinely changed stage,
  and prevents overlapping epochs while a registered physical request is
  active.
- Provider recovery diagnostics now separate the 20-request global ceiling
  from per-epoch and per-stage allowances. Stage-ladder exhaustion reports the
  remaining global allowance, eligible changed stages, elapsed wall time, and
  exact pause reason without mislabeling four attempts as global exhaustion.
- A sanitized replay fixture covers the supplied 9,434-message failure chain:
  one accepted Session record, two rejected fragments, four exhausted stages,
  reload, focused Resume, checkpoint 100 to 120, and immediate 120–139 work.

### Fixed

- Resume no longer marks an obligation `provider_running` before the physical
  attempt is registered. Persisted v0.9.71 running states with no matching
  provider request are repaired to exact pending work, and export diagnostics
  report any ledger/provider runtime mismatch by obligation and attempt ID.
- A verified committed partial Session record can no longer be downgraded by a
  later recovery attempt. Root persistence, partial-record persistence, and
  current-attempt persistence remain distinct; Resume verifies the durable
  record and excludes it from fragment regeneration.
- Null, missing, empty, malformed, and non-string diagnostic identifiers now
  use one total presentation formatter across recovery, finalization,
  continuity, and live-health UI. Presentation failures are nonfatal and
  cannot abort or roll back Memorize Chat.
- A later internal exception now supersedes a provisional recovery-pause exit
  for the same invocation, preserving exactly one final controller outcome
  with the actual exception and transaction state.
- Resume availability, actionable work, paused, blocked, running, and terminal
  counts now derive from the authoritative obligation ledger without the prior
  contradictory resumable/blocked projections.
- Fragment recovery asks the provider only for constrained semantic decisions
  keyed by the two stable fragment IDs; supported type, importance, expiration,
  and citation metadata are constructed and validated locally.

## [0.9.71] - 2026-11-01

### Added

- Session partial-valid output now enters a bounded, same-invocation automatic
  recovery loop. Accepted records are durably checkpointed first, then only
  stable rejected-fragment identities and their focused repair payload are
  retried; successful repair continues directly into the next source chunk.
- Automatic recovery exposes separate canonical `recovery_intent` and
  `recovery_stage` fields, per-controller request and wall-time bounds, durable
  crash recovery state, and live status details for preserved records,
  unresolved fragments, and remaining request budget.
- The 9,434-message offline replay now includes partial-valid Session output in
  every chunk and verifies automatic completion without a manual Resume,
  duplicate persistence, skipped ranges, leaked transactions, or premature
  checkpoint advancement.

### Fixed

- A recoverable Session partial response no longer becomes
  `awaiting_manual_resume` immediately after its first safe boundary. Compact
  fragment repair and later materially changed stages run automatically until
  success or an explicit bound is reached.
- Rejected fragments are retained privately at the durable partial boundary so
  a page reload can resume the exact unfinished fragment without regenerating
  accepted records. Raw fragment content is excluded from exported diagnostics
  and removed after recovery.
- Bounded recovery exhaustion is now one resumable operational pause across
  provider, run-status, recovery, and error-accounting projections rather than
  simultaneously appearing as a pause, terminal failure, and missing event.
- Partial-valid output is no longer described as wholly unparseable, and Arc
  or Profile finalization that was correctly not reached because source
  coverage remains incomplete is reported as not evaluated instead of a
  quality defect.
- Every new physical provider attempt carries its logical run and root
  obligation IDs, recovery intent, stage, source range, and recovery lineage;
  reconciliation now fails when retained attempt lineage is absent.
- Per-controller recovery request and wall-time limits now override the global
  safety ceilings correctly instead of being recorded but ignored.

## [0.9.70] - 2026-10-30

### Added

- Memorize Chat controller invocations now own an explicit runtime context for
  their checkpoint, active transaction, page/attempt identity, current
  obligation, primary failure, cleanup resources, and one durable exit record.
- Transaction diagnostics distinguish active, committed, rolled-back,
  commit-failed, and rollback-failed states and retain the owning chat, logical
  run, attempt, page instance, phase, tier, owner, and source range.
- A deterministic 0–19 partial-Session replay exercises the real button event
  adapter, operational pause, cleanup, exact Session-only Resume, partial-record
  deduplication, and checkpoint advancement without live provider calls.

### Fixed

- Operational pauses no longer throw `checkpoint is not defined`; the pause
  recorder uses the controller-owned checkpoint and preserves the exact pending
  Session obligation and recovery action.
- Chunk transactions are settled on validation pauses, cancellation, commit
  failure, unexpected exceptions, and handler cleanup. Settlement is
  idempotent, so a failed attempt cannot leave Resume blocked by an orphaned
  module-level transaction.
- Finalization ETA and provider-progress cleanup handles are initialized before
  the main controller try block. Cleanup failures are isolated and named, so
  one warning cannot hide the primary failure or prevent later cleanup.
- Resume presentation and exported diagnostics now account for active
  transaction locks instead of advertising progress while the controller is
  locked. Stale same-chat locks are rolled back only after the UI controller
  proves that no handler is running.
- Legacy tier coverage, safe-progress reporting, next recovery action, and
  provider reconciliation now defer to the authoritative obligation ledger;
  contradictory unresolved counts make reconciliation explicitly inconsistent.
- The current Session partial-output path preserves its three committed records,
  retries only unresolved fragments, reuses six committed Long-Term siblings,
  and advances the chunk only after the Session obligation is durably complete.

## [0.9.69] - 2026-10-30

### Added

- Memorize Chat now persists one authoritative obligation ledger spanning
  provider attempts, parser outcomes, downstream validation, staging,
  persistence, tier coverage, checkpoint eligibility, exact recovery action,
  and classified controller exits. Provider, checkpoint, diagnostics, and the
  recovery UI are projections of this shared state.
- A deterministic offline replay harness and sanitized canary corpus cover the
  historical malformed-output failures plus a complete 9,434-message control-
  flow replay without live-provider latency.

### Fixed

- Session output can no longer be reported complete when its only parser-valid
  record is rejected downstream. The preserved v0.9.68 Session 640–659 state
  migrates to an exact pending obligation while its completed Long-Term owners
  and the earlier 0–639 Session coverage remain safely reusable.
- Partial provider output now tracks accepted records and rejected fragments
  independently. Persisted partial records do not close the obligation until
  every semantic requirement is recovered or explicitly validated as no-
  update.
- Representation-only Session shape defects are repaired locally by whitespace
  canonicalization and lossless sentence-boundary partitioning. A genuinely
  invalid shape pauses for bounded validation recovery instead of disappearing
  into a generic tier-coverage gap.
- Chunks and checkpoints advance only when every enabled applicable tier is
  durably committed or explicitly validated as no-update. Pending Session work
  is shown as `pending_session_recovery`, and every resumable controller exit
  records an exact reason and next eligible action.
- Operational downstream-validation pauses no longer inflate current provider,
  persistence, or fatal error counts. Resume reopens only the exact pending
  tier obligation and preserves already committed records and sibling owners.

## [0.9.68] - 2026-10-29

### Added

- Repartitioned malformed-output recovery now persists an authoritative child-
  coverage manifest per root obligation. The manifest records expected and
  completed leaf ranges, explicit no-updates, pending/blocked/unattempted
  children, staged-record counts, per-child request use, budget epochs, and the
  exact next resumable child.
- Provider, checkpoint, and exported diagnostics now distinguish physical
  request success, source-unit completion, child-range completion, root
  recovery, parent-tier commitment, and operational recovery-budget pauses.

### Fixed

- Reaching a bounded recovery-request or wall-time budget before every sibling
  child is attempted now creates a yellow resumable operational pause instead
  of a terminal extraction error. A new Resume epoch receives a fresh bounded
  budget without increasing the configured limit.
- A successful child can no longer mark its parent root recovered, valid, or
  safely checkpointed while another required child is absent. Exact leaf
  coverage is required before root closure, with reconciliation failures
  exported when provider, owner, tier, or checkpoint state disagrees.
- Recovery implementation v5 reconstructs v0.9.67 child coverage from durable
  completed-child evidence. For the preserved Aster 600–619 obligation it
  retains 600–614, begins at 615–619, reuses the five completed Long-Term owner
  siblings and completed Session tier, and does not duplicate staged records.
- Current errors, operational pauses, recovered errors, historical malformed
  observations, and fatal failures now have separate accounting and UI states.
  Historical malformed responses remain exportable without making a safe
  budget boundary appear as a current failure.

## [0.9.67] - 2026-10-28

### Added

- Final owner-specific single-source recovery now classifies each unresolved
  unit as owner-relevant, owner-irrelevant, ambiguous, or non-substantive from
  bounded identity and discourse evidence. Proven irrelevant units and filler
  close as locally validated no-updates; ambiguous references still require a
  provider decision.
- OpenAI-compatible and Ollama recovery can keep immutable extraction rules in
  a system role and use native JSON-schema constraints. Adapters without those
  controls retain the bounded data-envelope fallback, and diagnostics identify
  the selected capability path.

### Fixed

- Recovery implementation v4 reopens only unresolved v3 source units. Existing
  staged records, producing-attempt provenance, sibling owners, and the safe
  source checkpoint remain intact across reloads and interrupted upgrades.
- Already committed source-unit records now remain part of root-obligation
  success accounting without being returned for a duplicate canonical write;
  a locally closed remainder can no longer relabel a two-record recovery as
  “completed with no candidates.”
- Conversational prose from a single-source request now receives at most one
  materially different contract-enforcement attempt. It is never converted to
  `NONE`, labeled as a parsed tagged candidate, or allowed to loop through the
  earlier recovery ladder.
- Provider diagnostics now account separately for unclassified response
  fragments, tagged and pipe candidates, parsed core fields, completed physical
  source-unit requests, completed source units, and fully recovered roots.
  Applicability decisions and locally avoided provider calls are also durable.
- Deterministic metadata such as owner, citation, importance, and expiration is
  reconstructed locally from the constrained `RECORD`/`NONE` decision instead
  of being regenerated by the provider.

## [0.9.66] - 2026-10-27

### Fixed

- Single-source malformed-output recovery now places bounded source text before
  the final `RECORD|type|0|claim`/`NONE` contract. This reduces conversational
  answers from models that weight prompt-tail instructions, but does not by
  itself enforce the contract on every provider. Recovery implementation v3
  reopens only unresolved v2 source units while preserving staged siblings.
- Persisting accumulated partial records no longer overwrites the latest
  provider response's candidate counts. Per-response accounting remains
  reconciled, and the accumulated durable count is reported separately.

## [0.9.65] - 2026-10-27

### Fixed

- Starting or resuming Memorize Chat now clears stale terminal, blocked, and
  “Incomplete — resumable” outcome cards while the run is active. The saved
  diagnostic history remains exportable, and the card is derived again from
  the current result after the run stops.

## [0.9.64] - 2026-10-27

### Added

- Provider-attempt audit schema v8 records each one-message recovery unit as an
  independent durable obligation, including its target fingerprint, bounded
  context range, permitted and observed citations, normalization decision,
  candidate accounting, and final record/no-update/blocked disposition.
- Diagnostics compare the persisted pre-v2 malformed-response/request baseline
  with requests observed under recovery implementation v2, while labeling the
  result as operational telemetry rather than a controlled provider A/B test.
- Single-source recovery now requests a small delimiter contract
  (`RECORD|type|0|claim` or exact `NONE`) and reconstructs the ordinary
  citation-bearing tagged record locally before it reaches canonical storage.
- Recovery implementation versioning reopens v0.9.63 terminal windows once for
  the materially changed recovery path without discarding committed siblings
  or restarting earlier stages.

### Fixed

- Fresh Start now clears the cached run-outcome snapshot, blocked/error card,
  header warning state, unresolved-error badge, recovery text, and targeted
  replay controls after the reset transaction commits. A prior run's
  “Blocked — recovery change required” result can no longer remain visible or
  reappear from in-memory diagnostics after its persisted state is removed.
- A malformed response for one source unit no longer aborts units that follow
  it. Later children are attempted independently, and valid records plus exact
  `NONE` decisions are saved before the root remains blocked on any failures.
- Exact one-record and local-citation diagnostics now derive from structural
  candidate evidence rather than the accepted-record array. A candidate with
  one valid local citation and only unknown optional syntax no longer reports
  false cardinality or missing-citation failures.
- Unknown optional modifier syntax is removed only when type, importance,
  expiration, claim, and the exact `sources=0` citation are already valid.
  Required fields, ambiguous values, multiple candidates, and missing or wrong
  citations are never inferred or repaired.
- Checkpoint, manifest, export, and recovery-panel lifecycle now persist
  `blocked_recovery_change_required` consistently. Installing this build
  converts an eligible old blocked checkpoint back to a resumable state.

### Tests

- Added regressions for the supplied Lillian 80–84 failure shape, per-unit
  continuation, exact candidate accounting, safe and unsafe modifier handling,
  pipe-contract reconstruction, durable unit outcomes, and one-time v0.9.63
  recovery reopening.

## [0.9.63] - 2026-10-26

### Added

- Malformed Long-Term and Session output now has a final bounded recovery
  dimension that requests exactly one citation-bearing record, or exact
  `NONE`, from one source message at a time. Each accepted unit is durably
  staged before the next request, so a restart skips completed units.
- Recovery diagnostics now retain content-free per-candidate rejection
  evidence, exact missing semantic units, staged partial counts, exhausted
  stages, the authoritative next eligible action, and blocked-loop status.
- Provider-attempt audit schema v7 separates one-message regeneration requests
  and successes from minimal-record regeneration and migrates unexplained
  same-signature checkpoint replays into their explicit permitted category.

### Fixed

- Resume no longer replays an equivalent root or minimum-record request after
  that source window has exhausted it. It advances to the one-message contract,
  while changed provider configuration starts a fresh bounded recovery epoch.
- Provider recovery state is now scoped to the exact child source fingerprint;
  accepted records and exhausted stages from a successful sibling can no
  longer contaminate the failing child window.
- Valid partial records and per-message `NONE` decisions remain pending until
  canonical persistence succeeds, then close the root obligation exactly once.
  Restarts deduplicate staged records and preserve all previously committed
  sibling and source progress.
- Checkpoint, provider-audit, export, and recovery-panel status now derive from
  the same unresolved obligations. Resume is offered only when a new recovery
  action can make progress; an exhausted identical path is shown as requiring
  a provider/configuration or build change.

### Tests

- Added regression coverage for authoritative stage eligibility, post-minimal
  one-message recovery, exact `NONE`, durable staging and restore, duplicate
  prevention, actionable rejection reasons, configuration-epoch reset, and
  checkpoint/provider diagnostic reconciliation.

## [0.9.62] - 2026-10-25

### Added

- Provider-attempt audit schema v6 now persists recovery stages, replay counts,
  requested versus actual response formats, selected parsers, accepted partial
  record counts, rejected-fragment reasons, terminal failure signatures, and
  the next eligible recovery action without exporting generated memory text.
- Memorize Chat diagnostics now include one central malformed-recovery summary
  even when source ingestion pauses before the automatic end-of-source sweep.
  The summary reconciles pending obligations, safe sibling owners, checkpoint
  progress, replay decisions, response-contract violations, and Resume utility.
- The recovery panel and canonical run-status classifier distinguish
  **Incomplete — resumable** from **Blocked — recovery change required**.

### Fixed

- Structured-JSON recovery now tries the requested JSON contract first, then
  explicitly detects and strictly parses usable tagged output when a provider
  ignores that contract. Citations, modifiers, provenance, validation, and
  safety checks remain identical to ordinary extraction.
- Mixed recovery responses preserve independently valid records while retaining
  exact rejection evidence for malformed fragments. If the remaining output is
  unresolved, valid records are persisted once without closing tier coverage.
- Minimum-size source windows gain one bounded, materially different fallback
  that requests a single citation-bearing record with optional modifiers
  removed, or an exact `NONE` result. Resume skips exhausted intermediate
  recovery stages instead of rebuilding the same ladder from its beginning.
- Repeated identical terminal recovery signatures now disable ordinary Resume
  while preserving the checkpoint and all safe work. A changed source or
  provider configuration produces a different signature and permits a new
  bounded attempt.
- Successful Long-Term siblings remain reusable inside an uncommitted parent
  chunk, while resumed provider accounting identifies only the unresolved
  owner or Session obligation as a permitted checkpoint replay.

### Tests

- Added a sanitized v0.9.61 replay fixture plus strict JSON, tagged fallback,
  mixed partial output, minimum-window fallback, durable partial persistence,
  sibling reuse, replay accounting, loop blocking, configuration-change reset,
  diagnostics, and UI-status regression coverage.

## [0.9.61] - 2026-10-23

### Fixed

- Malformed-output changed-dimension instructions now follow the original
  extraction prompt, preventing the original output contract from overriding
  recovery on instruction-order-sensitive local models.
- Minimum-size Long-Term and Session source windows now receive one bounded,
  citation-required structured-JSON rescue after tagged output and deterministic
  repartition are exhausted. The result still passes through the ordinary
  parser and provenance gates; an unsupported response remains safely paused.
- Extraction coverage is no longer marked complete merely because the provider
  returned a response. Long-Term and Session ranges become complete only after
  an explicit no-candidate result, a validated no-write outcome, or successful
  persistence, eliminating contradictory completed/unresolved child records.
- Retrying a still-pending checkpoint obligation is explicitly identified as a
  permitted resume request in provider-attempt diagnostics instead of an
  unexplained equivalent transmission.
- Resume restores now revoke legacy owner-range completion markers when the
  provider audit proves that the same Long-Term obligation is still terminally
  unresolved, preventing a false safely-committed range from blocking recovery.

### Tests

- Added recovery-instruction ordering, minimum-window structured rescue,
  post-persistence coverage, and pending-checkpoint retry regression coverage.

## [0.9.60] - 2026-10-23

### Fixed

- Long-Term and Session prompts now present one canonical tagged-record
  modifier grammar immediately before output, use `sources=` consistently,
  require citations, and avoid conflicting legacy examples. Changed-dimension
  regeneration and compact repair use the same grammar.
- Modifier parsing now reports privacy-safe structural subtypes and field
  positions instead of grouping nearly every defect under
  `invalid_modifier_syntax`. Unambiguous aliases, duplicate separators,
  numeric source lists, value casing, and identical duplicate modifiers can be
  normalized locally; conflicting keys, ambiguous delimiters, malformed
  entity/type pairs, and invalid values still enter bounded provider recovery.
  Local normalization never invents a citation or identity and is recorded as
  a notice.
- Provider-attempt audit schema v5 separates physical failure events from
  unique failed, recovered, and unresolved logical obligations. It preserves
  exact malformed, transport, parser, validation, normalization, and partial
  output counts even when bounded attempt details are pruned.
- Provider transport failures now retain bounded, content-free recovery
  lineage, including obligation, tier, request kind, failure class, recovering
  attempt, and final impact. Legacy schema-v4 exports migrate with an explicit
  limitation when their already-pruned lineage cannot be reconstructed.
- Equivalent-request accounting is now shared by provider reconciliation and
  performance diagnostics. Transport retries and restored in-flight attempts
  are explicitly permitted, repartition children carry a source-range change
  dimension, and unexplained equivalent transmissions make reconciliation
  inconsistent instead of being hidden by an unrelated Short-Term counter.
- Automatic stabilization now reports every literal pass, its mutation count,
  the convergence pass, dependency edges, and the stable final verification
  pass. The legacy `automatic_stabilization_second_pass_writes` field now
  describes literal pass 2 rather than silently containing the last pass.
- Canonical narrative alias rewriting now reaches a bounded internal fixed
  point in one reconciliation call, preventing a newly exposed deterministic
  alias from requiring another full stabilization pass while retaining
  multi-pass verification as a safety net.
- Recovered Session parse failures are described as historical and recovered,
  yielding `completed_recovered_errors` rather than current generation-quality
  attention when no obligation remains unresolved. Candidate-level citation
  exhaustion remains a safe-rejection notice and never persists ungrounded
  data.

### Tests

- Added modifier subtype, privacy, normalization, prompt-grammar, failure-scope,
  provider-lineage, pruning, equivalent-request, restored-attempt,
  repartition-dimension, three-pass stabilization, narrative fixed-point,
  recovered-Session wording, provenance rejection, and supplied-run accounting
  regression coverage.

## [0.9.59] - 2026-10-19

### Fixed

- Long-Term and Session tagged-output parsing, structural analysis, partial
  classification, and recovery now share one authoritative lexical grammar.
  Accepted records can no longer be simultaneously reported as zero valid
  records plus rejected fragments; any future count disagreement stops with an
  explicit developer consistency failure instead of becoming a recovery count.
- Harmless local normalization, prose wrappers, and accepted partial fragments
  are now reported as notices rather than recovered extraction failures.
  Provider-attempt audit schema v4 migrates v3 `strict_partial_valid_preserved`
  inflation deterministically and exposes parser-count consistency.
- Run-status accounting now distinguishes notices, genuine malformed
  obligations, recovered failures, unresolved failures, empty results, and
  provider transport failures. A recovered failure always has a corresponding
  historical failure observation.
- Malformed-output recovery now sends compact repair requests only when a
  rejected tagged fragment contains usable claim content. Empty, prose-only,
  unsupported, and other non-repairable shapes proceed directly to bounded
  changed-dimension regeneration, reducing ineffective provider calls.
- Final identity reconciliation now rechecks every card-local relationship map
  after cross-store entity merges and the finalized roster are available. Late
  unresolved pairs are quarantined during automatic stabilization instead of
  becoming a first-pass mutation in the following manual idempotence check.

## [0.9.58] - 2026-10-16

### Fixed

- Session extraction now imports the SillyTavern chat-identity helper used by
  provider-attempt diagnostics. This prevents an immediate pre-request
  `getCurrentChatId is not defined` failure on every Session source window.
- Pre-request Session programming errors, provider transport failures,
  post-response processing failures, and persistence failures now retain
  distinct live-health and diagnostic classifications.
- Incomplete Long-Term or Session coverage now produces an automatic safe
  pause rather than a misleading user-cancellation message. Manual Cancel
  remains independently identified.
- Finalization is blocked while source-tier coverage is incomplete. Resuming a
  v0.9.57 checkpoint invalidates any premature finalization commits, preserves
  safely committed tier work, replays only the missing tier, and performs the
  definitive reconciliation after complete source coverage.

## [0.9.57] - 2026-10-16

### Added

- Long-Term and Session extraction now share a bounded malformed-output
  recovery ladder: strict parsing, conservative local normalization, a compact
  repair of the actual malformed response, changed-dimension regeneration,
  and deterministic 20-to-10-to-5 source-window repartition. Per-obligation
  limits cap recovery at two split levels, 20 added provider requests, and six
  hours of observed recovery time between requests for slow local providers.
- Memorize Chat now performs a durable, restart-safe pre-finalization sweep of
  eligible unresolved Long-Term and Session obligations. It persists every
  target, skips committed children, makes at most two sweep rounds, and leaves
  a truthful terminal error only after the bounded policy is exhausted.
- Privacy-safe malformed-response diagnostics now retain structural shape,
  precise reason codes, parser and normalization paths, recovery lineage,
  changed dimensions, stage timing/counts, child coverage, and final recovery
  disposition without exporting prompts, response text, or private facts.

### Changed

- Manual targeted extraction replay supports Session as well as Long-Term
  obligations and remains a last-resort control after automatic recovery.
- Scene batch diagnostics now retain privacy-safe response shape and exact
  repair failure details while preserving deterministic fallback as a notice
  whenever every candidate still receives a terminal decision.
- Partially valid tagged output follows an explicit conservative policy:
  complete records continue through normal validation, while malformed
  fragments are rejected and recorded instead of being silently treated as
  `NONE`.

### Fixed

- Format repair no longer resends the full extraction task with one appended
  instruction. The repair request operates on the bounded malformed response;
  only a later recovery stage regenerates from source with materially changed
  instructions.
- Parser exhaustion is no longer caught and relabeled as a provider transport
  failure, and each physical attempt receives exactly one terminal outcome.
- Empty responses now enter malformed-output recovery rather than being
  accepted as an empty result. Tagged-output failures no longer use
  `invalid_json` as a generic fallback.
- Malformed repartition verifies complete child coverage before closing its
  parent, reuses safely committed child checkpoints after interruption, and
  does not spend request budget on children already committed.

### Tests

- Added malformed-shape normalization, actual-response repair,
  changed-dimension regeneration, provider/parse failure separation,
  Long-Term/Session parity, 20-to-10-to-5 repartition, child coverage, hard-cap,
  durable automatic-sweep, pruned-accounting, recovered-status, and supplied
  88/83/5 accounting-shape coverage.

## [0.9.56] - 2026-10-12

### Changed

- Memorize Chat diagnostics now use one versioned classifier that separates
  durable lifecycle (`completed`, `incomplete`, `blocked`, or `failed`) from
  outcome severity. Completed runs with unresolved extraction obligations are
  shown in red as `Completed with N errors`; recovered failures and safe quality
  notices remain completed and use warning presentation.
- Error exports now distinguish current-attempt retained records, cumulative
  failure observations, malformed physical responses, unique failed,
  recovered, and terminal-unresolved obligations, fatal run errors, nonfatal
  generation errors, and safe notices, with explicit scope, units, retention,
  authority, and reconciliation invariants.
- Targeted extraction repair now records invocation and original lineage,
  provider/parse/persistence outcomes, before/after unresolved totals,
  recovered and remaining obligation IDs, and status transitions. Its button
  includes the exact eligible repair count and interrupted invocations resume
  without resetting attempt history.
- Provider-efficiency diagnostics now separate active attempt wall time,
  provider time, and between-attempt wait time and include operation/category
  counts, segment distributions, amplification, longest requests, and bounded
  avoidable/unavoidable overhead estimates. Per-segment diagnostics also state
  whether the adaptive recovery-growth cap applied.
- Bounded provider-obligation detail now archives exact aggregate counters, so
  unique failed, recovered, unresolved, and coverage totals remain
  authoritative after older successful detail records roll off.
- Short-Term finalization now separates the overall phase from each provider
  request. The live display reports the durable source-message boundary,
  committed pass count, estimated remaining pass count, and the current
  request's output against its maximum rather than implying that reaching or
  resetting the output counter advances the 17 high-level phases.

### Fixed

- A fully traversed, finalized Memorize Chat is no longer labeled `partial`
  merely because nonfatal provider or parsing failures were observed. Durable
  completion evidence controls lifecycle; unresolved terminal obligations and
  integrity failures control error severity.
- Ordinary Short-Term compaction passes now advance retained ledger entries
  through commit-start and durable-commit states. Completed legacy ledgers are
  reconciled from exact commit counters, preventing successful entries from
  remaining indefinitely at `response_observed`.
- Short-Term remaining-time estimates now cover the current request plus the
  estimated provider requests still needed for the uncommitted tail. An
  already-remaining request estimate is no longer reduced a second time by the
  full high-level phase elapsed time.

### Tests

- Added lifecycle/outcome precedence, supplied-run error-scope reconciliation,
  all/partial targeted replay, legacy migration, bounded-detail accounting,
  provider-efficiency, and Short-Term segment-ledger commit/reload coverage.

## [0.9.55] - 2026-10-08

### Added

- Completed runs with terminal malformed Long-Term obligations now expose a
  targeted replay control. It can retry one validated owner/range or every
  eligible failure, verifies the current chat identity and exact source
  fingerprint first, persists progress after every target, reuses the normal
  format-repair and memory-validation pipeline, and refreshes generation debt
  without rerunning successful extraction windows.
- Reduced Short-Term recovery segments now grow conservatively after four
  consecutive successes. Each increase is capped at 1.5x and 32 messages,
  requires proven context headroom under the current configuration, and is
  persisted with the reload-verified successor plan.

### Fixed

- Short-Term physical provider attempts are now recorded in durable scalar
  lifecycle accounting instead of being recomputed from the last 64 retained
  diagnostic events. Current-attempt, cumulative, terminal-outcome, retry,
  fallback, and segment-size totals survive detail pruning and restart; legacy
  retained-only values are labeled as inexact lower bounds rather than added
  to new totals.
- Request-start and terminal Short-Term accounting boundaries are saved before
  proceeding, so a browser/process interruption is classified as interrupted
  on restore instead of silently disappearing from attempt reconciliation.

## [0.9.54] - 2026-10-08

### Fixed

- Short-Term crash recovery now recognizes a legacy committed compaction
  checkpoint even when the prior build already cleared both its active plan
  and post-commit marker. The recovery panel can expose the proven safe
  boundary without writing state; Resume then archives the predecessor,
  removes its false failure exactly once, reload-verifies a synthesized marker,
  and starts the successor at the first uncommitted message.
- Recovery exports now include a privacy-safe extension/build identity and the
  loaded Short-Term recovery schema version, while unsafe checkpoint, summary,
  source, tail, run, or phase mismatches retain exact blocking conflicts.

## [0.9.53] - 2026-10-08

### Fixed

- Short-Term recovery now retires each committed segment plan before creating
  and reload-verifying its successor from the new summary hash and exclusive
  source boundary. Legacy checkpoints that left a committed predecessor active
  are repaired without regenerating that range or contaminating the failure
  ladder.
- Post-commit successor persistence failures are distinguished from provider
  failures, remain resumable from the safe boundary, and cannot trigger a false
  minimum-floor exhaustion. Provider attempts are counted once per actual
  transmission rather than once per diagnostic lifecycle event.
- Blocked final reconciliation no longer emits the contradictory
  `integrity_audit_consistent` reason for an unevaluated integrity audit.

## [0.9.52] - 2026-10-08

### Fixed

- Short-Term finalization now consumes a reload-verified reduced recovery
  segment as the exact saved range before returning to conservative adaptive
  sizing. Pre-dispatch validation failures no longer fabricate null-range,
  one-message provider failures or exhaust the minimum-segment ladder.
- Memorize Chat now reconciles cumulative recovery history separately from the
  current Resume attempt and uses one eligibility decision for the backend and
  Resume button, with precise plan, source, summary, configuration, and floor
  conflicts retained in bounded diagnostics.
- Required finalization failures now block final reconciliation, automatic
  stabilization, completed-run hash certification, clean integrity labels,
  and successful timing samples. A manual Developer check on an interrupted
  run is explicitly labeled as partial-state idempotence only.
- Provider diagnostics now retain bounded terminal malformed obligations and
  report source traversal, valid generation, safe checkpointing, accepted
  no-update outcomes, and terminal failures as separate coverage concepts.

## [0.9.51] - 2026-10-04

### Fixed

- Memorize Chat now distinguishes root extraction health events from actual
  Long-Term and Session provider requests. A bounded provider-attempt audit
  accounts for original requests, context-overflow children, format repairs,
  malformed-response reasons, changed recovery dimensions, and terminal
  reconciliation without retaining prompts or responses.
- Malformed Long-Term and Session extraction output receives at most one
  schema-focused repair request. Equivalent retries are exposed, context-limit
  lookup reports hit, expiry, invalidation, or signature mismatch, and every
  repartition child retains its parent/root lineage and effective budget.
- Page replacement diagnostics now report confirmed browser discard and
  retained extension/host navigation intent separately. When browser evidence
  cannot distinguish refresh, renderer failure, or host navigation, the result
  is explicitly `cause_unavailable` rather than a guessed cause.
- Ambiguous and apparent self-pair relationship-history records are quarantined
  from injection and usable relationship propagation. The relationship-quality
  summary now reconciles unresolved profile fields with final-audit pair debt.

## [0.9.50] - 2026-09-30

### Fixed

- Fixed a malformed context-limit helper call that caused `generate.js` to
  fail parsing and prevented Smart Memory Enhanced from loading in
  SillyTavern.
- Added `generate.js` to both standard release test commands' syntax checks so
  a load-blocking parser regression fails validation before another release.

## [0.9.49] - 2026-09-30

### Fixed

- Memorize Chat now recognizes structured provider context-overflow errors,
  including LM Studio's `exceed_context_size_error`, through nested connection
  wrappers instead of recording them as generic provider failures. Long-Term
  and Session extraction immediately repartition only the failed obligation
  and retry its ordered child ranges within the same attempt.
- Each successfully recovered overflow child is saved as its own safe
  transaction boundary. Resume restores matching child fingerprints instead
  of duplicating them, and durable owner-level Long-Term obligations preserve
  successful siblings completed before another owner overflowed.
- Provider-reported runtime context ceilings are stored separately from the
  user's preferred context size, scoped to the provider/model/profile/endpoint
  transport signature, retained in crash-recovery state, and used by resumed
  preflight planning. Runtime discoveries expire after seven days or cease to
  apply when that signature changes.
- Extraction preflight now reports configured and effective context ceilings,
  output reserve, safety margin, protocol overhead, local prompt estimate, and
  provider-reported prompt/context totals. Repartitioned root ranges count as
  safely completed tier obligations and retain source fingerprints, citation
  mapping, parent/child lineage, and physical overflow outcomes in diagnostics.

## [0.9.48] - 2026-09-29

### Fixed

- OpenAI-compatible direct streaming now exports a bounded, content-free SSE
  event audit that distinguishes completion sentinels, empty/invalid events,
  embedded provider errors, missing or null deltas, reasoning-only events,
  alternate content fields, usage records, and keepalives. A trusted endpoint
  that returns HTTP 200 without content can retry the identical request once
  through SillyTavern's authorized non-stream proxy, with linked transport
  attempts and no duplicate summary persistence.
- Short-Term recovery now rounds a failed 169-message segment to the intended
  85-message successor, persists and reload-verifies the full plan before
  Resume, exports that verified plan and the actual recovery ladder, and proves
  the exact saved range and signature consumed by the resumed request.
- Browser freeze/resume and visibility events are now neutral lifecycle facts,
  not inferred resets or runtime reinitializations. Repeated facts coalesce,
  every observed page instance has bounded lineage, and a prior page recovered
  from the durable ledger carries explicit provenance.
- Physical extraction accounting preserves manual stops, unknown interruption,
  page replacement, confirmed discard, and runtime-reset causes as distinct
  terminal outcomes while retaining exact attempted-versus-terminal totals.
- Profile generation now presents relationship descriptors as closed enums,
  rejects compound/prose values with distinct reason codes, and makes one
  rejected-fields-only correction attempt before preserving authoritative prior
  values. Unknown semantic descriptors remain rejected.

## [0.9.47] - 2026-09-26

### Fixed

- Short-Term finalization now commits and reload-verifies the next reduced
  segment plan before offering Resume. Recovery plans include exact source,
  parent-summary, prompt-shape, output-budget, and effective-request
  fingerprints; stale or exhausted plans are refused before another provider
  request, and the bounded reduction ladder retains progress across restarts.
- OpenAI-compatible diagnostics now distinguish empty bodies, error envelopes,
  missing or empty choices/messages/content, whitespace-only output, empty SSE
  streams, aborts, usage, finish reasons, and proxy versus direct transport
  without retaining response text.
- Browser-run diagnostics now classify a discarded tab only from
  `document.wasDiscarded`; other page replacements remain explicitly unknown.
  Hidden and frozen documents save the latest safe checkpoint, while completed
  chunk, scene, and request histories are bounded in memory during long runs.
- Physical extraction accounting now derives every exported view from one
  current-run ledger and maps each attempt to one canonical terminal category,
  including formerly retained running attempts after page replacement.
- Restored profile quality now uses the same terminal-accounting validator as
  generation and export. A preexisting profile is no longer double-counted as
  an additional preserved terminal outcome, and completed scene checkpoints
  restore their compact request, decision, fallback, boundary, and accounting
  fields with explicit availability for legacy records.

## [0.9.46] - 2026-09-23

### Fixed

- Short-Term recovery now persists and consumes an exact segmented rebuild
  plan. Resume constrains the real provider prompt to the saved source range,
  verifies its source and parent-summary fingerprints before sending, commits
  each successful segment atomically, and stops safely rather than repeating
  an unchanged minimum-size request.
- Compaction diagnostics now distinguish adaptations applied to the current
  request from those planned for a later request, recompute input estimates
  from the effective prompt, and use provider/model/prompt/input/output-aware
  signatures for cumulative equivalent-failure protection.
- Memorize Chat now records bounded, privacy-safe same-page runtime lifecycle
  evidence separately from page replacement, including controller/UI remounts,
  connection transitions, and normalized unhandled error fingerprints.
- Resumed exports now restore compact profile and scene terminal summaries,
  retain persona-roster audit proof without treating unavailable proof as
  confirmed absence, and reconcile every cumulative physical extraction
  attempt to an explicit terminal category after page interruption.

## [0.9.45] - 2026-09-18

### Fixed

- Short-Term finalization now responds to a genuine content-empty result with
  a bounded recovery ladder: it increases output capacity when possible and
  otherwise partitions the input into smaller rolling-summary segments. Every
  successful segment commits an exact summary hash, source fingerprint, and
  pending-tail boundary for crash-safe Resume.
- Repeated equivalent Short-Term failures now retain a failure signature and
  eventually require an explicit provider or configuration change instead of
  offering an unchanged infinite Resume loop. Phase-failure resumes are no
  longer mislabeled as manual cancellations.
- Resume exports now preserve cumulative source/tier coverage, compact terminal
  summaries for completed finalization phases, explicit blocked-phase states,
  restored persona audit evidence, and intermediate-versus-definitive
  reconciliation ownership.

## [0.9.44] - 2026-09-16

### Fixed

- Final reconciliation now removes entity IDs that have neither a finalized
  registry record nor a valid redirect. Ambiguous links are withheld with
  bounded provenance instead of guessing an identity or discarding the memory.
- Automatic stabilization now stops at an unchanged, unrepairable integrity
  fixed point and reports that status explicitly instead of exhausting generic
  retry passes.
- Short-Term Memory compaction now records content-free transport and response
  envelope evidence for each attempt. Its one empty-response retry reserves
  more output capacity when the context permits, and terminal failures report
  the preserved summary boundary and resumable uncompacted tail without
  incorrectly committing or deleting the failed phase checkpoint.
- Extraction diagnostics now label cumulative, retained, physical-attempt,
  logical-request, recovered-failure, and terminal-unresolved scopes. Family
  roles retain the exact authorizing evidence locator, and Relationship History
  reports record and distinct-key normalization debt separately.

## [0.9.43] - 2026-09-15

### Fixed

- Valid values typed beside token-budget and other settings sliders are now
  applied and saved immediately. Previously the field could display the new
  number while the underlying setting remained unchanged until Enter or blur,
  allowing a reboot with the field still focused to restore the old value.
- Manually changing an injection budget now disables automatic budget tuning
  and reports that change. This prevents later injection activity from silently
  recalculating and persisting a different value over the user's manual choice.

## [0.9.42] - 2026-09-14

### Added

- Memorize Chat now records a privacy-safe page-instance marker and cumulative
  page-interruption ledger across source extraction and finalization. A new page
  encountering an unfinished run reports an unclassified interruption with
  phase, safe checkpoint, and request-state context; diagnostics do not guess
  whether the browser discarded the tab, reloaded it, or restarted the service.
- Extraction diagnostics now label retained versus cumulative counts, including
  provider-quality totals that remain available after older detailed events
  are trimmed. Short-Term Memory compaction reports response presence for both
  bounded attempts without retaining response text.

### Fixed

- The profile-generation template now asks for exact approved relationship
  descriptors only, matching the validator's accepted format instead of
  inviting free-form relationship prose that is then rejected.
- A brief shared pause in an ongoing conversation no longer masquerades as a
  new scene merely because narration starts with the room being quiet; genuine
  new-setting openings remain eligible.

## [0.9.41] - 2026-09-11

### Fixed

- Token-budget changes now have a synchronous browser-side safety copy even
  before Memorize Chat begins, and the recovery snapshot now includes the
  Generation Budget. This prevents a hard client restart from reverting token
  budget edits made either before or during a rebuild.
- Live extraction diagnostics now distinguish provider-empty and malformed
  responses from requests interrupted by restart or manual cancellation. A
  restart reconciles abandoned requests against durable tier coverage, and
  resumed attempts retain privacy-safe replay lineage plus raw and deduplicated
  outcome totals.
- Session extraction now closes its live-health event when a nonempty response
  contains no parseable records instead of leaving a false running/crash state.
- Short-Term Memory compaction retries a genuine empty provider response once
  before reporting a failure.
- Scene batch diagnostics now state whether a response was present and why
  parsing failed. Fully contained deterministic fallbacks are reported as a
  reduced-confidence notice rather than degrading otherwise valid generated
  memory data.
- Profile generation now explicitly requires exact authoritative relationship
  descriptors, while family-role traces distinguish resolved, preserved, and
  safely withheld roles and state whether operator action is needed.

## [0.9.40] - 2026-09-08

### Fixed

- Memorize Chat recovery now treats source progress as safe only after every
  enabled applicable Long-Term and Session tier has reached a durable terminal
  outcome for that source range. A failed or interrupted tier leaves a
  privacy-safe pending obligation, blocks finalization, and resumes by
  replaying only the missing tier rather than duplicating a committed one.
- Recovery accounting now distinguishes exact logical-run attempt and resume
  totals from bounded retained attempt details. Completed finalization phases
  retain compact terminal summaries, so resumed diagnostics can restore scene
  outcomes and correctly report Fresh Start arc extraction as intentionally
  skipped rather than missing.

## [0.9.39] - 2026-09-08

### Added

- OpenAI Compatible configuration now offers an explicit opt-in for direct
  streaming from a trusted LAN or DNS endpoint. This enables live ETA telemetry
  for a remotely accessed LM Studio server when its CORS policy permits the
  browser request; unavailable direct access safely falls back to SillyTavern's
  proxy without interrupting memory generation.

## [0.9.38] - 2026-09-08

### Fixed

- Long short-term-memory rebuilds now checkpoint every completed compaction
  pass. Each checkpoint persists the rolling summary and its exact source
  boundary, so recovery resumes from the saved tail rather than restarting the
  entire short-term phase. Only the provider request active at interruption
  must be retried.

## [0.9.37] - 2026-09-08

### Fixed

- Memorize Chat budget and generation-control changes now have a synchronous,
  chat-scoped recovery copy in addition to SillyTavern's normal settings save.
  Resume restores the newest valid copy after a hard stop or restart instead
  of reverting to the values captured when the run began.
- Finalization status now identifies a provider without live token telemetry
  as soon as its request starts, rather than implying a streaming ETA is
  available through a Connection Profile.

## [0.9.36] - 2026-09-07

### Added

- Finalization ETA now consumes live, privacy-safe provider progress from
  direct local Ollama and OpenAI-compatible endpoints. When streaming is
  available it shows approximate generated tokens, token rate, and a
  continually refreshed rough remaining estimate. Connection Profiles retain
  their explicit no-stream fallback because SillyTavern returns only a final
  response through that route.

## [0.9.35] - 2026-09-07

### Fixed

- Token-budget and related Memorize Chat controls changed during an active run
  now save immediately to a run-scoped recovery snapshot. After a crash, resume
  uses that newer snapshot rather than overwriting it with the budget values
  captured when the run began.

## [0.9.34] - 2026-09-07

### Fixed

- Memorize Chat recovery now persists completed finalization phases as durable
  boundaries. After a crash or cancellation, completed consolidation, scene,
  arc, short-term, and profile phases are skipped; only an unfinished phase is
  retried. Recovery status and exported checkpoint diagnostics identify the
  completed and active finalization phases.
- Active runs retain a chat-scoped snapshot of token budgets and other relevant
  generation controls. A resumed run restores that snapshot, so a hard crash
  cannot silently fall back to older debounced settings values.

## [0.9.33] - 2026-09-06

### Fixed

- Finalization ETA now stops presenting a tiny or negative remaining time when
  a provider-backed phase, including short-term compaction, outlives its
  observed estimate. The status instead refreshes with elapsed time and states
  that the current request must reach a safe completion boundary before a new
  estimate is possible.

## [0.9.32] - 2026-09-01

### Fixed

- Memorize Chat now caps an overlong provider-generated short-term summary
  before saving it, using the same sentence-aware reduction used for injection.
  Stored and injected summaries therefore remain aligned instead of ending a
  run with a persistent short-term trim warning at the maximum available cap.

## [0.9.31] - 2026-08-31

### Fixed

- Completed Memorize Chat runs now report generation-quality attention when a
  profile has no usable result and is safely pending regeneration. This keeps
  operational completion and memory-integrity status separate from profile
  quality, while preserving the existing refusal to save malformed profiles.
- Profile terminal diagnostics now include privacy-safe completion counts,
  outcome classifications, attention codes, and whether a targeted user action
  is available. A failed refresh with a preserved prior profile remains usable
  rather than being presented as missing.
- Profile requests that cross a cancellation boundary now record an explicit
  skipped state instead of being misclassified as malformed provider output.

### Added

- Added **Regenerate Pending Profiles**, a scoped recovery action that retries
  only profiles marked pending, uses the normal bounded parser/format-repair
  pipeline, and refreshes the completed-run diagnostic summary without
  repeating extraction or other finalization work.

### Tests

- Added profile-completion coverage for recoverable pending profiles and valid
  prior-profile preservation after a malformed refresh.

## [0.9.30] - 2026-08-31

### Fixed

- Fresh Start now removes the chat-scoped Live Memory Health history and
  immediately refreshes both memory and Continuity Health cards, so a prior
  run’s extraction, injection, and budget-warning status cannot remain visible
  after the reset.

## [0.9.29] - 2026-08-31

### Fixed

- Recovery diagnostics no longer label coalesced committed source ranges as
  extraction chunks. Each attempt and the cumulative logical run now report
  independently scoped actual chunk counts and coalesced range counts.
- Diagnostics explicitly distinguish the final/current attempt’s chunk and
  extraction-coverage detail from cumulative logical-run coverage across crash
  and manual-resume attempts. Completion wording now confirms full cumulative
  coverage after resumed runs.
- Recovery timing and retry/failure counters are retained per attempt and
  summarized cumulatively only when their scope is available.

### Compatibility

- Older range-only checkpoints retain their coverage information but export
  unavailable chunk counts as `null` with a `legacy_chunk_detail_unavailable`
  reason rather than guessing from ranges.

### Tests

- Added recovery accounting coverage for three attempts, coalesced-range versus
  actual-chunk counts, scoped timing/request counters, and legacy manifests.

## [0.9.28] - 2026-08-30

### Fixed

- Cancelling Memorize Chat during finalization now reaches story-arc extraction
  and profile generation through cooperative cancellation checks, then skips
  later provider-backed finalization stages. A late provider response is
  ignored before it can trigger arc parsing, embeddings, summaries, or persistence.
  Direct provider requests still abort immediately; connection-manager
  profiles now clearly report that their active request must finish before the
  safe cancellation boundary is reached.

### Tests

- Extended cancellation coverage for final story-arc work, compaction/profile
  skipping, and post-request cancellation boundaries.

## [0.9.27] - 2026-08-30

### Improved

- During automatic crash recovery, the disabled recovery control now reads
  **“Resumed Automatically”** and the status line explains that processing is
  already continuing from the safely committed checkpoint. The control returns
  to its normal manual-resume label only when a resumable run is idle.

## [0.9.26] - 2026-08-30

### Fixed

- Restart recovery now rechecks after delayed chat-metadata hydration, so a
  persisted crash checkpoint is not missed when SillyTavern finishes loading
  the chat after the extension panel. Diagnostics export the checkpoint's
  resumability and invalidation reason instead of silently reporting only a
  generic pre-run state.

### Tests

- Added checkpoint-state coverage for missing, resumable, and invalidated
  recovery records.

## [0.9.25] - 2026-08-30

### Added

- Memorize Chat now keeps a bounded, privacy-safe logical-run manifest across
  crash and manual-cancel resumes. Diagnostics distinguish each attempt from
  the cumulative committed source ranges and report independent Long-Term and
  Session coverage, remaining gaps, checkpoint transitions, and final status.

### Fixed

- A completed resumed run no longer exports only its final tail as though it
  were the entire rebuild. Completion UI now identifies recovered runs and
  confirms cumulative committed coverage; incomplete tier coverage is surfaced
  as attention instead of being silently presented as a clean rebuild.
- Chunks are now added to the per-attempt report only after their durable
  transaction commits, so a cancelled or failed uncommitted range cannot be
  counted as completed.
- Diagnostics now classify relationship-quality notices separately from legacy
  pair-key review debt, unresolved-but-safe records, and actual integrity
  errors. Continuity is explicitly reported as `not_run` when absent.

### Tests

- Added logical-run resume coverage tests for multiple attempts, cumulative
  tier coverage, and uncommitted-range exclusion.

## [0.9.24] - 2026-08-29

### Added

- Added bounded, privacy-safe **Continuity Health** diagnostics to the existing
  Live Memory Health export and a compact Continuity Checker status line. It
  reports source availability, token accounting, preflight/selection outcome,
  provider and parser status, contradiction count, and repair lifecycle
  without exporting source, response, or repair prose.

### Fixed

- Continuity Check now preflights its complete rendered request and selects
  deterministic, source-diverse fact blocks within the configured context
  budget. Unsafe oversized checks are prevented instead of sent to the model.
- Empty, malformed, and provider-failed check responses are now distinct
  attention outcomes rather than a misleading "No contradictions found."
- Pending repairs are validated against conservative size limits and retain
  bounded owner/target lifecycle metadata for queue, restore, cancel, consume,
  and expiry handling.

### Tests

- Added parser, budget-selection, repair-validation, retention, and
  privacy-safety coverage for Continuity Health.

## [0.9.23] - 2026-08-28

### Improved

- Live Memory Health now follows **Memorize Chat** in real time. Each
  Long-Term and Session extraction records its active source range and refreshes
  the panel as preflight, provider, and persistence outcomes arrive.
- The health card now distinguishes the active extraction from the latest
  completed injection, avoiding stale injection data being mistaken for the
  current stage.

### Tests

- Added live-health coverage for active catch-up events, source ranges, and
  Memorize Chat wiring for both Long-Term and Session extraction.

## [0.9.22] - 2026-08-28

### Added

- Added direct numeric entry fields beside every settings slider. Values can be
  typed as well as adjusted with the slider, including token budgets,
  extraction intervals, thresholds, response lengths, and depths.

### Fixed

- Typed values are validated against each slider's own minimum, maximum, and
  step: whole-number controls reject decimals, decimal controls accept only
  valid increments, and invalid or blank values explain the permitted range.
- Direct-entry fields remain synchronized when Smart Memory resets, totals,
  auto-allocation, auto-tuning, or extraction-frequency presets adjust sliders
  programmatically.

### Tests

- Added workflow coverage for generic direct-entry validation and synchronized
  slider updates.

## [0.9.21] - 2026-08-28

### Fixed

- Made **Cancel** interrupt Memorize Chat promptly. It now aborts active
  cancellable memory requests, clears queued Smart Memory work, and stops retry
  backoff waits instead of waiting for them to expire.
- Cancelling during a chunk now rolls that uncommitted chunk back before
  consolidation, injection, or checkpoint advancement. Resume Incomplete Run
  continues from the prior safely committed chunk without loss or duplication.
- Connection-profile requests that SillyTavern cannot cancel still finish their
  active provider call, but no subsequent retry or catch-up stage is started.

### Tests

- Added workflow coverage for aborting active/queued work and preserving the
  safe checkpoint boundary.

## [0.9.20] - 2026-08-28

### Added

- Added **Live Memory Health** diagnostics for incremental Session and Long-Term
  extraction in solo and group chats. The bounded, chat-local ledger records
  safe source ranges, final rendered-request preflight data, provider outcome,
  candidate dispositions, citation mapping, persistence, and terminal health
  without storing chat text, memory text, or provider responses.
- Added a compact Live Memory Health panel summary with the latest extraction
  and injection status, current tier token breakdown, and actionable attention
  reasons. Export Diagnostics now includes the health ledger even before a
  Memorize Chat run.
- Added injection refresh health events for individual and unified modes,
  including per-tier token use, configured budgets, stale-slot checks, and
  bounded integrity counters.

### Fixed

- Incremental extraction now records locally prevented and recovered context
  overflow windows rather than silently treating them as ordinary empty runs.

### Tests

- Added bounded-retention, preflight, candidate-accounting, injection, and
  read-only export coverage for Live Memory Health.

## [0.9.19] - 2026-08-27

### Improved

- Added a matching, theme-neutral consolidation icon so every expandable memory
  and workflow section has a clear visual identifier.

### Tests

- Extended the section-icon workflow coverage to include Consolidation. Targeted
  verification passed: 94 tests.

## [0.9.18] - 2026-08-27

### Improved

- Added distinct, theme-neutral icons to every expandable memory section,
  from Long-Term Memory through Away Recap, matching the existing navigation
  section icon treatment.
- Clarified the crash-recovery display during an active Memorize Chat run.
  It now identifies the value as a **Crash recovery checkpoint** rather than
  implying an incomplete run is already waiting to be resumed.

### Fixed

- Refresh the recovery checkpoint indicator only after a chunk's staged save
  succeeds. Live progress may be ahead of this value, while the checkpoint
  always represents the exact safe resume boundary.

### Tests

- Expanded section-icon and recovery-checkpoint workflow coverage. Full
  automated verification passed: 422 tests and the 48-check replay regression
  harness.

## [0.9.17] - 2026-08-27

### Added

- Added crash-safe Memorize Chat recovery. A durable chat-local checkpoint is
  saved before provider work starts and advances only after a chunk's staged
  persistence succeeds.
- Added a disabled-by-default **Resume Incomplete Run** control and a concise
  progress indicator showing the number of source messages safely committed.
- Added automatic recovery after a SillyTavern restart. An in-progress run
  resumes once the chat metadata and selected group card are restored.

### Fixed

- Resume now reuses the original source-window boundary, participant scope,
  and canonical runtime context. Committed chunks are not reprocessed, and
  messages appended after an interruption are not mixed into the prior rebuild.
- A manually cancelled run remains available for manual recovery but does not
  auto-resume unexpectedly. Completed runs remove their checkpoint.
- Fresh Start and Forget This Chat now clear incomplete-run recovery metadata.

### Tests

- Added checkpoint validation and workflow coverage for valid resume offsets,
  completed/malformed checkpoints, changed source windows, guarded controls,
  and commit-boundary advancement. Full automated verification passed: 422
  tests and the 48-check replay regression harness.

## [0.9.16] - 2026-08-26

### Fixed

- Prevented long-chat long-term and session extraction requests from exceeding
  the provider context window after their complete prompt framing is rendered.
  Each request now uses the configured context limit, reserved output length,
  and a safety margin before it is sent.
- Oversized source windows are deterministically repartitioned into smaller,
  contiguous child windows. Original chat indices, order, and citation mapping
  are retained across every child request.
- Restricted overflow recovery to provider HTTP 400 failures explicitly
  classified as estimated context overflow. Other provider failures retain
  their existing failure handling and are never misclassified as a split retry.
- Made an individually unfit source message an explicit unresolved coverage
  outcome rather than silently dropping it or reporting successful coverage.

### Diagnostics

- Added long-term and session extraction-coverage ledgers with parent/child
  lineage, source ranges, final-prompt preflight accounting, request outcome,
  citation-mapping validity, and terminal coverage state.
- Runs with incomplete source coverage now report a named tier-quality reason;
  successfully repartitioned windows remain complete rather than appearing as
  provider failures.

### Tests

- Added final-prompt budget, lossless partitioning, oversized-message,
  provider-overflow classification, coverage-summary, and workflow integration
  coverage. Full automated verification passed: 419 tests and the 48-check
  replay regression harness.

## [0.9.15] - 2026-08-25

### Improved

- Improved readability of expanded memory/settings accordions. Tier headers
  are now larger and more prominent, open sections retain a subtle visual
  anchor, and their contents use a contained indented column with a guide line.
- Preserved independent multi-section expansion while making the ownership of
  controls, labels, and settings clearer when several tiers are open.

### Tests

- Added CSS hierarchy coverage. Full automated verification passed, including
  the 48-check replay regression harness.

## [0.9.14] - 2026-08-25

### Fixed

- Hardened per-character profile generation when a provider returns non-empty
  but structurally unparseable output. The existing single, format-only
  correction request remains bounded to that profile and never generates new
  substantive facts.
- When both responses remain unusable, an existing valid profile is preserved
  unchanged. A card without one now receives a durable, fact-free pending
  generation state instead of being silently omitted.

### Diagnostics

- Added privacy-safe profile recovery provenance: required-section parse
  categories, correction provider/parser outcome, terminal profile coverage,
  usable-profile state, and profiles-tier failure classification.
- Added exact terminal accounting for initial saves, corrected saves, prior
  preservation, safe pending state, and unresolved outcomes. Safe pending
  coverage appears as a Profile safeguards notice without making the entire
  run partial.

### Tests

- Added profile recovery and terminal-accounting coverage for successful
  correction, provider failure, empty correction, malformed correction, prior
  preservation, safe pending state, and unresolved visibility.
- Full automated verification passed, including the 48-check replay regression
  harness. Live validation remains needed for a provider-generated malformed
  profile response.

## [0.9.13] - 2026-08-24

### Added

- Added a group-chat bulk Character Memory Policy control. It applies one
  selected policy to every character card in the current group chat after
  confirmation, while retaining the existing per-character control.
- The bulk control reflects a shared policy when all group cards agree and
  shows an explicit unselected state when their policies differ. It changes
  policy only; it does not move or delete existing memories.

### Tests

- Added coverage for the scoped, confirmed bulk policy workflow. Full
  automated verification passed, including the 48-check replay regression
  harness.

## [0.9.12] - 2026-08-24

### Fixed

- Corrected automatic idempotence lifecycle hashing so the pre-second-pass
  checkpoint is calculated from the same immutable durable-state projection as
  the first-pass handoff. Raw chat metadata can no longer produce a false
  durable-state mismatch under the same lifecycle label.

### Diagnostics

- Versioned and documented automatic-stabilization hash checkpoints with their
  durable semantic projection, owning lifecycle stage, and comparison scope.
- Extended scene-provider partial-response diagnostics to distinguish provider
  omissions, local parser normalization, targeted recovery, and whether a
  recovered decision survived as a final scene boundary. These records contain
  only bounded candidate identifiers and outcomes, never chat text.

### Tests

- Added targeted provider-omission/recovery coverage and workflow assertions
  for the new diagnostics.
- Full automated verification passed: 407 tests and the 48-check replay
  regression harness. A live SillyTavern replay remains the final confirmation
  for the exported lifecycle checkpoint values.

## [0.9.11] - 2026-08-23

### Fixed

- Made idempotence reconciliation retain immutable durable-state snapshots for
  preparation, first-pass completion, second-pass start, and second-pass
  completion. Later diagnostics, persistence, restore, and UI activity can no
  longer overwrite the evidence used to evaluate a reconciliation pass.

### Diagnostics

- Added a privacy-safe lifecycle ledger to reconciliation results. It records
  durable hashes, bounded structural differences, stage ownership, and whether
  a changed transition was accounted for, without exporting memory content.

### Tests

- Added lifecycle-ledger coverage for stable automatic/save/manual/restore/
  export flows, unaccounted semantic transitions, and accounted persistence
  normalization.
- Full automated verification passed: 406 tests and the 48-check replay
  regression harness. Live SillyTavern validation remains recommended before
  treating lifecycle observations from an existing chat as final evidence.

## [0.9.10] - 2026-08-22

### Improved

- Tightened provider-candidate admission for group chats. A broad legacy scene
  heuristic, speaker turn, participant change, or weak state observation can
  no longer send a seam to the provider on its own; it now needs independent,
  grounded transition support.
- Preserved guaranteed local admission for explicit time jumps, sleep/wake
  handoffs, grounded relocation plus a new setting/activity, and other strong
  deterministic scene transitions.

### Diagnostics

- Added privacy-safe candidate-source admission and outcome audits. Exports
  now distinguish grounded deterministic, heuristic, speaker-churn, and
  composite sources, together with provider decisions, final outcomes,
  rejection reasons, and continuity vetoes—without storing chat prose.

### Tests

- Added group-chat regressions for speaker/participant churn, state-delta
  noise, explicit time and sleep/wake transitions, grounded relocation, and
  source-outcome accounting.
- Full automated verification passed: 403 tests and the 48-check replay
  regression harness. A live Memorize Chat replay is still needed to measure
  the production request reduction and reconfirm the affected chat's final
  boundaries.

## [0.9.9] - 2026-08-22

### Fixed

- Corrected the canonical-entity redirect lifecycle so redirects are validated
  only after reconciliation has built its final materialized registry.
- Self redirects, redirect cycles, missing terminal targets, and targets
  removed during finalization are now removed from the active redirect map.
  Ambiguous orphaned references remain intact and reviewable rather than being
  guessed into a name-based merge or silently deleted.
- Valid redirect chains now flatten to their final registry entity before live
  durable references are audited and rewritten.

### Diagnostics

- Added privacy-safe redirect lifecycle records covering source/target
  fingerprints, final-registry membership, invalid-target reason, reference
  counts, and creation/validation/rewrite/removal stages.

### Tests

- Added coverage for removed targets, self redirects, missing chains, cycles,
  finalized-registry scope, automatic/manual parity, ambiguous orphaned links,
  and authoritative terminal recovery.
- Full automated verification passed: 398 tests and the 48-check replay
  regression harness. A live replay remains required to verify the affected
  chat's final post-repair integrity result.

## [0.9.8] - 2026-08-21

### Fixed

- Corrected a false-positive deterministic scene-boundary rescue caused by a
  destination substring match inside reflective hospital dialogue. The scene
  gate now requires a real candidate-local destination plus a concrete
  destination activity before treating a relocation as a strong implied reset.
- Prevented generic continuity cues from vetoing that complete grounded
  relocation package, while keeping sustained same-setting activity and
  ungrounded reflections in the ordinary conservative gate path.

### Diagnostics

- Added privacy-safe relocation provenance for grounded same-message rescues:
  the candidate seam, evidence source seam, evidence origin, alignment,
  relocation/activity flags, and continuity-veto status. No chat prose is
  recorded.

### Tests

- Added regressions for a return to a room followed by care, and for later
  massage dialogue that must not inherit an earlier return-to-room relocation.
- Full automated verification passed: 392 tests and the 48-check replay
  regression harness. A live replay remains required to confirm the affected
  chat's final boundary list.

## [0.9.7] - 2026-08-20

### Fixed

- Expanded grounded same-message relocation recognition to cover completed
  travel such as walking to a coffee shop and returning to a named person's
  room. A provider-proposed boundary is still accepted only when the message
  also establishes a concrete setting activity or interaction.
- Added pending-relocation alignment. When a message completes travel but the
  following message first establishes the setting and interaction, the
  `before_message` boundary is deferred to that opening and evaluated through
  the normal gate, minimum-length, and coalescing path.
- Prevented direct-reply detection from overriding independently grounded
  relocation evidence.

### Diagnostics

- Scene state deltas now record privacy-safe completed-relocation,
  new-setting-activity, and pending-relocation evidence. Rejected,
  high-confidence provider proposals with a local relocation coverage gap are
  explicitly reported as `transition_evidence_coverage_risk` rather than as a
  generic observed-state change.

### Tests

- Added regression coverage for coffee-shop travel with an established table
  activity, a named possessive room with a new discussion, incomplete return
  alignment to the following opening, and future travel discussion rejection.
- Automated verification passed: 389 tests and the 48-check replay regression
  harness. A new live replay is still required to confirm the affected chat's
  final scene boundaries.

## [0.9.6] - 2026-08-20

### Fixed

- Corrected scene-time analysis so apostrophes in contractions are not treated
  as dialogue delimiters. Habitual, preference, schedule, quoted, recalled,
  hypothetical, and future-plan sleep/time language can no longer create a
  deterministic scene-boundary rescue.
- Added grounded narrated sleep/wake handling, including "fall asleep" and
  waking/awake openings, and admitted every strong deterministic seam to the
  existing bounded provider-candidate flow even when the weaker prefilter
  misses it.
- Corrected same-message `before_message` alignment for a completed return to
  a new setting followed by a newly established activity, such as returning
  home and beginning a couch conversation. Action-form narration beginning
  with "we" is no longer mistaken for a conversational reply.

### Diagnostics

- Added privacy-safe temporal-reference classification and a strong-transition
  prefilter audit. Candidate records identify whether normal prefiltering or
  deterministic strong evidence selected the seam, its evidence type and
  strength, and a bounded source fingerprint—without retaining chat prose.

### Tests

- Added regressions for habitual/preference/schedule/future temporal wording,
  real sleep/wake handoffs, same-message relocation, travel without an
  established setting, and strong deterministic candidate admission.
- Automated verification passed: 385 tests and the 48-check replay regression
  harness. A new live replay is still required to confirm the affected chat's
  final boundary list in SillyTavern.

## [0.9.5] - 2026-08-20

### Fixed

- Corrected a false-positive deterministic scene rescue for future-continuation
  language inside the current event, including quoted statements about spending
  the rest of a party, evening, conversation, or other ongoing interaction.
- Corrected overnight `before_message` alignment. A closing text/call
  interaction now remains in the old scene when the next message independently
  opens the new scene. The aligned opening is evaluated by the standard
  deterministic gate, minimum-length check, and coalescing logic rather than
  bypassing them with a deferred-boundary shortcut.

### Tests

- Added regressions for quoted future-continuation language, overnight
  close-and-arrival alignment, direct-reply non-alignment, and minimum-length
  evaluation using the correctly aligned candidate.
- Full automated verification passed: 380 tests and the 48-check replay
  regression harness. A live replay remains required to validate the corrected
  boundaries against the affected chat.

## [0.9.4] - 2026-08-19

### Fixed

- Fixed a Fresh Start and chat-load regression in the Story Arc panel. The
  renderer no longer references the reconciliation-only finalized roster outside
  its scope; it now builds a current local canonical roster before normalizing
  the displayed arcs.
- Restored finalized-roster use to the actual final-reconciliation path, so
  durable Story Arc normalization remains consistent with automatic
  stabilization while ordinary panel refreshes remain safe.

### Tests

- Added a regression check that the Story Arc panel owns its roster and cannot
  access reconciliation-local state. Full automated verification passed: 376
  tests and the 48-check replay regression harness.

## [0.9.3] - 2026-08-19

### Fixed

- Completed finalized-roster propagation for Story Arc normalization. Arc
  loading and saving now use the exact roster finalized by automatic
  reconciliation, preventing a later Developer Idempotence Check from
  rewriting arc participants and references that automatic stabilization did
  not see.
- Hardened deterministic scene-transition rescue against future-continuation
  language on either side of a candidate boundary, including statements about
  spending the rest of the current party or event.
- Extended `before_message` alignment for a closing text, call, or
  conversation described as paused until morning. A boundary is deferred only
  when the next message independently establishes the new interaction.

### Tests

- Added regression coverage for cross-seam future-continuation wording,
  paused-until-morning boundary alignment, and finalized-roster Story Arc
  load/save behavior.
- Focused workflow and scene suites passed: 117 tests. A live replay remains
  required to verify automatic and immediate manual reconciliation both make
  zero mutations on the affected chat.

## [0.9.2] - 2026-08-19

### Fixed

- Corrected a remaining automatic/manual canonical-reconciliation gap. After
  registry and redirect work, final reconciliation now rebuilds one finalized
  roster and uses it consistently for stored narratives, structured scene and
  Story Arc participants, profile text, State Ledger entries, and review
  decisions. This prevents a manual Developer Idempotence Check from finding
  canonical profile or Story Arc rewrites that automatic stabilization missed.
- Profile canonicalization now receives the finalized roster directly instead
  of independently rebuilding a potentially stale roster.
- Prevented future-continuation language such as “the rest of this party”
  from being interpreted as an explicit scene transition.
- Recognized grounded next-night narrative arrivals as valid transition
  evidence, allowing deterministic rescue when a new interaction clearly
  begins after a completed prior exchange.
- Reclassified Relationship History keys with unresolved legacy participants
  as safe informational maintenance rather than falsely treating them as
  actionable canonical-key integrity failures.
- Kept imported historical-persona aliases distinct from the currently active
  persona in integrity diagnostics, avoiding a false unresolved-alias report.

### Added

- Added reconciliation-context trace coverage for the finalized narrative and
  profile phase, alongside the existing registry trace.

### Tests

- Added regressions for party-continuation false positives, next-night arrival
  rescues, finalized-roster propagation, unresolved pair-key classification,
  and preserved historical-persona aliases.
- Automated verification passed: 373 unit/integration tests and the 48-check
  replay regression harness. A live replay remains necessary to confirm this
  chat's automatic and immediate manual checks both make zero mutations.

## [0.9.1] - 2026-08-16

### Fixed

- Propagated the finalized canonical persona snapshot into every nested
  registry reconciler: long-term, session, card-local, and Perspectives &
  Secrets. These helpers no longer silently rebuild a transient roster during
  the main automatic or Developer reconciliation paths.
- This addresses the remaining post-automatic maintenance class in which
  session entity aliases/identity links and card-local epistemic
  subject/target links could be materialized only by the first manual check.

### Added

- Added a bounded, privacy-safe registry reconciliation context trace to
  automatic and manual diagnostics. It reports the outer and nested context
  fingerprints, active/historical persona presence, and whether a mainline
  fallback roster rebuild was used.

### Tests

- Automated verification passed: 370 unit/integration tests and the 48-case
  replay regression harness. A fresh live replay remains required to verify
  that the immediate manual check performs zero first-pass mutations.

## [0.9.0] - 2026-08-16

### Fixed

- Corrected the automatic/manual canonical-reconciliation identity mismatch.
  Catch-up now persists the finalized live persona context with the chat, and
  a later Developer Idempotence Check reuses that exact context instead of
  reinterpreting an imported transcript author as the active persona.
- Kept the selected live persona and a distinct imported historical author as
  separate scoped identities throughout reconciliation; neither identity is
  merged into or rewritten as the other.
- Cleared the finalized persona context during Fresh Start so a new run begins
  from the newly selected live persona rather than stale run metadata.
- Explicitly excluded the captured persona context from the durable-state hash.
  It is reconciliation input metadata, not generated memory or graph state.

### Added

- Added privacy-safe persona-context fingerprints to automatic and manual
  reconciliation diagnostics, including a direct equivalence comparison for
  post-catch-up Developer checks.
- Added explicit final second-pass input/output hashes to every reconciliation
  result, including automatic stabilization.

### Tests

- Added regression coverage for runtime cleanup followed by persisted persona
  restoration, active-versus-historical persona separation, automatic/manual
  context comparison, and durable-hash exclusion of persona-context metadata.
- Automated verification passed: 370 unit/integration tests and the 48-case
  replay regression harness. A live SillyTavern replay remains the follow-up
  validation for automatic/manual zero-mutation equivalence.

## [0.8.99] - 2026-08-15

### Fixed

- Moved automatic canonical stabilization to the true final pre-save boundary.
  The final graph is now reconciled after finalization has materialized its
  durable references, preventing a later manual Developer Idempotence Check
  from finding maintenance that the completed run had already reported as
  stable.
- Made any remaining post-automatic manual maintenance traceable through
  privacy-safe store, record-fingerprint, field-path, and before/after hash
  diagnostics.
- Distinguished provider `no-break` observations from final scene-boundary
  decisions. Deterministic positive rescues are now explicitly identified in
  diagnostics rather than appearing as ambiguous model decisions.

### Tests

- Added coverage for privacy-safe durable record fingerprints and the final
  pre-save automatic-stabilization/source-audit contracts.
- Automated verification passed: 368 unit/integration tests and the 48-case
  replay regression harness. Live SillyTavern validation remains required to
  confirm the automatic and manual idempotence hashes match after a full run.

## [0.8.98] - 2026-08-15

### Fixed

- Made the Memorize Chat completion finalizer fail-safe. Completion state and
  controls now reset before optional cleanup, so a late cleanup exception
  cannot leave Cancel visible or incorrectly block the Developer Idempotence
  Check after an otherwise completed run.
- Disable Run Idempotence Check while Memorize Chat is active and restore it
  reliably when the run completes, fails, or is cancelled.
- Restore Export Diagnostics availability after a page reload once chat
  metadata is loaded. A completed developer check now refreshes the export
  control as well.

### Tests

- Added workflow coverage for catch-up completion cleanup ordering,
  idempotence-control availability, and persisted diagnostics export restore.

## [0.8.97] - 2026-08-14

### Fixed

- Added a narrow deterministic positive-rescue path for scene breaks. A
  provider `no-break` can no longer suppress a clearly grounded narrator time
  jump, sleep/wake handoff, or independently established new-setting reset.
  Rescued candidates still pass through the existing continuity veto,
  minimum-length, coalescing, and `before_message` checks.
- Prevented quoted or recalled temporal language from being treated as a
  narrative sleep/time transition. This fixes continuous dialogue being split
  merely because a character discusses a prior duration or sleep event.
- Refined relocation handling so a return within one continuous activity does
  not become a new scene solely because the location changes.
- Split candidate state-delta diagnostics into observed differences and
  source-grounded reset evidence. Inferred location, channel, or participant
  changes alone no longer receive a high false-negative risk classification.

### Added

- Added privacy-safe scene-transition evaluation diagnostics, including
  provider decision, proposal sources, grounded support, continuity, rescue
  status, final disposition, and reason.

### Tests

- Added deterministic regression coverage for provider-negative time jumps,
  sleep/wake handoffs, completed relocations, dialogue temporal references,
  continuous returns from activity, and observed-versus-grounded state deltas.
- Automated verification passed: 366 unit/integration tests and the 48-case
  replay regression harness. A fresh live A/B replay remains the release
  validation follow-up for measured boundary stability.

## [0.8.96] - 2026-08-13

### Fixed

- Tightened scene-transition parsing so time-related words inside quoted or
  immediate text-message dialogue cannot be mistaken for narrator-level scene
  openings. Genuine narrative action, sleep/wake handoffs, time jumps, and
  independently established new settings remain valid transition support.
- Added privacy-safe candidate state-delta diagnostics and evidence-based
  false-negative risk scoring for rejected provider scene proposals. The audit
  now distinguishes strong continuity, independent reset evidence, and
  insufficient evidence instead of treating every gate rejection as low risk;
  retained boundaries export the same compact state-delta evidence.

## [0.8.95] - 2026-08-12

### Fixed

- Aligned legacy card-local leaf diagnostics with the authoritative durable
  write accounting result, so a multi-field parent mutation is reported once
  and its child observations are explicitly marked as covered rather than
  falsely unaccounted.
- Corrected catch-up scene partitioning for the `before_message` contract: a
  detected transition now closes the accumulated scene before the current
  opening message begins the next one.
- Provider-backed scene proposals with independently grounded explicit or
  strongly implied transition evidence no longer require the regex heuristic
  to agree. Time-jump wording inside quoted dialogue is excluded from explicit
  transition support, preventing false scene breaks from speculative speech;
  grounded new-setting openings and narrative "next few days" jumps remain
  eligible scene evidence.

## [0.8.94] - 2026-08-11

### Fixed

- Corrected automatic stabilization's parent result so its convergence,
  idempotence, and attention status are derived from the final bounded
  verification pass instead of being overwritten by an older compatibility
  calculation.
- Normalized every card-local memory scope through the same deterministic
  graph-default migration before automatic reconciliation. This prevents a
  later manual Developer check from performing avoidable provenance-only
  maintenance that automatic stabilization should already have completed; the
  migration is now reported as an accounted `applyGraphDefaults` write rather
  than being folded ambiguously into narrative normalization.
- Made rejected scene-break diagnostics accurately distinguish grounded
  explicit or strongly implied transition support from weak signals, and
  report the actual continuity evidence that caused a proposal to be vetoed.
- Reconciliation now performs an immutable, canonical durable-state comparison
  at its write boundary. In-place structured-store changes that bypassed
  individual helper counters are recorded exactly once with privacy-safe store
  and field-path traces, preventing a `0/0` pass from also changing its
  durable semantic hash.
- Refined the post-automatic manual-maintenance diagnostic with explicit
  canonical-state, changed-component/field, counted-mutation, and accounting
  reconciliation fields.
- Scene boundaries proposed on a farewell now align to the following message
  when it is the first grounded explicit transition opening, preserving the
  existing gate while honoring `before_message` semantics.
- Heuristic-only scene detection now passes through the same deterministic
  continuity and grounded-transition gate as provider-backed detection.

### Added

- Added a pure automatic-stabilization verdict helper, shared with the final
  reconciliation path, that treats a stable final verification pass as a pass
  even when earlier bounded passes performed maintenance, while still requiring
  the final pass to be free of unresolved integrity failures and unsafe merge
  candidates.

### Tests

- Added regression coverage for a maintenance-bearing first automatic pass
  followed by a stable second verification pass.

### Improved

- Finalization ETA now learns separate timing estimates for consolidation,
  scenes, arcs, short-term extraction, profiles, and final reconciliation
  instead of treating every phase as equal. The active finalization estimate
  refreshes every 15 seconds while a long provider-backed stage is running.

## [0.8.93] - 2026-08-10

### Fixed

- Automatic post-catch-up stabilization no longer assumes that two passes are
  always sufficient. It now performs a bounded, local fixed-point closure and
  commits only after a zero-mutation verification pass, or reports that its
  hard cap was reached.
- Corrected card-local diagnostic accounting so an unchanged comparison is
  reconciled and child field records explicitly inherit counted parent writes.

### Added

- Automatic stabilization exports per-pass semantic hashes, mutation counts,
  changed components, changed paths, source operations, and a compact
  dependency trace.
- Manual Developer checks now include a privacy-safe diff of any maintenance
  that remained after automatic stabilization.
- Scene diagnostics include a bounded, text-free audit of rejected provider
  break proposals to identify high-risk false negatives without changing the
  nuanced scene gate or provider request volume.

### Tests

- Added coverage for clean card-local accounting and the new convergence,
  maintenance-diff, dependency-trace, and rejected-scene-audit contracts.

## [0.8.92] - 2026-08-10

### Fixed

- Fixed automatic stabilization accounting for durable card-local narrative
  normalization and direct canonical-reference redirects. These writes now
  contribute to the same logical/physical mutation totals used by the
  second-pass convergence check.
- Tightened scene-boundary validation so a provider or heuristic proposal is
  not accepted solely on model judgment. A final boundary now needs credible,
  independently grounded transition support and is vetoed by dominant direct
  conversational continuity.
- Preserved valid non-literal transitions by recognizing a bounded, strongly
  implied new-context narrative opening as grounded support; ordinary topic,
  activity, or emotional changes remain insufficient.

### Added

- Automatic-stabilization diagnostics now provide privacy-safe, leaf-level
  card-local memory diffs and a second-pass write trace with source operation,
  stage, record fingerprint, and changed field hashes.
- Scene diagnostics now export structured transition-evidence groups,
  per-boundary `final_break_support`, and a `provider_decisions` stability
  layer alongside the compatibility field.

### Tests

- Added card-local nested-diff coverage and scene-gate regression coverage for
  provider-only proposals, direct continuity, and strongly implied context
  resets. Full automated verification passed with 344 tests plus the replay
  regression harness.

## [0.8.91] - 2026-08-09

### Fixed

- Fixed automatic stabilization comparing mutable metadata references between
  reconciliation passes. Each checkpoint is now an immutable durable-state
  snapshot, so later in-place graph normalization cannot make the first-pass
  hash disagree with an apparently unchanged structural diff.
- Unified automatic-stabilization hashing and structural diffs around the same
  canonical durable-state projection. Any future changed hash now carries a
  privacy-safe component and field-path explanation instead of an unexplained
  mismatch.
- Corrected scene detection so an in-dialogue reference to "the morning after"
  is not treated as a scene transition; opening scene framing remains valid.
- Prevented a single heuristic transition signal from being reported as four
  independent time, activity, narrative, and explicit-transition signals.

### Added

- Automatic stabilization diagnostics now include component hashes, changed
  component paths, and an inter-pass comparison from first-pass output to
  second-pass input. Automatic results use their own convergence wording,
  distinct from the manual Developer Idempotence Check.
- Catch-up timing learns from completed comparable runs and estimates both the
  chunk phase and final memory-tier work, retaining a rough ETA during
  finalization.

### Tests

- Added coverage for immutable idempotence checkpoints, canonical
  hash/diff consistency, projection purity, scene evidence grouping, and
  in-dialogue temporal wording. Full automated verification passed with
  338 tests plus the replay regression harness.

## [0.8.90] - 2026-08-08

### Fixed

- Refined the idempotence durable-state projection for Story Arcs. Repeated
  reconciliation now ignores nonsemantic annotations such as status traces,
  verification timestamps, participant explanations, and identity-rewrite
  display records, while still detecting changes to arc content, status,
  participants, provenance, validation, and persistence.
- Improved conversational scene-boundary gating so short `Text:` / `Message:`
  replies and markup-wrapped replies remain part of the current scene, while
  explicit sleep transitions remain eligible scene boundaries.

### Added

- Automatic stabilization exports now include a privacy-safe Story Arc change
  summary that identifies record IDs and changed field paths without exposing
  arc text.
- Diagnostics now carry an explicit pre-run state audit and run-origin record,
  alongside shared automatic/manual durable-hash consistency metadata.

### Tests

- Added regression coverage for Story Arc legacy normalization, annotation-only
  hash stability, semantic Arc changes, pre-run audit export, automatic/manual
  projection consistency, and reply-versus-sleep scene gating. Full automated
  verification passed with 333 tests.

## [0.8.89] - 2026-08-08

### Fixed

- Fixed a false automatic-stabilization failure caused by deterministic
  backfilling of legacy Session Memory entity-link provenance. The durable
  state canonicalizer now treats an omitted legacy provenance entry and its
  deterministic normalized form as the same semantic state.
- Kept automatic post-catch-up stabilization and the optional manual Developer
  idempotence check as distinct named diagnostic results, preventing a manual
  result from replacing the automatic audit in exports.
- Fresh Start's postcondition audit now measures identity-review cleanup rather
  than reporting an assumed count.
- Citation repair now accepts a complete JSON array response from providers,
  avoiding unnecessary one-item retries when a local provider formats valid
  records across multiple lines.

### Added

- Export Diagnostics is now available immediately after Fresh Start. Its
  bounded, text-free `pre_run_state_audit` report exposes the persisted reset
  postcondition and explicitly records zero provider calls.
- New scene-run snapshots carry a semantic comparison contract. Scene
  stability analysis only compares new records whose boundary semantics and
  deterministic processing contract match.

### Tests

- Added coverage for legacy Session Memory provenance canonicalization,
  pre-run Fresh Start export availability, named automatic/manual diagnostics,
  and incompatible scene-run contracts. Full automated verification passed
  with 327 tests.

## [0.8.88] - 2026-08-07

### Fixed

- Scene-stability analysis no longer treats a single scene-detection run as a
  stable replay. It now reports that comparison is unavailable until a
  compatible prior run exists, and the Developer dialog renders that state
  clearly instead of showing it as a negative result.
- Fixed scene-coalescing export records that discarded the helper's candidate
  collection and displayed empty clusters despite valid same-run analysis.
  Diagnostics now retain member indices and terminal dispositions.
- Separated arc lifecycle evidence from stored-summary grounding verification
  so a still-open arc is not misreported as an unverified summary.
- Verbose logging and automatic post-catch-up stabilization no longer present
  themselves as an explicit manual Developer idempotence check. Exported final
  reconciliation now records the automatic audit under `stabilization`.
- Fresh Start now writes a transactional postcondition audit covering the
  chat-scoped stores it cleared, avoiding silent stale-data ambiguity before a
  historical rebuild.
- Citation-repair diagnostics no longer classify pre-association empty
  citation responses as later validation failures. Returned claim-hash counts
  now measure provider output rather than the original candidates.

### Added

- Citation repair now requests strict JSON-line citation records, supports an
  explicit `unsupported_by_provided_sources` outcome, and records a bounded
  privacy-safe claim-hash association trace.
- When a repair batch yields no usable citation at all, the extension makes at
  most one single-candidate retry. This probes provider formatting adherence
  without expanding one poor batch into an unbounded provider workload.

### Tests

- Added first-run scene-stability regression coverage. Full automated
  verification passed with 324 tests.

## [0.8.87] - 2026-08-06

### Fixed

- Fixed a session-extraction crash in v0.8.86: claim-hash recovery telemetry
  was read outside the provider-repair branch where it had been declared.
  Chunks with no repair response now report zero recoveries normally instead
  of throwing `ReferenceError: claimHashRecoveries is not defined`.

### Tests

- Added regression coverage for the claim-hash recovery counter scope. Full
  automated verification passed with 323 tests.

## [0.8.86] - 2026-08-06

### Fixed

- Diagnostics exported after a manual Developer idempotence check now prefer
  the current saved chat report over a stale pre-check in-memory snapshot.
  The export therefore retains the current Developer semantic hash, clean
  integrity status, restored-panel status, and current-result flag.
- Citation repair now validates every returned source index against the exact
  prompt-visible source list before provenance expansion. Out-of-range,
  empty, unmatched, duplicate, altered-claim, and later-validation outcomes
  receive explicit terminal reasons rather than collapsing into one invalid
  count.

### Added

- Citation diagnostics now export a cumulative repair-validation funnel,
  bounded source-mapping signatures, claim-hash association data, and
  recovered-versus-accepted-versus-persisted accounting.
- Diagnostics now include compact `arc_status_traces` for authoritative arcs
  and explicit zero-count coverage for lifecycle statuses not evidenced by the
  chat.
- Scene diagnostics now expose pre/post-coalescing boundaries, clusters,
  suppressed members, suppression reasons, and reconciliation accounting.

### Tests

- Full automated verification passed with 323 tests. A live Memorize Chat run
  remains required to measure provider citation quality with the new detailed
  rejection categories.

## [0.8.85] - 2026-08-06

### Fixed

- Session-memory idempotence hashing now normalizes legacy/default graph
  fields and derives a deterministic legacy record ID. Reading, hashing, and
  auditing no longer generate a new random identifier or treat a one-time
  schema backfill as a repeat reconciliation mutation.
- Citation repair now sends a stable claim fingerprint alongside the candidate
  ID and reports the full association funnel. A repair can attach valid
  citations by exact ID or unique claim fingerprint, while the pre-existing
  memory claim remains authoritative and provider-rewritten text is discarded.
- Final reconciliation diagnostics now retain the final-state consistency
  block after catch-up, including stabilized semantic hashes and integrity
  status rather than losing that data during compact export construction.
- Newly extracted arcs now preserve evidence-based lifecycle traces. Explicit
  abandonment and supersession evidence produces durable terminal history
  without injecting those arcs as active unresolved threads.

### Added

- Diagnostics include privacy-safe record/field fingerprints for any changed
  session-memory records, plus a session-memory hash timeline to locate drift
  during preparation, reconciliation, persistence, or reload.
- Citation-repair diagnostics distinguish valid citations, invalid citations,
  unknown/duplicate IDs, claim-hash recovery, ignored provider rewrites, and
  unmatched candidates.

### Tests

- Added coverage for deterministic session-memory legacy normalization,
  privacy-safe record-level session diffs, and citation-repair claim-hash
  parsing. Full automated verification passed with 323 tests.
- A new live replay is still required to measure real-provider citation
  recovery and confirm session-memory hash stability after persistence.

## [0.8.84] - 2026-08-05

### Fixed

- Fresh Start now removes the current chat's stale redirects, prior run and
  repair histories, cached diagnostics, Developer idempotence result, parser
  cleanup state, and only those identity-review records linked to the cleared
  chat. Reusable data for unrelated cards and chats is preserved.
- Normal Memorize Chat now performs a provider-free local stabilization audit
  after reconciliation and derives final integrity, quality, and exported
  stale-reference results from that finalized graph rather than its first
  mutating pass.
- Ambiguous short-alias reviews that no longer reach a current durable record
  are retained as informational history instead of degrading an unrelated
  chat's quality.
- Session citation repair now safely recovers unchanged candidates when a
  provider omits or slightly damages its ID. Compact JSON and XML
  ID/citation-only repair records are accepted without allowing claim text to
  be altered.
- Scene detection now rejects weak breaks during uninterrupted calls, text
  exchanges, direct replies, and immediate reactions, while preserving
  explicit transitions. Nearby direct-continuation proposals are coalesced
  before they become final scene boundaries.

### Added

- Memorize Chat displays a rolling estimate of remaining chunk-processing
  time, then switches to a finalization indicator after chunk processing.
- Diagnostics include citation-repair matching counters, per-review graph
  impact, a legacy global-scope audit, and final-state consistency fields.

### Tests

- Added coverage for stale Fresh Start cleanup, citation-repair association
  fallbacks, conversational-continuity vetoes, explicit transition retention,
  and operational nearby-boundary coalescing. Full automated verification
  passed with 321 unit/integration tests. A fresh live replay remains required
  to measure scene stability and citation-repair recovery on a real provider.

## [0.8.83] - 2026-08-05

### Fixed

- Legacy scene records without an ID now receive a deterministic ID derived
  from their existing durable content and provenance. Loading or saving an
  older scene no longer creates a fresh ID and falsely changes `sceneHistory`
  during a Developer idempotence check.
- The idempotence-state hash now uses a semantic scene-history projection.
  Retrieval, provenance, participant, and validation fields remain durable;
  detector and presentation metadata are compared separately and cannot
  independently make a stable graph fail the check.
- Developer idempotence results now retain a hash timeline, a privacy-safe
  durable-store diff, and separate scene semantic/metadata hashes. The panel
  identifies a stored result as stale if durable state changes after the
  check, rather than presenting it as current.
- Canonical merge redirects now verify whether any live structured references
  to the absorbed identity remain after the rewrite. Historical audit evidence
  is retained without being misclassified as an active graph reference.

### Added

- Scene diagnostics now include same-run nearby-boundary clustering. It is
  intentionally diagnostic-only and never uses a prior run to alter the
  current scene decisions.
- Cross-run scene analysis now reports a bounded stability cause: stable,
  incomplete history, measured candidate variance, changed pipeline
  conditions, or a determinism concern.
- Identity-review diagnostics now distinguish stale references, incompatible
  scopes, safe retained distinctions, unsafe merge blocks, short-alias
  ambiguity, full-name competition, and invalid generated candidates with a
  reason, outcome, and severity.

### Tests

- Added deterministic legacy-scene-ID coverage plus same-run scene-cluster
  and stability-cause regression tests. Full automated verification passed
  with 318 unit/integration tests. Live replay validation remains required
  before treating the new diagnostics as live-validated.

## [0.8.82] - 2026-08-04

### Fixed

- Canonical entity merges now write a durable redirect before the absorbed
  registry record is removed. Structured references can therefore be repaired
  from merge provenance without unsafe text-based guessing.
- Reconciliation now clears only provably malformed self-referential card IDs
  and consolidates exact grounded-name copies across logical stores, including
  harmless model type disagreements such as `concept` versus `character`.
- Successful cross-store merges are no longer reported as unresolved duplicate
  entities by the final audit.
- Durable merge redirects are included in the local idempotence-state hash, so
  redirect-only graph changes cannot be missed by the Developer check.
- Arc diagnostics now separate staged candidates, records rejected before
  persistence, and authoritative durable arcs; generated counts no longer
  imply every candidate was saved.
- Scene candidate selection now suppresses clear immediate conversational
  replies while retaining explicit time, location, and delimiter transitions.

### Added

- Historical-persona recovery diagnostics now group unresolved identity review
  items by actionable category rather than reporting one opaque total.
- Final reconciliation exports bounded audit details for cleared malformed
  identity fields and completed cross-store type normalizations.

### Tests

- Added regression coverage for redirect hashing, redirect lifecycle fields,
  grounded cross-store type normalization, and truthful arc record accounting.
  Full automated verification passed with 315 unit/integration tests. Live
  replay validation remains pending.

## [0.8.81] - 2026-08-03

### Fixed

- Historical group rebuilds now distinguish local-memory card containers from
  semantic characters. Generic cards such as “Side Character” remain
  manageable as card-local stores but no longer receive generated profiles or
  relationship-graph processing.
- Session citation-repair identifiers are now unique for the whole catch-up
  run, preventing diagnostics from conflating identically numbered candidates
  from different chunks.
- Generation quality now evaluates citation repair from the authoritative
  one-terminal-record-per-candidate pipeline, fixing false degradation caused
  by overlapping legacy aggregate counters.
- Arc diagnostics now account for durable historical arc verification and
  final lifecycle status, including resolved records that do not have a
  separate derived summary.

### Added

- Diagnostics export now includes a compact historical-persona recovery
  summary with live and imported persona identities, approved aliases, and
  migration counters.

### Tests

- Added historical group-container coverage and updated arc diagnostic
  workflow coverage. Full automated verification passed with 313
  unit/integration tests. Live replay validation remains pending.

## [0.8.80] - 2026-08-03

### Fixed

- Imported-chat identity recovery now creates a stable, chat-scoped
  historical-persona snapshot when a dominant historical user-message author
  differs from the currently selected live persona. This keeps the two
  identities separate while allowing an unambiguous historical short name to
  resolve to the recovered persona.
- Session citation repair now assigns a stable, privacy-safe candidate ID
  before repair and records one terminal disposition per candidate. Repair
  output is matched by that ID rather than lossy content text matching.
- Explicitly supported spouse roles now persist in both directional forms,
  including husband/wife and ex-husband/ex-wife, so profile generation and
  reload do not depend on the extraction direction.
- Full-history arc extraction now preserves the source window for each
  candidate rather than attributing every arc to the entire chat. New arcs
  receive bounded timeline status evidence, and already-resolved records no
  longer consume active arc capacity or inject as open threads.
- Generic group-card containers such as “Side Character” are excluded from
  canonical-person identity and relationship processing, preventing
  placeholder relationship traces.

### Added

- Historical-persona recovery metadata is persisted with the catch-up run for
  safe reload and final reconciliation.
- Session citation diagnostics now include terminal-candidate reconciliation
  metadata without exporting memory text.

### Tests

- Added canonical historical-persona separation and generic-card-container
  coverage. Full automated verification passed with 313 unit/integration
  tests. Live long-chat replay validation remains pending.

## [0.8.79] - 2026-08-02

### Fixed

- Preview Memorize Chat now uses a small, token-capped stable sample instead
  of submitting the complete chat as one long-term and session request. This
  prevents large imported chats from bypassing normal chunking and producing
  connection-profile `400 Bad Request` failures.
- Preview requests now run sequentially, avoiding avoidable contention with
  serialized local providers.

### Changed

- The preview result now clearly distinguishes its non-destructive sample
  findings from the estimated workload of a full Memorize Chat run.

### Tests

- Added preview workflow coverage for bounded preflight extraction. Full
  automated verification passed with 310 unit/integration tests.

## [0.8.78] - 2026-08-02

### Fixed

- Fresh Start now clears every current group card, including cards disabled for
  live reply generation. It also removes retained personal data for Read-only
  and Disabled policies while preserving the selected policy for the next
  chat, preventing stale per-character token bars after a reset.

### Tests

- Added Fresh Start coverage for disabled group members and policy-protected
  durable stores. Full automated verification passed with 310
  unit/integration tests.

## [0.8.77] - 2026-08-02

### Fixed

- Imported-chat persona recovery now preserves the selected technical persona
  identifier while safely expanding an abbreviated selected label from a single
  stable user-message author. Final reconciliation reuses that run-scoped
  identity snapshot instead of rebuilding from placeholder chat headers.
- Session-memory citations now resolve against the exact filtered message list
  presented to the provider. Partial citation omissions receive the bounded
  repair pass rather than being skipped solely because other records in the
  same response were cited correctly.
- Reconciliation now normalizes model-created parenthetical identity labels
  before matching durable entities, allowing safe merges such as a synthetic
  qualifier appended to an otherwise valid person name.
- Explicit named spouse, husband, wife, and ex-spouse statements in chat are
  available for durable typed-role persistence. Neutral marriage wording is
  stored as `spouse` without inferring gendered roles.
- Historical scene prefiltering no longer treats cadence checkpoints or
  ordinary movement verbs alone as scene boundaries, and it vetoes direct
  question-and-answer continuations.
- Arc diagnostics now count validated, deduplicated open arcs after they are
  durably staged, rather than showing an inactive pipeline whenever no arc
  happened to resolve during the run.

### Added

- Session diagnostics now include privacy-safe citation-map metadata: raw
  chunk count, prompt-visible source count, index-map size, and mapping
  strategy.

### Tests

- Added persona snapshot, spouse-role, partial-citation, and long-chat scene
  prefilter regression coverage. Full automated verification passed with 310
  unit/integration tests. Live long-chat replay validation remains pending.

## [0.8.76] - 2026-07-31

### Fixed

- Fixed a duplicate local roster declaration in full-history arc extraction
  that prevented the extension from loading after v0.8.75.

### Tests

- The regular syntax gate now checks both `scenes.js` and `arcs.js` before the
  unit and regression suites run.

## [0.8.75] - 2026-07-31

### Fixed

- Fixed a syntax error in the scene-boundary prefilter regular expression that
  prevented Smart Memory Enhanced from loading in SillyTavern.

### Tests

- Added direct JavaScript syntax verification for `scenes.js`; full automated
  verification passed with 306 unit/integration tests and 48 regression-harness
  assertions.

## [0.8.74] - 2026-07-31

### Fixed

- Imported chats with placeholder headers can now recover a user persona only
  from an unambiguous, stable user-message author. Competing authors and
  character-card names remain unresolved rather than being guessed.
- Historical scene detection now evaluates bounded semantic boundaries instead
  of requesting one model decision per message. Diagnostics record prefilter
  coverage and the boundary-before-message convention.
- Historical arc extraction now covers the complete ordered chat in
  provider-safe windows rather than silently inspecting only the trailing
  context window.

### Added

- Added privacy-safe imported-persona recovery diagnostics, including evidence
  counts, resolution method, and ambiguity outcome without raw chat content.

### Tests

- Full automated verification passed: 306 unit/integration tests and 48
  regression-harness assertions. Live replay validation remains pending.

## [0.8.73] - 2026-07-31

### Fixed

- Historical group rebuilds now target every current group card with the full
  chat history. This supports chats that began as a single multi-character
  card, were later split into a group, or contain imperfect speaker labels.
  Current enabled/disabled presence remains a live-extraction concern only.

## [0.8.72] - 2026-07-31

### Changed

- Memorize Chat began recording historical group participant scope, including
  disabled members and authored-message coverage. This diagnostic groundwork
  is refined by v0.8.73's all-current-card rebuild behavior.

### Tests

- Added historical group-participant coverage.

## [0.8.70] - 2026-07-30

### Changed

- Consolidated the historical `codex/*` implementation branches into the
  published repository record. All historical branch tips are already merged
  into `main`; no additional functional merge was required.
- Documented the completed live validation of the Developer Idempotence Check:
  the persisted result now restores as stable with zero second-pass mutations,
  zero stale references, zero recreated links, matching durable hashes, and a
  consistent runner/persistence/restore lifecycle.

## [0.8.69] - 2026-07-30

### Fixed

- Fixed a false idempotence failure where a stale compatibility
  `durable_state_changed` boolean overrode equal durable-state hashes. Hashes
  are now authoritative whenever both second-pass durable hashes are present.
- The Developer Idempotence Check now displays its exact attention reason when
  a genuine issue remains, so diagnostics export is not required to identify
  the reason.

### Tests

- Added a regression test for the exact persisted false-negative result shape:
  equal durable hashes with a stale change flag now restore as idempotent.

## [0.8.68] - 2026-07-30

### Added

- Added a single idempotence-result derivation and normalization path for the
  runner, persisted chat metadata, restored Developer panel, and diagnostics
  export.
- Added durable-state canonical hashing separate from diagnostic and revision
  metadata hashes, plus compact lifecycle consistency data.
- Added legacy full-hash false-negative migration and informational telemetry
  for rejected generated profile self-target relationships.

## [0.8.67] - 2026-07-30

### Fixed

- Fixed the developer Idempotence Check reporting “needs attention” solely
  because diagnostic/revision metadata changed. It now passes when the second
  reconciliation makes zero durable mutations and leaves no stale or recreated
  links, while retaining the metadata-hash comparison for diagnostics.

### Tests

- Expanded idempotence workflow coverage; full automated verification passed
  with 287 unit/integration checks and 48 replay harness assertions.

## [0.8.66] - 2026-07-30

### Fixed

- Fixed a JavaScript syntax error in scene-batch diagnostics that prevented
  Smart Memory Enhanced from loading in SillyTavern.

### Tests

- Added a direct syntax validation of `scenes.js`; full automated verification
  passed with 287 unit/integration checks and 48 replay harness assertions.

## [0.8.65] - 2026-07-30

### Added

- Added canonical participant IDs and resolution methods to bounded
  family-coreference trace observations, so short local references such as
  `Taylor` can be audited against `Taylor Covington` without relying on a
  display-name comparison.
- Added per-size scene-batch observations, including root versus retry
  attempts, direct full-success rate, repair outcomes, partial/invalid/provider
  failures, and recent outcome history.
- Added a conservative operating-batch recommendation. A size now needs at
  least three root attempts, an 80% direct full-success rate, and no repeated
  recent failures before it is recommended; otherwise diagnostics clearly use
  the final adaptive ceiling as a fallback.

### Fixed

- Family-role traces now use canonical matching for bounded raw-chat evidence,
  retain the terminal unresolved reason at the trace root, and reject malformed
  self-relationship observations before they can be presented as valid evidence.
- Scene diagnostics no longer imply that the largest size with one successful
  response is a stable provider setting. They distinguish that observation from
  the evidence-backed operating recommendation.

### Tests

- Expanded regression coverage for canonical family-trace fields and the
  conservative adaptive-batch diagnostic contract.
- Full automated verification: 287 unit/integration checks and 48 replay
  harness assertions passed.

## [0.8.64] - 2026-07-30

### Added

- Added a deterministic bounded family-coreference resolver for direct local
  kinship evidence. It supports explicit Mom/Dad address, direct named
  kinship address, and named mother–daughter narrative apposition without
  consulting model-generated profile text.
- Added privacy-safe coreference trace data with bounded source indices,
  evidence pattern, strength, resolved-participant state, and promotion
  outcome.

### Fixed

- Direct local parent evidence can now persist typed mother/father facts for
  explicitly named people who do not have a character card.
- A directly supported mother/father fact now upgrades an existing generic
  `parent` role; conflicting strong roles are blocked rather than silently
  replacing each other.
- Family-role diagnostics now retain target-relative evidence accounting and
  preserve the existing protections against surname, first-name, descriptor,
  remote-pronoun, and model-output inference.

### Tests

- Added coverage for direct address, mother–daughter apposition, joint
  Mom/Dad grammar, and unsafe remote or surname-only references.
- Full automated verification: 280 unit/integration checks and 48 replay
  harness assertions passed.

## [0.8.63] - 2026-07-29

### Fixed

- Corrected family-role trace semantics when a profile can safely use bounded
  raw-chat evidence but Relationship History contains only descriptors. Such
  evidence no longer appears as a persisted or reload-verified typed role.
- Made family-role trace counts target-relative, preventing reverse-pair
  observations from inflating a profile target's role evidence count.
- Guarded profile relationship output is now reported as an informational
  safeguard when canonical values were preserved, rather than degrading an
  otherwise clean completed run.

### Tests

- Added regression coverage proving descriptor-only Relationship History
  records cannot claim durable typed-role persistence.
- Full automated verification: 276 unit/integration checks and 48 replay
  harness assertions passed.

## [0.8.62] - 2026-07-29

### Added

- Added privacy-safe parent-role source audits to every profile relationship
  trace. They report only source classes and counts, never card text or chat
  text, and explicitly distinguish absent evidence from a parser failure.
- Added compact family-role persistence summaries, evidence de-duplication
  summaries, trace-consistency failures, Relationship History record-kind
  counts, and directional reverse-evidence counts to exported diagnostics.
- Added complete gate-snapshot coverage and schema-migration progress, along
  with clearer adaptive batch-size observations and provider-request metrics.

### Fixed

- Family-role selection now de-duplicates identical observations before role
  selection and source counts. Raw observations remain available separately
  for diagnosis, while distinct independent sources continue to corroborate
  a fact.
- Typed role persistence is now reported separately from descriptor-only
  Relationship History records. A descriptor-only record can no longer be
  reported as a persisted or reload-verified canonical family role.
- Parent roles remain unresolved with `unresolved_no_explicit_evidence` when
  no explicit, named source supports them; the extension does not infer them
  from surnames, names, pronouns, or model assumptions.
- Profile quality status now separates placeholders, unsupported descriptors,
  unsupported fields, and actual authoritative conflicts. Unsupported text is
  no longer mislabeled as a conflict, and canonical roles remain preserved
  when descriptive output is rejected.
- Renamed gate-snapshot coverage semantics so complete snapshots mean only
  future comparison eligibility if deterministic inputs also match. Batch
  reporting now distinguishes request-size reductions and deferred candidate
  slots from provider requests actually eliminated.

### Tests

- Expanded workflow coverage for family-role diagnostics, source audits,
  typed-role persistence semantics, profile-quality reason accounting,
  Relationship History record classification, and gate/batch diagnostics.
- Full automated verification: 282 unit/integration checks and 48 replay
  harness assertions passed.

## [0.8.61] - 2026-07-29

### Fixed

- Accepted complete inline XML profile sections from local models, such as
  `<character_state>…</character_state>`, in addition to the existing
  multiline and Markdown-heading forms. Valid structured profile output no
  longer fails merely because its XML tags and content share a line.
- Corrected closing-tag handling in the multiline profile parser while
  preserving tolerant support for partial and unclosed profile sections.

### Tests

- Added a regression case for strict parsing of all three inline XML profile
  sections. Full automated verification: 282 unit/integration checks and 48
  replay-harness assertions passed.

## [0.8.60] - 2026-07-29

### Added

- Added canonical candidate-context summaries for scene-detection runs. They
  are ordered, input-only hashes with explicit migration and availability
  status, so future replay comparisons no longer depend on a scene signature
  as a proxy for candidate context.
- Retained per-candidate gate snapshots with the context, prompt and settings
  hashes, AI decision, gate execution state, canonical terminal gate output,
  and final boundary disposition. Exported analysis now includes per-run gate
  coverage rather than only aggregate totals.
- Added bounded request-efficiency history and adaptive batch-ceiling
  effectiveness metrics: provider requests by retry class, avoided candidate
  slots, failed probe counts, recovery costs, and stable/failing batch sizes.
- Added privacy-safe family-role traces and a compact sibling-role persistence
  summary, plus descriptor-direction audit fields that record that reverse
  evidence was checked without copying a relationship descriptor backwards.
- Added repair recurrence attribution for same-record, migration-replay,
  cross-store-mirror, regenerated-legacy-record, and unknown sources.

### Fixed

- Gate determinism conclusions are now deliberately scoped. A clean result for
  eligible comparisons reports
  `deterministic_for_eligible_comparisons_only` unless comparison coverage is
  broad enough to support a representative conclusion. The legacy
  `result_conclusive` field is now false for eligible-only coverage.
- Request-efficiency comparisons find the latest compatible prior run rather
  than blindly using the most recent run. Missing legacy request metrics now
  remain unavailable instead of being misreported as zero.

### Tests

- Added regression assertions for eligible-only gate conclusions and for the
  serialized candidate-context, gate-coverage, request-history, adaptive
  ceiling, descriptor-direction, and repair-recurrence diagnostics.
- Full automated verification: 281 unit/integration checks and 48 replay
  harness assertions passed.

## [0.8.59] - 2026-07-29

### Fixed

- Reworked gate-determinism replay analysis to normalize structured and safely
  migratable historical gate outputs before comparison. Opaque legacy hashes,
  absent outputs, and non-executed gates are now excluded rather than being
  counted as determinism violations.
- Enforced gate accounting invariants: violations can never exceed completed
  eligible comparisons, and completed plus skipped comparisons always equals
  attempts. Diagnostics now distinguish an eligible conclusion from broad
  representative coverage.
- Persisted authoritative character-card family facts through the same typed
  Relationship History path as explicit raw-chat facts. Explicit twin facts
  now survive save/reload and can supply the safe `sister` or `sibling` role
  to both character profiles.
- Added a privacy-safe family-role pipeline trace covering card detection,
  persistence, reload lookup, selected role, and terminal outcome.
- Classified canonical entity records by logical store scope. Compatible
  persona/card mirrors across global and card-local stores are informational;
  only conflicting or same-scope duplicates degrade final integrity.
- Replaced the inverted duplicate quality invariant with the truthful
  `unresolved_duplicate_canonical_entities` reason code.
- Added scene request-efficiency diagnostics, including prior/current request
  counts, partial-output and format-repair counts, and a bounded explanation
  for any request increase. Adaptive recovery now waits for five full batches
  before cautiously increasing a reduced batch size.

### Tests

- Added gate-output migration and impossible-violation regression cases.
- Expanded workflow coverage for durable card-family facts, scoped duplicate
  audit classifications, and scene diagnostics.
- Full automated verification: 281 unit/integration checks and 48 replay
  harness assertions passed.

### Verification note

- The supplied JSONL was a pre-fix baseline and confirmed the original gate,
  family-role, and scoped-persona defects. A post-release live replay remains
  required to validate the serialized outcome end-to-end.

## [0.8.58] - 2026-07-29

### Fixed

- Consolidated scene-stability analysis around one normalized, deduplicated
  `comparable_runs` collection. Retained IDs, counts, candidate coverage, and
  scene summaries now derive from that single source.
- Corrected candidate-history expected/available/missing accounting and made
  gate-determinism terminal skip reasons mutually exclusive. Overlapping
  ineligibility observations remain separately labeled.
- Treat duplicate scene-run input as completed maintenance after safe
  deduplication rather than as an inherently incomplete analysis.
- Persisted explicit fully named family facts as typed Relationship History
  evidence before profile validation, with canonical pair IDs and source
  provenance.
- Added a safe card-fact rule for explicit twins: an explicit female card
  owner yields `sister`; otherwise the role remains neutral `sibling`.
- Preserved known structural relationship roles when the profile model omits
  descriptive text, and exported compact role-resolution traces.
- Added a shared per-run adaptive scene-batch ceiling so recovery retries do
  not repeatedly probe recently failing batch sizes.

### Tests

- Added regression coverage for deduplicated comparable-run derivation,
  candidate coverage, exclusive gate skip accounting, structural role
  preservation, explicit family persistence, and explicit card twin roles.

### Verification note

- The supplied prior replay artifacts were used to confirm the original
  defects. A new live replay is still required to verify the updated serialized
  diagnostics and provider-request behavior end-to-end.

## [0.8.57] - 2026-07-28

### Fixed

- Fixed the canonical integrity audit traversing registry store arrays rather
  than their entity records. Valid registry-backed persona and card-local
  references are no longer falsely reported as stale or wrong-scope.

### Tests

- Added regression coverage for flattening registry groups before collecting
  known canonical identities for the idempotence audit.

## [0.8.56] - 2026-07-28

### Fixed

- Fixed manual canonical reconciliation and the Developer idempotence check
  building their roster without the currently active persona. Valid raw
  persona IDs in Epistemic records are now recognized during an on-demand
  check, rather than being falsely reported as unknown.

### Tests

- Added regression coverage that requires manual reconciliation to capture
  and pass the live runtime persona snapshot into its canonical roster.

## [0.8.55] - 2026-07-28

### Fixed

- Hardened legacy persona-link normalization to collapse repeated prefixes such
  as `persona:persona:<id>` to the canonical single-prefix form before the
  integrity audit. Valid Epistemic persona references are no longer falsely
  reported as stale due to repeated serialization namespaces.

### Tests

- Added regression coverage for repeated persona-prefix normalization.

## [0.8.54] - 2026-07-28

### Fixed

- Fixed the canonical integrity audit double-prefixing legacy persona IDs
  already stored as `persona:<id>`. Valid Epistemic persona links now resolve
  correctly instead of being falsely reported as stale.

### Tests

- Added regression coverage for raw and already-namespaced persona ID audit
  normalization.

## [0.8.53] - 2026-07-28

### Added

- Expanded the Developer idempotence result card with a privacy-safe summary
  of any remaining stale-reference categories, grouped by store, field, and
  reason code. This makes an attention result actionable without exposing
  memory text or record IDs.

### Tests

- Added regression coverage for stale-reference summary persistence and
  rendering.

## [0.8.52] - 2026-07-28

### Fixed

- Fixed valid namespaced persona references (`persona:<id>`) being falsely
  reported as stale by the canonical integrity audit. The known-ID audit set
  now recognizes raw, canonical-card, canonical-persona, and namespaced
  persona representations.
- Fixed scene-history diagnostics reporting a removed duplicate run as a
  retained prior run. Prior-run counts and IDs now match the deduplicated data
  actually used for stability analysis.

### Tests

- Added regression coverage for canonical persona ID forms and deduplicated
  retained-prior scene reporting.

## [0.8.51] - 2026-07-28

### Added

- Added a persistent, in-panel result card for the Developer idempotence
  check. It reports first- and second-pass logical/physical mutations, stale
  references, recreated links, and a clear pass/attention interpretation.
- The most recent compact idempotence result is restored when reopening the
  extension panel.

### Tests

- Added coverage for the result renderer and its Developer-panel markup.

## [0.8.50] - 2026-07-28

### Fixed

- Fixed a startup-blocking JavaScript syntax error in `settings.js`. Final
  diagnostics now use a distinct integrity-repair counter name instead of
  redeclaring the session-repair counter in the same catch-up scope.

### Tests

- Added regression coverage for the distinct integrity-repair diagnostics
  binding and verified the extension module with a direct syntax check.

## [0.8.49] - 2026-07-28

### Added

- Added privacy-safe multi-run scene-history accounting. Stability diagnostics
  now identify duplicate runtime, migration, and fingerprint-equivalent runs;
  normalize exact duplicate boundaries within each run; and report the
  discarded records before calculating consensus, variance, or scene counts.
- Added compact candidate-history coverage and gate-determinism reporting.
  Exports now distinguish complete measurements from unavailable historical
  candidate detail, preventing false zero-variance or conclusive claims.
- Added repair-origin, recurrence, and bounded cross-run repair-volume
  diagnostics, separating new durable changes from re-observed historical
  repairs.
- Added a Developer **Run Idempotence Check** control. It runs canonical
  reconciliation twice locally, makes no provider calls, and saves only the
  compact pass/fail result in chat metadata.

### Changed

- Relationship-role provenance now distinguishes character-card facts from
  active-persona facts, approved Relationship History, grounded memories, and
  bounded raw-chat evidence. Exports include compact source coverage and the
  precedence used for role decisions without exposing source text.
- Restored explicitly named coordinated sibling and parent facts from raw chat
  and preserved them as directed, grounded relationships. No surname,
  pronoun-only, cross-message, or gender-based inference is introduced.

### Fixed

- Fixed repeated or equivalent scene-run snapshots inflating stability and
  gate statistics.
- Fixed compact snapshots incorrectly losing gate-determinism checks solely
  because they omit raw output hashes.
- Clarified idempotence diagnostics when the optional second pass was not
  requested, rather than implying it was attempted.

### Tests

- Added regression coverage for run deduplication, boundary normalization,
  incomplete candidate history, compact gate-result determinism, explicit
  coordinated-family parsing, repair-volume history, relationship-source
  coverage, and the manual idempotence control.

## [0.8.48] - 2026-07-28

### Fixed

- Fixed a late-stage compaction failure when a single chat message was larger
  than the safe connection-profile input budget. Oversized messages are now
  split at verified safe boundaries and summarized sequentially, preserving
  their complete ordered content without issuing an over-limit request.

### Tests

- Extended compaction budget regression coverage for safe splitting of one
  oversized message.

## [0.8.47] - 2026-07-28

### Fixed

- Fixed incremental Short-Term Memory compaction bypassing the configured
  connection-profile context-window budget. Long updates are now summarized in
  bounded rolling passes, just like an initial full-chat compaction, so a
  request never intentionally exceeds the configured context window.
- Improved connection-profile failure handling. Wrapped provider errors now
  retain bounded nested cause and HTTP-status information in exported
  diagnostics, and opaque request failures are retried while explicit bad
  requests and context-limit errors remain non-retryable.

### Tests

- Added regression coverage that verifies context-window enforcement for both
  initial and incremental compaction, plus nested provider-error diagnostics
  and opaque-request retry handling.

## [0.8.46] - 2026-07-28

### Added

- Added bounded multi-run scene diagnostics for exact and shift-tolerant
  consensus, run-presence accounting, scene-count mode ties, terminal gate
  accounting, all-run candidate stability, and reconciliation idempotence.
- Added dependency-free structured profile-role utilities with direct coverage
  for role persistence, descriptor separation, directional role handling, and
  typed-evidence precedence.

### Fixed

- Restored canonical profile relationship types from supported card,
  Relationship History, grounded-memory, and bounded raw-chat evidence while
  retaining source, direction, candidate, rejection, and terminal diagnostics.
- Preserved explicit named family facts from raw chat without allowing
  pronoun-only, cross-message, or surname-based family inference.
- Fixed coordinated named-family parsing so two explicitly named people are
  stored as separate participants rather than a combined false identity.
- Stopped bounded parent-pair handling from completing one person's name with
  another person's surname, protecting couples and relatives with different
  surnames.

### Tests

- Added regression coverage for scene-stability diagnostics, deterministic
  gate hashing, structured profile-role migration, explicit family statements,
  possessive family forms, coordinated participants, and unsafe inference
  rejection.

## [0.8.45] - 2026-07-27

### Added

- Added bounded multi-run scene stability diagnostics with consensus,
  majority, marginal, one-off, and shifted-boundary reporting.
- Added terminal confidence accounting separate from retry-attempt observations,
  plus developer-only finalized-state reconciliation idempotence diagnostics.

### Changed

- Canonical relationship roles are now serialized separately from descriptive
  relationship state in structured profile data and compatibility text.
- Scene batch adaptation now backs off and recovers in smaller, less
  oscillatory steps, with expanded format-repair and batch-history diagnostics.

## [0.8.44] - 2026-07-27

### Added

- Added **Allocate Budgets From Current Usage** in Advanced Configuration. It
  sizes each currently injected memory tier to its visible token use plus 10%
  headroom, rounds to 50-token steps, includes Short-Term Memory, and then
  immediately re-injects the tiers.

### Changed

- Indented expanded memory-section contents so controls, summaries, and lists
  are visually distinct from neighboring accordion headers.
- Renamed Short-Term Memory's ambiguous **Response length** control to
  **Summary token budget**, with an explanation of its generation and
  injection-cap behavior.
- Reset Budgets now also restores the Short-Term summary budget.

### Fixed

- Changing the Short-Term summary budget now re-injects the current summary
  and refreshes its trim indicator immediately, rather than leaving a stale
  red outline from the old budget.

### Tests

- Added regression coverage for immediate Short-Term trim refresh and manual
  usage-based allocation.

## [0.8.43] - 2026-07-27

### Fixed

- Removed surname-based family-role inference. The extension no longer assumes
  that relatives share a surname, so married couples and relatives who changed
  names are handled without a brittle naming rule.
- Stopped promoting possessive family pronouns such as `her sister` into
  durable relationship facts. Family roles now require explicit named card or
  grounded-memory evidence, preventing a pronoun in group-chat prose from
  assigning a false family relationship to another participant.
- Restricted the bounded speaker-relative raw-chat rule to spouse/partner
  roles such as `You're her husband`; it continues to retain direct source
  provenance while no longer inferring family roles from contextual pronouns.

### Tests

- Updated relationship-evidence coverage to enforce the no-pronoun-family-role
  contract.

## [0.8.42] - 2026-07-27

### Fixed

- Prevented descriptor-only Relationship History terms such as `sister` or
  `husband` from being treated as canonical family/spouse roles. Those roles
  now require a direct typed card, grounded-memory, raw-chat, or explicitly
  typed approved source for the same pair.
- Preserved ordinary supported relationship descriptors while filtering
  ungrounded role words, preventing false family labels from being saved into
  profile relationship matrices.

### Tests

- Added regression coverage ensuring model-generated relationship descriptors
  cannot create canonical relationship roles.

## [0.8.41] - 2026-07-27

### Fixed

- Merged same-pair relationship evidence during profile validation, so an
  existing descriptor-only Relationship History record no longer hides a
  grounded direct canonical type such as `husband` or `sister`.
- Normalized inline confidence annotations per comma-separated descriptor,
  preventing values such as `admiring; confidence: 0.98` from being rejected
  when `admiring` is an approved descriptor.

### Tests

- Added regression coverage for merging typed direct evidence with
  descriptor-only history and for token-level confidence cleanup.

## [0.8.40] - 2026-07-26

### Fixed

- Normalized both bracketed and inline relationship confidence annotations
  before validating profile descriptors, preventing valid descriptors from
  being rejected solely because a local model appended confidence text.
- Expanded grounded relationship parsing for explicit named possessive facts,
  such as “Kyler is Taylor's sister” and “Taylor's sister is Kyler,” while
  retaining source-memory provenance for the resulting canonical type.
- Added a bounded raw-chat relationship-evidence check for speaker-relative
  statements such as “You're her husband.” It resolves “you” only to the
  active persona and “her/his” only to nearby explicit roster names, records
  the source message, and never uses broad pronoun guessing or raw chat as
  general profile content.

### Tests

- Added regression coverage for named possessive facts and bounded
  speaker-relative profile relationship validation.

## [0.8.39] - 2026-07-26

### Fixed

- Derived `final_integrity_status` from the post-repair final audit rather
  than repaired audit observations, so completed maintenance no longer masks a
  clean graph as degraded.
- Added directional card-fact parsing for canonical relationship types,
  including possessive card wording and daughter/son vocabulary.
- Corrected shifted scene-boundary diagnostics to compare each candidate with
  the same candidate across runs; cross-candidate hash comparison is now
  explicitly informational only.

## [0.8.38] - 2026-07-26

### Fixed

- Derived final integrity from the committed post-repair audit state. Successful
  entity-link repairs are now reported as maintenance without falsely leaving a
  clean final graph in the `degraded` state.
- Expanded deterministic card relationship-fact parsing for common directional
  wording such as “Taylor, Aaron's wife” and “Taylor is Margaret's daughter.”
  The recognized canonical vocabulary now includes sibling, parent, daughter,
  and son types alongside spouse types.

## [0.8.37] - 2026-07-26

### Fixed

- Added durable per-entity-link provenance for new extraction, scene, arc,
  epistemic, and Relationship History promotions. Links now retain their
  originating run, stage, store, source indices, extraction type, creation
  method, and canonical identity across redirects.
- Added an idempotent compatibility backfill for older links. Legacy links are
  explicitly marked `unknown_legacy` with no fabricated run, stage, or time.
- Separated operational completion, final integrity, generation quality, and
  maintenance actions in catch-up diagnostics. Safe repairs no longer make a
  clean final graph appear degraded.
- Expanded profile relationship type recognition to retain sister, brother,
  mother, and father alongside spouse types, including when a descriptive
  profile field is rejected.
- Made scene boundary comparison retain a bounded, text-free history of the
  last three runs; changed boundaries now include both runs' AI decision,
  confidence, gate reason, and terminal disposition.
- Added adaptive batch diagnostics, optional-confidence preservation, explicit
  root-versus-request terminal outcomes, and a decision-pipeline stability
  classification.

### Tests

- Added direct pure-function tests for deterministic scene gating, retry-lineage
  invariance, exact/shifted/added/removed boundary comparison, and the
  10-boundary versus 8-boundary regression scenario.

## [0.8.36] - 2026-07-26

### Fixed

- Split profile relationship diagnostics into raw descriptor traces, final
  descriptor outcomes, and final field outcomes. Exact authoritative
  descriptors now take precedence over controlled synonym normalization, so a
  value such as `trusting` cannot be incorrectly recorded as rejected when it
  is already an approved canonical descriptor.
- Made mixed relationship-descriptor fields explicit: supported descriptors
  are retained with the authoritative descriptor set while unsupported siblings
  are recorded as descriptor-level rejections. Completion status now correctly
  distinguishes a dropped descriptor from a fully dropped relationship field.
- Reworked entity-link repair accounting to distinguish durable logical/store
  mutations in the current run from duplicate, already-quarantined, and
  reobserved audit evidence. Repair records now preserve bounded origin and
  source-stage provenance for follow-up diagnosis.
- Added globally unique lineage to every scene-boundary provider attempt,
  including formatting repairs and split retries. Diagnostics now expose
  reconciled initial, partial-retry, single-candidate-retry, format-repair,
  total-provider, and multi-candidate request counts.

### Tests

- Added regression coverage for terminal-only profile diagnostics, current-run
  entity mutation accounting, and scene request lineage/counter fields.

## [0.8.35] - 2026-07-25

### Fixed

- Accept and remove valid profile confidence annotations through `1.0`, so
  authoritative descriptors such as `open [confidence: 1.0]` are compared as
  `open` rather than incorrectly dropped.
- Added a deterministic corroboration gate for AI scene breaks. A model break
  must now also have a stable heuristic time/place/participant/phase signal
  before it creates a stored scene boundary; rejected marginal AI breaks are
  counted in diagnostics.

## [0.8.34] - 2026-07-25

### Fixed

- Made exported `ai_decisions_invalid` and `ai_decisions_missing` reflect each
  candidate's final disposition after bounded recovery. Intermediate parse
  misses remain separately available as attempt-level diagnostics.

## [0.8.33] - 2026-07-24

### Fixed

- Corrected the scene-batch prompt contract exposed by live diagnostics:
  candidates are now explicitly labeled `CANDIDATE_ID`, the schema example
  uses a requested ID rather than a misleading static value, and JSON output
  has adequate per-candidate response budget.
- Count recovered AI scene decisions as AI decisions rather than heuristic
  fallbacks, and update partial-retry coverage before terminal diagnostics.
- Restrict scene-stability comparisons to runs with matching chat signature,
  prompt shape, model/source, connection profile, and deterministic settings.

### Tests

- Extended scene workflow coverage for explicit candidate IDs and compatible
  run-comparison gating.

## [0.8.32] - 2026-07-24

### Fixed

- Replaced the fragile all-or-nothing scene-batch response handling with a
  protected JSON contract, bounded local normalization, candidate-level
  validation, and one formatting-only repair request when a non-empty response
  is structurally malformed. Valid decisions in a partial batch are retained;
  only the missing or invalid candidates use deterministic heuristic fallback.
- Added non-content scene-batch diagnostics: requested/returned IDs, parser
  path, structural response preview, coverage, partial/fallback disposition,
  confidence, terminal outcome, and bounded repair counters.
- Corrected scene-boundary attribution so AI decisions, heuristic fallbacks,
  confidence values, and final break sources cannot report contradictory
  results. Fallback breaks now remain labeled `heuristic-fallback`.
- Added bounded split-and-retry for only the missing candidates of a suspected
  truncated scene batch, plus privacy-safe candidate-context fingerprints and
  prior-run boundary-difference diagnostics for stability review.
- Validate profile relationship descriptors independently. A conflicting token
  no longer discards a separately supported descriptor on the same line; the
  approved controlled synonym map still requires authoritative support.

### Tests

- Extended workflow and regression coverage for the canonical scene-batch
  schema, recovery diagnostics, fallback accounting, and per-descriptor
  relationship validation.

## [0.8.31] - 2026-07-24

### Repository history

- Re-audited all local and published historical branches. Every branch is
  already contained in `main`; the published historical branches remain as an
  audit trail and required no duplicate merge commits.

### Fixed

- Rebuilt stale-reference redirects from all pre-merge registry observations,
  then persisted post-audit long-term, session, and card-local mutations. The
  final audit now records rewrite/index/audit revisions so it can demonstrate
  it examined the repaired state.
- Derived aggregate profile section counts from the terminal profile-attempt
  records, preventing a fully saved Relationship Matrix from being omitted
  from aggregate diagnostics.
- Added a tightly controlled relationship-descriptor synonym map; only an
  explicitly mapped descriptor already present in the authoritative pair
  vocabulary can be normalized.
- Relabeled unknown-origin repair wording as preexisting rather than legacy.
- Batched AI scene-boundary classification into stable, indexed requests of up
  to 12 candidates with per-batch malformed-output fallback. Diagnostics now
  report batch size, request volume, malformed batches, fallback boundaries,
  and per-boundary confidence.

## [0.8.30] - 2026-07-24

### Fixed

- Fixed Memorize Chat failing before extraction because identity-review
  diagnostics referenced a handler-local `settings` variable before it was
  initialized.

## [0.8.29] - 2026-07-24

### Fixed

- Fixed a profile-diagnostics regular expression that prevented the extension
  module from loading. The diagnostics helper now relies on the already-tested
  profile parser for conversational-preamble handling.

## [0.8.28] - 2026-07-24

### Repository history

- Re-audited all local and published historical branches before this release.
  Every branch is already contained in `main`; the published `codex/*`
  branches remain available as an audit trail and required no duplicate merge.

### Fixed

- Added one privacy-safe terminal diagnostics record per profile attempt,
  including the card identity, parser path, section shape, repair result, and
  saved/preserved outcome. A malformed profile now names the affected
  character in the run error while preserving approved prior data.
- Made profile recovery explicitly accept only a safe partial profile with
  Character State and World State; a missing Relationship Matrix is preserved
  from the prior approved profile when available.
- Added source-supported, unambiguous full-name typo matching and rejected
  common-noun entity debris such as `sides`; legacy unprotected debris is
  removed during entity reconciliation.
- Repaired deterministically identifiable dangling entity links during the
  final audit, with structured repair diagnostics, and consolidated duplicate
  stale-reference quality wording into one truthful reason.
- Separated existing identity-review queue items from new run results, and
  deduplicated logical entity-link repairs across store wrappers.
- Added scene-boundary request-volume diagnostics without changing detector
  behavior or scene quality.

## [0.8.27] - 2026-07-24

### Repository history

- Reverified after the v0.8.26 regression-fix work that all published
  historical `codex/*` branches are already merged into `main`. They remain
  published as an audit trail; no duplicate merge commits were created.

## [0.8.26] - 2026-07-24

### Fixed

- Stopped exact card-backed self-resolutions from searching another scoped
  registry record, eliminating false cross-card targets such as Taylor ↔ Kyler.
  Added privacy-safe target-selection traces and canonical terminal-key set
  diagnostics for any future reconciliation mismatch.
- Added field-level profile relationship rejection diagnostics and clearer
  completion wording for safely dropped profile fields and removed entity links.
- Added idempotent entity-link repair audit records and scene-boundary source
  diagnostics for replay analysis.
- Fixed group-chat Fresh Start leaving non-selected active members' personal
  memory stores intact, which left stale character token bars after shared
  chat data had been cleared.

## [0.8.25] - 2026-07-24

## [0.8.24] - 2026-07-23

### Repository history

- Reverified that every published historical `codex/*` branch is an ancestor
  of the current `main` branch after the latest reconciliation fixes. The
  branches remain published for auditability; no duplicate merge commits were
  created.

### Fixed

- Fixed a late-stage reconciliation crash caused by the persona-alias audit
  calling a graph-private normalization helper from `ui.js`.
- Prevented an exact canonical-name decision from targeting a differently
  named or differently identified scoped record. Conflicting stored card IDs
  and exact active-card names are quarantined for review instead of being
  silently renamed or proposed as a merge.
- Aggregated repeated unsafe identity observations into logical review patterns
  while preserving store-scoped terminal records for audit.
- Made terminal identity reconciliation use `source_store::source_record_id`
  consistently and finalized arc outcomes before quality evaluation.
- Replaced the false persona-alias warning with final-state inspection.
- Removed duplicate text-link quality warnings; deterministic unsupported-link
  repairs now retain structured support, record an audit, and mark cleanly
  repaired records as `repaired`.
- Rejected exact role placeholders such as `supporting_character` and cleaned
  unprotected existing placeholder entities during reconciliation.

### Improved

- Strengthened protected entity-extraction guidance against cross-name exact
  matches and role-placeholder entities.

## [0.8.23] - 2026-07-23

### Fixed

- Aligned package and extension manifest version metadata so SillyTavern's
  extension update check consistently reports the current release.

## [0.8.22] - 2026-07-23

### Repository history

- Verified that all published historical `codex/*` implementation branches are
  already incorporated into `main`. The branches remain published as an audit
  trail; no empty or duplicate merge commits were created.

### Fixed

- Preserved compact final-reconciliation diagnostics when a truly unsafe
  structural audit rolls staged metadata back. Rejected identity proposals now
  retain source/target authority details for exported diagnostics without
  retaining raw prompts or chat text.
- Classified unsafe identity proposals as individual
  `rejected_unsafe_identity_merge` terminal outcomes, created a review item,
  and continued unrelated safe reconciliation without adding a redirect.
- Restored successful arc extraction terminal outcomes. The export normalizer
  no longer converts string outcomes into zero, and parsed arc runs now report
  `completed_with_candidates` or `completed_no_candidates`.
- Unified profile validation counters so legacy conflict and preserved-prior
  summaries are derived from the canonical field-disposition accumulator
  instead of being incremented twice.
- Split active-persona quality checks into snapshot, roster-entry, and stable
  identity validation, so a populated runtime persona is no longer reported as
  missing merely because later roster construction needs attention.
- Added normalized source-versus-authoritative-name evidence to every roster
  identity resolution and strengthened exact-card-match diagnostics. Family
  members with the same surname are now covered by a Taylor/Kyler/Margaret/
  Richard regression fixture.
- Added top-level final-reconciliation candidate counts for unsafe proposals,
  rejected proposals, completed safe merges, and created review items.

## [0.8.21] - 2026-07-23

### Fixed

- Fixed final reconciliation handling when an unsafe merge is blocked before
  any data is changed. The run now completes its safe reconciliation work and
  records a degraded, reviewable diagnostic instead of rolling back the entire
  late stage and reporting a partial run.

## [0.8.20] - 2026-07-23

### Fixed

- Made canonical character-card and active-persona identities immutable during
  reconciliation. Unsafe card-to-card, card-to-NPC, and persona-to-card
  redirects are rejected before structured references can be rewritten.
- Repaired corrupted card-backed display names from the authoritative active
  roster and quarantine text/entity mismatches instead of guessing a graph
  redirect.
- Scoped active-run integrity checks to the current chat and relevant active
  cards. Unrelated historical data is reported separately as a maintenance
  warning rather than degrading the current run.
- Hardened Relationship History participant and pair-key validation, including
  collective/self-pair rejection and card-fact preservation for profile
  validation.
- Prevented canonical card/persona Entity Registry records from being renamed,
  retyped, deleted, or absorbed into a different identity through any manual
  or legacy merge entry point.

### Improved

- Added auditable, source-record terminal identity outcomes; authoritative
  merge decisions, cross-store representations, unsafe redirects, and legacy
  maintenance findings are now distinguished in diagnostics.
- Added compact entity provenance across automatic and manual merges, retaining
  source records, recent evidence, representative ranges, and bounded history.
- Strengthened scene participant repair, profile relationship-label validation,
  canonical relationship validation, and direct-versus-inherited arc
  provenance.
- Updated protected prompts to require canonical roster names, prohibit
  relative/surname-based identity merging, retain clearly participating scene
  members, and require concrete open arc threads.
- Clarified Entity Registry controls with authoritative-identity locks and
  guidance to merge a candidate into its card/persona source instead.

### Tests

- Added regression coverage for the Aaron Holland/Taylor Covington family
  scenario, collective/self relationship rejection, merge directionality,
  manual merge provenance, authoritative-identity controls, and source-record
  identity terminal accounting.
- The full unit suite passes: 227 tests.

## [0.8.19] - 2026-07-23

### Fixed

- Fixed final Relationship History integrity reconciliation by importing its
  canonical pair-key helper from the authoritative Relationship History module.
  Per-record integrity failures now produce bounded diagnostics and leave other
  safe records available for reconciliation.
- Fixed live persona capture for imported chats and group chats. Memorize Chat
  now reads SillyTavern's selected persona registry (`user_avatar` and
  `power_user.personas`) before considering chat-header values, rejects
  placeholders such as `unused`, and derives a deterministic namespaced
  persona identity only when no runtime key is available.
- Added explicit final-reconciliation attempt, completion, rollback, failure
  stage, error class, and safe error-message diagnostics. A missing persona
  name or stable identity key now degrades quality rather than reporting clean.

### Tests

- Added coverage for selected-persona capture over placeholder imported
  headers, placeholder-only rejection, final reconciliation status telemetry,
  stable persona-ID quality checks, and Relationship History audit isolation.

## [0.8.18] - 2026-07-23

### Fixed

- Captured the active SillyTavern persona once at the beginning of Memorize
  Chat and carried that immutable persona identity through extraction,
  reconciliation, diagnostics, and final persistence. Persona aliases now use
  stable persona IDs rather than synthetic character-card IDs.
- Reconciled deterministic persona case, short-name, and historical aliases
  across entity registries, Relationship History, Perspectives & Secrets,
  profiles, State Ledger, scenes, and arcs. Ambiguous short names remain in
  review instead of being merged unsafely.
- Rebuilt Relationship History pair keys only after identity redirects exist,
  merging duplicate directional records while retaining manual edits,
  approvals, timestamps, descriptors, provenance, and migration metadata.
- Removed deterministic generated parenthetical identity decorations when the
  base entity is unambiguous, while preserving literal source names and
  explicitly user-locked entries.
- Corrected final-integrity duplicate detection, review-item deduplication,
  stale-reference auditing, and quality-status evaluation so diagnostics no
  longer report a clean result when a required identity invariant failed.
- Added full persona-aware canonical links and immediate redirect repair to
  Perspectives & Secrets and State Ledger records.
- Prevented speculative or implied claims from being persisted as epistemic
  `[knows]` facts; uncertain claims remain distinct from explicit knowledge.

### Improved

- Expanded arc, profile, session-repair, identity, integrity, and sanitized
  provider diagnostics with terminal outcomes that reconcile against each
  logical request or candidate.
- Strengthened protected Session, Scene, Arc, Profile, and Perspectives &
  Secrets defaults around canonical structured identities, citations,
  explicit relationship facts, and anti-speculation rules.
- Normalized Profile relationship terminology against higher-confidence
  approved evidence, retained valid fields when another field is invalid, and
  reported field-level validation outcomes.
- Compacted Relationship History provenance into bounded representative ranges
  while preserving exact latest/manual evidence and audit-only history.
- Made final canonical reconciliation cooperative for large chats: record
  rewrites, cross-store merges, structured-store reconciliation, and integrity
  audits now process in bounded batches and yield safely without committing
  partial state.
- Eliminated a quadratic entity-observation deduplication scan, reduced
  repeated live-context reads during reconciliation, and added developer-only
  timing for reconciliation and larger registry/scene renders.
- Rendered entity, scene, and arc lists off-DOM before one attachment to avoid
  unnecessary repeated layout work in the Extensions panel.

### Tests

- Added and updated coverage for live persona snapshots, stable persona
  identity links, alias ambiguity, canonical pair rebuilding, review and
  identity diagnostics, session repair accounting, arc request telemetry,
  profile validation, provenance compaction, and final reconciliation safety.
- The complete suite currently passes: 223 automated tests and 48 regression
  harness assertions.

## [0.8.17] - 2026-07-22

### Fixed

- Prevented final story-arc extraction from sending an entire long chat in one
  request. The extractor now keeps a conservative, provider-safe recent window
  and reports its input budget, included messages, omitted messages, and any
  single-message truncation.
- Made scene deduplication resilient to embedding outages and malformed legacy
  summaries by safely falling back to deterministic text similarity.
- Isolated presentation-only prompt injection, panel refresh, unified-memory,
  and token-display work from durable catch-up processing, so a UI or optional
  embedding failure cannot roll back a multi-hour extraction run.
- Preserved a session-local diagnostics export after a final chat-save failure,
  even when transactional rollback removes the persisted diagnostics metadata.

### Improved

- Final canonical reconciliation now rolls back only its own partial edits on
  failure while preserving earlier validated tier data and recording a degraded
  quality result.
- AI scene-break detection provider failures now remain non-fatal, are bounded
  in diagnostic output, and explicitly report that heuristic detection
  continued.
- Partial-run status messages now identify late-stage failures directly rather
  than implying that zero failed chunks means no failure occurred.
- Diagnostics exports now include detailed errors, bounded warnings, final
  persistence errors, initial arc-extraction context telemetry, and sanitized
  provider-request metadata.

### Tests

- Added regression coverage for context-bounded arc extraction, late-stage
  failure isolation, retained diagnostics, warning caps, and scene fallback
  behavior.
- The complete test command passes: 219 automated tests and 48 regression
  harness assertions.

## [0.8.16] - 2026-07-22

### Fixed

- Completed active-persona identity reconciliation at every matching boundary.
  Deterministic current, case-variant, short-name, and historical-persona
  aliases now resolve to the stable persona identity without creating a fake
  character-card ID.
- Rebuilt Relationship History only after canonical identity redirects are
  available. Duplicate directional pairs now merge their descriptors, approval
  state, manual edits, normalized evidence, and historical display labels.
- Prevented scene narrative text from becoming independent durable
  relationship evidence, so an unsupported scene label cannot overwrite an
  established relationship fact.
- Added stable canonical identity links to Perspectives & Secrets subjects and
  targets, including immediate merge repair and final stale-reference audits.
- Hardened State Ledger reconciliation so canonical labels and stable identity
  links remain synchronized and idempotent after a rename or merge.

### Improved

- Added terminal reconciliation outcomes for identity candidates, exhaustive
  session-candidate disposition accounting, malformed-output diagnostics, and
  separated initial arc-extraction request diagnostics from resolved-arc work.
- Preserved historical persona names in scene prose and structured provenance
  while retaining the current canonical identity for graph links.
- Bound broad Relationship History provenance into compact representative
  evidence while retaining latest updates and manual-edit audit data.
- Expanded privacy-safe provider diagnostics and protected extraction prompts
  for canonical roster use, source citations, structured scene participants,
  and future-facing arcs.

### Migration and integrity

- Flattened deterministic historical-persona alias chains directly onto the
  active persona identity without rewriting archived narrative prose.
- Rebuilt existing Relationship History keys after redirects, preserving
  descriptor removals, timestamps, approval/review state, manual changes,
  source ranges, and migration metadata instead of selecting one duplicate.
- Added final pre-commit integrity scans for stale entity references in
  long-term, session, card-local, scene, arc, State Ledger, and Perspectives
  & Secrets storage. Safe deterministic repairs occur before commit; uncertain
  records remain available for review.

### Diagnostics and failure behavior

- Provider HTTP 400 failures are now non-retryable, task-scoped failures with
  sanitized request metadata; they do not masquerade as transient retry work.
- Initial arc extraction now reports whether it was attempted, returned none,
  produced malformed output, failed at the provider, or yielded candidates
  later rejected as completed events, background facts, relationship states,
  scene details, or malformed threads.
- Session extraction accounts for parsed records through explicit terminal
  dispositions, including same-pass/existing duplicates and malformed provider
  output, so quality totals cannot silently omit candidates.

### Tests

- Added regression coverage for historical persona short names, competing
  short-name ambiguity, relationship-pair rebuilding, State Ledger idempotence,
  malformed session output, arc candidate rejection, and stable epistemic
  identity links.
- The complete test command passes: 217 automated tests and 48 regression
  harness assertions.

## [0.8.15] - 2026-07-21

### Fixed

- Restored active-persona inclusion throughout canonical roster construction
  and final reconciliation, so deterministic short-name and historical-persona
  aliases resolve to one durable identity.
- Reconciled canonical entities across persistent, session, and card-local
  stores, redirecting memory, scene/arc participant, epistemic, State Ledger,
  profile, and relationship references without requiring Fresh Start.
- Canonicalized duplicate Relationship History pairs only after both sides have
  stable identities, preserving the combined evidence and directional history.
- Hardened session provenance repair: source indices remain mandatory, support
  all accepted source-field forms, and are reflected in tier-quality reporting.
- Prevented completed events and unsupported participants from entering active
  story arcs; generated parenthetical identity labels are cleaned before
  durable storage.
- Strengthened profile relationship validation with the hierarchy of explicit
  card/persona facts, approved history, and grounded recent evidence. Conflicts
  retain the prior approved relationship matrix when available.
- Dropped speculative current-state wording, including "implied" claims.
- Kept unsupported, ambiguous, rejected, and manually approved records
  reviewable rather than discarding them during canonical repair.

### Improved

- Added complete traceable terminal diagnostics for every classified resolved
  arc, clearer degradation reporting, final reconciliation totals, and
  historical participant display-name references.
- Enforced final catch-up ordering so reconciliation completes before the
  staged transaction commits.
- Preserved former persona names as historical display metadata while using the
  stable current persona identity for graph links, retrieval, and storage.
- Protected composed Session, Arc, and Profile prompts against scoped preset
  overrides that could remove mandatory source, open-thread, roster, format,
  relationship-status, or anti-speculation rules.

### Tests

- Expanded the v0.8.14 regression fixture to cover alternate citation syntax,
  bidirectional relationship canonicalization, historical persona identity
  references, diagnostics, and staged-save ordering.
- Added coverage for persona aliases, card-local merges, relationship-pair
  merging, session citation repair, arc pipeline terminal outcomes, grounded
  participants, synthetic identities, profile conflict preservation, and
  quality degradation.
- The complete test command passes: 211 automated tests and 48 regression
  harness assertions.

## [0.8.14] - 2026-07-21

### Added

- Prompt Studio now includes **Inspect Live Prompt**, a read-only diagnostic
  view of the effective prompt assembled from the current chat, stored
  memories, active roster, selected character, and scoped prompt preset.
- Added named diagnostic fixture families for leakage/hallucination, entity
  relevance, character-policy isolation, provenance, provider/save failures,
  and search behavior.
- Added deterministic arc-resolution classification before a story arc can be
  removed or summarized, including explicit resolved, still-open, abandoned,
  superseded, and insufficient-evidence outcomes.
- Added broader final reconciliation across card-local entity stores,
  Relationship History, State Ledger, profiles, epistemic records, scenes,
  arcs, and review-queue decisions.

### Fixed

- Prevented generated arc summaries from entering the resolved history when
  evidence indicates the underlying arc remains open or is otherwise not
  eligible for resolution.
- Preserved approved profile fields when a newly generated profile field is
  stale, unsupported, or conflicts with later evidence; strengthened local
  model parsing for wrapped, partial, and Markdown-formatted output.
- Canonicalized persona aliases, synthetic parenthetical identity labels, and
  duplicate relationship pairs without promoting unsupported name variants.
- Reconciled duplicate relationship history records by retaining their merged
  evidence and latest applicable state rather than silently discarding one.

### Improved

- Strengthened protected prompts for scenes, arcs, profiles, relationships,
  epistemic knowledge, and State Ledger extraction with canonical roster
  context and stricter grounding requirements.
- Expanded catch-up diagnostics with arc-resolution totals, profile rejection
  counts, and final-reconciliation outcomes.
- Improved identity-review metadata so repeated decisions are deduplicated
  while retaining their linked source evidence.

### Tests

- Added fixture-backed checks for the diagnostic contracts and included them
  in the standard unit-test command.
- Added regression coverage for arc-resolution gates, profile preservation,
  canonical identity reconciliation, relationship-pair merging, parser
  recovery, and the live prompt inspector.

## [0.8.13] - 2026-07-20

### Fixed

- Resolved arc summaries are now treated as high-risk derived records. New and
  legacy summaries stay quarantined until deterministic and semantic checks,
  or explicit user approval, establish that they are safe to use.
- Prevented unverified, ambiguous, and rejected arc summaries from triggering
  canon regeneration or being counted as canon source material.
- Added a formatting-only recovery attempt for otherwise usable profile output
  from local models, while preserving the previous approved profile if repair
  still fails.

### Improved

- Added strict evidence-only arc-summary prompting, deterministic checks for
  invented names and high-risk unsupported claims, plus a one-label semantic
  verifier.
- Added an in-panel resolved-summary review queue with source-message links,
  approve/reject controls, and Save & Reverify for edited summaries.
- Legacy arc summaries now receive stable IDs and are persistently migrated to
  their quarantined state when a chat is loaded.
- Canonical reconciliation now safely rewrites only deterministic card/persona
  aliases across new and existing long-term/session memories, scenes, arcs,
  and profiles. Collective labels are rejected as entity candidates.
- Export Diagnostics now records derived-summary verification totals.

### Tests

- Added coverage for arc-summary validation, verifier gating, review workflow,
  legacy migration, controlled canonical rewriting, profile recovery, and
  collective-entity filtering.

## [0.8.12] - 2026-07-20

### Fixed

- Made Profile generation tolerant of common local-model structured-output
  variations: Markdown/plain labelled sections, XML-like tags with spaces or
  hyphens, and an unclosed final section. Output still requires an explicit
  recognized profile label, so conversational prose cannot overwrite an
  approved profile.

### Tests

- Added profile parser coverage for labelled Markdown sections and unclosed
  recognizable tags.

## [0.8.11] - 2026-07-20

### Fixed

- Replaced loose extraction modifier handling with a keyed parser. Source
  metadata such as `sources=0`, `source_indices`, scores, numeric ranges, and
  bare numbers can no longer leak into entity names.
- Added safe, idempotent cleanup for existing parser-debris entities in
  long-term, session, and chat-local registries. Linked memory references and
  invalid identity-review candidates are scrubbed, while legitimate names such
  as `Unit 01` and `District 9` are retained.
- Corrected manual scene creation and re-summarization to store the summary
  text from structured scene output rather than the result object itself.
- Prevented contradictory card-like identities from silently becoming
  card-ID-backed Relationship History, State Ledger, profile, or epistemic
  records. Unknown grounded NPCs remain supported as name-backed records.

### Improved

- Canonicalized structured scene and arc participants against the active
  character-card roster and persona. Ambiguous or contradictory references are
  excluded from durable participant links and routed to identity review.
- Added a conservative citation-support gate for long-term and session
  memories. A claim is quarantined only when readable cited messages share no
  meaningful terms with it; this complements, rather than replaces, source
  index validation.
- Identity Review now includes scene and arc participant conflicts, suggested
  canonical identities, and evidence-record counts.
- Legacy scene and arc participant data is sanitized at the storage boundary
  before injection. Parser-debris cleanup results are retained in chat metadata
  and included in Export Diagnostics.

### Tests

- Added parser, canonical-identity, semantic-grounding, scene archive, review
  workflow, and diagnostics regression coverage.
- Full automated suite passes: 154 checks plus 48 replay-harness assertions.

## [0.8.10] - 2026-07-20

### Fixed

- Catch-up profile generation now treats malformed provider output as a
  run-level failure. The profile is still safely rejected and existing approved
  profile data is preserved, but Memorize Chat increments its error total
  rather than appearing completely clean when its scene pass succeeds.
- Standardized Smart Memory Enhanced-owned browser-console prefixes as
  `[Smart Memory Enhanced]`, making its messages distinguishable from the
  original Smart Memory extension when both are installed.

### Notes

- Browser DevTools entries such as `Forced reflow` and long `setTimeout` or
  `setInterval` handler warnings are performance diagnostics. They are not
  Smart Memory Enhanced extraction or persistence failures unless accompanied
  by an extension error message or a failed run status.
- Profile generation requires the configured model to return the structured
  `[CHARACTER STATE]`, `[WORLD STATE]`, and `[RELATIONSHIP MATRIX]` sections.
  A conversational preamble, altered headings, or a response truncated by the
  generation limit will be rejected instead of being stored as a profile.

### Tests

- Added coverage that malformed profile output reaches the catch-up error path
  and that the extension no longer emits the ambiguous `[SmartMemory]` prefix.

## [0.8.9] - 2026-07-19

### Fixed

- Corrected staged save detection for Fresh Start and other cleanup actions
  when SillyTavern supplies a new context wrapper for the same active chat.
  Intermediate cleanup saves now remain staged instead of timing out in the
  conditional chat-save queue.
- Completed coexistence isolation with original Smart Memory: Enhanced slash
  commands now use `/sme-*`, and its global tooltip and read-only UI hooks have
  unique names.

### Compatibility

- Use `/sme-check`, `/sme-summarize`, `/sme-extract`, `/sme-recap`, and
  `/sme-search` for Smart Memory Enhanced. Original Smart Memory keeps the
  `/sm-*` commands.

### Tests

- Added coverage for wrapper-safe transaction matching and independent slash
  command/global UI names.

## [0.8.8] - 2026-07-19

### Fixed

- Prevented recap activity tracking from trying to save chat metadata during
  page startup before SillyTavern has selected a chat file.
- Moved every Smart Memory Enhanced macro into its own
  `{{smartmemory-enhanced-*}}` namespace, so it can run alongside original
  Smart Memory without overwriting its macro registrations.

### Compatibility

- Character cards and instruct templates using Enhanced's former
  `{{smartmemory-*}}` macros must use the new `{{smartmemory-enhanced-*}}`
  equivalents. Original Smart Memory keeps the former macro names.

### Tests

- Added regression coverage for startup save suppression and independent macro
  registration.

## [0.8.7] - 2026-07-19

### Fixed

- Fresh Start, Forget This Chat, and Clear Session Memories now stage their
  complete cleanup and issue one retried final chat save, rather than queuing
  several overlapping saves that could time out partway through.
- If that final save still fails, the cleanup rolls back in memory and the
  extension clearly reports that nothing was cleared.

### Tests

- Added regression coverage for the staged cleanup paths and their visible
  persistence-failure reporting.

## [0.8.6] - 2026-07-19

### Fixed

- Extended the staged transaction through scene detection and every final
  catch-up tier. This prevents those final operations from bypassing chunk
  staging and issuing repeated direct chat saves.
- Final persistence failures now retry, roll back staged final metadata, count
  toward the Memorize Chat error total, and mark the run partial instead of
  silently appearing successful.

### Tests

- Added an audit regression that covers all ten catch-up metadata writers and
  fails if any of them bypasses the staged-save helper.

## [0.8.5] - 2026-07-19

### Fixed

- Completed staged persistence for Memorize Chat. Perspectives & Secrets, scene
  history, profiles, chat-local canon, and short-term compaction now join the
  catch-up transaction instead of issuing additional direct chat saves. This
  prevents the repeated `Timeout waiting for chat to save` failures observed
  during long runs.

### Tests

- Extended staged-persistence coverage across every catch-up metadata tier.

## [0.8.4] - 2026-07-19

### Fixed

- Fixed repeated `Timeout waiting for chat to save` failures during Memorize
  Chat for Chat-Local Only characters. Chat-local memory and Entity Registry
  writes now participate in the staged catch-up transaction and are committed
  once at the end of the run.

### Tests

- Extended persistence regression coverage to ensure chat-local memory and
  entity writes use the staged metadata-save path.

## [0.8.3] - 2026-07-19

### Fixed

- Fixed Memorize Chat catch-up scene processing after the structured scene
  response format was introduced. Duplicate detection now receives summary text
  rather than a result object, while saved scene records retain their structured
  character participants.

### Tests

- Added regression coverage for catch-up duplicate detection and participant
  preservation with structured scene results.

## [0.8.2] - 2026-07-19

### Fixed

- Fixed a `ReferenceError` that could stop Memorize Chat long-term extraction
  after relationship processing. Relationship History is now kept in scope for
  the later independent-evidence Entity Registry promotion pass.

### Tests

- Added regression coverage ensuring relationship history remains available to
  the promotion pass.

## [0.8.1] - 2026-07-19

### Fixed

- Relationship History now validates participants against known Entity Registry
  types, rejecting established places, objects, factions, and concepts while
  still allowing grounded new NPCs.

### Added

- Scene summaries can return a structured `[SCENE]` and `[CHARACTERS]` response,
  preserving explicit participant names for safe Entity Registry promotion.
- Story-arc extraction supports `[arc:characters=Name One,Name Two]` so new
  arc records can retain structured participant context.

### Tests

- Added targeted parser coverage for the structured scene and story-arc
  participant formats, including legacy untagged scene-summary compatibility.

## [0.8.0] - 2026-07-19

### Data integrity and provenance

- Centralized primary-memory provenance preparation so chunk-relative source
  claims are translated, normalized, and validated before candidate
  verification or persistence.
- Prevented stale missing-source validation errors from surviving after valid
  citations are attached, with regression coverage for the invariant.
- Flattened consolidation ancestry into source evidence when temporary
  candidates are removed, preventing dangling parent-memory IDs and cycles.

### Identity and entity safety

- Made active personas stable, roster-scoped canonical identities and applied
  the shared canonical resolver automatically during extraction and
  consolidation.
- Promotes approved named participants from Perspectives & Secrets and
  Relationship History, allowing grounded new NPCs to enter the Entity Registry
  even when primary memory extraction does not retain the scene.

### Grounded secondary tiers

- Hardened Relationship History with strict descriptor tokens, character-only
  participant checks, cumulative evidence ranges, and separate last-update
  citations.
- Validates Relationship History participants against their known Entity
  Registry types. Established places, objects, factions, and concepts are
  rejected as relationship participants, while grounded previously unknown NPCs
  remain eligible for promotion.
- Reduced Perspectives & Secrets noise by suppressing routine witnessed
  actions, capping repeated types, and prioritizing secrecy, suspicions,
  false beliefs, and meaningful ignorance.
- Resolved arc summaries now inherit original arc, scene, memory, and
  resolution-window provenance before validation.
- Added structured participant contracts for secondary narrative tiers: scene
  summaries use `[SCENE]` and `[CHARACTERS]` sections, and new story arcs may
  use `[arc:characters=Name One,Name Two]`. Explicit names are retained with
  the generated record and safely passed through canonical Entity Registry
  resolution rather than inferred from free-form prose.
- Profiles preserve the prior valid profile when new output is empty,
  placeholder-only, or fails grounding validation; saved profiles retain their
  evidence IDs.

### Factual short-term memory and verification

- Removed speculative “User's Direction” and “Next Beat” sections from
  short-term compaction. Summaries now retain factual history only.
- Added integration coverage for this integrity round. The complete suite
  passes 137 unit/integration tests and 48 regression-harness assertions.

## Smart Memory Enhanced fork history

Smart Memory Enhanced is an independent fork of Smart Memory. The versioned
entries below document changes made by this fork beginning with v0.1.0. The
original Smart Memory history is preserved after the v0.1.0 entry for reference;
it is not a list of features added by this fork.

### Fork-wide additions and improvements

#### Independent installation and branding

- Renamed the extension, settings panel, manifest metadata, README, and all
  user-facing controls to **Smart Memory Enhanced**.
- Isolated settings, prompt slots, chat metadata, and DOM identifiers under the
  Enhanced namespace. Smart Memory and Smart Memory Enhanced can therefore be
  installed in the same SillyTavern instance and retain separate data.
- Stopped copying settings from the original extension after the initial
  compatibility transition, making Enhanced fully self-contained.

#### Reliable Memorize Chat runs

- Added a running error total to Memorize Chat: no extra indicator when there
  are no errors, yellow after 1–10 errors, and red after 11 or more. The count
  resets after Forget This Chat and Fresh Start.
- Added provider request queuing, configurable concurrency and spacing,
  exponential backoff, Retry-After handling, and retry reporting. Only
  transient failures such as rate limits, gateway errors, timeouts, and network
  interruptions are retried; malformed requests are surfaced without retrying.
- Made catch-up completion truthful: runs now report completed, partial,
  failed, or cancelled rather than appearing successful after silently failed
  work.
- Made persistence transactional for catch-up chunks. Extraction, parsing,
  validation, staging, chat save, and commit are treated as one unit; failed
  saves are retried where appropriate and failed commits roll in-memory state
  back rather than marking unpersisted data successful.

#### Grounded, reviewable memories

- Added source-message provenance and validation status to newly extracted
  long-term and session memories.
- Quarantines missing, malformed, and out-of-window citations from injection,
  consolidation, entity creation, and graph linking until a user explicitly
  approves them.
- Added grounding review notices, an inline queue, and a full review dialog
  with source links, validation details, editing, save, approve, reject, and
  delete actions.
- Reworked narrow drawer cards into concise previews with a readable modal for
  detailed review. Modal actions advance through queued items and no longer
  close the surrounding Extensions panel.

#### Context-aware generation and token display

- Normalizes Connection Profile chat messages for strict local templates by
  merging adjacent same-role messages and ensuring a valid opening user turn.
- Uses configured Connection Profile context limits and incrementally compacts
  oversized chats instead of sending an unbounded first request.
- Corrected Token Usage to read SillyTavern's active context size. It now has
  two distinct visualizations: a full-width tier mix and a separate context
  consumption bar with the exact token count.
- Improved trim feedback and fixed the tier-mix marker so it accurately
  identifies trimmed content.

#### Entity, identity, and graph safeguards

- Added canonical character-card rosters, active group-member filtering, and
  active-persona matching. Identity resolution safely handles exact names,
  approved aliases, unique first names, unresolved NPCs, and ambiguous or
  unsupported surname variants.
- Canonicalized Relationship History, Character & World Profiles, Perspectives
  & Secrets, and State Ledger data before storage. New Relationship and State
  Ledger character records use stable card-ID-backed keys while retaining human
  readable labels.
- Added an identity review queue for ambiguous and rejected candidates,
  reconciliation reports showing matches/merges/skips, duplicate-merge
  reference updates, and safe entity rename support that preserves old names as
  aliases.
- Kept existing data safe through non-destructive reconciliation and reference
  migration across long-term memories, session memories, profiles, epistemic
  records, relationships, and State Ledger cards.

#### Character memory policies

- Added per-character-card policies: **Full**, **Chat-Local Only**,
  **Read-Only**, and **Disabled**.
- Chat-Local Only keeps character-specific memories, relationships, canon,
  profiles, perspectives, and entity registries inside the current chat.
- Read-Only prevents card-scoped writes while preserving existing injection;
  Disabled prevents both card-scoped injection and creation.
- Added a group-chat character selector for viewing and configuring the active
  member's policy, with dynamic explanatory text.

#### Prompt Studio and preset profiles

- Added Prompt Studio for inspecting the protected built-in prompt reference
  and configuring scoped memory-task instructions without allowing users to
  break required runtime context or parser contracts.
- Added built-in Default, Precise, Concise, and Detailed prompt profiles, plus
  custom named Prompt Presets with save as, update, rename, restore, delete,
  import, and export actions. The protected Default profile cannot be deleted.
- Redesigned presets as portable, complete task profiles rather than a single
  instruction field. Profiles can be assigned at Global, Character, and This
  Chat scopes with inheritance.
- Clarified the assignment interface with labeled rows, the order Global →
  This Chat → Character, and the current selected character name.

#### Interface polish and regression coverage

- Improved review and reconciliation dialog readability, title casing, button
  labels, event isolation, and mobile-safe behavior.
- Added theme-neutral icons to Entity Registry, Continuity Checker, Prompt
  Studio, Configuration, and Developer headers for quick visual recognition.
- Expanded automated coverage across parsing, grounding, provider retry policy,
  staged persistence rollback, entity reconciliation and rename safeguards,
  review workflows, card policies, prompt profiles, and UI contracts. The test
  suite also retains extraction regression fixtures.
- Added focused parser cases for structured scene sections and structured
  arc-participant syntax, including duplicate removal, invalid-name filtering,
  and compatibility with legacy untagged scene summaries. The complete suite
  passes 140 unit/integration tests and 48 regression-harness assertions.

## [0.7.2] - 2026-07-18

### Fixed

- Fresh Start now clears stale injected Relationship History, Perspectives &
  Secrets, and Canon prompt slots before refreshing Token Usage. The Memory
  tier mix and context token total immediately reflect the cleared state.

### Tests

- Added regression coverage for refreshing cleared personal prompt slots before
  updating token usage.

## [0.7.1] - 2026-07-18

### Fixed

- **Forget This Chat** now removes every Chat-Local Only store for the chat,
  including local long-term memories, relationships, Perspectives & Secrets,
  entity registries, and canon for all group members.
- **Fresh Start** now removes the selected character's Chat-Local Only data as
  part of its reset.
- Moved newly saved chat-local canon data to the normal Smart Memory Enhanced
  chat-metadata container, while retaining a read-and-clear fallback for data
  written to the prior location.

### Tests

- Added regression coverage for complete Chat-Local Only cleanup.

## [0.7.0] - 2026-07-18

### Added

- Separate scene archive retention from the smaller scene-injection window.
  Archives retain up to their configured cap while only recent, budget-fitting
  scenes are injected.
- Scene provenance: stable IDs, original source-message ranges, detection
  method, validation state, source jump, edit, delete, and re-summarize
  controls.
- Catch-up scene audit reporting for detected candidates, generated summaries,
  duplicate rejections, failures, archived scenes, and injected scenes.
- Shared record validation for secondary generated tiers, including source
  normalization, ancestry checking, grounding status, validation status, and
  review issues.
- Exportable, privacy-conscious Memorize Chat diagnostics with chunk ranges,
  retries, persistence failures, tier failures, scene results, and identity
  reconciliation outcomes. Chat text and raw provider responses are excluded.
- A no-write **Preview Memorize Chat** dry run. It calls the configured model
  for long-term, session, and story-arc extraction, validates the candidates,
  and exposes a temporary report through Export Diagnostics without saving
  memories, entities, settings, or chat metadata.

### Changed

- Catch-up automatically performs safe canonical-entity reconciliation after
  extraction and includes match, merge, review, and unmatched counts in its
  diagnostics.
- Newly generated scenes, arcs, resolved arc summaries, profiles, epistemic
  entries, Relationship History updates, and State Ledger updates carry the
  shared grounding contract where source evidence is available.
- Prompt injection excludes newly ungrounded secondary records. Canon generation
  uses only approved arc summaries and grounded memory evidence; profiles use
  approved memory evidence.
- Legacy records remain readable for compatibility, while newly generated
  source-less records are marked for review instead of silently becoming prompt
  evidence.

### Fixed

- Scene archive saves now stage and roll back in-memory changes when metadata
  persistence fails.
- Scene retention no longer mistakes the injected-scene count for the archive
  storage limit.
- Filtered catch-up windows preserve original chat indices for scene, arc,
  epistemic, relationship, and State Ledger provenance.

### Tests

- Expanded the automated suite to 126 checks, covering scene archive retention
  and provenance, shared cross-tier grounding, operational diagnostics,
  no-write primary-tier dry runs, and story-arc dry-run analysis, in addition
  to the established extraction regression harness.

## [0.6.7] - 2026-07-17

### Changed

- Clarify Prompt Studio preset assignments with labeled rows, Global → This Chat → Character ordering, and the active character name.
- Add theme-neutral icons to Entity Registry, Continuity Checker, Prompt Studio, Configuration, and Developer section headers.

## [0.6.6] - 2026-07-17

### Added

- Expanded automated regression coverage for grounding validation, provider retry policy, staged persistence rollback, entity reconciliation and rename safeguards, review dialogs, and per-character memory policies.

## [0.6.5] - 2026-07-17

### Changed

- Redesign Prompt Presets as portable profiles containing every memory task, separately from Global, Character, and This Chat preset assignments with inheritance.

## [0.6.4] - 2026-07-17

### Added

- Standard Prompt Preset toolbar with save as, update, rename, restore, delete, individual import, and individual export actions.

### Fixed

- Refresh the Character Memory Policy description immediately when its dropdown changes.

## [0.6.3] - 2026-07-16

### Changed

- Make Default (built-in) a first-class, non-deletable Prompt Studio template that restores the original prompt behavior at the selected scope.
- Clarify Prompt Studio's visible default prompt, customizable guidance, and protected runtime/parser responsibilities.

## [0.6.2] - 2026-07-16

### Added

- Prompt Studio with Global, Character card, and This chat scoped instruction overrides; Precise, Concise, and Detailed presets; preview, reset, and JSON import/export controls.
- Custom named Prompt Studio presets that can be saved, reused, deleted, and included in JSON exports/imports.

### Changed

- Memory-generation workflows retain their required source context and parser/output contracts when Prompt Studio instructions are applied.

## [0.6.1] - 2026-07-16

### Changed

- Move the group-chat Character selector above Character Memory Policy, directly below the chat reset controls.
- Show the selector only in group chats, preventing a previous group selection from appearing in solo chats.

## [0.6.0] - 2026-07-16

### Added

- Per-character-card memory policies: Full, Chat-Local Only, Read-Only, and Disabled.

### Changed

- Chat-Local Only stores card-scoped memories, relationships, canon, perspectives, profiles, and entity registries in the current chat without copying reusable-card history.
- Read-Only and Disabled policies now protect card-scoped writes and manual controls; Disabled also suppresses card-scoped injection.

## [0.5.5] - 2026-07-16

### Fixed

- Keep the canonical-reconciliation results dialog from closing the Extensions panel.
- Replace the tier-mix trimmed-content bottom stripe with a clearer red outline.

## [0.5.4] - 2026-07-16

### Fixed

- Isolate pointer, mouse, and click events for both review dialogs so their actions do not close the Extensions panel.

### Changed

- Polish and title-case the Entity Registry reconciliation and grounding-review queue buttons.

## [0.5.3] - 2026-07-16

### Fixed

- Keep the Extensions panel open when identity-review dialog buttons, Escape, or Close are used.

## [0.5.2] - 2026-07-16

### Fixed

- Include the active user persona in canonical participant matching, including group chats.
- Make the Entity Registry reconciliation-results dialog opaque and readable in SillyTavern's theme.

## [0.5.1] - 2026-07-16

### Added

- Entity Registry reconciliation results dialog, detailing matched, merged, ambiguous, and unmatched entries.
- Safe Entity Registry rename action with duplicate protection and reference updates.

## [0.5.0] - 2026-07-16

### Added

- Phase 2 canonical-identity safeguards: active group-chat roster filtering, explicit identity-review decisions, and Phase 2 integration coverage.
- Stable card-ID-backed keys for new Relationship History and State Ledger character records, with readable labels retained for the UI and prompt injection.

### Changed

- Duplicate entity merges now redirect references across long-term and session memories, Relationship History, Profiles, Perspectives & Secrets, and State Ledger cards.
- Smart Memory Enhanced no longer copies settings from the original Smart Memory extension; both extensions are fully independent.

## [0.4.0] - 2026-07-16

### Added

- Canonical character-card roster and deterministic cross-tier entity resolution.
- Safe canonical reconciliation for legacy State Ledger name variants.

### Fixed

- Prevent unsupported surname variants from becoming entity aliases, relationship pairs, profile entries, epistemic subjects, or State Ledger keys.

## [0.3.10] - 2026-07-15

### Changed

- Reordered Token Usage so the context-usage bar sits beside its token count beneath the tier-mix bar.

## [0.3.9] - 2026-07-15

### Changed

- Split Token Usage into an absolute context-usage bar and a separate full-width tier-mix bar.

## [0.3.8] - 2026-07-15

### Fixed

- Long-term and session extraction examples now include required source indices, so models are not taught an output format that fails grounding validation.

## [0.3.7] - 2026-07-15

### Fixed

- Review modal interactions no longer bubble into and close the Extensions drawer.
- Approve and Reject advance to the next review item, retaining the modal review workflow.
- Review modal now has an opaque background and scope-specific titles.

## [0.3.6] - 2026-07-15

### Changed

- Memory rows now use a one-line, clickable preview in the narrow Extensions drawer.
- Added a wide memory review modal with full-text editing, validation details, source-message links, review navigation, and save/approve/reject/delete actions.

## [0.3.5] - 2026-07-15

### Fixed

- Token Usage bar segments now use their actual share of the full context window, leaving unused context visibly empty.

## [0.3.4] - 2026-07-15

### Fixed

- Token Usage now reads SillyTavern's active Context Size setting rather than a stale API context default.

## [0.3.3] - 2026-07-15

### Added

- Grounding-validation reasons and an inline review queue for long-term and session memories.
- Approve/reject controls for memories whose source claims are missing or invalid; rejected records remain quarantined and approved records can propagate deliberately.

### Fixed

- Source claims that refer outside the current extraction chunk are now quarantined instead of being partially accepted.

## [0.3.2] - 2026-07-15

### Added

- Per-connection-profile context-size setting for context-aware memory requests.

### Fixed

- First-time connection-profile compaction now summarizes oversized chats incrementally instead of sending the entire chat in one request.

## [0.3.1] - 2026-07-15

### Fixed

- Normalize connection-profile chat messages before sending them to the model: merge adjacent same-role turns and ensure an opening user turn for strict chat templates such as Mistral Nemo.

## [0.3.0] - 2026-07-15

### Added

- Source-index provenance (`grounding_status`, source message indices, and parent-memory IDs) for newly extracted long-term and session memories.

### Changed

- Replaced concrete extraction and consolidation examples with abstract placeholders and explicit anti-copy grounding rules.

### Fixed

- Ungrounded memories are quarantined from prompt injection, consolidation, entity creation, and graph linking.
- State Ledger extraction is conservatively disabled by default until its output can be source-validated.

## [0.2.5] - 2026-07-15

### Fixed

- Stage session, arc, and state-ledger metadata during each Memorize Chat chunk, then commit it as one explicit chat save.
- Retry failed group-chat persistence and roll back the chunk's in-memory metadata and extension state if all save attempts fail.

## [0.2.4] - 2026-07-15

### Added

- Centralized provider request queue with configurable concurrency, inter-request delay, retries, exponential backoff, and Retry-After support.
- Advanced provider reliability controls for hosted and local memory providers.

### Fixed

- Memorize Chat now reports completed, partial, failed, or cancelled status based on chunk and save outcomes instead of reporting clean completion after errors.
- Retry transient provider and metadata-save failures, including rate limits, gateway failures, connection resets, timeouts, and HTML gateway responses.

## [0.2.3] - 2026-07-15

### Changed

- Added PrimeEagle's fork attribution before the preserved original README and author credit.

### Fixed

- Reset the Memorize Chat error indicator after Forget This Chat or Fresh Start completes.

## [0.2.2] - 2026-07-15

### Changed

- Updated all user-facing Smart Memory Enhanced panel and settings labels.

### Fixed

- Use explicit yellow for 1–10 Memorize Chat errors and red only at 11 or more, independent of the active SillyTavern theme.

## [0.2.1] - 2026-07-15

### Fixed

- Load Smart Memory Enhanced's own settings template instead of the original Smart Memory template when both extensions are installed.

## [0.2.0] - 2026-07-15

### Changed

- Namespaced Smart Memory Enhanced's settings UI, prompt slots, and storage keys so it can run alongside the original extension without UI or state collisions.
- Import the original extension's global preferences once when the enhanced fork is first loaded; future changes remain independent.

## [0.1.0] - 2026-07-15

### Changed

- Initial release of Smart Memory Enhanced, an independent fork of Smart Memory.
- Renamed the extension UI and metadata for the fork.
- Memorize Chat now surfaces a running, colour-coded count of non-blocking errors.

## [1.8.1] - 2026-07-02

### Added

- **`{{smartmemory-triggered}}` macro for contextually triggered memories.**
  Keyword-triggered long-term memories can now be placed via macro in instruct
  templates, consistent with all other memory tiers. Previously the triggered
  slot had no macro equivalent, so Force Macro Injection mode hid the depth
  setting with no alternative. The depth setting remains available in advanced
  mode for non-macro users.
- **ST Connection Profile as Memory LLM source.** A new "ST Connection Profile"
  option in the Memory LLM source dropdown lets users select any saved SillyTavern
  connection profile for extraction and summarization. The profile's URL, model,
  and API credentials are used automatically - no re-entry needed. Supports all
  Chat Completion and Text Completion profile types. Useful for users who already
  have their extraction model configured as an ST connection profile and want to
  avoid duplicating settings.

## [1.8.0] - 2026-07-02

### Added

- **Epistemic entry supersession.** Existing Perspectives & Secrets entries are
  now passed into each extraction prompt as a numbered list. The model outputs
  `[retire] <n>` for any entry the scene explicitly resolves or contradicts -
  a `[suspects]` entry is retired when the character confirms the fact as
  `[knows]`, a `[hiding]` entry when the secret is revealed, and so on. Retired
  entries are removed before new ones are merged in, so the injected knowledge
  block stays clean rather than accumulating contradictions over a long chat.
  No extra model call - retire lines are mixed into the same extraction response.
- **Manually resolving an arc now generates an arc summary for canon.**
  The arc checkmark previously moved the arc to the Resolved Threads panel
  but never produced an arc summary, so canon generation had nothing to work
  with. The checkmark now generates a summary on resolution, and on Profile B
  canon regenerates automatically. A separate trash button has been added to
  delete an arc without summarising it.
- **Configurable Memory LLM generation budget.** A new advanced-mode slider
  in the Memory LLM settings section lets users raise the token ceiling for
  extraction calls beyond the default 8192. Users who run verbose thinking
  models that abort before producing output can increase this limit. An
  Unlimited (-1) checkbox is also available for users who accept the risk of
  runaway generation on their local hardware.
- **Configurable injection refresh period for cloud API prompt cache stability.**
  A new advanced-mode slider sets the minimum number of AI messages that must pass
  before long-term and session memory slots are re-injected into the prompt. Default
  is 1 (every message, current behaviour). Setting it higher keeps the injected block
  stable between updates so cloud API providers can cache the prompt and charge less
  per token. Recent events are still visible in chat history during the gap between
  refreshes. Short-term (compaction) and other tiers inject immediately when they
  update and are unaffected by this setting.
- **OpenAI Compatible source retries on transient errors.** Failed requests due
  to 5xx responses, network-level errors (gateway timeouts, connection resets),
  or HTTP 429 rate-limit responses are retried up to 3 times with a 3-second
  delay between attempts. This handles free-tier cloud providers that occasionally
  drop or throttle requests without permanently failing the extraction pass.
- **OpenAI Compatible source no longer requires a local proxy for cloud APIs.**
  Remote/cloud providers (Nvidia NIM, OpenRouter, OpenAI, etc.) are now routed
  through SillyTavern's own server-side proxy, which avoids the CORS restrictions
  those services impose on direct browser connections. Local servers (localhost
  and private network addresses) are still contacted directly as before - no
  behaviour change for KoboldCpp, llama.cpp, or any other locally hosted server.
- **Scene break heuristic patterns expanded.** Five new pattern groups have been
  added: wake from unconsciousness or injury ("regained consciousness", "came to
  their senses", "opened their eyes to find"); return transitions ("returned to
  the X", "made their way back to"); formal arrival phrasing ("upon
  arriving/reaching/entering the X"); time anchors ("the morning after", "by
  morning/nightfall/dawn/dusk"); and extended time skips ("in the days/weeks that
  followed"). Patterns are intentionally narrow to avoid false positives on
  common mid-scene phrasing.
- **The continuity repair note is now shown in the settings panel with a
  Cancel button.** When a correction is queued, the panel shows the exact
  text that will be injected into the next prompt, so users can read it and
  cancel it if they disagree. Clicking Cancel removes the queued correction
  before it fires.
- **A toast notification appears when a continuity repair is queued.** Both
  the auto-check and manual check paths now show a brief toast when a
  correction is successfully queued for the next response, so users know a
  repair fired without having to keep the settings panel open.

### Changed

- **Progressive compaction no longer double-sends new messages on Ollama and
  OpenAI-compat sources.** The update prompt embeds the new conversation events
  as text via `{{new_events}}`, but `generateMemorySummarize` was also prepending
  the full recent chat as prior messages for context. The new messages were
  therefore sent twice, inflating the request and confusing some models. The
  update path now passes an empty prior-message list - the prompt body already
  has both the existing summary and the new events.
- **Compaction threshold check now skips the async tokenizer when clearly below
  budget.** `shouldCompact` runs on every AI message. It was calling ST's async
  `getTokenCountAsync` even on short chats that can't possibly be over the
  threshold. A cheap character-count estimate now short-circuits the check when
  the rough token count is under 60% of the threshold, eliminating the tokenizer
  call for most messages.
- **Arc deduplication now batches embedding lookups per operation.** The
  `deduplicateArcs` function and the new-arc comparison loop inside `extractArcs`
  were calling `getEmbeddingBatch` once per pair of arc strings. Both now
  collect all texts and issue a single batch call before the comparison loop,
  reducing embedding round-trips from O(n^2) to O(1) per operation.
- **Retired memory pool is now capped at 100 entries per tier.** Previously the
  pool grew without bound when consolidation was disabled - every superseded
  memory stayed in storage forever. The pool is now trimmed from the front
  (oldest first) when it exceeds 100 entries in either the long-term or session
  tier. The cap is high enough that a user would need to supersede hundreds of
  memories in one chat before anything is dropped.
- **The extraction and compaction pipeline is now deferred past ST's event
  emit.** SillyTavern awaits all `CHARACTER_MESSAGE_RENDERED` listeners before
  saving the chat file. Previously, Smart Memory's multi-second model calls ran
  inside that await, blocking ST's save in non-streaming mode. The pipeline now
  starts via `setTimeout(fn, 0)` so the handler returns immediately and ST
  proceeds to save without waiting. Compaction and scene detection are also
  gated on `!extractionRunning` so a re-entrant handler call cannot start either
  one concurrently with an in-progress extraction from the previous turn.
- **Char-truncation floor raised to generation budget on Ollama and OpenAI-compat
  paths.** Extraction and summarization output was truncated at `responseLength * 4`
  characters after stripping thinking blocks. On thinking models the tight per-tier
  `responseLength` values (300-600 tokens) could silently cut off items at the end
  of a dense extraction response. The floor is now
  `Math.max(responseLength, generation_budget) * 4` so the user-configured
  generation budget is always the effective ceiling. When the generation budget is
  set to Unlimited (-1), truncation is skipped entirely.
- **Per-tier injection budget sliders now go up to 4000 tokens** (previously
  capped between 600 and 2000 depending on the tier). Users running cloud models
  or large local context windows can now set higher per-tier budgets in advanced
  mode without editing settings directly.
- **Auto-tune budgets and unified injection** have been moved from Developer
  settings to the Configuration section and are no longer marked experimental.
  Both features are stable. Auto-tune sits directly below the total budget
  slider; unified injection is in the advanced-only block.
- **Macro tokens reference** is now visible in both simple and advanced mode
  (previously advanced-only), repositioned to just above Hardware profile so it
  no longer appears to group the options below it. Tooltip formatting fixed -
  newlines now render correctly, macro order matches the extension panel
  injection order.
- **Unknown-typed entities now show a hint in the entity panel** when the state
  ledger is enabled. Entities the model failed to classify default to type
  `unknown`, which does not support state cards. Previously the state card
  section was silently absent; now a small info line prompts the user to change
  the type via the existing type badge to unlock the state card editor.

### Fixed

- **Retired memories are no longer permanently deleted by the injection
  telemetry pass.** The telemetry branch in `injectMemories` and
  `injectSessionMemories` was saving only the filtered active-memory array back
  to storage, wiping every superseded entry on each AI response turn. The
  "Show retired memories" toggle was always empty as a result, and supersession
  history was silently lost. Both functions now reload the full (unfiltered)
  array before saving, preserving the retired pool.
- **Epistemic deduplication now correctly uses semantic embeddings.**
  `getEmbeddingBatch` returns a `Map<string, number[]>` keyed by text, but
  the epistemic dedup path was indexing it with numeric positions
  (`embeddings?.[i]`), which always returns `undefined` on a `Map`. Dedup
  silently fell back to Jaccard for every epistemic extraction pass even when
  embeddings were configured and working. Fixed to use `.get(content.trim())`
  matching every other caller in the codebase.
- **Chat-switch data corruption in several unguarded modules.** A family of
  functions did not have the `chatLoadId` abort guard introduced for the main
  extraction path in v1.7.x: `consolidateSessionMemories`, `processSceneBreak`,
  `runStateCardExtraction`, and `generateProfiles`. A mid-run chat switch could
  write old-chat data into the new chat's `chatMetadata`. All four functions
  now accept an `abortCheck` callback and skip their final write if the chat has
  changed. The catch-up runner also now cancels automatically on chat switch.
- **Re-running compaction when the summary is already current no longer
  replaces it with a narrower window.** When `summaryEnd` was at or beyond the
  current chat length (e.g. after Memorize Chat run twice), the progressive
  path condition failed and the full-compaction path re-summarized from a
  60%-context window, potentially replacing a comprehensive summary with a
  worse one. An early return now preserves the existing summary when there is
  nothing new to process.
- **Triggered long-term memories now respect the witnessed-by filter.** The
  secondary `PROMPT_KEY_TRIGGERED` injection slot was formatting triggered
  memories as plain bullets without applying `shouldInjectMemory`, injecting
  memories the responding character should not have seen even when secondhand
  framing was set to omit non-witnessed memories. The triggered slot now
  applies the same witness check as the main block.
- **State ledger entity names are now injected with correct capitalization.**
  The ledger key lowercases the entity name for stable merging, and the
  injection formatter was recovering the display name from that lowercased key.
  The original-case name is now stored as `_name` in each ledger entry and used
  for display, so names like "Elara" appear correctly rather than "elara".
- **Continuity checker now includes the active user persona in established
  facts.** Previously only the AI character's card and extracted memories were
  checked against - accurate descriptions of the user's character could be
  flagged as contradictions if they hadn't been extracted into long-term
  memories. The user persona description is now always included so the checker
  has the full picture of both sides of the conversation.
- **Auto-continuity check results now appear in the settings panel.** When
  the Profile B auto-check finds contradictions, they are now listed in the
  Continuity section of the settings panel so the user can read them - the
  same display as the manual Check button. Previously only the badge count
  was updated and the actual contradictions were invisible.
- **Auto-repair failure is now reported in the settings panel** instead of
  silently logging as "Auto-continuity check failed" (which was misleading -
  the check had succeeded). If repair generation fails the contradictions
  panel now shows a message indicating the correction could not be generated.
- **Activity loader toasts no longer cross-dismiss each other.** The toast
  for a finished continuity check was not being dismissed because
  `toastr.clear()` resolves by queue position rather than element identity.
  When extraction then started and finished, it dismissed the stale
  continuity toast instead of its own, leaving the extraction toast lingering.
  Switched to direct DOM removal which targets the correct element every time.
- **Model test output no longer breaks out of its display panel.** The model
  test tier renderer was injecting raw model output into an HTML template
  string containing a `<textarea>`. A response containing `</textarea>` would
  break out of the element, allowing arbitrary HTML to render. All dynamic
  content is now set via jQuery `.text()` and `.val()` instead of string
  interpolation.
- **Aborting an in-flight generation no longer clears a concurrent request's
  controller.** The `memoryAbortController` was being set to `null`
  unconditionally in the `finally` block of both `generateOllama` and
  `generateOpenAICompat`. A second concurrent request (for example, a
  continuity check overlapping with an extraction) could clear the first's
  controller after the second one set a new one, making the new request
  unabortable. Each call now captures its own controller reference and only
  nulls the module-level variable if it still holds that same reference.
- **Extraction cutoff is now snapshotted before model calls begin.** The index
  marking how far extraction has progressed was being computed from
  `context.chat` after all model calls completed. On slow local hardware,
  messages arriving during a multi-second extraction pass were silently
  skipped: the cutoff advanced past them before they were ever fed to the
  model. The cutoff is now captured at the start of each extraction pass,
  before any `await`, so late-arriving messages are always included in the
  next pass.
- **Cross-registry entity merge now relinks memory refs in both directions.**
  When merging an entity that exists only in the long-term registry into a
  target that exists only in the session registry, the long-term memories
  referencing the source entity had their entity ID removed but the
  replacement target ID was never added. The memories became entity-orphans
  invisible in the graph. The merge now adds the target ID after removing the
  source ID, matching the behaviour of the session-to-long-term direction.
- **Catch-up inject failures no longer abort the entire catch-up run.** The
  `injectMemories` and `injectSessionMemories` calls inside the catch-up loop
  had no error handling, so a transient failure in either would throw and stop
  processing all remaining chunks. Both calls are now wrapped with `.catch` so
  the run continues even if an inject step fails.
- **Catch-up now advances `lastExtractCutoff` after each processed chunk.**
  Previously the cutoff was never updated during catch-up, so the next normal
  extraction pass would re-process the entire window that catch-up had already
  covered. The cutoff is now updated per chunk using the chat index of the last
  message processed, matching the behaviour of the normal extraction path.

## [1.7.15] - 2026-05-30

### Fixed

- **Memory graph node tooltip no longer clips at the bottom for tall nodes.**
  The tooltip height was measured while the element was hidden, returning 0
  and falling back to an 80px estimate. Tooltips taller than that were
  positioned incorrectly and clipped at the bottom of the canvas. The tooltip
  is now rendered off-screen before measuring so the clamp uses the real height.

## [1.7.14] - 2026-05-30

### Fixed

- **Memory graph node tooltip no longer clips on small screens.** The tooltip
  was already flipped to the left when a node was near the right edge, but a
  missing final clamp meant nodes near the left edge could still push it
  off-screen. The tooltip now stays within canvas bounds on all sides.

## [1.7.13] - 2026-05-30

### Fixed

- **Docs pages now show the correct version number.** The version references in
  `docs/index.html`, `docs/infographic.html`, and `docs/architecture.html` were
  not updated during the 1.7.9-1.7.12 release cycle.

## [1.7.12] - 2026-05-30

### Fixed

- **Memory graph, search results, and state card merge overlays now render
  correctly on mobile.** All three were implemented as `position:fixed` divs
  and suffered the same stacking context issue as the recap overlay fixed in
  1.7.11. Converted to `<dialog>` elements with `showModal()`. The graph
  overlay also no longer requires a page refresh to close - the close button
  and Escape key work correctly in the browser top layer.

## [1.7.11] - 2026-05-30

### Fixed

- **Away recap now renders correctly on mobile.** The overlay was implemented
  as a `position:fixed` div, which gets trapped inside SillyTavern's
  transformed ancestors on mobile and renders inside the navbar rather than
  over the full screen. Switched to a `<dialog>` element with `showModal()`,
  which renders in the browser's top layer and is immune to ancestor stacking
  contexts.

## [1.7.10] - 2026-05-30

### Fixed

- **Manually resolving an arc via the checkmark now moves it to the Resolved
  Threads panel instead of deleting it.** For pinned arcs the resolved state
  is written to the persistent store so it carries into future chats, matching
  the behaviour of model-resolved arcs. Non-pinned arcs are resolved within
  the current chat only.
- **Away recap no longer disappears when another extension re-renders the last
  message after chat load.** Some extensions (e.g. SillyTavern Expressions)
  fire `CHARACTER_MESSAGE_RENDERED` on an existing message during their
  initialization pass. The recap dismissal logic in that handler was redundant -
  `GENERATION_STARTED` and `MESSAGE_SENT` already handle all legitimate dismissal
  cases - and has been removed. The recap now stays visible until the user
  explicitly dismisses it or a real new generation begins.
- **Away recap can now be dismissed programmatically by external extensions.**
  Dispatching a `smart_memory:dismiss_recap` DOM event removes the recap overlay.
  This allows companion extensions (such as Discord Connector) to clear a
  blocking recap when the user is not physically present to click Dismiss.
- **Status bar no longer shows a stale extraction count after switching chats.**
  The "N items stored for X" message set at the end of an extraction pass was
  never cleared on chat change, so switching to a different character or a new
  chat left the previous character's count visible until the next extraction ran.

## [1.7.9] - 2026-05-27

### Fixed

- **OpenAI-compatible URLs with a trailing `/v1` now work correctly.** Many
  providers document their API URL with `/v1` included (e.g.
  `https://text.novelai.net/oa/v1`). The extension already appends `/v1`
  itself, so a user-supplied suffix caused doubled paths and 404 errors. Both
  the Memory LLM and embedding URL fields now strip a trailing `/v1`
  defensively, so either form works.
- **Extraction no longer silently skips when another extension fires a background
  generation between `MESSAGE_RECEIVED` and `CHARACTER_MESSAGE_RENDERED`.** The
  `GENERATION_STARTED` guard that prevents extraction from running mid-stream was
  incorrectly set for all generation types, including `quiet`. Extensions such as
  Memory Books trigger a quiet generation for their own auto-summary immediately
  after `MESSAGE_RECEIVED`, which raised the flag before Smart Memory's
  `CHARACTER_MESSAGE_RENDERED` handler could run - causing every extraction pass
  to be silently skipped. The guard now only activates for `normal` generations.
- **Trim warning no longer fires spuriously when auto-tune adjusts a budget.**
  `reinjectAfterBudgetChange` was not awaiting the two async inject calls
  (`injectMemories`, `injectSessionMemories`), so `updateTokenDisplay` could run
  before those Promises resolved and see stale load-pass trim data, triggering
  the one-time trim warning incorrectly on the first message after auto-tune ran.
- **Forget This Chat no longer clears Perspectives & Secrets.** Epistemic
  knowledge lives in `extension_settings` and persists across sessions by
  design, but the handler was still calling `clearEpistemicKnowledge` - silently
  destroying cross-session knowledge every time the user cleared a chat. Fixed
  to match the same treatment already applied to state cards.
- **Fresh Start now clears `lastExtractCutoff`.** The Fresh Start handler deleted
  all other chat-scoped metadata but left the extraction cutoff pointer intact.
  On the first extraction run after a Fresh Start the smart window would start
  from the stale cutoff, skipping messages between it and the current tail and
  silently under-extracting.

## [1.7.8] - 2026-05-22

### Fixed

- **Extraction no longer fires on `/continue` generations.** Each `/continue`
  call was incrementing the extraction counter even though the user had not
  committed to the message - the same window arithmetic problem as swipes.
  If the user continued a message twice then swiped it away, the counter was
  inflated and extraction would fire with a window boundary pointing at the
  discarded content. `'continue'` is now skipped in both the solo and group
  chat paths alongside `'swipe'`. The continued content is captured correctly
  on the next extraction pass after a real user message.

## [1.7.7] - 2026-05-22

### Fixed

- **Extraction no longer fires on swipes in group chats.** `GROUP_WRAPPER_FINISHED`
  fires with `type='swipe'` when a group chat member is swiped, but the handler
  only guarded against `'quiet'`. Every group chat swipe was incrementing the
  extraction counter, so extraction fired every N swipes where N is the
  extraction frequency. The fix mirrors the solo-chat swipe guard that was
  already in place.

## [1.7.6] - 2026-05-22

### Fixed

- **Extraction no longer fires on swipes.** SillyTavern passes a `type`
  parameter with `CHARACTER_MESSAGE_RENDERED` - values such as `'swipe'`,
  `'impersonate'`, and `'quiet'` indicate the message was not accepted by the
  user. Smart Memory now checks this parameter directly and skips extraction for
  non-accepted generations. The length-comparison fallback is kept for older ST
  versions that do not pass the parameter. A secondary bug where the first swipe
  after opening a chat was always treated as a new message (because the length
  tracker was reset to zero on chat load) is also fixed.

- **Short-term summary** no longer contains raw HTML markup when generated by
  models that associate `<summary>` with HTML context. The compaction prompt
  now uses `[SUMMARY]` / `[/SUMMARY]` markers instead of the HTML-like
  `<summary>` tag. HTML tags are also stripped from the extracted content as a
  safety net. Existing summaries stored in `<summary>` format are still parsed
  correctly.

## [1.7.5] - 2026-05-16

### Added

- **Auto-tune budgets** applies immediately when the checkbox is enabled, using
  whatever trim data has already been collected in the current session. Previously
  it only ran after the next injection pass.
- **Group character token bar rows are now clickable.** Clicking a character's
  row in the per-character token bar selects that character for memory
  inspection, replacing the separate "Viewing memories for" dropdown. Rows show
  a pointer cursor and a hover highlight to signal interactivity.

### Fixed

- **Auto-extraction** now triggers correctly when SillyTavern streaming is
  disabled. The previous guard used ST's `is_send_press` flag to block
  intermediate streaming renders, but that flag is still set when
  `CHARACTER_MESSAGE_RENDERED` fires in non-streaming mode, silently preventing
  extraction from ever running. Replaced with an internal flag cleared by
  `MESSAGE_RECEIVED`, which ST guarantees fires before
  `CHARACTER_MESSAGE_RENDERED` in both streaming and non-streaming paths.
- **Auto-tune budgets** no longer shrinks tier budgets below their defaults.
  Previously the only lower bound was 50 tokens, so tiers with light content
  could be squeezed far below their factory values. Each tier's default is now
  used as a hard floor - auto-tune can grow a budget above the default when
  demand justifies it, but never below.
- **Auto-tune budgets in group chats** now sizes budgets for the greediest
  character seen in the session rather than whichever character injected last.
  A high water mark tracks the maximum token demand per tier across all injection
  passes, so a character with lighter memories can no longer push the budget down
  below what a heavier character in the same chat needs.
- **Auto-tune budgets** now re-tunes immediately when switching the group
  character panel selector. Previously the selector switch would reinject the
  new character's memories at the wrong budget and leave the trim indicator
  without self-correcting until the next generation.

## [1.7.4] - 2026-05-16

### Fixed

- **Embedding API key** no longer causes a startup crash. The import of
  `saveSettingsDebounced` in `embeddings.js` was incorrectly pointing to
  `extensions.js`, which does not export that function. Corrected to import
  from `script.js` alongside every other module in the project.

## [1.7.3] - 2026-05-15

### Fixed

- **Memory edit and delete** now correctly target the selected memory when retired
  entries are present. Previously, the edit and delete buttons used a sorted display
  index to look up the memory in storage, causing the wrong memory to be modified
  whenever the sort order differed from the storage order. Both buttons now look up
  by memory ID.
- **Embedding API key** is now correctly sent with requests to OpenAI-compatible
  embedding backends. The key was previously stored in SillyTavern's secrets store,
  but ST's secrets API requires `allowKeysExposure: true` in config.yaml to retrieve
  a secret value client-side - a setting most users do not have. In practice the key
  was saved but never included in requests, causing 401 errors. The key is now stored
  in extension settings alongside other Smart Memory configuration. Note: this means
  the key is no longer in the secrets store and is stored in plain text in ST's
  settings file, consistent with how the extraction API key has always been handled.

## [1.7.2] - 2026-05-14

### Fixed

- **Force macro injection mode** now correctly activates `{{smartmemory-unified}}`
  in instruct templates when unified injection is enabled. Previously, force mode
  had no effect on the unified macro, leaving instruct template users with no way
  to place the unified block.

## [1.7.1] - 2026-05-14

### Added

- **Embedding API key**: OpenAI-compatible embedding sources now support an optional
  API key for backends that require authentication (such as KoboldCpp). The key is
  stored securely in SillyTavern's secrets store and never written to extension settings.

## [1.7.0] - 2026-05-13

### Added

- **Macro injection**: all 9 Smart Memory macros can be placed anywhere in a
  character card or instruct template to control exactly where memory content appears
  in the prompt, rather than relying on automatic injection depth and position settings.
  The 8 per-tier macros are: `{{smartmemory-shortterm}}`, `{{smartmemory-longterm}}`,
  `{{smartmemory-session}}`, `{{smartmemory-scenes}}`, `{{smartmemory-arcs}}`,
  `{{smartmemory-relationships}}`, `{{smartmemory-canon}}`, `{{smartmemory-profiles}}`.
  A ninth macro, `{{smartmemory-unified}}`, works alongside unified injection mode and
  injects the full merged block wherever the token is placed - letting users control
  the placement of the unified block the same way individual macros control per-tier
  placement. Per-tier macros are inactive when unified injection is on (unified owns
  those tiers); the unified macro is inactive when unified injection is off. Auto-detection
  activates macro mode per tier when a token is found in the character card system prompt,
  description, personality, scenario, or example messages. A "Force macro injection mode"
  toggle in Configuration (advanced) activates all applicable macros at once for use with
  instruct templates that cannot be auto-detected from card fields.

- **Source-message provenance**: long-term and session memories now record which
  message range they were extracted from. A **jump-to-source** button appears on
  each memory entry when provenance is available - click it to scroll the chat
  directly to the messages that produced the memory. The button is shown on session
  memories whenever provenance is present, and on long-term memories only when the
  source chat matches the current chat. Clicking the button closes the extensions
  panel, scrolls the chat to the source range, and flashes the messages in the
  range with a pulsing outline so they are easy to spot on landing. The jump button
  is positioned before the edit button; only the delete button is styled in red -
  edit and jump use the theme's default text color.

- **Smart extraction window**: automatic extraction no longer re-processes
  messages it has already seen. Each extraction pass records a cutoff index in
  `chatMetadata`; the next pass starts from that cutoff rather than from a fixed
  lookback. A minimum context floor (two extraction intervals) ensures the model
  always has enough context for quality output even when few new messages have
  arrived. The Memorize Chat and per-tier Extract Now buttons are unaffected and
  continue to use their fixed windows.

- **Pinned arc transfers for group chats**: story arcs can now be pinned in group
  chats, bringing them to parity with solo chats. Pinned arcs are stored against
  the group ID and automatically merged into new chats for that group on load.
  On each chat load, stored group arc data for groups that no longer exist is
  pruned automatically, preventing accumulation for users who create and remove
  groups frequently.

- **Resolved state for pinned arcs**: pinned arcs that get resolved by extraction
  are now kept rather than deleted. They move into a separate **Resolved Threads**
  section below the active arc list - collapsed by default and hidden entirely
  when empty. Resolved arcs appear with strikethrough text and a muted border,
  are not injected into context, and carry their resolved state into future chats
  via the persistent store. A **re-open** button reactivates a thread if the
  story revisits it (with a duplicate check against current active arcs); a
  **remove** button discards it from both the panel and the persistent store.
  New extraction passes treat resolved arcs as invisible so a fresh instance of a
  similar thread can be added as active without being blocked as a duplicate.

- **Extraction model test**: a **Test Extraction Model** button in the settings
  panel runs a fixed 30-message roleplay scenario through every enabled extraction
  tier (long-term memories, session memories, story arcs). Results are shown
  tier-by-tier with prev/next navigation - each tier displays the model's raw
  output alongside a hint explaining what a capable model should find. If any tier
  returns empty output the test reports an immediate failure naming the tier, so
  users can quickly identify whether their configured model is suitable without
  reading through all tiers.

- **Relationship History**: long-term per-character relationship state is now
  tracked across sessions as a set of named pairs. After each extraction pass, the
  model reviews the scene and emits delta lines describing how the relationship
  between two characters has shifted - descriptors such as `warm`, `cautious`,
  `distant` together with a magnitude (`low`, `medium`, `high`). Each pair is
  stored under a `subject→target` key in the character's persistent record and
  updated on every pass so the state always reflects the most recent emotional
  arc. On injection, only pairs whose names appear in the recent message window
  (or current group chat member list) are included, keeping the block compact.
  New pairs can be seeded from the character card excerpt when the model does not
  yet know a relationship; they can also be added, edited, and deleted manually
  from the settings panel. Relationship History is cleared alongside long-term
  memories when **Clear Memories** or **Fresh Start** is used. Schema v7 adds
  the `relationship_history` field to all character records. The token budget is
  drawn from a new `Relationship History` slice in the budget breakdown, funded
  by reducing the arc and canon ratios by a small amount within the existing 3100
  token default so the total default budget does not increase.

- **Per-descriptor magnitudes for relationship history**: each relationship
  descriptor now carries its own magnitude (`low`, `medium`, or `high`) rather
  than a single shared magnitude for the whole pair. The output format is
  `word(magnitude)` - e.g. `trusting(high), cautious(medium)`. Updates use a
  union merge: existing descriptors are preserved unless explicitly removed with
  a `!` prefix, new descriptors are added or update the magnitude of an existing
  entry with the same word. This replaces the previous full-replacement model so
  descriptors accumulate correctly over multiple extraction passes. The add and
  edit forms in the settings panel use the same `word(magnitude)` format.

- **Status message during relationship history extraction**: the extraction
  status indicator in the settings panel now shows `Extracting relationship
  history...` while the relationship history model call is in progress, matching
  the feedback already shown for other extraction tiers.

- **Contextual relevance for long-term memories**: the hybrid scorer now applies a
  bonus to memories whose content words overlap with the current chat turn, so
  memories about what is actually being discussed right now rise to the top of the
  injection budget. The bonus is 40 pts per significant content word hit (capped at
  three), with a higher 80 pt bonus reserved for LLM-suggested trigger keywords
  (Profile B, not yet implemented) that add signal beyond what is in the content
  itself. Memories that score a contextual hit are also placed at the end of the
  main injection block and injected a second time into a secondary in-chat slot
  closer to the prompt (configurable depth, default 4) so the roleplay model sees
  them right before it responds. Schema v6 adds a `triggers` field to all memories.
  On Profile B (hosted models) and when the **Generate contextual triggers**
  setting is enabled (off by default), this field is populated at write time via
  a short model call that asks the extraction LLM to suggest synonyms, hypernyms,
  situational cues, and associated reactions for each new memory - words that would
  signal relevance even when the exact memory vocabulary is not present in the turn.
  LLM-suggested triggers score at 80 pts per hit (versus 40 pts for plain
  content-word overlap) so memories with strong semantic relevance surface ahead of
  memories that merely share vocabulary with the current turn. On Profile A without
  the toggle, content-word overlap handles the baseline. Trigger generation applies
  to both long-term memories and session memories.

- **Perspectives & Secrets**: a new extraction tier that builds a per-character
  knowledge map at every scene break. For each named character in the scene, the
  model emits tagged entries describing five distinct epistemic states: `[knows]`
  (confirmed facts), `[suspects]` (unconfirmed beliefs), `[believes]` (false beliefs
  the character is certain of), `[unaware]` (things they do not know at all), and
  `[hiding]` (things they know but are actively concealing from a specific other
  character). On injection, only entries where the responding character is the
  subject are included, so each character receives their own private knowledge block
  rather than a shared one. This lets the AI maintain perspective-accurate
  behaviour - playing ignorance correctly, sustaining deceptions, and never acting
  on information the character could not have.

  Long-term memories now carry a `witnessed_by` field recording which characters
  were present when the memory was extracted. Memories from scenes the responding
  character was not in are prefixed `[secondhand]` in the long-term injection block,
  flagging them as hearsay rather than direct experience. This can be disabled in
  favour of omitting non-witnessed memories entirely.

  Deduplication uses the same embedding-primary, Jaccard-fallback approach as other
  tiers with a 0.70 threshold. Entries are stored in the character's persistent
  record and survive across sessions. The token budget (200 tokens by default) is
  funded from within the shared total by a small reduction to the arc and canon
  ratios. Schema v8 adds `epistemic_knowledge: []` to all character records and
  backfills `witnessed_by: []` on existing long-term memories.

  On Profile A (local/low-VRAM hardware) the feature is off by default; a per-section
  override toggle enables it when the local model is reasoning-capable. Entries can
  be added, edited, and deleted manually from the **Perspectives & Secrets** section
  in the settings panel. The `{{smartmemory-epistemic}}` macro is also available for
  placement-controlled injection. The extraction model test now includes a separate
  Mira/Sera/Ryn/Dael scene designed to exercise all five epistemic tags.

- **State Ledger**: tracks the current observable physical and operational state of
  named entities (characters, objects, places, factions) as a compact snapshot.
  Extracted per session from the same message window as other extraction tiers;
  injected as a tightly formatted block near the current action so the AI stays
  grounded in what is visible right now rather than relying on scattered memories.

  Supported entity types and their fields:
  - character: location, injuries, outfit/disguise, mood, active goal, carried items
  - object: owner, location, condition, status
  - place: occupants, hazards, political control, damage, accessibility
  - faction: leadership, objective, alliances, hostility level

  State cards are chat-scoped - current state does not carry over when a new chat
  begins. Each state card is stored under a `name|type` key in `chatMetadata` and
  kept in sync with the entity registry: type changes migrate the card to the new
  key; merges with conflicting cards open a modal to pick which card survives; delete
  warns before discarding a populated card. Cards can also be created and edited
  manually from the entity panel below each entity row.

  Extraction runs sequentially after other tiers to stay within VRAM limits. The
  parser silently drops placeholder values (`unknown`, `none`, `not mentioned`, etc.)
  that weaker models emit instead of omitting unknown fields. On Profile A the feature
  is off by default; a per-section override enables it when the local model is
  reasoning-capable. The token budget (200 tokens by default) is funded by a small
  reduction to the arc and canon ratios (schema v9 adds `state_ledger: {}` to all
  chat metadata). The `{{smartmemory-stateledger}}` macro is available for
  placement-controlled injection. The extraction model test now includes a dungeon
  scene designed to exercise current-vs-past state, sparse output, and multiple
  entity types.

- **Catch-up runs Epistemic and State Ledger**: the catch-up handler now runs
  Perspectives & Secrets and State Ledger extraction alongside all other tiers.
  Epistemic extraction fires at each detected scene break and once more on the
  final scene buffer so knowledge from the last scene is never lost. State Ledger
  extraction runs after each chunk. Both tiers are gated by their feature flags
  and by `isFreshStart` so they are skipped when the chat has no prior context.

- **AI scene break detection in catch-up**: when **Use AI detection** is enabled
  for scenes, catch-up now uses `detectSceneBreakAI` instead of the heuristic.
  A progress counter (`Detecting scene breaks... (n/total)`) updates the status
  line on every AI message so long catch-up runs stay visible.

- **Partner change as a scene break trigger**: the AI scene detection prompt now
  recognises a change in intimate partner as a new-scene signal. Two separate
  encounters with different people in the same location were previously treated
  as one continuous scene; they are now split at the point where a previous
  partner has left and a new one arrived.

- **Perspectives & Secrets spoiler wall**: `believes` (false beliefs) and
  `hiding` (active concealments) entries are now grouped behind a collapsible
  spoiler block at the bottom of the entry list. The block is always rendered so
  the user can tell whether any spoiler-type entries exist - when empty it shows
  "No false beliefs or hidden secrets found." Opening it requires confirming a
  warning dialog to prevent accidental reveals in mystery or secret-role
  scenarios. The summary uses a lock/unlock icon and amber styling to distinguish
  it from the regular list, and swaps to "click to hide" when open.

- **Per-chat Perspectives & Secrets budget auto-grow**: when the knowledge block
  exceeds the current injection budget, a dialog offers to increase the budget
  for this roleplay. In normal flow the budget grows by 100 tokens per
  confirmation; after catch-up a single dialog sets the exact size needed plus
  100 tokens of headroom so the next scene break does not immediately overflow
  again. The override is stored per-chat in `chatMetadata` and does not change
  the settings slider.

- **Trim indicator on the token usage bar**: each segment of the token usage bar
  now shows a red underline when that tier is actively trimming content to fit its
  budget. The hover tooltip extends to show how many tokens were dropped alongside
  the injected count. The indicator resets on every chat switch so it only reflects
  the current state.

- **One-time trim notification**: the first time any memory tier trims content in
  a chat, a toast notification appears directing the user to the token bar in
  settings. The notification fires at most once per chat and never repeats for that
  chat, so it is visible to users who do not regularly open the settings panel
  without becoming intrusive.

- **Auto-tune budget allocation (experimental)**: an opt-in toggle in Developer
  settings automatically redistributes the per-tier token budget after each
  extraction pass based on observed demand. Tiers using less than their budget give
  the surplus to tiers that are trimming content. The configured total budget acts
  as a hard cap - auto-tune never increases total memory usage beyond what the
  slider allows. Sliders update live so the reallocation is visible. Disabled by
  default so manually tuned advanced budgets are not overwritten. Note: the system
  does not account for the rest of the context window (character card, chat
  messages, system prompt) - the total budget slider remains the user's safety
  valve against crowding out actual roleplay.

- **OKLCH perceptually uniform colors throughout**: all colored UI elements -
  token bar tier slices, memory type badges, row tint backgrounds, the type-picker
  widget, and the force graph memory node colors - now use the OKLCH color space
  for perceptually uniform hue separation. Token bar tiers use 10 hues at 36-degree
  intervals at `oklch(62% 0.14)`. Memory type badges (long-term and session) use
  8 hues at 45-degree intervals at `oklch(57% 0.10)` - lower chroma so they read as
  clearly distinct from the bar slices. Type-picker hover states lighten to
  `oklch(70% 0.10)` within the same hue. The force graph uses the same 8 badge
  colors for memory nodes so the graph and the settings panel stay in sync.
  Because all hues share the same lightness and chroma they read as a cohesive
  family rather than a collection of unrelated colors.

### Fixed

- **`crypto.randomUUID` unavailable on HTTP**: memory ID generation failed with
  `TypeError: crypto.randomUUID is not a function` when SillyTavern was accessed
  over plain HTTP from a remote device. A manual UUID v4 fallback is now used
  when `crypto.randomUUID` is not available.

- **Arc extraction noise on small local models**: two filters now work in
  combination to reduce false positives from 8B models that misfile
  established facts and scene details as story arcs. A keyword filter in the
  parser requires every new arc candidate to contain at least one signal of a
  genuine open thread - goal or obligation language (`must`, `needs to`,
  `promised`), incompleteness markers (`unknown`, `unclear`, `remains open`),
  unknown-actor framing (`someone`, `the identity of`), or open question
  structure (`who is`, `whether`). A second semantic filter in the extraction
  pass compares each candidate against current session memories; candidates
  that score above the similarity threshold are treated as rephrased scene
  details and dropped. The semantic filter falls back to keyword matching
  when embeddings are not available. The model test fixture was also rewritten
  with a scenario designed to have three explicitly open threads that do not
  resolve within the conversation, giving a clearer pass/fail baseline for
  the arc tier.

- **AI scene break detection accuracy**: truncation limits in the detection
  prompt were cutting off transition signals before the model could read them
  (600/800 character limits). Limits raised to 1000/1200 characters and the
  YES criteria softened to detect location changes that do not include explicit
  landmark language. This resolves cases where catch-up found only 1-2 scenes
  in a long roleplay that had many transitions.

- **Heuristic scene break patterns expanded**: added sleep/fall-asleep patterns,
  relaxed wake-up detection (no longer requires dawn markers), movement verbs
  leading to a new location, and extended location-arrival patterns for multi-word
  place names and possessives. The heuristic is now more likely to catch natural
  RP transitions during catch-up when AI detection is off.

## [1.6.11] - 2026-05-10

### Added

- **OpenAI-compatible embedding source**: semantic deduplication now works with
  any server that implements the `/v1/embeddings` endpoint - not just Ollama. A
  new "Embedding source" selector in the deduplication settings lets you choose
  between Ollama (existing behaviour) and OpenAI Compatible (sends requests to
  `/v1/embeddings` with the standard request/response format). Works with hosted
  services, vLLM, llama.cpp, KoboldCpp, and any other OpenAI-compatible inference
  server that exposes embeddings.

## [1.6.10] - 2026-05-06

### Fixed

- **"Add memory" field now appears even when the memory list is empty**: the add
  form for long-term memories and session memories was only rendered after the
  list items, so it was never shown when there were no memories yet. The early
  return that caused this has been removed so the form always renders.

- **Manually added memories no longer go to the wrong character**: when switching
  from a solo chat to a group chat where the selected character had no memories,
  the add form from the previous character was left in the DOM because the cleanup
  step was skipped by the same early return. Typing a memory and clicking Add
  would silently save it to the previous character instead. The form is now always
  torn down and rebuilt with the correct character when the panel re-renders.

## [1.6.9] - 2026-05-05

### Fixed

- **"Generating recap" toast no longer appears twice (again)**: the `recapRunning`
  boolean added in v1.6.8 was reset inside the same block that runs on every chat
  load, so it was always false by the time the guard checked it. The guard now
  uses a chatMetadata object reference (`recapRunningForChat`) instead of a flag,
  so it survives the reset and correctly prevents a second recap from starting
  while the first is in progress.

- **Recap popup no longer suppressed by SillyTavern's expression system**: the
  `GENERATION_STARTED` handler that dismisses the recap overlay was matching any
  non-quiet generation, which includes the expression/emote generation ST fires
  after each message. This caused the overlay to be removed as soon as expressions
  ran, before the user could see the recap. The handler now only matches
  `type === 'normal'` so expressions and other background calls no longer
  interfere.

- **"Generating recap..." activity indicator no longer stays stuck after
  suppression**: when a message was sent while a recap was being generated, the
  recap popup was correctly suppressed but the status message in the extension
  panel remained visible until the next action. `setStatusMessage('')` is now
  called unconditionally before checking the suppression flag, so the indicator
  always clears when the recap resolves.

- **Stuck "Generating recap..." toast on chat switch**: if the Ollama request
  backing a recap never settled (e.g. dropped by a model swap), the toastr toast
  would remain on screen indefinitely. The toastr handle is now stored at module
  level and cleared in the chat-change reset, so it is always dismissed when the
  user moves to a different chat.

## [1.6.8] - 2026-05-04

### Fixed

- **"Generating recap" toast no longer appears twice on chat open**: if
  SillyTavern fired both CHAT_LOADED and CHAT_CHANGED more than 100ms apart
  while a recap was still being generated, a second recap would start before
  the first had finished, producing a duplicate toast. A `recapRunning` guard
  now prevents a second recap from starting while one is already in progress.

## [1.6.7] - 2026-05-04

### Fixed

- **Profile regeneration no longer runs on chat load**: opening an old chat
  that had never had profiles generated would trigger a full model call
  immediately on load, causing several minutes of unexpected GPU load with
  no visible indicator. Profile regeneration now only runs during extraction
  passes after new messages, which is where it belongs.

- **All background model calls now show the activity indicator**: scheduled
  profile regeneration (Profile B, between extraction passes) and the
  automatic continuity check (Profile B) previously ran silently with no
  toast. Both now show a message while running so it is always clear what
  Smart Memory is doing in the background.

## [1.6.6] - 2026-04-30

### Improved

- **Ollama model fields now use a dropdown with a manual fallback**: both the
  main model and the embedding model selectors are now proper dropdowns that
  load available models from Ollama on settings open. If Ollama cannot be
  reached from the browser (e.g. accessing SillyTavern remotely where CORS
  blocks the fetch), the dropdown is replaced by a plain text input so the
  model name can be typed directly. The refresh button is hidden in fallback
  mode since it would immediately fail again. The embedding model list also
  refreshes automatically when the embedding URL is changed.

## [1.6.5] - 2026-04-30

### Fixed

- **Recap overlay no longer blocks programmatic senders**: the "Previously on..."
  overlay is now dismissed when generation starts (non-quiet), covering a race
  condition where a Discord Bridge message could arrive while the recap model
  call was still running. The overlay would then appear after the message had
  already been injected but before the user could see it. Dismissal on
  `MESSAGE_SENT` handles the case where the overlay is already visible when the
  message arrives; `GENERATION_STARTED` now covers the remaining gap.

## [1.6.4] - 2026-04-29

### Added

- **Activity indicator during background processing**: a non-blocking indicator
  now appears while Smart Memory is running extraction, compaction, or recap
  in the background, giving a clear signal that work is in progress and it is
  not yet safe to send the next message. The indicator disappears automatically
  when the job completes, including on error or chat switch. Can be turned off
  via a new "Show activity indicator while processing" toggle in the
  Configuration section alongside Advanced mode and extraction frequency.
  On by default.

### Fixed

- **All Smart Memory toasts now share the same position**: consolidation and
  compaction toasts previously hardcoded `toast-bottom-right` while the
  activity indicator used ST's global position (`toast-top-center`). The
  mismatched containers caused `fixToastrForDialogs()` to manipulate the
  DOM on every toast hide, producing a visible blink on the sticky activity
  indicator. All Smart Memory notifications now use ST's configured position.

## [1.6.3] - 2026-04-29

### Fixed

- **AI scene break detection prompt restored with explicit criteria**: the
  detection prompt now includes a clear list of what counts as a new scene
  (time skips, location changes, hard narrative breaks) and what does not
  (continuing action, emotional beats, seconds-later follow-ons). The previous
  elaborate version was reverted because the `NO_ACTION_PREAMBLE` prepended to
  it caused small local models to answer NO in all cases - the preamble's
  heavy roleplay-suppression language overrode the YES/NO instruction. Testing
  confirmed the criteria list alone (without the preamble) scores correctly,
  so it has been restored.

## [1.6.2] - 2026-04-28

### Fixed

- **Force graph floating nodes**: several cases where memory nodes appeared
  unconnected to their entity despite the entity existing in the graph have
  been resolved. Reconciliation now runs after every extraction pass (not
  only after consolidation), when the graph is opened as a catch-all, and
  cross-tier so session memories can link to long-term entities. When the
  same entity appears in both the long-term and session registries its
  memory links from both are now merged rather than the session links being
  silently dropped. Entity name matching now also tries individual words
  from multi-word names so a memory mentioning only a first name connects
  to the full-name entity.

- **Force graph freeze on a settled simulation**: clicking or dragging a
  node after the physics had cooled completely caused the canvas to stop
  responding. The render loop was not restarted on mousedown, so position
  updates never made it to screen. Fixed by calling wakeGraph() when a
  drag or pan begins.

## [1.6.1] - 2026-04-28

### Fixed

- **Short-term summary no longer captures unconfirmed swipe content**: the
  compaction and summarization paths now exclude the trailing AI message when
  building the summary, matching the stable extraction window already used by
  long-term, session, and arc tiers. The excluded message is picked up on the
  next compaction once the user has confirmed it by sending a reply.

- **Memorize Chat and recap include the last message**: the stable-window
  exclusion is bypassed for the Memorize Chat button and the away recap, both
  of which are deliberate user actions on a settled chat where the last message
  is confirmed and should be included.

## [1.6.0] - 2026-04-27

### Added

- **Unified injection mode (experimental)**: a new toggle in the Developer
  section merges all active memory tiers into a single IN_PROMPT block instead
  of injecting each tier into its own named slot at different depths and
  positions. Content is ordered most-stable-first (canon, profiles, long-term,
  short-term, scenes) to most-immediate-last (session, arcs) so the model sees
  active goals closest to its response via recency bias. The token usage bar
  continues to show per-tier colour breakdowns even in unified mode. The
  setting is off by default.

- **Canon enabled/disabled toggle**: the Canon section now has an enable
  checkbox matching the other memory tiers. Disabling canon suppresses both
  injection and auto-regeneration on Profile B.

- **Group chat memory comparison in token display**: the token usage bar now
  shows a compact per-character row for every group member beneath the main
  bar. Each row shows that character's stored personal memory footprint
  (long-term, canon, and profiles) as a mini colour-coded bar with a token
  count. Shared tiers (session, scenes, arcs, short-term) are the same for
  all members and stay in the main bar only. The active character is
  highlighted; inactive members are dimmed. The text legend that previously
  appeared below the main bar has been removed - tier breakdowns are now on
  hover tooltips on each bar segment.

- **Extraction frequency dropdown**: simple mode gains an Extraction frequency
  selector (Low / Medium / High, mapping to every 5 / 3 / 1 messages) placed
  below the hardware profile. The individual per-tier extract-every sliders
  move to advanced mode only.

- **Consolidation settings panel**: all consolidation settings are now grouped
  into a single root-level Consolidation section (visible in advanced mode
  only - hidden in simple mode, where consolidation runs on with sensible
  defaults). The section toggle enables or disables consolidation across both
  long-term and session memory. Session memory now has per-type consolidation
  thresholds matching the long-term tier (scene, revelation, development,
  detail), replacing the previous single shared slider.

- **Simple and advanced settings mode**: the settings panel now defaults to a
  simplified view exposing only the most commonly adjusted controls. Advanced
  mode restores the full set of per-tier budgets, injection positions, depths,
  roles, templates, extraction frequencies, and compaction tuning knobs for
  users who want manual control.

- **Persistent story arcs**: a pin button on each arc in the Story Threads
  panel lets you mark an arc as persistent. Persistent arcs are stored at the
  character level and automatically appear in every new chat with that
  character, so long-running plot threads survive chapter breaks without
  requiring you to re-enter them. Unpinning an arc returns it to chat-local
  scope. Resolving a pinned arc (manually or via extraction) removes it from
  future chats automatically. Persistent arcs are visually distinguished by a
  gold left border and a highlighted pin icon. This feature is solo-chat only
  (arcs in group chats are chat-local).

- **Memory graph visualization**: a new "View Graph" button in the Entity
  Registry panel opens a full-screen force-directed canvas graph of the current
  character's entities and memories. Entity nodes (larger, coloured by type)
  are linked to their associated memory nodes (smaller, coloured by memory
  type). Supersession chains are shown as directed orange arrows. Supports
  pan (drag background), zoom (scroll wheel), node drag, click-to-highlight
  neighbours, and hover tooltips showing full memory content. Filters for
  session memories and retired memories can be toggled live without closing
  the graph.

### Removed

- **Hide summarized messages**: the "Hide summarized messages" checkbox
  introduced in v1.5.1 has been removed. The feature used SillyTavern's
  `hideChatMessageRange` which sets `is_system` on messages, excluding them
  from the LLM context window as well as hiding them visually. In practice
  this broke scene continuity - the summary captures broad strokes but loses
  immediate detail, causing the model to lose track of what just happened in
  the current scene. Users wanting a tidy chat history can use SillyTavern's
  Message Limit extension instead, which keeps a configurable number of recent
  messages without touching context.

### Fixed

- **Graph node drag causing orbital spin**: dragging a node and releasing it
  would send the graph into a sustained spinning orbit that took many seconds to
  settle. DAMPING raised from 0.88 to 0.90 and the reheat on drag-end lowered
  from 0.25 to 0.10 so the graph settles quickly after a drag without continuing
  to orbit.

- **XSS in Ollama model dropdown**: the model name dropdown for the memory LLM
  source was built via string interpolation into innerHTML, allowing a crafted
  model name returned by the Ollama API to inject markup. The list is now built
  using jQuery DOM construction so model names are always treated as text.

- **Retired memories included in continuity checker and compaction digest**:
  superseded memories were fed into the continuity checker's established-facts
  block and the compaction cross-tier digest without filtering. The checker could
  then flag contradictions against facts that had already been retired, and the
  compaction digest wasted token budget on outdated content. Both now filter by
  `!m.superseded_by` before including memories.

- **Null guard missing in `injectRepair`**: `injectRepair` wrote to
  `chatMetadata[META_KEY]` without first checking whether `chatMetadata` itself
  was set. In any context where chatMetadata had not yet been initialised the
  function would throw. A guard now returns early if `chatMetadata` is absent.

- **Arc-resolution race: stale indices after async model call**: the arc
  extraction loop captured integer indices into the `existing` arcs array to
  identify arcs to resolve, then performed async model calls. By the time the
  loop came to act on those indices, the array could have changed (e.g. a new arc
  was added from a parallel path), making the stored indices point at the wrong
  arcs. Resolution targets are now captured as arc objects before any awaits, and
  the arc list is re-fetched after async work completes with matching done by
  content rather than by index.

- **Cross-chat state corruption during extraction**: if the user switched chats
  while a multi-tier extraction pass was in progress, later tiers and metadata
  saves still completed against the original chat's data - writing session
  memories, arc updates, and summaries into the new chat's store. A
  `CHAT_SWITCHED` sentinel and `chatLoadId` capture now abort the extraction pass
  at each tier boundary and before any chatMetadata write if the chat has changed
  since extraction began. The same guard covers the group chat extraction path.

- **Unhandled rejections from fire-and-forget `updateLastActive` calls**: the
  three `updateLastActive()` call sites in the event handlers did not observe the
  returned promise. If `saveMetadata()` rejected (e.g. on a transient write
  error), the rejection was silently swallowed in some environments and surfaced
  as an unhandled-rejection warning in others. All three sites now attach
  `.catch(console.error)`.

- **`respondedThisRound` race in group chat wrapper**: `onGroupWrapperFinished`
  read `respondedThisRound` after its first `await`, by which point other group
  members' draft events could have already started mutating the set for the next
  round. The participant set is now snapshotted into `roundResponders` at the
  very start of the handler before any awaits, and all internal references use the
  snapshot.

- **Persistent arcs not cleaned from character store after group round**:
  when an arc resolved during a group round, it was removed from the chat-local
  arc list but the per-character persistent arc store was never updated, leaving
  the resolved arc to reappear in the next chat. After arc extraction completes in
  the group path, all responding characters' persistent arc stores are now pruned
  against the current arc content set.

- **Continuity repair injected to every character in a group round**: when
  auto-repair was enabled and a repair note was queued, `loadAndInjectRepair` was
  called for every character that drafted in the round, re-injecting the repair
  prompt for each one. The note is now injected only for the first character to
  draft in a round; subsequent characters call `clearRepair` instead so the
  one-shot note fires exactly once per round.

- **Group character selector staleness race**: the `change` handler on the group
  character selector called `injectMemories` and then `injectSessionMemories`
  across two awaits. If the user changed the selector again before the first await
  resolved, the second inject ran with stale selector state, clobbering the
  injection from the newer selection. The handler now captures the selected value
  at entry and bails after the first await if the selection has since changed.

- **Unified injection stale tier content after memory deletion**: when all
  memories of a tier were deleted or a tier was disabled, `injectUnified` still
  injected the previous content from its internal cache on subsequent passes.
  The cache was only updated when an injector wrote non-empty content, so
  intentional clears were silently ignored. Each tier injector now calls
  `invalidateUnifiedCache` alongside any empty `setExtensionPrompt` write,
  ensuring the unified block reflects the actual current state.

- **`/sm-search` named arguments silently ignored**: the slash command accepted
  `k` (result count) and `min` (minimum similarity score) as named arguments in
  its callback and help text, but the command definition omitted
  `namedArgumentList`. SillyTavern never parsed them - they fell through as part
  of the query string and defaults were always used regardless of what the user
  passed. `namedArgumentList` now declares both parameters with correct types and
  default values.

- **Short-term summary injected when auto-summarization is disabled**: disabling
  the compaction toggle suppressed new summary generation but did not clear the
  injection slot, so an existing summary continued to appear in every prompt.
  `injectSummary` and `loadAndInjectSummary` now clear the slot when
  `compaction_enabled` is false, matching the behaviour of every other tier
  toggle.

- **Embedding inactive notice**: a persistent amber notice now appears at the
  top of the Smart Memory settings panel whenever semantic embeddings are
  inactive - either because the toggle is off, or because an API call failed
  this session (meaning the model is enabled but unreachable). The notice
  explains that deduplication falls back to keyword matching and includes a
  "Set up embeddings" link that opens and scrolls to the deduplication section.
  It disappears automatically once embeddings are working.

- **Embedding test button**: a "Test connection" button in the Deduplication
  settings fires a small test call to the configured Ollama endpoint and shows
  an inline result - green "Connected" on success, or a descriptive error if
  Ollama is not running or the model is not installed.

- **Arc dedup now uses semantic embeddings**: arc deduplication previously used
  only Jaccard word overlap (threshold 0.4). Arc descriptions are full narrative
  sentences where different phrasing can describe the same unresolved thread -
  Jaccard misses these. Arc similarity now uses cosine similarity on embeddings
  (threshold 0.82) with Jaccard as fallback, matching the scene and session
  strategies. All arc operations (extraction, merge, promote, demote, delete)
  use the same semantic check.

- **Session dedup now uses semantic embeddings**: session memory deduplication
  previously used only a word-overlap ratio (intersection / max word count),
  which missed duplicate memories expressed with different phrasing. The
  primary check is now cosine similarity on embeddings (threshold 0.82),
  matching the scene dedup strategy. The word-overlap ratio is retained as a
  fallback when embeddings are unavailable. All texts are batched in a single
  embedding call so the overhead per extraction pass remains one request.

- **Session entity registry renamed from `entities` to `sessionEntities`**:
  the chat-scoped entity registry was stored as `chatMetadata.smartMemory.entities`,
  which was visually ambiguous next to the character-level `entities` field in
  extension_settings. It is now stored as `sessionEntities` to match the
  `sessionMemories` naming convention. Existing chats are migrated automatically
  on load (schema version 4 -> 5).

- **Confirmation dialogs now use SillyTavern's popup system**: all destructive
  action dialogs (Clear memories, Fresh Start, Clear session/scenes/arcs, Memorize
  Chat, Clear chat context, Read-only commit/discard) previously used the browser's
  native `confirm()`, which appears outside ST's overlay stack and ignores ST's
  theme. All dialogs now use `callGenericPopup` so they are styled consistently
  with the rest of ST's UI.

- **Unified injection cache leaked across chat changes**: switching chats while
  unified injection was enabled could carry stale tier content from the previous
  chat into the new one. The content cache is now cleared at the start of every
  chat change.

- **Session extraction biased toward one character in group chats**: session
  extraction passed one group member's long-term memories to the model as a
  deduplication hint, ignoring all other members. In group chats the hint is now
  suppressed entirely, since there is no single authoritative character.

- **Scene catch-up deduplication and minimum buffer**: the catch-up loop (used
  when first running Smart Memory on an existing chat) now checks new scene
  summaries against the last three stored scenes before appending, matching the
  deduplication logic in normal scene processing. A minimum message buffer
  (default 3, respecting `scene_min_messages`) is also enforced, preventing
  trivially short fragments from being summarized as scenes. Scene entries
  written by catch-up now include `source_memory_ids` for future traceability.

- **Scene dedup checked only the most recent scene**: the normal scene break
  path compared each new summary only against the immediately preceding scene.
  It now checks the last three stored scenes, catching slow-paced sessions
  where repeated descriptions accumulate without triggering a break.

- **Graph tooltip XSS**: entity and memory node labels were injected into the
  tooltip innerHTML without escaping, allowing a crafted memory content string
  to inject markup. All tooltip fields are now HTML-escaped before insertion.

- **Checkpoint and branch support via read-only mode**: Smart Memory now
  warns when a checkpoint or branch is created without read-only mode active,
  since long-term memories will continue forming and will not roll back if the
  user later switches to the checkpoint or branch. When read-only mode is
  disabled, a confirmation dialog asks whether to commit or discard the
  session. Commit runs full extraction (long-term, arcs, profiles) on the
  read-only window messages and keeps all session memories, treating the
  window as if it had always been active. Discard purges session memories and
  hides the window messages as before.

- **Session memories leaked from read-only sessions**: session extraction was
  not gated by read-only mode, so memories extracted during a read-only window
  were accumulating in session memory and feeding into character profiles and
  the entity registry. Session extraction is now suppressed while read-only
  mode is active (matching the existing long-term, arc, and profile gates).
  When read-only mode is disabled, any session memories that accumulated during
  the window (identified by timestamp) are purged before they can propagate
  further. The session entity registry is repaired in the same pass.

- **Read-only mode ghosts messages on disable**: when read-only mode is turned
  off, all messages generated during that window are automatically marked as
  hidden (`is_system`) so they are excluded from context and can never be
  picked up by future extraction passes. Multiple toggle cycles each ghost
  their own window independently. The start index for each window is stored
  in chatMetadata when read-only is enabled and cleared after ghosting.

- **"Exclude from long-term memory" renamed to "Read-only mode"**: the option
  is now described in terms of what you can do with it rather than its internal
  mechanism. The character arrives with all their memories and behaves normally;
  nothing from the chat is written back to their persistent state. Useful for
  trying out a risky scene before committing it, or for a consequence-free
  session that leaves the character's history untouched. The underlying fix
  (extraction suppressed, injection kept active) is described in the fix entry
  below.

- **Group character selector not updating on membership changes**: adding or
  removing a character from a group chat mid-session did not update the group
  character selector or token display until the next chat reload. Smart Memory
  now listens to the `GROUP_UPDATED` event and rebuilds both immediately.

- **Scene break heuristic tightened**: the sleep/wake pattern no longer fires
  on brief naps mid-scene - only on waking language that implies overnight
  passage (dawn/morning/light/sun variants). The time-skip pattern no longer
  fires on `that evening/morning` which was too broad and matched incidental
  references within the same scene.

- **Scene dedup now uses semantic embeddings**: scene break deduplication
  previously used only Jaccard word-overlap similarity, which failed to catch
  duplicate summaries when the heuristic fired multiple times on the same
  narrative event and the model described it with different wording each time.
  Deduplication now uses cosine similarity on embeddings (threshold 0.82) with
  Jaccard as a fallback when embeddings are unavailable (threshold raised to
  0.55). A minimum buffer length check (default 5 non-system messages) now
  also suppresses scene breaks that fire before the scene has had a chance to
  develop, which was the root cause of the duplicates.

- **Compaction summary reproducing injected memory context**: the compaction
  model would sometimes copy canon, profiles, or other injected memory content
  verbatim into the summary output, causing duplicate blocks in the prompt.
  Both the full compaction prompt and the update prompt now explicitly instruct
  the model to summarize only the actual roleplay exchanges and ignore any
  injected memory context already stored at other tiers.

- **Entity timeline timestamps showing "unknown"**: all memory entries in the
  entity timeline displayed "unknown" instead of a date because the `when`
  label only checked `valid_from` (message index, set only on superseding
  memories). Timestamps now fall back to the `ts` field (Unix ms, set on
  every memory at creation) formatted as a locale date/time string.

- **`generateRepair` returning undefined instead of null on non-string model
  output**: when the model returned a non-string value, `generateRepair` fell
  through with an implicit `undefined` return instead of the documented `null`.
  The return is now guarded with a `typeof note === 'string'` check so callers
  always receive either a trimmed string or `null`.

- **`savePersistentArcs` throwing when settings store is uninitialised**: if
  `extension_settings[MODULE_NAME]` or its `characters` sub-object had not yet
  been created, the function threw a TypeError on the first write. Both the
  outer settings object and the characters map are now created on demand before
  the write proceeds.

- **Oversized single item not capped by arc and scene token budget loops**: the
  `while (trimmed.length > 1)` budget loop in `injectArcs` and
  `injectSceneHistory` would leave a single oversized item uncapped when it
  alone exceeded the budget. Both functions now apply a hard proportional
  truncation after the loop so the injected text is always within the configured
  budget regardless of individual item size.

- **Arc summaries including the full scene history**: `generateArcSummary` fed
  all stored scene history into the summarisation prompt, causing bloated prompts
  and unfocused summaries on long chats. The scene history is now capped to the
  five most recent scenes.

- **Last-write-wins data loss in concurrent arc extraction paths**: `extractArcs`
  re-loaded the arc list once after the model call to avoid index-based races, but
  the race window extended through the async deduplication phase. A second re-load
  now occurs immediately before `saveArcs`, with a content-based merge so arcs
  added by any overlapping extraction path are preserved rather than overwritten.

### Changed

- **All lone and paired buttons are now full-width in the settings panel**: any
  button with nothing beside it, or two buttons side by side with nothing else,
  now expand to fill the available panel width (50/50 split for pairs). Previously
  buttons kept their intrinsic width, leaving large amounts of unused space to
  their right. Implemented via a shared `sm-btn-row` flex class applied to all
  affected button containers.

- **Embedding test button moved inside the Deduplication config block**: the
  "Test connection" button now sits below the "Keep model in memory" checkbox
  inside the Deduplication settings block, rather than floating above it. The
  result span now appears below the button as a sibling element rather than
  inline to its right.

- **Extraction prompts now explicitly prioritize physical anchors**: both the
  long-term and session extraction prompts have been updated to treat physical
  traits (appearance, scars, injuries, distinctive features, location layout,
  notable objects) as first-class captures rather than skipping them as
  transient. The long-term prompt adds physical traits to the prioritization
  block with a note that they anchor the continuity checker. The session prompt
  narrows its skip rule to genuinely transient state (wet sleeve, spilled food)
  and adds a positive `DO capture` directive for persistent physical anchors.

- **index.js split into three modules**: the 5000-line monolith has been split
  into `ui.js` (display and render functions), `settings.js` (default values,
  settings migration, and UI binding), and a trimmed `index.js` retaining only
  state variables, event handlers, and the jQuery init block. No behaviour
  changes; import graph is strictly one-way with no circular dependencies.

- **Memory graph pauses rendering when idle**: the force simulation render loop
  previously ran at 60 fps continuously while the graph overlay was open,
  regardless of whether anything was moving. The loop now stops once the
  simulation has settled and no interaction is in progress, resuming only when
  needed - hover entering a node, selection click, scroll zoom, filter toggle,
  or reset. This eliminates idle GPU usage on battery-powered machines.

- **Wrong import source for `loadArcSummaries` in `ui.js`**: the refactor
  accidentally imported `loadArcSummaries` from `canon.js` instead of
  `arcs.js`, causing a module load error on startup.

- **Top token bar not updating when switching group characters**: the bar
  stayed frozen at whoever last responded because the group character selector
  change handler did not call `maybeInjectUnified` after re-injecting
  character-specific tiers. In unified injection mode `updateTokenDisplay`
  reads a cached breakdown that is only refreshed by `injectUnified`, so the
  bar reflected stale data until the next message.

- **Entity merge and delete not persisting registry changes**: `persistAndRefresh`
  reloaded fresh copies from storage before saving, silently discarding the
  in-memory mutations made by `mergeEntitiesByName` and `deleteEntityById`.
  Both handlers now explicitly save the mutated registries and memory arrays to
  storage before `persistAndRefresh` runs.

- **Entity merge failing for same-name entities**: `mergeEntitiesByName`
  returned early when source and target names matched case-insensitively,
  blocking valid merges between two distinct entities that share a name but
  have different types (e.g. two "Whisperwood" entries - one Unknown, one
  Place). A new `mergeEntitiesById` function bypasses name lookup entirely and
  calls `mergeInRegistry` directly with entity IDs. The merge picker now also
  shows the entity type alongside the name so same-name targets are
  distinguishable.

- **Entity merge silently failing for cross-registry entity pairs**: when the
  source entity lived in the long-term registry and the target lived only in
  the session registry (or vice versa), both `mergeInRegistry` passes returned
  early because neither single registry contained both IDs. `mergeEntitiesById`
  now detects the cross-registry case and handles it by absorbing the source
  entity's name and aliases into the target, rewriting memory refs, and
  removing the source from its registry.

- **Model-confirmed supersession (method B)**: patterns alone cannot cover every
  way a fact can change in natural language ("confiscated", "hijacked",
  "embezzled", etc.). After pattern matching, any candidate that scored above
  the same-topic similarity threshold against an existing memory but had no
  pattern match is now sent to a narrow binary model prompt ("UPDATE or
  INDEPENDENT?"). The model makes the semantic judgment with minimal context -
  two sentences in, one word out - catching supersessions that patterns miss.
  B runs sequentially after the embedding pass and only fires when a suspicious
  pair exists; quiet extraction passes add zero extra model calls. Patterns
  remain as a no-cost first pass so B is not called for cases the patterns
  already resolve. Tested against five change categories (relationship, belief,
  physical, possession, allegiance) with all passing.

- **Supersession rarely firing for evolved facts**: two separate gaps prevented
  supersession from working in practice. First, the extraction prompts told the
  model not to duplicate existing memories but gave no guidance on how to
  express an update - the model would write "Alex and Finn are now lovers"
  rather than "Alex no longer distrusts Finn", so the detector never recognized
  it as replacing the old entry and both accumulated together. Both the
  long-term and session extraction prompts now explicitly instruct the model to
  use state-change phrasing when a known fact has evolved. Second, the
  state-change pattern list was too narrow - it required "now" to be followed
  by one of four specific verbs (lives/works/is/has) and matched "formerly" but
  not "former". Patterns now cover "are now / is now / can now / now \<any word\>",
  "former(ly)", "has since", "once was/believed/feared/had", physical recovery
  ("healed", "recovered"), possession loss ("lost his/her/the", "stole his/her",
  "was stolen/destroyed"), allegiance changes ("joined the", "left the",
  "defected", "abandoned"), and fate events ("was killed / captured / freed /
  promoted / betrayed / exiled") so a broad range of fact-update phrasings are
  correctly detected across relationship, belief, physical, possession, and
  allegiance changes. All five change categories were verified by running test
  prompts against the extraction model.

- **Memory lists not sorted by timestamp**: long-term and session memory lists
  in the Entity Registry panel displayed memories in insertion order (roughly
  extraction time), which did not reflect story chronology and appeared random
  when multiple extractions ran close together. Both lists now sort by the `ts`
  field ascending before rendering.

- **Short-term Extraction and Injection section headers visible in simple mode**:
  two `<p class="sm-section-title">` headers in the Short-term Memory section
  were missing the `sm-advanced-only` class, so they remained visible in simple
  mode even though all their sibling controls were correctly hidden. Both headers
  now carry `sm-advanced-only` and hide with the rest of the advanced controls.

- **Profile B-only controls in Continuity Checker had no visible indication**:
  the "Auto-check after each response" and "Auto-repair contradictions" checkboxes
  were grayed out and non-interactive on Profile A but carried no label explaining
  why. The "Also regenerate profiles every N messages" slider in the Profiles
  section had the same issue. All three now display a small inline "Profile B"
  badge so users immediately understand the controls are gated to the hosted
  profile, without needing to hover the tooltip.

- **Self-supersession chains in graph**: when a newly extracted memory had
  nearly identical content to an existing one but also contained a state-change
  marker, the supersession linker could produce a chain where a memory retired
  itself - appearing as two identical nodes connected by an arrow in the graph.
  Two guards added: `batchVerify` now treats identical-content pairs as
  duplicates regardless of state-change markers, and the supersession linking
  step verifies that the new and old memories are distinct objects with
  different content before writing the chain.

- **Read-only session commit dialog referenced wrong button labels**: the
  confirmation popup described the choices as "OK" and "Cancel" but the
  `POPUP_TYPE.CONFIRM` dialog renders "Yes" and "No" buttons.

- **Force graph not following the active SillyTavern theme**: the canvas
  renderer used fully hardcoded colors (`#12121e` background, `#ffffff`
  labels, `#8899aa` link edges, `#d4905b` supersession arrows). A
  `getGraphTheme()` helper now reads `--SmartThemeBlurTintColor`,
  `--SmartThemeBodyColor`, `--SmartThemeEmColor`, and
  `--SmartThemeQuoteColor` at render time so the graph matches any ST
  theme without needing to reopen it. The card, toolbar, tooltip, and
  legend borders were updated from hardcoded values to the same CSS
  variables.

- **Graph filter toggle labels and "Show retired memories" button
  wrapping**: the "Session" and "Retired" filter toggles in the graph
  toolbar, and the "Show retired memories" / "Hide retired memories"
  button in the Long-term Memory panel, could wrap to multiple stacked
  lines when the container was narrow. Both now have `white-space: nowrap`
  to stay on a single line.

## [1.5.1] - 2026-04-24

### Fixed

- **Arc summaries stored without source backlinks**: resolved arcs were saved
  with empty `source_scene_ids` and `source_memory_ids` arrays even though
  the scene timestamps and memory ids were already computed for the prompt
  context. These fields are now populated so future traceability features
  have correct backlinks to the scenes and memories the arc drew from.
- **Canon token-budget trim ignored when no sentence boundary found**: the
  trim loop broke immediately on canon text with no period (e.g. bullet-only
  output), silently returning over-budget content. A proportional character-
  count fallback now applies when no period is found.
- **Profiles trim loop could leave partial sections**: the budget trim in
  profile injection used string replacement, which could leave a partial
  section in place if the same text appeared more than once. Trimming now
  rebuilds the text from a filtered sections array.
- **Profile schema not migrated before group chat reads on load**: the
  selected character's data container was read (for injection and UI) before
  any migration ran in the group chat load path. The selected character is
  now migrated immediately after the group selector is populated, consistent
  with the solo path.
- **Migration guard did not detect in-place mutations on nested objects**: the
  non-destructive assertion used a shallow reference snapshot, so a step that
  mutated a nested array in place would pass undetected. A `structuredClone`
  deep snapshot is now taken before each step.
- **AI scene break detection silently swallowed errors**: a model failure was
  indistinguishable from a clean "not a scene break" result with no log entry.
  Errors are now logged before returning false.
- **Continuity repair save promises not observed**: `injectRepair` and
  `clearRepair` called `saveMetadata()` without handling the returned promise.
  Unhandled rejections are now caught and logged.
- **Recap overlay persisting across chat switches**: switching to a different
  chat while the "Previously on..." modal was still open left it blocking the
  input area until the next AI response dismissed it. The overlay is now
  removed immediately when a chat switch begins.
- **Recap from wrong chat appearing after rapid switch**: if the user switched
  chats before a slow recap generation finished, the completed recap could
  appear over the new chat. A load-identity check now discards the result if
  the chat changed while generation was in progress.
- **Continuity repair not replayed in group chats**: a pending repair note
  stored in chatMetadata was never re-injected when returning to a group chat,
  leaving the repair slot empty until the next manual continuity check. The
  group chat load path now calls `loadAndInjectRepair` alongside the other
  restore steps.
- **Migration v3 crash on pre-1.5.0 chats with profiles**: the schema migration
  that restructures profiles from a flat object to a per-character map threw an
  assertion error when the old flat key was deleted, causing Smart Memory to
  silently fail to initialise on any chat that had profiles generated before
  v1.5.0. The migration runner now supports declared deletions for steps that
  intentionally drop regenerable cache.
- **Canon auto-regeneration firing on every extraction pass**: on Profile B,
  canon was regenerated once per extraction batch whenever the chat had two or
  more arc summaries - not only when a new arc resolved. Canon now regenerates
  only when the arc summary count increases during an extraction pass. Also
  fixes a group chat ordering bug where the canon check ran before arc
  extraction and could never react to an arc closing in the current round.

## [1.5.0] - 2026-04-24

### Added

- **Continuity auto-check toggle**: new checkbox in the Continuity Checker section
  to disable the automatic check that Profile B runs after every response. Previously
  the only way to stop it was to switch to Profile A entirely. The toggle defaults to
  on so existing behaviour is unchanged.
- **Group chat per-character extraction window (Phase 2)**: long-term extraction
  now filters the message window to each character's own messages plus user
  messages before calling the extraction model. Previously all characters in a
  round received the same unfiltered window, relying solely on the prompt
  instruction to limit scope. The raw window is also scaled by character count
  so each character still gets roughly 20 messages of context after filtering.
- **Canon gets its own injection slot**: canon is now injected via a dedicated
  `smart_memory_canon` slot instead of overwriting the short-term summary slot.
  Both tiers coexist independently - the rolling summary covers recent events
  while canon covers the broader character history. A new Canon section in the
  settings panel provides an editable textarea, injection budget, template, and
  position controls. Canon requires at least one resolved arc summary (previously
  two) and is available as soon as the first arc closes. On Profile B, auto-canon
  also triggers after the first arc summary rather than the second.

### Fixed

- **Spurious recap on chat switch**: switching away from a chat and back within
  the recap threshold could trigger the recap popup again. `updateLastActive` was
  using a debounced metadata save, so the updated timestamp sometimes did not
  reach disk before the switch. Changed to an immediate save so the "I was here"
  timestamp always persists before the user can leave.
- **"No character loaded" when clicking buttons after switching group chats**: ST
  fires both `CHAT_CHANGED` and `CHAT_LOADED` when switching chats, which could
  cause a second `onChatChangedImpl` run to reset `selectedGroupCharacter` to null
  while the selector DOM still showed a character. Any button click during the
  brief async window before `updateGroupCharSelector` re-set the value would
  produce "No character loaded". `getSelectedCharacterName` now falls back to the
  DOM selector value in group chats when the module variable is temporarily null.
- **Character and World profiles are now per-character in group chats**: profiles
  were previously stored in a single chat-wide slot, so in group chats each
  generation pass overwrote the previous character's profile. Profiles are now
  keyed by character name in `chatMetadata`. Switching the character selector in
  the settings panel immediately shows the correct character's profile, and each
  group member's profile is injected independently when they draft a response.
  Existing chats with the old flat profile structure are automatically migrated
  (the old entry is dropped and regenerated on the next extraction pass).
- **Group chat token display correct on initial load**: opening a group chat no
  longer shows the wrong character's token bars. The root cause was that
  `onGroupMemberDrafted` called `updateTokenDisplay()` after swapping injection
  slots to the generating character (including the Expressions extension's quiet
  generate that fires automatically on chat open). The token display is now only
  updated at the end of `onGroupWrapperFinished`, after injection slots are
  restored to the selected character.
- **Group chat long-term extraction now fires with correct character list**: the
  Expressions extension fires a quiet generate after every real round, which goes
  through the full group wrapper event chain. `GROUP_WRAPPER_STARTED` was clearing
  `respondedThisRound` for those quiet rounds, erasing the real round's participant
  list before extraction could loop over it. `GROUP_WRAPPER_FINISHED` was also
  incrementing the extraction counter for quiet rounds, so the counter could reach
  the threshold from inside a quiet wrapper when the participant set was already
  empty. Both handlers now check the event `type` and return immediately for
  `type === 'quiet'`, keeping the counter and participant tracking in sync with
  actual story progress.

## [1.4.0] - 2026-04-20

### Added

- **Graph schema foundation**: every memory (long-term and session) now carries a
  full set of graph fields alongside the existing content fields. New fields:
  `id` (stable UUID), `source_messages` (chat message ids that evidence the
  memory), `entities` (entity ids referenced), `time_scope` (scene/session/arc/global),
  `valid_from` / `valid_to` (message indices marking when the memory became and
  stopped being true), `supersedes` / `superseded_by` (links to replaced and
  replacement memories), and `contradicts` (ids of unresolved conflicting memories).
  These fields are the foundation for supersession tracking, entity linking, hybrid
  retrieval, and the timeline view - none of that logic is active yet, but the
  schema is in place for all of it.
- **Entity registry storage**: two entity registries introduced following the schema
  from the memory graph design. Persistent entities live in
  `extension_settings.smart_memory.characters[name].entities`; session-scoped
  entities live in `chatMetadata.smartMemory.entities`. Both are initialised as
  empty arrays during migration and managed via helpers in `graph-migration.js`.
- **graph-migration.js**: new module owning the migration pass and entity registry
  CRUD. `runGraphMigration()` is version-gated (`graph_schema_version` in
  extension_settings) and runs once on the first chat load after upgrade. It
  backfills all graph fields on existing memories non-destructively, initialises
  entity registries, and writes the version marker. Subsequent loads are a fast
  no-op.

- **Entity extraction**: the long-term and session extraction prompts now instruct
  the model to tag memories with an optional `:entity=Name1,Name2` field inside the
  bracket. Named characters, places, and objects encountered in chat are recorded in
  a per-character entity registry (extension_settings) and a per-session entity
  registry (chatMetadata). Each memory's `entities` field is populated with the
  stable ids of the entities it references. The normalizer uses case-insensitive
  exact matching against canonical names and recorded aliases, so variant spellings
  seen across sessions collapse to the same entity over time.
- **Entity-resilient tag parser**: `parseExtractionOutput` and `parseSessionOutput`
  now capture all bracket modifiers as a single string and extract score, expiration,
  and entity names independently. This is resilient to local models reordering
  optional fields rather than failing silently when the order doesn't match a fixed
  regex pattern.

- **Supersession detection**: when a new memory candidate describes a state
  change on the same topic as an existing memory ("no longer", "moved to",
  "became", etc.) rather than just paraphrasing it, the old memory is now
  retired rather than treating the new one as a duplicate. Retired memories
  are kept in storage for history but excluded from injection and extraction
  context. The superseding memory records which old entry it replaced via
  `supersedes` / `superseded_by` links.

- **Character and world profiles**: a new `profiles.js` module generates
  compact state snapshots (character goals and emotional state, world context,
  relationship matrix) from stored memories in a single model call after each
  extraction pass. Profiles are stored in `chatMetadata` and injected via a
  dedicated slot. Stale profiles are regenerated non-blocking on chat load.
  The settings panel includes an enable/disable toggle, a staleness threshold
  slider, a manual "Regenerate Profiles Now" button, and a read-only display
  of the current profiles.

- **Supersession indicators in UI**: retired memories are hidden by default in both
  the session and long-term memory lists. A "Show retired memories" toggle reveals
  them. Each retired entry shows a "retired" badge and a "→ superseded by" link
  that scrolls to and highlights the replacement memory. The edit button is hidden
  for retired entries (delete still permitted for manual cleanup).
- **Contradiction warning badges**: memories with unresolved `contradicts` links now
  show a yellow warning indicator with a tooltip directing the user to run the
  continuity checker. Applies to both session and long-term memory lists.
- **Entity registry panel**: a new collapsible "Entity Registry" section in the
  settings panel lists all extracted entities (character, place, object, faction,
  concept) with type badges, memory counts, and last-seen message index. Combined
  from both the long-term (extension_settings) and session (chatMetadata) registries.
- **Per-entity timeline view**: clicking the timeline button on any entity row opens
  a CSS-only vertical timeline of memories involving that entity, ordered by
  `valid_from`, with retired entries shown in muted style. The timeline toggles - a
  second click collapses it.
- **Hardware profile override setting**: a new "Hardware profile" select lets users
  override the auto-detected profile. Auto-detection uses the configured memory
  source: Ollama or WebLLM select Profile A (minimal model calls, heuristic-only
  retrieval signals); Main API or OpenAI Compatible select Profile B (richer
  extraction, all retrieval signals active). A descriptive label shows the active
  profile and updates when the source changes.
- **Three-layer summarization**:
  - Layer 1: each scene entry now carries `source_memory_ids`. After session
    extraction, newly-created memory ids are linked to the most recent scene via
    `linkMemoriesToLastScene()` in `scenes.js`.
  - Layer 2: when arc extraction marks an arc as resolved, `generateArcSummary()`
    is called before removing the arc. It generates a 3-5 sentence narrative
    paragraph from the arc content, recent scene summaries, and linked session
    memories. Arc summaries are stored in `chatMetadata.arcSummaries` with
    `source_scene_ids` and `source_memory_ids` fields for layer 3 use.
  - Layer 3: a new `canon.js` module generates a stable per-character narrative
    document (who they are, what has happened, current state) from resolved arc
    summaries and high-importance long-term memories. Canon is stored in
    `extension_settings` and persists across sessions. It injects via its own
    dedicated slot (`smart_memory_canon`) so it coexists with the short-term
    summary rather than replacing it. A dedicated Canon section in the settings
    panel provides an editable textarea, injection budget, template, and position
    controls. Requires at least one resolved arc summary. Manual trigger only on
    local hardware.

- **Model-classified entity types**: the extraction prompt now asks the model to
  classify each extracted entity as `character`, `place`, `object`, `faction`, or
  `concept` using a `Name/type` inline format (e.g. `entity=Alex/character,Kael/character`).
  The keyword-heuristic approach that tried to guess type from a word list has been
  removed entirely - it could not handle invented names or novel RP settings. Type
  badges in the entity panel now reflect the model's classification rather than a
  best-guess fallback.
- **Embedding model used for consolidation and arc relevance**: `reconcileTypeEntries`
  (consolidation overlap) and `hybridPrioritize` (arc relevance scoring) now call the
  embedding model for semantic similarity where previously Jaccard word-overlap was
  used. Jaccard remains the fallback when embeddings are unavailable. The embedding
  model is tiny enough to run on CPU and does not compete with the main model for VRAM.
- **Profile B behavioral gates**: `batchVerify` deduplication thresholds are now
  profile-dependent. Profile B (hosted models) uses higher duplicate floors
  (0.85 / 0.91 semantic, 0.68 / 0.78 Jaccard) so nuanced memories from powerful
  models are less likely to be incorrectly rejected, and a lower same-topic threshold
  (0.52 / 0.38) to catch more supersession candidates. Profile B also auto-regenerates
  the canon summary after each arc extraction pass when at least one arc summary
  exists - no manual button needed.
- **Profile settings controls**: the Character and World Profiles section in the
  settings panel now includes a live token count showing how many tokens the current
  profiles are injecting, a budget slider, and injection position/depth/role controls.
- **Profiles added to Memorize Chat flow**: after Memorize Chat completes, character
  and world profiles are regenerated and injected so they immediately reflect the
  memories just built.
- **Diversity floor in hybrid retrieval**: `hybridPrioritize` now applies a
  post-sort promotion pass that moves the best entry of each required type to the
  front of the output, regardless of its raw hybrid score. Without this, a cluster
  of high-scoring entries of the same type could dominate the injected list and push
  critical types to the bottom where the model treats them as lower priority. Floor
  types: long-term uses `relationship` + `fact`; session uses `development` + `scene`.
- **Hybrid retrieval scoring**: memory injection now ranks memories by a
  weighted blend of four signals: utility score (existing importance/durability
  composite), entity overlap (fraction of memory's entities mentioned in the
  current turn), arc relevance (Jaccard overlap with open arc content), and
  temporal proximity (how closely the memory's time scope matches the current
  moment). Entity names are extracted from the last 1-2 messages via lightweight
  regex with no model call. The scorer runs on real AI response turns; plain
  priority ordering is used on chat load where there is no current turn to read
  from. Semantic similarity via embeddings is noted as a future enhancement.
- **Adaptive token budget allocation per turn type**: `classifyTurn` uses
  lightweight regex on the last AI message to classify the current turn as
  dialogue, action, transition, or intimate. `adaptiveBudgets` then shifts
  token budgets across tiers using per-type multipliers - for example, dialogue
  boosts long-term and profiles while reducing scenes; action boosts session and
  scenes; intimate boosts session and profiles while reducing arcs. Total budget
  is preserved - if adjusted totals exceed the base, all tiers are scaled down
  proportionally. Budgets are patched for the extraction/injection pass then
  restored to user-configured values in a finally block.
- **Retrieval and budget unit tests**: targeted Jest tests for `hybridScore`,
  `hybridPrioritize`, `applyBudgetMultipliers`, `classifyTurn`, and
  `reconcileTypeEntries` in `memory-utils.js`. These cover the retrieval signal
  weighting and adaptive budget logic to guard against regressions.
- **Entity type editing**: clicking any entity's type badge in the entity panel opens
  an inline picker listing all six types (character, place, object, faction, concept,
  unknown). Selecting one updates the entity in both the long-term and session
  registries immediately.
- **Entity merge**: each entity row now has a merge button. Clicking it opens a
  dropdown of all other entity names; selecting a target merges the source into it.
  The source's canonical name and aliases become permanent aliases on the target, so
  future extractions that mention the source name (e.g. "Rod") automatically resolve
  to the merged entity (e.g. "Roderick") without any further manual action.
- **Character card seeding**: on every chat load and character change, the active
  character's name is pre-populated in the long-term entity registry if not already
  present. The main character now benefits from entity overlap scoring from the first
  message rather than only appearing after the extraction model first tags them.
- **Entity delete**: each entity row in the entity panel now has a trash button.
  Clicking it removes the entity from both the long-term and session registries and
  scrubs its id from all memory entities arrays. Useful for cleaning up noise entries
  (generic nouns the model tagged against instructions) without having to wipe the
  whole registry.
- **Entity registry and profile lifecycle**: Forget This Chat clears the session
  entity registry and character/world profiles. Fresh Start clears profiles from
  both the UI and the token injection slot. The session entity registry is also
  cleared on chat clear and after Memorize Chat runs to prevent stale ids
  accumulating across rebuilds.
- **Entity panel merges registries by canonical name**: the entity panel combines
  long-term and session registries by canonical name (case-insensitive) rather than
  by UUID. Because the two registries are independent stores, the same entity could
  have different UUIDs in each. Merging by name produces one row per real entity
  with combined `memory_ids` from both registries so the timeline is complete.
- **Entity registry reconciliation and orphan pruning**: session consolidation now
  calls `reconcileEntityRegistry` after compaction, matching the long-term path.
  `reconcileEntityRegistry` also prunes entities whose `memory_ids` array is empty
  after reconciliation - these arise from priority eviction or the pronoun edge case
  and contribute nothing to retrieval or the panel.
- **w5 turn-similarity signal in hybrid retrieval**: `hybridScore` now includes a fifth
  signal - cosine similarity between the memory content and the last AI turn text. Memories
  that closely match the current topic score higher and surface first in injection. The weight
  is profile-dependent: `w5 = 0.2` on Profile A (local), `w5 = 0.6` on Profile B (hosted).
  The turn text is embedded in the same batch call already used for arc relevance, so there
  is no extra API round-trip. Callers pass `lastTurnText` and `w5` in the `hybridPrioritize`
  context; `w5 = 0` (the default) disables the signal entirely, making the change
  backward-compatible for any caller that does not provide it.
- **Profile B auto-continuity check**: on Profile B (hosted models), the continuity
  checker now runs automatically after every AI turn without requiring a button click.
  A badge in the settings panel header shows the result: "clean" (fades after 4 s)
  or "N conflicts" (stays visible until the next check). If **Auto-repair
  contradictions** is enabled and issues are found, a repair note is queued for the
  next AI response exactly as the manual path does. Runs fire-and-forget so it does
  not delay the event handler. Profile A (local hardware) is unaffected - manual-only
  as before.
- **Scheduled profile regeneration (Profile B)**: a new "Also regenerate every N
  messages" slider in the Profiles section lets Profile B users keep profiles fresh
  between extraction passes. Set to a positive value (e.g. 5) to regenerate profiles
  every N AI messages even when extraction has not fired. 0 (default) retains the
  existing behaviour: profiles only regenerate on extraction passes and on chat load
  when stale. Fire-and-forget - does not block the event handler. Profile A is
  unaffected (profiles already regenerate on each extraction pass there).

- **`/sm-search` slash command**: search all active memories (long-term and session)
  by semantic similarity. Type `/sm-search the ritual` in the chat input and a popup
  shows the top matching memories with tier labels (long-term / session), type badges,
  content, and a similarity percentage. The optional named argument `k` controls the
  result count (`/sm-search k=20 the ritual`; default 10, max 50). Embeddings are
  used when available; Jaccard word-overlap is the fallback so the command works even
  without an embedding model configured.
- **Verbose logging setting**: a new "Verbose logging" checkbox in the Developer
  section of the settings panel gates all operational extraction, consolidation,
  migration, and scene detection progress messages. When off (default), only errors
  (`console.error`) appear in the browser console. When on, the full `[SmartMemory]`
  log stream is visible - useful for debugging extraction quality or migration issues.

- **Per-memory confidence decay**: memories that are not re-extracted over successive
  passes gradually lose confidence while memories that keep appearing in new text are
  reinforced. Each extraction pass `batchVerify` now returns a `confirmed` set
  containing the ids of existing memories whose content was re-extracted as a near-
  duplicate candidate - indicating the model still sees that fact as true. Confirmed
  memories receive a +0.05 confidence boost (capped at 1.0) and their unconfirmed
  counter resets to zero. Non-confirmed active memories increment an `unconfirmed_since`
  counter; once it reaches 10 consecutive unconfirmed passes the memory's confidence
  decays by 0.02 per pass down to a floor of 0.3. `memoryUtilityScore` already uses
  confidence as a factor (max 25 points), so decayed memories naturally sort lower
  and are evicted first by `trimByPriority` when the memory cap is reached - without
  needing an explicit retire step. Importance is never decayed: memories judged
  important due to narrative intensity remain so regardless of how long ago they
  occurred. Both `confidence` and `unconfirmed_since` are new graph fields defaulted
  to `1.0` / `0` in `applyGraphDefaults` and backfilled via schema migration v2.

### Fixed

- **Embedding failure is now surfaced to the user**: when the embedding API call
  fails (model unreachable, wrong URL, Ollama not running), a one-shot toastr
  warning is shown so the user knows deduplication is falling back to keyword
  matching. Previously the error was silently swallowed and the only symptom was
  reduced deduplication quality.

- **Arc deduplication on extraction**: each extraction pass now compares new arc candidates
  against existing arcs using Jaccard word-overlap (threshold 0.4). Candidates that are
  semantically near-identical to an existing arc are dropped rather than appended. A cleanup
  pass also runs on the stored arc list itself each extraction cycle, so duplicates that
  accumulated before this fix are removed on the next extraction. Previously the same story
  thread (e.g. an unresolved promise) could appear three or more times with slightly different
  phrasing because the model re-extracted it each pass.
- **Arc injection budget default raised from 400 to 700 tokens**: the adaptive budget applies
  a 0.8x multiplier to arcs during intimate scenes, bringing a 600 token budget down to 480.
  With 10 verbose arcs totalling ~530 tokens, this caused the oldest arc to be silently
  excluded from injection. 700 tokens (effective 560 at 0.8x) provides sufficient headroom.
  Existing installs with the old default (200 or 400) are migrated automatically on load.

- **Adaptive budget values persisted to disk during extraction**: `saveSettingsDebounced`
  was called inside the extraction try block while the per-turn-type multipliers were still
  patched into `settings`. Ollama LLM calls take several seconds - well past the 1000 ms
  debounce delay - so the debounce fired and wrote the temporary adapted values to disk as
  if they were user-configured. On the next chat load the user-set budgets were gone. The
  call is now in the finally block after the originals are restored via `Object.assign`,
  so only the user-configured values are ever persisted.

- **Recap popup clipped off the top of the screen on mobile**: the overlay used
  `align-items: center`, which centers the card relative to the full CSS viewport
  height. On mobile, browser chrome (address bar, navigation bar) reduces the
  visible area below what `100vh` reports, so a centered card overflows upward and
  the top is unreachable. The overlay is now `align-items: flex-start` with
  `overflow-y: auto` and `padding: 16px`. The card uses `margin: auto` to center
  itself when it fits, and falls back to top-aligned with overlay scrolling when it
  does not - making the full popup reachable on all screen sizes.

### Changed

- **Recap modal styling moved to `style.css`**: the away recap overlay, card, and
  content elements previously used jQuery inline `.css({...})` calls (~50 lines of
  JS-embedded styling). All styles are now in CSS classes in `style.css`, consistent
  with the rest of the extension's UI components. No visual change.

- **`getHardwareProfile()` hoisted out of inner verification loop**: the profile
  lookup was called once per `(candidate, existing)` pair inside `batchVerify`.
  The profile cannot change mid-pass, so it is now computed once above the outer
  loop. In large-chat catch-up with many candidates and existing memories, this
  eliminates proportional redundant lookups.

- **`similarity.js` extracted from `embeddings.js`**: `cosineSimilarity`, `jaccardSimilarity`,
  `STATE_CHANGE_PATTERNS`, and `hasStateChangeMarker` moved to a new file with no SillyTavern
  runtime dependencies. `reconcileTypeEntries` and `hybridPrioritize` in `memory-utils.js`
  now accept an optional `embedFn` parameter instead of importing `getEmbeddingBatch` directly.
  No behaviour change at runtime; the `memory-utils.test.js` suite now runs fully under
  `node --test` (previously blocked by the ST import chain).

- **Per-container schema versioning replaces global migration flag**: each data
  container (per-character store, per-chat block) now carries its own
  `schema_version` field. Previously a single global `graph_schema_version` flag
  tracked whether migration had run at all, making it impossible to tell whether
  any specific container was at the current schema and leaving no path for
  incremental future migrations. Migration steps are registered by version number
  in `CHARACTER_MIGRATIONS` and `CHAT_MIGRATIONS` maps in `graph-migration.js`.
  The runner applies all steps from `(stored_version + 1)` through
  `SCHEMA_VERSION` in order. Adding a future migration requires only incrementing
  `SCHEMA_VERSION` and adding a numbered entry to the relevant map.
- **Consistent red tint on all destructive action buttons**: delete buttons in
  the long-term memory list, session memory list, story arcs list, and entity
  registry now all share the same `#c06060` colour fading to `#e07070` on hover,
  with `opacity: 0.6` at rest. Previously the entity delete was red while all
  others had no colour.
- **Unknown default type for unclassified entities**: new entities whose type the
  model did not classify now receive type `unknown` (grey badge with `?` icon)
  instead of `character`. This makes extraction noise visible at a glance rather
  than hiding it behind a plausible-looking label. Type has no effect on retrieval
  scoring - only the entity name matters for overlap detection.
- **Extraction prompt tightened to exclude generic nouns**: both the long-term and
  session extraction prompts now explicitly instruct the model to tag only
  named/proper entities, not generic nouns (whiskey, sword, horse). Named examples
  (Jack Daniel's, Excalibur, Shadowmere) clarify the intended boundary. Reduces
  noise entries in the entity registry from local models that over-tag.
- **Entity links survive consolidation when content uses pronouns**: after a
  consolidation pass, the merged memory may use "she" or "he" instead of an
  entity's name. `reconcileTypeEntries` now carries the base entry's `entities`
  array forward into the promoted entry, and `reconcileEntityRegistry` pass 2
  checks `mem.entities.includes(entity.id)` alongside content substring matching,
  so the registry re-links by direct ID rather than guessing from text.
- **Compaction prompt no longer uses analysis scaffolding**: the `<analysis>` block with
  its `[Your analysis ensuring all sections are covered accurately]` placeholder has been
  removed. Models ignored the XML tags and wrote inline bracketed prose that leaked into
  the stored summary. The prompt now asks for the summary directly inside `<summary>` tags
  with the nine section headings as the output template. The update prompt's
  `[Updated summary here]` placeholder is replaced with the section skeleton for the same
  reason.
- **formatSummary strips preamble before numbered sections as a last resort**: if the model
  omits XML tags entirely, the parser now strips any content before the first `1.` at the
  start of a line rather than returning the raw string including the preamble.
- **Scene break AI detection reworked with prior context and clearer rules**: the detection
  prompt now receives the preceding AI message alongside the current one so the model can
  distinguish a continuation from a genuine transition. The prompt also explicitly lists
  what counts as a new scene (time passage, location change, hard narrative break such as
  portal or loss of consciousness) and what does not (combat or drama in the same continuous
  moment, emotional beats within the same encounter). Previously the model was given a single
  message with no context, causing it to answer YES to dramatic action sequences that were
  part of an ongoing scene and NO to dawn/intimacy transitions it could not recognise without
  knowing what came before.
- **Scene break heuristic now detects dawn/sleep/wake transitions**: added two new pattern
  groups - dawn/dusk (`as dawn broke`, `as night fell`, etc.) and sleep/wake (`woke to find`,
  `stirred from sleep`, etc.). Previously only time skips and location arrivals were caught,
  so transitions into intimate or rest scenes were never detected as scene breaks.
- **Scene deduplication on storage**: before appending a new scene summary, the Jaccard
  similarity between the new summary and the most recent stored scene is checked (threshold
  0.5). If they describe the same event in different words the new entry is dropped. Prevents
  multiple near-identical entries accumulating when the heuristic fires more than once during
  the same narrative event.
- **Consolidation prompts use concrete examples instead of template lines**: both the
  long-term and session consolidation prompts previously used format illustration lines
  like `[fact:2:permanent] The memory entry here.` as output examples. Models copied
  these literally into their output, injecting placeholder text into memories and session
  context on every consolidation pass. Replaced with fictional named examples that cannot
  be mistaken for valid output to copy.
- **Arc extraction output format uses concrete examples instead of template lines**:
  the output format description previously used lines like
  `- [arc] A newly introduced unresolved thread not already in the existing arcs above.`
  as format illustrations. Models copied these literally into their output, producing two
  identical placeholder entries on every extraction pass. The format section now uses
  fictional named examples (`[arc] Mira swore revenge...`) that cannot be mistaken for
  valid output to copy.
- **Arc extraction prompt restructured to prevent false resolves and annotation errors**:
  the existing arcs section is now labelled "read-only context - do not copy, annotate,
  or re-output these" to prevent the model from annotating existing entries inline instead
  of producing its own output list. Output instructions now explicitly name two line types
  ([arc] for new threads, [resolved] for explicitly closed ones) with a clear rule that a
  related revelation does not count as a resolution. Previously the model would mark arcs
  resolved based on thematic inference rather than explicit closure in the conversation.
- **Consolidation prompt rewritten as a step-by-step decision tree**: both the
  long-term and session consolidation prompts now guide the model through an
  explicit four-step process (find closest match, drop if no new information,
  merge if same subject with new detail, keep as new if no match). The previous
  free-form DUPLICATE/UPDATE/NEW labels were ambiguous enough that models
  consistently treated all entries as NEW rather than merging or dropping. The
  new wording also adds a concrete SAME SUBJECT example to prevent the ranger/ranger
  false-NEW pattern. Verified improvement on both long-term and session consolidation
  tasks.
- **Apostrophe normalization in entity lookup**: `findEntityByName` now normalises
  typographic apostrophes (U+2019) and modifier letter apostrophes (U+02BC) to plain
  ASCII before comparison. Previously "Jack Daniel's" (typographic) and "Jack Daniel's"
  (ASCII) were treated as different names, silently creating a duplicate entity instead
  of matching the existing one.
- **Memory save no longer clobbers entity registry**: `saveCharacterMemories` now
  spreads the existing character object before writing the memories array, so the
  entity registry and any future per-character fields stored alongside memories are
  preserved across saves.
- **Extraction cap is now profile-dependent**: the per-type extraction cap in
  `longterm.js` was previously hardcoded at 2 entries per type per pass for all
  users. It is now 4 on Profile B (hosted models) and 2 on Profile A (local
  hardware). Profile B models rarely over-fire on a single type, so the higher cap
  lets them produce more diverse memories in a single pass without throttling.
- **Migration non-destructiveness structurally enforced**: `applyMigrations` in
  `graph-migration.js` now calls `assertNonDestructive` after each step runs.
  The helper recursively verifies that no pre-existing field was deleted or
  overwritten by the step; it throws with a descriptive path if any violation is
  detected. This enforces the CLAUDE.md rule ("steps must be non-destructive -
  never delete or overwrite existing field values, only add missing ones")
  structurally rather than relying solely on code review.

---

## [1.3.0] - 2026-04-12

### Fixed

- **Summary context overflow**: when using Ollama or an OpenAI-compatible source,
  the summarization path sent the entire chat history as prior messages regardless
  of length. On a long RP this easily overflows a local model's context window,
  producing garbled or repetitive summaries. Prior messages are now trimmed to the
  most recent content that fits within 60% of the configured context size, keeping
  the recent tail that short-term memory is actually meant to capture.
- **Catch-up context overflow**: catch-up chunked by message count (20 messages)
  regardless of message length. Long AI responses in active roleplays easily pushed
  a single chunk past a local model's context window, causing incoherent or
  repetitive extraction output. Chunks are now built by token budget (35% of the
  configured context size) with the message count as a hard cap, so each chunk
  fits comfortably within the available context once prompt overhead is added.
  The budget scales automatically with the user's context size setting.
- **Scene and recap output pollution**: the scene summary and away recap prompts
  were missing a closing directive, allowing some models to append notes or
  disclaimers after the requested text. Both prompts now explicitly instruct the
  model to output only the summary text with no commentary.
- **Compaction firing every turn**: once a chat exceeded the configured threshold,
  compaction was re-triggered on every single AI response because the total chat
  token count always remained above the percentage (compaction summarizes but does
  not delete messages). The threshold now measures only the unsummarized portion of
  the chat (messages after `summaryEnd`) so the trigger resets after each compaction
  and only fires again once enough new content has accumulated.

### Added

- **Inline memory editing**: every long-term memory, session memory, and story arc
  entry now has a pencil button. Clicking it replaces the text in-place with an
  editable textarea and swaps the action buttons with Save and Cancel. Useful for
  correcting drift or fixing an extraction error without needing to delete and
  re-add the entry.
- **Manual memory insertion**: an Add form sits below each scrollable list (long-term
  memories, session memories, story arcs). For typed tiers (long-term and session) a
  custom color-coded type picker lets you choose the entry type before adding. The
  picker shows each type in its badge color - both in the closed state and in the
  open list - with a lighter hover tint per option.
- **Swipe/compaction abort**: Smart Memory now listens for the `MESSAGE_SWIPED` event
  and immediately cancels any in-flight Ollama or OpenAI-compatible memory generation
  via `AbortController`. This prevents swipe requests from queuing behind an ongoing
  memory extraction and being rejected by ST while the memory model is busy.
- **Continuity auto-repair**: the continuity checker now has an optional
  auto-repair mode. When enabled and contradictions are found, a second model
  call generates a brief corrective note that is automatically injected into the
  next AI response turn and then cleared. Disabled by default.
- **Token bar readability**: the Scenes segment color changed from teal-green to
  amber so it is clearly distinct from the adjacent Short-term green segment.
- **Compaction toast**: when using an external LLM source (Ollama or OpenAI-compat),
  a persistent "Updating story summary..." toast is shown while compaction runs and
  dismissed when it completes. Main-API compaction is silent as before since it uses
  ST's built-in quiet prompt which already has its own indicator.

## [1.2.1] - 2026-04-09

### Added

- **parsers.js**: all pure parsing and formatting functions extracted into a
  standalone module with no SillyTavern runtime dependencies, making them fully
  unit-testable without mocking the ST context.
- **47 unit tests** in `tests/parsers.test.js` covering `parseExtractionOutput`,
  `parseSessionOutput`, `parseArcOutput`, `parseContradictions`, `formatSummary`,
  and `detectSceneBreakHeuristic` - including boundary cases, format variations,
  Jaccard threshold values, XML tag edge cases, and scene break heuristics.
- **MESSAGE_DELETED handler**: when a chat message is deleted, the scene message
  buffer is filtered to remove any reference to that message and
  `sceneBufferLastIndex` is clamped to the new chat length. Without this, deleted
  messages could linger in the buffer and appear in the next scene summary.

### Changed

- **Injection depth defaults corrected**: arcs (`1` -> `2`), scenes (`3` -> `6`),
  session (`1` -> `3`) - values now match the documented stacking order in CLAUDE.md.
- **Arc injection budget default** raised from `200` to `400` tokens, matching the
  1.2.0 changelog intent.
- **Compaction response length default** raised from `1500` to `2000` tokens to
  match the actual `defaultSettings` value.
- **Summary template default** no longer wraps text in square brackets
  (`[Story so far: ...]` -> `Story so far: ...`).
- **Extraction windows widened**: session extraction now looks back 40 messages,
  long-term 20 (was `extractEvery * 2` which equalled 6 at default settings).
- **Arc resolution** switched from a brittle "overlap >= 2 words" count to Jaccard
  word-overlap similarity at a 0.25 threshold - handles paraphrased resolution
  lines and avoids false co-resolution of arcs that happen to share only two words.
- **Cross-tier digest in compaction** is now capped by token budget (400 tokens per
  tier) rather than by entry count, so a few long memories cannot overflow a local
  model's context window.
- **Summary injection truncation** now uses a proportional char-slice based on the
  actual token estimate rather than the `budget * 4` approximation (inaccurate for
  multibyte content), and attempts to break at a sentence boundary.
- **Group chat warning** now tracks `lastWarnedGroupId` instead of a plain boolean
  so the toast fires once per distinct group rather than once per JS lifecycle.

### Fixed

- **Extraction sequencing**: the extraction IIFE is now awaited inside a
  try/finally block so a compaction or scene detection triggered on the next
  message cannot race against an ongoing extraction pass. This is the same
  `TempResponseLength` corruption risk fixed in 1.0.1 and 1.0.2.
- **Extraction counter reset order**: `messagesSinceLastExtraction` is now reset
  only after the stable-window check passes. Previously resetting it before the
  check meant a bail on an empty window delayed the next extraction attempt by a
  full `extractEvery` cycle.
- **Eviction guard in mergeMemories**: a new entry can no longer displace an
  existing entry it actually scores lower than. Previously any new entry at the
  per-type cap would trigger an eviction regardless of relative priority.
- **Embedding threshold mismatch**: `batchVerify` now selects thresholds per pair
  based on whether both vectors are present. When one or both vectors are missing
  the Jaccard fallback path now uses Jaccard thresholds (0.65/0.75) instead of the
  semantic ones (0.82/0.88), which had been causing valid new memories to be
  incorrectly rejected as duplicates.
- **`last_confirmed_ts` legacy default**: changed from `Date.now()` to `0` for
  entries that have neither `last_confirmed_ts` nor `ts`. Entries without measured
  recency no longer receive an artificial boost in `memoryUtilityScore`.
- **Consolidation dirty flag ordering**: `dirty = true` is now set before the
  `unprocessed.forEach` in both catch blocks (longterm.js and session.js) so a
  mid-iteration error on a corrupted entry still triggers a save rather than
  silently losing the partial consolidation state.
- **Continuity checker line filter**: `parseContradictions` no longer silently
  drops contradiction lines shorter than 6 characters. Any non-empty line from the
  model is a valid report.
- **Tooltip DOM leak**: `initTooltips` now removes any existing `#sm-tooltip`
  element before creating a new one, preventing duplicate tooltips when the
  settings panel is re-rendered.
- **Tooltip width clamping**: left position is now clamped using the tooltip's
  actual `offsetWidth` rather than a hardcoded 260 px constant that clipped wider
  tooltips.
- **Ollama model list**: `fetchOllamaModels` now filters out entries with missing
  or non-string names before sorting, preventing downstream errors on malformed API
  responses.
- **Catch-up UI yield**: the catch-up loop now yields to the browser event loop
  via `setTimeout(0)` at the start of each chunk so the cancel button remains
  responsive even when individual model calls complete quickly.
- **`saveCharacterMemories` guard**: returns early if `memories` is not an array,
  preventing `undefined` from being written into `extension_settings` on unexpected
  call sites.
- **`chatMetadata` null guards**: all save paths that write to
  `chatMetadata[META_KEY]` now initialize `chatMetadata` itself if it is
  `null`/`undefined` before accessing the nested key. Affects `saveArcs`,
  `runCompaction`, `setFreshStart`, `updateLastActive`, `saveSceneHistory`,
  `saveSessionMemories`, the summary textarea handler, and both clear-chat handlers
  in `index.js`.
- **sm-extract slash command** now calls `saveSettingsDebounced()` and
  `updateSessionUI()` after extraction so the UI reflects the new state immediately.
- **Recap overlay**: the away recap popup is now dismissed on the first AI response
  after it is shown, rather than persisting until manually closed.
- **`summaryEnd` clamp**: `summaryEnd` is now clamped to the current chat length
  before use. If messages were deleted since the last compaction, a stale
  `summaryEnd` pointing past the end of the array would cause the progressive
  update path to process zero new messages and stall indefinitely.
- **Telemetry persistence**: `saveSettingsDebounced()` is now called immediately
  after the retrieval telemetry write in `injectMemories` (`retrieval_count` and
  `last_confirmed_ts`). Previously these writes were lost if the browser tab
  closed before the next explicit settings save.
- **`memory-utils.js` timestamp inference**: uses `Number.isFinite` to guard
  against non-numeric `ts` values when inferring timestamps for promoted entries.
- **`injectSessionMemories`** is now fully async so telemetry writes complete
  before the function returns.

## [1.2.0] - 2026-04-09

### Added

- **Semantic embedding deduplication**: memory candidates are now compared using
  vector similarity via Ollama's `/api/embed` endpoint instead of word overlap.
  Catches near-paraphrase duplicates that Jaccard misses - e.g. "Finn is
  Senjin's anchor" and "Finn serves as Senjin's emotional foundation" are
  correctly identified as the same fact. Falls back to word-overlap
  automatically when no embedding model is available.
  - New settings panel section: embedding model, URL, and keep-in-memory toggle.
  - Defaults to `nomic-embed-text` - already installed by most users via
    SillyTavern's Vector Storage extension.
  - All candidate and existing memory texts are embedded in a single batch API
    call per verification pass, minimizing model swap overhead on constrained
    hardware.
- **Per-type storage cap**: long-term memory storage is now capped per type
  (derived from `Max memories per character / 4`). At the default of 25, no
  single type can exceed 7 entries. When a new entry would push a type over its
  cap, the lowest-priority existing entry of that type is evicted first. Scales
  automatically when users raise the overall limit.
- **Cross-tier memory awareness**: the short-term summary is now aware of
  long-term and session memory contents and avoids restating facts already
  stored at other tiers. Session extraction skips facts already captured in
  long-term memory.
- **Dedicated memory LLM sources**: Smart Memory can now use a dedicated Ollama
  instance, any OpenAI-compatible API, or the WebLLM extension for memory work,
  keeping the main roleplay model free.
- **Away recap popup**: the away recap is now shown as a dismissible modal popup
  on return rather than silently injected into the AI context.
- Session prompt injection now prepends a compact **Current scene state** block
  synthesized from the latest session memories.
- Second-stage memory candidate verifier filters malformed, low-signal, and
  uncertain entries before persistence.
- Multi-dimensional retention scoring: confidence, persona relevance, intimacy
  relevance, retrieval count, last-confirmed timestamp, keyword frequency, and
  expiration weight (permanent/session/scene) all influence which memories
  survive trimming.
- Protected-slot injection: long-term and session injection reserve slots for
  high-continuity types so they cannot be crowded out by lower-priority entries.
- Retrieval telemetry on injected memories (`retrieval_count`,
  `last_confirmed_ts`) so frequently recalled entries are retained more
  reliably over time.
- Consolidation now uses `reconcileTypeEntries` to replace updated base entries
  in-place rather than appending promoted entries as duplicates.
- Consolidation thresholds are now configurable per type in the settings panel.

### Changed

- "Catch Up - Extract All from Full Chat" button renamed to **Memorize Chat**.
- "Clear Chat Context" button renamed to **Forget This Chat**.
- Per-extraction limit changed from 4 total new entries to 2 per type - prevents
  a burst of similar events from flooding one type in a single pass.
- Arc injection budget raised from 200 to 400 tokens so all tracked arcs fit
  without truncation.
- Long-term and session memory loading now auto-migrates additional metadata
  defaults for legacy entries without breaking existing stores.

### Fixed

- Extraction and compaction no longer fire on swipes - only accepted messages
  are processed.
- All manual extract and clear buttons are blocked while Memorize Chat is
  running to prevent conflicting writes.
- Confirmation required before Memorize Chat when memories already exist, to
  prevent accidental near-duplicate accumulation on repeat runs.
- Scene catch-up now correctly walks all heuristic scene breaks across the full
  chat history instead of only detecting the last scene.
- Consolidation now runs after each catch-up chunk rather than only at the end,
  preventing near-duplicate buildup during long processing passes.
- Stop tokens passed explicitly in Ollama API calls to prevent the memory model
  from continuing into roleplay output.

## [1.1.0] - 2026-04-05

### Features

- Added consolidation to session memory
- Consolidation now works per-type of memory instead of bundling them all together.
- Consolidation thresholds are now exposed in the settings panel with decent defaults.
- Importance-aware trimming for long-term and session memories.

### Fixed

- Changed consolidation behavior so already consolidated memories don't get
  consolidated again, ending up with a superficial single memory in the end.
- Consolidation happens more often so it's faster and less likely to lose detail.

## [1.0.2] - 2026-04-04

### Fixed

- Max Response Length slider being set to 5 tokens when scene break detection
  ran concurrently with extraction. The AI detection path uses a responseLength
  of 5 (yes/no answer) which corrupted SillyTavern's `TempResponseLength`
  singleton for the same reason as the 1.0.1 fix. Scene detection is now
  awaited before extraction starts.

## [1.0.1] - 2026-04-03

### Fixed

- Max Response Length slider in SillyTavern being permanently changed to the
  extraction response length (500-600 tokens) after Smart Memory ran in the
  background. Caused by compaction and extraction concurrently modifying
  SillyTavern's global `amount_gen` via its `TempResponseLength` singleton.
  Compaction now runs sequentially before extraction so they never race.

## [1.0.0] - 2026-04-03

Initial public release.

### Features

- Short-term memory: automatic context summarization with progressive compaction
- Long-term memory: persistent per-character facts, relationships, preferences,
  and events across all sessions with auto-consolidation
- Session memory: within-chat details including scene descriptions, revelations,
  developments, and named objects or places
- Scene detection: heuristic detection of time skips and location changes with
  scene history injection
- Story arcs: open narrative thread tracking with automatic resolution detection
- Away recap: "Previously on..." summary generated on return after configurable
  absence threshold
- Continuity checker: manual contradiction detection against established facts
- Token usage display: live bar showing injection footprint per memory tier
- Catch Up: full chat history processing in chunks for onboarding existing chats
- Slash commands: `/sm-check`, `/sm-summarize`, `/sm-extract`, `/sm-recap`
- Group chat guard: Smart Memory disables itself with a warning in group chats
  (group chat support planned for a future release)
