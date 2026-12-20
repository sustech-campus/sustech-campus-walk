"""Exercise the Release workflow without contacting GitHub or Cloudflare."""
import base64
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import release


SHA = 'a' * 40
BASE = 'b' * 40
TARGET = 'c' * 40
REFS = 'git/matching-refs/heads/production'
DATA = dict(version='0.1.0', source=SHA, assets='d' * 64)
ENV = dict(GITHUB_ACTIONS='true', GITHUB_REF='refs/heads/main', GITHUB_REPOSITORY=release.REPO,
           GITHUB_WORKFLOW_REF=release.WORKFLOW, GITHUB_EVENT_NAME='workflow_dispatch',
           VERSION='0.1.0', GITHUB_SHA=SHA, DRY_RUN='true')


RULES = [{'type': t} for t in ('creation', 'update', 'deletion', 'non_fast_forward')]


def refs(sha):
    if sha is None:
        return []
    return [{'ref': 'refs/heads/production', 'object': {'type': 'commit', 'sha': sha}}]


class ReleaseTests(unittest.TestCase):
    def test_dispatch_only(self):
        self.assertEqual(release.context(ENV), ('0.1.0', SHA, True))
        for key in ENV:
            with self.subTest(key=key), self.assertRaises(SystemExit):
                release.context(ENV | {key: ''})
        for change in [dict(GITHUB_EVENT_NAME='push'), dict(GITHUB_REF='refs/heads/production'),
                       dict(GITHUB_WORKFLOW_REF=release.WORKFLOW.replace('release', 'ci')),
                       dict(VERSION='1.02.3'), dict(VERSION='v0.1.0;echo')]:
            with self.assertRaises(SystemExit):
                release.context(ENV | change)

    def test_stable_versions_only_increase(self):
        release.check_version('0.1.0', ['model-v1.0'])
        release.check_version('0.10.0', ['v0.9.0', 'v0.1.0'])
        for tags in [[], ['v0.2.0'], ['v1.0.0']]:
            with self.assertRaises(SystemExit):
                release.check_version('0.2.0', tags)

    def test_production_lookup_rejects_ambiguous_or_failed_queries(self):
        prefix = dict(refs(BASE)[0], ref='refs/heads/production-old')
        with patch.object(release, 'api', side_effect=[[], [prefix, *refs(TARGET)], RuntimeError('API failure')]):
            self.assertIsNone(release.production())
            self.assertEqual(release.production(), TARGET)
            with self.assertRaises(RuntimeError):
                release.production()
        for bad in [None, {}, [prefix], refs('bad-sha'), refs(BASE) + refs(TARGET)]:
            with self.subTest(bad=bad), patch.object(release, 'api', return_value=bad), self.assertRaises(SystemExit):
                release.production()

    def test_missing_branch_only_allows_the_first_release(self):
        self.assertFalse(release.inspect_production(None, DATA, ['model-v1.0']))
        for version, tags in [('0.1.1', []), ('0.1.0', ['v0.0.1']), ('0.1.0', ['v0.1.0']), ('0.1.1', ['v0.1.0'])]:
            with self.subTest(version=version, tags=tags), self.assertRaises(SystemExit):
                release.inspect_production(None, DATA | {'version': version}, tags)

    def test_dry_run_tests_signature_without_writing(self):
        with patch.dict(release.os.environ, ENV, clear=True), \
             patch.object(release.subprocess, 'check_output', side_effect=[SHA, b'']), \
             patch.object(release, 'names', return_value=[]), \
             patch.object(release, 'site_digest', return_value=DATA['assets']), \
             patch.object(release, 'signed_snapshot', return_value=('{}', b'sig')) as sign, \
             patch.object(release, 'check_rules') as rules, \
             patch.object(release, 'snapshot_commit', return_value=TARGET) as snapshot, \
             patch.object(release, 'promote') as promote, \
             patch.object(release, 'api', return_value=[]) as api, \
             patch.object(release, 'publish') as publish:
            release.main()
            sign.assert_called_once()
            api.assert_called_once_with(REFS)
            rules.assert_called_once_with()
            snapshot.assert_called_once_with(None, DATA, '{}', b'sig')
            promote.assert_not_called()
            publish.assert_not_called()

    def test_recover_after_first_promotion_before_tagging(self):
        reads = {
            REFS: refs(TARGET),
            'rules/branches/production': RULES,
            f'git/commits/{TARGET}': dict(message=release.message(DATA), author={'name': 'github-actions[bot]'},
                                         parents=[{'sha': SHA}]),
            f'contents/release.json?ref={TARGET}': dict(content=base64.b64encode(json.dumps(DATA).encode()).decode()),
        }
        fix = dict(source='b' * 40, assets='e' * 64)
        for changes, existing, allowed in [
            (dict(fix, version='0.1.1'), None, True),
            (dict(fix, version='0.0.9'), None, False),
            ({'source': fix['source']}, None, False),
            ({'assets': fix['assets']}, None, False),
            ({}, None, True),
            ({}, 'tags', False),
            ({}, 'releases', False),
        ]:
            data = DATA | changes
            env = ENV | dict(GITHUB_SHA=data['source'], VERSION=data['version'])
            with self.subTest(changes=changes, existing=existing), \
                 patch.dict(release.os.environ, env, clear=True), \
                 patch.object(release.subprocess, 'check_output', side_effect=[data['source'], b'']), \
                 patch.object(release, 'api', side_effect=reads.__getitem__), \
                 patch.object(release, 'names', lambda endpoint, field: ['v0.1.0'] if endpoint == existing else []), \
                 patch.object(release, 'site_digest', return_value=data['assets']), \
                 patch.object(release, 'signed_snapshot', return_value=('{}', b'sig')) as sign, \
                 patch.object(release, 'snapshot_commit', return_value=TARGET), patch.object(release, 'promote') as promote, \
                 patch.object(release, 'publish') as publish:
                if allowed:
                    release.main()
                    self.assertEqual(sign.call_args.args[0], data)
                else:
                    with self.assertRaises(SystemExit):
                        release.main()
                promote.assert_not_called()
                publish.assert_not_called()

    def test_repeated_interruptions_before_any_tag(self):
        pending = DATA | {'version': '0.1.1'}
        commit = dict(message=release.message(pending), author={'name': 'github-actions[bot]'},
                      parents=[{'sha': 'b' * 40}, {'sha': SHA}])
        previous = dict(content=base64.b64encode(json.dumps(pending).encode()).decode())
        with patch.object(release, 'api', side_effect=[commit, previous] * 3):
            self.assertTrue(release.inspect_production(TARGET, pending, ['model-v1.0']))
            self.assertFalse(release.inspect_production(TARGET, pending | {'version': '0.1.2'}, []))
            with self.assertRaises(SystemExit):
                release.inspect_production(TARGET, pending | {'version': '0.1.2'}, ['v0.1.3'])

    def test_only_verified_production_history_resumes(self):
        commit = dict(message=release.message(DATA), author={'name': 'github-actions[bot]'},
                      parents=[{'sha': SHA}])
        previous = dict(content=base64.b64encode(json.dumps(DATA).encode()).decode())
        with patch.object(release, 'api', side_effect=[commit, previous]):
            self.assertTrue(release.inspect_production(TARGET, DATA))
        with patch.object(release, 'api', return_value={'parents': []}), self.assertRaises(SystemExit):
            release.inspect_production(TARGET, DATA)
        with patch.object(release, 'api', side_effect=[commit, previous]), self.assertRaises(SystemExit):
            release.inspect_production(TARGET, DATA | {'source': BASE})
        invalid = dict(content=base64.b64encode(json.dumps(DATA | {'assets': ''}).encode()).decode())
        with patch.object(release, 'api', side_effect=[commit, invalid]), self.assertRaisesRegex(SystemExit, 'manifest'):
            release.inspect_production(TARGET, DATA | {'version': '0.1.1'})

    def test_source_parent_matches_the_release_and_only_the_first_can_have_one_parent(self):
        for version, parents in [('0.1.0', [BASE]), ('0.1.0', [BASE, SHA]), ('0.1.1', [SHA]),
                                 ('0.1.1', [SHA, BASE])]:
            data = DATA | {'version': version}
            commit = dict(message=release.message(data), author={'name': 'github-actions[bot]'},
                          parents=[{'sha': p} for p in parents])
            previous = dict(content=base64.b64encode(json.dumps(data).encode()).decode())
            with self.subTest(version=version, parents=parents), \
                 patch.object(release, 'api', side_effect=[commit, previous]), \
                 self.assertRaisesRegex(SystemExit, 'history'):
                release.inspect_production(TARGET, data)

    def test_live_retry_reuses_untagged_snapshot_without_updating_production(self):
        commit = dict(message=release.message(DATA), author={'name': 'github-actions[bot]'}, parents=[{'sha': SHA}])
        previous = dict(content=base64.b64encode(json.dumps(DATA).encode()).decode())
        with patch.dict(release.os.environ, ENV | {'DRY_RUN': 'false'}, clear=True), \
             patch.object(release.subprocess, 'check_output', side_effect=[SHA, b'']), \
             patch.object(release, 'names', return_value=[]), \
             patch.object(release, 'site_digest', return_value=DATA['assets']), \
             patch.object(release, 'signed_snapshot', return_value=('{}', b'sig')), \
             patch.object(release, 'api', side_effect=[refs(TARGET), commit, previous, RULES]), \
             patch.object(release, 'snapshot_commit', return_value=TARGET), patch.object(release, 'promote') as promote, \
                 patch.object(release, 'publish') as publish:
            release.main()
            promote.assert_not_called()
            publish.assert_called_once_with(DATA, TARGET)

    def test_rules_must_cover_writes_and_rewrites(self):
        with patch.object(release, 'api', return_value=RULES) as api:
            release.check_rules()
            api.assert_called_once_with('rules/branches/production')
        for missing in RULES:
            with patch.object(release, 'api', return_value=[r for r in RULES if r != missing]), \
                 self.assertRaisesRegex(SystemExit, 'server-side'):
                release.check_rules()

    def test_sandboxed_commit_has_only_reviewed_paths_and_expected_parents(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def git(*args):
                return subprocess.check_output(['git', *args], cwd=root).decode().strip()

            git('init', '-q', '-b', 'main')
            paths = ['public/index.html', 'scripts/pages_build.py', 'scripts/release-key.pem',
                     'LICENSE', 'ATTRIBUTION.md', 'THIRD_PARTY_NOTICES.md']
            for name in paths + ['.github/workflows/release.yml', 'tests/other']:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('test')
            git('add', '.')
            git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'Source')
            sha = git('rev-parse', 'HEAD')
            first = release.snapshot_commit(None, DATA | {'source': sha}, '{}', b'sig', root)
            second = release.snapshot_commit(first, DATA | {'source': sha, 'version': '0.1.1'},
                                             'signed release', b'signature', root)
            self.assertEqual(git('show', '-s', '--format=%P', first), sha)
            self.assertEqual(git('show', '-s', '--format=%P', second), f'{first} {sha}')
            self.assertEqual(git('show', '-s', '--format=%an', second), 'github-actions[bot]')
            self.assertEqual(git('rev-parse', second + ':public'), git('rev-parse', sha + ':public'))
            self.assertEqual(git('show', second + ':release.sig'), 'signature')
            self.assertEqual(set(git('ls-tree', '-r', '--name-only', second).splitlines()),
                             set(paths + ['release.json', 'release.sig']))
            self.assertEqual(git('status', '--porcelain'), '')
            self.assertEqual(git('rev-parse', 'HEAD'), sha)
            self.assertEqual(git('branch', '--list', 'production'), '')

    def test_dry_run_rejects_deployment_identity(self):
        with patch.dict(release.os.environ, ENV | {'WALK_RELEASE_SSH_KEY': 'unexpected'}, clear=True), \
             self.assertRaisesRegex(SystemExit, 'must not have a deploy key'):
            release.main()

    def test_only_release_identity_advances_production(self):
        with patch.object(release, 'production', side_effect=[BASE, TARGET]), \
             patch.object(release.subprocess, 'run') as run:
            release.promote(BASE, TARGET, 'test-credential')
            cmd = run.call_args.args[0]
            self.assertEqual(cmd, ['git', '-c', 'push.followTags=false', 'push', release.SSH_REMOTE,
                                   TARGET + ':refs/heads/production'])
            env = run.call_args.kwargs['env']
            self.assertNotIn('GH_TOKEN', env)
            self.assertNotIn('test-credential', str(cmd))
            self.assertIn('StrictHostKeyChecking=yes', env['GIT_SSH_COMMAND'])
            self.assertFalse(Path(env['GIT_SSH_COMMAND'].split(' -i ')[1]).exists())

    def test_no_push_on_missing_key_or_changed_base(self):
        for key, remote in [('', BASE), ('test-credential', TARGET), ('test-credential', None)]:
            with patch.object(release, 'production', return_value=remote), \
                 patch.object(release.subprocess, 'run') as run, self.assertRaises(SystemExit):
                try:
                    release.promote(BASE, TARGET, key)
                finally:
                    run.assert_not_called()

    def test_live_failure_blocks_release(self):
        with patch.object(release, 'wait_live'), patch.object(release.subprocess, 'run') as run:
            run.side_effect = [None, SystemExit('browser failed')]
            with self.assertRaisesRegex(SystemExit, 'browser failed'):
                release.publish(DATA, TARGET)
            self.assertEqual(run.call_count, 2)

    def test_release_points_to_source_only_after_live_checks(self):
        with patch.object(release, 'wait_live') as live, patch.object(release.subprocess, 'run') as run, \
             patch.object(release, 'production', return_value=TARGET):
            release.publish(DATA, TARGET)
            live.assert_called_once_with(DATA, TARGET)
            cmd = run.call_args.args[0]
            self.assertEqual(cmd[:4], ['gh', 'release', 'create', 'v0.1.0'])
            self.assertEqual(cmd[cmd.index('--target') + 1], SHA)
