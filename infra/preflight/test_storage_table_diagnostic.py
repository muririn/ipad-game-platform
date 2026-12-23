from subprocess import CompletedProcess
import unittest

from storage_table_diagnostic import category


class DiagnosticTest(unittest.TestCase):
    def test_categorizes_only_known_dynamodb_errors(self):
        for prefix in ("", "aws: [ERROR]: "):
            r = CompletedProcess([], 254, "", f"{prefix}An error occurred (ResourceNotFoundException) when calling the DescribeTable operation: masked")
            self.assertEqual(category(r), "ABSENCE_DIAGNOSTIC")
        r = CompletedProcess([], 254, "", "An error occurred (AccessDeniedException) when calling the DescribeTable operation: masked")
        self.assertEqual(category(r), "DENIED")

    def test_does_not_report_absence_on_ambiguous_input(self):
        for detail in ("(ResourceNotFoundException)", "An error occurred (ResourceNotFoundException) when calling the GetItem operation: private", "proxy 403"):
            self.assertEqual(category(CompletedProcess([], 254, "", detail)), "UNCONFIRMED")
        self.assertEqual(category(CompletedProcess([], 254, "mixed output", "An error occurred (ResourceNotFoundException) when calling the DescribeTable operation: masked")), "UNCONFIRMED")

    def test_present_shapes(self):
        self.assertEqual(category(CompletedProcess([], 0, "ACTIVE", "")), "PRESENT")
        self.assertEqual(category(CompletedProcess([], 0, "ACTIVE", "error")), "UNCONFIRMED")


if __name__ == "__main__":
    unittest.main()
