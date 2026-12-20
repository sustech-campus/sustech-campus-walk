"""Exercise the pre-push hook against disposable local Git repositories."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class PushGuardTests(unittest.TestCase):
    def test_only_production_is_blocked(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        remote = root / 'remote.git'
        hooks = root / 'hooks'
        hooks.mkdir()
        shutil.copy(Path(__file__).resolve().parents[1] / '.githooks/pre-push', hooks)
        env = dict(PATH=os.environ['PATH'], HOME=str(root), GIT_CONFIG_NOSYSTEM='1',
                   GIT_ALLOW_PROTOCOL='file')

        def git(*args, blocked=False):
            result = subprocess.run(
                ['git', '-c', f'core.hooksPath={hooks}', '-c', 'user.name=Test',
                 '-c', 'user.email=test@example.invalid', *args],
                cwd=root, env=env, capture_output=True, text=True, timeout=10,
            )
            if blocked:
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Direct updates to production are disabled', result.stderr)
            else:
                self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout.strip()

        git('init', '-b', 'main')
        git('init', '--bare', '-b', 'main', remote)
        git('commit', '--allow-empty', '-m', 'initial')
        git('push', remote, 'main')
        git('push', remote, 'HEAD:refs/heads/production', blocked=True)
        self.assertFalse(git('ls-remote', remote, 'refs/heads/production'))

        # Seed production on the server so deletion and updates target a real ref.
        initial = git('rev-parse', 'HEAD')
        git('--git-dir', remote, 'update-ref', 'refs/heads/production', initial)
        git('commit', '--allow-empty', '-m', 'next')
        other = git('commit-tree', 'HEAD^{tree}', '-m', 'unrelated root')
        for args in [('main:production',), ('--force', f'{other}:refs/heads/production'),
                     ('--delete', 'production'), ('main', 'HEAD:refs/heads/production')]:
            with self.subTest(args=args):
                git('push', remote, *args, blocked=True)
                self.assertEqual(git('--git-dir', remote, 'rev-parse', 'production'), initial)
                self.assertEqual(git('--git-dir', remote, 'rev-parse', 'main'), initial)

        git('push', remote, 'main')
        self.assertEqual(git('--git-dir', remote, 'rev-parse', 'main'), git('rev-parse', 'HEAD'))
