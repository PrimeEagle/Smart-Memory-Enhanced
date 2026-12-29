import { completedMemorizeOutcome, isMemorizeOutcome, memorizeOutcomeFromException } from './memorize-outcome.js';
import { evaluateCatchUpResumePreflight } from './catchup-recovery-utils.js';
import { isOperatorMemorizeStop } from './memorize-stop-control.js';
import { REVIEW_EXHAUSTED_OWNERS } from './exhausted-owner-review.js';

/** One execution boundary shared by initial and resumed Memorize Chat runs. */
export function createMemorizeRunEngine({ withOwnership = (operation) => operation(), onOwnershipBusy,
  readContinuation, onContinue } = {}) {
  let activeInvocation = null;
  return Object.freeze({
    get active_invocation() { return activeInvocation; },
    async execute(invocation, operation, thisArg = null, args = []) {
      if (activeInvocation) {
        return memorizeOutcomeFromException(Object.assign(new Error('Memorize Chat is already running.'), {
          code: 'already_running',
        }), { kind: 'blocked', resumable: false });
      }
      activeInvocation = Object.freeze({
        invocation_id: invocation?.invocation_id ?? `memorize-engine-${Date.now()}`,
        mode: invocation?.mode === 'resume' ? 'resume' : 'initial',
        started_at: Date.now(),
      });
      try {
        const value = await withOwnership(async () => {
          let attempt = { ...activeInvocation, ...invocation, mode: activeInvocation.mode };
          const attempted = new Set();
          if (attempt.continuation_key) attempted.add(attempt.continuation_key);
          while (true) {
            const result = await operation.call(thisArg, attempt, ...args);
            if (result?.kind !== 'paused' || result.resumable !== true || !readContinuation) return result;
            const next = readContinuation(attempt, result);
            if (!next?.continuation_key || attempted.has(next.continuation_key)) return result;
            attempted.add(next.continuation_key);
            attempt = { ...attempt, ...next, mode: 'resume', automatic: true };
            onContinue?.(attempt);
          }
        });
        if (value?.status === 'ownership_busy') {
          onOwnershipBusy?.();
          return memorizeOutcomeFromException(Object.assign(new Error('Memorize Chat is owned by another tab.'), {
            code: 'already_running',
          }), { kind: 'blocked', resumable: false });
        }
        return isMemorizeOutcome(value) ? value : completedMemorizeOutcome(value);
      } catch (error) {
        const outcome = memorizeOutcomeFromException(error);
        if (outcome.kind === 'paused' || outcome.kind === 'blocked') return outcome;
        throw error;
      } finally {
        activeInvocation = null;
      }
    },
  });
}

/** Exclude attempt allocations, journal receipts and timestamps: they can change without doing work. */
export function memorizeContinuationKey({ checkpoint, authority, eligibility, summaryEnd }) {
  const leaf = authority.pending_obligation;
  return JSON.stringify([
    checkpoint.run_id, eligibility.next_eligible_action, leaf?.obligation_id ?? null,
    leaf?.exact_reason_code ?? null,
    leaf?.budget_state?.transmitted_attempt_ids?.length ?? 0,
    checkpoint.next_source_offset, leaf?.lifecycle?.durably_persisted_record_ids?.length ?? 0,
    leaf?.lifecycle?.unresolved_fragment_ids?.length ?? 0,
    Object.keys(checkpoint.finalization?.completed_phases ?? {}).sort(),
    checkpoint.finalization?.active_phase ?? null, summaryEnd ?? null,
  ]);
}

/** Automatic continuation may only use the same persisted action as manual Resume. */
export function selectAutomaticMemorizeContinuation({ metadata, runId, busy = false, evaluateShortTerm } = {}) {
  const checkpoint = metadata?.catch_up_checkpoint;
  const reason = checkpoint?.run_manifest?.terminal_reason_code;
  if (busy || !runId || checkpoint?.run_id !== runId || reason === 'manual_cancel'
    || isOperatorMemorizeStop(reason)) return null;
  const { authority, eligibility } = evaluateCatchUpResumePreflight(checkpoint, metadata, evaluateShortTerm);
  if (!eligibility.eligible || !eligibility.next_eligible_action
    || eligibility.next_eligible_action === REVIEW_EXHAUSTED_OWNERS) return null;
  return {
    run_id: runId, next_action: eligibility.next_eligible_action,
    continuation_key: memorizeContinuationKey({ checkpoint, authority, eligibility, summaryEnd: metadata.summaryEnd }),
  };
}

/** DOM adapter kept separate so the engine remains deterministic in tests. */
export function bindMemorizeRunEngine(button, engine, handler, describeInvocation = () => ({})) {
  const bound = async function (...args) {
    return engine.execute(describeInvocation.call(this, ...args), handler, this, args);
  };
  button.on('click', bound);
  return bound;
}

