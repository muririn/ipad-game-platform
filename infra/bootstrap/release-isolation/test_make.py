import json
from pathlib import Path
import unittest
from make import template,SUB
class Test(unittest.TestCase):
    def test_closed_defaults(self):
        t=template()
        self.assertEqual(t["Parameters"]["CreateReleaseRoles"]["Default"],"false")
        self.assertEqual(t["Parameters"]["ReleaseLatch"]["Default"],"stopped")
        stop=t["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"]["Statement"]
        self.assertEqual(stop[0]["Action"],["s3:PutObject"])
        self.assertEqual(stop[0]["Effect"],"Deny")
    def test_exact_stop_policy_identity_and_checked_in_template(self):
        generated = template()
        checked_in = json.loads(Path(__file__).with_name("release-roles.json").read_text())
        self.assertEqual(checked_in, generated)
        properties = generated["Resources"]["ReleaseStop"]["Properties"]
        self.assertEqual(properties["ManagedPolicyName"], "ipad-game-release-latch-tokyo-v1")
        self.assertEqual(properties["Path"], "/ipad-game/budget/")

    def test_exact_trust_and_narrow_permissions(self):
        t=template()
        for role,env in [("StaticPublisher","production-static-release"),("RuntimeIngest","production-runtime-ingest")]:
            r=t["Resources"][role]
            self.assertEqual(r["Condition"],"CreateRoles")
            p=r["Properties"]
            trust=p["AssumeRolePolicyDocument"]["Statement"][0]
            self.assertEqual(trust["Condition"]["StringEquals"],{
                "token.actions.githubusercontent.com:aud":"sts.amazonaws.com","token.actions.githubusercontent.com:sub":SUB+env})
            self.assertEqual(p["ManagedPolicyArns"],[{"Fn::If":["StopLatchAttached",{"Ref":"ReleaseStop"},{"Ref":"AWS::NoValue"}]}])
            for st in p["Policies"][0]["PolicyDocument"]["Statement"]:
                self.assertTrue(set(st["Action"]) <= {"s3:PutObject","s3:GetObject","s3:GetObjectVersion"})
                self.assertTrue(all(x["Fn::Sub"].startswith("arn:${AWS::Partition}:s3:::ipad-game-") for x in st["Resource"]))
                self.assertNotIn("*",st["Resource"])
                self.assertEqual(st["Condition"]["StringEquals"]["aws:ResourceAccount"],{"Ref":"AWS::AccountId"})
            if role=="RuntimeIngest":
                self.assertEqual(p["Policies"][0]["PolicyDocument"]["Statement"][0]["Condition"]["StringEquals"]["s3:if-none-match"],"*")
