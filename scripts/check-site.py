"""Check local campus indexes and optionally compare sample files with production."""
import argparse
import gzip
import hashlib
import json
import re
import zlib
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1] / 'public'
HOST = 'https://sustech-campus.online/'
USER_AGENT = 'SUSTech-Campus-Walk-Release-Check/1.0 (+https://github.com/sustech-campus)'
SHARE_IMAGES = ('share/campus-v1.jpg', 'share/flight-v1.jpg')


def require(path):
    if Path(path).is_absolute() or '..' in Path(path).parts:
        raise SystemExit(f'Invalid asset path: {path}')
    file = ROOT / path
    if not file.resolve().is_relative_to(ROOT) or not file.is_file() or not file.stat().st_size:
        raise SystemExit(f'Missing, empty or non-local file: {path}')
    return file


def read_json(path):
    return json.loads(require(path).read_text(encoding='utf-8'))


def check_public():
    # Pages publishes this entire tree, including files that are never requested.
    allowed = {'index.html', 'icon.svg', 'vendor/three.js', 'vendor/three-LICENSE.txt', *SHARE_IMAGES}
    for file in ROOT.rglob('*'):
        if file.is_symlink() or file.name.startswith('.'):
            raise SystemExit(f'Hidden path or symlink in public: {file}')
        if file.is_dir():
            continue
        path = file.relative_to(ROOT).as_posix()
        if path not in allowed and not re.fullmatch(
            r'js/[\w-]+\.js|css/[\w-]+\.css|assets/[\w/-]+\.(bin|geo|json|webp|png|txt)', path
        ):
            raise SystemExit(f'Unexpected public file: {path}')
        if path == 'assets/map.geo' or not file.stat().st_size:
            raise SystemExit(f'Offline geometry or empty public file: {path}')
        if file.suffix in ('.geo', '.bin'):
            check_compressed(file)


def check_compressed(file):
    # Read through the CRC without keeping the full inflated campus in memory.
    try:
        with gzip.open(file, 'rb') as stream:
            header = stream.read(8)
            length = len(header)
            while block := stream.read(1024 * 1024):
                length += len(block)
    except (OSError, EOFError, zlib.error) as error:
        raise SystemExit(f'Invalid gzip stream: {file}: {error}') from error
    if (
        not length
        or (file.suffix == '.geo' and header != b'SCG1glTF')
        or (file.parent.name == 'tiles' and not header.startswith(b'SCT3'))
        or (file.parent.name == 'ground' and not header.startswith(b'GR02'))
        or (file.parent.name == 'lawn' and length != 5 * 384 * 384)
    ):
        raise SystemExit(f'Unexpected decoded format or size: {file}')


def check_mesh(folder, suffix, data):
    if data['version'] != (1 if folder == 'regions' else 3):
        raise SystemExit(f'Unsupported index version: {folder}')
    for row in data['tiles']:
        if len(row) != 11 or not isinstance(row[0], str) or not re.fullmatch('[0-9a-f]{16}', row[0]):
            raise SystemExit(f'Invalid mesh entry in {folder}: {row}')
        key = row[0]
        file = require(f'assets/{folder}/{key}.{suffix}')
        if file.stat().st_size != row[-1] or hashlib.sha256(file.read_bytes()).hexdigest()[:16] != key:
            raise SystemExit(f'Index size or content hash mismatch: {file}')
    return [row[0] for row in data['tiles']]


def check_catalog(folder, suffix, ids):
    if not ids or len(set(ids)) != len(ids):
        raise SystemExit(f'Empty index or duplicate ID in {folder}')
    expected = set(ids)
    if folder == 'regions':
        expected.add('shell')
    actual = {f.stem for f in (ROOT / 'assets' / folder).glob(f'*.{suffix}')}
    if expected != actual:
        raise SystemExit(f'{folder}: missing {sorted(expected - actual)}, unindexed {sorted(actual - expected)}')


def check_indexes():
    check_public()
    sample = ['index.html', 'icon.svg', *SHARE_IMAGES, 'css/style.css', 'css/glass.css', 'js/entry.js', 'js/app.js',
              'js/drone.js', 'js/decode-worker.js', 'vendor/three.js', 'assets/preview.geo',
              'assets/regions/shell.geo', 'assets/lighting.json', 'assets/surface.bin', 'assets/views.json']
    require('vendor/three-LICENSE.txt')
    views = read_json('assets/views.json')
    check_catalog('thumbs', 'webp', [v['id'] for v in views])
    print(len(views), 'viewpoints')
    for folder, suffix in [('regions', 'geo'), ('tiles', 'bin'), ('lawn', 'bin'), ('trees/ground', 'bin')]:
        base = f'assets/{folder}/'
        if folder == 'trees/ground':
            index = base + 'index.txt'
            ids = require(index).read_text(encoding='utf-8').split()
        else:
            index = base + 'index.json'
            data = read_json(index)
            ids = data['zones'] if folder == 'lawn' else check_mesh(folder, suffix, data)
        check_catalog(folder, suffix, ids)
        sample.extend([index, f'{base}{ids[0]}.{suffix}'])
        print(len(ids), folder, 'entries')
    for path in sample:
        require(path)
    return sample


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true', help='Compare a sample with public Pages files')
    args = parser.parse_args()
    sample = check_indexes()
    if args.live:
        for path in sample:
            url = HOST if path == 'index.html' else HOST + path
            # An omitted Accept header lets Cloudflare inject analytics into HTML.
            # Request the static representation and compare every byte unchanged.
            request = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': '*/*'})
            try:
                with urlopen(request, timeout=60) as reply:
                    if reply.read() != require(path).read_bytes():
                        raise SystemExit(f'Production differs from local file: {path}')
            except (URLError, TimeoutError) as error:
                raise SystemExit(f'Could not verify {url}: {error}') from error
        print(len(sample), 'production files match')


if __name__ == '__main__':
    main()
