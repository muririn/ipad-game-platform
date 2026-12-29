import copy
import json
import unittest
from unittest.mock import patch

import paired_storage_readonly as pair
import test_historical_held_storage_audit as fx
from test_audit_held_storage import gh,audit_rows,event
from test_stopped_storage_preview import CHANGE,GUID,ROOT,STACK,fake,fixture

class Tests(unittest.TestCase):
    def check(self, bad=None):
        doc,env,new_read,_=fx.HistoricalAudit().fixture(1,None)
        body,raw,manifest,pin=fixture()
        name=f"{pair.storage.CHANGE}-{pair.newer.RUN}-{pair.newer.ATTEMPT}"
        ident=ROOT+f"changeSet/{name}/{GUID}"
        responses=fake(body)
        self.calls=[]
        def get(url, token):
            self.assertEqual(token,env["AUDIT_GITHUB_TOKEN"])
            self.assertIn(url,(pair.legacy.URL,pair.newer.URL))
            return gh() if url==pair.legacy.URL else doc
        def read(service,op,**p):
            self.calls.append(op)
            if op=="lookup-events":
                if p["StartTime"]==pair.legacy.START:
                    self.assertEqual(p,pair.lookup_args(pair.legacy.START,pair.legacy.END,25))
                    return audit_rows(event())
                self.assertEqual(p,pair.lookup_args(pair.newer.START,pair.newer.END,50))
                response=new_read(service,op,**p)
                e=json.loads(response["Events"][0]["CloudTrailEvent"])
                e["requestParameters"].pop("changeSetType",None)
                response["Events"][0]["CloudTrailEvent"]=json.dumps(e)
                return response
            if op=="describe-change-set":
                if p["ChangeSetName"]==ident:
                    self.assertEqual(p,{"ChangeSetName":ident})
                    return new_read(service,op,**p)
                self.assertEqual(p,{"ChangeSetName":CHANGE,"StackName":STACK})
                return copy.deepcopy(responses[op])
            self.assertEqual(service,"cloudformation")
            if op=="get-template":
                self.assertIn(p["ChangeSetName"],(ident,CHANGE))
                self.assertEqual(p,dict(StackName=STACK,ChangeSetName=p["ChangeSetName"],TemplateStage="Original"))
                if bad=="original" and p["ChangeSetName"]==CHANGE:
                    return {"TemplateBody":"{}","StagesAvailable":["Original"]}
                return copy.deepcopy(responses[op])
            self.assertEqual(p,dict(StackName=STACK))
            if op=="list-change-sets":
                rows=[dict(ChangeSetId=i,ChangeSetName=n,StackId=STACK, StackName=pair.storage.STACK,Status="CREATE_COMPLETE",ExecutionStatus="AVAILABLE")
                      for i,n in ((CHANGE,pair.storage.CHANGE),(ident,name))]
                if bad=="drift" and self.calls.count(op)==2:
                    rows[0]["ExecutionStatus"]="OBSOLETE"
                if bad=="unknown":
                    rows.append(rows[0] | {"ChangeSetId":"other"})
                return {"Summaries":rows}
            self.assertIn(op,("describe-stacks","list-stack-resources"))
            return copy.deepcopy(responses[op])
        if bad=="owner":
            env["GITHUB_REF"]="refs/heads/other"
        if bad=="provenance":
            doc["head_branch"]="other"
        with patch.object(pair,"ORIGINAL_SHA256",pin):
            return pair.reconcile_pair(env,get=get,read=read,raw=raw,manifest=manifest)
    def test_happy(self):
        self.assertEqual(self.check(),"OBSERVED_TWO_PINNED_NO_APPLY",self.calls)
        self.assertEqual(self.calls.count("get-template"),2)
        self.assertEqual(self.calls.count("list-change-sets"),2)
    def test_rejected(self):
        for mode in ("owner","provenance"):
            with self.subTest(mode=mode):
                self.assertEqual(self.check(mode),"HOLD_PAIR_READ_UNCONFIRMED")
                self.assertEqual(self.calls,[])
        self.assertEqual(self.check("original"),"HOLD_PAIR_READ_UNCONFIRMED")
        self.assertEqual(self.calls.count("list-change-sets"),1)
    def test_classifications(self):
        for mode,reason in (("drift","HOLD_DRIFT"),("unknown","HOLD_UNKNOWN")):
            with self.subTest(mode=mode):
                self.assertEqual(self.check(mode),reason)
