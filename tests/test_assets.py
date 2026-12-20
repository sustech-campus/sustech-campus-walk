"""Negative cases for the release verifier, isolated from the real campus."""
import gzip
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / 'scripts' / 'check-site.py'
spec = importlib.util.spec_from_file_location('check_site', script)
site = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site)


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.enterContext(patch.object(site, 'ROOT', self.root))

    def test_private_files_are_rejected_even_if_unreferenced(self):
        for name in ['.env', 'campus.blend', 'GeoData.zip', 'assets/map.geo', 'tools/export.py',
                     'share/private.jpg', 'share/campus-v2.jpg', 'assets/flight-v1.jpg', 'campus-v1.jpg']:
            with self.subTest(name=name):
                file = self.root / name
                file.parent.mkdir(exist_ok=True)
                file.write_bytes(b'private')
                with self.assertRaises(SystemExit):
                    site.check_public()
                file.unlink()

    def test_share_images_are_allowed(self):
        folder = self.root / 'share'
        folder.mkdir()
        for name in ('campus-v1.jpg', 'flight-v1.jpg'):
            (folder / name).write_bytes(b'preview')
        site.check_public()

    def test_live_check_requests_unmodified_bytes_and_rejects_differences(self):
        (self.root / 'index.html').write_bytes(b'<body>campus</body>')
        with patch('sys.argv', ['check-site.py', '--live']), \
             patch.object(site, 'check_indexes', return_value=['index.html']), \
             patch.object(site, 'urlopen') as fetch:
            response = fetch.return_value.__enter__.return_value
            response.read.return_value = b'<body>campus</body>'
            site.main()
            request = fetch.call_args.args[0]
            self.assertEqual(request.full_url, 'https://sustech-campus.online/')
            self.assertEqual(request.get_header('Accept'), '*/*')
            response.read.return_value = b'<body>campus<script></script></body>'
            with self.assertRaisesRegex(SystemExit, 'Production differs'):
                site.main()

    def test_path_escape_and_symlink(self):
        with self.assertRaisesRegex(SystemExit, 'Invalid asset path'):
            site.require('../LICENSE')
        (self.root / 'index.html').symlink_to(script)
        with self.assertRaisesRegex(SystemExit, 'symlink'):
            site.check_public()

    def test_missing_and_stale_thumbnail_references(self):
        thumbs = self.root / 'assets/thumbs'
        thumbs.mkdir(parents=True)
        (thumbs / 'sky.webp').write_bytes(b'preview')
        site.check_catalog('thumbs', 'webp', ['sky'])
        for ids in [['sky', 'sky'], ['sky', 'missing'], ['renamed']]:
            with self.subTest(ids=ids), self.assertRaises(SystemExit):
                site.check_catalog('thumbs', 'webp', ids)

    def test_crc_and_decoded_format(self):
        file = self.root / 'preview.geo'
        valid = gzip.compress(b'SCG1glTF' + bytes(1024))
        file.write_bytes(valid)
        site.check_compressed(file)
        for invalid in [b'<html>', valid[:-1], valid[:-8] + bytes(8), gzip.compress(b'wrong file')]:
            file.write_bytes(invalid)
            with self.assertRaises(SystemExit):
                site.check_compressed(file)

    def test_mesh_hash_prevents_same_size_swap(self):
        tiles = self.root / 'assets/tiles'
        tiles.mkdir(parents=True)
        payload = b'first'
        key = hashlib.sha256(payload).hexdigest()[:16]
        file = tiles / f'{key}.bin'
        data = {'version': 3, 'tiles': [[key, 0, 0, 0, 0, 1, 1, 1, 3, 1, len(payload)]]}
        file.write_bytes(payload)
        self.assertEqual(site.check_mesh('tiles', 'bin', data), [key])
        file.write_bytes(b'other')
        with self.assertRaisesRegex(SystemExit, 'hash mismatch'):
            site.check_mesh('tiles', 'bin', data)
