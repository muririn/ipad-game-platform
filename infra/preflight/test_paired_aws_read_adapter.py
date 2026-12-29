from types import SimpleNamespace
from unittest import TestCase
from account_preflight import Hold
import paired_aws_read_adapter as a
from test_stopped_storage_preview import ACCOUNT, STACK, ROOT, GUID, CHANGE

class Tests(TestCase):
    def read(self, result=None):
        self.calls=[]
        def call(args):
            self.calls.append(args)
            return result or SimpleNamespace(returncode=0,stdout=b"{}")
        return a.make_reader(ACCOUNT,invoke=call)
    def test_exact_windows(self):
        r=self.read()
        for h,n in ((a.legacy,25),(a.newer,50)):
            self.assertEqual(r("cloudtrail","lookup-events",**a.lookup_args(h.START,h.END,n)),{})
            self.assertIn("--no-paginate",self.calls[-1])
            self.assertEqual(self.calls[-1][-2:],["--max-results",str(n)])
    def test_no_effectful_or_other_resources(self):
        r=self.read()
        for op,p in (("execute-change-set",{}),("delete-change-set",{}),
                     ("list-change-sets",dict(StackName="elsewhere")),
                     ("list-change-sets",dict(StackName=STACK,NextToken="bogus")),
                     ("get-template",dict(StackName=STACK,ChangeSetName=CHANGE,TemplateStage="Processed")),
                     ("describe-change-set",dict(ChangeSetName=CHANGE))):
            with self.subTest(op=op,p=p),self.assertRaisesRegex(Hold,"PAIR_ADAPTER_SCOPE"):
                r("cloudformation",op,**p)
        with self.assertRaisesRegex(Hold,"PAIR_ADAPTER_SCOPE"):
            r("cloudtrail","lookup-events",**a.lookup_args(a.legacy.START,a.newer.END,25))
        self.assertEqual(self.calls,[])
    def test_the_two_known_names(self):
        r=self.read()
        self.assertEqual(r("cloudformation","describe-change-set",StackName=STACK,ChangeSetName=CHANGE),{})
        cid=ROOT+f"changeSet/{a.storage.CHANGE}-{a.newer.RUN}-{a.newer.ATTEMPT}/{GUID}"
        self.assertEqual(r("cloudformation","describe-change-set",ChangeSetName=cid),{})
        self.assertEqual(r("cloudformation","get-template",StackName=STACK,ChangeSetName=cid,TemplateStage="Original"),{})
    def test_failure_never_leaks_response(self):
        for status,body in ((1,b"private"),(0,b'{"k":1,"k":2}'),(0,b'[]'),(0,b'x'*(a.MAX_RESPONSE+1))):
            r=self.read(SimpleNamespace(returncode=status,stdout=body,stderr=b"private"))
            with self.assertRaisesRegex(Hold,r"^PAIR_ADAPTER_RESPONSE$"):
                r("cloudformation","list-change-sets",StackName=STACK)
