"""Validate local documentation links and the two-column screenshot gallery."""
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.gallery = []
        self.column = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'td':
            self.column = attrs.get('width')
        if tag == 'img' and attrs.get('src', '').startswith(('media/night-', 'media/banyan-')):
            self.gallery.append((attrs['src'], self.column, attrs.get('width')))
        for key in ('src', 'href'):
            if key in attrs:
                self.links.append(attrs[key])

    def handle_endtag(self, tag):
        if tag == 'td':
            self.column = None


def check(path, lang):
    text = path.read_text(encoding='utf-8')
    parser = Links()
    parser.feed(text)
    expected = [(f'media/{view}-{lang}.jpg', '50%', '100%') for view in ('banyan', 'night')]
    if parser.gallery != expected:
        raise SystemExit(f'{path.name}: expected equal gallery columns in {lang}')
    if text.count(f'https://sustech-campus.online/?lang={lang}') != 2:
        raise SystemExit(f'{path.name}: check the live demo and panorama links')
    for link in parser.links + re.findall(r'\]\(([^)]+)\)', text):
        url = urlsplit(link)
        if not url.scheme and url.path and not (ROOT / url.path).exists():
            raise SystemExit(f'{path.name}: broken path {link}')
    print(f'{path.name}: local links and gallery passed')


if __name__ == '__main__':
    check(ROOT / 'README.md', 'en')
    check(ROOT / 'README.zh-CN.md', 'zh')
