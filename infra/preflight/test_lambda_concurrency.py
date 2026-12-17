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
