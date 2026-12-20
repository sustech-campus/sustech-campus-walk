"""Verify the pinned static release and expose its manifest to the deployed viewer."""
import hashlib
import json
from pathlib import Path
import re
import subprocess

NUMBER = r'(?:0|[1-9][0-9]*)'
FIELDS = {'version': rf'{NUMBER}\.{NUMBER}\.{NUMBER}', 'source': '[0-9a-f]{40}', 'assets': '[0-9a-f]{64}'}
RUNTIME_PATHS = ('functions', '_worker.js', '_routes.json', 'wrangler.toml', 'wrangler.json',
                 'wrangler.jsonc', 'public/_worker.js', 'public/_routes.json')


def site_digest(public: Path) -> str:
    """Hash sorted UTF-8 paths and content digests without depending on file metadata."""
    if public.is_symlink() or not public.is_dir():
        raise ValueError('Expected a local public directory')
    files = []
    pending = [public]
    while pending:
        for path in pending.pop().iterdir():
            name = path.relative_to(public).as_posix()
            if path.is_symlink() or name == 'version.json':
                raise ValueError(f'Forbidden site entry: {name}')
            if path.is_dir():
                pending.append(path)
            elif path.is_file():
                files.append((name, path))
            else:
                raise ValueError(f'Not a regular file: {name}')

    # A length-prefixed path and a fixed-size digest form an unambiguous record.
    digest = hashlib.sha256()
    for name, path in sorted(files):
        key = name.encode('utf-8')
        digest.update(len(key).to_bytes(8, 'big'))
        digest.update(key)
        content = hashlib.sha256()
        with path.open('rb') as stream:
            while block := stream.read(1024 * 1024):
                content.update(block)
        digest.update(content.digest())
    return digest.hexdigest()


def unique_fields(pairs):
    result = dict(pairs)
    if len(pairs) != len(result):
        raise ValueError('Duplicate release field')
    return result


def verified_manifest(root: Path) -> bytes:
    # The Pages build command pins this script and its Ed25519 public key.
    for directory in (root, root / 'scripts', root / 'public'):
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError(f'Invalid build directory: {directory}')
    for name in RUNTIME_PATHS:
        path = root / name
        if path.is_symlink() or path.exists():
            raise ValueError(f'Unexpected Pages runtime path: {name}')
    for name in ('scripts/pages_build.py', 'scripts/release-key.pem', 'release.json', 'release.sig'):
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Missing or invalid {name}')
    if (root / 'release.sig').stat().st_size != 64:
        raise ValueError('Expected a 64-byte Ed25519 signature')
    result = subprocess.run(
        ['openssl', 'pkeyutl', '-verify', '-pubin', '-inkey', 'scripts/release-key.pem',
         '-rawin', '-in', 'release.json', '-sigfile', 'release.sig'],
        cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
    )
    if result.returncode:
        raise ValueError('Release signature verification failed')
    return (root / 'release.json').read_bytes()


def build(root: Path):
    raw = verified_manifest(root)
    data = json.loads(raw.decode('utf-8'), object_pairs_hook=unique_fields)
    if not isinstance(data, dict) or data.keys() != FIELDS.keys():
        raise ValueError('Expected exactly version, source and assets')
    for key, pattern in FIELDS.items():
        if not isinstance(data[key], str) or not re.fullmatch(pattern, data[key]):
            raise ValueError(f'Invalid release field: {key}')

    public = root / 'public'
    if not (public / 'index.html').is_file():
        raise ValueError('Missing public/index.html')
    if site_digest(public) != data['assets']:
        raise ValueError('Site contents differ from the pinned release')
    with (public / 'version.json').open('xb') as output:
        output.write(raw)


if __name__ == '__main__':
    try:
        build(Path.cwd())
    except (ValueError, OSError) as error:
        raise SystemExit(f'Pages build failed: {error}') from error
