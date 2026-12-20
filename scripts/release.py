"""Run only inside the manually dispatched Release workflow on main."""
import base64
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

from scripts.pages_build import FIELDS, build, site_digest

ROOT = Path(__file__).resolve().parents[1]
REPO = 'sustech-campus/sustech-campus-walk'
HOST = 'https://sustech-campus.online/'
WORKFLOW = f'{REPO}/.github/workflows/release.yml@refs/heads/main'
FIRST_VERSION = '0.1.0'
PRODUCTION_REF = 'refs/heads/production'
SSH_REMOTE = f'git@github.com:{REPO}.git'
# GitHub's Ed25519 host key from https://api.github.com/meta
GITHUB_HOST = 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'



def require(condition, message):
    if not condition:
        raise SystemExit(message)


def context(env):
    require(env.get('GITHUB_ACTIONS') == 'true' and env.get('GITHUB_REPOSITORY') == REPO
            and env.get('GITHUB_EVENT_NAME') == 'workflow_dispatch'
            and env.get('GITHUB_REF') == 'refs/heads/main'
            and env.get('GITHUB_WORKFLOW_REF') == WORKFLOW,
            'Use Actions → Release on main. Local promotion is disabled.')
    version = env.get('VERSION', '').removeprefix('v')
    sha = env.get('GITHUB_SHA', '')
    require(re.fullmatch(FIELDS['version'], version), 'Use MAJOR.MINOR.PATCH, e.g. 0.1.0.')
    require(re.fullmatch(FIELDS['source'], sha), 'Expected a full source commit.')
    require(env.get('DRY_RUN') in ('true', 'false'), 'Missing release mode.')
    return version, sha, env['DRY_RUN'] == 'true'


def api(path, method='GET', payload=None):
    cmd = ['gh', 'api', '--method', method, f'repos/{REPO}/{path}']
    if payload is not None:
        cmd.extend(['--input', '-'])
    raw = subprocess.check_output(cmd, input=json.dumps(payload) if payload else None, text=True)
    return json.loads(raw)


def names(endpoint, field):
    return subprocess.check_output(['gh', 'api', '--paginate', f'repos/{REPO}/{endpoint}?per_page=100',
                                    '--jq', f'.[].{field}'], text=True).splitlines()


def check_version(version, tags, *, retry=False, initial=False):
    def numbers(v):
        return tuple(map(int, v.split('.')))
    previous = [numbers(t[1:]) for t in tags if re.fullmatch('v' + FIELDS['version'], t)]
    require(not (initial and previous), 'Production is missing despite an existing viewer tag or release.')
    if previous:
        require(numbers(version) > max(previous), 'Choose a version newer than production, tags and releases.')
    elif not retry:
        require(version == FIRST_VERSION, f'The first viewer release must be {FIRST_VERSION}.')


def production():
    # A successful empty list distinguishes a missing branch from an API or permission error.
    refs = api('git/matching-refs/heads/production')
    if refs == []:
        return None
    # The endpoint also returns prefix matches. Never mistake one for production.
    require(isinstance(refs, list), 'Invalid production reference response.')
    matches = [r for r in refs if r['ref'] == PRODUCTION_REF]
    require(len(matches) == 1, 'Expected an unambiguous production reference.')
    target = matches[0]['object']
    require(target['type'] == 'commit' and re.fullmatch(FIELDS['source'], target['sha']),
            'Invalid production commit reference.')
    return target['sha']


def inspect_production(base, data, tags=()):
    """Check published versions and the last snapshot, which may still be untagged."""
    if base is None:
        check_version(data['version'], tags, initial=True)
        return False
    commit = api(f'git/commits/{base}')
    require(len(commit['parents']) in (1, 2) and commit['author']['name'] == 'github-actions[bot]',
            'Unexpected production commit. Inspect the branch before releasing.')
    last = api('contents/release.json?ref=' + base)
    manifest = json.loads(base64.b64decode(last['content']))
    require(isinstance(manifest, dict) and manifest.keys() == FIELDS.keys() and
            all(isinstance(manifest[k], str) and re.fullmatch(pattern, manifest[k])
                for k, pattern in FIELDS.items()), 'Invalid production manifest.')
    parent_count = 1 if manifest['version'] == FIRST_VERSION else 2
    require(len(commit['parents']) == parent_count and commit['parents'][-1]['sha'] == manifest['source'] and
            commit['message'] == message(manifest), 'Unexpected production history.')
    # Once production advances, its version is reserved even if tagging fails.
    # Exact retries still have to pass the checks against tags and releases.
    retry = manifest == data
    if not retry:
        tags = [*tags, 'v' + manifest['version']]
    check_version(data['version'], tags, retry=retry)
    return retry


def message(data):
    return f"Release v{data['version']} from {data['source']}"


def signed_snapshot(data, private):
    """Build exactly the submitted public files in isolation, including the real Pages verifier."""
    require(private, 'Missing release signing key.')
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        shutil.copytree(ROOT / 'public', root / 'public', symlinks=True)
        (root / 'scripts').mkdir()
        for name in ['pages_build.py', 'release-key.pem']:
            shutil.copyfile(ROOT / 'scripts' / name, root / 'scripts' / name)
        raw = json.dumps(data, sort_keys=True) + '\n'
        (root / 'release.json').write_text(raw, encoding='utf-8')
        subprocess.run(['openssl', 'pkeyutl', '-sign', '-rawin', '-inkey', '/dev/stdin',
                        '-in', 'release.json', '-out', 'release.sig'], input=private.encode(),
                       cwd=root, check=True)
        build(root)
        return raw, (root / 'release.sig').read_bytes()


