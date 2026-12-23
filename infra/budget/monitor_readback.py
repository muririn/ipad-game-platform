"""Offline postconditions for the notification-only stage; no AWS or delivery."""
from decimal import Decimal, InvalidOperation
import re

from reconcile_candidate import APPROVED, demand

THRESHOLDS = (50, 80, 100)
RECEIPT = "MATCH_NOTIFICATION_CONFIGURATION_ONLY; DELIVERY_AND_COVERAGE_UNVERIFIED"


def rows(response, key):
    demand(type(response) is dict and response.get("NextToken") in (None, "")
           and type(response.get(key)) is list, "monitor readback missing or incomplete")
    return response[key]


def valid_amount(raw):
    if type(raw) not in (int, str, Decimal):
        return False
    try:
        amount = Decimal(raw)
        return amount.is_finite() and amount == Decimal("16")
    except InvalidOperation:
        return False


def check_monitor(account, region, topic, recipient, budget, notifications, subscribers, actions):
    """Accept readback only from a caller that already bound queries to the account and budget."""
    demand(type(account) is str and re.fullmatch(r"[0-9]{12}", account)
           and region == APPROVED["region"], "monitor scope")
    demand(type(topic) is str and re.fullmatch(
        f"arn:aws:sns:{APPROVED['region']}:{account}:[A-Za-z0-9_-]{{1,256}}", topic),
        "monitor topic scope")
    demand(type(recipient) is str and 3 <= len(recipient) <= 254
           and re.fullmatch(r"[^\s@]+@[^\s@]+", recipient), "monitor recipient missing or invalid")
    spec = budget.get("Budget") if type(budget) is dict else None
    demand(type(spec) is dict and all(spec.get(k) == v for k, v in (
        ("BudgetName", APPROVED["budgetName"]), ("BudgetType", "COST"), ("TimeUnit", "MONTHLY"),
        ("CostFilters", {"TagKeyValue": [APPROVED["tagFilter"]]}),
    )) and not spec.get("FilterExpression") and not spec.get("MetricsTyping"),
        "monitor budget scope")
    cost_types, limit = spec.get("CostTypes"), spec.get("BudgetLimit")
    demand(type(cost_types) is dict and cost_types.get("IncludeTax") is False
           and type(limit) is dict and set(limit) == {"Amount", "Unit"}
           and limit["Unit"] == "USD" and valid_amount(limit["Amount"]), "monitor budget amount")
    demand(type(subscribers) is dict and all(type(k) is int for k in subscribers)
           and set(subscribers) == set(THRESHOLDS), "monitor subscribers incomplete")
    observed = set()
    for n in rows(notifications, "Notifications"):
        demand(type(n) is dict and n.get("NotificationType") == "ACTUAL"
               and n.get("ComparisonOperator") == "GREATER_THAN" and n.get("ThresholdType") == "PERCENTAGE"
               and type(n.get("Threshold")) in (int, float, Decimal)
               and n["Threshold"] in THRESHOLDS and n["Threshold"] not in observed,
               "monitor notifications drift")
        t = int(n["Threshold"])
        observed.add(t)
        actual = rows(subscribers[t], "Subscribers")
        expected = [{"SubscriptionType": "EMAIL", "Address": recipient}]
        if t == 100:
            expected.append({"SubscriptionType": "SNS", "Address": topic})
        demand(len(actual) == len(expected) and all(x in actual for x in expected), "monitor subscribers drift")
    demand(observed == set(THRESHOLDS) and rows(actions, "Actions") == [], "monitor actions or thresholds drift")
    return RECEIPT
