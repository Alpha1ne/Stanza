# Stanza tests

Everything here runs from the repo root, with no build step.

| Command | What it checks |
|---|---|
| `node tests/tester_test.js` | Runs Stanza's checker over every file every generator can make (about 450 variants) and confirms it catches known mistakes. |
| `node tests/dump_outputs.js DIR` | Writes every generated file to `DIR` so real linters (kubeconform, shellcheck, hadolint, actionlint) can read them. |
| `python3 tests/site_test.py` | Opens every generator and reference page in a browser at desktop and phone width. No errors, no sideways scroll, the `?` buttons open, the search palette lists every page. |
| `python3 tests/pwa_test.py` | Serves the site with the real security headers and checks the manifest, the service worker, offline use, the study-notes download and Explain my config. |
| `bash tests/check_monitoring.sh DIR [BIN]` | Runs promtool, amtool and `docker compose config` over the dumped monitoring files. |
| `python3 tests/a11y.py` | Runs axe-core on every page in dark and light themes. Needs `npm install` first. |
| `python3 tests/jk_test.py` | Jenkins-specific checks. |

You need Node 22, Python 3 with `pip install playwright` and `playwright install chromium`.
New tools and reference pages are picked up automatically from `tools.js`.
`.github/workflows/test.yml` runs all of this on every push.