def check_rules():
    rules = api('rules/branches/production')
    active = {r['type'] for r in rules}
    require({'creation', 'update', 'non_fast_forward', 'deletion'} <= active,
            'Expected server-side production restrictions. Inspect the repository rulesets.')


def snapshot_commit(base, data, raw, signature, root=ROOT):
    """Build the release commit locally. No branch, tag or working index changes."""
    source = data['source']
    env = os.environ.copy()
    for role in ('AUTHOR', 'COMMITTER'):
        env[f'GIT_{role}_NAME'] = 'github-actions[bot]'
        env[f'GIT_{role}_EMAIL'] = '41898282+github-actions[bot]@users.noreply.github.com'
    env.pop('GH_TOKEN', None)

    def git(*args, content=None):
        return subprocess.check_output(['git', *args], input=content, cwd=root, env=env).decode().strip()

    def entry(name, oid, kind='blob'):
        mode = '040000' if kind == 'tree' else '100644'
        return f'{mode} {kind} {oid}\t{name}\n'

    def tree(entries):
        return git('mktree', content=''.join(entries).encode())

    scripts = tree(entry(name, git('rev-parse', f'{source}:scripts/{name}'))
                   for name in ('pages_build.py', 'release-key.pem'))
    entries = [entry('scripts', scripts, 'tree'),
               entry('public', git('rev-parse', source + ':public'), 'tree')]
    for name in ('ATTRIBUTION.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'):
        entries.append(entry(name, git('rev-parse', f'{source}:{name}')))
    for name, payload in [('release.json', raw.encode()), ('release.sig', signature)]:
        entries.append(entry(name, git('hash-object', '-w', '--stdin', content=payload)))
    parents = ['-p', base] if base else []
    return git('commit-tree', tree(entries), *parents, '-p', source, '-m', message(data))


def promote(base, target, key):
    """Only the main-only Release environment provides this single-repository credential."""
    require(key and re.fullmatch(FIELDS['source'], target), 'Missing release identity or invalid target.')
    require(production() == base, 'Production changed during the release.')
    with tempfile.TemporaryDirectory() as folder:
        identity = Path(folder) / 'identity'
        hosts = Path(folder) / 'known_hosts'
        identity.touch(mode=0o600)
        identity.write_text(key.rstrip() + '\n')
        hosts.write_text(GITHUB_HOST + '\n')
        ssh = shlex.join(['ssh', '-F', '/dev/null', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
                          '-o', 'StrictHostKeyChecking=yes', '-o', f'UserKnownHostsFile={hosts}',
                          '-i', str(identity)])
        env = dict(os.environ, GIT_SSH_COMMAND=ssh, GIT_TERMINAL_PROMPT='0')
        env.pop('GH_TOKEN', None)
        subprocess.run(['git', '-c', 'push.followTags=false', 'push', SSH_REMOTE,
                        f'{target}:{PRODUCTION_REF}'], env=env, cwd=ROOT, check=True)
    require(production() == target, 'Production did not reach the signed snapshot.')


def wait_live(data, target):
    request = urllib.request.Request(HOST + 'version.json?deployment=' + target,
                                     headers={'User-Agent': 'SUSTech-Campus-Walk-Release/1.0',
                                              'Cache-Control': 'no-cache'})
    for _ in range(60):
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                if json.loads(response.read(2048)) == data:
                    return
        except (ValueError, OSError):
            pass  # Pages can still serve the previous revision or the HTML fallback.
        time.sleep(10)
    raise SystemExit('Signed version not live. Inspect the Cloudflare Pages build before retrying.')


def publish(data, target):
    wait_live(data, target)
    subprocess.run([sys.executable, 'scripts/check-site.py', '--live'], check=True)
    subprocess.run([sys.executable, 'tests/browser_smoke.py', '--url', HOST], check=True)
    require(production() == target, 'Production changed during live verification.')
    tag = 'v' + data['version']
    subprocess.run(['gh', 'release', 'create', tag, '--repo', REPO, '--target', data['source'],
                    '--title', tag, '--generate-notes', '--notes',
                    f"[Explore the campus]({HOST})\n\nProduction commit `{target}`"], check=True)


def main():
    version, sha, dry = context(os.environ)
    deploy_key = os.environ.pop('WALK_RELEASE_SSH_KEY', '')
    require(not (dry and deploy_key), 'Check only must not have a deploy key.')
    private = os.environ.pop('PAGES_RELEASE_SIGNING_KEY', '')
    require(subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == sha,
            'Checkout does not match the selected main revision.')
    require(not subprocess.check_output(['git', 'status', '--porcelain']), 'Expected a clean checkout.')
    tags = names('tags', 'name') + names('releases', 'tag_name')
    data = dict(version=version, source=sha, assets=site_digest(ROOT / 'public'))
    base = production()
    retry = inspect_production(base, data, tags)
    check_rules()
    raw, signature = signed_snapshot(data, private)
    del private
    print(f'{message(data)} · production {base or "not yet created"} · assets {data["assets"]}', flush=True)
    target = base if retry else snapshot_commit(base, data, raw, signature)
    if dry:
        print('Protected branch rules checked. Local snapshot: ' + target)
        print('Dry run passed. No branch, deployment, tag or release was changed.')
        return
    if not retry:
        promote(base, target, deploy_key)
    del deploy_key
    print('Verifying production ' + target, flush=True)
    publish(data, target)


if __name__ == '__main__':
    main()
