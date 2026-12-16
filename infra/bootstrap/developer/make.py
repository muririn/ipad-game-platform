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
# Optional strong project deploy policy; existing role, boundary, and trust stay unchanged.
project='ipad-game'
request_tag={'StringEquals':{'aws:RequestTag/Project':project}}
resource_tag={'StringEquals':{'aws:ResourceTag/Project':project}}
tokyo={'StringEquals':{'aws:RequestedRegion':'ap-northeast-1'}}
cf=global_base+'cloudfront::${AWS::AccountId}:'
pool=S(regional('cognito-idp')+'userpool/ap-northeast-1_*')
api=global_base+'apigateway:ap-northeast-1::/apis'
live_role=S(iam+'role/ipad-game/protected-runtime/ipad-game-platform-live-api')
live_function=regional('lambda')+'function:ipad-game-platform-live-api'
artifact=global_base+'s3:::ipad-game-lambda-artifacts-${AWS::AccountId}-ap-northeast-1'
strong=[
 A(['s3:PutBucketPolicy','s3:GetBucketPolicy','s3:PutBucketVersioning','s3:PutBucketPublicAccessBlock',
    's3:PutBucketOwnershipControls','s3:PutLifecycleConfiguration'],S(bucket)),
 A(['s3:CreateBucket','s3:GetBucketVersioning','s3:PutBucketVersioning','s3:GetBucketPublicAccessBlock',
    's3:PutBucketPublicAccessBlock','s3:GetEncryptionConfiguration','s3:PutEncryptionConfiguration',
    's3:GetBucketLocation','s3:PutBucketTagging','s3:GetBucketTagging'],S(artifact)),
 A(['s3:PutObject','s3:GetObject','s3:GetObjectVersion'],S(artifact+'/releases/runtime/sha256/*'),
   {'StringEquals':{'aws:ResourceAccount':{'Ref':'AWS::AccountId'}}}),
 A(['cloudfront:CreateDistribution','cloudfront:CreateDistributionWithTags'],'*',request_tag),
 A(['cloudfront:GetDistribution','cloudfront:GetDistributionConfig','cloudfront:UpdateDistribution',
    'cloudfront:ListTagsForResource','cloudfront:CreateInvalidation','cloudfront:GetInvalidation'],
    S(cf+'distribution/*'),resource_tag),
 A('cloudfront:TagResource',S(cf+'distribution/*'),
    {'StringEquals':{**request_tag['StringEquals'],**resource_tag['StringEquals']}}),
 # AWS does not expose resource or tag conditions for the OAC create operation.
 # No OAC update/delete, or cross-account/list permission.
 A('cloudfront:CreateOriginAccessControl','*'),
 A(['cloudfront:GetOriginAccessControl','cloudfront:GetOriginAccessControlConfig'],S(cf+'origin-access-control/*')),
 A('cognito-idp:CreateUserPool','*',{'StringEquals':{**request_tag['StringEquals'],**tokyo['StringEquals']}}),
 A(['cognito-idp:DescribeUserPool','cognito-idp:UpdateUserPool','cognito-idp:ListTagsForResource',
    'cognito-idp:CreateUserPoolClient','cognito-idp:DescribeUserPoolClient','cognito-idp:UpdateUserPoolClient',
    'cognito-idp:CreateUserPoolDomain','cognito-idp:UpdateUserPoolDomain',
    'cognito-idp:CreateResourceServer','cognito-idp:DescribeResourceServer','cognito-idp:UpdateResourceServer',
    'cognito-idp:AdminCreateUser'],pool,resource_tag),
 A('cognito-idp:DescribeUserPoolDomain','*',tokyo),
 A('apigateway:POST',S(api),{'StringEquals':{'aws:RequestTag/Project':project,'apigateway:Request/ApiName':'ipad-game-authenticated'}}),
 A(['apigateway:GET','apigateway:POST','apigateway:PATCH','apigateway:PUT'],S(api+'/*'),
    resource_tag),
 A(['lambda:CreateFunction','lambda:GetFunction','lambda:GetFunctionConfiguration',
    'lambda:UpdateFunctionCode','lambda:UpdateFunctionConfiguration','lambda:PublishVersion',
    'lambda:ListVersionsByFunction','lambda:CreateAlias','lambda:UpdateAlias','lambda:GetAlias',
    'lambda:ListAliases','lambda:ListTags','lambda:TagResource'],[S(live_function),S(live_function+':*')]),
 A('lambda:AddPermission',[S(live_function),S(live_function+':live')],
    {'StringEquals':{'lambda:Principal':'apigateway.amazonaws.com'}}),
 A('lambda:RemovePermission',[S(live_function),S(live_function+':live')]),
 A('logs:PutRetentionPolicy',S(regional('logs')+'log-group:/aws/lambda/ipad-game-platform-live-api')),
 A('iam:CreateRole',live_role,{'StringEquals':{'iam:PermissionsBoundary':S(boundary)}}),
 A(['iam:GetRole','iam:GetRolePolicy','iam:PutRolePolicy','iam:ListRolePolicies','iam:TagRole'],live_role),
 A('iam:PassRole',live_role,{'StringEquals':{'iam:PassedToService':'lambda.amazonaws.com'}}),
 A('budgets:ViewBudget',S(global_base+'budgets::${AWS::AccountId}:budget/ipad-game-monthly')),
]
strong[8:8]=[
 A('cloudfront:CreateFunction','*'),
 A(['cloudfront:DescribeFunction','cloudfront:GetFunction',
    'cloudfront:UpdateFunction','cloudfront:PublishFunction'],
    [S(cf+'function/ipad-game-api-viewer-guard'),S(cf+'function/ipad-game-callback-shell')]),
 A('cloudfront:CreateResponseHeadersPolicy','*'),
 A(['cloudfront:GetResponseHeadersPolicy','cloudfront:GetResponseHeadersPolicyConfig'],
   S(cf+'response-headers-policy/*')),
]
# Explicit limits apply even if another policy is attached later.
strong += [dict(Effect='Deny',Action=[
 'iam:UpdateAssumeRolePolicy','iam:PutRolePermissionsBoundary','iam:DeleteRolePermissionsBoundary',
 'iam:CreatePolicyVersion','iam:SetDefaultPolicyVersion','iam:DeletePolicyVersion','iam:AttachRolePolicy',
 'iam:CreateUser','iam:CreateAccessKey','iam:CreateOpenIDConnectProvider','sts:AssumeRole',
 'dynamodb:DeleteTable','dynamodb:DeleteItem','s3:DeleteBucket','s3:DeleteObject','s3:DeleteObjectVersion',
 'cloudformation:DeleteStack','cognito-idp:DeleteUserPool','budgets:ModifyBudget','budgets:ModifyBudgetAction',
],Resource='*')]
tpl['Description']='iPad game OIDC bootstrap with optional strong project deployment; no expiration'
tpl['Parameters']['ProjectDeploymentEnabled']={
 'Type':'String','Default':'false','AllowedValues':['true','false'],
 'Description':'Enable the stronger project deployment policy, not account-wide administration.'}
