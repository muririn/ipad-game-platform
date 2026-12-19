const oid = v => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const check = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(v);

// expected and receipt must both originate in trusted orchestration.
export function verifyLocalCiReceipt(receipt, expected) {
  const fields = ['base', 'head', 'tree', 'workflowBlob'];
  if (!expected || receipt?.schema !== 1 || receipt.complete !== true ||
      !fields.every(k => oid(expected[k]) && receipt[k] === expected[k]) ||
      !Array.isArray(expected.checks) || expected.checks.length < 1 || expected.checks.length > 128 ||
      !Array.isArray(receipt.checks) || receipt.checks.length !== expected.checks.length) return false;
  const pending = new Set();
  for (const id of expected.checks) {
    if (!check(id) || pending.has(id)) return false;
    pending.add(id);
  }
  for (const row of receipt.checks) {
    if (row?.exitCode !== 0 || !pending.delete(row.id)) return false;
  }
  return pending.size === 0;
}
