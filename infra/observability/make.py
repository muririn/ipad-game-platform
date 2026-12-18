"""Generate a Tokyo monitoring stage. No cloud calls or raw-log subscriptions."""
import json

CODES = ("SAVE_CHECK_FAILED", "RANK_CHECK_FAILED", "NETWORK_TIMEOUT", "UNHANDLED_FAILURE")
SOURCE = "/aws/lambda/ipad-game-platform-live-api"
NAMESPACE = "IpadGame/Incident"
ALIAS = "arn:${AWS::Partition}:lambda:ap-northeast-1:${AWS::AccountId}:function:ipad-game-incident-intake:live"

def generate():
    res = {}
    for i, code in enumerate(CODES):
        for severity in ("warning","error"):
            suffix = f"{i}{severity.title()}"
            name = f"{code}-{severity}"
            alarm = "ipad-game-incident-" + name
            rule = "ipad-incident-" + suffix
            res["Metric"+suffix] = {
                "Type":"AWS::Logs::MetricFilter",
                "Properties":{
                    "LogGroupName":SOURCE,
                    "FilterPattern":'{ ($.schema = "ipad-game.incident.v1") && ($.code = "'+code+'") && ($.severity = "'+severity+'") }',
                    "MetricTransformations":[{"MetricNamespace":NAMESPACE,"MetricName":name,"MetricValue":"1","Unit":"Count"}]
                }}
            res["Alarm"+suffix] = {
                "Type":"AWS::CloudWatch::Alarm",
                "Properties":{"AlarmName":alarm,"Namespace":NAMESPACE,"MetricName":name,"Statistic":"Sum","Period":300,
                "EvaluationPeriods":1,"Threshold":1,"ComparisonOperator":"GreaterThanOrEqualToThreshold","TreatMissingData":"notBreaching"}}
            res["Rule"+suffix] = {
                "Type":"AWS::Events::Rule",
                "Properties":{"Name":rule,"State":"ENABLED","EventPattern":{
                    "source":["aws.cloudwatch"],"detail-type":["CloudWatch Alarm State Change"],
                    "account":[{"Ref":"AWS::AccountId"}],"region":["ap-northeast-1"],
                    "resources":[{"Fn::Sub":"arn:${AWS::Partition}:cloudwatch:ap-northeast-1:${AWS::AccountId}:alarm:"+alarm}],
                    "detail":{"alarmName":[alarm],"state":{"value":["ALARM"]}}},
                    "Targets":[{"Arn":{"Fn::Sub":ALIAS},"Id":"IssueSignal","RetryPolicy":{"MaximumEventAgeInSeconds":900,"MaximumRetryAttempts":2},
                        "InputTransformer":{"InputPathsMap":{"id":"$.id","at":"$.time"},
                            "InputTemplate":'{"schema":"ipad-game.incident-alarm.v1","code":"'+code+'","severity":"'+severity+'","alarmEventId":<id>,"transitionAt":<at>}'}}]}}
            res["Invoke"+suffix] = {
                "Type":"AWS::Lambda::Permission",
                "Properties":{"Action":"lambda:InvokeFunction","FunctionName":{"Fn::Sub":ALIAS},
                    "Principal":"events.amazonaws.com","SourceArn":{"Fn::GetAtt":["Rule"+suffix,"Arn"]},
                    "SourceAccount":{"Ref":"AWS::AccountId"}}}
            # Periodic reconciliation is independent of ALARM state transitions.
            res["Sweep"+suffix] = {
                "Type":"AWS::Events::Rule",
                "Properties":{"Name":"ipad-sweep-"+suffix,"State":{"Fn::If":["SweepsEnabled","ENABLED","DISABLED"]},
                    "ScheduleExpression":"rate(5 minutes)",
                    "Targets":[{"Arn":{"Fn::Sub":ALIAS},"Id":"ClosedBucketSweep",
                        "RetryPolicy":{"MaximumEventAgeInSeconds":300,"MaximumRetryAttempts":1},
                        "InputTransformer":{"InputPathsMap":{"at":"$.time"},
                            "InputTemplate":'{"schema":"ipad-game.incident-sweep.v1","code":"'+code+'","severity":"'+severity+'","scheduledAt":<at>}'}}]}}
            res["SweepInvoke"+suffix] = {
                "Type":"AWS::Lambda::Permission",
                "Properties":{"Action":"lambda:InvokeFunction","FunctionName":{"Fn::Sub":ALIAS},
                    "Principal":"events.amazonaws.com","SourceArn":{"Fn::GetAtt":["Sweep"+suffix,"Arn"]},
                    "SourceAccount":{"Ref":"AWS::AccountId"}}}
    return {"AWSTemplateFormatVersion":"2010-09-09",
            "Description":"iPad Game Tokyo structured incident signal routing; opt-in deployment, no raw logs.",
            "Parameters":{"EnableSweeps":{"Type":"String","Default":"false","AllowedValues":["true","false"]}},
            "Conditions":{"SweepsEnabled":{"Fn::Equals":[{"Ref":"EnableSweeps"},"true"]}},
            "Resources":res}

if __name__ == "__main__":
    print(json.dumps(generate(),indent=2))
