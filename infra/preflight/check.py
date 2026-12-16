from pathlib import Path
import json, sys, hashlib
from collections import Counter
def load(path):
    content=Path(path).read_bytes()
    print('sha256',hashlib.sha256(content).hexdigest())
    return json.loads(content)
def check(old,new,boot):
    assert Counter(v['Type'] for v in new['Resources'].values())==Counter(['AWS::DynamoDB::Table','AWS::CloudFront::Distribution','AWS::CloudFront::OriginAccessControl','AWS::S3::Bucket','AWS::S3::BucketPolicy'])
    assert old.keys()==new.keys() and old['Resources'].keys()==new['Resources'].keys()
    t=new['Resources']['Data']
    assert t['DeletionPolicy']==t['UpdateReplacePolicy']=='Retain'
    props=t['Properties']
    assert props['DeletionProtectionEnabled'] and props['PointInTimeRecoverySpecification']['PointInTimeRecoveryEnabled']
    assert props['BillingMode']=='PAY_PER_REQUEST'
    assert [k['AttributeName'] for k in props['KeySchema']]==['PK','SK']
    assert props['OnDemandThroughput']=={'MaxReadRequestUnits':100,'MaxWriteRequestUnits':100}
    idx,=props['GlobalSecondaryIndexes']
    assert idx['IndexName']=='ScoreRankingV1'
    assert [k['AttributeName'] for k in idx['KeySchema']]==['RankPK','RankSK']
    assert idx['Projection']['ProjectionType']=='INCLUDE'
    assert sorted(idx['Projection']['NonKeyAttributes'])==['displayName','publicScore']
    assert idx['OnDemandThroughput']=={'MaxReadRequestUnits':20,'MaxWriteRequestUnits':20}
    reduced=json.loads(json.dumps(new))
    p=reduced['Resources']['Data']['Properties']
    del p['GlobalSecondaryIndexes']
    p['AttributeDefinitions']=[k for k in p['AttributeDefinitions'] if k['AttributeName'] not in ['RankPK','RankSK']]
    assert reduced==old
    b=boot['Resources']
    st=b['DeveloperRole']['Properties']['Policies'][0]['PolicyDocument']['Statement']['Fn::If'][1]
    bd=b['RuntimeBoundary']['Properties']['PolicyDocument']['Statement']
    def grants(st):
        return {a for s in st if s['Effect']=='Allow' for a in ([s['Action']] if isinstance(s['Action'],str) else s['Action'])}
    missing=sorted({'s3:PutBucketPolicy','s3:PutBucketVersioning','s3:PutBucketPublicAccessBlock','s3:PutLifecycleConfiguration','s3:PutBucketOwnershipControls','cloudfront:CreateOriginAccessControl','cloudfront:CreateDistribution','dynamodb:UpdateContinuousBackups','logs:PutRetentionPolicy'}-grants(st))
    print('PASS: exact additive rank delta; not proof of deployability.')
    print('Missing developer actions (lower bound, not a grant proposal):',','.join(missing))
    print('Boundary permits ConditionCheckItem by action:', 'dynamodb:ConditionCheckItem' in grants(bd))
    print('Explicit matching table name:',props.get('TableName')=='ipad-game-data')
    print('STOP: require deployment-specific account inventory, costs, effective IAM, signed change set, activation and recovery evidence.')
    return 2
if __name__=='__main__':
    if not __debug__: raise SystemExit('Do not use optimized Python')
    if len(sys.argv)!=4: raise SystemExit('Expected #30 template, #33 template and #32 developer bootstrap')
    sys.exit(check(*(load(p) for p in sys.argv[1:])))

