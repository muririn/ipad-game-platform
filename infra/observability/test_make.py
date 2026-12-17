import json
import unittest
from make import generate, CODES, SOURCE
class Test(unittest.TestCase):
    def test_privacy_and_bounds(self):
        res = generate()["Resources"]
        self.assertEqual(len(res),32)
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
                alarm=res["Alarm"+n]["Properties"]
                self.assertEqual((alarm["Period"],alarm["Statistic"]),(300,"Sum"))
                p=res["Rule"+n]["Properties"]
                self.assertEqual(p["EventPattern"]["detail"]["alarmName"],[alarm["AlarmName"]])
                target=p["Targets"][0]
                self.assertTrue(target["Arn"]["Fn::Sub"].endswith(":live"))
                t=target["InputTransformer"]
                self.assertEqual(t["InputPathsMap"],{"id":"$.id","at":"$.time"})
                body=json.loads(t["InputTemplate"].replace("<id>",'"test"').replace("<at>",'"test"'))
                self.assertEqual(body,{"schema":"ipad-game.incident-alarm.v1","code":c,"severity":s,"alarmEventId":"test","transitionAt":"test"})
                self.assertEqual(res["Invoke"+n]["Properties"]["SourceArn"],{"Fn::GetAtt":["Rule"+n,"Arn"]})
