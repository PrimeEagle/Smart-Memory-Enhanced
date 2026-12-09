export const MEMORIZE_PAUSE_NOW = 'manual_pause_now';
export const MEMORIZE_STOP_AT_CHECKPOINT = 'manual_stop_at_checkpoint';
export const MEMORY_REQUEST_PAUSED = 'SME_MEMORY_REQUEST_PAUSED';

export const isOperatorMemorizeStop = (reason) =>
  reason === MEMORIZE_PAUSE_NOW || reason === MEMORIZE_STOP_AT_CHECKPOINT;

export function createMemorizeStopControl() {
  let intent = null;
  return Object.freeze({
    get intent() { return intent; },
    request(mode) {
      if (!isOperatorMemorizeStop(mode) || intent === mode || intent === MEMORIZE_PAUSE_NOW) return false;
      intent = mode;
      return true;
    },
    reset() { intent = null; },
  });
}

export const MEMORIZE_SOURCE_MAX_MESSAGES = 12;
export const MEMORIZE_SOURCE_MAX_TOKENS = 3000;
export const MEMORIZE_SUMMARY_MAX_MESSAGES = 32;
export const MEMORIZE_SUMMARY_MAX_SOURCE_TOKENS = 3500;

/** New ranges may shrink; an existing root's exact range is execution identity. */
export function selectMemorizeSourceChunk(messages, offset, obligations, measure, tokenBudget) {
  const start = messages[offset]?.__sme_original_index;
  let exactEnd = null;
  let nextStart = Infinity;
  for (const item of obligations) {
    const range = item.source_range;
    if (item.parent_obligation_id || !Number.isInteger(range?.start) || !Number.isInteger(range?.end)) continue;
    if (range.start === start) exactEnd = Math.max(exactEnd ?? range.end, range.end);
    else if (range.start > start) nextStart = Math.min(nextStart, range.start);
  }
  const chunk = [];
  let tokens = 0;
  for (let index = offset; index < messages.length; index++) {
    const message = messages[index];
    const sourceIndex = message.__sme_original_index;
    const cost = measure(message);
    if (exactEnd != null ? sourceIndex > exactEnd : chunk.length > 0 && (
      sourceIndex >= nextStart || chunk.length >= MEMORIZE_SOURCE_MAX_MESSAGES
      || tokens + cost > Math.min(tokenBudget, MEMORIZE_SOURCE_MAX_TOKENS)
    )) break;
    chunk.push(message);
    tokens += cost;
  }
  return { chunk, tokens };
}

/** Release the caller on pause, not the physical provider slot. */
export function createMemoryRequestQueue(getConcurrency) {
  const pending = [];
  const active = new Set();
  let paused = false;
  const pauseError = () => Object.assign(new Error('Memory request interrupted by Pause now.'), {
    name: 'AbortError', code: MEMORY_REQUEST_PAUSED,
  });
  const drain = () => {
    while (!paused && ![...active].some((item) => item.detached)
      && active.size < getConcurrency() && pending.length) {
      const item = pending.shift();
      active.add(item);
      // Invoke immediately, so a pause cannot detach a job that has not
      // entered its own cancellation epoch yet.
      let result;
      try { result = item.run(); } catch (error) { result = Promise.reject(error); }
      Promise.resolve(result).then(item.resolve, item.reject).finally(() => {
        active.delete(item);
        drain();
      });
    }
  };
  return Object.freeze({
    enqueue(run) {
      if (paused) return Promise.reject(pauseError());
      return new Promise((resolve, reject) => {
        pending.push({ run, resolve, reject, detached: false });
        drain();
      });
    },
    clear() { while (pending.length) pending.shift().resolve(''); },
    pause() {
      paused = true;
      while (pending.length) pending.shift().reject(pauseError());
      for (const item of active) {
        item.detached = true;
        item.reject(pauseError());
      }
    },
    resume() { paused = false; drain(); },
    get draining() { return [...active].some((item) => item.detached); },
  });
}
