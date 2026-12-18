import contextlib
import copy
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from account_preflight import PROBES, STACKS, REGION, Hold, check, digest, run

A = '012345678901'
NAME = 'ipad-game-app-storage'
ROLE = f'arn:aws:sts::{A}:assumed-role/PrivateInventory/fixture'
UUID = '00000000-aaaa-4444-bbbb-aaaaaaaaaaaa'
SID = f'arn:aws:cloudformation:{REGION}:{A}:stack/{NAME}/{UUID}'
CID = f'arn:aws:cloudformation:{REGION}:{A}:changeSet/local-test/{UUID}'

def example():
    table = {'Type':'AWS::DynamoDB::Table', 'DeletionPolicy':'Retain', 'UpdateReplacePolicy':'Retain',
             'Properties': {'TableName':'ipad-game-data', 'DeletionProtectionEnabled':True,
                            'PointInTimeRecoverySpecification':{'PointInTimeRecoveryEnabled':True}}}
    bucket = {'Type':'AWS::S3::Bucket','DeletionPolicy':'Retain','UpdateReplacePolicy':'Retain',
              'Properties': {'BucketName':{'Fn::Join':['',['ipad-game-web-', {'Ref':'AWS::AccountId'},'-',{'Ref':'AWS::Region'}]]},
                             'PublicAccessBlockConfiguration':{k:True for k in
                              ('BlockPublicAcls','BlockPublicPolicy','IgnorePublicAcls','RestrictPublicBuckets')}}}
    body = {'Resources':{'Data':table,'Bucket':bucket}}
    change = {'StackName':NAME,'StackId':SID,'ChangeSetId':CID,'Status':'CREATE_COMPLETE','ExecutionStatus':'AVAILABLE',
             'Changes':[{'Type':'Resource','ResourceChange':{'Action':'Add','LogicalResourceId':k,'ResourceType':r['Type']}}
                        for k,r in body['Resources'].items()]}
    cases = {n:{'mode':'hold','existing_resources':[]} for n in STACKS}
    cases[NAME].update(mode='create', template_sha256=digest(body), change_set_id=CID, changes={'Data':'Add','Bucket':'Add'})
    evidence = {n:{'stack':None,'existing_resources':[],'recorded_change_set_service_role':None} for n in STACKS}
    evidence[NAME].update(change=change, reviewed_template=body, recorded_change_set_template=copy.deepcopy(body))
    return {'private_review':{'account':A,'region':REGION,'reader_arn':ROLE,'stacks':cases},
            'private_evidence':{'caller':{'Account':A,'Arn':ROLE},'region':REGION,
                                 'probes':dict.fromkeys(PROBES,'reviewed'),'stacks':evidence}}

