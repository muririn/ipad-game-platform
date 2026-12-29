"""Pure evidence check before creating a notification-only change set."""
import re

from reconcile_candidate import APPROVED, demand

STACK = "ipad-game-budget-guard"
TAG = "IpadGameBudgetScope"
MATCH = "MATCH_PREFLIGHT_EVIDENCE_ONLY; NO_AWS_ACTION_AUTHORIZED"


def response(observation, expected_request, label):
    # Request metadata must come from the same trusted caller as the response;
    # this pure function cannot authenticate an arbitrary input snapshot.
    demand(type(observation) is dict and set(observation) == {"request", "response"}
           and observation["request"] == expected_request
           and type(observation["response"]) is dict, label)
    return observation["response"]


def status(result, expected):
    meta = result.get("ResponseMetadata")
    return (type(meta) is dict and type(meta.get("HTTPStatusCode")) is int
            and meta["HTTPStatusCode"] == expected)


def absent(result, code, label, message=None):
    error = result.get("Error")
    demand(set(result) == {"Error", "ResponseMetadata"} and status(result, 400)
           and type(error) is dict and error.get("Code") == code
           and (message is None or error.get("Message") == message), label)


def check_preflight(expected_account, identity, stack, budget, tags):
    """Check exact provisional source evidence; never issue any AWS calls."""
    demand(type(expected_account) is str and re.fullmatch(r"[0-9]{12}", expected_account)
           and type(identity) is dict and status(identity, 200)
           and identity.get("Account") == expected_account, "HOLD_IDENTITY")

    target = {"account": expected_account, "region": APPROVED["region"]}
    cfn = response(stack, {**target, "operation": "DescribeStacks", "StackName": STACK},
                   "HOLD_STACK_SCOPE")
    absent(cfn, "ValidationError", "HOLD_STACK_NOT_PROVEN_ABSENT",
           f"Stack with id {STACK} does not exist")

    project_budget = response(budget, {"operation": "DescribeBudget",
                              "AccountId": expected_account, "BudgetName": APPROVED["budgetName"]},
                              "HOLD_BUDGET_SCOPE")
    absent(project_budget, "NotFoundException", "HOLD_BUDGET_NOT_PROVEN_ABSENT")

    cost_tags = response(tags, {"operation": "ListCostAllocationTags", "account": expected_account,
                                "TagKeys": [TAG]}, "HOLD_TAG_SCOPE")
    rows = cost_tags.get("CostAllocationTags")
    demand(status(cost_tags, 200) and "Error" not in cost_tags
           and ("NextToken" not in cost_tags or cost_tags["NextToken"] is None)
           and type(rows) is list and len(rows) == 1 and type(rows[0]) is dict
           and rows[0].get("TagKey") == TAG and rows[0].get("Status") == "Active"
           and rows[0].get("Type") == "UserDefined", "HOLD_TAG_NOT_PROVEN_ACTIVE")
    return MATCH
