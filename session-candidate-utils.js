import { candidateIdentityOf } from './candidate-identity.js';
import { SESSION_CANDIDATE_MIN_LENGTH, SESSION_CANDIDATE_MAX_LENGTH } from './constants.js';

const normalizeContent = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const sentenceUnits = (text) => text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}“"])/u);
const wordCharacter = /[\p{L}\p{N}]/u;
const SOURCE_REPAIR_MAX_CITATIONS = 8;
const SOURCE_REPAIR_MAX_MESSAGE_LENGTH = 16000;

export function inspectSessionCandidateShape(value, maximumLength = SESSION_CANDIDATE_MAX_LENGTH) {
  const content = normalizeContent(value);
  const reason_code = content.length < SESSION_CANDIDATE_MIN_LENGTH ? 'content_below_minimum_length'
    : content.length > maximumLength ? 'content_above_maximum_length' : null;
  return { content, reason_code, normalized_length: content.length, maximum_length: maximumLength };
}

function containsPhrase(text, phrase) {
  const haystack = text.toLowerCase();
  const needle = phrase.toLowerCase();
  for (let match = haystack.indexOf(needle); match !== -1; match = haystack.indexOf(needle, match + 1)) {
    if (!wordCharacter.test(haystack[match - 1] ?? '') && !wordCharacter.test(haystack[match + needle.length] ?? '')) return true;
  }
  return false;
}

// Extract, don't rewrite: select one complete excerpt that is independently
// present in the candidate's own cited sources. Never widen the source set.
function recoverFromCitedSource(candidate, shape, sources) {
  const indices = [...new Set(candidate.source_message_indices ?? [])];
  if (!indices.length) return { reason_code: 'source_repair_no_citations' };
  if (indices.length > SOURCE_REPAIR_MAX_CITATIONS
    || indices.some((index) => !Number.isInteger(index) || !sources[index]?.mes)) {
    return { reason_code: 'source_repair_invalid_or_excessive_citations' };
  }
  const short = shape.reason_code === 'content_below_minimum_length';
  if (short && !/^\p{Lu}[\p{L}\p{N}]{3,}$/u.test(shape.content)) {
    return { reason_code: 'source_repair_no_specific_anchor' };
  }
  const matches = new Map();
  for (const index of indices) {
    const source = String(sources[index].mes);
    if (source.length > SOURCE_REPAIR_MAX_MESSAGE_LENGTH) return { reason_code: 'source_repair_input_limit' };
    for (const sentence of sentenceUnits(normalizeContent(source))) {
      if (inspectSessionCandidateShape(sentence, shape.maximum_length).reason_code) continue;
      // A short named fragment needs a complete source statement. A long
      // candidate needs a verbatim excerpt in both the candidate and source.
      if (short ? !containsPhrase(sentence, shape.content)
        : sentence.split(' ').length < 3 || !containsPhrase(shape.content, sentence)) continue;
      const key = sentence.toLowerCase();
      if (!matches.has(key)) matches.set(key, { content: sentence, source_indices: [] });
      matches.get(key).source_indices.push(index);
    }
  }
  if (matches.size !== 1) return { reason_code: matches.size
    ? 'source_repair_ambiguous_excerpt' : 'source_repair_no_matching_excerpt' };
  return { ...matches.values().next().value, reason_code: 'source_excerpt_recovered' };
}

/**
 * Repair only invalid representation: lossless splits or verbatim evidence
 * excerpts keep the parser identity but gain stable derived storage keys.
 */