class PreflightTests(unittest.TestCase):
    def test_dry_run_exact_match_never_approves_and_never_prints_evidence(self):
        raw = example()
        check(raw)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'holder@example.test'
            p.write_text(json.dumps(raw),encoding='utf-8')
            out=io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(run([str(p)]),2)
            self.assertEqual(out.getvalue(),'HOLD OFFLINE_MATCH_ONLY\n')
            for secret in (A, ROLE, SID, CID, NAME, str(p)):
                self.assertNotIn(secret,out.getvalue())

    def test_size_limit_precedes_decode_and_does_not_grant_authority(self):
        data = json.dumps(example()).encode('utf-8')
        limit = len(data) + 1
        with tempfile.TemporaryDirectory() as d, patch('account_preflight.MAX_REVIEW_BUNDLE_BYTES', limit):
            p = Path(d) / 'synthetic.json'
            for raw in (data, data + b' '):
                p.write_bytes(raw)
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    self.assertEqual(run([str(p)]), 2)
                self.assertEqual(out.getvalue(), 'HOLD OFFLINE_MATCH_ONLY\n')
            p.write_bytes(b'\xff' * (limit + 1))
            out = io.StringIO()
            with patch('account_preflight.json.loads', side_effect=AssertionError('should not parse')), contextlib.redirect_stdout(out):
                self.assertEqual(run([str(p)]), 3)
            self.assertEqual(out.getvalue(), 'HOLD EVIDENCE_TOO_LARGE\n')

    def test_fail_closed(self):
        def evidence(v): return v['private_evidence']['stacks'][NAME]
        def approval(v): return v['private_review']['stacks'][NAME]
        def resource(v): return evidence(v)['change']['Changes'][0]['ResourceChange']
        def templ(v): return evidence(v)['reviewed_template']['Resources']
        def resign(v):
            e = evidence(v)
            approval(v)['template_sha256'] = digest(e['reviewed_template'])
            e['recorded_change_set_template']=copy.deepcopy(e['reviewed_template'])
        for code, edit in [
            ('READ_IDENTITY',lambda v:v['private_evidence']['caller'].update(Account='111111111111')),
            ('STACK_SCOPE',lambda v:v['private_review']['stacks'].update({'ipad-game-app-storage-evil':{}})),
            ('INCOMPLETE_INVENTORY',lambda v:v['private_evidence']['probes'].update({'budget-and-cost-stop':'unknown'})),
            ('CHANGE_EXEC_ROLE',lambda v:evidence(v).update(recorded_change_set_service_role='owner-admin')),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(StackId=SID.replace(REGION,'us-east-1'))),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(StackName=NAME+'-other')),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(NextToken='private-token')),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(ChangeSetId=CID.replace('local-test','other'))),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(IncludeNestedStacks=True)),
            ('CHANGE_SET',lambda v:evidence(v)['change'].update(RoleARN='hidden-admin')),
            ('CREATE_ONLY',lambda v:resource(v).update(Action='Remove')),
            ('CREATE_ONLY',lambda v:resource(v).update(Action='Import')),
            ('CREATE_ONLY',lambda v:resource(v).update(Replacement='Conditional')),
            ('POLICY_ACTION',lambda v:resource(v).update(PolicyAction='Delete')),
            ('UNAPPROVED_DELTA',lambda v:evidence(v)['change']['Changes'].pop()),
            ('CHANGE_RESOURCE',lambda v:resource(v).update(ResourceType='AWS::IAM::Role')),
            ('TEMPLATE_HASH',lambda v:templ(v)['Data'].update(DeletionPolicy='Delete')),
            ('RETAIN',lambda v:(templ(v)['Data'].update(DeletionPolicy='Delete'),resign(v))),
            ('TABLE',lambda v:(templ(v)['Data']['Properties'].update(TableName='ipad-game-data-sibling'),resign(v))),
            ('BUCKET',lambda v:(templ(v)['Bucket']['Properties'].update(BucketName='a-neighbor-bucket'),resign(v))),
            ('RESOURCE_TYPE',lambda v:(templ(v).update(Other={'Type':'AWS::IAM::User','Properties':{}}),resign(v))),
            ('EXISTING_STACK',lambda v:evidence(v).update(stack={'StackName':NAME,'StackId':SID,'RoleARN':'admin'})),
            ('STACK_INVENTORY',lambda v:evidence(v).update(existing_resources=[{'id':'collision'}])),
        ]:
            with self.subTest(code=code):
                v=example()
                edit(v)
                with self.assertRaisesRegex(Hold, '^'+code+'$'):
                    check(v)

    def test_runtime_role_is_exact_and_cannot_use_shared_managed_policy(self):
        from account_preflight import template
        kinds = {'Role':{'Type':'AWS::IAM::Role','Properties':{'Path':'/ipad-game/runtime/',
                     'RoleName':'ipad-game-lambda-api',
                     'PermissionsBoundary':f'arn:aws:iam::{A}:policy/ipad-game-runtime-boundary',
                     'AssumeRolePolicyDocument':{'Statement':[{'Effect':'Allow','Principal':{'Service':'lambda.amazonaws.com'},
                                                            'Action':'sts:AssumeRole'}]}}}}
        template(A,'ipad-game-app-runtime',{'Resources':kinds})
        for key, value in [('RoleName','ipad-game-lambda-telemetry'),('Path','/'),
                           ('PermissionsBoundary','missing'),('ManagedPolicyArns',['an-admin-policy']),
                           ('AssumeRolePolicyDocument',{'Statement':[{'Effect':'Allow','Principal':'*'}]})]:
            with self.subTest(key=key):
                bad=copy.deepcopy(kinds)
                bad['Role']['Properties'][key]=value
                with self.assertRaisesRegex(Hold,'^RUNTIME_ROLE$'):
                    template(A,'ipad-game-app-runtime',{'Resources':bad})

    def test_rank_only_uses_original_exact_additive_delta(self):
        source = os.environ.get('IPAD_SYNTH_FIXTURES')
        if not source:
            self.skipTest('optional offline synth fixtures not provided')
        fixture = Path(source)
        first, second, boot = [fixture / n for n in ('before.json','after.json','bootstrap.json')]
        old, new, bootstrap = [json.loads(p.read_text()) for p in (first,second,boot)]
        for base in (old, new):
            base['Resources']['Data']['Properties']['TableName'] = 'ipad-game-data'
        v = example()
        a, e = v['private_review']['stacks'][NAME],v['private_evidence']['stacks'][NAME]
        actual = {'LogicalResourceId':'Data','ResourceType':'AWS::DynamoDB::Table',
                  'PhysicalResourceId':'ipad-game-data','ResourceStatus':'CREATE_COMPLETE'}
        a.update(mode='rank-only', stack_id=SID, changes={'Data':'Modify'}, existing_resources=[actual],
                 template_sha256=digest(new), existing_template_sha256=digest(old))
        e.update(stack={'StackName':NAME,'StackId':SID,'StackStatus':'CREATE_COMPLETE','RoleARN':None},
                 existing_resources=[actual], reviewed_template=new, recorded_change_set_template=new,
                 existing_template=old, bootstrap_template=bootstrap)
        props = ['GlobalSecondaryIndexes','AttributeDefinitions']
        action = {'Action':'Modify','ResourceType':'AWS::DynamoDB::Table','LogicalResourceId':'Data',
                  'PhysicalResourceId':'ipad-game-data','Replacement':'False','Scope':['Properties'],
                  'Details':[{'Target':{'Name':p,'Attribute':'Properties','RequiresRecreation':'Never'}} for p in props]}
        e['change']['Changes'] = [{'Type':'Resource','ResourceChange':action}]
        check(v)
        action['Replacement'] = 'Conditional'
        with self.assertRaisesRegex(Hold,'^RANK_ONLY$'):
            check(v)
        action['Replacement'] = 'False'
        bad = copy.deepcopy(new)
        bad['Resources']['Data']['Properties']['GlobalSecondaryIndexes'][0]['OnDemandThroughput']['MaxWriteRequestUnits']+=1
        a['template_sha256'] = digest(bad)  # reapproval cannot bypass explicit offline diff limits
        e.update(reviewed_template=bad,recorded_change_set_template=bad)
        with self.assertRaisesRegex(Hold,'^RANK_DIFF$'):
            check(v)

    def test_bad_json_does_not_leak_input_or_filename(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'user@example.test'
            for invalid, warning in [('{"dup":1,"dup":2}','DUPLICATE_FIELD'),('secret value','MALFORMED_EVIDENCE')]:
                p.write_text(invalid, encoding='utf-8')
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    self.assertEqual(run([str(p)]),3)
                self.assertEqual(out.getvalue(),f'HOLD {warning}\n')

if __name__ == '__main__':
    unittest.main()
