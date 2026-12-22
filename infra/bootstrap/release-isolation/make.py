"""Offline generator. Role creation is opt-in; newly created roles start blocked."""
import json
REGION="ap-northeast-1"
STOP_POLICY_NAME="ipad-game-release-latch-tokyo-v1"
SUB="repo:muririn@51231871/ipad-game-platform@1499292716:environment:"
def sub(value): return {"Fn::Sub":value}
def statement(actions,resources,condition=None):
    return {"Effect":"Allow","Action":actions,"Resource":resources,**({"Condition":condition} if condition else {})}
def policy(statements):
    return {"Version":"2012-10-17","Statement":statements}
def template():
    role_path="/ipad-game/release/"
    s3="arn:${AWS::Partition}:s3:::"
    suffix="${AWS::AccountId}-"+REGION
    web=s3+"ipad-game-web-"+suffix
    runtime=s3+"ipad-game-lambda-artifacts-"+suffix
    tags=[{"Key":"Project","Value":"ipad-game"}]
    stop={"Type":"AWS::IAM::ManagedPolicy","Properties":{"Path":"/ipad-game/budget/",
        "ManagedPolicyName":STOP_POLICY_NAME,
        "Description":"Independent fail-closed latch for narrowly scoped GitHub release credentials.",
        "PolicyDocument":policy([{"Effect":"Deny","Action":["s3:PutObject"],"Resource":[sub(web+"/*"),sub(runtime+"/*")]}])}}
    conf={"AWSTemplateFormatVersion":"2010-09-09",
          "Description":"Inactive-by-default, stopped-by-default iPad game deployment roles; no runtime or GitHub admin changes.",
          "Parameters":{"CreateReleaseRoles":{"Type":"String","AllowedValues":["false","true"],"Default":"false"},
                        "ReleaseLatch":{"Type":"String","AllowedValues":["stopped","enabled"],"Default":"stopped",
                          "Description":"Owner-only; do not enable until independent budget stop path and trust are proven."}},
          "Conditions":{
              "CreateRoles":{"Fn::Equals":[{"Ref":"CreateReleaseRoles"},"true"]},
              "StopLatchAttached":{"Fn::Equals":[{"Ref":"ReleaseLatch"},"stopped"]}},
          "Resources":{"ReleaseStop":stop}}
    frontend=[sub(web+"/"+n) for n in ("assets/*","index.html","manifest.webmanifest","sw.js","icon-180.png","icon-192.png","icon-512.png")]
    package=[sub(runtime+"/releases/runtime/sha256/*/lambda.zip")]
    for logical, role_name, env, objects, actions in (
       ("StaticPublisher","ipad-game-static-publisher","production-static-release",frontend,
          ["s3:PutObject","s3:GetObject","s3:GetObjectVersion"]),
       ("RuntimeIngest","ipad-game-runtime-ingest","production-runtime-ingest",package,
          ["s3:PutObject","s3:GetObject","s3:GetObjectVersion"])):
        write_conditions={"StringEquals":{"aws:ResourceAccount":{"Ref":"AWS::AccountId"}},"Bool":{"aws:SecureTransport":"true"}}
        if logical=="RuntimeIngest":
            write_conditions["StringEquals"]["s3:if-none-match"]="*"
        subjects={"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com",
                                   "token.actions.githubusercontent.com:sub":SUB+env}}
        statements=[statement(["s3:PutObject"],objects,write_conditions),
                    statement([a for a in actions if a!="s3:PutObject"],objects,
                               {"StringEquals":{"aws:ResourceAccount":{"Ref":"AWS::AccountId"}},"Bool":{"aws:SecureTransport":"true"}})]
        conf["Resources"][logical]={"Type":"AWS::IAM::Role","Condition":"CreateRoles","Properties":{
          "RoleName":role_name,"Path":role_path,"MaxSessionDuration":3600,"Tags":tags,
          "AssumeRolePolicyDocument":policy([dict(Effect="Allow",Action="sts:AssumeRoleWithWebIdentity",
             Principal={"Federated":sub("arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com")},
             Condition=subjects)]),
          "ManagedPolicyArns":[{"Fn::If":["StopLatchAttached",{"Ref":"ReleaseStop"},{"Ref":"AWS::NoValue"}]}],
          "Policies":[{"PolicyName":"OnlyApprovedReleaseObjects","PolicyDocument":policy(statements)}]}}
    return conf
if __name__=="__main__": print(json.dumps(template(),indent=2))
