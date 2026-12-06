import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExtractionPrompt, buildSessionExtractionPrompt } from '../prompts.js';
import { SESSION_CANDIDATE_MIN_LENGTH, SESSION_CANDIDATE_MAX_LENGTH,
  LONGTERM_CANDIDATE_MIN_LENGTH, LONGTERM_CANDIDATE_MAX_LENGTH } from '../constants.js';
import { inspectSessionCandidateShape } from '../session-candidate-utils.js';
import {
  analyzeTaggedMemoryOutput,
  analyzeBracketModifiers,
  parseExtractionOutput,
  parseBracketModifiers,
  isPlausibleEntityName,
  parseSessionOutput,
  parseArcOutput,
  parseSceneSummaryOutput,
  parseContinuityVerdict,
  formatSummary,
  detectSceneBreakHeuristic,
  parseProfileOutput,
  stripOuterGeneratedWrapper,
  parseRelationshipDeltaResponse,
  parseEpistemicResponse,
  parseEpistemicRetireIndices,
} from '../parsers.js';

const parseContradictions = (text) => parseContinuityVerdict(text).contradictions;

test('extraction prompts disclose the same claim bounds used by validation', () => {
  assert.ok(buildSessionExtractionPrompt('Excerpt', '').includes(
    `${SESSION_CANDIDATE_MIN_LENGTH}–${SESSION_CANDIDATE_MAX_LENGTH} characters`));
  assert.ok(buildExtractionPrompt('Excerpt', '').includes(
    `${LONGTERM_CANDIDATE_MIN_LENGTH}–${LONGTERM_CANDIDATE_MAX_LENGTH} characters`));
  assert.equal(inspectSessionCandidateShape('x'.repeat(SESSION_CANDIDATE_MAX_LENGTH)).reason_code, null);
  assert.equal(inspectSessionCandidateShape('x'.repeat(SESSION_CANDIDATE_MAX_LENGTH + 1)).reason_code,
    'content_above_maximum_length');
});

test('tagged lexical analysis and authoritative parsers agree exactly', () => {
  const longterm = '[fact:2:permanent:sources=1] A fully supported fact.\n[unknown] rejected fragment';
  const longtermShape = analyzeTaggedMemoryOutput(longterm, { tier: 'longterm' });
  assert.equal(longtermShape.parser_accepted_record_count, parseExtractionOutput(longterm).length);
  assert.equal(longtermShape.structurally_rejected_record_count, 1);
  assert.equal(longtermShape.accounting_reconciled, true);
  const session = '[detail:2:session:sources=2] Current session detail.';
  assert.equal(analyzeTaggedMemoryOutput(session, { tier: 'session' }).parser_accepted_record_count,
    parseSessionOutput(session).length);
});

test('modifier grammar separates safe normalization from ambiguous syntax without exposing values', () => {
  const safe = analyzeBracketModifiers(':2:permanent:entities=Taylor/character:source=01;2');
  assert.equal(safe.safely_normalizable, true);
  assert.deepEqual(safe.failure_reason_counts, {});
  assert.equal(safe.canonical_modifiers, '2:permanent:entity=Taylor/character:sources=1,2');
  assert.equal(safe.missing_source_citation, false);

  const ambiguous = analyzeBracketModifiers(':2:permanent:sources=1:sources=2');
  assert.equal(ambiguous.safely_normalizable, false);
  assert.equal(ambiguous.failure_reason_counts.duplicate_source_modifier, 1);
  assert.equal(JSON.stringify(ambiguous.field_positions).includes('Taylor'), false);
});

test('tagged analysis reports invalid modifier subtypes and missing citations independently', () => {
  const malformed = analyzeTaggedMemoryOutput('[fact:2:permanent:sources=1:sources=2] A durable claim.', { tier: 'longterm' });
  assert.equal(malformed.parser_accepted_record_count, 0);
  assert.deepEqual(malformed.rejected[0].modifier_failure_subtypes, ['duplicate_source_modifier']);
  const uncited = analyzeTaggedMemoryOutput('[fact:2:permanent] A durable but uncited claim.', { tier: 'longterm' });
  assert.equal(uncited.parser_accepted_record_count, 1);
  assert.equal(uncited.accepted[0].modifier_diagnostics.missing_source_citation, true);
});
import { applyDirectProvenance } from '../grounding.js';

// =========================================================================
// parseExtractionOutput
// =========================================================================

test('parseExtractionOutput: returns [] for NONE', () => {
  assert.deepEqual(parseExtractionOutput('NONE'), []);
  assert.deepEqual(parseExtractionOutput('none'), []);
  assert.deepEqual(parseExtractionOutput('  NONE  '), []);
});

test('parseExtractionOutput: returns [] for empty/null input', () => {
  assert.deepEqual(parseExtractionOutput(''), []);
  assert.deepEqual(parseExtractionOutput(null), []);
  assert.deepEqual(parseExtractionOutput(undefined), []);
});

