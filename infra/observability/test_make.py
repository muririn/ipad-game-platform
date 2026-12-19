import json
import unittest
from pathlib import Path
from make import generate, CODES, SOURCE
class Test(unittest.TestCase):
    def test_checked_in_template_matches_generator(self):
        path = Path(__file__).with_name('template.json')
        self.assertEqual(json.loads(path.read_text(encoding='utf-8')), generate())

    def test_privacy_and_bounds(self):
        res = generate()["Resources"]
        self.assertEqual(len(res),48)
        self.assertEqual({v["Type"] for v in res.values()},{
            "AWS::Logs::MetricFilter","AWS::CloudWatch::Alarm","AWS::Events::Rule","AWS::Lambda::Permission"})
        for i,c in enumerate(CODES):
            for s in ("warning","error"):
                n=f"{i}{s.title()}"
                metric=res["Metric"+n]["Properties"]
                self.assertEqual(metric["LogGroupName"],SOURCE)
                self.assertIn('"'+c+'"',metric["FilterPattern"])
                self.assertEqual(metric["MetricTransformations"][0]["MetricValue"],"1")
                self.assertNotIn("Dimensions",metric["MetricTransformations"][0])
                self.assertNotIn("DefaultValue",metric["MetricTransformations"][0])
                alarm=res["Alarm"+n]["Properties"]
                self.assertEqual((alarm["Period"],alarm["Statistic"]),(300,"Sum"))
                self.assertEqual(alarm["TreatMissingData"],"notBreaching")
                p=res["Rule"+n]["Properties"]
                self.assertEqual(p["EventPattern"]["detail"]["alarmName"],[alarm["AlarmName"]])
                self.assertEqual(p["EventPattern"]["detail"]["state"],{"value":["ALARM"]})
                target=p["Targets"][0]
                self.assertTrue(target["Arn"]["Fn::Sub"].endswith(":live"))
                t=target["InputTransformer"]
                self.assertEqual(t["InputPathsMap"],{"id":"$.id","at":"$.time"})
                body=json.loads(t["InputTemplate"].replace("<id>",'"test"').replace("<at>",'"test"'))
                self.assertEqual(body,{"schema":"ipad-game.incident-alarm.v1","code":c,"severity":s,"alarmEventId":"test","transitionAt":"test"})
                self.assertEqual(res["Invoke"+n]["Properties"]["SourceArn"],{"Fn::GetAtt":["Rule"+n,"Arn"]})

    def test_bounded_disabled_by_default_sweeps(self):
        t = generate()
        self.assertEqual(t["Parameters"]["EnableSweeps"]["Default"], "false")
        self.assertEqual(t["Conditions"]["SweepsEnabled"], {"Fn::Equals":[{"Ref":"EnableSweeps"},"true"]})
        resources = t["Resources"]
        for i, c in enumerate(CODES):
            for s in ("warning", "error"):
                n = f"{i}{s.title()}"
                rule = resources["Sweep"+n]["Properties"]
                self.assertEqual(rule["State"], {"Fn::If":["SweepsEnabled","ENABLED","DISABLED"]})
                self.assertEqual(rule["ScheduleExpression"], "rate(5 minutes)")
                self.assertNotIn("EventPattern", rule)
                target, = rule["Targets"]
                self.assertEqual(target["Arn"],resources["Rule"+n]["Properties"]["Targets"][0]["Arn"])
                self.assertEqual(target["RetryPolicy"], {"MaximumEventAgeInSeconds":300,"MaximumRetryAttempts":1})
                transformer = target["InputTransformer"]
                self.assertEqual(transformer["InputPathsMap"], {"at":"$.time"})
                sample = json.loads(transformer["InputTemplate"].replace("<at>",'"2026-12-18T03:35:00Z"'))
                self.assertEqual(sample, {"schema":"ipad-game.incident-sweep.v1","code":c,
                    "severity":s,"scheduledAt":"2026-12-18T03:35:00Z"})
                permission = resources["SweepInvoke"+n]["Properties"]
                self.assertEqual(permission, resources["Invoke"+n]["Properties"] |
                    {"SourceArn":{"Fn::GetAtt":["Sweep"+n,"Arn"]}})