export function repairSessionCandidateShapes(candidates = [], {
  maximumLength = SESSION_CANDIDATE_MAX_LENGTH, recordScope, sourceMessages = [],
} = {}) {
  const records = [];
  const rejected = [];
  const shapeAudit = new Map();
  let repairedCount = 0;
  for (const candidate of candidates ?? []) {
    const shape = inspectSessionCandidateShape(candidate?.content, maximumLength);
    const { content } = shape;
    if (!shape.reason_code) {
      records.push(content === candidate.content ? candidate : { ...candidate, content });
      if (content !== candidate.content) repairedCount++;
      continue;
    }
    const sentences = sentenceUnits(content);
    const parts = [];
    let current = '';
    for (const sentence of sentences) {
      const combined = current ? `${current} ${sentence}` : sentence;
      if (combined.length <= maximumLength) current = combined;
      else {
        if (current) parts.push(current);
        current = sentence;
      }
    }
    if (current) parts.push(current);
    const split = parts.length > 1 && parts.every((part) => !inspectSessionCandidateShape(part, maximumLength).reason_code);
    const recovery = split ? null : recoverFromCitedSource(candidate, shape, sourceMessages);
    const audit = { reason_code: shape.reason_code, normalized_length: shape.normalized_length,
      minimum_length: SESSION_CANDIDATE_MIN_LENGTH, maximum_length: maximumLength,
      outcome: split ? 'lossless_sentence_split' : recovery.reason_code };
    if (!split && recovery.content == null) {
      rejected.push({ candidate, reason_code: shape.reason_code });
      shapeAudit.set(candidate._citation_candidate_id, audit);
      continue;
    }
    const parserId = candidateIdentityOf(candidate);
    if (!parserId || !recordScope) throw new TypeError('Session shape repair requires parser identity and record scope.');
    const recoveredParts = split ? parts : [recovery.content];
    records.push(...recoveredParts.map((part, index) => {
      const workId = split ? `${parserId}-part-${index + 1}` : `${parserId}-source-excerpt`;
      shapeAudit.set(workId, audit);
      return {
        ...candidate, content: part,
        id: `session-part:${encodeURIComponent(recordScope)}:${workId}`,
        _citation_candidate_id: workId,
        ...(!split ? { source_message_indices: [...new Set(recovery.source_indices)], _raw_entity_names: [] } : {}),
      };
    }));
    repairedCount++;
  }
  return { records, rejected, repaired_count: repairedCount, shapeAudit };
}

const dispositionKey = {
  accepted_initially: 'accepted_validated',
  accepted_after_citation_repair: 'accepted_after_citation_repair',
  rejected_missing_provenance: 'missing_provenance',
  rejected_malformed: 'malformed_candidate',
  processing_interrupted: 'processing_interrupted',
};

