"""Offline evidence classification; no pricing recommendations or AWS client."""
from decimal import Decimal
import re

EXPECTED = ("S3", "DYNAMODB", "CLOUDFRONT", "API_GATEWAY", "COGNITO", "LAMBDA", "CLOUDWATCH_LOGS")
AMOUNT = re.compile(r"[0-9]{1,18}(?:\.[0-9]{1,18})?")

def assess(*, now, period, max_age_s, rows):
    if (type(now) is not int or not isinstance(period, str) or not isinstance(rows,list)
            or type(max_age_s) is not int or max_age_s <= 0):
        return {service: "UNKNOWN_INPUT" for service in EXPECTED}
    grouped={service:[] for service in EXPECTED}
    for row in rows:
        if not isinstance(row,dict) or row.get("service") not in EXPECTED:
            return {service: "UNKNOWN_INPUT" for service in EXPECTED}
        grouped[row["service"]].append(row)
    result={}
    for service, entries in grouped.items():
        if len(entries)!=1:
            result[service] = "UNKNOWN_MISSING" if not entries else "UNKNOWN_DUPLICATE"
            continue
        row=entries[0]
        # Per-region usage can miss global services. Completeness is separate
        # from successful retrieval, tag activation, and dollar amount.
        if row.get("scope")!="all-regions-plus-global" or row.get("period")!=period:
            result[service]="UNKNOWN_SCOPE"
        elif type(row.get("observed_at")) is not int or not 0 <= now - row["observed_at"] <= max_age_s:
            result[service]="UNKNOWN_STALE"
        elif row.get("report_complete") is not True or row.get("estimated") is not False:
            result[service]="UNKNOWN_LAG"
        elif row.get("tag_active") is not True:
            result[service]="UNKNOWN_TAG"
        else:
            # Exact AWS-style decimal strings preserve very small charges.
            keys = ("account_service_usd", "tagged_service_usd")
            if (row.get("unit")!="USD" or row.get("metric")!="UnblendedCost"
                    or any(not isinstance(row.get(k),str) or AMOUNT.fullmatch(row[k]) is None for k in keys)):
                result[service]="UNKNOWN_AMOUNT"
                continue
            account, tagged = (Decimal(row[k]) for k in keys)
            if account < tagged:
                result[service]="UNKNOWN_SCOPE"
            elif account > tagged:
                # Difference is not automatically a project charge or a leak.
                result[service]="UNATTRIBUTED_ACCOUNT_RESIDUAL"
            else:
                result[service]="OBSERVED_NO_RESIDUAL"
    return result
