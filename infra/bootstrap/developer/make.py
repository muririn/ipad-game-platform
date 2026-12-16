import json
from pathlib import Path
d=Path(__file__).parent
def S(x):return {'Fn::Sub':x}
def A(actions,resources,conditions=None):
    v=dict(Effect='Allow',Action=actions,Resource=resources)
    if conditions:v['Condition']=conditions
    return v
def P(s):return dict(Version='2012-10-17',Statement=s)
global_base='arn:${AWS::Partition}:'
regional=lambda svc:global_base+svc+':ap-northeast-1:${AWS::AccountId}:'
iam=global_base+'iam::${AWS::AccountId}:'
bucket=global_base+'s3:::ipad-game-web-${AWS::AccountId}-ap-northeast-1'
table=regional('dynamodb')+'table/ipad-game-data'
role=iam+'role/ipad-game/runtime/ipad-game-lambda-*'
functions=[regional('lambda')+'function:ipad-game-'+name for name in ['api','telemetry']]
fn=[S(n+suffix) for n in functions for suffix in ['',':*']]
logs=regional('logs')+'log-group:/aws/lambda/ipad-game-*'
boundary=iam+'policy/ipad-game-runtime-boundary'
stack=[S(regional('cloudformation')+'stack/'+name+'/*') for name in ['ipad-game-app-storage','ipad-game-app-runtime','ipad-game-app-observability']]
oidc=iam+'oidc-provider/token.actions.githubusercontent.com'
SUB='repo:muririn@51231871/ipad-game-platform@1499292716:ref:refs/heads/main'
statement=[
 A(['cloudformation:CreateChangeSet','cloudformation:DescribeChangeSet','cloudformation:ExecuteChangeSet','cloudformation:DeleteChangeSet','cloudformation:DescribeStacks','cloudformation:DescribeStackEvents','cloudformation:ListStackResources','cloudformation:GetTemplateSummary','cloudformation:GetTemplate'],stack),
 A(['s3:CreateBucket','s3:GetBucketLocation','s3:GetBucketVersioning','s3:GetEncryptionConfiguration','s3:PutEncryptionConfiguration','s3:GetBucketPublicAccessBlock','s3:GetBucketOwnershipControls','s3:GetLifecycleConfiguration','s3:GetBucketTagging','s3:PutBucketTagging','s3:ListBucket'],S(bucket)),
 A(['s3:PutObject','s3:GetObject','s3:GetObjectVersion'],[S(bucket+'/assets/*'),S(bucket+'/index.html'),S(bucket+'/sw.js'),S(bucket+'/manifest.webmanifest'),S(bucket+'/icon-180.png'),S(bucket+'/icon-192.png'),S(bucket+'/icon-512.png')],{'StringEquals':{'aws:ResourceAccount':{'Ref':'AWS::AccountId'}}}),
 A(['dynamodb:CreateTable','dynamodb:DescribeTable','dynamodb:UpdateTable','dynamodb:DescribeContinuousBackups','dynamodb:DescribeTimeToLive','dynamodb:ListTagsOfResource','dynamodb:TagResource','dynamodb:UntagResource'],S(table)),
 A(['lambda:CreateFunction','lambda:GetFunction','lambda:GetFunctionConfiguration','lambda:UpdateFunctionCode','lambda:UpdateFunctionConfiguration','lambda:PublishVersion','lambda:ListVersionsByFunction','lambda:CreateAlias','lambda:UpdateAlias','lambda:GetAlias','lambda:ListAliases','lambda:PutFunctionConcurrency','lambda:GetFunctionConcurrency','lambda:TagResource','lambda:ListTags','lambda:InvokeFunction'],fn),
 A(['logs:CreateLogGroup','logs:DescribeLogStreams','logs:FilterLogEvents','logs:TagResource','logs:ListTagsForResource'],S(logs)),
 # The runtime path is disjoint from the bootstrap role. No boundary edit, trust update,
 # managed policy attach, role chaining, or user/access-key operations are granted.
 A(['iam:CreateRole','iam:PutRolePolicy','iam:TagRole'],S(role),{'StringEquals':{'iam:PermissionsBoundary':S(boundary)}}),
 A(['iam:GetRole','iam:GetRolePolicy','iam:ListRolePolicies'],S(role)),
 A('iam:PassRole',S(role),{'StringEquals':{'iam:PassedToService':'lambda.amazonaws.com'}}),
]
runtime=[A(['dynamodb:GetItem','dynamodb:PutItem','dynamodb:UpdateItem','dynamodb:Query'],[S(table),S(table+'/index/*')]),
 A(['logs:CreateLogStream','logs:PutLogEvents'],S(logs+':log-stream:*'))]
