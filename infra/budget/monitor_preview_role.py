"""Generate the budget preview-only role; this module never connects to AWS."""
import json

STACK = "ipad-game-budget-guard"
TOPIC_REGION = "ap-northeast-1"
SUBJECT = "repo:muririn@51231871/ipad-game-platform@1499292716:environment:production"
ROLE_PATH = "/ipad-game/budget/"
ROLE_NAME = "ipad-game-budget-preview"
CFN = "arn:${AWS::Partition}:cloudformation:ap-northeast-1:${AWS::AccountId}:"
CHANGE_PATTERN = "budget-monitor-*"


def sub(value):
    return {"Fn::Sub": value}


def policy(statements):
    return {"Version": "2012-10-17", "Statement": statements}


def role_template():
    stack = sub(CFN + f"stack/{STACK}/*")
    budget = sub("arn:${AWS::Partition}:budgets::${AWS::AccountId}:budget/ipad-game-monthly-cost-guard")
    allowed = [
        {"Effect": "Allow", "Action": ["cloudformation:DescribeStacks", "cloudformation:DescribeChangeSet",
                                       "cloudformation:GetTemplate"], "Resource": stack,
         "Condition": {"StringEquals": {"aws:RequestedRegion": TOPIC_REGION}}},
        {"Effect": "Allow", "Action": "cloudformation:CreateChangeSet", "Resource": stack,
         "Condition": {"StringEquals": {"aws:RequestedRegion": TOPIC_REGION},
                       "StringLike": {"cloudformation:ChangeSetName": CHANGE_PATTERN},
                       "Null": {"cloudformation:RoleArn": "true"}}},
        {"Effect": "Allow", "Action": "budgets:ViewBudget", "Resource": budget,
         "Condition": {"StringEquals": {"aws:RequestedRegion": "us-east-1"}}},
        {"Effect": "Allow", "Action": "ce:ListCostAllocationTags", "Resource": "*",
         "Condition": {"StringEquals": {"aws:RequestedRegion": "us-east-1"}}},
        {"Effect": "Deny", "Action": ["cloudformation:ExecuteChangeSet", "cloudformation:CreateStack",
                                      "cloudformation:UpdateStack", "cloudformation:DeleteStack",
                                      "cloudformation:DeleteChangeSet"], "Resource": "*"},
    ]
    trust = {"Effect": "Allow", "Action": "sts:AssumeRoleWithWebIdentity",
             "Principal": {"Federated": sub("arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com")},
             "Condition": {"StringEquals": {
                 "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                 "token.actions.githubusercontent.com:sub": SUBJECT,
             }}}
    return {
        "AWSTemplateFormatVersion": "2010-09-09",
        "Description": "Tokyo iPad game budget notification change-set preview only",
        "Conditions": {"InTokyo": {"Fn::Equals": [{"Ref": "AWS::Region"}, TOPIC_REGION]}},
        "Resources": {"BudgetPreviewRole": {
            "Type": "AWS::IAM::Role", "Condition": "InTokyo",
            "Properties": {
                "RoleName": ROLE_NAME, "Path": ROLE_PATH, "MaxSessionDuration": 3600,
                "AssumeRolePolicyDocument": policy([trust]),
                "Policies": [{"PolicyName": "OnlyNotificationPreview", "PolicyDocument": policy(allowed)}],
                "Tags": [{"Key": "Project", "Value": "ipad-game"}],
            },
        }},
    }


if __name__ == "__main__":
    print(json.dumps(role_template(), indent=2))
