import { sourceRange, sourceWindowFingerprint, recoveryLeafId } from './extraction-window-utils.js';

// A parent with registered children is an aggregation boundary, never a
// provider target. Validate the saved partition rather than splitting again.
export function orderedLongtermChildren(parent, lookup) {
  const ids = parent?.expected_child_obligation_ids;
  if (parent?.tier !== 'longterm' || parent.owner !== '@multi-owner'
    || !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return null;
  const children = ids.map(lookup);
  if (children.some((child, index) => !child || child.obligation_id !== ids[index]
    || child.logical_run_id !== parent.logical_run_id || child.parent_obligation_id !== parent.obligation_id
    || child.owner !== parent.owner || child.tier !== parent.tier || !child.source_fingerprint
    || !Number.isInteger(child.source_range?.start) || !Number.isInteger(child.source_range?.end)
    || !Number.isInteger(child.source_range.message_count) || child.source_range.message_count < 1
    || child.source_range.end < child.source_range.start)) return null;
  children.sort((a, b) => a.source_range.start - b.source_range.start);
  if (children[0].source_range.start !== parent.source_range?.start
    || children.at(-1).source_range.end !== parent.source_range?.end
    || children.some((child, index) => index && child.source_range.start <= children[index - 1].source_range.end)) return null;
  return children;
}

export function hasLongtermChildRoute(ledger, leaf) {
  if (!leaf?.parent_obligation_id || leaf.tier !== 'longterm') return false;
  const lookup = (id) => ledger?.obligations?.[id];
  let child = leaf;
  const descendants = [];
  for (let depth = 0; child.parent_obligation_id; depth++) {
    if (depth >= 8) return false;
    const parent = lookup(child.parent_obligation_id);
    const children = orderedLongtermChildren(parent, lookup);
    if (!children?.some((item) => item.obligation_id === child.obligation_id)
      || parent.checkpoint_eligible || parent.next_eligible_action !== 'aggregate_completed_children') return false;
    descendants.push(...children);
    child = parent;
  }
  return descendants.every(item => item.obligation_id === recoveryLeafId(
    child.obligation_id, item.source_range, item.source_fingerprint));
}

export function materializeLongtermChildren(parent, children, messages) {
  if (!children || sourceWindowFingerprint(messages) !== parent.source_fingerprint) return null;
  const indices = sourceRange(messages).source_indices;
  let offset = 0;
  const windows = [];
  for (const child of children) {
    const window = messages.slice(offset, offset + child.source_range.message_count);
    const range = sourceRange(window);
    if (!window.length || range.start !== child.source_range.start || range.end !== child.source_range.end
      || range.message_count !== child.source_range.message_count
      || sourceWindowFingerprint(window) !== child.source_fingerprint
      || indices[offset] !== range.start) return null;
    windows.push(window);
    offset += window.length;
  }
  return offset === messages.length ? windows : null;
}

// Local review and provider execution must agree on the exact saved window.
export function resolveLongtermLeafWindow(ledger, rootId, leafId, messages) {
  const lookup = id => ledger?.obligations?.[id];
  const leaf = lookup(leafId);
  if (!leaf || leaf.checkpoint_eligible || leaf.expected_child_obligation_ids?.length) return null;
  if (rootId === leafId) return messages;
  if (!hasLongtermChildRoute(ledger, leaf)) return null;
  const path = [];
  let current = leaf;
  while (current.parent_obligation_id) {
    path.unshift(current.obligation_id);
    current = lookup(current.parent_obligation_id);
  }
  if (current.obligation_id !== rootId) return null;
  for (const id of path) {
    const children = orderedLongtermChildren(current, lookup);
    const windows = materializeLongtermChildren(current, children, messages);
    if (!windows) return null;
    messages = windows[children.findIndex(child => child.obligation_id === id)];
    current = lookup(id);
  }
  return messages;
}
