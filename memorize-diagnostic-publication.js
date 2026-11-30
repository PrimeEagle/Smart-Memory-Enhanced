import { createDiagnosticError } from './memorize-domain-dtos.js';
import { publishMemorizeDiagnostics } from './memorize-projections.js';

/** Publish a terminal report only for the outcome of its actual host commit. */
export async function commitMemorizeDiagnostics(execution, {
  stage, commit, onCommitFailure = () => ({}), createdAt = Date.now(),
} = {}) {
  const proposed = publishMemorizeDiagnostics(execution, { createdAt });
  try {
    stage(proposed);
    await commit();
    return { report: proposed, commit_error: null };
  } catch (error) {
    const rootError = createDiagnosticError(error);
    const failed = {
      ...execution,
      ...onCommitFailure(error),
      status: 'partial',
      operational_status: 'partial',
      root_error: rootError,
      controller_exit: { ...execution.controller_exit,
        classification: 'transaction_commit_failure', reason_code: rootError.code,
        ...rootError },
      final_persistence_error: rootError.bounded_message,
      fatal_run_error_count: (Number(execution.fatal_run_error_count) || 0) + 1,
      ...(execution.logical_run ? { logical_run: {
        ...execution.logical_run, terminal_status: 'failed', terminal_reason_code: 'final_persistence_failed',
      } } : {}),
    };
    // This accounting belonged to the proposed successful transaction.
    delete failed.error_accounting;
    return { report: publishMemorizeDiagnostics(failed, { createdAt }), commit_error: error };
  }
}
