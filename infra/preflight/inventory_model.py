"""Offline classification model, not an AWS driver or an apply gate."""
def classify(first, last, target, pins, *, stack_name):
    """pins comes from two independent history/original checks, never listing names."""
    def snapshot(response):
        if not isinstance(response, dict):
            return "HOLD_INVALID", None
        if response.get("NextToken") is not None:
            return "HOLD_INCOMPLETE", None
        rows = response.get("Summaries")
        if not isinstance(rows, list):
            return "HOLD_INVALID", None
        result = {}
        for row in rows:
            fields = ("ChangeSetId", "StackId", "StackName", "ChangeSetName", "Status", "ExecutionStatus")
            if not isinstance(row, dict) or any(not isinstance(row.get(k), str) or not row[k] for k in fields):
                return "HOLD_INVALID", None
            ident, stack, listed_name, name, status, execution = (row[k] for k in fields)
            if ident in result:
                return "HOLD_DUPLICATE", None
            if (stack != target or listed_name != stack_name
                    or row.get("ParentChangeSetId") is not None
                    or row.get("IncludeNestedStacks") is not None and row["IncludeNestedStacks"] is not False
                    or row.get("RootChangeSetId") not in (None, ident)):
                return "HOLD_SCOPE", None
            result[ident] = name, status, execution
        return None, result

    if not isinstance(pins, dict) or len(pins) != 2 or any(
            not isinstance(item, str) or not item for item in (*pins, *pins.values())
            ) or len(set(pins.values())) != 2:
        return "HOLD_PROVENANCE"
    reason, before = snapshot(first)
    if reason:
        return reason
    reason, after = snapshot(last)
    if reason:
        return reason
    if before != after:
        return "HOLD_DRIFT"
    if before.keys() - pins.keys():
        return "HOLD_UNKNOWN"
    if pins.keys() - before.keys():
        return "HOLD_PIN_MISSING"
    if any(before[ident] != (name, "CREATE_COMPLETE", "AVAILABLE") for ident, name in pins.items()):
        return "HOLD_STATE"
    return "OBSERVED_TWO_PINNED_NO_APPLY"
