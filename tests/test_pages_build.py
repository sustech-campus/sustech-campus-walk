import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from scripts.pages_build import build, site_digest


class PagesBuildTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.public = self.root / 'public'
        (self.public / 'js').mkdir(parents=True)
        self.entry = self.public / 'index.html'
        self.entry.write_text('<main></main>', encoding='utf-8')
        self.script = self.public / 'js' / 'app.js'
        self.script.write_bytes(b'boot()')
        self.version = self.public / 'version.json'
        self.release = self.root / 'release.json'
        self.signature = self.root / 'release.sig'
        self.key = self.root / 'scripts' / 'release-key.pem'
        self.key.parent.mkdir()
        shutil.copyfile(Path(__file__).resolve().parents[1] / 'scripts/pages_build.py',
                        self.key.parent / 'pages_build.py')
        self.private = self.root / 'test-key.pem'
        subprocess.run(['openssl', 'genpkey', '-algorithm', 'ED25519', '-out', self.private], check=True)
        subprocess.run(['openssl', 'pkey', '-in', self.private, '-pubout', '-out', self.key], check=True)
        self.data = {'version': '0.1.0', 'source': 'a' * 40, 'assets': site_digest(self.public)}
        self.sign(self.data)

    def sign(self, data):
        self.release.write_text(json.dumps(data), encoding='utf-8')
        subprocess.run(['openssl', 'pkeyutl', '-sign', '-inkey', self.private, '-rawin',
                        '-in', self.release, '-out', self.signature], check=True)

    def test_valid_build_copies_manifest_once(self):
        build(self.root)
        self.assertEqual(self.version.read_bytes(), self.release.read_bytes())
        with self.assertRaises(ValueError):
            build(self.root)

    def test_invalid_manifest(self):
        for change in [{'version': '0.01.0'}, {'version': 'v0.1.0'}, {'version': '0.1.0-rc.1'},
                       {'source': 'F' * 40}, {'source': 'b' * 39}, {'assets': None}, {'extra': 1}]:
            with self.subTest(change=change):
                self.sign(self.data | change)
                with self.assertRaises(ValueError):
                    build(self.root)
                self.assertFalse(self.version.exists())

    def test_content_and_path_are_both_pinned(self):
        self.script.write_bytes(b'evil()')
        with self.assertRaisesRegex(ValueError, 'contents differ'):
            build(self.root)
        self.script.write_bytes(b'boot()')
        self.script.rename(self.public / 'app.js')
        with self.assertRaisesRegex(ValueError, 'contents differ'):
            build(self.root)
        self.assertFalse(self.version.exists())

    def test_missing_entry_even_if_digest_matches(self):
        self.entry.unlink()
        self.sign(self.data | {'assets': site_digest(self.public)})
        with self.assertRaisesRegex(ValueError, 'index.html'):
            build(self.root)

    def test_symlinks_excluded(self):
        (self.public / 'alias').symlink_to(self.public / 'js', target_is_directory=True)
        with self.assertRaises(ValueError):
            site_digest(self.public)

    def test_unsigned_and_changed_manifests(self):
        self.release.write_bytes(self.release.read_bytes() + b'\n')
        with self.assertRaisesRegex(ValueError, 'signature verification failed'):
            build(self.root)
        self.signature.write_bytes(b'short')
        with self.assertRaisesRegex(ValueError, '64-byte'):
            build(self.root)
        self.signature.unlink()
        with self.assertRaisesRegex(ValueError, 'release.sig'):
            build(self.root)
        self.assertFalse(self.version.exists())

    def test_build_inputs_must_not_be_symlinks(self):
        for path in [self.key, self.key.parent / 'pages_build.py', self.key.parent, self.signature,
                     self.release, self.public]:
            with self.subTest(path=path.name):
                original = path.rename(path.with_suffix('.original'))
                path.symlink_to(original, target_is_directory=original.is_dir())
                with self.assertRaises(ValueError):
                    build(self.root)
                path.unlink()
                original.rename(path)

    def test_reject_unpinned_runtime_code(self):
        for name in ['functions', '_worker.js', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc']:
            with self.subTest(name=name):
                path = self.root / name
                path.mkdir()
                with self.assertRaisesRegex(ValueError, 'runtime path'):
                    build(self.root)
                path.rmdir()
