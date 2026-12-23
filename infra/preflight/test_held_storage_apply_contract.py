from datetime import datetime, timezone
import unittest

from account_preflight import Hold
import held_storage_apply_contract as c
from test_stopped_storage_preview import ACCOUNT, STACK, CHANGE


class ApplyContract(unittest.TestCase):
    now = datetime(2026, 12, 24, tzinfo=timezone.utc)

    def receipt(self):
        return dict(schemaVersion=1, operation="execute-verified-held-storage-once", account=ACCOUNT,
                    region=c.storage.REGION, stackId=STACK, changeSetId=CHANGE, templateSha256=c.TEMPLATE,
                    previewRun=c.prior.RUN, previewAttempt=c.prior.ATTEMPT, auditRun=c.AUDIT_RUN,
                    costInventoryRun=c.COST_INVENTORY_RUN, approvedAt="2026-12-23T23:30:00Z",
                    expiresAt="2026-12-24T00:30:00Z", maxMonthlyProjectJpy=3000, holdIngress=True,
                    noDataUpload=True, budgetNotificationPendingAccepted=True)

    def summaries(self):
        ids = {"Data": c.storage.TABLE, "Web3C8945DB": f"ipad-game-web-{ACCOUNT}-{c.storage.REGION}"}
        return {"StackResourceSummaries": [
            dict(LogicalResourceId=k, PhysicalResourceId=ids.get(k, "synthetic-" + k),
                 ResourceType=v, ResourceStatus="CREATE_COMPLETE") for k, v in c.storage.RESOURCES.items()]}

    def test_scope_receipt_never_authorizes_another_candidate(self):
        self.assertEqual(c.approve(self.receipt(), ACCOUNT, STACK, CHANGE, self.now),
                         "HELD_STORAGE_OWNER_SCOPE_BOUND")
        for key, val in (("changeSetId", "other"), ("previewAttempt", True), ("holdIngress", False),
                         ("maxMonthlyProjectJpy", 3001), ("budgetNotificationPendingAccepted", False),
                         ("expiresAt", "2026-12-23T23:59:00Z"), ("costInventoryRun", 1)):
            with self.subTest(key=key), self.assertRaises(Hold):
                c.approve(self.receipt() | {key: val}, ACCOUNT, STACK, CHANGE, self.now)

    def test_stack_resource_scope(self):
        self.assertEqual(len(c.verify_resources(ACCOUNT, STACK, self.summaries())), 5)
        for key, value in (("ResourceStatus", "CREATE_IN_PROGRESS"), ("ResourceType", "Other"),
                           ("LogicalResourceId", "Unexpected"), ("PhysicalResourceId", "other")):
            s = self.summaries()
            data = next(x for x in s["StackResourceSummaries"] if x["LogicalResourceId"] == "Data")
            data[key] = value
            with self.subTest(key=key), self.assertRaises(Hold):
                c.verify_resources(ACCOUNT, STACK, s)
        with self.assertRaises(Hold):
            c.verify_resources(ACCOUNT, STACK, self.summaries() | {"NextToken": "more"})

    def test_closed_ingress_and_data_are_independent(self):
        physical = c.verify_resources(ACCOUNT, STACK, self.summaries())
        table = dict(TableName=physical["Data"], TableStatus="ACTIVE", DeletionProtectionEnabled=True,
                     BillingModeSummary={"BillingMode": "PAY_PER_REQUEST"},
                     GlobalSecondaryIndexes=[{"IndexName": "ScoreRankingV1", "IndexStatus": "ACTIVE"}])
        backups = {"PointInTimeRecoveryDescription": {"PointInTimeRecoveryStatus": "ENABLED"}}
        private = dict.fromkeys(("BlockPublicAcls", "BlockPublicPolicy",
                                "IgnorePublicAcls", "RestrictPublicBuckets"), True)
        policy = {"IsPublic": False}
        d = dict(Enabled=False, CacheBehaviors={"Quantity": 0}, Origins={"Quantity": 1, "Items": [{
            "OriginAccessControlId": physical["CdnOrigin1S3OriginAccessControl6AC0AEFC"],
            "DomainName": f"{physical['Web3C8945DB']}.s3.{c.storage.REGION}.amazonaws.com"}]})
        def verify(**changes):
            args = dict(table=table, backups=backups, private=private, policy=policy, distribution=d)
            return c.verify_held_postconditions(physical, **(args | changes))
        self.assertEqual(verify(), "HELD_STORAGE_APPLIED_AND_READBACK_VERIFIED")
        for change in ({"distribution": d | {"Enabled": True}}, {"table": table | {"TableStatus": "CREATING"}},
                       {"backups": {}}, {"policy": {"IsPublic": True}}, {"private": private | {"BlockPublicAcls": False}}):
            with self.assertRaises(Hold):
                verify(**change)


if __name__ == "__main__":
    unittest.main()
