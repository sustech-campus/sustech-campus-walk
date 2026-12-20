"""Run only inside the manually dispatched Release workflow on main."""
import base64
import json
import os
from pathlib import Path
import re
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


def promote(base, data, raw, signature):
    """Reuse the tested Git objects. Never copy workflow files to the production tree."""
    sha = data['source']
    paths = {'public', 'scripts/pages_build.py', 'scripts/release-key.pem',
             'LICENSE', 'ATTRIBUTION.md', 'THIRD_PARTY_NOTICES.md'}
    source = api(f'git/trees/{sha}?recursive=1')
    entries = [{k: item[k] for k in ('path', 'mode', 'type', 'sha')}
               for item in source['tree'] if item['path'] in paths]
    require(not source['truncated'] and {e['path'] for e in entries} == paths,
            'Missing files in the selected revision.')
    blob = api('git/blobs', 'POST', {'content': base64.b64encode(signature).decode(), 'encoding': 'base64'})
    entries.extend([dict(path='release.json', mode='100644', type='blob', content=raw),
                    dict(path='release.sig', mode='100644', type='blob', sha=blob['sha'])])
    tree = api('git/trees', 'POST', {'tree': entries})
    commit = api('git/commits', 'POST', {
        'tree': tree['sha'], 'parents': [sha] if base is None else [base, sha], 'message': message(data),
        'author': {'name': 'github-actions[bot]', 'email': '41898282+github-actions[bot]@users.noreply.github.com'},
    })
    require(production() == base, 'Production changed during the release.')
    if base is None:
        # Creation fails if someone else claimed the branch after the last check.
        api('git/refs', 'POST', {'ref': PRODUCTION_REF, 'sha': commit['sha']})
    else:
        api('git/refs/heads/production', 'PATCH', {'sha': commit['sha'], 'force': False})
    return commit['sha']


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
    private = os.environ.pop('PAGES_RELEASE_SIGNING_KEY', '')
    require(subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == sha,
            'Checkout does not match the selected main revision.')
    require(not subprocess.check_output(['git', 'status', '--porcelain']), 'Expected a clean checkout.')
    tags = names('tags', 'name') + names('releases', 'tag_name')
    data = dict(version=version, source=sha, assets=site_digest(ROOT / 'public'))
    base = production()
    retry = inspect_production(base, data, tags)
    raw, signature = signed_snapshot(data, private)
    del private
    print(f'{message(data)} · production {base or "not yet created"} · assets {data["assets"]}', flush=True)
    if dry:
        print('Dry run passed. No branch, deployment, tag or release was changed.')
        return
    target = base if retry else promote(base, data, raw, signature)
    print('Verifying production ' + target, flush=True)
    publish(data, target)


if __name__ == '__main__':
    main()