tpl['Conditions']['ProjectDeploymentOn']={'Fn::And':[
 {'Condition':'DevOn'},{'Fn::Equals':[{'Ref':'ProjectDeploymentEnabled'},'true']}]}
for logical_id, statements in (
 ('ProjectHostingPolicy',strong[:12]),
 ('ProjectRuntimePolicy',strong[12:]),
):
 tpl['Resources'][logical_id]={
  'Type':'AWS::IAM::ManagedPolicy','Condition':'ProjectDeploymentOn',
  'Properties':{'Description':'Scoped iPad project deployment, no account administration',
    'Roles':[{'Ref':'DeveloperRole'}],'PolicyDocument':P(statements)}}
 # Conservative reserve for substitution expansion in addition to policy-size check.
 assert len(json.dumps(P(statements),separators=(',',':')))<5700
assert set(tpl['Resources'])=={'RuntimeBoundary','DeveloperRole','ProjectHostingPolicy','ProjectRuntimePolicy'}
assert {a for x in strong if x['Resource']=='*' and x['Effect']=='Allow' for a in ([x['Action']] if isinstance(x['Action'],str) else x['Action'])}=={
 'cloudfront:CreateOriginAccessControl','cloudfront:CreateDistribution','cloudfront:CreateDistributionWithTags',
 'cloudfront:CreateResponseHeadersPolicy','cloudfront:CreateFunction','cognito-idp:CreateUserPool','cognito-idp:DescribeUserPoolDomain'}
# Owner opt-in only. In admin mode the scoped policies (including their explicit denies)
# must not also attach. OIDC trust and the independent owner stop switch stay unchanged.
tpl['Parameters']['ProjectAdministratorEnabled']={
 'Type':'String','Default':'false','AllowedValues':['true','false'],
 'Description':'Owner opt-in: full AWS AdministratorAccess for the existing GitHub main OIDC role.'}
tpl['Conditions']['ProjectAdministratorOn']={'Fn::And':[
 {'Condition':'DevOn'},{'Fn::Equals':[{'Ref':'ProjectAdministratorEnabled'},'true']}]}
tpl['Conditions']['ProjectDeploymentOn']['Fn::And'].append({'Fn::Not':[{'Condition':'ProjectAdministratorOn'}]})
tpl['Resources']['DeveloperRole']['Properties']['ManagedPolicyArns']={'Fn::If':[
 'ProjectAdministratorOn',[S('arn:${AWS::Partition}:iam::aws:policy/AdministratorAccess')],{'Ref':'AWS::NoValue'}]}
assert tpl['Parameters']['ProjectAdministratorEnabled']['Default']=='false'
assert tpl['Conditions']['ProjectAdministratorOn']['Fn::And'][0]=={'Condition':'DevOn'}
assert tpl['Conditions']['ProjectDeploymentOn']['Fn::And'][2]=={'Fn::Not':[{'Condition':'ProjectAdministratorOn'}]}
assert tpl['Resources']['DeveloperRole']['Properties']['AssumeRolePolicyDocument']['Statement'][0]['Condition']['StringEquals']['token.actions.githubusercontent.com:sub']==SUB
(d/'ipad-game-developer-bootstrap.json').write_text(json.dumps(tpl,indent=2)+'\n')
assert tpl['Parameters']['DevelopmentEnabled']['Default']=='false'
assert {k for k in tpl['Conditions']}=={'DevOn','ProjectDeploymentOn','ProjectAdministratorOn'}
assert all(x['Resource']!='*' for x in statement)
assert tpl['Resources']['DeveloperRole']['Properties']['Policies'][0]['PolicyDocument']['Statement']['Fn::If'][2]==[kill]
assert not any(any(y in a for y in ['DeleteRole','DeleteTable','DeleteObject','UpdateAssumeRolePolicy','CreateAccessKey','AttachRolePolicy','DeleteStack']) for x in statement for a in ([x['Action']] if isinstance(x['Action'],str) else x['Action']))
assert all('ipad-game-' in t['Fn::Sub'] for x in statement for t in (x['Resource'] if isinstance(x['Resource'],list) else [x['Resource']]))
assert len(json.dumps(P(statement),separators=(',',':')))<10240
print('Boot template built. Checked closure, exact OIDC target, project resource names, opt-in administrator policy and unchanged base scope.')
