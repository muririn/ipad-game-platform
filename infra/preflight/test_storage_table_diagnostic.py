from subprocess import CompletedProcess
import json
import unittest

from storage_table_diagnostic import category


def err(code, *, stderr=None, stdout="", rc=254):
    return CompletedProcess([], rc, stdout, json.dumps({"Code": code, "Message": "private"}) if stderr is None else stderr)


class DiagnosticTest(unittest.TestCase):
    def test_known_service_codes(self):
        self.assertEqual(category(err("ResourceNotFoundException")), "ABSENCE_DIAGNOSTIC")
        for code in ("AccessDeniedException", "AccessDenied", "UnauthorizedOperation"):
            self.assertEqual(category(err(code)), "DENIED")
        self.assertEqual(category(err("InternalServerError")), "OTHER_SERVICE_ERROR")

    def test_ambiguous_or_multiple_documents(self):
        for raw in ('{"Code":"ResourceNotFoundException","Code":"AccessDeniedException","Message":"hidden"}',
                    '{"Code":"ResourceNotFoundException"}', '[]', '{} {}',
                    '{"Code":"ResourceNotFoundException","Message":"private"}\nwarning'):
            self.assertEqual(category(err(None, stderr=raw)), "UNCONFIRMED")
        self.assertEqual(category(err("wrong:ResourceNotFoundException")), "UNCONFIRMED")
        self.assertEqual(category(err("ResourceNotFoundException", stdout="present")), "UNCONFIRMED")
        self.assertEqual(category(err("ResourceNotFoundException", rc=255)), "UNCONFIRMED")

    def test_present_shapes(self):
        self.assertEqual(category(CompletedProcess([], 0, "ACTIVE", "")), "PRESENT")
        self.assertEqual(category(CompletedProcess([], 0, "ACTIVE", "error")), "UNCONFIRMED")


if __name__ == "__main__":
    unittest.main()
