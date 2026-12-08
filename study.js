'use strict';

/*
  study.js — turns a generated config into a Markdown study sheet.

  Everything is built from what the page already knows: the answers, the
  files with their margin notes, and the "run it" commands. Nothing is sent
  anywhere. The result opens in any text editor and converts cleanly to PDF.
*/

const Study = (() => {
  const SECRETISH = /(pass(word)?|secret|token|api[_-]?key|private[_-]?key|webhook)/i;

  const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const code = (s) => '`' + String(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`';
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function settings(tool, values) {
    const rows = [];
    for (const g of tool.groups || []) {
      for (const f of g.fields || []) {
        if (f.showIf && !f.showIf.in.includes(values[f.showIf.field])) continue;
        let v = values[f.id];
        if (v === undefined || v === '') continue;
        if (f.type === 'check') v = v ? 'Yes' : 'No';
        else if (f.type === 'select') {
          const o = (f.options || []).find((x) => (Array.isArray(x) ? x[0] : x.value ?? x) === v);
          v = o ? (Array.isArray(o) ? o[1] : o.label ?? o) : v;
        } else if (f.type === 'area') v = String(v).split('\n').map((x) => x.trim()).filter(Boolean).join(', ');
        if (SECRETISH.test(f.id) || SECRETISH.test(f.label || '')) v = '(not shown)';
        rows.push([f.label || f.id, String(v)]);
      }
    }
    return rows;
  }

  function fenceFor(text) {
    return /`{3}/.test(text) ? '~~~~' : '```';
  }

  // Pick up to n notes spread over the file, for the practice questions.
  function pick(items, n) {
    if (items.length <= n) return items;
    const out = [];
    for (let i = 0; i < n; i++) out.push(items[Math.floor((i * items.length) / n)]);
    return out;
  }

  function make({ suite, tool, files, run, values, date }) {
    const out = [];
    const L = (s = '') => out.push(s);
    const when = date || new Date().toISOString().slice(0, 10);

    L(`# ${tool.title || tool.label}: study notes`);
    L();
    L(`*Made by Stanza on ${when}. Suite: ${suite ? suite.label : ''}. These notes were written in your browser and were not sent anywhere.*`);
    L();
    if (tool.intro) {
      L('## 1. What this is');
      L();
      L(tool.intro);
      L();
    }

    const set = settings(tool, values || {});
    if (set.length) {
      L('## 2. The choices you made');
      L();
      L('| Choice | Your answer |');
      L('|---|---|');
      for (const [k, v] of set) L(`| ${cell(k)} | ${cell(clip(v, 90))} |`);
      L();
    }

    L('## 3. The files, line by line');
    L();
    L('Each table lists only the lines that have a note. The full file is in the code block above its table.');
    L();
    const questions = [];
    for (const f of files) {
      const text = f.lines.map((l) => l.t).join('\n');
      const fence = fenceFor(text);
      L(`### ${f.path}`);
      L();
      L(fence);
      L(text);
      L(fence);
      L();
      const noted = f.lines.map((l, i) => ({ n: i + 1, t: l.t, note: l.n })).filter((x) => x.note);
      if (noted.length) {
        L('| Line | Code | What it does and why |');
        L('|---:|---|---|');
        for (const x of noted) L(`| ${x.n} | ${code(clip(x.t.trim(), 70))} | ${cell(x.note)} |`);
        L();
        for (const x of noted) questions.push({ file: f.path, ...x });
      } else {
        L('*This file has no margin notes.*');
        L();
      }
    }

    if (run) {
      L('## 4. How to run it');
      L();
      if (run.where) {
        L(run.where);
        L();
      }
      if (run.commands && run.commands.length) {
        L('| Command | What it does |');
        L('|---|---|');
        for (const c of run.commands) L(`| ${code(clip(c.cmd, 110))} | ${cell(c.what)} |`);
        L();
      }
      if (run.flags && run.flags.length) {
        L('### Flags and words used');
        L();
        L('| Flag or word | Meaning |');
        L('|---|---|');
        for (const f of run.flags) L(`| ${code(f.flag)} | ${cell(f.meaning)} |`);
        L();
      }
    }

    const qs = pick(questions, 5);
    if (qs.length) {
      L('## 5. Test yourself');
      L();
      L('Cover the answers, then say what each line does and why it is there.');
      L();
      qs.forEach((q, i) => L(`${i + 1}. In \`${q.file}\`, line ${q.n}: ${code(clip(q.t.trim(), 70))}`));
      L();
      L('### Answers');
      L();
      qs.forEach((q, i) => L(`${i + 1}. ${q.note}`));
      L();
    }

    L('## 6. Before you rely on it');
    L();
    L('- Stanza checks these files and simulates what the tool would do. It never ran them on a real machine, so test in a lab first.');
    L('- Image, action and package versions go out of date. Look up the current ones before a real deployment.');
    L('- Keep passwords, tokens and keys out of files. Read them from a hidden prompt or a secret store, and revoke a token when you are done with it.');
    L('- Read each file once more yourself. Knowing why a line is there is the point of these notes.');
    L();
    return out.join('\n');
  }

  return { make };
})();

if (typeof module !== 'undefined') module.exports = { Study };
