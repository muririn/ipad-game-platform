import tempfile
from subprocess import CalledProcessError, TimeoutExpired
from unittest.mock import call, patch
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request
from chromedriver_fixture import HTTP, fixture_handler, fixture_paths, version_line

class FixtureTest(unittest.TestCase):
    def test_rejects_path_and_symlink(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'index.html').write_text('<canvas>')
            (root/'private').write_text('private')
            (root/'escape.mjs').symlink_to(root/'private')
            for bad in ('../private','/private','escape.mjs','missing.mjs','a/b.mjs'):
                with self.subTest(bad=bad):
                    with self.assertRaises(ValueError):
                        fixture_paths(root, ['index.html',bad])
    def test_real_loopback_surface(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            (root/'index.html').write_text('<canvas>')
            (root/'allowed.mjs').write_text('export const fixture=1;')
            (root/'private').write_text('private')
            with ThreadingHTTPServer(('127.0.0.1',0),fixture_handler(root,['index.html','allowed.mjs'])) as server:
                thread=Thread(target=server.serve_forever,daemon=True)
                thread.start()
                base=f'http://127.0.0.1:{server.server_port}/'
                try:
                    with HTTP.open(base,timeout=2) as response:
                        self.assertEqual(response.status,200)
                        self.assertIn(b'<canvas>',response.read())
                    with HTTP.open(base+'allowed.mjs',timeout=2) as response:
                        self.assertEqual(response.status,200)
                    for name in ('private','../private','allowed.mjs?other=1'):
                        with self.assertRaises(HTTPError) as caught:
                            HTTP.open(base+name,timeout=2)
                        self.assertEqual(caught.exception.code,404)
                    with self.assertRaises(HTTPError) as caught:
                        HTTP.open(Request(base,method='HEAD'),timeout=2)
                    self.assertEqual(caught.exception.code,405)
                finally:
                    server.shutdown()
                    thread.join(timeout=3)

    def test_failed_scenario_closes_session_and_sanitizes_error(self):
        import io
        import sys
        from unittest.mock import patch
        import chromedriver_fixture as harness
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'index.html').write_text('<canvas>')
            with patch.object(harness.shutil,'which',return_value=sys.executable), \
                 patch.object(harness.subprocess,'check_output',return_value='synthetic version'), \
                 patch.object(harness,'Browser') as driver:
                def fail(*_):
                    raise AssertionError('synthetic scenario failure')
                with self.assertRaisesRegex(AssertionError,'synthetic scenario failure'):
                    harness.run_fixture(root,('index.html',),b'<canvas',((390,844),),fail)
                driver.assert_called_once()
                driver.return_value.close.assert_called_once()
        browser = object.__new__(harness.Browser)
        browser.base = 'http://127.0.0.1:1234'
        value=b'{"value":{"error":"unknown error","message":"net::ERR_CONNECTION_REFUSED https://fixture.invalid/private SESSION_SECRET"}}'
        error=HTTPError(browser.base+'/private',500,'private',{},io.BytesIO(value))
        with patch.object(harness.HTTP,'open',side_effect=error):
            with self.assertRaises(RuntimeError) as caught:
                browser.raw('/status')
            self.assertEqual(str(caught.exception),'WebDriver HTTP 500: unknown error (net::ERR_CONNECTION_REFUSED)')

    def test_version_probe_retries_only_once_on_timeout(self):
        args=['/usr/bin/google-chrome','--version']
        with patch('chromedriver_fixture.subprocess.check_output',side_effect=[TimeoutExpired(args,5),'Chromium 1\n']) as probe:
            self.assertEqual(version_line(args[0]),'Chromium 1')
            self.assertEqual(probe.call_args_list,[call(args,text=True,timeout=5),call(args,text=True,timeout=15)])
        with patch('chromedriver_fixture.subprocess.check_output',side_effect=[TimeoutExpired(args,5),TimeoutExpired(args,15)]) as probe:
            with self.assertRaises(TimeoutExpired):
                version_line(args[0])
            self.assertEqual(probe.call_count,2)
        with patch('chromedriver_fixture.subprocess.check_output',side_effect=CalledProcessError(1,args)) as probe:
            with self.assertRaises(CalledProcessError):
                version_line(args[0])
            probe.assert_called_once_with(args,text=True,timeout=5)
        with patch('chromedriver_fixture.subprocess.check_output',return_value='  ') as probe:
            with self.assertRaises(ValueError):
                version_line(args[0])
            probe.assert_called_once_with(args,text=True,timeout=5)
        with patch('chromedriver_fixture.subprocess.check_output',return_value=' Chromium 2\n') as probe:
            self.assertEqual(version_line(args[0]),'Chromium 2')
            probe.assert_called_once_with(args,text=True,timeout=5)
