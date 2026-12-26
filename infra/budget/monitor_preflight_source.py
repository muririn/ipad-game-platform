"""Bind provisional monitor observations inside one trusted read execution."""
import re

from monitor_preflight import STACK, TAG, check_preflight, status
from reconcile_candidate import APPROVED, Hold, demand

BILLING_REGION = "us-east-1"


def read_preflight(account, read):
    """Use a trusted, single-session read transport; return only a fixed verdict.

    The transport must pin a credential snapshot, use the official service
    endpoints, and normalize service errors to response dictionaries. This module
    does not build a transport or authenticate a caller-supplied file or callback.
    """
    demand(type(account) is str and re.fullmatch(r"[0-9]{12}", account), "HOLD_IDENTITY")

    def call(service, region, operation, **params):
        try:
            result = read(service, region, operation, **params)
        except Exception:
            raise Hold("HOLD_READ_TRANSPORT") from None
        demand(type(result) is dict, "HOLD_READ_RESPONSE")
        return result

    def identity():
        result = call("sts", APPROVED["region"], "GetCallerIdentity")
        demand(status(result, 200) and "Error" not in result
               and result.get("Account") == account
               and all(type(result.get(k)) is str and result[k] for k in ("Arn", "UserId")),
               "HOLD_IDENTITY")
        return result

    first = identity()
    stack_params = {"StackName": STACK}
    stack = call("cloudformation", APPROVED["region"], "DescribeStacks", **stack_params)
    budget_params = {"AccountId": account, "BudgetName": APPROVED["budgetName"]}
    budget = call("budgets", BILLING_REGION, "DescribeBudget", **budget_params)
    tag_params = {"TagKeys": [TAG]}
    tags = call("ce", BILLING_REGION, "ListCostAllocationTags", **tag_params)
    last = identity()
    demand(all(first[k] == last[k] for k in ("Account", "Arn", "UserId")), "HOLD_IDENTITY_CHANGED")
    return check_preflight(
        account, first,
        {"request": {**stack_params, "operation": "DescribeStacks",
                     "account": account, "region": APPROVED["region"]}, "response": stack},
        {"request": {**budget_params, "operation": "DescribeBudget"}, "response": budget},
        {"request": {"TagKeys": [TAG], "operation": "ListCostAllocationTags", "account": account},
         "response": tags},
    )