/** Work units have their own keys; several can share one parser candidate. */
export function createSessionCandidateAccounting(parserCount, { records, rejected, shapeAudit }) {
  const units = new Map();
  const workCount = records.length + rejected.length;
  const usable = new Set(records);
  let conflicts = 0;
  for (const candidate of [...records, ...rejected.map((item) => item.candidate)]) {
    const key = candidate._citation_candidate_id;
    if (!key || units.has(key)) {
      conflicts++;
      continue;
    }
    units.set(key, {
      candidate_id: key, parser_candidate_id: candidateIdentityOf(candidate),
      initially_cited: Boolean(candidate.source_message_indices?.length),
      shape_accepted: usable.has(candidate),
      repair_attempted: false, repair_associated: false,
      repair_disposition: null, terminal_disposition: null, reason: null,
    });
  }
  const settle = (candidate, disposition, reason = null, repair = null) => {
    const unit = units.get(candidate._citation_candidate_id);
    if (!unit || unit.terminal_disposition !== null) {
      conflicts++;
      return;
    }
    Object.assign(unit, { terminal_disposition: disposition, reason, repair_disposition: repair });
  };
  const note = (candidate, field) => {
    const unit = units.get(candidate._citation_candidate_id);
    if (unit) unit[field] = true;
    else conflicts++;
  };
  for (const item of rejected) settle(item.candidate, 'rejected_malformed', item.reason_code);
  return {
    settle,
    startRepair(candidates) {
      for (const candidate of candidates) note(candidate, 'repair_attempted');
    },
    recordRepairAssociation(candidate) {
      note(candidate, 'repair_associated');
    },
    interrupt() {
      for (const unit of units.values()) {
        if (unit.terminal_disposition === null) {
          unit.terminal_disposition = 'processing_interrupted';
          unit.reason = 'candidate_processing_did_not_finish';
          if (unit.repair_attempted) unit.repair_disposition = 'interrupted';
        }
      }
    },
    rows: () => [...units.values()].filter((unit) => unit.terminal_disposition !== null),
    publish(diagnostics) {
      if (!diagnostics) return;
      const pipeline = diagnostics.session_citation_pipeline ??= {
        scope: 'current_attempt_candidate_work', parser_candidates_emitted: 0, candidates_emitted: 0,
        initially_valid: 0, initial_provenance_failures: 0, repair_eligible: 0,
        repair_attempted: 0, repair_recovered: 0, repair_malformed: 0, repair_still_invalid: 0,
        repair_not_attempted: 0, repair_terminal_count: 0, repair_unaccounted: 0,
        final_valid: 0, final_missing_provenance: 0, final_malformed: 0, final_duplicates: 0,
        final_rejected: 0, terminal_candidate_count: 0, accounting_conflicts: 0,
        unaccounted_candidate_ids: [], candidate_terminal_records: [],
      };
      const buckets = diagnostics.terminalDispositions ??= {};
      pipeline.parser_candidates_emitted += parserCount;
      pipeline.candidates_emitted += workCount;
      pipeline.accounting_conflicts += conflicts;
      for (const unit of units.values()) {
        const { initially_cited: cited, shape_accepted: eligible, terminal_disposition: disposition,
          reason, repair_disposition: repair } = unit;
        if (eligible) {
          if (cited) pipeline.initially_valid++;
          else {
            pipeline.initial_provenance_failures++;
            pipeline.repair_eligible++;
            if (unit.repair_attempted) pipeline.repair_attempted++;
            if (repair && unit.repair_attempted) pipeline.repair_terminal_count++;
            else if (disposition === 'processing_interrupted' && !unit.repair_attempted) pipeline.repair_not_attempted++;
            else pipeline.repair_unaccounted++;
          }
        }
        if (!disposition) {
          pipeline.unaccounted_candidate_ids.push(unit.candidate_id);
          continue;
        }
        if (unit.repair_associated) pipeline.repair_recovered++;
        if (repair === 'malformed') pipeline.repair_malformed++;
        if (repair === 'provider_error') diagnostics.repairProviderError = (diagnostics.repairProviderError ?? 0) + 1;
        if (repair === 'returned_none') diagnostics.repairReturnedNone = (diagnostics.repairReturnedNone ?? 0) + 1;
        if (repair === 'unmatched' || repair === 'rejected_after_association') pipeline.repair_still_invalid++;
        const key = disposition === 'rejected_duplicate' ? reason : dispositionKey[disposition];
        if (key) buckets[key] = (buckets[key] ?? 0) + 1;
        else pipeline.accounting_conflicts++;
        if (disposition.startsWith('accepted_')) pipeline.final_valid++;
        if (disposition.startsWith('rejected_')) pipeline.final_rejected++;
        if (disposition === 'rejected_missing_provenance') pipeline.final_missing_provenance++;
        if (disposition === 'rejected_malformed') pipeline.final_malformed++;
        if (disposition === 'rejected_duplicate') pipeline.final_duplicates++;
        pipeline.terminal_candidate_count++;
        pipeline.candidate_terminal_records.push({
          candidate_id: unit.candidate_id, parser_candidate_id: unit.parser_candidate_id,
          terminal_disposition: disposition, reason, repair_disposition: repair,
          shape: shapeAudit?.get(unit.candidate_id) ?? null,
          citation_mapping_strategy: diagnostics.provenanceMapping?.mapping_strategy ?? 'unknown',
        });
      }
      pipeline.candidate_terminal_records = pipeline.candidate_terminal_records.slice(-200);
      pipeline.unaccounted_candidate_ids = pipeline.unaccounted_candidate_ids.slice(-200);
      pipeline.terminal_dispositions_reconciled = pipeline.accounting_conflicts === 0
        && pipeline.candidates_emitted === pipeline.terminal_candidate_count;
      diagnostics.emitted = pipeline.candidates_emitted;
      diagnostics.validated = pipeline.final_valid;
      diagnostics.missingProvenance = pipeline.final_missing_provenance;
      diagnostics.terminalTotal = pipeline.terminal_candidate_count;
      diagnostics.terminalReconciled = pipeline.terminal_dispositions_reconciled;
      diagnostics.repairEligible = pipeline.repair_eligible;
      diagnostics.repairAttempts = pipeline.repair_attempted;
      diagnostics.repairRecovered = pipeline.repair_recovered;
      diagnostics.repairAccepted = buckets.accepted_after_citation_repair ?? 0;
      diagnostics.repairMalformed = pipeline.repair_malformed;
      diagnostics.repairStillInvalid = pipeline.repair_still_invalid;
      diagnostics.repairTerminalReconciled = pipeline.accounting_conflicts === 0 && pipeline.repair_unaccounted === 0
        && pipeline.repair_attempted === pipeline.repair_terminal_count
        && pipeline.repair_eligible === pipeline.repair_terminal_count + pipeline.repair_not_attempted;
    },
  };
}