test('parseExtractionOutput: parses basic [type] line with defaults', () => {
  const result = parseExtractionOutput('[fact] The character is tall and silver-haired.');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'fact');
  assert.equal(result[0].content, 'The character is tall and silver-haired.');
  assert.equal(result[0].importance, 2);
  assert.equal(result[0].expiration, 'permanent');
  assert.equal(result[0].consolidated, false);
  assert.equal(typeof result[0].ts, 'number');
});

test('parseExtractionOutput: parses importance score from tag', () => {
  const result = parseExtractionOutput('[relationship:3] She trusts the innkeeper completely.');
  assert.equal(result[0].importance, 3);
  assert.equal(result[0].type, 'relationship');
});

test('parseExtractionOutput: parses expiration tag', () => {
  const result = parseExtractionOutput('[event:2:session] They sealed the pact at dawn.');
  assert.equal(result[0].expiration, 'session');
  assert.equal(result[0].importance, 2);
});

test('parseExtractionOutput: accepts spaces around colon in tag', () => {
  const result = parseExtractionOutput('[fact : 1 : scene] Short-lived detail here.');
  assert.equal(result.length, 1);
  assert.equal(result[0].importance, 1);
  assert.equal(result[0].expiration, 'scene');
});

test('parseExtractionOutput: skips unknown type', () => {
  const result = parseExtractionOutput('[emotion] She felt sad about the loss.');
  assert.equal(result.length, 0);
});

test('parseExtractionOutput: skips content with 5 or fewer chars', () => {
  // Exactly 5 chars - skipped
  assert.equal(parseExtractionOutput('[fact] Hello').length, 0);
  // Exactly 6 chars - accepted
  assert.equal(parseExtractionOutput('[fact] Hello!').length, 1);
});

test('parseExtractionOutput: parses all four valid types', () => {
  const input = [
    '[fact] The city wall is made of black stone.',
    '[relationship] She considers him a mentor.',
    '[preference] He dislikes cold weather intensely.',
    '[event] They first met at the festival of lights.',
  ].join('\n');
  const result = parseExtractionOutput(input);
  assert.equal(result.length, 4);
  assert.deepEqual(
    result.map((m) => m.type),
    ['fact', 'relationship', 'preference', 'event'],
  );
});

test('parseExtractionOutput: all entries have consolidated: false', () => {
  const result = parseExtractionOutput('[fact] One thing.\n[relationship] Another thing here.');
  assert.ok(result.every((m) => m.consolidated === false));
});

test('parseExtractionOutput: all entries have graph fields', () => {
  const result = parseExtractionOutput('[fact:2:permanent] The city wall is made of black stone.');
  assert.equal(result.length, 1);
  assert.equal(typeof result[0].id, 'string');
  assert.ok(result[0].id.length > 0);
  assert.deepEqual(result[0].source_messages, []);
  assert.deepEqual(result[0].entities, []);
  assert.equal(result[0].time_scope, 'global');
  assert.equal(result[0].valid_from, null);
  assert.equal(result[0].valid_to, null);
  assert.deepEqual(result[0].supersedes, []);
  assert.equal(result[0].superseded_by, null);
  assert.deepEqual(result[0].contradicts, []);
});

test('parseExtractionOutput: parses entity names from :entity= field', () => {
  const result = parseExtractionOutput(
    "[fact:2:permanent:entity=Senjin,Alex] Senjin is Alex's older brother.",
  );
  assert.equal(result.length, 1);
  assert.deepEqual(result[0]._raw_entity_names, ['Senjin', 'Alex']);
});

test('parseExtractionOutput: entity field is empty array when absent', () => {
  const result = parseExtractionOutput('[fact:2:permanent] No named entities here.');
  assert.deepEqual(result[0]._raw_entity_names, []);
});

test('parseExtractionOutput: records direct provenance from sources=', () => {
  const result = parseExtractionOutput(
    '[fact:2:permanent:sources=0,3] A supported fact is recorded here.',
  );
  assert.deepEqual(result[0].source_message_indices, [0, 3]);
  assert.equal(result[0].grounding_status, 'direct');
  assert.deepEqual(result[0].parent_memory_ids, []);
});

test('parseExtractionOutput: missing sources are explicitly ungrounded', () => {
  const result = parseExtractionOutput('[fact:2:permanent] A claim without evidence.');
  assert.equal(result[0].grounding_status, 'ungrounded');
  assert.equal(result[0].validation_status, 'needs_review');
  assert.deepEqual(result[0].source_message_indices, []);
});

