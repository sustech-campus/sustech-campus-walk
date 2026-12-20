"""Exercise the real WebGL viewer on Chromium with a desktop and a touch viewport."""
import argparse
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1] / 'public'


class Assets(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def serve(url):
    if url:
        yield url.rstrip('/')
        return
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Assets, directory=SITE)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def fly(page, touch):
    moving = "() => Number(document.querySelector('#velocity').textContent) > 0"
    if touch:
        # Send a real, held touch so the joystick sees pointer capture across frames.
        session = page.context.new_cdp_session(page)
        rect = page.locator('#rightStick').bounding_box()
        point = {'x': rect['x'] + rect['width'] / 2, 'y': rect['y'] + rect['height'] / 2}
        for kind in ['touchStart', 'touchMove']:
            session.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [point]})
            point['y'] -= rect['height'] * 0.35
        page.wait_for_function(moving)
        session.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        session.detach()
    else:
        page.keyboard.down('w')
        page.wait_for_function(moving)
        page.keyboard.up('w')
    page.wait_for_function("() => document.querySelector('#velocity').textContent === '0.0'")
    assert not page.locator('#slides [aria-current=true]').count()


def check_captions(page):
    cards = page.locator('#slides [data-place]')
    widths = cards.evaluate_all('cards => cards.map(c => c.getBoundingClientRect().width)')
    assert len(widths) == 40 and max(widths) - min(widths) < 0.5, widths
    long_name = '#slides [data-place=hospital] bdi'
    label = page.locator(long_name)
    label.scroll_into_view_if_needed()
    assert label.evaluate("""el => !el.getAnimations().length &&
        el.closest('button').getAttribute('aria-label') === el.textContent""")
    page.emulate_media(reduced_motion='no-preference')
    page.wait_for_function("""selector => {
        const text = document.querySelector(selector);
        return text.getAnimations().length && text.getBoundingClientRect().left <
          text.parentElement.getBoundingClientRect().left - 1;
    }""", arg=long_name)
    first = cards.first
    first.scroll_into_view_if_needed()
    page.wait_for_function("s => !document.querySelector(s).getAnimations().length", arg=long_name)
    assert first.locator('bdi').evaluate("""el => !el.getAnimations().length &&
        el.scrollWidth <= el.parentElement.clientWidth && getComputedStyle(el).textAlign === 'center'""")
    page.emulate_media(reduced_motion='reduce')


def check_previews(browser, base):
    # Link scrapers must see metadata and usable images without starting WebGL.
    page = browser.new_page(java_script_enabled=False, viewport={'width': 360, 'height': 640})
    try:
        page.goto(base + '/?lang=en&time=night#sky')
        origin = 'https://sustech-campus.online/'

        def meta(key):
            return page.locator(f'head meta:is([property="{key}"],[name="{key}"],[itemprop="{key}"])').get_attribute('content')

        assert page.locator('link[rel=canonical]').get_attribute('href') == meta('og:url') == origin
        assert meta('og:type') == 'website'
        assert meta('twitter:card') == 'summary_large_image'
        assert meta('og:title') == meta('twitter:title') == '南科大校园漫游'
        for prefix in ('og', 'twitter'):
            assert meta(prefix + ':description') and meta(prefix + ':image:alt')
        wide, square = meta('og:image'), meta('image')
        assert wide == meta('twitter:image') and square == page.locator('link[rel=image_src]').get_attribute('href')
        assert (meta('og:image:width'), meta('og:image:height')) == ('1200', '630')
        fallback = page.locator('noscript img')
        assert fallback.is_visible() and fallback.get_attribute('src') == './' + square.removeprefix(origin)
        for url, size in [(wide, [1200, 630]), (square, [512, 512])]:
            assert url.startswith(origin + 'share/')
            response = page.goto(base + '/' + url.removeprefix(origin))
            assert response.status == 200 and response.headers['content-type'].startswith('image/jpeg')
            assert page.locator('img').evaluate('img => [img.naturalWidth, img.naturalHeight]') == size
        print('Static sharing metadata and both JPEG previews passed', flush=True)
    finally:
        page.close()


