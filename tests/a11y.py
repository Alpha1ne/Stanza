"""Runs the axe accessibility checker on every page, in dark and light themes.

Needs axe-core:  npm install   (from the repo root).  Run:  python3 tests/a11y.py
"""
import json, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / 'index.html').as_uri()
AXE = ROOT / 'node_modules' / 'axe-core' / 'axe.min.js'
if not AXE.exists():
    sys.exit('axe-core is missing. Run "npm install" in the repo root first.')
routes = json.loads(subprocess.check_output(['node', '-e', """
const {SUITES}=require('./tools.js');
console.log(JSON.stringify(SUITES.flatMap(s=>[...s.tools.map(t=>`#/${s.id}/${t.id}`),...(s.references||[]).map(r=>`#/${s.id}/${r.id}`)])))
"""], cwd=ROOT))
RULES = "{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}"
total = 0
with sync_playwright() as p:
    b = p.chromium.launch()
    for scheme in ('dark', 'light'):
        pg = b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme=scheme).new_page()
        for route in routes:
            pg.goto(URL + route); pg.reload(); pg.wait_for_timeout(1300)   # let the reveal animation finish
            pg.add_script_tag(path=str(AXE))
            v = pg.evaluate(f'axe.run(document, {RULES})')['violations']
            total += len(v)
            for x in v:
                print(f'{scheme:5} {route:28} {x["id"]} ({x["impact"]}): {x["help"]} [{len(x["nodes"])} nodes]')
        pg.goto(URL + '#/ansible/role'); pg.keyboard.press('Control+k'); pg.wait_for_timeout(300)
        pg.add_script_tag(path=str(AXE))
        v = pg.evaluate(f"axe.run(document.querySelector('#palette'), {RULES})")['violations']
        total += len(v)
        for x in v: print(f'{scheme:5} palette {x["id"]}: {x["help"]}')
    b.close()
print(f'{len(routes)} pages x 2 themes, violations: {total}')
sys.exit(1 if total else 0)