test('applyDirectProvenance: invalid claimed sources require review', () => {
  const result = parseExtractionOutput('[fact:2:permanent:sources=0,9] A claim with a bad source.');
  applyDirectProvenance(result, [{ mes: 'Supported message.' }], 20);
  assert.equal(result[0].grounding_status, 'ungrounded');
  assert.equal(result[0].validation_status, 'needs_review');
  assert.equal(result[0].source_messages.length, 0);
});

test('parseExtractionOutput: entity field works in any bracket position', () => {
  // entity= before score and expiration
  const result = parseExtractionOutput(
    '[relationship:entity=Elara,Kael:3:permanent] They fought side by side at the bridge.',
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].importance, 3);
  assert.equal(result[0].expiration, 'permanent');
  assert.deepEqual(result[0]._raw_entity_names, ['Elara', 'Kael']);
});

test('keyed modifiers keep entity values separate from sources in any order', () => {
  const standard = parseExtractionOutput('[fact:score=3:entity=Kyle Holland,Alissa Kawaguchi:sources=1,2,4] A supported relationship fact.')[0];
  assert.deepEqual(standard._raw_entity_names, ['Kyle Holland', 'Alissa Kawaguchi']);
  assert.deepEqual(standard.source_message_indices, [1, 2, 4]);
  const reordered = parseExtractionOutput('[fact:sources=1,2,4:expiration=permanent:entity=Kyle Holland:score=3] A supported fact in reordered form.')[0];
  assert.deepEqual(reordered._raw_entity_names, ['Kyle Holland']);
  assert.deepEqual(reordered.source_message_indices, [1, 2, 4]);
  assert.equal(reordered.importance, 3);
  assert.equal(reordered.expiration, 'permanent');
});

test('modifier parser rejects source and numeric debris as entity candidates', () => {
  const parsed = parseBracketModifiers(':entity=Kyle Holland,sources=14,14,1-4,score=3:sources=1,2');
  assert.deepEqual(parsed.entityNames, ['Kyle Holland']);
  assert.deepEqual(parsed.sourceIndices, [1, 2]);
  for (const value of ['sources=14', '14', '1-4', '1,2,4', 'score=3', 'permanent', 'source_indices']) {
    assert.equal(isPlausibleEntityName(value), false);
  }
});

test('parseExtractionOutput: each entry gets a unique id', () => {
  const result = parseExtractionOutput(
    '[fact] The city wall is made of black stone.\n[relationship] She trusts him completely.',
  );
  assert.equal(result.length, 2);
  assert.notEqual(result[0].id, result[1].id);
});

// =========================================================================
// parseSessionOutput
// =========================================================================

test('parseSessionOutput: returns [] for NONE', () => {
  assert.deepEqual(parseSessionOutput('NONE'), []);
  assert.deepEqual(parseSessionOutput('none'), []);
});

test('parseSessionOutput: returns [] for empty/null input', () => {
  assert.deepEqual(parseSessionOutput(''), []);
  assert.deepEqual(parseSessionOutput(null), []);
});

test('parseSessionOutput: parses [scene] with defaults', () => {
  const result = parseSessionOutput('[scene] Candlelit tavern, late evening, rain outside.');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'scene');
  assert.equal(result[0].importance, 2);
  // Default expiration for session is 'session', not 'permanent'
  assert.equal(result[0].expiration, 'session');
  assert.equal(result[0].consolidated, false);
});

test('parseSessionOutput: parses all four session types', () => {
  const input = [
    '[scene] Dark alley behind the marketplace.',
    '[revelation] The map was forged all along.',
    '[development] Trust deepened after the confession.',
    '[detail] The locket has a hidden compartment.',
  ].join('\n');
  const result = parseSessionOutput(input);
  assert.equal(result.length, 4);
  assert.deepEqual(
    result.map((m) => m.type),
    ['scene', 'revelation', 'development', 'detail'],
  );
});

test('parseSessionOutput: parses importance and expiration tags', () => {
  const result = parseSessionOutput('[revelation:3:permanent] She admits the letter was forged.');
  assert.equal(result[0].importance, 3);
  assert.equal(result[0].expiration, 'permanent');
});

test('parseSessionOutput: minimum content length is > 3', () => {
  // 3 chars - skipped
  assert.equal(parseSessionOutput('[scene] Hmm').length, 0);
  // 4 chars - accepted
  assert.equal(parseSessionOutput('[scene] Dawn').length, 1);
});

test('parseSessionOutput: skips unknown session types', () => {
  assert.equal(parseSessionOutput('[memory] Something happened here.').length, 0);
  assert.equal(parseSessionOutput('[fact] This is a longterm type.').length, 0);
});

test('parseSessionOutput: all entries have graph fields with session scope', () => {
  const result = parseSessionOutput(
    '[scene:2:scene] Candlelit tavern, late evening, rain outside.',
  );
  assert.equal(result.length, 1);
  assert.equal(typeof result[0].id, 'string');
  assert.deepEqual(result[0].source_messages, []);
  assert.deepEqual(result[0].entities, []);
  assert.equal(result[0].time_scope, 'session');
  assert.equal(result[0].superseded_by, null);
});

