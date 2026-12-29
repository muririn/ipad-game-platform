"""Produce a redacted summary for private review; this is not a release gate."""
from billing_coverage import EXPECTED
from evidence_bundle import assess_bundle

def summarize(account, project, **window):
    states=assess_bundle(account,project,**window)
    unknown=sum(states[service].startswith("UNKNOWN_") for service in EXPECTED)
    residual=sum(states[service]=="UNATTRIBUTED_ACCOUNT_RESIDUAL" for service in EXPECTED)
    equal=len(EXPECTED)-unknown-residual
    return {
        "schema": "billing-coverage-offline-v1",
        "authority": "unverified-offline-input",
        "unknown_count":unknown,
        "account_residual_count":residual,
        "no_observed_residual_count":equal,
        "service_codes":states,
    }
