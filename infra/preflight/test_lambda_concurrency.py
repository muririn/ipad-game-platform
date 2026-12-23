from lambda_concurrency import check_release_headroom
import copy
from datetime import datetime, timezone
import unittest
from lambda_concurrency import check, Hold

NOW = datetime(2026,12,17,12,0,tzinfo=timezone.utc)
ACCOUNT = '222222222222'
STAMP = '2026-12-17T11:59:00Z'

def case(total=10, unreserved=10, desired=0, known=True):
    e = {"caller":{"Account":ACCOUNT},"region":"ap-northeast-1","captured_at":STAMP,
         "lambda_get_account_settings":{"AccountLimit":{"ConcurrentExecutions":total,"UnreservedConcurrentExecutions":unreserved}}}
    if known:
        e["observed_unreserved_floor"] = {"origin":"aws-lambda-rejection","captured_at":STAMP,"account":ACCOUNT,
                                         "region":"ap-northeast-1","minimum":10,"concurrent_executions":total}
    return {"Resources":{"Handler":{"Type":"AWS::Lambda::Function","Properties":{
        "FunctionName":"ipad-game-platform-live-api","ReservedConcurrentExecutions":desired}}}}, e

class Test(unittest.TestCase):
    def test_known_floor_allows_zero_only(self):
        t,e = case()
        self.assertEqual(check(ACCOUNT,'held',t,e,NOW),'CONCURRENCY_PREFLIGHT_ONLY')
        t,e = case(desired=4)
        with self.assertRaisesRegex(Hold,'INSUFFICIENT'):
            check(ACCOUNT,'nominal',t,e,NOW)

    def test_boundary(self):
        for n in (13,14):
            t,e = case(20,n,4)
            if n==13:
                with self.assertRaisesRegex(Hold,'INSUFFICIENT'):
                    check(ACCOUNT,'nominal',t,e,NOW)
            else:
                self.assertEqual(check(ACCOUNT,'nominal',t,e,NOW),'CONCURRENCY_PREFLIGHT_ONLY')

    def test_documented_floor_when_unknown(self):
        t,e = case(1000,103,4,False)
        with self.assertRaisesRegex(Hold,'INSUFFICIENT'):
            check(ACCOUNT,'nominal',t,e,NOW)
        e['lambda_get_account_settings']['AccountLimit']['UnreservedConcurrentExecutions']=104
        self.assertEqual(check(ACCOUNT,'nominal',t,e,NOW),'CONCURRENCY_PREFLIGHT_ONLY')

    def test_stale_or_wrong_scope(self):
        t,e = case()
        for scope in ({'region':'us-east-1'},{'caller':{'Account':'123456789012'}},{'captured_at':'2026-12-17T11:54:59Z'}):
            with self.assertRaises(Hold):
                check(ACCOUNT,'held',t,{**e,**scope},NOW)
        e['observed_unreserved_floor']['concurrent_executions']=100
        with self.assertRaisesRegex(Hold,'FLOOR_EVIDENCE'):
            check(ACCOUNT,'held',t,e,NOW)

    def test_omitted_or_nonliteral_reservations_not_allowed(self):
        t,e = case()
        for value in (None,False,{'Ref':'Capacity'}):
            props=t['Resources']['Handler']['Properties']
            props['ReservedConcurrentExecutions']=value
            with self.assertRaisesRegex(Hold,'TEMPLATE_RESERVATION'):
                check(ACCOUNT,'held',t,e,NOW)
        del props['ReservedConcurrentExecutions']
        with self.assertRaisesRegex(Hold,'TEMPLATE_RESERVATION'):
            check(ACCOUNT,'held',t,e,NOW)
class ProtectedHeadroom(unittest.TestCase):
    ARN = f"arn:aws:sts::{ACCOUNT}:assumed-role/synthetic/569"
    FREEZE = {"Resources": {"FreezeRuntime": {"Type": "AWS::Lambda::Function", "Condition": "EnableFreeze",
        "Properties": {"FunctionName": {"Fn::Sub": "${AWS::StackName}-freeze"}, "ReservedConcurrentExecutions": 1}}}}
    MONITOR = {"Resources": {"ThresholdTopic": {"Type": "AWS::SNS::Topic"},
        "ThresholdTopicPolicy": {"Type": "AWS::SNS::TopicPolicy"}, "MonthlyBudget": {"Type": "AWS::Budgets::Budget"}}}

    def verify(self, stage, t, e, phase, budget):
        return check_release_headroom(ACCOUNT, self.ARN, stage, t, budget_phase=phase,
                                      budget_template=budget, evidence=e, now=NOW)

    def evidence(self, remaining, reservation):
        t, e = case(20, remaining, desired=reservation)
        e["caller"]["Arn"] = self.ARN
        e["caller_after"] = dict(e["caller"])
        e["read_started_at"] = "2026-12-17T11:58:30Z"
        return t, e

    def test_exact_thresholds(self):
        for stage, reservation, threshold in (("held", 0, 10), ("nominal", 4, 14)):
            for phase, extra, budget in (("not-in-operation", 0, None),
                     ("monitor-only", 0, self.MONITOR), ("pending-freeze", 1, self.FREEZE)):
                with self.subTest(stage=stage, phase=phase):
                    t, e = self.evidence(threshold + extra, reservation)
                    self.assertEqual(self.verify(stage, t, e, phase, budget), "CONCURRENCY_PREFLIGHT_ONLY")
                    t, e = self.evidence(threshold + extra - 1, reservation)
                    with self.assertRaisesRegex(Hold, "INSUFFICIENT"):
                        self.verify(stage, t, e, phase, budget)

    def test_stale_backward_and_drifted_sources(self):
        for reason, key, value in (("CALLER_MISMATCH", "caller_after", {"Arn": "other", "Account": ACCOUNT}),
                ("STALE_ACCOUNT_SETTINGS", "read_started_at", "2026-12-17T11:54:59Z"),
                ("STALE_ACCOUNT_SETTINGS", "read_started_at", "2026-12-17T11:59:01Z"),
                ("INVALID_OR_MISSING_EVIDENCE", "caller_after", {})):
            t, e = self.evidence(15, 4)
            e[key] = value
            with self.subTest(reason=reason, key=key), self.assertRaisesRegex(Hold, reason):
                self.verify("nominal", t, e, "pending-freeze", self.FREEZE)

    def test_ambiguous_budget_shape_holds(self):
        wrong = copy.deepcopy(self.FREEZE)
        wrong["Resources"]["FreezeRuntime"]["Properties"]["ReservedConcurrentExecutions"] = True
        for phase, candidate in (("not-in-operation", self.FREEZE), ("monitor-only", self.FREEZE),
                                ("pending-freeze", wrong), ("pending-freeze", {"Resources": {}})):
            t, e = self.evidence(16, 4)
            with self.subTest(phase=phase), self.assertRaisesRegex(Hold, "BUDGET_TEMPLATE"):
                self.verify("nominal", t, e, phase, candidate)