test('parseSessionOutput: parses entity names from :entity= field', () => {
  const result = parseSessionOutput(
    '[revelation:3:permanent:entity=Senjin,Kael] Senjin revealed that Kael is his estranged brother.',
  );
  assert.equal(result.length, 1);
  assert.deepEqual(result[0]._raw_entity_names, ['Senjin', 'Kael']);
});

test('parseSessionOutput: entity field is empty array when absent', () => {
  const result = parseSessionOutput("[detail:2:session] The whiskey is Dragon's Fire brand.");
  assert.deepEqual(result[0]._raw_entity_names, []);
});

// =========================================================================
// parseArcOutput
// =========================================================================

test('parseArcOutput: returns empty add/resolve for NONE', () => {
  const result = parseArcOutput('NONE', []);
  assert.deepEqual(result.add, []);
  assert.deepEqual(result.resolve, []);
});

test('parseArcOutput: returns empty for null input', () => {
  const result = parseArcOutput(null, []);
  assert.deepEqual(result.add, []);
  assert.deepEqual(result.resolve, []);
});

test('parseArcOutput: parses [arc] lines', () => {
  const result = parseArcOutput('[arc] She promised to return before the first snow.', []);
  assert.equal(result.add.length, 1);
  assert.equal(result.add[0].content, 'She promised to return before the first snow.');
  assert.equal(typeof result.add[0].ts, 'number');
});

test('parseArcOutput: rejects completed events that do not leave an open thread', () => {
  const result = parseArcOutput('[arc] Kira escaped the guards and returned home safely.', []);
  assert.deepEqual(result.add, []);
  assert.deepEqual(result.rejected, [{ content: 'Kira escaped the guards and returned home safely.', reason_code: 'completed_event_not_open_thread' }]);
});

test('parseArcOutput: retains past-event setup when it explicitly leaves a thread open', () => {
  const result = parseArcOutput('[arc] Kira returned home, but who arranged the ambush remains unknown?', []);
  assert.equal(result.add.length, 1);
  assert.deepEqual(result.rejected, []);
});

test('parseArcOutput: rejects static relationships, background facts, and scene details', () => {
  const result = parseArcOutput([
    '[arc] Sophie is Kyle Holland\'s ex-girlfriend.',
    '[arc] Paul Schmidt is a blacksmith in the town.',
    '[arc] Alissa and Kyle are at the tavern.',
  ].join('\n'), []);
  assert.deepEqual(result.add, []);
  assert.deepEqual(result.rejected.map((entry) => entry.reason_code), [
    'static_relationship_state',
    'background_fact_not_open_thread',
    'scene_detail_not_open_thread',
  ]);
});

test('parseArcOutput: retains explicit structured character participants', () => {
  const result = parseArcOutput(
    '[arc:characters=Kyle Holland, Sophie, invalid name] Kyle and Sophie agree to investigate the lighthouse.',
    [],
  );
  assert.equal(result.add.length, 1);
  assert.deepEqual(result.add[0].character_participants, ['Kyle Holland', 'Sophie']);
});

test('parseArcOutput: rejects parser control words as participants', () => {
  const result = parseArcOutput('[arc:characters=Paul, Sources] The unresolved treaty remains a source of conflict.', []);
  assert.deepEqual(result.add[0].character_participants, ['Paul']);
});

test('entity parser rejects collective labels while preserving numeric proper names', () => {
  for (const value of ['All Three', 'Both Of Them', 'The Couple', 'Everyone']) {
    assert.equal(isPlausibleEntityName(value), false, value);
  }
  for (const value of ['Agent 47', 'District 9', 'Unit 01']) {
    assert.equal(isPlausibleEntityName(value), true, value);
  }
});

test('parseArcOutput: requires arc content longer than 15 characters', () => {
  // Short content is skipped.
  assert.equal(parseArcOutput('[arc] Quest', []).add.length, 0);
  // 16 characters - accepted.
  assert.equal(parseArcOutput('[arc] The lost compass', []).add.length, 1);
});

test('parseArcOutput: resolves arc with sufficient Jaccard overlap', () => {
  // Arc: "She promised to meet him at the tower"
  // Resolved text: "She met him at the tower at last"
  // Shared words include: she, him, at, the, tower -> well above 25% Jaccard
  const existing = [{ content: 'She promised to meet him at the tower.' }];
  const result = parseArcOutput('[resolved] She met him at the tower at last.', existing);
  assert.deepEqual(result.resolve, [0]);
});

test('parseArcOutput: does not resolve arc with insufficient Jaccard overlap', () => {
  // Arc about dragons; resolved text about wizards - almost no word overlap
  const existing = [{ content: 'The dragon guards the northern mountain pass.' }];
  const result = parseArcOutput('[resolved] The wizard completed his magical training.', existing);
  assert.deepEqual(result.resolve, []);
});

