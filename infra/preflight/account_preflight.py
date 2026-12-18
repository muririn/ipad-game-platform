"""Local-only parser. Never prints evidence; exit 2 always means no deploy authority."""
from collections import Counter
import hashlib
import json
import re
import sys

MAX_REVIEW_BUNDLE_BYTES = 16 * 1024 * 1024

STACKS = {
    'ipad-game-app-storage': {'AWS::S3::Bucket', 'AWS::S3::BucketPolicy',
                              'AWS::CloudFront::Distribution', 'AWS::CloudFront::OriginAccessControl',
                              'AWS::DynamoDB::Table'},
    'ipad-game-app-runtime': {'AWS::IAM::Role', 'AWS::Lambda::Function', 'AWS::Lambda::Alias',
                              'AWS::Lambda::Version', 'AWS::Lambda::Permission', 'AWS::Logs::LogGroup',
                              *('AWS::ApiGatewayV2::' + n for n in ('Api','Authorizer','Integration','Route','Stage')),
                              *('AWS::Cognito::' + n for n in ('UserPool','UserPoolClient','UserPoolDomain','UserPoolResourceServer'))},
    'ipad-game-app-observability': {'AWS::IAM::Role', 'AWS::Lambda::Function', 'AWS::Lambda::Version',
                                    'AWS::Lambda::Alias', 'AWS::Logs::LogGroup'},
}
PROBES = {'project-global-names', 'project-regional-names', 'existing-unmanaged-resources',
          'legacy-storage-stack', 'existing-protected-bootstrap', 'budget-and-cost-stop',
          'release-and-rollback'}
STATEFUL = {'AWS::S3::Bucket', 'AWS::DynamoDB::Table', 'AWS::Cognito::UserPool'}
REGION = 'ap-northeast-1'
SHA = re.compile('[0-9a-f]{64}')
class Hold(Exception):
    """Every code is constant and safe to disclose, but run in private by default."""

def require(condition, code):
    if not condition:
        raise Hold(code)

def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                    ensure_ascii=True, allow_nan=False).encode()).hexdigest()

