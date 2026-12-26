"""Classify offline billing evidence collected for a single comparison window."""
from billing_coverage import EXPECTED, assess
from evidence_pair import COMMON, pair_receipts

def assess_bundle(account, project, *, now, period, max_age_s, max_skew_s):
    def unknown(code):
        return dict.fromkeys(EXPECTED, code)

    if (type(now) is not int or type(max_age_s) is not int or max_age_s <= 0
            or type(max_skew_s) is not int or max_skew_s < 0 or not isinstance(period,str)
            or not isinstance(account,dict) or not isinstance(project,dict)):
        return unknown("UNKNOWN_INPUT")
    for bundle in (account, project):
        if bundle.get("source_status") != "observed":
            return unknown("UNKNOWN_SOURCE")
        if not isinstance(bundle.get("rows"),list) or any(
            not isinstance(row,dict) or row.get("service") not in EXPECTED for row in bundle["rows"]
        ):
            return unknown("UNKNOWN_INPUT")
    if (any(account.get(key)!=project.get(key) for key in COMMON)
            or f"{account.get('period_start')}/{account.get('period_end')}" != period):
        return unknown("UNKNOWN_SCOPE")

    grouped=[]
    for bundle in (account,project):
        index={service:[] for service in EXPECTED}
        common={key:bundle.get(key) for key in (*COMMON,"tag_filter","tag_active","complete","estimated","observed_at")}
        for row in bundle["rows"]:
            idx=index[row["service"]]
            idx.append(dict(common,service=row["service"],**({"amount":row["amount"]} if "amount" in row else {})))
        grouped.append(index)
    output={}
    for service in EXPECTED:
        a,p=(idx[service] for idx in grouped)
        if len(a)>1 or len(p)>1:
            output[service]="UNKNOWN_DUPLICATE"
        elif not a or not p:
            output[service]="UNKNOWN_MISSING"
        else:
            reason,row=pair_receipts(a[0],p[0],now=now,max_skew_s=max_skew_s)
            output[service]=reason or assess(now=now,period=period,max_age_s=max_age_s,rows=[row])[service]
    return output