test('parseArcOutput: deduplicates resolved indices', () => {
  // Two [resolved] lines both match the same arc
  const existing = [{ content: 'She promised to find the lost relic and bring it back.' }];
  const input =
    '[resolved] She found the lost relic finally.\n[resolved] She returned with the relic.';
  const result = parseArcOutput(input, existing);
  // Both lines match arc at index 0, but Set deduplication should yield [0] not [0, 0]
  assert.deepEqual(result.resolve, [0]);
});

test('parseArcOutput: handles multiple arcs and only resolves matching ones', () => {
  const existing = [
    { content: 'She promised to meet him at the tower.' },
    { content: 'The ancient seal must be broken to free the prisoners.' },
  ];
  const input =
    '[arc] A new mystery emerged from the forest.\n[resolved] She met him at the tower.';
  const result = parseArcOutput(input, existing);
  assert.equal(result.add.length, 1);
  assert.equal(result.add[0].content, 'A new mystery emerged from the forest.');
  // Only arc 0 resolved, not arc 1
  assert.deepEqual(result.resolve, [0]);
});

// =========================================================================
// parseContradictions
// =========================================================================

test('parseContradictions: returns [] for NONE', () => {
  assert.deepEqual(parseContradictions('NONE'), []);
  assert.deepEqual(parseContradictions('none'), []);
  assert.deepEqual(parseContradictions('  NONE  '), []);
});

test('parseContradictions: returns [] for null/empty', () => {
  assert.deepEqual(parseContradictions(null), []);
  assert.deepEqual(parseContradictions(''), []);
  assert.deepEqual(parseContradictions(undefined), []);
});

test('parseContradictions: returns [] when first line is all-clear', () => {
  assert.deepEqual(parseContradictions('No contradictions found.'), []);
  assert.deepEqual(parseContradictions('No conflicts detected.'), []);
  assert.deepEqual(parseContradictions('The response does not contradict anything.'), []);
  assert.deepEqual(
    parseContradictions('The response does not conflict with established facts.'),
    [],
  );
  assert.deepEqual(parseContradictions('This is consistent with the established lore.'), []);
  assert.deepEqual(parseContradictions('The response aligns with the character card.'), []);
  assert.deepEqual(parseContradictions('No issues found.'), []);
});

test('parseContradictions: returns contradictions when first line is real', () => {
  const result = parseContradictions(
    'The character claimed to be human but is established as an elf.',
  );
  assert.equal(result.length, 1);
  assert.equal(result[0], 'The character claimed to be human but is established as an elf.');
});

test('parseContradictions: strips bullet characters from lines', () => {
  const result = parseContradictions(
    '- First contradiction here.\n• Second contradiction here.\n* Third contradiction here.',
  );
  assert.equal(result.length, 3);
  assert.equal(result[0], 'First contradiction here.');
  assert.equal(result[1], 'Second contradiction here.');
  assert.equal(result[2], 'Third contradiction here.');
});

test('parseContradictions: strips numbered list prefixes', () => {
  const result = parseContradictions('1. First issue.\n2. Second issue.\n10. Tenth issue.');
  assert.equal(result.length, 3);
  assert.equal(result[0], 'First issue.');
  assert.equal(result[1], 'Second issue.');
  assert.equal(result[2], 'Tenth issue.');
});

test('parseContradictions: filters out empty lines', () => {
  const result = parseContradictions('First issue.\n\n\nSecond issue.');
  assert.equal(result.length, 2);
});

test('parseContradictions: all-clear phrase on second line does not suppress contradictions', () => {
  // First line is a real contradiction, second line happens to contain an all-clear phrase.
  // Only the first line is checked for all-clear, so all lines should be returned.
  const result = parseContradictions(
    'She claimed to be a blacksmith but was established as a healer.\nThis is consistent with nothing, actually.',
  );
  assert.equal(result.length, 2);
  assert.equal(result[0], 'She claimed to be a blacksmith but was established as a healer.');
});

// =========================================================================
// formatSummary
// =========================================================================

test('formatSummary: extracts content from complete <summary> tags', () => {
  const raw = '<summary>The story so far, condensed.</summary>';
  assert.equal(formatSummary(raw), 'The story so far, condensed.');
});

test('formatSummary: strips <analysis> block before extracting summary', () => {
  const raw =
    '<analysis>Some scratchpad thinking here.</analysis>\n<summary>Clean summary text.</summary>';
  assert.equal(formatSummary(raw), 'Clean summary text.');
});

test('formatSummary: handles unclosed <analysis> tag before <summary>', () => {
  const raw =
    '<analysis>Model started thinking but did not close the tag\n<summary>The summary content.</summary>';
  assert.equal(formatSummary(raw), 'The summary content.');
});

