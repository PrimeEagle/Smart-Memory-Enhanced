import { META_KEY } from './constants.js';
import { evaluateCatchUpResumePreflight } from './catchup-recovery-utils.js';
import { applyVerifiedProviderAccess } from './memorize-execution-kernel.js';
import { resolveLongtermLeafWindow } from './longterm-recovery-tree.js';
import { sourceWindowFingerprint } from './extraction-window-utils.js';
import { beginCatchUpTransaction, commitCatchUpTransaction, rollbackCatchUpTransaction,
  saveChatMetadata, getActiveCatchUpTransactionSnapshot } from './catchup-transaction.js';

function matchesSource(context, checkpoint, check) {
  const ledger = checkpoint.run_manifest.obligation_ledger;
  const leaf = ledger.obligations[check.leaf_id];
  let root = leaf;
  while (root.parent_obligation_id) root = ledger.obligations[root.parent_obligation_id];
  const { start, end } = root.source_range;
  const messages = context.chat.slice(start, end + 1)
    .map((message, i) => ({ ...message, __sme_original_index: start + i }))
    .filter(message => message.mes && !message.is_system);
  const window = resolveLongtermLeafWindow(ledger, root.obligation_id, leaf.obligation_id, messages);
  return window && window.length === leaf.source_range.message_count
    && sourceWindowFingerprint(window) === check.source_fingerprint;
}

// Called under chat ownership. Never hold a save transaction across the network
// wait. Revalidate the exact denial and source before publishing any change.
export async function verifyProviderAccess({ context, probe, isCurrent }) {
  const metadata = context.chatMetadata[META_KEY];
  const checkpoint = metadata?.catch_up_checkpoint;
  const read = () => evaluateCatchUpResumePreflight(checkpoint, metadata, undefined,
    getActiveCatchUpTransactionSnapshot()).access_check;
  const check = read();
  if (!check || !isCurrent() || !matchesSource(context, checkpoint, check)) return 'unavailable';
  if (!await probe()) return 'denied';
  if (!isCurrent() || context.chatMetadata[META_KEY] !== metadata
    || metadata.catch_up_checkpoint !== checkpoint || JSON.stringify(read()) !== JSON.stringify(check)
    || !matchesSource(context, checkpoint, check)) return 'stale';
  const aggregate = applyVerifiedProviderAccess(checkpoint.run_manifest.obligation_ledger, check);
  if (!aggregate) return 'unavailable';
  const proposal = { ...checkpoint, status: 'awaiting_manual_resume', updated_at: Date.now(),
    run_manifest: { ...checkpoint.run_manifest, obligation_ledger: aggregate,
      execution_kernel_revision: aggregate.execution_kernel.revision } };
  const { authority, eligibility } = evaluateCatchUpResumePreflight(proposal, metadata);
  if (!eligibility.eligible || !authority.provider_call_permitted
    || authority.pending_obligation?.obligation_id !== check.leaf_id) return 'unavailable';
  const transaction = beginCatchUpTransaction(context, {
    phase: 'provider_access_check', logical_run_id: check.run_id,
  });
  try {
    metadata.catch_up_checkpoint = proposal;
    await saveChatMetadata(context);
    await commitCatchUpTransaction(transaction);
    return 'verified';
  } finally {
    if (transaction.state === 'active') rollbackCatchUpTransaction(transaction);
  }
}
