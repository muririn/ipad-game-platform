"""Build comparable per-service rows from offline, redacted source receipts."""
from datetime import date, datetime, timezone
from billing_coverage import EXPECTED

COMMON = ("period_start", "period_end", "billing_view", "unit", "metric", "charge_basis", "scope")

def pair_receipts(account, project, *, now, max_skew_s):
    """Return (reason, row). A missing line item is never an observed zero."""
    if (type(now) is not int or type(max_skew_s) is not int or max_skew_s < 0
            or not isinstance(account,dict) or not isinstance(project,dict)):
        return "UNKNOWN_INPUT", None
    if (account.get("tag_filter") is not None or project.get("tag_filter")!="IpadGameBudgetScope=production"
            or any(account.get(k)!=project.get(k) for k in COMMON)
            or account.get("scope")!="all-regions-plus-global"
            or account.get("unit")!="USD" or account.get("metric")!="UnblendedCost"
            or account.get("charge_basis")!="usage-only-netting-disabled"
            or not isinstance(account.get("billing_view"),str) or not account["billing_view"]):
        return "UNKNOWN_SCOPE", None
    start, end = account.get("period_start"),account.get("period_end")
    try:
        first,last=(date.fromisoformat(k) for k in (start,end))
        if first.isoformat()!=start or last.isoformat()!=end or first>=last:
            return "UNKNOWN_PERIOD",None
        end_time=int(datetime(last.year,last.month,last.day,tzinfo=timezone.utc).timestamp())
    except (TypeError,ValueError,OverflowError):
        return "UNKNOWN_PERIOD",None
    a,b=account.get("observed_at"),project.get("observed_at")
    if (type(a) is not int or type(b) is not int or not end_time<=min(a,b)<=max(a,b)<=now
            or abs(a-b)>max_skew_s):
        return "UNKNOWN_STALE",None
    if any(r.get("complete") is not True or r.get("estimated") is not False for r in (account,project)):
        return "UNKNOWN_LAG",None
    service=account.get("service")
    if (service not in EXPECTED or project.get("service")!=service
            or "amount" not in account or "amount" not in project):
        return "UNKNOWN_MISSING",None
    return None,dict(service=service,scope=account["scope"],period=f"{start}/{end}",observed_at=min(a,b),
        report_complete=True,estimated=False,tag_active=project.get("tag_active") is True,
        unit=account["unit"],metric=account["metric"],account_service_usd=account["amount"],
        tagged_service_usd=project["amount"])