test('formatSummary: handles partial <summary> without closing tag', () => {
  // Model was cut off mid-response
  const raw = '<summary>The story began in a small village and';
  assert.equal(formatSummary(raw), 'The story began in a small village and');
});

test('formatSummary: returns trimmed raw text when no tags present', () => {
  assert.equal(formatSummary('  Just raw text output.  '), 'Just raw text output.');
});

test('formatSummary: tags are case-insensitive', () => {
  const raw = '<ANALYSIS>Thinking...</ANALYSIS><SUMMARY>The summary.</SUMMARY>';
  assert.equal(formatSummary(raw), 'The summary.');
});

test('formatSummary: trims whitespace inside summary tags', () => {
  const raw = '<summary>\n  The story content.\n</summary>';
  assert.equal(formatSummary(raw), 'The story content.');
});

test('formatSummary: preserves internal newlines in summary content', () => {
  const raw = '<summary>First paragraph.\n\nSecond paragraph.</summary>';
  assert.equal(formatSummary(raw), 'First paragraph.\n\nSecond paragraph.');
});

// =========================================================================
// detectSceneBreakHeuristic
// =========================================================================

test('detectSceneBreakHeuristic: detects relative time skips', () => {
  assert.equal(detectSceneBreakHeuristic('Later that day, she returned to the village.'), true);
  assert.equal(detectSceneBreakHeuristic('The next morning she woke to find him gone.'), true);
  assert.equal(detectSceneBreakHeuristic('Hours later the guard finally returned.'), true);
  assert.equal(detectSceneBreakHeuristic('Days later they reached the coast.'), true);
  assert.equal(detectSceneBreakHeuristic('The following week brought colder winds.'), true);
  assert.equal(detectSceneBreakHeuristic('Meanwhile, back at the keep, things had changed.'), true);
});

test('detectSceneBreakHeuristic: detects absolute time jumps', () => {
  assert.equal(detectSceneBreakHeuristic('A year passed and little had changed.'), true);
  assert.equal(detectSceneBreakHeuristic('Several months went by without news.'), true);
  assert.equal(detectSceneBreakHeuristic('Three weeks had gone by since the battle.'), true);
  assert.equal(detectSceneBreakHeuristic('A decade passed before she returned.'), true);
});

test('detectSceneBreakHeuristic: detects location transitions', () => {
  assert.equal(detectSceneBreakHeuristic('She arrived at the castle gates at dusk.'), true);
  assert.equal(detectSceneBreakHeuristic('He found himself in a dimly lit cellar.'), true);
  assert.equal(detectSceneBreakHeuristic('She made her way to the old lighthouse.'), true);
  assert.equal(
    detectSceneBreakHeuristic('They fled into the ancient forest beyond the ridge.'),
    true,
  );
});

test('detectSceneBreakHeuristic: detects separator markers', () => {
  assert.equal(detectSceneBreakHeuristic('---'), true);
  assert.equal(detectSceneBreakHeuristic('***'), true);
  assert.equal(detectSceneBreakHeuristic('~~~'), true);
  assert.equal(detectSceneBreakHeuristic('* * *'), true);
  assert.equal(detectSceneBreakHeuristic('Before\n---\nAfter'), true);
});

test('detectSceneBreakHeuristic: does not trigger on normal prose', () => {
  assert.equal(detectSceneBreakHeuristic('She entered the room quietly.'), false);
  assert.equal(detectSceneBreakHeuristic('He walked across the hall toward the window.'), false);
  assert.equal(detectSceneBreakHeuristic('They sat together by the fire.'), false);
  assert.equal(detectSceneBreakHeuristic('"I need to go," she said softly.'), false);
  assert.equal(detectSceneBreakHeuristic('The door creaked as it swung open.'), false);
});

test('detectSceneBreakHeuristic: does not trigger on bare word "later"', () => {
  // "later" alone should not match - requires context like "hours later" or "later that day"
  assert.equal(detectSceneBreakHeuristic('We can talk about that later.'), false);
  assert.equal(detectSceneBreakHeuristic('She would figure it out later.'), false);
});

// =========================================================================
// parseSceneSummaryOutput
// =========================================================================

test('parseSceneSummaryOutput: parses [SCENE] and [CHARACTERS] sections', () => {
  const result = parseSceneSummaryOutput([
    '[SCENE]',
    'Kyle and Sophie agree to investigate the abandoned lighthouse before dawn.',
    '[/SCENE]',
    '[CHARACTERS]',
    'Kyle Holland, Sophie, Kyle Holland, invalid name',
    '[/CHARACTERS]',
  ].join('\n'));

  assert.deepEqual(result, {
    summary: 'Kyle and Sophie agree to investigate the abandoned lighthouse before dawn.',
    characterParticipants: ['Kyle Holland', 'Sophie'],
  });
});

