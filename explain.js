'use strict';

/*
  explain.js — "Explain my config".

  Stanza has no server and no AI to read your file. What it does have is a
  margin note for every line it generates, in nine tool families. This module
  collects those notes once, then matches the lines of a pasted file against
  them: first by the exact line, then by the line's name (the key before the
  colon, or the first word). Lines it cannot match are left unexplained, and
  the page says so. A note matched by name is a good guess, not a promise.
*/

const Explain = (() => {
  let index = null;

  // Which kind of file is this? Path first, then what the text looks like.
  // The same function reads Stanza's own files and yours, so they line up.
  const family = (path, text = '') => {
    const b = String(path).split('/').pop();
    if (b === 'Dockerfile' || /^Dockerfile\./.test(b) || /\.dockerfile$/i.test(b)) return 'docker';
    if (b === 'Jenkinsfile' || /\.groovy$/.test(b)) return 'groovy';
    if (b === '.dockerignore' || b === '.gitignore') return 'ignore';
    if (b === '.env' || /^\.env/.test(b)) return 'env';
    if (b === 'Chart.yaml') return 'chart';
    if (/^values(-[\w.-]+)?\.ya?ml$/.test(b)) return 'values';
    const m = /\.([A-Za-z0-9]+)$/.exec(b);
    const e = m ? m[1].toLowerCase() : '';
    if (e === 'yml' || e === 'yaml') {
      const t = String(text);
      if (/^kind:\s*Kustomization\b/m.test(t)) return 'kustomize';
      if (/^apiVersion:\s*argoproj\.io\//m.test(t)) return 'argocd';
      if (/\{\{/.test(t) && /^(apiVersion|kind):/m.test(t)) return 'helmtpl';
      if (/^apiVersion:\s*\S/m.test(t) && /^kind:\s*\S/m.test(t)) return 'k8s';
      if (/^scrape_configs\s*:/m.test(t)) return 'prom';
      if (/^groups\s*:/m.test(t) && /^\s*-?\s*(alert|record)\s*:/m.test(t)) return 'rules';
      if (/^receivers\s*:/m.test(t) && /^route\s*:/m.test(t)) return 'am';
      if (/^apiVersion:\s*1\s*$/m.test(t)) return 'grafana';
      if (/^services\s*:/m.test(t)) return 'compose';
      if (/^jobs\s*:/m.test(t) && /^['"]?on['"]?\s*:/m.test(t)) return 'workflow';
      if (/^updates\s*:/m.test(t)) return 'dependabot';
      if (/^jenkins\s*:/m.test(t)) return 'jcasc';
      if (/^\s*-\s+(name|hosts|import_playbook|include_tasks)\s*:/m.test(t)) return 'ansible';
      return 'yaml';
    }
    return e || 'other';
  };

  const COMMENT = { yaml: '#', compose: '#', k8s: '#', prom: '#', rules: '#', am: '#', grafana: '#', workflow: '#', dependabot: '#', jcasc: '#', ansible: '#', kustomize: '#', argocd: '#', helmtpl: '#', chart: '#', values: '#', sh: '#', docker: '#', groovy: '//', tf: '#', env: '#', ini: '#', cfg: '#', conf: '#', ignore: '#', other: '#', tfvars: '#', txt: '#', tpl: '#' };

  function keyOf(trimmed) {
    const m = /^(?:-\s+)?("?[^\s:="#{(\[]+"?:?)/.exec(trimmed);
    return m ? m[1] : '';
  }

  const bump = (map, k, note) => {
    let m = map.get(k);
    if (!m) map.set(k, (m = new Map()));
    m.set(note, (m.get(note) || 0) + 1);
  };

  function variants(tool) {
    const base = {};
    for (const g of tool.groups || []) for (const f of g.fields || []) base[f.id] = f.default;
    const out = [base];
    for (const g of tool.groups || []) {
      for (const f of g.fields || []) {
        if (f.type === 'check') out.push({ ...base, [f.id]: !base[f.id] });
        if (f.type === 'select') for (const o of f.options || []) out.push({ ...base, [f.id]: Array.isArray(o) ? o[0] : o.value ?? o });
      }
    }
    return out;
  }

  function build(suites) {
    const exact = new Map();
    const keyed = new Map();
    for (const s of suites) {
      for (const tool of s.tools || []) {
        if (!tool.build) continue;
        for (const v of variants(tool)) {
          let files;
          try {
            if (Object.keys(tool.validate(v)).length) continue;
            files = tool.build(v);
          } catch (e) {
            continue;
          }
          for (const f of files) {
            const fam = family(f.path, f.lines.map((x) => x.t).join('\n'));
            for (const l of f.lines) {
              if (!l.n) continue;
              const t = l.t.trim();
              if (!t) continue;
              bump(exact, fam + '\u0000' + t, l.n);
              const k = keyOf(t);
              if (k) bump(keyed, fam + '\u0000' + k, l.n);
            }
          }
        }
      }
    }
    return { exact, keyed };
  }

  const top = (m) => {
    let best = null;
    let bestN = 0;
    let total = 0;
    for (const [note, n] of m) {
      total += n;
      if (n > bestN) { best = note; bestN = n; }
    }
    return { note: best, share: bestN / total };
  };

  function explain(path, text, suites) {
    if (!index) index = build(suites);
    const fam = family(path, text);
    const cm = COMMENT[fam] || '#';
    const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
    let explained = 0;
    let counted = 0;
    const rows = lines.map((t) => {
      const s = t.trim();
      if (!s) return { t, n: null, how: 'blank' };
      counted++;
      if (s.startsWith(cm) && !s.startsWith('#!')) { explained++; return { t, n: 'A comment. The tool ignores it. It is there for people to read.', how: 'comment' }; }
      if (s.startsWith('#!')) { explained++; return { t, n: 'Tells the system which program runs this file.', how: 'rule' }; }
      const ex = index.exact.get(fam + '\u0000' + s);
      if (ex) { const { note, share } = top(ex); explained++; return { t, n: note, how: share >= 0.6 ? 'exact' : 'guess' }; }
      const k = keyOf(s);
      const km = k && index.keyed.get(fam + '\u0000' + k);
      if (km) {
        const { note, share } = top(km);
        explained++;
        return { t, n: note, how: share >= 0.6 ? 'name' : 'guess' };
      }
      return { t, n: null, how: 'none' };
    });
    return { rows, explained, counted };
  }

  return { explain, family };
})();

if (typeof module !== 'undefined') module.exports = { Explain };
