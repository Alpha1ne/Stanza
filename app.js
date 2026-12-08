'use strict';

/*
  app.js — the page logic.
  Reads the tool definitions from tools.js, draws the explorer and the form,
  and redraws the file every time an answer changes. It never uses innerHTML,
  so whatever a person types can only ever be shown as plain text.
*/

(() => {
  const $ = (sel) => document.querySelector(sel);

  function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'for') node.htmlFor = value;
      else if (key.startsWith('aria-') || key === 'role') node.setAttribute(key, value);
      else node[key] = value;
    }
    for (const kid of kids) if (kid != null) node.append(kid);
    return node;
  }

  /* ---------- Icons (drawn here, no files needed) ---------- */

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    ci: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'm8.5 12.2 2.4 2.4 4.6-5'],
    docker: ['M3.5 8.5 12 4l8.5 4.5v7L12 20l-8.5-4.5z', 'M12 12v8', 'M3.5 8.5 12 13l8.5-4.5'],
    release: ['M3 12.2V4.5A1.5 1.5 0 0 1 4.5 3h7.7l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-7.1 7.1a1.5 1.5 0 0 1-2.1 0z', 'M8 8h.01'],
    schedule: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    security: ['M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6z', 'm9 12 2.2 2.2L15.5 10'],
    triggers: ['M13 3 5 13.5h6L10 21l8-10.5h-6z'],
    expressions: ['M8 4C6 4 5.5 5 5.5 7v2c0 1.2-.6 2.3-2 3 1.4.7 2 1.8 2 3v2c0 2 .5 3 2.5 3', 'M16 4c2 0 2.5 1 2.5 3v2c0 1.2.6 2.3 2 3-1.4.7-2 1.8-2 3v2c0 2-.5 3-2.5 3'],
    install: ['M12 4v11', 'M7 11l5 5 5-5', 'M4 20h16'],
    repo: ['M6 3h12v14H6z', 'M6 17a2.5 2.5 0 0 0 0 4h12', 'M10 7h4'],
    project: ['M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M9 13h6'],
    application: ['M4 5h16v14H4z', 'M4 9h16', 'M7 7h.01', 'M10 7h.01'],
    appset: ['M7 7h10v10H7z', 'M4 4h10', 'M4 4v10', 'M20 10v10H10'],
    fields: ['M4 7h16', 'M4 12h10', 'M4 17h13', 'M18 12h.01'],
    statuses: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5', 'M12 16h.01'],
    python: ['M12 3c-4 0-4 2-4 3v2h4v1H6c-2 0-3 1.5-3 4s1 4 3 4h2v-2.5c0-1.5 1-2.5 2.5-2.5h4c1.5 0 2.5-1 2.5-2.5V6c0-1.5-1.5-3-5-3z', 'M9.5 6h.01', 'M12 21c4 0 4-2 4-3v-2h-4v-1h6c2 0 3-1.5 3-4s-1-4-3-4h-2'],
    django: ['M5 4h8a6 6 0 0 1 0 12H9v4', 'M9 8v4h4'],
    node: ['M12 2.5 20 7v10l-8 4.5L4 17V7z', 'M12 8v8', 'M9 10.5c0-1.5 6-1.5 6 0'],
    static: ['M4 5h16v14H4z', 'M4 9h16', 'M8 13l-2 2 2 2', 'M16 13l2 2-2 2'],
    frontend: ['M4 4h16v12H4z', 'M9 20h6', 'M12 16v4', 'M8 9l-2 2 2 2', 'M16 9l2 2-2 2', 'M13 8l-2 6'],
    go: ['M4 12h9', 'M9 8l4 4-4 4', 'M17 6v12'],
    java: ['M7 20h10', 'M6 11h10v4a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4z', 'M16 12h1.5a2 2 0 0 1 0 4H16', 'M9 4c1 1.5-1 2-0 3.5', 'M12.5 4c1 1.5-1 2 0 3.5'],
    compose: ['M12 3 3 7.5l9 4.5 9-4.5z', 'M3 12l9 4.5 9-4.5', 'M3 16.5 12 21l9-4.5'],
    composefile: ['M12 3 3 7.5l9 4.5 9-4.5z', 'M3 12l9 4.5 9-4.5', 'M3 16.5 12 21l9-4.5'],
    instructions: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h7', 'M9 17h5'],
    deployment: ['M12 3 3 7.5l9 4.5 9-4.5z', 'M3 12l9 4.5 9-4.5', 'M3 16.5 12 21l9-4.5'],
    service: ['M12 12h.01', 'M5 5l4.5 4.5', 'M19 5l-4.5 4.5', 'M5 19l4.5-4.5', 'M19 19l-4.5-4.5', 'M12 3v5', 'M12 16v5'],
    ingress: ['M3 12h10', 'M10 8l4 4-4 4', 'M17 5h4v14h-4'],
    config: ['M4 6h10', 'M18 6h2', 'M4 12h4', 'M12 12h8', 'M4 18h12', 'M20 18h0', 'M14 4v4', 'M8 10v4', 'M16 16v4'],
    hpa: ['M4 20h16', 'M6 16l4-4 3 3 5-7', 'M15 8h3v3'],
    namespace: ['M4 4h16v16H4z', 'M4 12h16', 'M12 4v16'],
    chart: ['M12 3 4 7.5v9L12 21l8-4.5v-9z', 'M12 12 4 7.5', 'M12 12l8-4.5', 'M12 12v9'],
    values: ['M4 7h16', 'M4 12h16', 'M4 17h16', 'M8 5v4', 'M15 10v4', 'M10 15v4'],
    base: ['M3 19h18', 'M5 15h14', 'M8 11h8'],
    overlay: ['M12 3 3 7.5l9 4.5 9-4.5z', 'M3 12l9 4.5 9-4.5'],
    templates: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 12c-1.5 0-1.5 2 0 2', 'M15 12c1.5 0 1.5 2 0 2'],
    prometheus: ['M3 12h4l3-7 4 14 3-7h4'],
    alerts: ['M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z', 'M10 21a2 2 0 0 0 4 0'],
    alertmanager: ['M4 6h16v12H4z', 'm4 7 8 6 8-6'],
    grafana: ['M4 20h16', 'M6 16v-4', 'M11 16V6', 'M16 16v-7'],
    stack: ['M12 3 3 7.5l9 4.5 9-4.5z', 'M3 12l9 4.5 9-4.5', 'M3 16.5 12 21l9-4.5'],
    promql: ['M8 4C6 4 5.5 5 5.5 7v2c0 1.2-.6 2.3-2 3 1.4.7 2 1.8 2 3v2c0 2 .5 3 2.5 3', 'M14 9l5 6', 'M19 9l-5 6'],
    cronjob: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    actions: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 16.5h7', 'M16.5 13v7'],
    inventory: [
      'M4.5 4h15A1.5 1.5 0 0 1 21 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 8.5v-3A1.5 1.5 0 0 1 4.5 4z',
      'M4.5 14h15a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-3A1.5 1.5 0 0 1 4.5 14z',
      'M7 7h.01',
      'M7 17h.01',
    ],
    adhoc: ['M4 6l6 6-6 6', 'M13 18h7'],
    playbook: [
      'M9 6h11',
      'M9 12h11',
      'M9 18h11',
      'M3.5 6.2l1.3 1.3 2.2-2.4',
      'M3.5 12.2l1.3 1.3 2.2-2.4',
      'M3.5 18.2l1.3 1.3 2.2-2.4',
    ],
    role: ['M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.2h7.5A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z'],
    chevron: ['M9 6l6 6-6 6'],
    sun: [
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
      'M12 2v2',
      'M12 20v2',
      'M4.9 4.9l1.4 1.4',
      'M17.7 17.7l1.4 1.4',
      'M2 12h2',
      'M20 12h2',
      'M4.9 19.1l1.4-1.4',
      'M17.7 6.3l1.4-1.4',
    ],
    moon: ['M20 14.2A8 8 0 1 1 9.8 4a6.4 6.4 0 0 0 10.2 10.2z'],
    copy: [
      'M9.5 9h8.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9.5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z',
      'M5 15V6.5A2.5 2.5 0 0 1 7.5 4H16',
    ],
    check: ['M5 12.5l4.5 4.5L19 7.5'],
    download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
    archive: ['M4 8h16v12H4z', 'M3 4h18v4H3z', 'M10 12.5h4'],
    play: ['M7 4.5v15l12-7.5z'],
    test: ['M9 3h6', 'M10 3v6L5 19.2a1 1 0 0 0 .9 1.5h12.2a1 1 0 0 0 .9-1.5L14 9V3', 'M7.5 15h9'],
    share: ['M12 15V3', 'M8 7l4-4 4 4', 'M5 12v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7'],
    notes: ['M5 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z'],
    search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4-4'],
    commands: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z', 'M8 9.5l2.6 2.5L8 14.5', 'M13 15h3.5'],
    pipeline: ['M4 5h5v5H4z', 'M15 14h5v5h-5z', 'M9 7.5h2a4 4 0 0 1 4 4V14'],
    deploy: ['M12 17V4', 'M7 9l5-5 5 5', 'M5 20h14'],
    multibranch: ['M6 4v16', 'M6 8h6a4 4 0 0 1 4 4v1', 'M6 16h12', 'M4 4h4v0', 'M16 13h.01'],
    matrix: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
    library: ['M5 4h3v16H5z', 'M10 4h3v16h-3z', 'M15.5 5.5l3-.8 3.6 14.3-3 .8z'],
    setup: ['M4 6h16', 'M4 12h16', 'M4 18h16', 'M8 4v4', 'M16 10v4', 'M10 16v4'],
    agent: ['M4 5h16v10H4z', 'M9 19h6', 'M12 15v4'],
    variables: ['M8 4C6 4 6 6 6 8s0 3-2 4c2 1 2 2 2 4s0 4 2 4', 'M16 4c2 0 2 2 2 4s0 3 2 4c-2 1-2 2-2 4s0 4-2 4'],
    plugins: ['M9 3v5', 'M15 3v5', 'M6 8h12v4a6 6 0 0 1-12 0z', 'M12 18v3'],
    errors: ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'],
    admin: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3'],
    steps: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
    provider: ['M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9.5z'],
    sg: ['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z', 'M9 12l2 2 4-4'],
    ec2: ['M7 7h10v10H7z', 'M10 10h4v4h-4z', 'M9 3v4', 'M15 3v4', 'M9 17v4', 'M15 17v4', 'M3 9h4', 'M3 15h4', 'M17 9h4', 'M17 15h4'],
    s3: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
    modules: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
    resources: ['M12 3l9 4.5-9 4.5-9-4.5z', 'M3 12l9 4.5 9-4.5', 'M3 16.5l9 4.5 9-4.5'],
    concepts: ['M5 5.5A2.5 2.5 0 0 1 7.5 3H19v16H7.5A2.5 2.5 0 0 0 5 21.5z', 'M5 5.5v16', 'M9 8h6'],
  };

  function icon(name, cls = '') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', `icon ${cls}`.trim());
    for (const d of ICONS[name] || []) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  // Safe local storage: private windows and blocked storage must not break the page.
  const store = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* the page works without it */
      }
    },
  };

  let suite = SUITES[0];
  let tool = suite.tools[0];
  let view = 'tool'; // 'tool' (a generator), 'reference' (Commands, Modules, Concepts) or 'planned'
  let refId = null;
  let currentFiles = null; // [{ path, label, lines }] or null when the form has errors
  let activePath = null;
  let currentValues = null;
  let compileNext = false; // play the line-by-line reveal on the next draw only
  const prevText = {}; // the last text of each file, so we can see what an edit changed
  const changedTabs = new Set(); // files that changed while you were looking at another one

  /* ---------- Theme ---------- */

  const root = document.documentElement;
  const systemDark = () => window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  const currentTheme = () => root.dataset.theme || (systemDark() ? 'dark' : 'light');

  function applyTheme(theme) {
    root.dataset.theme = theme;
    const next = theme === 'dark' ? 'light' : 'dark';
    const btn = $('#theme');
    btn.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
    btn.setAttribute('aria-label', `Switch to the ${next} theme`);
    btn.title = `Switch to the ${next} theme`;
    // Match the browser's own chrome to the top bar.
    $('#theme-color').setAttribute('content', getComputedStyle(root).getPropertyValue('--panel').trim() || '#ffffff');
  }

  function wireTheme() {
    applyTheme(currentTheme());
    $('#theme').addEventListener('click', () => {
      const next = currentTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      store.set('stanza-theme', next);
    });
  }

  /* ---------- Explorer: tools, and the generators inside each one ---------- */

  const hrefFor = (s, t) => `#/${s.id}${t ? '/' + t.id : ''}`;

  // Clicking the tool you are already in folds its list away, and clicking again opens it.
  const folded = new Set();

  function renderNav() {
    const nav = $('#explorer');
    nav.replaceChildren();

    for (const s of SUITES) {
      const here = s === suite && s.tools.length > 0;
      const open = here && !folded.has(s.id);
      const group = el('div', { class: 'group' });

      const link = el('a', { class: 'suite', href: hrefFor(s) });
      link.append(el('img', { src: s.icon, alt: '', width: 24, height: 24 }), el('span', { text: s.label }));
      if (!s.tools.length) link.append(el('span', { class: 'soon', text: 'soon' }));
      else link.append(icon('chevron', 'chev'));
      if (open) link.dataset.open = 'true';
      if (here) {
        link.setAttribute('aria-expanded', String(open));
        link.title = open ? `Fold the ${s.label} list` : `Open the ${s.label} list`;
        link.addEventListener('click', (ev) => {
          ev.preventDefault();
          if (folded.has(s.id)) folded.delete(s.id);
          else folded.add(s.id);
          renderNav();
          const again = $(`#explorer .suite[aria-expanded]`);
          if (again) again.focus();
        });
      }
      if (s === suite && view === 'planned') link.setAttribute('aria-current', 'page');
      group.append(link);

      if (open) {
        const list = el('ul', { class: 'tree' });
        for (const t of s.tools) {
          const leaf = el('a', { class: 'leaf', href: hrefFor(s, t) });
          leaf.append(icon(t.id), el('span', { text: t.label }));
          if (t === tool) leaf.setAttribute('aria-current', 'page');
          list.append(el('li', {}, leaf));
        }
        for (const r of s.references || []) {
          const ref = el('a', { class: 'leaf', href: `#/${s.id}/${r.id}` });
          ref.append(icon(r.id), el('span', { text: r.label }));
          if (view === 'reference' && s === suite && refId === r.id) ref.setAttribute('aria-current', 'page');
          list.append(el('li', {}, ref));
        }
        group.append(list);
      }
      nav.append(group);
    }

    const check = el('a', { class: 'suite check-link', href: '#/check' }, icon('test'), el('span', { text: 'Check my file' }));
    if (view === 'check') check.setAttribute('aria-current', 'page');
    nav.append(el('div', { class: 'group' }, check));
  }

  // On wide screens the file tabs live in the top bar, like a nav row. On phones they
  // stay on top of the editor. They are hidden on pages that have no files.
  const wideTabs = window.matchMedia ? matchMedia('(min-width: 48.01rem)') : { matches: true };
  function placeTabs() {
    const row = $('#tabrow');
    if (wideTabs.matches) $('.topbar').insertBefore(row, $('.top-actions'));
    else $('.editor').prepend(row);
  }

  function setTabsShown(on) {
    $('#tabrow').hidden = !on;
    $('.topbar').dataset.tabs = String(on);
  }

  function showPlanned() {
    setTabsShown(false);
    $('.bench').hidden = true;
    $('#reference').hidden = true;
    const box = $('#planned');
    box.hidden = false;
    box.replaceChildren(
      el('h2', { text: `${suite.label} generators are coming next` }),
      el('p', { class: 'lede', text: suite.plannedIntro }),
      el(
        'ul',
        { class: 'plan' },
        ...suite.planned.map((item) =>
          el(
            'li',
            {},
            el('span', { class: 'name', text: item.name }),
            el('span', { class: 'pill', text: 'Planned' }),
            el('span', { class: 'text', text: item.text })
          )
        )
      ),
      el('p', {}, el('a', { href: hrefFor(SUITES[0]), text: 'Open the Ansible generators' }))
    );
  }

  function showBench() {
    setTabsShown(true);
    $('#planned').hidden = true;
    $('#reference').hidden = true;
    $('.bench').hidden = false;
  }

  // The address (#/ansible/playbook) decides what is on screen, so refresh and
  // the back button both land where you were.
  function route() {
    const m = location.hash.match(/^#\/([a-z]+)(?:\/([a-z0-9]+))?/) || [];
    if (m[1] === 'check') {
      suite = null;
      tool = null;
      refId = null;
      view = 'check';
      testOpen = false;
      renderNav();
      document.title = 'Check my file | Stanza';
      showCheck();
      return;
    }
    $('#checkpage').hidden = true;
    const before = suite;
    suite = SUITES.find((s) => s.id === m[1]) || SUITES[0];
    if (suite !== before) folded.delete(suite.id); // arriving in a tool always shows its list
    const ref = (suite.references || []).find((r) => r.id === m[2]) || null;
    tool = ref ? null : suite.tools.find((t) => t.id === m[2]) || suite.tools[0] || null;
    refId = ref ? ref.id : null;
    view = ref ? 'reference' : tool ? 'tool' : 'planned';
    changedTabs.clear();
    activePath = null;
    testOpen = false;
    renderNav();
    document.title =
      view === 'reference'
        ? `${suite.label} ${ref.label} | Stanza`
        : tool
          ? `${suite.label} ${tool.label} | Stanza`
          : `${suite.label} | Stanza`;
    if (view === 'reference') {
      showReference(suite.id, refId);
      return;
    }
    if (view === 'planned') {
      showPlanned();
      return;
    }
    showBench();
    renderForm();
    const start = startingAnswers();
    if (start.answers) applyAnswers(start.answers);
    compileNext = true;
    update();
    if (start.shared) say('Opened with the answers from a shared link.');
  }

  /* ---------- Reference pages: Commands, Modules, Playbook concepts ---------- */

  // Each page is plain data (commands.js, modules.js, concepts.js) drawn by the same code.
  const REFS = {
    'ansible/commands': {
      groups: COMMAND_GROUPS,
      title: 'Ansible commands, explained',
      lede: 'Every command here is a real example you can copy. Press the ? next to a command to see what it does, when to use it, and what each piece of it means.',
      find: 'Find a command, such as copy, ping or vault',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: WORDS,
    },
    'ansible/modules': {
      groups: MODULE_GROUPS,
      title: 'Ansible modules, explained',
      lede: 'A module is the small tool one task uses to do one job, such as installing a package or copying a file. Each example is a task you can paste into a playbook. Press the ? to see what it does and what every option means.',
      find: 'Find a module, such as copy, apt or user',
      noun: 'modules',
      piece: 'The task, option by option',
      col: 'Option',
      copy: 'Copy example',
    },
    'ansible/concepts': {
      groups: CONCEPT_GROUPS,
      title: 'Playbook concepts, explained',
      lede: 'Modules do the work. These are the ideas that tie tasks together: variables, loops, conditions, handlers and more. Press the ? to see what each example does, line by line.',
      find: 'Find an idea, such as loop, when or handlers',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
    },
    'actions/concepts': {
      groups: GHA_CONCEPT_GROUPS,
      title: 'GitHub Actions concepts, explained',
      lede: 'A workflow is one YAML file with a fixed shape. These are the parts you will meet in every one. Press the ? to see what each example does, line by line.',
      find: 'Find an idea, such as needs, env or artifact',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: GHA_CONCEPT_WORDS,
      wordsTitle: 'New to GitHub Actions? Words you will see',
    },
    'actions/triggers': {
      groups: GHA_TRIGGER_GROUPS,
      title: 'Workflow triggers, explained',
      lede: 'The on: section says what starts a workflow. Press the ? to see what each trigger does and what to watch out for.',
      find: 'Find a trigger, such as push, schedule or tags',
      noun: 'triggers',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: GHA_TRIGGER_WORDS,
      wordsTitle: 'New to triggers? Words you will see',
    },
    'actions/expressions': {
      groups: GHA_EXPR_GROUPS,
      title: 'Expressions and contexts, explained',
      lede: 'The ${{ }} parts of a workflow read information about the run, and your secrets. Press the ? to see what each one gives you, and the safe way to use it.',
      find: 'Find one, such as secrets, github or contains',
      noun: 'entries',
      piece: 'The example, piece by piece',
      col: 'Part',
      copy: 'Copy example',
      words: GHA_EXPR_WORDS,
      wordsTitle: 'New to expressions? Words you will see',
    },
    'actions/actions': {
      groups: GHA_ACT_GROUPS,
      title: 'Common actions, explained',
      lede: 'Actions are ready-made steps. These are the ones almost every project uses. Press the ? to see what each one does and what its settings mean.',
      find: 'Find an action, such as checkout, cache or login',
      noun: 'actions',
      piece: 'The step, setting by setting',
      col: 'Setting',
      copy: 'Copy example',
      words: GHA_ACT_WORDS,
      wordsTitle: 'New to actions? Words you will see',
    },
    'actions/errors': {
      groups: GHA_ERR_GROUPS,
      title: 'GitHub Actions errors, in plain English',
      lede: 'Open the failed step on the run page, then match the last lines of its log here. Each entry says what it means and how to fix it.',
      find: 'Find an error, such as exit code, denied or not found',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: GHA_ERR_WORDS,
      wordsTitle: 'New to reading Actions errors? Words you will see',
    },
    'argocd/concepts': {
      groups: AC_CONCEPT_GROUPS,
      title: 'Argo CD concepts, explained',
      lede: 'Argo CD keeps a cluster matching what Git says. These are the ideas and objects you will meet. Press the ? to see what each one means.',
      find: 'Find an idea, such as sync, project or wave',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: AC_CONCEPT_WORDS,
      wordsTitle: 'New to Argo CD? Words you will see',
    },
    'argocd/commands': {
      groups: AC_COMMAND_GROUPS,
      title: 'Argo CD commands, explained',
      lede: 'The argocd tool is how you look after applications from a terminal. Press the ? to see what each command does and what every part means.',
      find: 'Find a command, such as sync, diff or login',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: AC_COMMAND_WORDS,
      wordsTitle: 'New to the argocd tool? Words you will see',
    },
    'argocd/fields': {
      groups: AC_FIELD_GROUPS,
      title: 'Application fields, explained',
      lede: 'The settings you write in an Application file. Press the ? to see what each one does and what to watch out for.',
      find: 'Find a field, such as prune, retry or path',
      noun: 'fields',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: AC_FIELD_WORDS,
      wordsTitle: 'New to these files? Words you will see',
    },
    'argocd/statuses': {
      groups: AC_STATUS_GROUPS,
      title: 'Sync and health statuses, explained',
      lede: 'Every application shows two answers: does it match Git, and is it working. Press the ? to see what each status means and what to do.',
      find: 'Find a status, such as OutOfSync or Degraded',
      noun: 'statuses',
      piece: 'The status, piece by piece',
      col: 'Part',
      copy: 'Copy status',
      words: AC_STATUS_WORDS,
      wordsTitle: 'New to Argo CD statuses? Words you will see',
    },
    'argocd/errors': {
      groups: AC_ERROR_GROUPS,
      title: 'Argo CD errors, in plain English',
      lede: 'Run argocd app get NAME and read the Conditions at the bottom, then match the message here. Each entry says what it means and how to fix it.',
      find: 'Find an error, such as denied, x509 or not found',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: AC_ERROR_WORDS,
      wordsTitle: 'New to reading Argo CD errors? Words you will see',
    },
    'docker/concepts': {
      groups: DK_CONCEPT_GROUPS,
      title: 'Docker concepts, explained',
      lede: 'Docker packs an app and what it needs into one unit. These are the ideas behind every Dockerfile. Press the ? to see what each one means.',
      find: 'Find an idea, such as layer, volume or multi-stage',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: DK_CONCEPT_WORDS,
      wordsTitle: 'New to Docker? Words you will see',
    },
    'docker/instructions': {
      groups: DK_INSTR_GROUPS,
      title: 'Dockerfile instructions, explained',
      lede: 'Every Dockerfile line starts with a keyword. Press the ? to see what each one does, and what to watch out for.',
      find: 'Find an instruction, such as COPY, CMD or USER',
      noun: 'instructions',
      piece: 'The line, piece by piece',
      col: 'Part',
      copy: 'Copy example',
      words: DK_INSTR_WORDS,
      wordsTitle: 'New to Dockerfiles? Words you will see',
    },
    'docker/commands': {
      groups: DK_COMMAND_GROUPS,
      title: 'Docker commands, explained',
      lede: 'The docker command builds images and runs containers. Press the ? to see what each command does and what every part means.',
      find: 'Find a command, such as run, logs or prune',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: DK_COMMAND_WORDS,
      wordsTitle: 'New to the docker command? Words you will see',
    },
    'docker/composefile': {
      groups: DK_COMPOSE_GROUPS,
      title: 'Docker Compose, explained',
      lede: 'Compose starts several containers together from one file. Press the ? to see what each setting and command does.',
      find: 'Find a setting, such as ports, volumes or depends_on',
      noun: 'entries',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: DK_COMPOSE_WORDS,
      wordsTitle: 'New to Compose? Words you will see',
    },
    'docker/errors': {
      groups: DK_ERROR_GROUPS,
      title: 'Docker errors, in plain English',
      lede: 'Match the last lines of the error with an entry here. Each one says what it means and how to fix it.',
      find: 'Find an error, such as denied, port or exit code',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: DK_ERROR_WORDS,
      wordsTitle: 'New to reading Docker errors? Words you will see',
    },
    'kubernetes/concepts': {
      groups: KS_CONCEPT_GROUPS,
      title: 'Kubernetes concepts, explained',
      lede: 'Kubernetes keeps your containers running the way you described. These are the ideas behind every manifest. Press the ? to see what each one means.',
      find: 'Find an idea, such as pod, label or probe',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: KS_CONCEPT_WORDS,
      wordsTitle: 'New to Kubernetes? Words you will see',
    },
    'kubernetes/commands': {
      groups: KS_COMMAND_GROUPS,
      title: 'kubectl commands, explained',
      lede: 'kubectl is how you talk to a cluster. Press the ? to see what each command does and what every part means.',
      find: 'Find a command, such as get, logs or rollout',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: KS_COMMAND_WORDS,
      wordsTitle: 'New to kubectl? Words you will see',
    },
    'kubernetes/fields': {
      groups: KS_FIELD_GROUPS,
      title: 'Manifest fields, explained',
      lede: 'The fields you will meet in Kubernetes YAML. Press the ? to see what each one does and where it goes.',
      find: 'Find a field, such as selector, probe or securityContext',
      noun: 'fields',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: KS_FIELD_WORDS,
      wordsTitle: 'New to manifests? Words you will see',
    },
    'kubernetes/statuses': {
      groups: KS_STATUS_GROUPS,
      title: 'Kubernetes statuses, in plain English',
      lede: 'What the STATUS and READY columns of kubectl get really mean, and what to do about each.',
      find: 'Find a status, such as Pending, CrashLoopBackOff or OOMKilled',
      noun: 'statuses',
      piece: 'The output, piece by piece',
      col: 'Part',
      copy: 'Copy output',
      words: KS_STATUS_WORDS,
      wordsTitle: 'New to reading statuses? Words you will see',
    },
    'kubernetes/errors': {
      groups: KS_ERROR_GROUPS,
      title: 'Kubernetes errors, in plain English',
      lede: 'Match the message with an entry here. Each one says what it means and how to fix it.',
      find: 'Find an error, such as forbidden, 404 or immutable',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: KS_ERROR_WORDS,
      wordsTitle: 'New to reading Kubernetes errors? Words you will see',
    },
    'helm/concepts': {
      groups: HM_CONCEPT_GROUPS,
      title: 'Helm concepts, explained',
      lede: 'Helm packages Kubernetes files so one chart installs many times. Press the ? to see what each idea means.',
      find: 'Find an idea, such as release, values or rollback',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: HM_CONCEPT_WORDS,
      wordsTitle: 'New to Helm? Words you will see',
    },
    'helm/commands': {
      groups: HM_COMMAND_GROUPS,
      title: 'Helm commands, explained',
      lede: 'The helm command builds, installs and rolls back charts. Press the ? to see what each command does and what every part means.',
      find: 'Find a command, such as install, template or rollback',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: HM_COMMAND_WORDS,
      wordsTitle: 'New to the helm command? Words you will see',
    },
    'helm/templates': {
      groups: HM_TEMPLATE_GROUPS,
      title: 'Helm template syntax, explained',
      lede: 'The {{ }} blanks in a chart. Press the ? to see what each one does, with an example.',
      find: 'Find a function, such as if, range, toYaml or include',
      noun: 'entries',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: HM_TEMPLATE_WORDS,
      wordsTitle: 'New to Helm templates? Words you will see',
    },
    'helm/errors': {
      groups: HM_ERROR_GROUPS,
      title: 'Helm errors, in plain English',
      lede: 'Match the message with an entry here. Each one says what it means and how to fix it.',
      find: 'Find an error, such as nil pointer, timed out or immutable',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: HM_ERROR_WORDS,
      wordsTitle: 'New to reading Helm errors? Words you will see',
    },
    'kustomize/concepts': {
      groups: KM_CONCEPT_GROUPS,
      title: 'Kustomize concepts, explained',
      lede: 'Kustomize changes plain Kubernetes YAML without copying it. Press the ? to see what each idea means.',
      find: 'Find an idea, such as base, overlay or patch',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: KM_CONCEPT_WORDS,
      wordsTitle: 'New to Kustomize? Words you will see',
    },
    'kustomize/commands': {
      groups: KM_COMMAND_GROUPS,
      title: 'Kustomize commands, explained',
      lede: 'Build, preview and apply a Kustomize folder. Press the ? to see what each command does and what every part means.',
      find: 'Find a command, such as kustomize, diff or apply',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: KM_COMMAND_WORDS,
      wordsTitle: 'New to Kustomize commands? Words you will see',
    },
    'kustomize/fields': {
      groups: KM_FIELD_GROUPS,
      title: 'kustomization.yaml fields, explained',
      lede: 'The fields you will meet in a kustomization.yaml. Press the ? to see what each does.',
      find: 'Find a field, such as images, patches or namePrefix',
      noun: 'fields',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: KM_FIELD_WORDS,
      wordsTitle: 'New to kustomization.yaml? Words you will see',
    },
    'kustomize/errors': {
      groups: KM_ERROR_GROUPS,
      title: 'Kustomize errors, in plain English',
      lede: 'Match the message with an entry here. Each one says what it means and how to fix it.',
      find: 'Find an error, such as accumulating, security or immutable',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: KM_ERROR_WORDS,
      wordsTitle: 'New to reading Kustomize errors? Words you will see',
    },
    'monitoring/concepts': {
      groups: MN_CONCEPT_GROUPS,
      title: 'Monitoring concepts, explained',
      lede: 'How Prometheus, Alertmanager and Grafana fit together. Press the ? to see what each idea means.',
      find: 'Find an idea, such as metric, scrape or alert',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: MN_CONCEPT_WORDS,
      wordsTitle: 'New to monitoring? Words you will see',
    },
    'monitoring/promql': {
      groups: MN_PROMQL_GROUPS,
      title: 'PromQL queries, explained',
      lede: 'Questions you can ask of your numbers. Press the ? to see what each part means.',
      find: 'Find a query, such as rate, sum or percentile',
      noun: 'queries',
      piece: 'The query, piece by piece',
      col: 'Part',
      copy: 'Copy query',
      words: MN_PROMQL_WORDS,
      wordsTitle: 'New to PromQL? Words you will see',
    },
    'monitoring/fields': {
      groups: MN_FIELD_GROUPS,
      title: 'Monitoring config fields, explained',
      lede: 'The fields you will meet in prometheus.yml, rule files and alertmanager.yml. Press the ? to see what each does.',
      find: 'Find a field, such as scrape_interval, route or for',
      noun: 'fields',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: MN_FIELD_WORDS,
      wordsTitle: 'New to these files? Words you will see',
    },
    'monitoring/errors': {
      groups: MN_ERROR_GROUPS,
      title: 'Monitoring errors, in plain English',
      lede: 'Match the message with an entry here. Each one says what it means and how to fix it.',
      find: 'Find an error, such as refused, timeout or locked',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: MN_ERROR_WORDS,
      wordsTitle: 'New to reading monitoring errors? Words you will see',
    },
    'jenkins/concepts': {
      groups: JK_CONCEPT_GROUPS,
      title: 'Jenkins pipeline concepts, explained',
      lede: 'A Jenkinsfile is a Groovy script with a fixed outline. These are the sections and ideas you will meet in every one. Press the ? to see what each example does, line by line.',
      find: 'Find an idea, such as agent, post or parallel',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
      words: JK_WORDS,
      wordsTitle: 'New to Jenkins? Words you will see',
    },
    'jenkins/steps': {
      groups: JK_STEP_GROUPS,
      title: 'Jenkins steps, explained',
      lede: 'A step is one action inside a stage. These are the ones you will use most. Press the ? to see what each does and what every piece means. Steps that need a plugin say so.',
      find: 'Find a step, such as sh, junit or archiveArtifacts',
      noun: 'steps',
      piece: 'The step, piece by piece',
      col: 'Part',
      copy: 'Copy step',
    },
    'jenkins/variables': {
      groups: JK_VAR_GROUPS,
      title: 'Jenkins variables, explained',
      lede: 'Jenkins fills in these values for every run. Use them in messages, file names and conditions. Press the ? to see what each one holds and where it exists.',
      find: 'Find a variable, such as BUILD_NUMBER or BRANCH_NAME',
      noun: 'variables',
      piece: 'The variable, piece by piece',
      col: 'Part',
      copy: 'Copy example',
      words: JK_VAR_WORDS,
      wordsTitle: 'New to Jenkins variables? Words you will see',
    },
    'jenkins/plugins': {
      groups: JK_PLUGIN_GROUPS,
      title: 'Jenkins plugins, explained',
      lede: 'Plugins add steps and features. Each entry gives the plugin ID to put in plugins.txt. Press the ? to see what it adds.',
      find: 'Find a plugin, such as git, docker or slack',
      noun: 'plugins',
      piece: 'The plugin, piece by piece',
      col: 'Part',
      copy: 'Copy ID',
      words: JK_PLUGIN_WORDS,
      wordsTitle: 'New to Jenkins plugins? Words you will see',
    },
    'jenkins/errors': {
      groups: JK_ERR_GROUPS,
      title: 'Jenkins errors, in plain English',
      lede: 'Find the message in the run’s Console Output and match it here. Each entry says what it means and how to fix it.',
      find: 'Find an error, such as permission denied or offline',
      noun: 'errors',
      piece: 'The message, piece by piece',
      col: 'Part',
      copy: 'Copy message',
      words: JK_ERR_WORDS,
      wordsTitle: 'New to reading Jenkins errors? Words you will see',
    },
    'jenkins/admin': {
      groups: JK_ADMIN_GROUPS,
      title: 'Jenkins admin and CLI, explained',
      lede: 'Look after a Jenkins server from a terminal: the command-line program, plugins, and the Docker setup. Press the ? to see what every piece means.',
      find: 'Find a task, such as backup, restart or list-jobs',
      noun: 'tasks',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: JK_ADMIN_WORDS,
      wordsTitle: 'New to Jenkins admin? Words you will see',
    },
    'terraform/commands': {
      groups: TF_COMMAND_GROUPS,
      title: 'Terraform commands, explained',
      lede: 'Every command here works the same in OpenTofu, just type tofu instead of terraform. Press the ? next to a command to see what it does, when to use it, and what each piece means.',
      find: 'Find a command, such as plan, init or state',
      noun: 'commands',
      piece: 'The command, piece by piece',
      col: 'Part',
      copy: 'Copy command',
      words: TF_WORDS,
      wordsTitle: 'New to Terraform? Words you will see',
    },
    'terraform/concepts': {
      groups: TF_CONCEPT_GROUPS,
      title: 'Terraform language, explained',
      lede: 'Terraform code is written in HCL. These are the ideas you will use in every project: variables, loops, conditions, modules and state. Press the ? to see what each example does, line by line.',
      find: 'Find an idea, such as variable, for_each or module',
      noun: 'ideas',
      piece: 'The example, line by line',
      col: 'Line',
      copy: 'Copy example',
    },
    'terraform/resources': {
      groups: TF_RESOURCE_GROUPS,
      title: 'AWS resources, explained',
      lede: 'The common AWS building blocks, each as a small block you can paste into a .tf file. Press the ? to see what it makes and what every argument means. Some of these cost money while they exist, and the warnings say which.',
      find: 'Find a resource, such as vpc, subnet or s3',
      noun: 'resources',
      piece: 'The block, argument by argument',
      col: 'Argument',
      copy: 'Copy example',
    },
  };

  function buildCard(ref, group, c) {
    const panelId = `${ref.id}-${group.id}-${c.id}`;
    const yaml = Boolean(group.kind);
    const q = el('button', { type: 'button', class: 'qbtn', 'aria-expanded': 'false', 'aria-controls': panelId, title: 'What does this do?' });
    q.setAttribute('aria-label', `Explain: ${c.title}`);
    q.append(el('span', { text: '?', 'aria-hidden': 'true' }));

    const copy = el('button', { type: 'button', class: 'copy-cmd', title: ref.copy });
    copy.dataset.cmd = c.cmd;
    copy.setAttribute('aria-label', `${ref.copy}: ${c.title}`);
    copy.append(icon('copy'));

    const line = el('div', { class: yaml ? 'cmdline yaml' : 'cmdline' });
    if (yaml) {
      line.append(el('pre', { tabIndex: 0 }, el('code', { text: c.cmd })), copy);
    } else {
      line.append(el('span', { class: 'prompt', text: '$', 'aria-hidden': 'true' }), el('code', { text: c.cmd }), copy);
    }

    const panel = el('div', { class: 'cmd-panel', id: panelId, hidden: true });
    panel.append(el('h4', { text: 'What it does' }), el('p', { text: c.what }), el('h4', { text: 'When you would use it' }), el('p', { text: c.use }));

    const table = el('table');
    table.append(el('caption', { class: 'sr-only', text: `${c.title}, taken apart` }));
    table.append(el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: ref.col }), el('th', { scope: 'col', text: 'What it means' }))));
    const body = el('tbody');
    for (const [part, meaning] of c.parts) {
      body.append(el('tr', {}, el('td', {}, el('code', { text: part })), el('td', { text: meaning })));
    }
    table.append(body);
    panel.append(el('h4', { text: ref.piece }), el('div', { class: 'scroll' }, table));

    if (c.tips && c.tips.length) {
      panel.append(el('h4', { text: 'Good to know' }), el('ul', { class: 'tips' }, ...c.tips.map((t) => el('li', { text: t }))));
    }
    if (c.careful) {
      const warn = el('p', { class: 'careful', role: 'note' });
      warn.append(el('strong', { text: 'Careful: ' }), c.careful);
      panel.append(warn);
    }

    const li = el('li', { class: 'cmd' }, el('div', { class: 'cmd-top' }, el('p', { class: 'cmd-title', text: c.title }), q), line, panel);
    li.dataset.find = `${c.cmd} ${c.title} ${c.what} ${group.tool}`.toLowerCase();
    return li;
  }

  function buildReference(ref) {
    const total = ref.groups.reduce((n, g) => n + g.commands.length, 0);
    const page = el('section', { class: 'refpage', id: `ref-${ref.id}`, 'aria-labelledby': `ref-${ref.id}-title` });

    const search = el('input', { type: 'search', id: `q-${ref.id}`, placeholder: ref.find, autocomplete: 'off', spellcheck: false });
    const toggleAll = el('button', { type: 'button', class: 'btn quiet', text: 'Open all explanations' });
    const count = el('p', { class: 'cmd-count', text: `${total} ${ref.noun}` });
    const tools = el('div', { class: 'cmd-tools' }, el('label', { for: `q-${ref.id}`, class: 'sr-only', text: ref.find }), search, toggleAll);

    const chips = el('nav', { class: 'chips', 'aria-label': 'Jump to a group' });
    const groups = [];
    for (const g of ref.groups) {
      const chip = el('button', { type: 'button', class: 'chip', text: g.tool });
      const hid = `${ref.id}-cg-${g.id}-h`;
      const sec = el('section', { class: 'cgroup', 'aria-labelledby': hid });
      const list = el('ul', { class: 'clist' });
      const cards = g.commands.map((c) => buildCard(ref, g, c));
      list.append(...cards);
      sec.append(el('h3', { id: hid, text: g.title }), el('p', { class: 'blurb', text: g.blurb }), list);
      chip.addEventListener('click', () => sec.scrollIntoView({ block: 'start' }));
      chips.append(chip);
      groups.push({ sec, cards });
    }
    const none = el('p', { class: 'cmd-none', text: `Nothing matches that. Try a shorter word.`, hidden: true });

    page.append(el('h2', { id: `ref-${ref.id}-title`, text: ref.title }), el('p', { class: 'lede', text: ref.lede }));
    if (ref.words) {
      const words = el('details', { class: 'words' }, el('summary', { text: ref.wordsTitle || 'New to Ansible? Words you will see' }));
      words.append(el('dl', {}, ...ref.words.flatMap(([w, d]) => [el('dt', { text: w }), el('dd', { text: d })])));
      page.append(words);
    }
    page.append(tools, count, chips, ...groups.map((g) => g.sec), none);

    const visibleCards = () => groups.flatMap((g) => g.cards).filter((c) => !c.hidden);
    const isOpen = (c) => c.querySelector('.qbtn').getAttribute('aria-expanded') === 'true';
    function syncToggleAll() {
      const cards = visibleCards();
      const allOpen = cards.length > 0 && cards.every(isOpen);
      toggleAll.textContent = allOpen ? 'Close all explanations' : 'Open all explanations';
      toggleAll.dataset.open = String(allOpen);
    }

    page.addEventListener('click', async (e) => {
      const q = e.target.closest('.qbtn');
      if (q) {
        const open = q.getAttribute('aria-expanded') !== 'true';
        q.setAttribute('aria-expanded', String(open));
        document.getElementById(q.getAttribute('aria-controls')).hidden = !open;
        syncToggleAll();
        return;
      }
      const btn = e.target.closest('.copy-cmd');
      if (!btn) return;
      const ok = await copyText(btn.dataset.cmd);
      say(ok ? 'Copied.' : 'Copy failed. Select the text and copy it by hand.');
      if (!ok) return;
      btn.dataset.done = 'true';
      btn.replaceChildren(icon('check'));
      setTimeout(() => {
        delete btn.dataset.done;
        btn.replaceChildren(icon('copy'));
      }, 1500);
    });

    toggleAll.addEventListener('click', () => {
      const open = toggleAll.dataset.open !== 'true';
      for (const c of visibleCards()) {
        c.querySelector('.qbtn').setAttribute('aria-expanded', String(open));
        c.querySelector('.cmd-panel').hidden = !open;
      }
      syncToggleAll();
    });

    // Search: hide what does not match, and hide groups left empty.
    search.addEventListener('input', () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const g of groups) {
        let any = false;
        for (const c of g.cards) {
          const hit = terms.every((w) => c.dataset.find.includes(w));
          c.hidden = !hit;
          if (hit) {
            any = true;
            shown += 1;
          }
        }
        g.sec.hidden = !any;
      }
      chips.hidden = terms.length > 0;
      none.hidden = shown > 0;
      const msg = terms.length ? `${shown} of ${total} ${ref.noun} match` : `${total} ${ref.noun}`;
      count.textContent = msg;
      say(msg);
      syncToggleAll();
    });

    return page;
  }

  function showReference(suiteId, id) {
    setTabsShown(false);
    $('.bench').hidden = true;
    $('#planned').hidden = true;
    const box = $('#reference');
    const pid = `${suiteId}-${id}`;
    let page = document.getElementById(`ref-${pid}`);
    if (!page) {
      page = buildReference({ id: pid, ...REFS[`${suiteId}/${id}`] });
      box.append(page);
    }
    for (const p of box.children) p.hidden = p !== page;
    box.hidden = false;
    window.scrollTo(0, 0);
  }

  /* ---------- Form ---------- */

  const allFields = () => tool.groups.flatMap((g) => g.fields);

  function buildField(f) {
    const id = `f-${f.id}`;
    const hintId = `${id}-hint`;
    const errId = `${id}-err`;
    const wrap = el('div', { class: 'field', id: `w-${f.id}` });
    const describedBy = [f.hint ? hintId : '', errId].filter(Boolean).join(' ');
    const hint = f.hint ? el('p', { class: 'hint', id: hintId, text: f.hint }) : null;
    const error = el('p', { class: 'error', id: errId, hidden: true });

    if (f.type === 'check') {
      const box = el('input', { type: 'checkbox', id, checked: f.default });
      box.setAttribute('aria-describedby', describedBy);
      wrap.append(...[el('label', { class: 'check', for: id }, box, el('span', { text: f.label })), hint, error].filter(Boolean));
      return wrap;
    }

    wrap.append(el('label', { for: id, text: f.label }));

    if (f.type === 'area') {
      const ta = el('textarea', { id, value: f.default, rows: f.rows || 4, autocomplete: 'off', spellcheck: false });
      ta.setAttribute('aria-describedby', describedBy);
      wrap.append(...[ta, hint, error].filter(Boolean));
      return wrap;
    }

    if (f.type === 'select') {
      const sel = el('select', { id });
      for (const [value, label] of f.options) sel.append(el('option', { value, text: label }));
      sel.value = f.default;
      sel.setAttribute('aria-describedby', describedBy);
      wrap.append(...[sel, hint, error].filter(Boolean));
      return wrap;
    }

    const input = el('input', {
      type: 'text',
      id,
      value: f.default,
      autocomplete: 'off',
      spellcheck: false,
    });
    input.setAttribute('aria-describedby', describedBy);
    wrap.append(...[input, hint, error].filter(Boolean));
    return wrap;
  }

  function renderForm() {
    const form = $('#form');
    form.replaceChildren(
      el('h2', { id: 'form-title', text: tool.title }),
      el('p', { class: 'lede', text: tool.intro })
    );
    const reset = el('button', { type: 'button', class: 'linkbtn', id: 'reset', text: 'Reset answers' });
    reset.addEventListener('click', () => {
      try {
        localStorage.removeItem(storeKey());
      } catch {
        /* nothing stored */
      }
      renderForm();
      compileNext = true;
      update();
      say('Answers reset to the defaults.');
    });
    form.append(reset);

    for (const group of tool.groups) {
      let box;
      if (group.optional) {
        box = el(
          'details',
          { class: 'optional' },
          el('summary', {}, el('span', { text: group.legend }), el('span', { class: 'opt', text: 'optional' }))
        );
      } else {
        box = el('fieldset', {}, el('legend', { text: group.legend }));
      }
      for (const f of group.fields) box.append(buildField(f));
      box.dataset.firstField = group.fields[0].id;
      form.append(box);
    }
  }

  function readValues() {
    const values = {};
    for (const f of allFields()) {
      const node = document.getElementById(`f-${f.id}`);
      values[f.id] = f.type === 'check' ? node.checked : node.value;
    }
    return values;
  }


  /* ---------- Share links and saved answers ---------- */

  // Only the answers that differ from the defaults travel, so links stay short.
  const toB64 = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromB64 = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

  function answersDiff(values) {
    const diff = {};
    for (const f of allFields()) if (values[f.id] !== f.default) diff[f.id] = values[f.id];
    return diff;
  }

  // Anything that arrives from a link or from storage is checked against the form before it is used.
  function cleanAnswers(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const f of allFields()) {
      if (!Object.prototype.hasOwnProperty.call(raw, f.id)) continue;
      const v = raw[f.id];
      if (f.type === 'check') {
        if (typeof v === 'boolean') out[f.id] = v;
      } else if (f.type === 'select') {
        if (typeof v === 'string' && f.options.some((o) => o[0] === v)) out[f.id] = v;
      } else if (typeof v === 'string' && v.length <= (f.type === 'area' ? 3000 : 300)) {
        out[f.id] = v;
      }
    }
    return Object.keys(out).length ? out : null;
  }

  function applyAnswers(answers) {
    for (const f of allFields()) {
      if (!(f.id in answers)) continue;
      const node = document.getElementById(`f-${f.id}`);
      if (f.type === 'check') node.checked = answers[f.id];
      else node.value = answers[f.id];
    }
  }

  const storeKey = () => `stanza:answers:${suite.id}/${tool.id}`;

  function loadSaved() {
    try {
      return cleanAnswers(JSON.parse(localStorage.getItem(storeKey())));
    } catch {
      return null;
    }
  }

  function saveAnswers(values) {
    try {
      const diff = answersDiff(values);
      if (Object.keys(diff).length) localStorage.setItem(storeKey(), JSON.stringify(diff));
      else localStorage.removeItem(storeKey());
    } catch {
      /* private window or storage turned off: the form still works, it just forgets */
    }
  }

  function shareUrl() {
    const diff = answersDiff(readValues());
    const base = `${location.href.split('#')[0]}#/${suite.id}/${tool.id}`;
    return Object.keys(diff).length ? `${base}?a=${toB64(JSON.stringify(diff))}` : base;
  }

  function startingAnswers() {
    const q = (location.hash.split('?')[1] || '').match(/(?:^|&)a=([A-Za-z0-9_-]+)/);
    let shared = null;
    if (q) {
      try {
        shared = cleanAnswers(JSON.parse(fromB64(q[1])));
      } catch {
        shared = null;
      }
      // Drop the long part from the address, so a refresh does not undo later changes.
      history.replaceState(null, '', `${location.pathname}${location.search}#/${suite.id}/${tool.id}`);
    }
    return { answers: shared || loadSaved(), shared: !!shared };
  }

  function showErrors(errors) {
    for (const f of allFields()) {
      const node = document.getElementById(`f-${f.id}`);
      const msg = document.getElementById(`f-${f.id}-err`);
      const text = errors[f.id];
      msg.textContent = text || '';
      msg.hidden = !text;
      node.setAttribute('aria-invalid', text ? 'true' : 'false');
      // An error hiding inside a closed optional section would be invisible.
      if (text) {
        const details = node.closest('details');
        if (details) details.open = true;
      }
    }
  }

  /* ---------- The file ---------- */

  const isYaml = (path) => /\.ya?ml$/.test(path);

  // Splits one YAML line into coloured pieces: indent, dash, key, colon, value.
  function colourYaml(text) {
    const frag = document.createDocumentFragment();
    const span = (cls, str) => frag.append(el('span', { class: cls, text: str }));

    if (text === '---') {
      span('doc', text);
      return frag;
    }
    if (text.startsWith('#')) {
      span('doc', text);
      return frag;
    }

    const keyed = text.match(/^(\s*)(- )?([A-Za-z0-9_.-]+)(:)(\s.*)?$/);
    if (keyed) {
      const [, indent, dash, key, colon, value] = keyed;
      frag.append(indent);
      if (dash) span('d', dash);
      span('k', key);
      span('p', colon);
      if (value) span('v', value);
      return frag;
    }

    const item = text.match(/^(\s*)(- )(.*)$/);
    if (item) {
      frag.append(item[1]);
      span('d', item[2]);
      span('v', item[3]);
      return frag;
    }

    frag.append(text);
    return frag;
  }

  // INI and cfg: [section] headers, key=value pairs, # comments.
  function colourIni(text) {
    const frag = document.createDocumentFragment();
    const span = (cls, str) => frag.append(el('span', { class: cls, text: str }));
    if (text.startsWith('#')) {
      span('doc', text);
      return frag;
    }
    if (/^\[.*\]$/.test(text)) {
      span('k', text);
      return frag;
    }
    let afterEquals = false;
    for (const tok of text.split(/(\s+)/)) {
      if (!tok.trim()) frag.append(tok);
      else if (tok === '=') {
        span('p', tok);
        afterEquals = true;
      } else if (tok.includes('=')) {
        const at = tok.indexOf('=');
        span('k', tok.slice(0, at));
        span('p', '=');
        if (tok.slice(at + 1)) span('v', tok.slice(at + 1));
      } else if (afterEquals) {
        span('v', tok);
        afterEquals = false;
      } else frag.append(tok);
    }
    return frag;
  }

  // Terraform (HCL): # and // comments, block headers, name = value, and closing brackets.
  function colourHcl(text) {
    const frag = document.createDocumentFragment();
    const span = (cls, str) => frag.append(el('span', { class: cls, text: str }));
    const trimmed = text.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
      span('doc', text);
      return frag;
    }
    const block = text.match(/^(\s*)([A-Za-z_][\w-]*)((?:\s+"[^"]*")*)(\s*\{)(\}?)$/);
    if (block) {
      frag.append(block[1]);
      span('k', block[2]);
      if (block[3]) span('v', block[3]);
      span('p', block[4] + block[5]);
      return frag;
    }
    const attr = text.match(/^(\s*)([A-Za-z_"][\w".-]*)(\s*=\s*)(.*)$/);
    if (attr) {
      frag.append(attr[1]);
      span('k', attr[2]);
      span('p', attr[3]);
      if (attr[4]) span('v', attr[4]);
      return frag;
    }
    if (/^\s*[}\])]+\s*$/.test(text)) {
      span('p', text);
      return frag;
    }
    frag.append(text);
    return frag;
  }

  // Groovy (Jenkinsfile): comments, quoted strings and the words that Jenkins pipelines use.
  const GROOVY_WORDS = new Set([
    'pipeline', 'agent', 'any', 'none', 'label', 'docker', 'image', 'options', 'triggers', 'parameters', 'environment',
    'stages', 'stage', 'steps', 'post', 'always', 'success', 'failure', 'when', 'expression', 'input', 'script',
    'timeout', 'buildDiscarder', 'logRotator', 'timestamps', 'disableConcurrentBuilds', 'pollSCM', 'cron', 'string',
    'choice', 'booleanParam', 'withCredentials', 'usernamePassword', 'sshagent', 'sh', 'bat', 'echo', 'checkout',
    'junit', 'archiveArtifacts', 'cleanWs', 'mail', 'parallel', 'matrix', 'tools', 'def', 'return', 'if', 'else',
    'for', 'in', 'try', 'catch', 'finally', 'node', 'stash', 'unstash', 'retry', 'sleep', 'dir', 'withEnv', 'build',
  ]);

  function colourGroovy(text) {
    const frag = document.createDocumentFragment();
    const span = (cls, str) => frag.append(el('span', { class: cls, text: str }));
    const trimmed = text.trim();
    if (trimmed.startsWith('//')) {
      span('doc', text);
      return frag;
    }
    for (const tok of text.match(/'[^']*'|"[^"]*"|\/\/.*$|[A-Za-z_]\w*|\s+|[{}()[\],:]|./g) || []) {
      if (/^['"]/.test(tok)) span('v', tok);
      else if (tok.startsWith('//')) span('doc', tok);
      else if (GROOVY_WORDS.has(tok)) span('k', tok);
      else if (/^[{}()[\],:]$/.test(tok)) span('p', tok);
      else frag.append(tok);
    }
    return frag;
  }

  const isGroovy = (path) => /(^|\/)Jenkinsfile$|\.groovy$/.test(path);

  function colourFor(path, text) {
    if (/\.(tf|tfvars)$/.test(path)) return colourHcl(text);
    if (isGroovy(path)) return colourGroovy(text);
    if (isYaml(path)) return colourYaml(text);
    if (/\.(ini|cfg)$/.test(path)) return colourIni(text);
    return text;
  }

  function languageOf(path) {
    if (/\.ya?ml$/.test(path)) return 'YAML';
    if (/\.(ini|cfg)$/.test(path)) return 'INI';
    if (/\.(tf|tfvars)$/.test(path)) return 'Terraform (HCL)';
    if (isGroovy(path)) return 'Groovy (Jenkinsfile)';
    if (/(^|\/)\.gitignore$/.test(path)) return 'gitignore';
    if (/\.sh$/.test(path)) return 'Shell';
    if (/(^|\/)Dockerfile$/.test(path)) return 'Dockerfile';
    if (/(^|\/)\.env(\.example)?$/.test(path)) return '.env file';
    if (/(^|\/)plugins\.txt$/.test(path)) return 'Plugin list';
    if (/\.md$/.test(path)) return 'Markdown';
    if (/\.j2$/.test(path)) return 'Jinja2';
    return 'Text';
  }

  function renderSheet(file, changed) {
    const sheet = $('#sheet');
    sheet.replaceChildren();

    file.lines.forEach((line, i) => {
      const cls = ['row'];
      if (line.n) cls.push('annotated');
      if (changed && changed.has(i)) cls.push('flash');
      const row = el('div', { class: cls.join(' ') });
      row.style.setProperty('--i', Math.min(i, 22));
      if (line.n) row.tabIndex = 0;
      row.append(
        el('span', { class: 'num', text: String(i + 1), 'aria-hidden': 'true' }),
        el('div', { class: 'code' }, el('span', { class: 'ln' }, colourFor(file.path, line.t)))
      );
      if (line.n) row.append(el('p', { class: 'note', text: line.n }));
      sheet.append(row);
    });

    if (compileNext) {
      compileNext = false;
      sheet.classList.add('compile');
      setTimeout(() => sheet.classList.remove('compile'), 900);
    }
  }

  function renderEmpty() {
    $('#sheet').replaceChildren(
      el('p', {
        class: 'empty',
        text: 'Fix the field marked in red on the left and your file will appear here.',
      })
    );
    $('#file-name').textContent = 'No file yet';
    $('#crumb').replaceChildren();
    $('#files').replaceChildren(el('span', { class: 'none', text: 'No file yet' }));
    updateTabFade();
  }

  function setStatus(errorCount, file, fileCount) {
    $('#statusbar').dataset.state = errorCount ? 'error' : 'ok';
    $('#st-state').textContent = errorCount
      ? `${errorCount} ${errorCount === 1 ? 'field needs' : 'fields need'} attention`
      : 'Answers valid';
    $('#st-lang').textContent = file ? languageOf(file.path) : '';
    $('#st-lines').textContent = file ? `${file.lines.length} lines` : '';
    $('#st-files').textContent = fileCount > 1 ? `${fileCount} files` : '';
  }

  /* ---------- File tabs ---------- */

  // Which lines are new or different compared with the last version of this file?
  function changedLines(beforeText, lines) {
    const pool = new Map();
    for (const l of beforeText.split('\n')) pool.set(l, (pool.get(l) || 0) + 1);
    const out = new Set();
    lines.forEach((line, i) => {
      const n = pool.get(line.t) || 0;
      if (n > 0) pool.set(line.t, n - 1);
      else out.add(i);
    });
    return out;
  }

  // roles / webserver / tasks / main.yml, with the file name in full ink.
  function renderCrumb(path) {
    const crumb = $('#crumb');
    const parts = path.split('/');
    crumb.replaceChildren();
    parts.forEach((part, i) => {
      if (i) crumb.append(el('span', { class: 's', text: '/' }));
      crumb.append(el('span', { class: i === parts.length - 1 ? 'here' : 'dir', text: part }));
    });
  }

  // Soft fades at the edges of the tab strip show that more tabs are out of view.
  function updateTabFade() {
    const nav = $('#files');
    const row = $('#tabrow');
    row.dataset.fadeL = String(nav.scrollLeft > 4);
    row.dataset.fadeR = String(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
  }

  function wireTabFade() {
    $('#files').addEventListener('scroll', updateTabFade, { passive: true });
    window.addEventListener('resize', updateTabFade);
  }

  function renderFileTabs() {
    const nav = $('#files');
    nav.replaceChildren();
    for (const f of currentFiles) {
      const btn = el('button', { type: 'button', class: 'file', text: f.label });
      if (f.path === activePath) btn.setAttribute('aria-current', 'true');
      if (changedTabs.has(f.path)) {
        btn.dataset.changed = 'true';
        btn.setAttribute('aria-label', `${f.label} (changed)`);
      }
      btn.addEventListener('click', () => {
        if (f.path === activePath) return;
        activePath = f.path;
        compileNext = true;
        showActiveFile();
      });
      nav.append(btn);
    }

    // Keep the open file's tab in view when there are more tabs than fit.
    const cur = nav.querySelector('[aria-current="true"]');
    if (cur) {
      const left = cur.offsetLeft;
      const right = left + cur.offsetWidth;
      if (left < nav.scrollLeft) nav.scrollLeft = Math.max(left - 8, 0);
      else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth + 8;
    }
    updateTabFade();
  }

  function showActiveFile(changed) {
    const file = currentFiles.find((f) => f.path === activePath);
    changedTabs.delete(file.path);
    $('#file-name').textContent = file.path;
    renderCrumb(file.path);
    renderFileTabs();
    renderSheet(file, changed);
    setStatus(0, file, currentFiles.length);
  }

  /* ---------- Terminal: commands and flags ---------- */

  function renderRun(values) {
    const run = $('#run');
    const r = typeof tool.run === 'function' ? tool.run(values) : tool.run;

    const cmdRows = r.commands.map((c) => {
      const copy = el('button', { type: 'button', class: 'copy-cmd', title: 'Copy this command' }, icon('copy'));
      copy.dataset.cmd = c.cmd;
      copy.setAttribute('aria-label', `Copy command: ${c.cmd}`);
      return el(
        'tr',
        {},
        el(
          'td',
          {},
          el('div', { class: 'cmdrow' }, el('span', { class: 'prompt', text: '$', 'aria-hidden': 'true' }), el('code', { text: c.cmd }), copy)
        ),
        el('td', { text: c.what })
      );
    });
    const flagRows = r.flags.map((f) =>
      el('tr', {}, el('td', {}, el('code', { text: f.flag })), el('td', { text: f.meaning }))
    );

    const table = (caption, head, rows) =>
      el(
        'div',
        { class: 'scroll' },
        el(
          'table',
          {},
          el('caption', { text: caption }),
          el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { scope: 'col', text: h })))),
          el('tbody', {}, ...rows)
        )
      );

    run.setAttribute('aria-labelledby', 'run-title');
    run.replaceChildren(
      el('div', { class: 'term-head' }, el('h3', { id: 'run-title', text: 'Check it, then run it' }), el('p', { text: r.where })),
      el(
        'div',
        { class: 'term-body' },
        table('Commands, in the order to use them', ['Command', 'What it does'], cmdRows),
        table('The flags and parts used above', ['Flag or part', 'Meaning'], flagRows)
      )
    );
  }


  /* ---------- Test: checks and a simulated dry run ---------- */

  let testOpen = false;
  let dryTimers = [];
  const reducedMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const LEVEL_MARK = { pass: '✓', warn: '!', error: '✕', info: 'i' };
  const LEVEL_WORD = { pass: 'Passed', warn: 'Warning', error: 'Error', info: 'Note' };

  function jumpTo(path, lineNo) {
    activePath = path;
    showActiveFile(null);
    const rows = $('#sheet').children;
    const row = rows[lineNo - 1];
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1600);
  }

  function dryBlock(run, animate) {
    const out = el('pre', { class: 'dry-out', tabIndex: 0, 'aria-label': `Simulated output: ${run.title}` });
    const spans = run.lines.map((l) => el('span', { class: `dl dl-${l.cls}`, text: l.t + '\n' }));
    const play = el('button', { type: 'button', class: 'btn quiet small' }, icon('play'), el('span', { class: 'label', text: 'Replay' }));
    const skip = el('button', { type: 'button', class: 'btn quiet small', text: 'Show all' });
    const stop = () => {
      dryTimers.forEach(clearInterval);
      dryTimers = [];
    };
    const showAll = () => {
      stop();
      out.replaceChildren(...spans);
    };
    const start = () => {
      stop();
      out.replaceChildren();
      if (reducedMotion()) return showAll();
      let i = 0;
      const timer = setInterval(() => {
        if (i >= spans.length) {
          stop();
          out.scrollTop = 0;
          return;
        }
        out.append(spans[i++]);
        out.scrollTop = out.scrollHeight;
      }, 38);
      dryTimers.push(timer);
    };
    play.addEventListener('click', start);
    skip.addEventListener('click', showAll);
    const box = el(
      'div',
      { class: 'dry' },
      el('div', { class: 'dry-head' }, el('div', {}, el('h4', { text: run.title }), el('p', { text: run.note })), el('div', { class: 'dry-actions' }, play, skip)),
      out
    );
    if (animate) start();
    else showAll();
    return box;
  }

  // The result cards shared by the Test button and the "Check my file" page.
  function resultsNodes(res, files, jump, animate) {
    const { pass, warn, error, info } = res.counts;
    const verdict = error
      ? `${error} problem${error === 1 ? '' : 's'} to fix before you use ${files.length === 1 ? 'this file' : 'these files'}.`
      : warn
        ? `No errors. ${warn} warning${warn === 1 ? '' : 's'} worth a look.`
        : 'Every check passed.';
    const pill = (cls, n, word) => el('li', { class: `tpill t-${cls}` }, el('strong', { text: String(n) }), el('span', { text: ` ${word}` }));

    // Checks, grouped by file. Files with something to read start open.
    const byFile = new Map(files.map((f) => [f.path, []]));
    for (const c of res.checks) (byFile.get(c.file) || byFile.set(c.file, []).get(c.file)).push(c);
    const groups = [];
    for (const [path, list] of byFile) {
      if (!list.length) continue;
      const bad = list.filter((c) => c.level === 'error' || c.level === 'warn').length;
      const notes = list.filter((c) => c.level === 'info').length;
      const det = el('details', { class: 'tgroup' });
      if (bad || notes) det.open = true;
      det.append(
        el(
          'summary',
          {},
          el('span', { class: 'tfile', text: path }),
          el('span', { class: `tsum ${bad ? 't-warn' : 't-pass'}`, text: bad ? `${bad} to look at` : notes ? `${list.length - notes} passed, ${notes} note${notes === 1 ? '' : 's'}` : `${list.length} passed` })
        )
      );
      const ul = el('ul', { class: 'tlist' });
      const order = { error: 0, warn: 1, info: 2, pass: 3 };
      for (const c of [...list].sort((x, y) => order[x.level] - order[y.level])) {
        const li = el(
          'li',
          { class: `tcheck t-${c.level}` },
          el('span', { class: 'tmark', 'aria-hidden': 'true', text: LEVEL_MARK[c.level] }),
          el('span', { class: 'sr-only', text: LEVEL_WORD[c.level] + ': ' }),
          el('div', {}, el('strong', { text: c.name }), el('span', { class: 'tdetail', text: ' ' + c.detail }))
        );
        if (c.line) {
          const b = el('button', { type: 'button', class: 'tline', text: `line ${c.line}` });
          b.setAttribute('aria-label', `Show line ${c.line} of ${path}`);
          b.addEventListener('click', () => jump(path, c.line));
          li.append(b);
        }
        ul.append(li);
      }
      det.append(ul);
      groups.push(det);
    }

    return [
      el('p', { class: `tverdict ${error ? 't-error' : warn ? 't-warn' : 't-pass'}`, text: verdict, role: 'status' }),
      el('ul', { class: 'tpills' }, pill('pass', pass, 'passed'), pill('warn', warn, warn === 1 ? 'warning' : 'warnings'), pill('error', error, error === 1 ? 'error' : 'errors'), pill('info', info, info === 1 ? 'note' : 'notes')),
      el('h4', { class: 'tsub', text: 'Checks' }),
      ...groups,
      ...(res.skipped.length ? [el('p', { class: 'tskipped', text: `Not checked (documentation or runs later): ${res.skipped.join(', ')}.` })] : []),
      ...(res.runs.length ? [el('h4', { class: 'tsub', text: 'Dry run (simulated)' })] : []),
      ...res.runs.map((r) => dryBlock(r, animate)),
    ];
  }

  function renderTest(animate) {
    const panel = $('#testpanel');
    dryTimers.forEach(clearInterval);
    dryTimers = [];
    $('#test').setAttribute('aria-pressed', String(testOpen));
    if (!testOpen) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    if (!currentFiles) {
      panel.replaceChildren(el('div', { class: 'test-head' }, el('h3', { id: 'test-title', text: 'Test' }), el('p', { text: 'Fix the highlighted answers first. The test needs a finished config to look at.' })));
      return;
    }
    const close = el('button', { type: 'button', class: 'btn quiet small', text: 'Close' });
    close.addEventListener('click', () => {
      testOpen = false;
      renderTest(false);
      $('#test').focus();
    });
    panel.replaceChildren(
      el(
        'div',
        { class: 'test-head' },
        el('div', {}, el('h3', { id: 'test-title', text: 'Test: checks and a simulated dry run' }), el('p', { text: 'Stanza has no server, so nothing is really run and nothing leaves your browser. It checks your files for mistakes, then shows what the real tool would do.' })),
        close
      ),
      ...resultsNodes(Tester.test(currentFiles), currentFiles, jumpTo, animate)
    );
  }

  /* ---------- Check my own file ---------- */

  const CHECK_KINDS = [
    ['auto', 'Detect automatically', ''],
    ['jenkinsfile', 'Jenkinsfile (Jenkins pipeline)', 'Jenkinsfile'],
    ['groovy', 'Jenkins shared library step (.groovy)', 'vars/step.groovy'],
    ['jcasc', 'Jenkins Configuration as Code (jenkins.yaml)', 'jenkins.yaml'],
    ['plugins', 'Jenkins plugins.txt', 'plugins.txt'],
    ['workflow', 'GitHub Actions workflow (.yml)', '.github/workflows/ci.yml'],
    ['dependabot', 'Dependabot (dependabot.yml)', '.github/dependabot.yml'],
    ['argocd', 'Argo CD (Application, ApplicationSet, Project)', 'application.yaml'],
    ['k8s', 'Kubernetes manifest (deployment.yaml and others)', 'manifest.yaml'],
    ['helmchart', 'Helm Chart.yaml', 'mychart/Chart.yaml'],
    ['helmvalues', 'Helm values file (values.yaml)', 'mychart/values.yaml'],
    ['helmtemplate', 'Helm template (templates/*.yaml)', 'mychart/templates/deployment.yaml'],
    ['kustomize', 'Kustomize (kustomization.yaml)', 'kustomization.yaml'],
    ['promconfig', 'Prometheus (prometheus.yml)', 'prometheus.yml'],
    ['promrules', 'Prometheus alert rules (rules/alerts.yml)', 'rules/alerts.yml'],
    ['alertmanager', 'Alertmanager (alertmanager.yml)', 'alertmanager.yml'],
    ['grafanads', 'Grafana data source / dashboards (provisioning YAML)', 'grafana/provisioning/datasources/prometheus.yml'],
    ['grafanajson', 'Grafana dashboard (.json)', 'grafana/dashboards/overview.json'],
    ['playbook', 'Ansible playbook (.yml)', 'site.yml'],
    ['tasks', 'Ansible role tasks (.yml)', 'roles/app/tasks/main.yml'],
    ['inventory', 'Ansible inventory (.ini)', 'inventory.ini'],
    ['cfg', 'ansible.cfg', 'ansible.cfg'],
    ['terraform', 'Terraform (.tf)', 'main.tf'],
    ['tfvars', 'terraform.tfvars', 'terraform.tfvars'],
    ['compose', 'Docker Compose (docker-compose.yml)', 'docker-compose.yml'],
    ['dockerfile', 'Dockerfile', 'Dockerfile'],
    ['dockerignore', '.dockerignore', '.dockerignore'],
    ['nginx', 'nginx.conf (nginx settings)', 'nginx.conf'],
    ['shell', 'Shell script (.sh)', 'script.sh'],
    ['env', '.env file', '.env.example'],
  ];

  function detectKind(text, fileName) {
    const n = (fileName || '').split(/[\\/]/).pop();
    if (n) {
      if (n === 'Jenkinsfile') return 'jenkinsfile';
      if (/\.groovy$/.test(n)) return 'groovy';
      if (n === 'jenkins.yaml' || n === 'jenkins.yml') return 'jcasc';
      if (/^dependabot\.ya?ml$/.test(n)) return 'dependabot';
      if (n === 'plugins.txt') return 'plugins';
      if (n === 'inventory.ini' || /^hosts(\.ini)?$/.test(n)) return 'inventory';
      if (n === 'ansible.cfg') return 'cfg';
      if (/\.tfvars$/.test(n)) return 'tfvars';
      if (/\.tf$/.test(n)) return 'terraform';
      if (/^(docker-)?compose(\..+)?\.ya?ml$/.test(n)) return 'compose';
      if (n === 'Dockerfile' || /^Dockerfile\./.test(n) || /\.dockerfile$/i.test(n)) return 'dockerfile';
      if (n === '.dockerignore') return 'dockerignore';
      if (/^nginx.*\.conf$/.test(n) || n === 'default.conf') return 'nginx';
      if (/\.sh$/.test(n)) return 'shell';
      if (n === 'Chart.yaml') return 'helmchart';
      if (/^values(-[\w.-]+)?\.ya?ml$/.test(n)) return 'helmvalues';
      if (/^(kustomization\.ya?ml|Kustomization)$/.test(n)) return 'kustomize';
      if (/^prometheus.*\.ya?ml$/.test(n)) return 'promconfig';
      if (/^alertmanager.*\.ya?ml$/.test(n)) return 'alertmanager';
      if (/^\.env/.test(n)) return 'env';
    }
    const t = text.replace(/\r/g, '');
    if (/^\s*pipeline\s*\{/m.test(t) || /^\s*@Library/m.test(t)) return 'jenkinsfile';
    if (/^\s*def\s+call\s*\(/m.test(t)) return 'groovy';
    if (/^apiVersion:\s*argoproj\.io\//m.test(t)) return 'argocd';
    if (/^kind:\s*Kustomization\b/m.test(t)) return 'kustomize';
    if (/^scrape_configs\s*:/m.test(t)) return 'promconfig';
    if (/^groups\s*:/m.test(t) && /^\s*-?\s*(alert|record)\s*:/m.test(t)) return 'promrules';
    if (/^receivers\s*:/m.test(t) && /^route\s*:/m.test(t)) return 'alertmanager';
    if (/^apiVersion:\s*1\s*$/m.test(t) && /^(datasources|providers)\s*:/m.test(t)) return 'grafanads';
    if (/"panels"\s*:/.test(t) && /"(title|uid|schemaVersion)"\s*:/.test(t)) return 'grafanajson';
    if (/^apiVersion:\s*v2\s*$/m.test(t) && /^name:\s*\S/m.test(t) && /^version:\s*\S/m.test(t)) return 'helmchart';
    if (/\{\{/.test(t) && /^(apiVersion|kind):/m.test(t)) return 'helmtemplate';
    if (/^apiVersion:\s*\S/m.test(t) && /^kind:\s*\S/m.test(t)) return 'k8s';
    if (/^\s*(resource|provider|variable|output|data|module|terraform|locals)\b[^\n]*\{\s*$/m.test(t)) return 'terraform';
    const first = t.split('\n').find((l) => l.trim() && !l.trim().startsWith('#')) || '';
    if (/^FROM\s/i.test(first)) return 'dockerfile';
    if (/^\s*services:\s*$/m.test(t)) return 'compose';
    if (/^\s*server\s*\{/m.test(t) && /^\s*(listen|location|root)\b/m.test(t)) return 'nginx';
    if (/^#!.*\b(ba)?sh\b/.test(t)) return 'shell';
    if (/^\[defaults\]/m.test(t)) return 'cfg';
    if (/^\s*jenkins:\s*$/m.test(t)) return 'jcasc';
    if (/^\s*version:\s*2\s*$/m.test(t) && /^updates:\s*$/m.test(t)) return 'dependabot';
    if (/^['"]?on['"]?:/m.test(t) && /^jobs:\s*$/m.test(t)) return 'workflow';
    if (/^\[[^\]]+\]\s*$/m.test(t)) return 'inventory';
    if (/^\s*-\s+(name|hosts|import_playbook):/m.test(t)) return /^\s*-?\s*hosts:/m.test(t) ? 'playbook' : 'tasks';
    if (/^[A-Z][A-Z0-9_]*=/m.test(t)) return 'env';
    const lines = t.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
    if (lines.length && lines.every((l) => /^[a-z0-9][a-z0-9-]*(:[\w.-]+)?$/.test(l))) return 'plugins';
    return null;
  }

  const CHECK_EXAMPLE = `pipeline {
    agent any
    environment {
        deploy_token = 'abc123secret456'
    }
    stages {
        stage('Build') {
            steps {
                sh "npm ci"
            }
        }
        stage('Deploy') {
            steps {
                input message: 'Deploy?'
                sh "deploy --token \${deploy_token}"
            }
        }
        stage('Notify') {
        }
    }
}
`;

  function showCheck() {
    setTabsShown(false);
    $('.bench').hidden = true;
    $('#planned').hidden = true;
    $('#reference').hidden = true;
    const box = $('#checkpage');
    box.hidden = false;
    window.scrollTo(0, 0);
    if (box.childElementCount) return;

    const kind = el('select', { id: 'check-kind' });
    for (const [v, label] of CHECK_KINDS) kind.append(el('option', { value: v, text: label }));
    const ta = el('textarea', { id: 'check-text', rows: 16, autocomplete: 'off', spellcheck: false, placeholder: 'Paste your Jenkinsfile, playbook, .tf file or other config here' });
    ta.setAttribute('aria-describedby', 'check-hint');
    const file = el('input', { type: 'file', id: 'check-file', accept: '.txt,.yml,.yaml,.ini,.cfg,.tf,.tfvars,.groovy,.sh,.env,.example,Jenkinsfile,Dockerfile,text/*' });
    const run = el('button', { type: 'button', class: 'btn primary', id: 'check-run' }, icon('test'), el('span', { class: 'label', text: 'Check it' }));
    const explainBtn = el('button', { type: 'button', class: 'btn quiet', id: 'check-explain' }, icon('notes'), el('span', { class: 'label', text: 'Explain it' }));
    const clear = el('button', { type: 'button', class: 'btn quiet', text: 'Clear' });
    const sample = el('button', { type: 'button', class: 'btn quiet', text: 'Try a flawed example' });
    const out = el('section', { id: 'check-results', class: 'testpanel', 'aria-live': 'polite', hidden: true });
    const msg = el('p', { id: 'check-msg', class: 'hint', role: 'status' });
    const exp = el('section', { id: 'check-explained', class: 'explained', 'aria-labelledby': 'explain-title', hidden: true });

    function doExplain() {
      const text = ta.value.replace(/\r\n?/g, '\n');
      msg.textContent = '';
      if (!text.trim()) {
        exp.hidden = true;
        msg.textContent = 'Paste a file first, or open one with the file button.';
        return;
      }
      if (text.length > 300000) {
        exp.hidden = true;
        msg.textContent = 'That file is over 300 KB, which is more than this page is built for.';
        return;
      }
      const picked = kind.value === 'auto' ? detectKind(text, file.files[0] && file.files[0].name) : kind.value;
      const spec = CHECK_KINDS.find((k) => k[0] === picked);
      const fileName = file.files[0] ? file.files[0].name : '';
      const path = fileName || (spec && spec[2]) || 'file.yml';
      let res;
      try {
        res = Explain.explain(path, text, SUITES);
      } catch (err) {
        exp.hidden = true;
        msg.textContent = 'Stanza could not read this file: ' + err.message;
        return;
      }
      const sheet = el('div', { class: 'sheet' });
      res.rows.forEach((line, i) => {
        const row = el('div', { class: line.n ? 'row annotated' : 'row' });
        row.style.setProperty('--i', Math.min(i, 22));
        if (line.n) row.tabIndex = 0;
        row.append(el('span', { class: 'num', text: String(i + 1), 'aria-hidden': 'true' }), el('div', { class: 'code' }, el('span', { class: 'ln' }, colourFor(path, line.t))));
        if (line.n) row.append(el('p', { class: 'note', text: (line.how === 'guess' ? 'A guess: ' : '') + line.n }));
        sheet.append(row);
      });
      exp.replaceChildren(
        el('h3', { id: 'explain-title', text: `Explained ${res.explained} of ${res.counted} lines` }),
        el('p', { class: 'hint', text: 'Stanza has no server and no AI reading your file. It matches each line against the notes it writes for its own files, first by the whole line and then by the name before the colon. A note marked "A guess" is the usual meaning of that name, which can differ in your file. A line with no note is one Stanza has not met.' }),
        sheet
      );
      exp.hidden = false;
      exp.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    explainBtn.addEventListener('click', doExplain);

    function jumpIn(path, n) {
      const lines = ta.value.split('\n');
      let start = 0;
      for (let i = 0; i < n - 1 && i < lines.length; i++) start += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(start, start + (lines[n - 1] || '').length);
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
      ta.scrollTop = Math.max(0, (n - 4) * lh);
      ta.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }

    function doCheck() {
      dryTimers.forEach(clearInterval);
      dryTimers = [];
      const text = ta.value.replace(/\r\n?/g, '\n');
      msg.textContent = '';
      if (!text.trim()) {
        out.hidden = true;
        msg.textContent = 'Paste a file first, or open one with the file button.';
        return;
      }
      if (text.length > 300000) {
        out.hidden = true;
        msg.textContent = 'That file is over 300 KB, which is more than this checker is built for.';
        return;
      }
      const picked = kind.value === 'auto' ? detectKind(text, file.files[0] && file.files[0].name) : kind.value;
      if (!picked) {
        out.hidden = true;
        msg.textContent = 'Stanza could not tell what kind of file this is. Pick the kind from the list and check again.';
        kind.focus();
        return;
      }
      const spec = CHECK_KINDS.find((k) => k[0] === picked);
      const fileName = file.files[0] ? file.files[0].name : '';
      const path = kind.value === 'auto' && fileName && picked !== 'tasks' && picked !== 'groovy' && picked !== 'workflow' && picked !== 'dependabot' && picked !== 'dockerfile' && picked !== 'dockerignore' && picked !== 'nginx' && picked !== 'argocd' && picked !== 'k8s' && !/^helm|^kustomize$|^prom|^alertmanager$|^grafana/.test(picked) ? fileName : spec[2];
      const files = [{ path, lines: text.replace(/\n$/, '').split('\n').map((t) => ({ t })) }];
      let res;
      try {
        res = Tester.test(files);
      } catch (err) {
        out.hidden = true;
        msg.textContent = 'The checker could not read this file: ' + err.message;
        return;
      }
      const label = kind.value === 'auto' ? `Detected: ${spec[1]}. ` : '';
      out.replaceChildren(
        el('div', { class: 'test-head' }, el('div', {}, el('h3', { id: 'check-title', text: 'Results' }), el('p', { text: label + 'Checked in your browser. Nothing was uploaded.' }))),
        ...resultsNodes(res, files, jumpIn, true)
      );
      out.hidden = false;
      out.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }

    run.addEventListener('click', doCheck);
    clear.addEventListener('click', () => {
      ta.value = '';
      file.value = '';
      kind.value = 'auto';
      out.hidden = true;
      exp.hidden = true;
      msg.textContent = '';
      ta.focus();
    });
    sample.addEventListener('click', () => {
      ta.value = CHECK_EXAMPLE;
      kind.value = 'auto';
      file.value = '';
      doCheck();
    });
    file.addEventListener('change', () => {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 300000) {
        msg.textContent = 'That file is over 300 KB, which is more than this checker is built for.';
        return;
      }
      const r = new FileReader();
      r.onload = () => {
        ta.value = String(r.result);
        doCheck();
      };
      r.readAsText(f);
    });

    box.append(
      el('h2', { text: 'Check my own file' }),
      el('p', { class: 'lede', text: 'Already have a config? Paste it here and Stanza will read it the same way it reads its own: syntax, missing pieces, risky settings, and a simulated dry run of what the real tool would do. Your file never leaves this page, because Stanza has no server.' }),
      el('div', { class: 'field' }, el('label', { for: 'check-kind', text: 'What kind of file is it?' }), kind),
      el('div', { class: 'field' }, el('label', { for: 'check-text', text: 'Your file' }), ta, el('p', { class: 'hint', id: 'check-hint', text: 'It is checked on its own, so a reference to something defined in another file (a variable, a resource) shows as a note, not an error.' })),
      el('div', { class: 'field' }, el('label', { for: 'check-file', text: 'Or open a file from your computer' }), file),
      el('div', { class: 'check-actions' }, run, explainBtn, sample, clear),
      msg,
      out,
      exp
    );
  }


  /* ---------- Update loop ---------- */

  function setButtons(on) {
    $('#copy').disabled = !on;
    $('#download').disabled = !on;
    $('#download-all').disabled = !on;
    $('#download-all').hidden = !on || !currentFiles || currentFiles.length < 2;
    $('#test').disabled = !on;
    $('#study').disabled = !on;
  }

  // A field with showIf is only shown when another answer has one of the listed values.
  function applyShowIf(values) {
    for (const f of allFields()) {
      if (!f.showIf) continue;
      document.getElementById(`w-${f.id}`).hidden = !f.showIf.in.includes(values[f.showIf.field]);
    }
    // A group whose fields are all hidden would show a lonely heading, so hide the group too.
    for (const group of tool.groups) {
      const box = document.querySelector(`[data-first-field="${group.fields[0].id}"]`);
      if (box) box.hidden = group.fields.every((f) => document.getElementById(`w-${f.id}`).hidden);
    }
  }

  function update() {
    const values = readValues();
    saveAnswers(values);
    applyShowIf(values);
    const errors = tool.validate(values);
    showErrors(errors);

    const errorCount = Object.keys(errors).length;
    if (errorCount) {
      currentFiles = null;
      renderEmpty();
      setButtons(false);
      setStatus(errorCount, null, 0);
      renderTest(false);
      return;
    }

    // An edit made by you flashes what changed. Opening a tool or a tab replays the reveal instead.
    const userEdit = !compileNext;
    currentValues = values;
    currentFiles = tool.build(values);
    if (!currentFiles.some((f) => f.path === activePath)) activePath = currentFiles[0].path;
    let changed = null;
    for (const f of currentFiles) {
      const text = textOf(f);
      const before = prevText[f.path];
      if (userEdit && before !== undefined && before !== text) {
        if (f.path === activePath) changed = changedLines(before, f.lines);
        else changedTabs.add(f.path);
      }
      prevText[f.path] = text;
    }
    showActiveFile(changed);
    renderRun(values);
    setButtons(true);
    renderTest(false);
  }

  /* ---------- Copy and download ---------- */

  const textOf = (file) => file.lines.map((l) => l.t).join('\n') + '\n';
  const activeFile = () => currentFiles.find((f) => f.path === activePath);

  function say(message) {
    $('#status').textContent = message;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Older browsers, or a page opened straight from disk.
      const box = el('textarea', { value: text });
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.append(box);
      box.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      box.remove();
      return ok;
    }
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function wireButtons() {
    // Fill in the icons that sit inside the toolbar buttons.
    document.querySelectorAll('[data-icon]').forEach((node) => node.replaceChildren(icon(node.dataset.icon)));

    $('#test').addEventListener('click', () => {
      testOpen = !testOpen;
      renderTest(true);
      if (testOpen) $('#testpanel').scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    });

    const shareBtn = $('#share');
    const shareLabel = shareBtn.querySelector('.label');
    let shareTimer;
    shareBtn.addEventListener('click', async () => {
      const ok = await copyText(shareUrl());
      clearTimeout(shareTimer);
      shareLabel.textContent = ok ? 'Link copied' : 'Copy failed';
      say(ok ? 'A link with your answers is on the clipboard.' : 'Could not copy the link.');
      shareTimer = setTimeout(() => (shareLabel.textContent = 'Share'), 1800);
    });

    const copyBtn = $('#copy');
    const copyLabel = copyBtn.querySelector('.label');
    let timer;

    copyBtn.addEventListener('click', async () => {
      if (!currentFiles) return;
      const ok = await copyText(textOf(activeFile()));
      copyLabel.textContent = ok ? 'Copied' : 'Copy failed';
      say(ok ? 'Copied to clipboard.' : 'Copy failed. Use Download instead.');
      clearTimeout(timer);
      timer = setTimeout(() => {
        copyLabel.textContent = 'Copy';
      }, 1800);
    });

    $('#download').addEventListener('click', () => {
      if (!currentFiles) return;
      const file = activeFile();
      const name = file.path.split('/').pop();
      // A name with no ending, such as Jenkinsfile, must not be given a .txt by the browser.
      const type = name.includes('.') ? 'text/plain' : 'application/octet-stream';
      saveBlob(new Blob([textOf(file)], { type }), name);
      say(`Downloaded ${name}.`);
    });

    $('#study').addEventListener('click', () => {
      if (!currentFiles) return;
      const md = Study.make({ suite, tool, files: currentFiles, run: typeof tool.run === 'function' ? tool.run(currentValues) : tool.run, values: currentValues });
      const name = `${suite.id}-${tool.id}-study-notes.md`;
      saveBlob(new Blob([md], { type: 'text/markdown' }), name);
      say(`Downloaded ${name}. Open it in any text editor, or convert it to a PDF.`);
    });

    $('#download-all').addEventListener('click', () => {
      if (!currentFiles) return;
      const bytes = makeZip(currentFiles.map((f) => ({ path: f.path, text: textOf(f) })));
      const name = tool.zipName ? tool.zipName(currentValues) : `${tool.id}.zip`;
      saveBlob(new Blob([bytes], { type: 'application/zip' }), name);
      say(`Downloaded ${name}.`);
    });

    // Notes on or off. The choice is remembered.
    const notesBtn = $('#notes');
    const setNotes = (on) => {
      notesBtn.setAttribute('aria-pressed', String(on));
      $('#sheet').classList.toggle('no-notes', !on);
    };
    setNotes(store.get('stanza-notes') !== 'off');
    notesBtn.addEventListener('click', () => {
      const on = notesBtn.getAttribute('aria-pressed') !== 'true';
      setNotes(on);
      store.set('stanza-notes', on ? 'on' : 'off');
    });

    // One handler for every "copy this command" button in the terminal.
    $('#run').addEventListener('click', async (e) => {
      const btn = e.target.closest('.copy-cmd');
      if (!btn) return;
      const ok = await copyText(btn.dataset.cmd);
      say(ok ? 'Command copied.' : 'Copy failed. Select the command and copy it by hand.');
      if (!ok) return;
      btn.dataset.done = 'true';
      btn.replaceChildren(icon('check'));
      setTimeout(() => {
        delete btn.dataset.done;
        btn.replaceChildren(icon('copy'));
      }, 1500);
    });
  }

  /* ---------- Jump to: Ctrl+K opens a quick list of every generator ---------- */

  function wirePalette() {
    const dlg = $('#palette');
    const input = $('#pal-q');
    const list = $('#pal-list');
    const jump = $('#jump');
    if (typeof dlg.showModal !== 'function') {
      jump.hidden = true;
      return;
    }

    $('#kbd').dataset.key = /Mac|iPhone|iPad/.test(navigator.platform || '') ? 'Cmd K' : 'Ctrl K';

    const items = SUITES.flatMap((s) =>
      s.tools.length
        ? [
            ...s.tools.map((t) => ({ s, label: t.label, sub: s.label, href: hrefFor(s, t) })),
            ...(s.references || []).map((r) => ({ s, label: r.label, sub: `${s.label} reference`, href: `#/${s.id}/${r.id}` })),
          ]
        : [{ s, label: s.label, sub: 'planned', href: hrefFor(s) }]
    );
    let shown = items;
    let active = 0;

    function mark() {
      [...list.children].forEach((li, i) => {
        if (li.getAttribute('role') !== 'option') return;
        li.setAttribute('aria-selected', String(i === active));
        if (i === active) li.scrollIntoView({ block: 'nearest' });
      });
      input.setAttribute('aria-activedescendant', shown.length ? `pal-${active}` : '');
    }

    function go(it) {
      dlg.close();
      if (location.hash !== it.href) location.hash = it.href;
    }

    function draw() {
      list.replaceChildren();
      if (!shown.length) {
        list.append(el('li', { class: 'none', text: 'Nothing matches. Try inventory, playbook, role, commands, modules or terraform.' }));
      }
      shown.forEach((it, i) => {
        const li = el('li', { class: 'opt', id: `pal-${i}`, role: 'option' });
        li.append(
          el('img', { src: it.s.icon, alt: '', width: 18, height: 18 }),
          el('span', { class: 'lab', text: it.label }),
          el('span', { class: 'sub', text: it.sub })
        );
        li.addEventListener('mousemove', () => {
          if (active !== i) {
            active = i;
            mark();
          }
        });
        li.addEventListener('click', () => go(it));
        list.append(li);
      });
      mark();
    }

    function filter() {
      const q = input.value.trim().toLowerCase();
      shown = items.filter((it) => `${it.sub} ${it.label}`.toLowerCase().includes(q));
      active = 0;
      draw();
    }

    function open() {
      input.value = '';
      filter();
      dlg.showModal();
      input.focus();
    }

    jump.addEventListener('click', open);
    input.addEventListener('input', filter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!shown.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
        mark();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (shown[active]) go(shown[active]);
      }
    });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement ? document.activeElement.tagName : '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dlg.open) dlg.close();
        else open();
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing && !dlg.open) {
        e.preventDefault();
        open();
      }
    });
  }

  /* ---------- Start ---------- */

  wireTheme();
  wireButtons();
  wirePalette();
  wireTabFade();
  $('#form').addEventListener('input', update);
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  window.addEventListener('hashchange', route);
  placeTabs();
  if (wideTabs.addEventListener) wideTabs.addEventListener('change', () => { placeTabs(); updateTabFade(); });
  route();

  // Work offline after the first visit. Only runs over https or localhost.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
