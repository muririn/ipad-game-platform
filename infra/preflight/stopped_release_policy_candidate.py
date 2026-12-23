"""Offline policy-size contract for the next stopped bootstrap candidate.

Not an execution entrypoint. No AWS calls; the retired v2 workflow is unchanged.
"""
import json

from apply_stopped_release import FAS, POLICY_READ, ROLE_READ, cf_arn, iam_targets
from stopped_release_preview import STACK, arn_matches


def draft_policies(account, stack_id, candidate_name, template):
    if candidate_name != "ipad-game-release-stopped-v3" or not arn_matches(stack_id, cf_arn(account) + "stack/" + STACK + "/"):
        raise ValueError("fresh candidate shape required")
    roles, stop = iam_targets(account, template)
    role_arns = list(roles.values())
    bare_arns = [a.split(":role/", 1)[0] + ":role/" + a.rsplit("/", 1)[-1] for a in role_arns]

    def statement(actions, resources, condition=None):
        return {"Effect": "Allow", "Action": actions, "Resource": resources,
                **({"Condition": condition} if condition else {})}

    target_reads = [
        statement(ROLE_READ + POLICY_READ, role_arns + [stop]),
        statement("iam:GetRole", bare_arns),
    ]
    execute = [
        *target_reads,
        statement("cloudformation:ExecuteChangeSet", stack_id,
                  {"StringEquals": {"cloudformation:ChangeSetName": candidate_name}}),
        statement(["iam:CreateRole", "iam:PutRolePolicy", "iam:TagRole",
                   "iam:DeleteRole", "iam:DeleteRolePolicy", "iam:CreatePolicy",
                   "iam:DeletePolicy", "iam:ListPolicyVersions"], role_arns + [stop], FAS),
        statement(["iam:AttachRolePolicy", "iam:DetachRolePolicy"], role_arns,
                  {**FAS, "ArnEquals": {"iam:PolicyARN": stop}}),
    ]
    after = [
        statement(["cloudformation:DescribeStacks", "cloudformation:ListStackResources",
                   "cloudformation:ListChangeSets"], stack_id),
        *target_reads,
    ]

    def pack(entries):
        result = json.dumps({"Version": "2012-10-17", "Statement": entries}, separators=(",", ":"))
        if len(result.encode()) > 2048:
            raise ValueError("session policy too large")
        return result

    return pack(execute), pack(after)