db_actions=runtime[0]['Action']
log_actions=runtime[1]['Action']
runtime += [
 {'Effect':'Deny','NotAction':db_actions+log_actions,'Resource':'*'},
 {'Effect':'Deny','Action':db_actions,'NotResource':runtime[0]['Resource']},
 {'Effect':'Deny','Action':log_actions,'NotResource':runtime[1]['Resource']},
]
# No expiry. The owner alone possesses stack update rights for this bootstrap template.
kill={'Effect':'Deny','Action':'*','Resource':'*'}
tpl={'AWSTemplateFormatVersion':'2010-09-09','Description':'iPad game developer OIDC bootstrap (roles and permissions boundary only; no expiration)',
 'Parameters':{'DevelopmentEnabled':{'Type':'String','Default':'false','AllowedValues':['true','false'],'Description':'Set true for development; set false only on the owner request. No time expiry.'}},
 'Conditions':{'DevOn':{'Fn::Equals':[{'Ref':'DevelopmentEnabled'},'true']}},
 'Resources':{
  'RuntimeBoundary':{'Type':'AWS::IAM::ManagedPolicy','Properties':{'ManagedPolicyName':'ipad-game-runtime-boundary','PolicyDocument':P(runtime)}},
  'DeveloperRole':{'Type':'AWS::IAM::Role','DependsOn':'RuntimeBoundary','Properties':{'RoleName':'ipad-game-github-developer','MaxSessionDuration':3600,
    'AssumeRolePolicyDocument':P([{'Effect':{'Fn::If':['DevOn','Allow','Deny']},'Principal':{'Federated':S(oidc)},'Action':'sts:AssumeRoleWithWebIdentity','Condition':{'StringEquals':{'token.actions.githubusercontent.com:aud':'sts.amazonaws.com','token.actions.githubusercontent.com:sub':SUB}}}]),
    'Policies':[{'PolicyName':'IpadGameDeveloper','PolicyDocument':P({'Fn::If':['DevOn',statement,[kill]]})}],
    'Tags':[{'Key':'Project','Value':'ipad-game'}]}}},
 'Outputs':{'DeveloperRoleArn':{'Value':{'Fn::GetAtt':['DeveloperRole','Arn']}},
            'RuntimeBoundaryArn':{'Value':{'Ref':'RuntimeBoundary'}}}}
(d/'ipad-game-developer-bootstrap.json').write_text(json.dumps(tpl,indent=2)+'\n')
assert list(tpl['Resources'])==['RuntimeBoundary','DeveloperRole']
assert tpl['Parameters']['DevelopmentEnabled']['Default']=='false'
assert {k for k in tpl['Conditions']}=={'DevOn'}
assert all(x['Resource']!='*' for x in statement)
assert tpl['Resources']['DeveloperRole']['Properties']['Policies'][0]['PolicyDocument']['Statement']['Fn::If'][2]==[kill]
assert not any(any(y in a for y in ['DeleteRole','DeleteTable','DeleteObject','UpdateAssumeRolePolicy','CreateAccessKey','AttachRolePolicy','DeleteStack']) for x in statement for a in ([x['Action']] if isinstance(x['Action'],str) else x['Action']))
assert all('ipad-game-' in t['Fn::Sub'] for x in statement for t in (x['Resource'] if isinstance(x['Resource'],list) else [x['Resource']]))
assert len(json.dumps(P(statement),separators=(',',':')))<10240
print('Boot template built. Checked closure, exact OIDC target, project resource names, no delete/keys/self-edit.')
