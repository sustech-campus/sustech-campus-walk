"""Exercise the Release workflow without contacting GitHub or Cloudflare."""
import base64
import json
import unittest
from unittest.mock import patch, call

from scripts import release


SHA = 'a' * 40
BASE = 'b' * 40
TARGET = 'c' * 40
REFS = 'git/matching-refs/heads/production'
DATA = dict(version='0.1.0', source=SHA, assets='d' * 64)
ENV = dict(GITHUB_ACTIONS='true', GITHUB_REF='refs/heads/main', GITHUB_REPOSITORY=release.REPO,
           GITHUB_WORKFLOW_REF=release.WORKFLOW, GITHUB_EVENT_NAME='workflow_dispatch',
           VERSION='0.1.0', GITHUB_SHA=SHA, DRY_RUN='true')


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
             patch.object(release, 'api', return_value=[]) as api, \
             patch.object(release, 'publish') as publish:
            release.main()
            sign.assert_called_once()
            api.assert_called_once_with(REFS)
            publish.assert_not_called()

    def test_recover_after_first_promotion_before_tagging(self):
        reads = {
            REFS: refs(TARGET),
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
                 patch.object(release, 'promote') as promote, patch.object(release, 'publish') as publish:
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
             patch.object(release, 'api', side_effect=[refs(TARGET), commit, previous]), \
             patch.object(release, 'promote') as promote, patch.object(release, 'publish') as publish:
            release.main()
            promote.assert_not_called()
            publish.assert_called_once_with(DATA, TARGET)

    def test_create_or_fast_forward_only_if_production_is_unchanged(self):
        paths = ['public', 'scripts/pages_build.py', 'scripts/release-key.pem', 'LICENSE',
                 'ATTRIBUTION.md', 'THIRD_PARTY_NOTICES.md', '.github', 'tests']
        tree = dict(truncated=False, tree=[dict(path=p, type='tree', mode='040000', sha=SHA) for p in paths])
        for base, current in [(None, None), (None, TARGET), (BASE, BASE), (BASE, TARGET), (BASE, None)]:
            data = DATA if base is None else DATA | {'version': '0.1.1'}
            results = [tree, dict(sha=SHA), dict(sha=SHA), dict(sha=TARGET), refs(current), {}]
            with self.subTest(base=base, current=current), patch.object(release, 'api', side_effect=results) as api:
                if current != base:
                    with self.assertRaisesRegex(SystemExit, 'Production changed'):
                        release.promote(base, data, '{}', b'sig')
                    self.assertEqual(api.call_args, call(REFS))
                else:
                    self.assertEqual(release.promote(base, data, '{}', b'sig'), TARGET)
                    if base is None:
                        self.assertEqual(api.call_args, call('git/refs', 'POST',
                                                             {'ref': 'refs/heads/production', 'sha': TARGET}))
                    else:
                        self.assertEqual(api.call_args, call('git/refs/heads/production', 'PATCH',
                                                             {'sha': TARGET, 'force': False}))
                entries = api.call_args_list[2].args[2]['tree']
                self.assertEqual({e['path'] for e in entries}, set(paths[:-2] + ['release.json', 'release.sig']))
                self.assertEqual(api.call_args_list[3].args[2]['parents'], [SHA] if base is None else [BASE, SHA])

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