def stack_id(account, name, arn):
    return isinstance(arn, str) and re.fullmatch(
        f'arn:aws:cloudformation:{REGION}:{account}:stack/{name}/'
        r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', arn)

def template(account, name, body):
    require(not body.get('Transform') and not body.get('Parameters') and not body.get('Conditions'), 'OPAQUE_TEMPLATE')
    rows = body['Resources']
    for logical, resource in rows.items():
        require(re.fullmatch('[A-Za-z][A-Za-z0-9]*', logical), 'LOGICAL_ID')
        t, p = resource['Type'], resource['Properties']
        require(t in STACKS[name] and not resource.get('Condition'), 'RESOURCE_TYPE')
        if t in STATEFUL:
            require(resource.get('DeletionPolicy') == resource.get('UpdateReplacePolicy') == 'Retain', 'RETAIN')
        if t == 'AWS::DynamoDB::Table':
            require(logical == 'Data' and p.get('TableName') == 'ipad-game-data' and p.get('DeletionProtectionEnabled') is True
                    and p.get('PointInTimeRecoverySpecification', {}).get('PointInTimeRecoveryEnabled') is True, 'TABLE')
        if t == 'AWS::S3::Bucket':
            name_expr = {'Fn::Sub': 'ipad-game-web-${AWS::AccountId}-ap-northeast-1'}
            join_expr = {'Fn::Join': ['', ['ipad-game-web-', {'Ref': 'AWS::AccountId'}, '-', {'Ref': 'AWS::Region'}]]}
            require(p.get('BucketName') in (f'ipad-game-web-{account}-{REGION}', name_expr, join_expr)
                    and all(p.get('PublicAccessBlockConfiguration', {}).get(x) is True for x in
                            ('BlockPublicAcls','BlockPublicPolicy','IgnorePublicAcls','RestrictPublicBuckets')), 'BUCKET')
        if t in ('AWS::Lambda::Function', 'AWS::Logs::LogGroup', 'AWS::IAM::Role'):
            suffix = 'api' if name == 'ipad-game-app-runtime' else 'telemetry'
            if t == 'AWS::Lambda::Function':
                require(p.get('FunctionName') == 'ipad-game-' + suffix, 'FUNCTION')
            if t == 'AWS::Logs::LogGroup':
                require(p.get('LogGroupName') == '/aws/lambda/ipad-game-' + suffix, 'LOG_GROUP')
            if t == 'AWS::IAM::Role':
                role_trust = [{'Effect':'Allow','Principal':{'Service':'lambda.amazonaws.com'},'Action':'sts:AssumeRole'}]
                require(p.get('Path') == '/ipad-game/runtime/' and p.get('RoleName') == 'ipad-game-lambda-' + suffix
                        and p.get('PermissionsBoundary') in (f'arn:aws:iam::{account}:policy/ipad-game-runtime-boundary',
                         {'Fn::Sub':'arn:${AWS::Partition}:iam::${AWS::AccountId}:policy/ipad-game-runtime-boundary'})
                        and p.get('AssumeRolePolicyDocument', {}).get('Statement') == role_trust
                        and not p.get('ManagedPolicyArns'), 'RUNTIME_ROLE')
    return rows

def check(bundle):
    expected, ev = bundle['private_review'], bundle['private_evidence']
    account = expected['account']
    require(re.fullmatch('[0-9]{12}', account) and expected['region'] == ev['region'] == REGION, 'TARGET')
    identity = ev['caller']
    require(identity['Account'] == account and identity['Arn'] == expected['reader_arn']
            and re.fullmatch(f'arn:aws:sts::{account}:assumed-role/[A-Za-z0-9+=,.@_/-]+', identity['Arn'])
            and '/ipad-game-github-developer/' not in identity['Arn']
            and 'oidc-smoke' not in identity['Arn'], 'READ_IDENTITY')
    require(set(ev['probes']) == PROBES and all(v == 'reviewed' for v in ev['probes'].values()), 'INCOMPLETE_INVENTORY')
    require(set(expected['stacks']) == set(ev['stacks']) == STACKS.keys(), 'STACK_SCOPE')
    for name, approval in expected['stacks'].items():
        evidence = ev['stacks'][name]
        stack = evidence['stack']
        change = evidence.get('change')
        require(evidence['recorded_change_set_service_role'] is None, 'CHANGE_EXEC_ROLE')
        mode = approval['mode']
        require(mode in ('hold', 'create', 'rank-only'), 'PLAN_MODE')
        if stack is not None:
            require(stack['StackName'] == name and stack_id(account, name, stack['StackId'])
                    and stack['StackId'] == approval.get('stack_id') and stack['RoleARN'] is None
                    and stack['StackStatus'] in ('CREATE_COMPLETE', 'UPDATE_COMPLETE'), 'EXISTING_STACK')
        else:
            require(approval.get('stack_id') is None, 'MISSING_STACK')
        # Verify the raw ListStackResources projection against a private, pinned manifest.
        # This reconciles identifiers, not external lifecycle tags or effective IAM.
        actual = evidence['existing_resources']
        want = approval['existing_resources']
        require(isinstance(actual, list) and isinstance(want, list) and (stack is not None or not actual and not want)
                and sorted(tuple(r[k] for k in ('LogicalResourceId','ResourceType','PhysicalResourceId')) for r in actual)
                    == sorted(tuple(r[k] for k in ('LogicalResourceId','ResourceType','PhysicalResourceId')) for r in want)
                and len({r['LogicalResourceId'] for r in actual}) == len(actual)
                and all(r['ResourceType'] in STACKS[name] and r['PhysicalResourceId'] and
                        r['ResourceStatus'] in ('CREATE_COMPLETE','UPDATE_COMPLETE','IMPORT_COMPLETE') for r in actual), 'STACK_INVENTORY')
        for row in actual:
            if row['ResourceType'] == 'AWS::DynamoDB::Table':
                require(row['LogicalResourceId'] == 'Data' and row['PhysicalResourceId'] == 'ipad-game-data', 'LIVE_TABLE')
            elif row['ResourceType'] == 'AWS::S3::Bucket':
                require(row['PhysicalResourceId'] == f'ipad-game-web-{account}-{REGION}', 'LIVE_BUCKET')
        if mode == 'hold':
            require(change is None, 'UNAPPROVED_CHANGE')
            continue
        require((mode == 'create') == (stack is None) and (mode != 'rank-only' or name == 'ipad-game-app-storage'), 'MODE_STACK')
        body = evidence['reviewed_template']
        change_body = evidence['recorded_change_set_template']
        require(SHA.fullmatch(approval['template_sha256'])
                and digest(body) == digest(change_body) == approval['template_sha256'], 'TEMPLATE_HASH')
        rows = template(account, name, body)
        require(change['StackName'] == name and stack_id(account, name, change['StackId'])
                and (stack is None or stack['StackId'] == change['StackId'])
                and change['ChangeSetId'] == approval['change_set_id']
                and re.fullmatch(f'arn:aws:cloudformation:{REGION}:{account}:changeSet/[^/]+/[a-f0-9-]{{36}}', change['ChangeSetId'])
                and change['Status'] == 'CREATE_COMPLETE' and change['ExecutionStatus'] == 'AVAILABLE'
                and not change.get('RoleARN') and not change.get('NextToken') and not change.get('IncludeNestedStacks'), 'CHANGE_SET')
        changes = change['Changes']
        allowed = approval['changes']
        require(bool(changes) and isinstance(allowed, dict), 'CHANGE_LIST')
        seen = []
        for row in changes:
            require(row['Type'] == 'Resource', 'CHANGE_TYPE')
            r = row['ResourceChange']
            logical, type_ = r['LogicalResourceId'], r['ResourceType']
            require(type_ in STACKS[name] and logical in rows and rows[logical]['Type'] == type_
                    and not r.get('ChangeSetId') and not row.get('HookInvocationCount') and not r.get('HookInvocationCount'), 'CHANGE_RESOURCE')
            require(r.get('PolicyAction') in (None, ''), 'POLICY_ACTION')
            seen.append((logical, r['Action']))
            if mode == 'create':
                require(r['Action'] == 'Add' and r.get('Replacement') in (None, 'False')
                        and not r.get('PhysicalResourceId'), 'CREATE_ONLY')
            else:
                require(logical == 'Data' and r['Action'] == 'Modify' and r.get('Replacement') == 'False'
                        and r.get('PhysicalResourceId') == 'ipad-game-data' and r.get('Scope') == ['Properties'], 'RANK_ONLY')
                expected_paths = {'GlobalSecondaryIndexes','AttributeDefinitions'}
                targets = [detail['Target'] for detail in r['Details']]
                require(bool(targets) and {t.get('Name') for t in targets} == expected_paths
                        and all(t.get('Attribute') == 'Properties' and t.get('RequiresRecreation') == 'Never' for t in targets), 'RANK_PROPERTY')
        require(Counter(seen) == Counter(allowed.items()) and len(dict(seen)) == len(seen), 'UNAPPROVED_DELTA')
        if mode == 'create':
            require(set(dict(seen)) == set(rows), 'MISSING_CREATE')
        else:
            previous = evidence['existing_template']
            require(SHA.fullmatch(approval['existing_template_sha256'])
                    and digest(previous) == approval['existing_template_sha256'], 'EXISTING_TEMPLATE_HASH')
            # Reuse #35 original exact rank comparison; keep its output private.
            from contextlib import redirect_stdout
            from io import StringIO
            from check import check as exact_rank_delta
            try:
                with redirect_stdout(StringIO()):
                    require(exact_rank_delta(previous, body, evidence['bootstrap_template']) == 2, 'RANK_DIFF')
            except (AssertionError, KeyError, TypeError, ValueError):
                raise Hold('RANK_DIFF') from None

def run(argv):
    try:
        require(__debug__, 'OPTIMIZED_PYTHON')
        require(len(argv) == 1, 'INPUT_REQUIRED')
        with open(argv[0], 'rb') as f:
            raw = f.read(MAX_REVIEW_BUNDLE_BYTES + 1)
        require(len(raw) <= MAX_REVIEW_BUNDLE_BYTES, 'EVIDENCE_TOO_LARGE')
        bundle = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique)
        check(bundle)
    except Hold as error:
        print(f'HOLD {error}')
        return 3
    except (KeyError, AttributeError, IndexError, ImportError, TypeError, ValueError, OSError, RecursionError):
        print('HOLD MALFORMED_EVIDENCE')
        return 3
    print('HOLD OFFLINE_MATCH_ONLY')
    return 2

def _unique(items):
    obj = dict(items)
    require(len(obj) == len(items), 'DUPLICATE_FIELD')
    return obj

if __name__ == '__main__':
    sys.exit(run(sys.argv[1:]))
