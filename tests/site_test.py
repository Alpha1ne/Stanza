"""Opens every page of Stanza in a real browser and checks it works.

Pages come from tools.js itself, so a new tool or reference page is tested
the moment it is added. Run:  python3 tests/site_test.py
"""
import json, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / 'index.html').as_uri()
suites = json.loads(subprocess.check_output(['node', '-e', """
const {SUITES}=require('./tools.js');
console.log(JSON.stringify(SUITES.map(s=>({id:s.id,tools:(s.tools||[]).map(t=>t.id),refs:(s.references||[]).map(r=>r.id||r)}))))
"""], cwd=ROOT))
fails = []
def check(name, ok, extra=''):
    if not ok:
        fails.append(name); print('FAIL ' + name + (f'  [{extra}]' if extra else ''))

with sync_playwright() as p:
    b = p.chromium.launch()
    for width in (1440, 375):
        pg = b.new_context(viewport={'width': width, 'height': 900}).new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        n = 0
        for s in suites:
            for t in s['tools']:
                pg.goto(URL + f"#/{s['id']}/{t}"); pg.wait_for_timeout(150)
                tag = f"[{width}px {s['id']}/{t}]"
                needs = 'Fix the field' in pg.locator('#sheet').inner_text()   # a form that needs an answer first
                check(tag + ' generator shows lines', needs or pg.locator('#sheet .row').count() >= 1)
                check(tag + ' copy button works', needs or pg.locator('#copy').is_enabled())
                check(tag + ' no sideways scroll', pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'))
                n += 1
            for r in s['refs']:
                pg.goto(URL + f"#/{s['id']}/{r}"); pg.wait_for_timeout(150)
                tag = f"[{width}px {s['id']}/{r}]"
                page = pg.locator(f"#ref-{s['id']}-{r}")
                cards = page.locator('.cmd').count()
                check(tag + ' reference page shows cards', page.is_visible() and cards >= 3, cards)
                check(tag + ' every card has a ? button', page.locator('.qbtn').count() == cards)
                q = page.locator('.qbtn').first; q.click()
                check(tag + ' ? opens an explanation', q.get_attribute('aria-expanded') == 'true' and page.locator('.cmd-panel:visible table').count() >= 1)
                check(tag + ' no sideways scroll', pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'))
                n += 1
        if width == 1440:
            pg.goto(URL); pg.keyboard.press('Control+k'); pg.wait_for_timeout(300)
            total = sum(len(s['tools']) + len(s['refs']) for s in suites)
            got = pg.locator('li[id^="pal-"]').count()
            check('search palette lists every page', got == total, f'{got} vs {total}')
        check(f'[{width}px] no console errors', not errs, errs[:3])
        print(f'{width}px: {n} pages opened')

    # ---- the Check my file page detects each kind from its text alone
    SAMPLES = {
        'Kubernetes manifest': 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  A: "1"\n',
        'Helm Chart.yaml': 'apiVersion: v2\nname: c\nversion: 0.1.0\n',
        'Helm template': 'apiVersion: v1\nkind: Service\nmetadata:\n  name: {{ .Release.Name }}\n',
        'Kustomize': 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n  - a.yaml\n',
        'Argo CD': 'apiVersion: argoproj.io/v1alpha1\nkind: Application\nmetadata:\n  name: a\n',
        'Dockerfile': 'FROM alpine:3.22\nCMD ["sh"]\n',
        'Prometheus (prometheus.yml)': 'scrape_configs:\n  - job_name: a\n    static_configs:\n      - targets: [a:1]\n',
        'Prometheus alert rules (rules/alerts.yml)': 'groups:\n  - name: g\n    rules:\n      - alert: A\n        expr: up == 0\n',
        'Alertmanager (alertmanager.yml)': 'route:\n  receiver: t\nreceivers:\n  - name: t\n',
        'Grafana dashboard (.json)': '{"title": "x", "uid": "u", "panels": []}',
    }
    pg = b.new_context(viewport={'width': 1440, 'height': 900}).new_page()
    for want, text in SAMPLES.items():
        pg.goto(URL + '#/check'); pg.wait_for_timeout(200)
        pg.locator('textarea').first.fill(text)
        pg.locator('button:has-text("Check")').first.click(); pg.wait_for_timeout(300)
        check(f'check page detects {want}', f'Detected: {want}' in pg.inner_text('body'))
    b.close()
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED')
sys.exit(1 if fails else 0)
