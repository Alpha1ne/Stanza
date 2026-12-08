"""Offline, installable and learning-feature checks.

Serves the site on localhost with the same security headers as vercel.json,
so a Content-Security-Policy mistake shows up here and not on the live site.
"""
import json, sys, threading, http.server, socketserver, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
HEADERS = {h['key']: h['value'] for h in json.load(open(ROOT / 'vercel.json'))['headers'][0]['headers']}

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(ROOT), **k)
    def end_headers(self):
        for k, v in HEADERS.items(): self.send_header(k, v)
        super().end_headers()
    def log_message(self, *a): pass
    def guess_type(self, path):
        if str(path).endswith('.webmanifest'): return 'application/manifest+json'
        return super().guess_type(path)

socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://localhost:{srv.server_address[1]}/'

fails = []
def check(name, ok, extra=''):
    if not ok: fails.append(name); print('FAIL', name, extra)
    else: print('ok  ', name)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '#/monitoring/prometheus'); pg.wait_for_selector('.row')

    # manifest
    mf = json.loads(pg.evaluate("fetch('manifest.webmanifest').then(r => r.text())"))
    check('manifest has name and icons', mf['name'] == 'Stanza' and len(mf['icons']) >= 2)
    for i in mf['icons']:
        check('manifest icon exists ' + i['src'], (ROOT / i['src']).exists())

    # service worker installs and saves the app
    pg.evaluate("navigator.serviceWorker.ready")
    pg.wait_for_timeout(1500)
    n = pg.evaluate("caches.open('stanza-v1').then(c => c.keys()).then(k => k.length)")
    check('service worker saved the app files', n > 40, str(n))
    saved = pg.evaluate("caches.open('stanza-v1').then(c => c.keys()).then(k => k.map(r => new URL(r.url).pathname))")
    for want in ['/index.html', '/app.js', '/style.css', '/monitoring.js', '/study.js', '/explain.js', '/brand/tools/monitoring.svg']:
        check('saved ' + want, want in saved)
    pg.reload(); pg.wait_for_timeout(800)

    # offline
    ctx.set_offline(True)
    pg.goto(BASE + '#/helm/chart'); pg.wait_for_selector('.row', timeout=8000)
    check('offline: a tool page works', pg.locator('.row').count() > 3)
    pg.goto(BASE + '#/monitoring/promql'); pg.wait_for_timeout(500)
    check('offline: a reference page works', 'PromQL' in pg.inner_text('body'))
    ctx.set_offline(False)

    # study notes download
    pg.goto(BASE + '#/monitoring/alerts'); pg.wait_for_selector('.row')
    with pg.expect_download() as d:
        pg.click('#study')
    path = d.value.path(); md = open(path, encoding='utf-8').read()
    check('study notes filename', d.value.suggested_filename == 'monitoring-alerts-study-notes.md', d.value.suggested_filename)
    check('study notes has files, commands and questions', all(x in md for x in ['## 3. The files, line by line', '| Command | What it does |', '## 5. Test yourself', 'alert: TargetDown']))
    check('study notes has no raw secret words filled in', 'hunter2' not in md)

    # explain my config
    pg.goto(BASE + '#/check'); pg.wait_for_selector('#check-text')
    pg.fill('#check-text', 'services:\n  web:\n    image: nginx:1.27\n    restart: unless-stopped\n    mystery: 1\n')
    pg.click('#check-explain'); pg.wait_for_selector('#check-explained:not([hidden])')
    t = pg.inner_text('#check-explained')
    check('explain shows a count', 'Explained 4 of 5 lines' in t, t[:80])
    check('explain shows a note', 'Start again after a reboot' in t)
    pg.click('button:has-text("Clear")')
    check('explain clears', pg.locator('#check-explained').is_hidden())

    check('no console errors (CSP clean)', not errs, errs[:3])
    b.close()
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED')
sys.exit(1 if fails else 0)
