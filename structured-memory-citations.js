/** Contract for citations to the numbered source excerpt, before provenance remapping. */
export function structuredCitationContract(sourceMessageCount) {
  const bounded = Number.isSafeInteger(sourceMessageCount) && sourceMessageCount >= 0;
  const maximum = bounded ? sourceMessageCount - 1 : null;
  return {
    schema: { type: 'array', minItems: 1, items: {
      type: 'integer', minimum: 0, ...(bounded ? { maximum } : {}),
    } },
    instruction: bounded && sourceMessageCount === 0 ? 'No source messages are available; do not emit records.'
      : `Every record must cite a non-empty array of integer source indices from the numbered excerpt${bounded ? ` (0–${maximum})` : ''}.`,
  };
}

export function validateStructuredCitations(value, { sourceMessageCount, allowedIndices } = {}) {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) {
    return { reason: 'missing_source_provenance', indices: [] };
  }
  if (!Array.isArray(value) || Array.from(value).some((index) => !Number.isSafeInteger(index) || index < 0)) {
    return { reason: 'invalid_source_provenance', indices: [] };
  }
  if (value.some((index) => (allowedIndices && !allowedIndices.has(index))
    || (Number.isSafeInteger(sourceMessageCount) && index >= sourceMessageCount))) {
    return { reason: 'source_provenance_outside_window', indices: [] };
  }
  return { reason: null, indices: [...new Set(value)] };
}