test('generated summary wrapper cleanup removes only a complete outer wrapper', () => {
  assert.equal(stripOuterGeneratedWrapper('"Paul apologized to Kyle."'), 'Paul apologized to Kyle.');
  assert.equal(stripOuterGeneratedWrapper('> Paul apologized to Kyle.'), 'Paul apologized to Kyle.');
  assert.equal(stripOuterGeneratedWrapper('Paul said "I am sorry."'), 'Paul said "I am sorry."');
});

test('parseSceneSummaryOutput: rejects parser control words as participants', () => {
  const result = parseSceneSummaryOutput('[SCENE] A quiet meeting ends.[/SCENE]\n[CHARACTERS] Paul, Sources[/CHARACTERS]');
  assert.deepEqual(result.characterParticipants, ['Paul']);
});

test('parseSceneSummaryOutput: rejects untagged summaries instead of using an old prompt fallback', () => {
  assert.equal(parseSceneSummaryOutput('The party leaves the inn and heads for the old road.'), null);
  assert.equal(parseSceneSummaryOutput(''), null);
});

// =========================================================================
// parseProfileOutput
// =========================================================================

test('parseProfileOutput: returns null for empty/null input', () => {
  assert.equal(parseProfileOutput(''), null);
  assert.equal(parseProfileOutput(null), null);
  assert.equal(parseProfileOutput(undefined), null);
});

test('parseProfileOutput: returns null when no section tags found', () => {
  assert.equal(parseProfileOutput('Goals: do stuff\nLocation: a forest'), null);
});

test('parseProfileOutput: parses all three sections', () => {
  const input = `<character_state>
Goals: Find the lost key
Emotional posture: anxious
Active fears: betrayal by allies
Loyalties: loyal to Senjin
</character_state>

<world_state>
Location: Foggy harbour at dusk
Threats: city guard closing in
Unresolved: missing shipment
Time: late evening, two days after the heist
</world_state>

<relationship_matrix>
Senjin (character): trusted partner, mutual respect [confidence: 0.9]
</relationship_matrix>`;

  const result = parseProfileOutput(input);
  assert.ok(result !== null);
  assert.ok(result.character_state.includes('Find the lost key'));
  assert.ok(result.world_state.includes('Foggy harbour'));
  assert.ok(result.relationship_matrix.includes('Senjin'));
});

test('parseProfileOutput: tolerates partial output (missing world_state)', () => {
  const input = `<character_state>
Goals: survive
Emotional posture: stable
Active fears: none identified
Loyalties: to the cause
</character_state>

<relationship_matrix>
Alex (character): close friend [confidence: 0.8]
</relationship_matrix>`;

  const result = parseProfileOutput(input);
  assert.ok(result !== null);
  assert.ok(result.character_state.includes('survive'));
  assert.equal(result.world_state, '');
  assert.ok(result.relationship_matrix.includes('Alex'));
});

test('parseProfileOutput: tag matching is case-insensitive', () => {
  const input = `<CHARACTER_STATE>
Goals: test
Emotional posture: calm
Active fears: none
Loyalties: none
</CHARACTER_STATE>`;
  const result = parseProfileOutput(input);
  assert.ok(result !== null);
  assert.ok(result.character_state.includes('test'));
});

test('parseProfileOutput: trims whitespace from sections', () => {
  const input = `<character_state>
  Goals: trimmed
  Emotional posture: neutral
  Active fears: none
  Loyalties: none
</character_state>`;
  const result = parseProfileOutput(input);
  assert.ok(result !== null);
  // Content should be trimmed but not empty
  assert.ok(result.character_state.length > 0);
});

test('parseProfileOutput: accepts labelled Markdown headings from local models', () => {
  const result = parseProfileOutput('## Character State\nGoals: keep the treaty intact\n\n## World State\nLocation: council chamber');
  assert.equal(result.character_state, 'Goals: keep the treaty intact');
  assert.equal(result.world_state, 'Location: council chamber');
});

test('parseContinuityVerdict distinguishes clean, contradictions, empty, and malformed provider replies', () => {
  assert.equal(parseContinuityVerdict('NONE').outcome, 'clean');
  assert.deepEqual(parseContinuityVerdict('- The response changes the established location.').contradictions, ['The response changes the established location.']);
  assert.equal(parseContinuityVerdict('').outcome, 'empty_response');
  assert.equal(parseContinuityVerdict('###').outcome, 'malformed_or_unusable_response');
});

test('detectSceneBreakHeuristic: does not treat a dialogue reference to the morning after as a transition', () => {
  assert.equal(detectSceneBreakHeuristic('*I have thought about what happens the morning after.*'), false);
  assert.equal(detectSceneBreakHeuristic('The morning after, they met at the station.'), true);
});

