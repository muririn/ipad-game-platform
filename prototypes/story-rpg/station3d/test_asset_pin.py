"""Asset verification works offline and never needs a private baseline or save."""
import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import compose as station

class PortraitAssets(unittest.TestCase):
    def test_embedded_webp_round_trip_bytes_and_only_three_assets(self):
        art = station.portraits()
        self.assertEqual(set(art), {'normal', 'happy', 'worried'})
        for mood, (filename, _) in station.PORTRAITS.items():
            prefix, data = art[mood].split(',', 1)
            self.assertEqual(prefix, 'data:image/webp;base64')
            decoded = base64.b64decode(data, validate=True)
            self.assertEqual(decoded[0:4], b'RIFF')
            self.assertEqual(decoded[8:12], b'WEBP')
            self.assertEqual(decoded, (station.d / 'assets' / filename).read_bytes())

    def test_missing_and_tampered_asset_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work/'assets').mkdir()
            first, _ = station.PORTRAITS['normal']
            with patch.object(station, 'd', work):
                with self.assertRaises(FileNotFoundError):
                    station.portraits()
                (work/'assets'/first).write_bytes(b'synthetic tampered WebP fixture')
                with self.assertRaisesRegex(ValueError, first + ' digest mismatch'):
                    station.portraits()