def check(browser, base, touch):
    size = (390, 844) if touch else (1120, 720)
    page = browser.new_page(
        viewport={'width': size[0], 'height': size[1]},
        is_mobile=touch, has_touch=touch, reduced_motion='reduce',
    )
    page.set_default_timeout(75_000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('response', lambda r: errors.append(f'{r.status} {r.url}') if r.status >= 400 else None)

    def press(selector):
        control = page.locator(selector)
        if touch:
            control.tap()
        else:
            control.click()

    # Observe actual dialog state even if the initial module download is slow.
    # Capture the share payload without writing a clipboard or opening an OS dialog.
    page.add_init_script("""
        window.shares = [];
        Object.defineProperty(navigator, 'share', {value: async data => { window.shares.push(data) }});
        new MutationObserver(() => {
          if (!document.querySelector('#entry[open]')) return;
          window.openedAt ??= performance.now();
          if (document.querySelector('#entry-accept:enabled'))
            window.enabledAt ??= performance.now();
        }).observe(document, {subtree: true, attributes: true, attributeFilter: ['open', 'disabled']});
    """)
    try:
        page.goto(f'{base}/?lang=zh&time=afternoon#sky', wait_until='domcontentloaded')
        page.locator('#entry[open]').wait_for()
        assert page.locator('#world').evaluate('el => el.inert')
        assert page.title() == '南科大校园漫游'
        press('#entry-language')
        assert page.title() == 'SUSTech Campus Walk'
        press('#entry-accept')
        elapsed = page.evaluate('window.enabledAt - window.openedAt')
        assert elapsed >= 9_990, f'Entry enabled after {elapsed} ms'
        assert not page.locator('#world').evaluate('el => el.inert')
        page.wait_for_function("() => performance.getEntriesByName('campus-first-frame').length > 0")
        check_captions(page)
        for folded in [True, False]:
            press('#fold')
            assert page.locator('#slides').is_hidden() == folded
            centers = page.locator('#fold, #instruments').evaluate_all(
                'els => els.map(e => e.getBoundingClientRect().y + e.offsetHeight / 2)')
            assert abs(centers[0] - centers[1]) < 1, centers

        fly(page, touch)
        press('#daylight')
        press('#share')
        payload = page.evaluate('window.shares.pop()')
        assert payload['title'] == '南科大校园漫游'
        shared = urlsplit(payload['url'])
        assert parse_qs(shared.query) == {'lang': ['en'], 'time': ['night']}
        pose = shared.fragment.split(',')
        assert pose[0] == 'fly' and len(pose) == 8 and float(pose[6]) == 4
        press('#slides [data-place=main-gate]')
        assert page.locator('#slides [aria-current=true]').get_attribute('data-place') == 'main-gate'
        press('#language')
        press('#share')
        assert page.evaluate('window.shares.pop().title') == '南科大校园漫游'
        page.wait_for_function(r"""() => performance.getEntriesByName('campus-full').length &&
          performance.getEntriesByType('resource').some(r =>
            /\/regions\/[a-f\d]+\.geo/.test(r.name) && r.decodedBodySize > 0)""")
        # Returning from Chinese to the English link loads a fresh page, including consent.
        page.goto(shared.geturl(), wait_until='domcontentloaded')
        press('#entry-accept')
        page.wait_for_function("() => performance.getEntriesByName('campus-first-frame').length > 0")
        assert not page.locator('#slides [aria-current=true]').count()
        press('#share')
        assert page.evaluate('window.shares.pop()') == payload
        assert not errors, errors
        print(f'{size} passed · entry {elapsed:.0f} ms · flight, streaming and shared pose', flush=True)
    finally:
        if errors:
            print(errors[:5])
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', help='Check a deployed site root instead of serving public/ locally')
    parser.add_argument('--executable', help='Override the Playwright Chromium executable')
    args = parser.parse_args()
    with serve(args.url) as base, sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.executable, args=['--enable-unsafe-swiftshader'],
        )
        check_previews(browser, base)
        for touch in [False, True]:
            check(browser, base, touch)
        browser.close()
