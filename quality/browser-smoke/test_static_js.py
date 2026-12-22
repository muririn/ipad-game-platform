from contextlib import redirect_stdout
from io import StringIO
from subprocess import TimeoutExpired
from unittest import TestCase
from unittest.mock import patch
from check_static_js import failed_scripts,main,scripts_in


class StaticWebDriverJavaScript(TestCase):
    def test_literal_bodies_and_dynamic_exclusion(self):
        self.assertEqual(scripts_in("b.js('return ' '1')\nb.js(script='return 2')\nb.js(f'{dynamic}')\nb.js(other)"),
                         ([(1,'return 1'),(2,'return 2')],2))

    def test_real_node_compile_only(self):
        self.assertEqual(failed_scripts(['return arguments[0]','return (','throw Error("not executed")','}\nvoid function(){']),[1,3])
        self.assertEqual(failed_scripts([" + \"'window.pipeInput={primary:0}'\" + "]),[0])

    def test_bad_response_and_timeout_fail_closed_without_source(self):
        with patch('check_static_js.subprocess.run') as run:
            run.return_value.stdout='[true]'
            with self.assertRaisesRegex(ValueError,'Invalid static browser check response'):
                failed_scripts(['return 1'])
        out=StringIO()
        with patch('check_static_js.subprocess.run',side_effect=TimeoutExpired(['node'],15,output='DO_NOT_LOG_SOURCE')), redirect_stdout(out):
            self.assertEqual(main(),1)
        self.assertEqual(out.getvalue(),'Static browser syntax verification could not finish.\n')