test('parseSessionOutput preserves a bounded citation-repair candidate ID', () => {
  const [record] = parseSessionOutput('[detail:2:session:candidate_id=session-4:claim_hash=claim-fnv1a-1234:sources=1] A supported detail.');
  assert.equal(record._citation_candidate_id, 'session-4');
  assert.equal(record._citation_claim_hash, 'claim-fnv1a-1234');
  assert.deepEqual(record.source_message_indices, [1]);
});

test('parseProfileOutput: accepts complete inline XML sections from local models', () => {
  const result = parseProfileOutput('<character_state>Goals: leave safely</character_state>\n<world_state>Location: station</world_state>\n<relationship_matrix>Alex: trusted</relationship_matrix>', { requireAll: true });
  assert.deepEqual(result, {
    character_state: 'Goals: leave safely',
    world_state: 'Location: station',
    relationship_matrix: 'Alex: trusted',
  });
});

test('parseProfileOutput: ignores bounded conversational preamble before recognised sections', () => {
  const result = parseProfileOutput(`Here is the requested profile:\n\n## Character State\nGoals: keep the treaty intact\n\n## World State\nLocation: council chamber\n\n## Relationship Matrix\nAlissa: trusted ally`);
  assert.equal(result.character_state, 'Goals: keep the treaty intact');
  assert.equal(result.world_state, 'Location: council chamber');
  assert.equal(result.relationship_matrix, 'Alissa: trusted ally');
});

test('parseProfileOutput: accepts an unclosed but recognisable profile tag', () => {
  const result = parseProfileOutput('<character-state>\nGoals: leave safely');
  assert.equal(result.character_state, 'Goals: leave safely');
});

test('parseProfileOutput: an unclosed section does not consume later profile sections', () => {
  const result = parseProfileOutput(`<character_state>
Goals: leave safely
<world_state>
Location: the station
</world_state>
<relationship_matrix>
Alex (character): trusted [confidence: 0.8]
</relationship_matrix>`);
  assert.equal(result.character_state, 'Goals: leave safely');
  assert.equal(result.world_state, 'Location: the station');
  assert.equal(result.relationship_matrix, 'Alex (character): trusted [confidence: 0.8]');
});

test('parseProfileOutput: slices Markdown-wrapped headings without overlap', () => {
  const result = parseProfileOutput(`**CHARACTER STATE**:
Goals: protect the treaty

[WORLD STATE]:
Location: hospital

## RELATIONSHIP MATRIX
Alex (character): trusted`, { requireAll: true });
  assert.equal(result.character_state, 'Goals: protect the treaty');
  assert.equal(result.world_state, 'Location: hospital');
  assert.equal(result.relationship_matrix, 'Alex (character): trusted');
});

test('parseProfileOutput: strict mode rejects duplicate or incomplete profile sections', () => {
  assert.equal(parseProfileOutput(`<character_state>\nGoals: leave\n<world_state>\nLocation: station\n<world_state>\nLocation: elsewhere`, { requireAll: true }), null);
  assert.equal(parseProfileOutput(`<character_state>\nGoals: leave\n<world_state>\nLocation: station`, { requireAll: true }), null);
});

test('parseRelationshipDeltaResponse: strips Markdown numbering before strict pair parsing', () => {
  const parsed = parseRelationshipDeltaResponse('1. **Alissa Kawaguchi -> Paul Schmidt: warm(high)**\n2. **Paul Schmidt -> Alissa Kawaguchi: protective(medium)**');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].subject, 'Alissa Kawaguchi');
  assert.equal(parsed[0].target, 'Paul Schmidt');
  assert.deepEqual(parsed[0].updates, [{ word: 'warm', magnitude: 'high' }]);
});

test('parseRelationshipDeltaResponse: rejects descriptor prose contamination', () => {
  assert.deepEqual(parseRelationshipDeltaResponse('Paul Schmidt -> Alissa Kawaguchi: open she is now willing to discuss everything with him'), []);
});

test('parseRelationshipDeltaResponse: rejects malformed descriptor fragments but accepts strict removals', () => {
  assert.deepEqual(parseRelationshipDeltaResponse('Alissa -> Kyle: uncertainnew(high)'), []);
  assert.deepEqual(parseRelationshipDeltaResponse('Alissa -> Kyle: trusting'), []);
  assert.deepEqual(parseRelationshipDeltaResponse('Alissa -> Kyle: trusting(high), !wary'), [{
    subject: 'Alissa', target: 'Kyle', updates: [{ word: 'trusting', magnitude: 'high' }], removals: ['wary'],
  }]);
});

test('epistemic parser: separates inline retirement control text from content', () => {
  const raw = "[knows] Alissa | She can handle Kyle's feelings (retires [24])";
  assert.deepEqual(parseEpistemicRetireIndices(raw), new Set([24]));
  const parsed = parseEpistemicResponse(raw);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].content, "She can handle Kyle's feelings");
});
