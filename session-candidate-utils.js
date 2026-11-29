import { candidateIdentityOf } from './candidate-identity.js';

/**
 * Split representation, not evidence: every part keeps the parser identity
 * but gets its own citation work key and durable storage ID. The scope is
 * the producing attempt, which stays the same on journal replay.
 */
export function repairSessionCandidateShapes(candidates = [], { maximumLength = 240, recordScope } = {}) {
  const records = [];
  const rejected = [];
  let repairedCount = 0;
  for (const candidate of candidates ?? []) {
    const content = String(candidate?.content ?? '').replace(/\s+/g, ' ').trim();
    if (content.length >= 5 && content.length <= maximumLength) {
      records.push(content === candidate.content ? candidate : { ...candidate, content });
      if (content !== candidate.content) repairedCount++;
      continue;
    }
    if (content.length <= maximumLength) {
      rejected.push({ candidate, reason_code: 'invalid_candidate_shape' });
      continue;
    }
    const sentences = content.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((part) => part.trim()).filter(Boolean) ?? [];
    if (sentences.length < 2 || sentences.some((part) => part.length > maximumLength || part.length < 5)) {
      rejected.push({ candidate, reason_code: 'invalid_candidate_shape' });
      continue;
    }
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
    if (!parts.length || parts.some((part) => part.length < 5 || part.length > maximumLength)) {
      rejected.push({ candidate, reason_code: 'invalid_candidate_shape' });
      continue;
    }
    const parserId = candidateIdentityOf(candidate);
    if (!parserId || !recordScope) throw new TypeError('Session shape splitting requires parser identity and record scope.');
    records.push(...parts.map((part, index) => {
      const workId = `${parserId}-part-${index + 1}`;
      return {
        ...candidate, content: part,
        id: `session-part:${encodeURIComponent(recordScope)}:${workId}`,
        _citation_candidate_id: workId,
      };
    }));
    repairedCount++;
  }
  return { records, rejected, repaired_count: repairedCount };
}

