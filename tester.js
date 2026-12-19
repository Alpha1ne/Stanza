'use strict';

/*
  tester.js — the Test button's brain.

  Stanza has no server, so it cannot run Ansible, Terraform or Jenkins for real.
  Instead this file does two honest things with the files a generator made:

    1. CHECKS: reads each file and looks for mistakes (bad YAML, unbalanced
       braces, a variable nobody declared, a risky setting).
    2. DRY RUN: walks through the files and shows, step by step, what the real
       tool would do. It is a simulation. Nothing is executed or sent anywhere.

  Tester.test(files) takes [{ path, lines: [{ t }] }] and returns
    { checks: [{ file, level: 'pass'|'warn'|'error'|'info', name, detail, line }],
      runs:   [{ title, note, lines: [{ t, cls }] }],
      counts: { pass, warn, error, info } }
*/

const Tester = (() => {
  /* ---------------------------------------------------------------- *
   *  A small YAML reader (the block style that Stanza writes)
   * ---------------------------------------------------------------- */

  const L = '__line';
  const withLine = (v, n) => {
    if (v && typeof v === 'object') Object.defineProperty(v, L, { value: n, enumerable: false, configurable: true });
    return v;
  };
  const lineOf = (v) => (v && typeof v === 'object' && v[L]) || 0;

  function stripComment(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '\\' && q === '"') i++;
        else if (c === q) q = null;
      } else if (c === '"' || c === "'") {
        if (i === 0 || /[\s:\[{,-]/.test(s[i - 1])) q = c;
      } else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
        return s.slice(0, i);
      }
    }
    return s;
  }

  // Split "key: rest" at the first colon that is outside quotes, brackets and {{ }}.
  function splitKey(s) {
    let q = null;
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '\\' && q === '"') i++;
        else if (c === q) q = null;
        continue;
      }
      if ((c === '"' || c === "'") && i === 0) {
        q = c;
        continue;
      }
      if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      else if (c === ':' && depth <= 0 && (i === s.length - 1 || s[i + 1] === ' ')) {
        let key = s.slice(0, i).trim();
        if (!key) return null;
        if ((key[0] === '"' && key.endsWith('"')) || (key[0] === "'" && key.endsWith("'"))) key = key.slice(1, -1);
        return [key, s.slice(i + 1).trim()];
      }
    }
    return null;
  }

  function splitFlat(s) {
    const out = [];
    let depth = 0;
    let q = null;
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        cur += c;
        if (c === '\\' && q === '"') cur += s[++i] || '';
        else if (c === q) q = null;
        continue;
      }
      if (c === '"' || c === "'") q = c;
      if (c === '[' || c === '{') depth++;
      if (c === ']' || c === '}') depth--;
      if (c === ',' && depth === 0) {
        out.push(cur.trim());
        cur = '';
      } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function scalar(raw, n, errors) {
    const s = raw.trim();
    if (s === '') return null;
    if (s[0] === '"') {
      if (!/^"(?:[^"\\]|\\.)*"$/.test(s)) errors.push({ line: n, msg: 'A double quote is opened but not closed correctly.' });
      return s.slice(1, -1);
    }
    if (s[0] === "'") {
      if (!/^'(?:[^']|'')*'$/.test(s)) errors.push({ line: n, msg: 'A single quote is opened but not closed correctly.' });
      return s.slice(1, -1).replace(/''/g, "'");
    }
    if (s[0] === '[') {
      if (!s.endsWith(']')) {
        errors.push({ line: n, msg: 'A [ list is not closed with ].' });
        return [];
      }
      return withLine(splitFlat(s.slice(1, -1)).map((x) => scalar(x, n, errors)), n);
    }
    if (s[0] === '{' && !s.startsWith('{{')) {
      if (!s.endsWith('}')) {
        errors.push({ line: n, msg: 'A { map is not closed with }.' });
        return {};
      }
      const o = {};
      for (const part of splitFlat(s.slice(1, -1))) {
        const kv = splitKey(part);
        if (kv) o[kv[0]] = scalar(kv[1], n, errors);
      }
      return withLine(o, n);
    }
    if (s === 'true' || s === 'false') return s === 'true';
    if (s === 'null' || s === '~') return null;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    return s;
  }

  function parseYaml(text) {
    const errors = [];
    const raw = text.split('\n');
    const toks = [];
    for (let i = 0; i < raw.length; i++) {
      const line = raw[i].replace(/\r$/, '');
      if (/^ *\t/.test(line)) errors.push({ line: i + 1, msg: 'A tab is used for indentation. YAML allows spaces only.' });
      const body = stripComment(line);
      if (!body.trim() || body.trim() === '---' || body.trim() === '...') continue;
      const indent = body.match(/^ */)[0].length;
      const tok = { indent, s: body.trim(), n: i + 1 };
      // A block scalar (| or >) swallows the more-indented lines that follow it.
      if (/(^|:\s|-\s)[|>][+-]?$/.test(tok.s)) {
        const parts = [];
        let j = i + 1;
        while (j < raw.length && (raw[j].trim() === '' || raw[j].match(/^ */)[0].length > indent)) {
          parts.push(raw[j].trim());
          j++;
        }
        tok.block = parts.join('\n').trim();
        tok.s = tok.s.replace(/[|>][+-]?$/, '').trimEnd();
        if (tok.s.endsWith(':')) tok.s += ' ';
        i = j - 1;
      }
      toks.push(tok);
    }

    let pos = 0;

    function parseBlock(indent) {
      const t = toks[pos];
      if (!t) return null;
      if (t.s === '-' || t.s.startsWith('- ')) return parseList(t.indent);
      if (splitKey(t.s)) return parseMap(t.indent);
      pos++;
      return scalar(t.s, t.n, errors);
    }

    function parseMap(indent) {
      const obj = withLine({}, toks[pos].n);
      while (pos < toks.length) {
        const t = toks[pos];
        if (t.indent < indent) break;
        if (t.indent > indent) {
          errors.push({ line: t.n, msg: 'This line is indented more than the lines around it.' });
          pos++;
          continue;
        }
        if (t.s === '-' || t.s.startsWith('- ')) break;
        const kv = splitKey(t.s);
        if (!kv) {
          errors.push({ line: t.n, msg: 'Expected "name: value" here but found no colon.' });
          pos++;
          continue;
        }
        const [key, rest] = kv;
        if (Object.prototype.hasOwnProperty.call(obj, key)) errors.push({ line: t.n, msg: `The key "${key}" appears twice in the same map.` });
        pos++;
        let value;
        if (t.block !== undefined && rest === '') {
          value = t.block;
        } else if (rest === '') {
          const nx = toks[pos];
          if (nx && nx.indent > indent) value = parseBlock(nx.indent);
          else if (nx && nx.indent === indent && (nx.s === '-' || nx.s.startsWith('- '))) value = parseList(indent);
          else value = null;
        } else {
          value = scalar(rest, t.n, errors);
        }
        obj[key] = value;
        if (value && typeof value === 'object' && !lineOf(value)) withLine(value, t.n);
        Object.defineProperty(obj, '__lines', { value: Object.assign(obj.__lines || {}, { [key]: t.n }), enumerable: false, configurable: true });
      }
      return obj;
    }

    function parseList(indent) {
      const arr = withLine([], toks[pos].n);
      while (pos < toks.length) {
        const t = toks[pos];
        if (t.indent < indent) break;
        if (t.indent > indent) {
          errors.push({ line: t.n, msg: 'This line is indented more than the lines around it.' });
          pos++;
          continue;
        }
        if (!(t.s === '-' || t.s.startsWith('- '))) break;
        const content = t.s === '-' ? '' : t.s.slice(2).trimStart();
        if (content === '') {
          pos++;
          const nx = toks[pos];
          arr.push(nx && nx.indent > indent ? parseBlock(nx.indent) : null);
        } else if (splitKey(content)) {
          // "- key: value": the rest of this item's keys line up with "key".
          const offset = t.s.length - content.length;
          toks[pos] = { indent: indent + offset, s: content, n: t.n, block: t.block };
          arr.push(parseMap(indent + offset));
        } else {
          pos++;
          arr.push(scalar(content, t.n, errors));
        }
      }
      return arr;
    }

    let value = null;
    if (toks.length) {
      value = parseBlock(toks[0].indent);
      while (pos < toks.length) {
        errors.push({ line: toks[pos].n, msg: 'This line does not fit the structure above it. Check its indentation.' });
        pos++;
      }
    }
    return { value, errors };
  }

  /* ---------------------------------------------------------------- *
   *  Helpers shared by the checkers
   * ---------------------------------------------------------------- */

  const textOf = (f) => f.lines.map((l) => l.t).join('\n');
  const isArr = Array.isArray;
  const isObj = (v) => v && typeof v === 'object' && !isArr(v);
  const base = (p) => p.split('/').pop();

  const SECRET_NAME = /(pass(word)?|passwd|secret|token|api[_-]?key|private[_-]?key)/i;
  const PLACEHOLDER = /^(\$\{.*\}|\{\{.*\}\}|\$\w+|.*change-me.*|.*your-.*|.*paste-.*|)$/i;

  /* ---------------------------------------------------------------- *
   *  Ansible: playbooks, roles, inventory, config, ad-hoc
   * ---------------------------------------------------------------- */

  const TASK_KEYWORDS = new Set([
    'name', 'become', 'become_user', 'become_method', 'when', 'loop', 'with_items', 'with_dict', 'with_fileglob', 'register',
    'notify', 'tags', 'vars', 'ignore_errors', 'ignore_unreachable', 'changed_when', 'failed_when', 'delegate_to', 'args',
    'environment', 'no_log', 'until', 'retries', 'delay', 'block', 'rescue', 'always', 'check_mode', 'diff', 'run_once',
    'listen', 'loop_control', 'throttle', 'async', 'poll', 'connection', 'any_errors_fatal', 'delegate_facts',
    'module_defaults', 'collections', 'local_action', 'action', 'timeout', 'remote_user', 'port', 'vars_files', 'debugger',
  ]);

  const ANSIBLE_MODULES = (() => {
    const set = new Set();
    try {
      const groups = typeof MODULE_GROUPS !== 'undefined' ? MODULE_GROUPS : require('./modules.js').MODULE_GROUPS;
      for (const g of groups) for (const c of g.commands) for (const m of c.cmd.match(/\bansible\.[a-z]+\.[a-z_]+/g) || []) set.add(m);
    } catch (e) {
      /* the list is optional */
    }
    return set;
  })();

  // In check mode these modules only look, so they report "ok" instead of "changed".
  const READ_ONLY = new Set(['ping', 'debug', 'setup', 'stat', 'assert', 'fail', 'meta', 'wait_for', 'find', 'slurp', 'uri', 'service_facts', 'package_facts', 'gather_facts', 'set_fact', 'include_vars', 'getent']);

  function moduleOf(task) {
    if (task.local_action) return 'local_action';
    for (const k of Object.keys(task)) if (!TASK_KEYWORDS.has(k)) return k;
    return null;
  }

  function parseIni(text) {
    const sections = [];
    let cur = { name: null, items: [], line: 0 };
    sections.push(cur);
    text.split('\n').forEach((raw, i) => {
      const s = raw.replace(/\r$/, '').trim();
      if (!s || s[0] === '#' || s[0] === ';') return;
      const m = s.match(/^\[([^\]]+)\]$/);
      if (m) {
        cur = { name: m[1], items: [], line: i + 1 };
        sections.push(cur);
      } else cur.items.push({ s, n: i + 1 });
    });
    return sections;
  }

  function inventoryOf(files) {
    const f = files.find((x) => base(x.path) === 'inventory.ini');
    if (!f) return null;
    const groups = {};
    const kids = {};
    for (const sec of parseIni(textOf(f))) {
      if (!sec.name) continue;
      const mc = sec.name.match(/^(.+):children$/);
      if (mc) kids[mc[1]] = sec.items.map((i) => i.s);
      else if (/:vars$/.test(sec.name)) continue;
      else groups[sec.name] = sec.items.map((i) => i.s.split(/\s+/)[0]);
    }
    const hostsOf = (g, seen = new Set()) => {
      if (g === 'all') return [...new Set(Object.values(groups).flat())];
      if (seen.has(g)) return [];
      seen.add(g);
      return [...(groups[g] || []), ...(kids[g] || []).flatMap((k) => hostsOf(k, seen))];
    };
    return { groups, kids, hostsOf };
  }

  function checkInventory(file, out) {
    const text = textOf(file);
    const secs = parseIni(text);
    const names = new Set(secs.filter((s) => s.name).map((s) => s.name));
    const groupNames = new Set([...names].filter((n) => !/:(children|vars)$/.test(n)));
    let hostCount = 0;
    const seenHosts = new Map();
    let bad = null;
    for (const sec of secs) {
      if (!sec.name) {
        if (sec.items.length && !bad) bad = { n: sec.items[0].n, d: 'This line is above every [group]. Put hosts under a [group] heading.' };
        continue;
      }
      if (/:vars$/.test(sec.name)) {
        for (const i of sec.items) if (!/^[A-Za-z_][\w]*\s*=/.test(i.s) && !bad) bad = { n: i.n, d: 'Variables must look like name=value.' };
        continue;
      }
      if (/:children$/.test(sec.name)) {
        for (const i of sec.items) {
          if (!groupNames.has(i.s)) out.push({ file: file.path, level: 'error', name: 'Group exists', detail: `[${sec.name}] lists "${i.s}", but there is no [${i.s}] group.`, line: i.n });
        }
        continue;
      }
      for (const i of sec.items) {
        hostCount++;
        const host = i.s.split(/\s+/)[0];
        if (seenHosts.has(host)) out.push({ file: file.path, level: 'warn', name: 'Unique hosts', detail: `${host} is listed in two groups. That is allowed, but check it is on purpose.`, line: i.n });
        seenHosts.set(host, i.n);
        for (const kv of i.s.split(/\s+/).slice(1)) if (!/^[A-Za-z_]\w*=/.test(kv) && !bad) bad = { n: i.n, d: `"${kv}" is not name=value.` };
      }
    }
    out.push(bad ? { file: file.path, level: 'error', name: 'Inventory syntax', detail: bad.d, line: bad.n } : { file: file.path, level: 'pass', name: 'Inventory syntax', detail: `${groupNames.size} group(s), ${hostCount} host line(s) read correctly.` });
    if (/ansible_(ssh_)?pass(word)?\s*=\s*[^\s{]/.test(text)) out.push({ file: file.path, level: 'warn', name: 'No passwords in the inventory', detail: 'A password is written in plain text. Use SSH keys, or Ansible Vault.' });
    else out.push({ file: file.path, level: 'pass', name: 'No passwords in the inventory', detail: 'Logins use keys, not written passwords.' });
  }

  function checkAnsibleCfg(file, out) {
    const secs = parseIni(textOf(file));
    const def = secs.find((s) => s.name === 'defaults');
    out.push(def ? { file: file.path, level: 'pass', name: '[defaults] section', detail: 'Found.' } : { file: file.path, level: 'warn', name: '[defaults] section', detail: 'Most settings belong under [defaults].' });
    const bad = secs.flatMap((s) => s.items).find((i) => !/^[A-Za-z_]\w*\s*=/.test(i.s));
    out.push(bad ? { file: file.path, level: 'error', name: 'Setting syntax', detail: `"${bad.s}" is not name = value.`, line: bad.n } : { file: file.path, level: 'pass', name: 'Setting syntax', detail: 'Every line is name = value.' });
    const hk = secs.flatMap((s) => s.items).find((i) => /^host_key_checking\s*=\s*false/i.test(i.s));
    if (hk) out.push({ file: file.path, level: 'warn', name: 'Host key checking', detail: 'Turned off. Fine in a lab, but it hides a man-in-the-middle attack. Leave it on for real machines.', line: hk.n });
  }

  function checkTasks(file, tasks, out, ctx, where) {
    let unnamed = 0;
    let shorts = 0;
    for (const t of tasks) {
      if (!isObj(t)) {
        out.push({ file: file.path, level: 'error', name: 'Task shape', detail: 'A task must be a map such as "- name: ...", with a module under it.', line: lineOf(t) });
        continue;
      }
      if (t.block) {
        checkTasks(file, isArr(t.block) ? t.block : [], out, ctx, where);
        continue;
      }
      const mod = moduleOf(t);
      const n = lineOf(t);
      if (!mod) {
        out.push({ file: file.path, level: 'error', name: 'Task has a module', detail: `The task "${t.name || '(no name)'}" does not call any module.`, line: n });
        continue;
      }
      if (!t.name) unnamed++;
      if (ANSIBLE_MODULES.size && /^[a-z_]+$/.test(mod) && !['local_action', 'meta'].includes(mod)) shorts++;
      else if (ANSIBLE_MODULES.size && /^ansible\.builtin\./.test(mod) && !ANSIBLE_MODULES.has(mod)) {
        out.push({ file: file.path, level: 'warn', name: 'Module is known', detail: `${mod} is not in Stanza's module list. It may be misspelled.`, line: n });
      }
      if (/^(ansible\.builtin\.)?(command|shell|raw)$/.test(mod) && !t.changed_when && !(t.args && t.args.creates)) {
        out.push({ file: file.path, level: 'warn', name: 'Safe to repeat', detail: `"${t.name || mod}" uses ${mod} with no changed_when, so it will report "changed" on every run.`, line: n });
      }
      const body = t[mod];
      if (isObj(body)) {
        for (const [k, v] of Object.entries(body)) {
          if (SECRET_NAME.test(k) && typeof v === 'string' && !PLACEHOLDER.test(v) && !/^(no|yes|true|false|present|absent|none)$/i.test(v) && !/(file|path|length|state|hash|encrypt|update|policy|mode)$/i.test(k)) {
            out.push({ file: file.path, level: 'warn', name: 'No secrets in the playbook', detail: `"${k}" holds a plain-text value. Use a variable and Ansible Vault.`, line: n });
          }
        }
      }
      if (t.notify) for (const h of isArr(t.notify) ? t.notify : [t.notify]) ctx.notified.push({ name: h, line: n });
      if (t.register) ctx.registered.add(t.register);
      ctx.tasks.push({ task: t, mod, where });
    }
    if (unnamed) out.push({ file: file.path, level: 'warn', name: 'Tasks have names', detail: `${unnamed} task(s) have no name. Names are what you read in the output.` });
    if (shorts) out.push({ file: file.path, level: 'info', name: 'Full module names', detail: `${shorts} task(s) use a short module name. The full name (ansible.builtin.x) avoids clashes.` });
  }

  function checkAnsibleYaml(file, files, out) {
    const { value, errors } = parseYaml(textOf(file));
    for (const e of errors) out.push({ file: file.path, level: 'error', name: 'YAML syntax', detail: e.msg, line: e.line });
    if (!errors.length) out.push({ file: file.path, level: 'pass', name: 'YAML syntax', detail: 'The file reads as valid YAML.' });
    if (errors.length || value === null) return { parsed: null };

    const ctx = { tasks: [], notified: [], registered: new Set() };
    const info = { plays: [], taskFile: null };

    // A role's defaults/vars file is a plain map.
    if (isObj(value) && /(defaults|vars)\/main\.ya?ml$/.test(file.path)) {
      out.push({ file: file.path, level: 'pass', name: 'Variables read', detail: `${Object.keys(value).length} variable(s) defined.` });
      return { parsed: value, kind: 'vars' };
    }
    if (isObj(value) && /meta\/main\.ya?ml$/.test(file.path)) {
      out.push({ file: file.path, level: value.galaxy_info ? 'pass' : 'warn', name: 'Role metadata', detail: value.galaxy_info ? 'galaxy_info is present.' : 'galaxy_info is missing.' });
      return { parsed: value, kind: 'meta' };
    }
    if (!isArr(value)) return { parsed: value, kind: 'map' };

    const isPlays = value.length && value.every((x) => isObj(x) && ('hosts' in x || 'import_playbook' in x || 'tasks' in x || 'roles' in x || 'pre_tasks' in x || 'post_tasks' in x));
    if (isPlays) {
      for (const play of value) {
        const n = lineOf(play);
        if (!play.hosts && !play.import_playbook) out.push({ file: file.path, level: 'error', name: 'Play has hosts', detail: 'A play needs "hosts:" so Ansible knows where to run.', line: n });
        else out.push({ file: file.path, level: 'pass', name: 'Play has hosts', detail: `"${play.name || play.hosts}" runs on ${play.hosts}.`, line: n });
        const tasks = play.tasks || [];
        const pre = play.pre_tasks || [];
        const post = play.post_tasks || [];
        if (!tasks.length && !play.roles && !pre.length && !post.length) out.push({ file: file.path, level: 'warn', name: 'Play does something', detail: 'This play has no tasks and no roles.', line: n });
        if (isArr(tasks)) checkTasks(file, [...pre, ...tasks, ...post], out, ctx, play);
        if (play.handlers) {
          const names = new Set(play.handlers.map((h) => h.name).concat(play.handlers.map((h) => h.listen).filter(Boolean)));
          for (const nt of ctx.notified) {
            out.push(names.has(nt.name) ? { file: file.path, level: 'pass', name: 'Handler exists', detail: `"${nt.name}" is defined.`, line: nt.line } : { file: file.path, level: 'error', name: 'Handler exists', detail: `A task notifies "${nt.name}", but no handler has that name.`, line: nt.line });
          }
        } else if (ctx.notified.length) {
          out.push({ file: file.path, level: 'error', name: 'Handler exists', detail: `A task notifies "${ctx.notified[0].name}", but the play has no handlers.`, line: ctx.notified[0].line });
        }
        if (play.become !== undefined && play.become !== true && play.become !== false) out.push({ file: file.path, level: 'warn', name: 'become value', detail: 'become should be true or false.', line: n });
        info.plays.push(play);
      }
      if (!ctx.tasks.length) return { parsed: value, kind: 'plays', info };
    } else if (value.every((x) => isObj(x))) {
      checkTasks(file, value, out, ctx, null);
      info.taskFile = value;
      if (ctx.tasks.length) out.push({ file: file.path, level: 'pass', name: 'Task list', detail: `${ctx.tasks.length} task(s) read.` });
    } else {
      out.push({ file: file.path, level: 'error', name: 'Playbook shape', detail: 'A playbook is a list of plays; a role file is a list of tasks. This is neither.' });
    }

    // Variables used with {{ }} but never defined (only judged when we can see the role's defaults).
    const defaults = files.find((f) => /defaults\/main\.ya?ml$/.test(f.path));
    if (defaults && info.taskFile) {
      const known = new Set(Object.keys(parseYaml(textOf(defaults)).value || {}));
      for (const r of ctx.registered) known.add(r);
      const used = new Map();
      for (const m of textOf(file).matchAll(/\{\{\s*([A-Za-z_]\w*)/g)) if (!used.has(m[1])) used.set(m[1], 1);
      const magic = /^(item|ansible_.*|inventory_hostname.*|hostvars|groups|group_names|play_hosts|role_path|playbook_dir|omit|lookup|ansible_facts)$/;
      const missing = [...used.keys()].filter((v) => !known.has(v) && !magic.test(v));
      out.push(missing.length ? { file: file.path, level: 'warn', name: 'Variables are defined', detail: `Used but not in defaults/main.yml: ${missing.join(', ')}.` } : { file: file.path, level: 'pass', name: 'Variables are defined', detail: `Every {{ variable }} is defined in defaults/main.yml (${used.size} used).` });
    }
    return { parsed: value, kind: isPlays ? 'plays' : 'tasks', info };
  }

  function checkAdhoc(file, out) {
    const text = textOf(file).replace(/\\\n/g, ' ');
    const cmd = text.split('\n').find((l) => /^\s*ansible\s/.test(l));
    if (!cmd) {
      out.push({ file: file.path, level: 'warn', name: 'Ad-hoc command', detail: 'No line starts with "ansible".' });
      return null;
    }
    const m = cmd.trim().split(/\s+/);
    const pattern = m[1];
    const mod = (cmd.match(/-m\s+(\S+)/) || [])[1];
    const args = (cmd.match(/-a\s+("[^"]*"|'[^']*'|\S+)/) || [])[1];
    const inv = (cmd.match(/-i\s+(\S+)/) || [])[1];
    out.push({ file: file.path, level: 'pass', name: 'Command shape', detail: `Runs "${mod || 'command'}" on "${pattern}".` });
    out.push(inv ? { file: file.path, level: 'pass', name: 'Inventory given', detail: `Uses ${inv}.` } : { file: file.path, level: 'info', name: 'Inventory given', detail: 'No -i, so Ansible uses the inventory in ansible.cfg or /etc/ansible/hosts.' });
    if (mod && ANSIBLE_MODULES.size && /^ansible\.builtin\./.test(mod) && !ANSIBLE_MODULES.has(mod)) out.push({ file: file.path, level: 'warn', name: 'Module is known', detail: `${mod} is not in Stanza's module list.` });
    if (/^ansible\.builtin\.(shell|command)$|^(shell|command)$/.test(mod || '') && args && /rm\s+-rf|--no-preserve-root/.test(args)) out.push({ file: file.path, level: 'warn', name: 'Careful command', detail: 'This deletes files on every machine it matches.' });
    return { pattern, mod: mod || 'ansible.builtin.command', args, inv };
  }

  /* ---------------------------------------------------------------- *
   *  Terraform
   * ---------------------------------------------------------------- */

  // Walk the text once, skipping strings and comments, and return top-level blocks.
  function scanTerraform(text, errors) {
    const blocks = [];
    let depth = 0;
    let line = 1;
    let i = 0;
    let headStart = 0;
    let head = '';
    let headLine = 1;
    let bodyStart = -1;
    const stack = [];
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (c === '\n') {
        line++;
        if (depth === 0) {
          headStart = i + 1;
          headLine = line;
        }
        i++;
        continue;
      }
      if (c === '#' || (c === '/' && text[i + 1] === '/')) {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        const e = text.indexOf('*/', i + 2);
        const stop = e < 0 ? n : e + 2;
        for (let k = i; k < stop; k++) if (text[k] === '\n') line++;
        if (e < 0) errors.push({ line, msg: 'A /* comment is never closed.' });
        i = stop;
        continue;
      }
      if (c === '<' && text[i + 1] === '<' && /^<<-?[A-Z_]+/.test(text.slice(i, i + 12))) {
        const tag = text.slice(i).match(/^<<-?([A-Z_]+)/)[1];
        const re = new RegExp('\\n\\s*' + tag + '\\s*(\\n|$)');
        const rest = text.slice(i);
        const m = re.exec(rest);
        const stop = m ? i + m.index + m[0].length - 1 : n;
        for (let k = i; k < stop; k++) if (text[k] === '\n') line++;
        i = stop;
        continue;
      }
      if (c === '"') {
        const startLine = line;
        i++;
        let tmpl = 0;
        while (i < n) {
          const d = text[i];
          if (d === '\n' && !tmpl) {
            errors.push({ line: startLine, msg: 'A double-quoted string is not closed on its line.' });
            break;
          }
          if (d === '\n') line++;
          if (d === '\\') {
            i += 2;
            continue;
          }
          if (d === '$' && text[i + 1] === '{') {
            tmpl++;
            i += 2;
            continue;
          }
          if (d === '}' && tmpl) {
            tmpl--;
            i++;
            continue;
          }
          if (d === '"' && !tmpl) break;
          i++;
        }
        i++;
        continue;
      }
      if (c === '{' || c === '[' || c === '(') {
        if (c === '{' && depth === 0) {
          head = text.slice(headStart, i).trim();
          bodyStart = i + 1;
        }
        stack.push({ c, line });
        if (c === '{') depth++;
        i++;
        continue;
      }
      if (c === '}' || c === ']' || c === ')') {
        const open = stack.pop();
        const want = { '}': '{', ']': '[', ')': '(' }[c];
        if (!open) errors.push({ line, msg: `A "${c}" closes something that was never opened.` });
        else if (open.c !== want) errors.push({ line, msg: `A "${c}" does not match the "${open.c}" opened on line ${open.line}.` });
        if (c === '}') {
          depth--;
          if (depth === 0 && bodyStart >= 0) {
            blocks.push({ head, line: headLine, endLine: line, body: text.slice(bodyStart, i), bodyLine: headLine });
            bodyStart = -1;
            headStart = i + 1;
          }
        }
        i++;
        continue;
      }
      i++;
    }
    for (const o of stack) errors.push({ line: o.line, msg: `A "${o.c}" is opened here and never closed.` });
    return blocks;
  }

  // Top-level "name = value" lines inside a block body.
  function attrsOf(body) {
    const attrs = {};
    let depth = 0;
    for (const raw of body.split('\n')) {
      const s = raw.replace(/#.*$/, '');
      if (depth === 0) {
        const m = s.match(/^\s*([A-Za-z_][\w-]*)\s*=\s*(.*)$/);
        if (m) attrs[m[1]] = m[2].trim();
      }
      const clean = s.replace(/"(?:[^"\\]|\\.)*"/g, '""');
      for (const ch of clean) {
        if (ch === '{' || ch === '[' || ch === '(') depth++;
        else if (ch === '}' || ch === ']' || ch === ')') depth--;
      }
    }
    return attrs;
  }

  const TF_BLOCKS = new Set(['terraform', 'provider', 'resource', 'data', 'variable', 'output', 'locals', 'module', 'moved', 'import', 'removed', 'check']);
  const TF_NEEDS = {
    aws_instance: ['ami', 'instance_type'],
    aws_vpc: ['cidr_block'],
    aws_subnet: ['vpc_id', 'cidr_block'],
    aws_s3_bucket_versioning: ['bucket', 'versioning_configuration'],
    aws_s3_bucket_public_access_block: ['bucket'],
    aws_s3_bucket_server_side_encryption_configuration: ['bucket', 'rule'],
    aws_vpc_security_group_ingress_rule: ['security_group_id', 'ip_protocol'],
    aws_vpc_security_group_egress_rule: ['security_group_id', 'ip_protocol'],
  };

  function parseTf(files) {
    const all = { resources: [], datas: [], variables: [], outputs: [], providers: [], terraform: null, locals: new Set() };
    const checks = [];
    for (const f of files) {
      const errors = [];
      const text = textOf(f);
      const blocks = scanTerraform(text, errors);
      for (const e of errors) checks.push({ file: f.path, level: 'error', name: 'Braces and quotes', detail: e.msg, line: e.line });
      if (!errors.length) checks.push({ file: f.path, level: 'pass', name: 'Braces and quotes', detail: `Balanced. ${blocks.length} block(s) read.` });
      for (const b of blocks) {
        const m = b.head.match(/^([A-Za-z_]\w*)((?:\s+"[^"]*")*)\s*$/);
        if (!m) {
          checks.push({ file: f.path, level: 'error', name: 'Block header', detail: `"${b.head.slice(0, 50)}" is not a valid block header.`, line: b.line });
          continue;
        }
        const type = m[1];
        const labels = [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
        if (!TF_BLOCKS.has(type)) {
          checks.push({ file: f.path, level: 'error', name: 'Block type', detail: `"${type}" is not a Terraform block type.`, line: b.line });
          continue;
        }
        const want = { resource: 2, data: 2, variable: 1, output: 1, provider: 1, module: 1, terraform: 0, locals: 0 }[type];
        if (want !== undefined && labels.length !== want) {
          checks.push({ file: f.path, level: 'error', name: 'Block labels', detail: `A ${type} block needs ${want} name(s) in quotes, found ${labels.length}.`, line: b.line });
          continue;
        }
        const blk = { type, labels, file: f.path, line: b.line, endLine: b.endLine, body: b.body, attrs: attrsOf(b.body) };
        if (type === 'resource') all.resources.push(blk);
        else if (type === 'data') all.datas.push(blk);
        else if (type === 'variable') all.variables.push(blk);
        else if (type === 'output') all.outputs.push(blk);
        else if (type === 'provider') all.providers.push(blk);
        else if (type === 'terraform') all.terraform = blk;
        else if (type === 'locals') for (const k of Object.keys(blk.attrs)) all.locals.add(k);
      }
    }
    return { all, checks };
  }

  function checkTerraform(files, out) {
    const tf = files.filter((f) => /\.tf$/.test(f.path));
    if (!tf.length) return null;
    const { all, checks } = parseTf(tf);
    out.push(...checks);
    const text = tf.map(textOf).join('\n');
    const stripped = text.replace(/#.*$/gm, '').replace(/\/\/.*$/gm, '');

    for (const r of all.resources) {
      const need = TF_NEEDS[r.labels[0]];
      if (need) {
        const miss = need.filter((k) => !(k in r.attrs) && !new RegExp('^\\s*' + k + '\\s*\\{', 'm').test(r.body));
        out.push(miss.length ? { file: r.file, level: 'error', name: 'Required arguments', detail: `${r.labels.join('.')} is missing: ${miss.join(', ')}.`, line: r.line } : { file: r.file, level: 'pass', name: 'Required arguments', detail: `${r.labels.join('.')} has what it needs.`, line: r.line });
      }
    }

    const declared = new Set(all.variables.map((v) => v.labels[0]));
    const usedVars = new Set([...stripped.matchAll(/\bvar\.([A-Za-z_]\w*)/g)].map((m) => m[1]));
    const missingVars = [...usedVars].filter((v) => !declared.has(v));
    if (usedVars.size) {
      out.push(missingVars.length ? { file: tf[0].path, level: 'warn', name: 'Variables declared', detail: `Used but not declared in these files: ${missingVars.join(', ')}. They come from variables.tf; keep it in the same folder.` } : { file: tf[0].path, level: 'pass', name: 'Variables declared', detail: `All ${usedVars.size} variable(s) used are declared.` });
    }
    const unused = [...declared].filter((v) => !usedVars.has(v) && !/\.tfvars/.test(v));
    if (unused.length && all.resources.length) out.push({ file: tf[0].path, level: 'info', name: 'Variables used', detail: `Declared but unused here: ${unused.join(', ')}. Another file may use them.` });
    const noDesc = all.variables.filter((v) => !/description\s*=/.test(v.body));
    if (all.variables.length) out.push(noDesc.length ? { file: noDesc[0].file, level: 'info', name: 'Variables described', detail: `${noDesc.length} variable(s) have no description.`, line: noDesc[0].line } : { file: all.variables[0].file, level: 'pass', name: 'Variables described', detail: 'Every variable has a description.' });

    // References to other resources must exist, somewhere.
    const have = new Set(all.resources.map((r) => r.labels.join('.')));
    const haveData = new Set(all.datas.map((r) => r.labels.join('.')));
    const refs = new Set();
    for (const m of stripped.matchAll(/\b(?:data\.)?([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z_][\w-]*)/g)) {
      const key = `${m[1]}.${m[2]}`;
      if (/^(aws|random|tls|null|local|http|time|archive|template)_/.test(m[1])) refs.add(m[0].startsWith('data.') ? 'data.' + key : key);
    }
    const unresolved = [...refs].filter((r) => (r.startsWith('data.') ? !haveData.has(r.slice(5)) : !have.has(r)));
    if (refs.size) {
      out.push(unresolved.length ? { file: tf[0].path, level: 'info', name: 'References resolve', detail: `Points at ${unresolved.join(', ')}, which is not in these files. It must exist in another .tf file of your project (for example from another generator).` } : { file: tf[0].path, level: 'pass', name: 'References resolve', detail: `${refs.size} reference(s) to other resources all resolve.` });
    }

    // Safety checks
    if (/\bAKIA[0-9A-Z]{16}\b/.test(text) || /(access_key|secret_key)\s*=\s*"[^"$]{8,}"/.test(text)) out.push({ file: tf[0].path, level: 'error', name: 'No keys in the code', detail: 'An AWS key is written in the file. Remove it and use environment variables or a profile.' });
    else if (all.providers.some((p) => p.labels[0] === 'aws')) out.push({ file: all.providers[0].file, level: 'pass', name: 'No keys in the code', detail: 'No AWS keys are written in the files.' });
    for (const r of all.resources) {
      if (r.labels[0] === 'aws_security_group' || r.labels[0] === 'aws_vpc_security_group_ingress_rule' || r.labels[0] === 'aws_security_group_rule') {
        const open = /0\.0\.0\.0\/0/.test(r.body);
        const ssh = /(from_port|to_port)\s*=\s*22\b/.test(r.body);
        if (open && ssh) out.push({ file: r.file, level: 'warn', name: 'SSH is not open to the world', detail: `${r.labels.join('.')} allows port 22 from 0.0.0.0/0. Limit it to your own IP address.`, line: r.line });
        else if (open) out.push({ file: r.file, level: 'info', name: 'Open to the internet', detail: `${r.labels.join('.')} allows 0.0.0.0/0 on some port. Fine for a public web server, risky for anything else.`, line: r.line });
      }
      if (r.labels[0] === 'aws_instance') {
        out.push(/http_tokens\s*=\s*"required"/.test(r.body) ? { file: r.file, level: 'pass', name: 'Instance metadata v2', detail: 'IMDSv2 is required, which blocks a common credential-theft trick.', line: r.line } : { file: r.file, level: 'warn', name: 'Instance metadata v2', detail: 'Add metadata_options { http_tokens = "required" }.', line: r.line });
        if (/root_block_device/.test(r.body)) out.push(/encrypted\s*=\s*true/.test(r.body) ? { file: r.file, level: 'pass', name: 'Disk encrypted', detail: 'The root disk is encrypted.', line: r.line } : { file: r.file, level: 'warn', name: 'Disk encrypted', detail: 'Set encrypted = true on the root disk.', line: r.line });
      }
      if (r.labels[0] === 'aws_s3_bucket') {
        const name = r.labels[1];
        const hasPab = all.resources.some((x) => x.labels[0] === 'aws_s3_bucket_public_access_block' && x.body.includes(`aws_s3_bucket.${name}`));
        out.push(hasPab ? { file: r.file, level: 'pass', name: 'Bucket is private', detail: `${r.labels.join('.')} has a public access block.`, line: r.line } : { file: r.file, level: 'warn', name: 'Bucket is private', detail: `${r.labels.join('.')} has no public access block next to it.`, line: r.line });
      }
    }
    if (all.providers.some((p) => p.labels[0] === 'aws') && !all.terraform) out.push({ file: all.providers[0].file, level: 'warn', name: 'Versions pinned', detail: 'No terraform { required_providers } block, so provider versions can change under you.' });
    else if (all.terraform) out.push(/required_providers/.test(all.terraform.body) ? { file: all.terraform.file, level: 'pass', name: 'Versions pinned', detail: 'The provider version is pinned.', line: all.terraform.line } : { file: all.terraform.file, level: 'warn', name: 'Versions pinned', detail: 'No required_providers block.', line: all.terraform.line });
    return all;
  }

  function checkTfvars(file, out) {
    const bad = textOf(file).split('\n').map((l, i) => [l, i + 1]).filter(([l]) => /^\s*[\w-]+\s*=/.test(l) && SECRET_NAME.test(l.split('=')[0]) && !/=\s*(""|"\$\{)/.test(l));
    out.push(bad.length ? { file: file.path, level: 'error', name: 'No secrets in tfvars', detail: `"${bad[0][0].split('=')[0].trim()}" looks like a secret. tfvars files usually end up in git.`, line: bad[0][1] } : { file: file.path, level: 'pass', name: 'No secrets in tfvars', detail: 'Only ordinary settings are in this file.' });
  }

  function checkGitignore(file, files, out) {
    const t = textOf(file);
    if (files.some((f) => /\.tf$/.test(f.path))) {
      out.push(/\.tfstate/.test(t) ? { file: file.path, level: 'pass', name: 'State files ignored', detail: 'terraform.tfstate is kept out of git. It can contain secrets.' } : { file: file.path, level: 'error', name: 'State files ignored', detail: 'Add *.tfstate. State files can hold passwords and keys.' });
    }
    if (files.some((f) => base(f.path) === '.env.example')) out.push(/^\.env$/m.test(t) ? { file: file.path, level: 'pass', name: '.env is ignored', detail: 'Your real .env will not be committed.' } : { file: file.path, level: 'error', name: '.env is ignored', detail: 'Add a line ".env" so the real secrets are never committed.' });
  }

  /* ---------------------------------------------------------------- *
   *  Jenkins: Jenkinsfile, shared library, setup files, agent script
   * ---------------------------------------------------------------- */

  // A tiny Groovy reader: finds { } blocks, skipping strings and comments.
  function groovyTree(text, errors) {
    const root = { head: '', line: 1, children: [], body: '' };
    const stack = [root];
    const pairs = [];
    let line = 1;
    let i = 0;
    let stmtStart = 0;
    const n = text.length;
    const top = () => stack[stack.length - 1];
    while (i < n) {
      const c = text[i];
      if (c === '\n') {
        line++;
        if (stack.length === 1 || true) stmtStart = i + 1;
        i++;
        continue;
      }
      if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        const e = text.indexOf('*/', i + 2);
        const stop = e < 0 ? n : e + 2;
        for (let k = i; k < stop; k++) if (text[k] === '\n') line++;
        if (e < 0) errors.push({ line, msg: 'A /* comment is never closed.' });
        i = stop;
        continue;
      }
      if (c === "'" || c === '"') {
        const triple = text.substr(i, 3) === c.repeat(3);
        const q = triple ? c.repeat(3) : c;
        const startLine = line;
        i += q.length;
        let closed = false;
        let tmpl = 0;
        while (i < n) {
          if (text[i] === '\\') {
            i += 2;
            continue;
          }
          if (text[i] === '\n') {
            line++;
            if (!triple && !tmpl) break;
          }
          if (c === '"' && text[i] === '$' && text[i + 1] === '{') {
            tmpl++;
            i += 2;
            continue;
          }
          if (c === '"' && text[i] === '}' && tmpl) {
            tmpl--;
            i++;
            continue;
          }
          if (!tmpl && text.substr(i, q.length) === q) {
            closed = true;
            i += q.length;
            break;
          }
          i++;
        }
        if (!closed) errors.push({ line: startLine, msg: `A ${q} string is not closed.` });
        continue;
      }
      if (c === '{') {
        const head = text.slice(stmtStart, i).replace(/\/\/.*$/gm, '').trim();
        const node = { head, line, children: [], body: '', start: i + 1 };
        top().children.push(node);
        stack.push(node);
        pairs.push({ c, line });
        i++;
        stmtStart = i;
        continue;
      }
      if (c === '}') {
        const open = pairs.pop();
        if (!open || open.c !== '{') {
          errors.push({ line, msg: 'A "}" closes a block that was never opened.' });
          if (open) pairs.push(open);
        } else {
          const node = stack.pop();
          node.body = text.slice(node.start, i);
          node.endLine = line;
        }
        i++;
        stmtStart = i;
        continue;
      }
      if (c === '(' || c === '[') pairs.push({ c, line });
      if (c === ')' || c === ']') {
        const want = c === ')' ? '(' : '[';
        const open = pairs.pop();
        if (!open) errors.push({ line, msg: `A "${c}" has no matching "${want}".` });
        else if (open.c !== want) errors.push({ line, msg: `A "${c}" does not match the "${open.c}" opened on line ${open.line}.` });
      }
      if (c === ';') stmtStart = i + 1;
      i++;
    }
    for (const o of pairs) errors.push({ line: o.line, msg: `A "${o.c}" is opened here and never closed.` });
    return root;
  }

  const child = (node, re) => node.children.filter((c) => re.test(c.head));
  // The text of a block with its nested { } blocks cut out, so only its own lines are left.
  function ownText(node) {
    let s = node.body;
    for (const c of [...node.children].reverse()) {
      const a = c.start - node.start;
      s = s.slice(0, a) + s.slice(a + c.body.length);
    }
    return s;
  }
  const stageName = (node) => (node.head.match(/^stage\s*\(\s*(['"])(.*?)\1\s*\)/) || [])[2];

  function stageList(node) {
    const out = [];
    for (const st of child(node, /^stages$/)) for (const s of child(st, /^stage\s*\(/)) out.push(s);
    return out;
  }

  function checkJenkinsfile(file, out) {
    const text = textOf(file);
    const errors = [];
    const tree = groovyTree(text, errors);
    for (const e of errors) out.push({ file: file.path, level: 'error', name: 'Brackets and quotes', detail: e.msg, line: e.line });
    if (!errors.length) out.push({ file: file.path, level: 'pass', name: 'Brackets and quotes', detail: 'Every { ( [ and quote is closed.' });
    if (errors.length) return null;

    const pipes = child(tree, /^pipeline$/);
    if (!pipes.length) {
      if (/@Library/.test(text)) {
        out.push({ file: file.path, level: 'pass', name: 'Shared library call', detail: 'This file loads a library and calls its step.' });
        return { tree, lib: true, text };
      }
      out.push({ file: file.path, level: 'error', name: 'Has a pipeline', detail: 'No "pipeline { }" block was found.' });
      return null;
    }
    const pipe = pipes[0];
    out.push({ file: file.path, level: 'pass', name: 'Has a pipeline', detail: 'Found pipeline { }.', line: pipe.line });

    const stages = stageList(pipe);
    out.push(stages.length ? { file: file.path, level: 'pass', name: 'Has stages', detail: `${stages.length} stage(s): ${stages.map(stageName).join(', ')}.` } : { file: file.path, level: 'error', name: 'Has stages', detail: 'A pipeline needs a stages { } block with at least one stage.' });

    const pipeAgent = child(pipe, /^agent\b/).length || /^\s*agent\s+(any|none)\b/m.test(ownText(pipe));
    const allStagesHaveAgent = stages.length && stages.every((s) => child(s, /^agent\b/).length || /^\s*agent\s/m.test(ownText(s)) || child(s, /^matrix$/).length);
    out.push(pipeAgent || allStagesHaveAgent ? { file: file.path, level: 'pass', name: 'Has an agent', detail: 'Jenkins knows where to run.' } : { file: file.path, level: 'error', name: 'Has an agent', detail: 'Add "agent any" (or an agent in every stage).' });

    const names = stages.map(stageName);
    const dup = names.find((x, i) => names.indexOf(x) !== i);
    if (dup) out.push({ file: file.path, level: 'error', name: 'Stage names are unique', detail: `Two stages are called "${dup}".` });
    for (const s of stages) {
      const has = child(s, /^(steps|stages|parallel|matrix)$/).length;
      if (!has) out.push({ file: file.path, level: 'error', name: 'Stage has steps', detail: `Stage "${stageName(s)}" has no steps { }.`, line: s.line });
    }

    // Secrets
    const sh = [...text.matchAll(/^\s*sh\s+"(.*)"\s*$/gm)];
    const leaky = sh.filter((m) => /\$\{?[A-Za-z_]*(PASS|TOKEN|SECRET|KEY|CRED)[A-Za-z_]*\}?/i.test(m[1]));
    out.push(leaky.length ? { file: file.path, level: 'warn', name: 'Secrets stay out of Groovy strings', detail: 'A secret is put into a double-quoted sh string, so Groovy (not the shell) expands it. Use single quotes so the shell does it.' } : { file: file.path, level: 'pass', name: 'Secrets stay out of Groovy strings', detail: 'No secret is expanded inside a double-quoted sh string.' });
    const hard = text.split('\n').map((l, i) => [l, i + 1]).find(([l]) => /(password|token|secret|apikey)\s*[=:]\s*['"][^'"$]{6,}['"]/i.test(l) && !/credentialsId|usernameVariable|passwordVariable|credentials\(/i.test(l));
    out.push(hard ? { file: file.path, level: 'error', name: 'No secrets written in', detail: 'A password or token is written in the Jenkinsfile. Store it in Jenkins credentials.', line: hard[1] } : { file: file.path, level: 'pass', name: 'No secrets written in', detail: 'No password or token is typed into the file.' });

    // input must not hold an executor
    const inputs = [...text.matchAll(/\binput\s+(message|\()/g)];
    if (inputs.length) {
      const noTimeout = !/timeout\s*\([^)]*\)\s*\{[^}]*input\b/s.test(text);
      out.push(noTimeout ? { file: file.path, level: 'warn', name: 'Approval has a time limit', detail: 'An input step waits forever. Wrap it in timeout(time: 1, unit: \'HOURS\') { }.' } : { file: file.path, level: 'pass', name: 'Approval has a time limit', detail: 'The approval step gives up after a set time.' });
    }
    out.push(/timeout\s*\(/.test(text) ? { file: file.path, level: 'pass', name: 'Run has a time limit', detail: 'A timeout is set.' } : { file: file.path, level: 'info', name: 'Run has a time limit', detail: 'No timeout. A stuck build would run until someone stops it.' });

    // What to prepare in Jenkins
    const needs = new Set();
    const plugins = new Set(['workflow-aggregator (Pipeline)']);
    const rules = [
      [/docker\s*\{|dockerfile/i, 'docker-workflow (Docker Pipeline)'],
      [/\bjunit\b/, 'junit'],
      [/\bsshagent\b/, 'ssh-agent'],
      [/withCredentials|credentials\(/, 'credentials-binding'],
      [/\bcleanWs\b/, 'ws-cleanup'],
      [/timestamps\(\)/, 'timestamper'],
      [/changeRequest\(\)|buildingTag\(\)|\btag\s+['"]|branch\s+['"]/, 'a multibranch job (github-branch-source for GitHub)'],
    ];
    for (const [re, p] of rules) if (re.test(text)) plugins.add(p);
    for (const m of text.matchAll(/credentialsId\s*:\s*['"]([^'"]+)['"]|credentials\(\s*['"]([^'"]+)['"]\s*\)|usernamePassword\([^)]*credentialsId:\s*['"]([^'"]+)['"]|sshUserPrivateKey\([^)]*credentialsId:\s*['"]([^'"]+)['"]|string\([^)]*credentialsId:\s*['"]([^'"]+)['"]/g)) needs.add(m[1] || m[2] || m[3] || m[4] || m[5]);
    for (const m of text.matchAll(/sshagent\s*\(\s*(?:credentials\s*:\s*)?\[\s*['"]([^'"]+)['"]/g)) needs.add(m[1]);
    out.push({ file: file.path, level: 'info', name: 'Plugins needed', detail: [...plugins].join(', ') + '.' });
    if (needs.size) out.push({ file: file.path, level: 'info', name: 'Credentials to create', detail: `Create these in Manage Jenkins > Credentials before the first run: ${[...needs].join(', ')}.` });
    return { tree, pipe, stages, text };
  }

  function checkGroovyLib(file, out) {
    const errors = [];
    groovyTree(textOf(file), errors);
    for (const e of errors) out.push({ file: file.path, level: 'error', name: 'Brackets and quotes', detail: e.msg, line: e.line });
    if (!errors.length) out.push({ file: file.path, level: 'pass', name: 'Brackets and quotes', detail: 'Every { ( [ and quote is closed.' });
    out.push(/def\s+call\s*\(/.test(textOf(file)) ? { file: file.path, level: 'pass', name: 'Has call()', detail: 'The step has a call method, which Jenkins runs.' } : { file: file.path, level: 'error', name: 'Has call()', detail: 'A vars/ step needs "def call(...) { }".' });
    const stepName = base(file.path).replace(/\.groovy$/, '');
    out.push(/^[a-z][A-Za-z0-9]*$/.test(stepName) ? { file: file.path, level: 'pass', name: 'Step name', detail: `The step is called ${stepName}.` } : { file: file.path, level: 'warn', name: 'Step name', detail: 'Use camelCase, starting with a lowercase letter.' });
  }

  function checkShell(file, out) {
    const t = textOf(file);
    const lines = t.split('\n');
    out.push(/^#!\/(usr\/)?bin\/(env )?(ba)?sh/.test(lines[0]) ? { file: file.path, level: 'pass', name: 'Has a shebang', detail: 'The first line names the interpreter.' } : { file: file.path, level: 'warn', name: 'Has a shebang', detail: 'Start the script with #!/usr/bin/env bash.' });
    out.push(/^set\s+-[a-z]*e[a-z]*u|set -euo pipefail|set -e/m.test(t) ? { file: file.path, level: 'pass', name: 'Stops on errors', detail: 'set -e is on, so a failed step stops the script.' } : { file: file.path, level: 'warn', name: 'Stops on errors', detail: 'Add "set -euo pipefail" near the top.' });
    const badQuote = lines.map((l, i) => [l.replace(/\\./g, '').replace(/'[^']*'/g, "''"), i + 1]).find(([l]) => !/^\s*#/.test(l) && ((l.match(/"/g) || []).length % 2 === 1) && !/\\$/.test(l));
    out.push(badQuote ? { file: file.path, level: 'error', name: 'Quotes are closed', detail: 'A double quote is opened and not closed on this line.', line: badQuote[1] } : { file: file.path, level: 'pass', name: 'Quotes are closed', detail: 'Every quote is paired.' });
    if (/curl[^|\n]*\|\s*(sudo\s+)?(ba)?sh/.test(t)) out.push({ file: file.path, level: 'warn', name: 'No pipe to shell', detail: 'curl ... | sh runs code you have not read.' });
    if (/chmod\s+(-R\s+)?777/.test(t)) out.push({ file: file.path, level: 'error', name: 'Sensible permissions', detail: 'chmod 777 lets everyone change the file.' });
    if (/ssh-(ed25519|rsa)\s+[A-Za-z0-9+/=]{20,}/.test(t) && /PRIVATE KEY/.test(t)) out.push({ file: file.path, level: 'error', name: 'No private keys', detail: 'A private key is written in the script.' });
    else if (/PUBLIC_KEY=/.test(t)) out.push({ file: file.path, level: 'pass', name: 'Only a public key', detail: 'Only the public half of the key is in the script, which is safe.' });
  }

  function checkPlugins(file, out) {
    const lines = textOf(file).split('\n').map((l, i) => [l.replace(/#.*$/, '').trim(), i + 1]).filter(([l]) => l);
    const seen = new Set();
    let bad = null;
    let dup = null;
    for (const [l, n] of lines) {
      if (!/^[a-z0-9][a-z0-9-]*(:[\w.-]+)?$/.test(l)) bad = bad || [l, n];
      const id = l.split(':')[0];
      if (seen.has(id)) dup = dup || [id, n];
      seen.add(id);
    }
    out.push(bad ? { file: file.path, level: 'error', name: 'Plugin ids', detail: `"${bad[0]}" is not a plugin id. Use lowercase names such as git or git:5.7.0.`, line: bad[1] } : { file: file.path, level: 'pass', name: 'Plugin ids', detail: `${lines.length} plugin id(s) are well formed.` });
    if (dup) out.push({ file: file.path, level: 'warn', name: 'No duplicates', detail: `${dup[0]} is listed twice.`, line: dup[1] });
    const pinned = lines.filter(([l]) => l.includes(':')).length;
    out.push({ file: file.path, level: 'info', name: 'Versions', detail: pinned ? `${pinned} of ${lines.length} are pinned.` : 'None are pinned, so a rebuild installs the newest versions. Fine for learning; pin them for a real server.' });
    let known = null;
    try {
      known = new Set((typeof JK_PLUGIN_GROUPS !== 'undefined' ? JK_PLUGIN_GROUPS : require('./jk-ref2.js').JK_PLUGIN_GROUPS).flatMap((g) => g.commands.map((c) => c.cmd.split(/\s/)[0])));
    } catch (e) {
      /* optional */
    }
    if (known && known.size) {
      const unk = [...seen].filter((p) => !known.has(p));
      if (unk.length) out.push({ file: file.path, level: 'info', name: 'Known ids', detail: `Not in Stanza's plugin list (may still be real): ${unk.join(', ')}.` });
    }
  }

  function envVarsIn(text) {
    return [...text.matchAll(/(?<!\$)\$\{([A-Z][A-Z0-9_]*)(?::?[-?+][^}]*)?\}/g)].map((m) => m[1]);
  }

  function checkCompose(file, files, out) {
    const { value, errors } = parseYaml(textOf(file));
    for (const e of errors) out.push({ file: file.path, level: 'error', name: 'YAML syntax', detail: e.msg, line: e.line });
    if (!errors.length) out.push({ file: file.path, level: 'pass', name: 'YAML syntax', detail: 'The file reads as valid YAML.' });
    if (errors.length || !isObj(value) || !isObj(value.services)) {
      if (!errors.length) out.push({ file: file.path, level: 'error', name: 'Has services', detail: 'A compose file needs a top-level "services:" map.' });
      return null;
    }
    const svcs = value.services;
    out.push({ file: file.path, level: 'pass', name: 'Has services', detail: `${Object.keys(svcs).length} service(s): ${Object.keys(svcs).join(', ')}.` });
    const namedVols = new Set(Object.keys(value.volumes || {}));
    for (const [name, s] of Object.entries(svcs)) {
      if (!s.image && !s.build) out.push({ file: file.path, level: 'error', name: 'Service has an image', detail: `${name} needs "image:" or "build:".`, line: lineOf(s) });
      for (const p of s.ports || []) {
        if (typeof p !== 'string') out.push({ file: file.path, level: 'warn', name: 'Ports are quoted', detail: `${name}: write ports as "8080:8080" in quotes. YAML can misread some unquoted pairs.`, line: lineOf(s) });
      }
      for (const v of s.volumes || []) {
        const src = String(v).split(':')[0];
        if (/^[a-z_][\w-]*$/i.test(src) && !namedVols.has(src)) out.push({ file: file.path, level: 'error', name: 'Volume is declared', detail: `${name} uses the volume "${src}", but it is not listed under volumes:.`, line: lineOf(s) });
        if (/docker\.sock/.test(String(v))) out.push({ file: file.path, level: 'warn', name: 'Docker socket shared', detail: `${name} can control the host's Docker, which is nearly root on the host. Use it only on a machine you trust.`, line: lineOf(s) });
        if (/^\.\/|^\//.test(src) && files.length) {
          const local = src.replace(/^\.\//, '');
          if (/^\.\//.test(String(v)) && !files.some((f) => f.path === local || f.path.startsWith(local.replace(/\/$/, '') + '/'))) out.push({ file: file.path, level: 'warn', name: 'Mounted file exists', detail: `${src} is mounted into ${name}, but is not among these files.`, line: lineOf(s) });
        }
      }
      const env = s.environment;
      const pairs = isObj(env) ? Object.entries(env) : isArr(env) ? env.map((e) => String(e).split(/=(.*)/s).slice(0, 2)) : [];
      const literal = pairs.find(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string' && !PLACEHOLDER.test(v));
      out.push(literal ? { file: file.path, level: 'error', name: 'No secrets in compose', detail: `${name}: ${literal[0]} is written in the file. Use \${NAME} and a .env file.`, line: lineOf(s) } : { file: file.path, level: 'pass', name: 'No secrets in compose', detail: `${name}: secrets come from variables, not from the file.` });
      out.push(s.restart ? { file: file.path, level: 'pass', name: 'Restart policy', detail: `${name} restarts: ${s.restart}.` } : { file: file.path, level: 'info', name: 'Restart policy', detail: `${name} will not restart after a reboot.` });
    }
    if (value.version !== undefined) out.push({ file: file.path, level: 'info', name: 'No version line', detail: 'The "version:" line is obsolete. Current Docker Compose ignores it and prints a warning. Delete it.', line: keyLine(value, 'version') });
    for (const [name, s] of Object.entries(svcs)) {
      if (!isObj(s)) continue;
      if (typeof s.image === 'string') {
        const img = s.image.replace(/^[^/]*:\d+\//, '');
        if (!/\$\{/.test(img) && (!/:/.test(img) || /:latest$/.test(img))) out.push({ file: file.path, level: 'warn', name: 'Image is pinned', detail: `${name}: ${s.image} has no fixed version tag. Write a tag such as postgres:17-alpine.`, line: lineOf(s) });
      }
      for (const p of isArr(s.ports) ? s.ports : []) {
        const m = /^(?:(\d+\.\d+\.\d+\.\d+):)?(\d+):(\d+)$/.exec(String(p));
        if (m && !m[1] && [3306, 5432, 27017, 6379, 9200, 11211].includes(Number(m[3]))) out.push({ file: file.path, level: 'warn', name: 'Database port is private', detail: `${name} publishes port ${m[3]} to the whole network. Write "127.0.0.1:${m[2]}:${m[3]}" so only this machine can connect, or remove it.`, line: lineOf(s) });
      }
      if (isObj(s.depends_on)) for (const [dep, c] of Object.entries(s.depends_on)) {
        if (isObj(c) && c.condition === 'service_healthy' && isObj(svcs[dep]) && !svcs[dep].healthcheck) out.push({ file: file.path, level: 'error', name: 'Healthy needs a healthcheck', detail: `${name} waits for ${dep} to be healthy, but ${dep} has no healthcheck, so it never becomes healthy.`, line: lineOf(s) });
        else if (isObj(c) && c.condition === 'service_healthy') out.push({ file: file.path, level: 'pass', name: 'Healthy needs a healthcheck', detail: `${name} waits for ${dep}, which has a healthcheck.` });
      }
      const dp = isArr(s.depends_on) ? s.depends_on : isObj(s.depends_on) ? Object.keys(s.depends_on) : [];
      for (const dep of dp) if (!svcs[dep]) out.push({ file: file.path, level: 'error', name: 'depends_on exists', detail: `${name} depends on "${dep}", but there is no such service.`, line: lineOf(s) });
    }
    // Variables like ${X} need a value in .env.example
    const env = files.find((f) => base(f.path) === '.env.example');
    const used = [...new Set(envVarsIn(textOf(file)))];
    if (env && used.length) {
      const defined = new Set(textOf(env).split('\n').map((l) => (l.match(/^([A-Z][A-Z0-9_]*)=/) || [])[1]).filter(Boolean));
      const missing = used.filter((v) => !defined.has(v));
      out.push(missing.length ? { file: file.path, level: 'error', name: '.env has every variable', detail: `${missing.join(', ')} used here but missing from .env.example.` } : { file: file.path, level: 'pass', name: '.env has every variable', detail: `All ${used.length} \${VARIABLE}s have a value line in .env.example.` });
    }
    return { value, used };
  }

  function checkCasc(file, files, out) {
    const { value, errors } = parseYaml(textOf(file));
    for (const e of errors) out.push({ file: file.path, level: 'error', name: 'YAML syntax', detail: e.msg, line: e.line });
    if (!errors.length) out.push({ file: file.path, level: 'pass', name: 'YAML syntax', detail: 'The file reads as valid YAML.' });
    if (errors.length || !isObj(value)) return null;
    const known = new Set(['jenkins', 'unclassified', 'credentials', 'security', 'tool', 'jobs', 'appearance', 'globalCredentialsConfiguration']);
    const odd = Object.keys(value).filter((k) => !known.has(k));
    out.push(odd.length ? { file: file.path, level: 'warn', name: 'Top-level sections', detail: `Unusual: ${odd.join(', ')}. A plugin may add it; otherwise check the spelling.` } : { file: file.path, level: 'pass', name: 'Top-level sections', detail: `Sections: ${Object.keys(value).join(', ')}.` });
    const text = textOf(file);
    const pw = text.split('\n').map((l, i) => [l, i + 1]).find(([l]) => /^\s*(-\s*)?(password|secret|token|privateKey)\s*:\s*"?[^"\s$]+/i.test(l));
    out.push(pw ? { file: file.path, level: 'error', name: 'No secrets in jenkins.yaml', detail: 'A password is written in the file. Use "${NAME}" and set the value in .env.', line: pw[1] } : { file: file.path, level: 'pass', name: 'No secrets in jenkins.yaml', detail: 'Passwords are read from variables.' });
    if (/allowAnonymousRead:\s*true/.test(text)) out.push({ file: file.path, level: 'warn', name: 'Anonymous read', detail: 'Anyone can read jobs and logs without logging in.' });
    else if (/allowAnonymousRead:\s*false/.test(text)) out.push({ file: file.path, level: 'pass', name: 'Anonymous read is off', detail: 'Strangers see nothing.' });
    if (/allowsSignup:\s*true/.test(text)) out.push({ file: file.path, level: 'warn', name: 'Sign-up is closed', detail: 'Anyone can create an account.' });
    const compose = files.find((f) => base(f.path) === 'docker-compose.yml');
    const used = [...new Set(envVarsIn(text))];
    if (compose && used.length) {
      const ct = textOf(compose);
      const missing = used.filter((v) => !new RegExp('\\b' + v + '\\b').test(ct));
      out.push(missing.length ? { file: file.path, level: 'error', name: 'Variables reach Jenkins', detail: `${missing.join(', ')} used here but not passed to the container in docker-compose.yml.` } : { file: file.path, level: 'pass', name: 'Variables reach Jenkins', detail: `${used.join(', ')} are passed into the container by docker-compose.yml.` });
    }
    return value;
  }

  function checkEnvExample(file, out) {
    const lines = textOf(file).split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    const bad = lines.find((l) => !/^[A-Z][A-Z0-9_]*=/.test(l));
    out.push(bad ? { file: file.path, level: 'error', name: 'NAME=value lines', detail: `"${bad}" is not NAME=value.` } : { file: file.path, level: 'pass', name: 'NAME=value lines', detail: `${lines.length} variable(s).` });
    const ph = lines.filter((l) => /change-me|your-|paste-|=999$/.test(l)).length;
    if (ph) out.push({ file: file.path, level: 'info', name: 'Replace placeholders', detail: `${ph} value(s) are placeholders. Copy this file to .env and put real values there.` });
  }

  /* ---------------------------------------------------------------- *
   *  Dry runs: what the real tool would do
   * ---------------------------------------------------------------- */

  const line = (t, cls = 'out') => ({ t, cls });
  const stars = (s) => `${s} ${'*'.repeat(Math.max(3, 62 - s.length))}`;

  function dryAnsiblePlay(play, files, inv, tasksOfRole) {
    const L = [];
    const hostsPat = String(play.hosts);
    let hosts = inv ? inv.hostsOf(hostsPat) : [];
    let sample = false;
    if (!hosts.length) {
      hosts = ['server1', 'server2'];
      sample = true;
    }
    L.push(line(`$ ansible-playbook -i inventory.ini ${'site.yml'} --check --diff`, 'cmd'));
    L.push(line(''));
    L.push(line(stars(`PLAY [${play.name || hostsPat}]`), 'head'));
    L.push(line(`# Ansible picks the machines matching "${hostsPat}"${sample ? ' (no inventory in this build, so two example names are used)' : ''}: ${hosts.join(', ')}.`, 'why'));
    let ok = 0;
    let changed = 0;
    let skipped = 0;
    const emit = (name, mod, task, tag) => {
      L.push(line(''));
      L.push(line(stars(`${tag || 'TASK'} [${name}]`), 'head'));
      const readOnly = READ_ONLY.has(String(mod).replace(/^ansible\.builtin\./, ''));
      const cond = task && task.when;
      for (const h of hosts) {
        if (cond && /ansible_(os_family|distribution)|ansible_facts/.test(String(isArr(cond) ? cond.join(' ') : cond)) && h === hosts[hosts.length - 1] && hosts.length > 1) {
          L.push(line(`skipping: [${h}]`, 'skip'));
          skipped++;
        } else if (readOnly) {
          L.push(line(`ok: [${h}]`, 'ok'));
          ok++;
        } else {
          L.push(line(`changed: [${h}]`, 'changed'));
          changed++;
        }
      }
      if (task && task.when) L.push(line(`# Only runs where: ${isArr(task.when) ? task.when.join(' and ') : task.when}`, 'why'));
      if (!readOnly) L.push(line(`# "${String(mod).replace('ansible.builtin.', '')}" makes a change the first time. A second run reports ok, because the machine already matches.`, 'why'));
      else L.push(line(`# "${String(mod).replace('ansible.builtin.', '')}" only looks or reports, so it never changes anything.`, 'why'));
    };
    if (play.gather_facts !== false) {
      L.push(line(''));
      L.push(line(stars('TASK [Gathering Facts]'), 'head'));
      for (const h of hosts) L.push(line(`ok: [${h}]`, 'ok'));
      ok += hosts.length;
      L.push(line('# Ansible first asks each machine about itself (OS, IP, memory). These facts are what {{ ansible_facts[...] }} reads.', 'why'));
    }
    let tasks = [...(play.pre_tasks || []), ...(play.tasks || [])];
    for (const r of play.roles || []) {
      const rn = isObj(r) ? r.role || r.name : r;
      const rt = tasksOfRole(rn);
      if (rt) tasks = tasks.concat(rt.map((t) => Object.assign({}, t, { __role: rn })));
    }
    const flat = [];
    for (const t of tasks) {
      if (isObj(t) && isArr(t.block)) flat.push(...t.block);
      else flat.push(t);
    }
    for (const t of flat) {
      if (!isObj(t)) continue;
      const mod = moduleOf(t) || 'task';
      emit((t.__role ? `${t.__role} : ` : '') + (t.name || mod), mod, t);
    }
    const handlers = play.handlers || [];
    const notified = new Set(flat.flatMap((t) => (isObj(t) && t.notify ? (isArr(t.notify) ? t.notify : [t.notify]) : [])));
    for (const h of handlers) {
      if (notified.has(h.name)) {
        emit(h.name, moduleOf(h) || 'handler', h, 'RUNNING HANDLER');
        L.push(line('# A handler runs once, at the end, and only because a task above said "changed".', 'why'));
      }
    }
    L.push(line(''));
    L.push(line(stars('PLAY RECAP'), 'head'));
    const per = (h) => `${h.padEnd(14)}: ok=${(ok + changed) / hosts.length | 0}  changed=${changed / hosts.length | 0}  unreachable=0  failed=0  skipped=${skipped ? 1 : 0}`;
    for (const h of hosts) L.push(line(per(h), 'ok'));
    return L;
  }

  function dryInventory(file, inv) {
    const L = [line('$ ansible-inventory -i inventory.ini --graph', 'cmd')];
    const walk = (g, pad, seen) => {
      L.push(line(`${pad}|--@${g}:`, 'ok'));
      for (const k of inv.kids[g] || []) if (!seen.has(k)) walk(k, pad + '  ', new Set([...seen, k]));
      for (const h of inv.groups[g] || []) L.push(line(`${pad}  |--${h}`));
    };
    L.push(line('@all:'));
    const childOf = new Set(Object.values(inv.kids).flat());
    const tops = [...new Set([...Object.keys(inv.groups), ...Object.keys(inv.kids)])].filter((g) => !childOf.has(g));
    for (const g of tops) walk(g, '  ', new Set([g]));
    L.push(line('  |--@ungrouped:'));
    L.push(line(''));
    L.push(line('# Ansible reads every [group] and [group:children] and prints who belongs where. A host in two groups appears twice.', 'why'));
    return L;
  }

  function dryAdhoc(info, inv) {
    const hosts = (inv && inv.hostsOf(info.pattern)) || [];
    const hs = hosts.length ? hosts : ['server1'];
    const mod = info.mod.replace('ansible.builtin.', '');
    const L = [line(`$ ansible ${info.pattern}${info.inv ? ' -i ' + info.inv : ''} -m ${info.mod}${info.args ? ' -a ' + info.args : ''}`, 'cmd'), line('')];
    for (const h of hs) {
      if (mod === 'ping') L.push(line(`${h} | SUCCESS => {`, 'ok'), line('    "changed": false,'), line('    "ping": "pong"'), line('}'));
      else if (/^(command|shell)$/.test(mod)) L.push(line(`${h} | CHANGED | rc=0 >>`, 'changed'), line('    (the command output would appear here)'));
      else L.push(line(`${h} | ${READ_ONLY.has(mod) ? 'SUCCESS' : 'CHANGED'} => {`, READ_ONLY.has(mod) ? 'ok' : 'changed'), line(`    "changed": ${READ_ONLY.has(mod) ? 'false' : 'true'}`), line('}'));
    }
    L.push(line(''));
    L.push(line(`# "${info.pattern}" selects ${hosts.length ? hosts.join(', ') : 'the matching machines'}. The module "${mod}" runs on each, and "pong" means SSH works and Python is found.`, 'why'));
    return L;
  }

  function dryTerraform(all, files) {
    const L = [];
    const rs = all.resources;
    L.push(line('$ terraform init', 'cmd'));
    L.push(line('Initializing the backend...', 'out'));
    L.push(line('Initializing provider plugins...', 'out'));
    for (const p of all.terraform && /required_providers/.test(all.terraform.body) ? [...all.terraform.body.matchAll(/source\s*=\s*"([^"]+)"[\s\S]*?version\s*=\s*"([^"]+)"/g)] : []) {
      L.push(line(`- Installing ${p[1]} (version ${p[2].replace(/[~>=\s]/g, '')}.x)...`, 'out'));
    }
    L.push(line('Terraform has been successfully initialized!', 'ok'));
    L.push(line('# init downloads the provider plugin that knows how to talk to AWS. It also creates the .terraform folder.', 'why'));
    L.push(line(''));
    L.push(line('$ terraform validate', 'cmd'));
    L.push(line('Success! The configuration is valid.', 'ok'));
    L.push(line(''));
    L.push(line('$ terraform plan', 'cmd'));
    if (!rs.length) {
      L.push(line('No changes. Your infrastructure matches the configuration (there are no resources in these files).'));
      L.push(line('# Provider and variable files describe settings only. Resources come from the other generators.', 'why'));
      return L;
    }
    // Order: a resource comes after anything it refers to.
    const key = (r) => r.labels.join('.');
    const deps = new Map(rs.map((r) => [key(r), new Set([...r.body.matchAll(/\b([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z_][\w-]*)/g)].map((m) => `${m[1]}.${m[2]}`).filter((k) => k !== key(r) && rs.some((x) => key(x) === k)))]));
    const order = [];
    const seen = new Set();
    const visit = (k) => {
      if (seen.has(k)) return;
      seen.add(k);
      for (const d of deps.get(k) || []) visit(d);
      order.push(k);
    };
    for (const r of rs) visit(key(r));
    L.push(line('Terraform will perform the following actions:', 'out'));
    for (const k of order) {
      const r = rs.find((x) => key(x) === k);
      L.push(line(''));
      L.push(line(`  # ${k} will be created`, 'out'));
      L.push(line(`  + resource "${r.labels[0]}" "${r.labels[1]}" {`, 'changed'));
      const entries = Object.entries(r.attrs).slice(0, 7);
      const pad = Math.max(2, ...entries.map(([a]) => a.length), 2);
      for (const [a, v] of entries) {
        const computed = /\b(aws|data)[\w.]*\.\w+\.\w+|\$\{|\bvar\./.test(v) && /^(aws_|data\.)/.test(v.replace(/^\[|\]$/g, ''));
        const shown = computed ? '(known after apply)' : /[{[]$/.test(v) ? v + ' ... ' + (v.endsWith('{') ? '}' : ']') : v.length > 52 ? v.slice(0, 50) + '...' : v;
        L.push(line(`      + ${a.padEnd(pad)} = ${shown}`, 'changed'));
      }
      if (Object.keys(r.attrs).length > 7) L.push(line('      # ... more arguments', 'why'));
      for (const nb of [...r.body.matchAll(/^\s{2}([a-z_]+)\s*\{/gm)].slice(0, 3)) L.push(line(`      + ${nb[1]} { ... }`, 'changed'));
      L.push(line('      + id = (known after apply)', 'changed'));
      L.push(line('    }', 'changed'));
      const need = [...(deps.get(k) || [])];
      if (need.length) L.push(line(`    # Created after ${need.join(', ')}, because it refers to ${need.length > 1 ? 'them' : 'it'}.`, 'why'));
    }
    L.push(line(''));
    L.push(line(`Plan: ${rs.length} to add, 0 to change, 0 to destroy.`, 'head'));
    if (all.outputs.length) {
      L.push(line(''));
      L.push(line('Changes to Outputs:', 'out'));
      for (const o of all.outputs) L.push(line(`  + ${o.labels[0].padEnd(22)} = (known after apply)`, 'changed'));
    }
    L.push(line(''));
    L.push(line('# plan only shows the future. Nothing is created until you run "terraform apply" and answer yes.', 'why'));
    L.push(line(`# Costs money? ${rs.some((r) => /aws_instance|aws_nat|aws_db/.test(r.labels[0])) ? 'Yes: an instance is billed per hour while it runs. Run "terraform destroy" when you finish learning.' : 'Little or nothing for these resources, but check the AWS pricing page.'}`, 'why'));
    return L;
  }

  function evalWhen(whenNode, scenario) {
    const w = whenNode.body;
    const results = [];
    if (/changeRequest\(\)/.test(w)) results.push(scenario.pr);
    if (/buildingTag\(\)/.test(w)) results.push(!!scenario.tag);
    const t = w.match(/\btag\s+['"]([^'"]+)['"]/);
    if (t) results.push(!!scenario.tag && new RegExp('^' + t[1].replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(scenario.tag));
    const b = w.match(/\bbranch\s+['"]([^'"]+)['"]/);
    if (b) results.push(!scenario.pr && !scenario.tag && scenario.branch === b[1]);
    if (!results.length) return true;
    return results.every(Boolean);
  }

  function drySteps(body, L, pad, env = {}) {
    const sub = (t) => t.replace(/\$\{env\.(\w+)\}/g, (x, v) => (env[v] !== undefined ? env[v] : `<${v}>`));
    for (const raw of body.split('\n')) {
      const s = raw.trim();
      if (!s || s.startsWith('//')) continue;
      let m;
      if ((m = s.match(/^sh\s+(['"])(.*)\1\s*$/))) L.push(line(`${pad}+ ${m[2].replace(/\\\$/g, '$')}`, 'out'));
      else if ((m = s.match(/^sh\s+script\s*:\s*(['"])(.*)\1/))) L.push(line(`${pad}+ ${m[2]}`, 'out'));
      else if ((m = s.match(/^echo\s+(['"])(.*)\1\s*$/))) L.push(line(`${pad}${sub(m[2])}`, 'out'));
      else if (/^junit\b/.test(s)) L.push(line(`${pad}Recording test results`, 'ok'));
      else if (/^archiveArtifacts\b/.test(s)) L.push(line(`${pad}Archiving artifacts`, 'ok'));
      else if (/^cleanWs\b/.test(s)) L.push(line(`${pad}[WS-CLEANUP] Deleting project workspace...`, 'out'));
      else if (/^input\b/.test(s)) {
        const msg = (s.match(/message\s*:\s*['"]([^'"]*)['"]/) || [])[1] || 'Proceed?';
        L.push(line(`${pad}Input requested: "${msg}"  (a person clicks the button in Jenkins; shown here as approved)`, 'skip'));
      } else if (/^checkout\b|^git\b/.test(s)) L.push(line(`${pad}Cloning the repository...`, 'out'));
      else if (/^withCredentials|^sshagent|^withEnv/.test(s)) L.push(line(`${pad}Masking supported pattern matches of the secret values in the log`, 'out'));
      else if (/^(mail|slackSend)\b/.test(s)) L.push(line(`${pad}Sending a notification`, 'out'));
    }
  }

  function dryJenkins(info) {
    const { pipe, stages, text } = info;
    const L = [];
    const multi = /changeRequest\(\)|buildingTag\(\)|\bbranch\s+['"]|\btag\s+['"]/.test(text);
    const mainBranch = (text.match(/\bbranch\s+['"]([^'"]+)['"]/) || [])[1] || 'main';
    const scenarios = multi
      ? [
          { label: `A push to the "${mainBranch}" branch`, branch: mainBranch, pr: false, tag: null },
          { label: 'A pull request', branch: 'PR-17', pr: true, tag: null },
          ...(/\btag\s+['"]|buildingTag\(\)/.test(text) ? [{ label: 'A version tag (v1.0.0)', branch: 'v1.0.0', pr: false, tag: 'v1.0.0' }] : []),
        ]
      : [{ label: 'One run of the job', branch: mainBranch, pr: false, tag: null }];
    const agentLine = () => {
      const a = child(pipe, /^agent\b/)[0];
      if (a && /docker/.test(a.body)) return `Running inside a Docker container: ${(a.body.match(/image\s+['"]([^'"]+)['"]/) || [])[1] || 'image'}`;
      if (/^\s*agent\s+none/m.test(ownText(pipe)) && !a) return 'No agent at pipeline level (each stage picks its own)';
      return 'Running on an available agent (the built-in node or any connected agent)';
    };
    for (const sc of scenarios) {
      const env = { BUILD_NUMBER: '1', BRANCH_NAME: sc.branch, JOB_NAME: 'my-job', BUILD_URL: 'http://jenkins/job/my-job/1/', CHANGE_ID: sc.pr ? '17' : '', CHANGE_BRANCH: sc.pr ? 'feature-login' : '', CHANGE_TARGET: sc.pr ? mainBranch : '', TAG_NAME: sc.tag || '' };
      L.push(line(`━━ ${sc.label} ━━`, 'head'));
      if (multi) L.push(line(`# Variables Jenkins would set: BRANCH_NAME=${sc.branch}${sc.pr ? ', CHANGE_ID=17, CHANGE_TARGET=' + mainBranch : ''}${sc.tag ? ', TAG_NAME=' + sc.tag : ''}`, 'why'));
      L.push(line('Started by user admin', 'out'));
      L.push(line('[Pipeline] Start of Pipeline', 'out'));
      L.push(line(`[Pipeline] ${agentLine()}`, 'out'));
      const row = [];
      for (const st of stages) {
        const name = stageName(st);
        const when = child(st, /^when$/)[0];
        const run = !when || evalWhen(when, sc);
        if (!run) {
          L.push(line(`[Pipeline] { (${name})`, 'out'));
          L.push(line(`Stage "${name}" skipped due to when conditional`, 'skip'));
          L.push(line('[Pipeline] }', 'out'));
          row.push([name, 'skip']);
          continue;
        }
        L.push(line(`[Pipeline] { (${name})`, 'out'));
        const mx = child(st, /^matrix$/)[0];
        if (mx) {
          const axes = [...mx.body.matchAll(/name\s+['"]([^'"]+)['"]\s*values\s+([^\n]+)/g)].map((m) => ({ name: m[1], values: [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]) }));
          let cells = [{}];
          for (const ax of axes) cells = cells.flatMap((c) => ax.values.map((v) => Object.assign({}, c, { [ax.name]: v })));
          L.push(line(`# The matrix makes ${cells.length} run(s) at the same time: one for each combination.`, 'why'));
          const inner = child(child(mx, /^stages$/)[0] || { children: [] }, /^stage\s*\(/);
          for (const c of cells) {
            const tag = Object.entries(c).map(([k, v]) => `${k}=${v}`).join(', ');
            L.push(line(`[${tag}] Running`, 'out'));
            for (const is of inner) drySteps((child(is, /^steps$/)[0] || { body: '' }).body, L, `[${tag}]   `, env);
          }
        } else {
          const par = child(st, /^parallel$/)[0];
          if (par) for (const ps of child(par, /^stage\s*\(/)) drySteps((child(ps, /^steps$/)[0] || { body: '' }).body, L, `  (${stageName(ps)}) `, env);
          drySteps((child(st, /^steps$/)[0] || { body: '' }).body, L, '  ', env);
        }
        const gate = child(st, /^steps$/)[0] && /\binput\b/.test(child(st, /^steps$/)[0].body);
        L.push(line('[Pipeline] }', 'out'));
        row.push([name, gate ? 'wait' : 'ok']);
      }
      const post = child(pipe, /^post$/)[0];
      if (post && child(post, /^always$/).length) L.push(line('[Pipeline] post: always { ... }', 'out'));
      L.push(line('[Pipeline] End of Pipeline', 'out'));
      L.push(line('Finished: SUCCESS', 'ok'));
      L.push(line(`  Stages: ${row.map(([n, s]) => `${s === 'skip' ? '⊘' : s === 'wait' ? '⏸' : '✓'} ${n}`).join('   ')}`, 'head'));
      L.push(line('# ✓ ran   ⊘ skipped by a when condition   ⏸ waited for a person', 'why'));
      L.push(line(''));
    }
    L.push(line('# This is a simulation. Real output also contains what your commands print (npm, pytest and so on), and a failing command would turn the run red.', 'why'));
    return L;
  }

  function dryCompose(file, comp) {
    const L = [line('$ docker compose up -d', 'cmd')];
    const svcs = comp.value.services;
    const hasBuild = Object.values(svcs).some((s) => s.build);
    if (hasBuild) {
      L.push(line('[+] Building (reads the Dockerfile)', 'out'));
      L.push(line('# build: . means "make the image from the Dockerfile in this folder". That step also installs your plugins.', 'why'));
    }
    L.push(line('[+] Running', 'out'));
    L.push(line(' ✔ Network default            Created', 'ok'));
    for (const v of Object.keys(comp.value.volumes || {})) L.push(line(` ✔ Volume "${v}"  Created`, 'ok'));
    for (const [n, s] of Object.entries(svcs)) {
      L.push(line(` ✔ Container ${s.container_name || n}  Started`, 'ok'));
      for (const p of s.ports || []) L.push(line(`# Port ${p}: open http://localhost:${String(p).split(':')[0]} on this machine.`, 'why'));
    }
    if (comp.used.length) L.push(line(`# Compose swaps in ${comp.used.map((v) => '${' + v + '}').join(', ')} from your .env file before starting.`, 'why'));
    return L;
  }

  function dryShell(file) {
    const L = [line(`$ bash ${base(file.path)}`, 'cmd')];
    let note = '';
    for (const raw of textOf(file).split('\n')) {
      const s = raw.trim();
      if (!s) continue;
      if (s.startsWith('#!')) continue;
      if (s.startsWith('#')) {
        note = s.replace(/^#\s*/, '');
        continue;
      }
      if (/^(set |[A-Z_]+=)/.test(s)) continue;
      L.push(line(`+ ${s.length > 90 ? s.slice(0, 88) + '...' : s}`, 'out'));
      if (note) {
        L.push(line(`# ${note}`, 'why'));
        note = '';
      }
    }
    L.push(line('# These are the commands the script would run, in order. Read each "+" line as one step.', 'why'));
    return L;
  }

  function dryCasc(value) {
    const L = [line('Jenkins starts and reads jenkins.yaml (Configuration as Code):', 'cmd')];
    const j = value.jenkins || {};
    if (j.systemMessage) L.push(line(`+ set the banner: "${j.systemMessage}"`, 'changed'));
    if (j.numExecutors !== undefined) L.push(line(`+ builds on the server itself: ${j.numExecutors} at a time${j.numExecutors === 0 ? ' (agents only)' : ''}`, 'changed'));
    const users = j.securityRealm && j.securityRealm.local && j.securityRealm.local.users;
    if (users) for (const u of users) L.push(line(`+ create user ${u.id} (password from the environment)`, 'changed'));
    if (j.authorizationStrategy) L.push(line(`+ permissions: ${Object.keys(j.authorizationStrategy)[0]}`, 'changed'));
    const loc = value.unclassified && value.unclassified.location;
    if (loc && loc.url) L.push(line(`+ Jenkins URL: ${loc.url}`, 'changed'));
    const cr = value.credentials && value.credentials.system && value.credentials.system.domainCredentials;
    if (cr) for (const d of cr) for (const c of d.credentials || []) { const k = Object.keys(c)[0]; L.push(line(`+ credential "${c[k].id}" (${k})`, 'changed')); }
    L.push(line('# Because the first-run wizard is skipped, this file is the whole setup. Edit the file and reload, instead of clicking in the web page.', 'why'));
    return L;
  }

  /* ---------------------------------------------------------------- *
   *  GitHub Actions: workflow files and dependabot.yml
   * ---------------------------------------------------------------- */

  const GHA_EVENTS = new Set([
    'branch_protection_rule', 'check_run', 'check_suite', 'create', 'delete', 'deployment', 'deployment_status', 'discussion',
    'discussion_comment', 'fork', 'gollum', 'issue_comment', 'issues', 'label', 'merge_group', 'milestone', 'page_build',
    'public', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'pull_request_target', 'push',
    'registry_package', 'release', 'repository_dispatch', 'schedule', 'status', 'watch', 'workflow_call', 'workflow_dispatch',
    'workflow_run',
  ]);

  // Old majors of well-known actions. They run on Node versions GitHub has stopped supporting.
  const GHA_OLD = {
    'actions/checkout': 3, 'actions/setup-node': 3, 'actions/setup-python': 4, 'actions/setup-java': 3, 'actions/setup-go': 4,
    'docker/login-action': 2, 'docker/build-push-action': 4, 'docker/setup-buildx-action': 2, 'docker/metadata-action': 4,
    'github/codeql-action': 2,
  };
  // Majors GitHub switched off. A run that uses them fails.
  const GHA_DEAD = { 'actions/upload-artifact': 3, 'actions/download-artifact': 3, 'actions/cache': 2 };
  const GHA_DEAD_RUNNERS = /^(ubuntu-(16|18|20)\.04|macos-(10\.15|11|12)|windows-(2016|2019))$/;
  const GHA_INJECT = /\$\{\{\s*(github\.(head_ref|event\.(issue\.(title|body)|pull_request\.(title|body|head\.(ref|label)|head\.repo\.default_branch)|comment\.body|review\.body|review_comment\.body|discussion\.(title|body)|pages\.[^}]*\.page_name|head_commit\.(message|author\.(email|name))|commits\S*|workflow_run\.(head_branch|head_commit\.message|head_commit\.author\.(email|name)|display_title)|release\.(name|body))))/;

  const strOf = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

  // The line of a key inside a map (the parser keeps __lines for maps it built).
  const keyLine = (obj, key) => (obj && obj.__lines && obj.__lines[key]) || lineOf(obj) || 0;

  // "main", "release/*", "**" and so on, as a regular expression.
  function globRe(p) {
    const s = String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
    return new RegExp('^' + s + '$');
  }
  const globAny = (pats, v) => (isArr(pats) ? pats : [pats]).some((p) => globRe(strOf(p)).test(v));

  // The events a workflow listens to: { push: {...filters}, schedule: [...] }
  function eventsOf(on) {
    if (typeof on === 'string') return { [on]: {} };
    if (isArr(on)) return Object.fromEntries(on.map((e) => [strOf(e), {}]));
    if (isObj(on)) return Object.fromEntries(Object.entries(on).map(([k, v]) => [k, v === null ? {} : v]));
    return {};
  }

  function checkCron(expr) {
    const f = strOf(expr).trim().split(/\s+/);
    if (f.length !== 5) return `A cron time needs 5 fields (minute hour day month weekday) but this has ${f.length}.`;
    const ranges = [[0, 59, 'minute'], [0, 23, 'hour'], [1, 31, 'day of the month'], [1, 12, 'month'], [0, 6, 'day of the week']];
    for (let i = 0; i < 5; i++) {
      const [lo, hi, label] = ranges[i];
      for (const part of f[i].split(',')) {
        const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
        if (!m) return `The ${label} field "${f[i]}" is not valid cron.`;
        const nums = m[1] === '*' ? [] : m[1].split('-').map(Number);
        if (nums.some((n) => n < lo || n > hi)) return `The ${label} field "${f[i]}" is outside ${lo} to ${hi}.`;
        if (nums.length === 2 && nums[0] > nums[1]) return `The ${label} range "${part}" runs backwards.`;
      }
    }
    return null;
  }

  function usesInfo(u) {
    const s = strOf(u);
    if (s.startsWith('./')) return { kind: 'local', name: s };
    if (s.startsWith('docker://')) return { kind: 'docker', name: s };
    const m = s.match(/^([^@\s]+)(?:@(\S+))?$/);
    if (!m) return { kind: 'bad', name: s };
    const name = m[1];
    const ref = m[2] || '';
    const major = (ref.match(/^v?(\d+)(?:[.\d]*)$/) || [])[1];
    const parts = name.split('/');
    return { kind: 'repo', name, ref, major: major === undefined ? null : Number(major), repoKey: parts.slice(0, 2).join('/'), valid: parts.length >= 2 };
  }

  function checkWorkflow(file, files, out) {
    const text = textOf(file);
    const { value, errors } = parseYaml(text);
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (!errors.length) add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    if (errors.length || !isObj(value)) return null;

    const on = value.on !== undefined ? value.on : value.true;
    if (on === undefined || on === null) add('error', 'Has a trigger', 'A workflow needs an "on:" section that says what starts it.');
    if (!isObj(value.jobs) || !Object.keys(value.jobs).length) {
      add('error', 'Has jobs', 'A workflow needs a "jobs:" section with at least one job.');
      return null;
    }
    const jobs = value.jobs;
    const ev = eventsOf(on);
    add('pass', 'Has jobs', `${Object.keys(jobs).length} job(s): ${Object.keys(jobs).join(', ')}.`);

    // ---- events
    const bad = Object.keys(ev).filter((k) => !GHA_EVENTS.has(k));
    if (on !== undefined && on !== null) {
      if (bad.length) add('error', 'Events are real', `"${bad.join('", "')}" is not an event GitHub knows. Events use underscores, such as pull_request.`, keyLine(value, 'on'));
      else add('pass', 'Events are real', `Starts on: ${Object.keys(ev).join(', ')}.`);
    }
    if (isObj(ev.push) && (ev.push.branches !== undefined) && ev.push['branches-ignore'] !== undefined) add('error', 'Branch filters', 'push uses both "branches" and "branches-ignore". GitHub allows only one of them.', lineOf(ev.push));
    if (ev.schedule !== undefined) {
      const sch = isArr(ev.schedule) ? ev.schedule : [];
      if (!sch.length) add('error', 'Schedule has a time', 'schedule needs a list with "- cron: ...".', keyLine(isObj(on) ? on : value, 'schedule'));
      for (const s of sch) {
        const c = isObj(s) ? s.cron : null;
        const msg = c === undefined || c === null ? 'Each schedule entry needs "cron:".' : checkCron(c);
        if (msg) add('error', 'Cron time is valid', msg, lineOf(s));
        else {
          add('pass', 'Cron time is valid', `"${c}" is valid. GitHub reads it as UTC.`);
          if (/^\*\/[1-4]\s/.test(strOf(c)) || /^\*\s/.test(strOf(c))) add('info', 'Schedule is very frequent', 'GitHub runs scheduled workflows at most every 5 minutes, and may start them late.', lineOf(s));
        }
      }
    }

    // ---- permissions
    const perm = (p, where, ln) => {
      if (p === 'write-all') add('warn', 'Permissions are small', `${where} gives the token write access to everything ("write-all"). List only what is needed.`, ln);
    };
    const jobIds = Object.keys(jobs);
    const topPerm = value.permissions;
    perm(topPerm, 'The workflow', keyLine(value, 'permissions'));
    const noPerm = jobIds.filter((id) => isObj(jobs[id]) && jobs[id].permissions === undefined);
    if (topPerm === undefined && noPerm.length) add('warn', 'Permissions are set', 'No "permissions:" block. Depending on your repository settings the token may get broad write access. Add "permissions: contents: read" and raise it only where needed.');
    else add('pass', 'Permissions are set', 'The token’s rights are written down.');

    // ---- per job
    let missingTimeout = [];
    const ids = new Set(jobIds);
    const graph = {};
    for (const id of jobIds) {
      const j = jobs[id];
      const jl = keyLine(jobs, id);
      if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) add('error', 'Job names are valid', `The job ID "${id}" must start with a letter or underscore and use letters, digits, - and _ only.`, jl);
      if (!isObj(j)) { add('error', 'Job is a map', `Job "${id}" has nothing inside it.`, jl); continue; }
      permCheck: perm(j.permissions, `Job "${id}"`, keyLine(j, 'permissions'));
      const reusable = j.uses !== undefined;
      if (!reusable) {
        if (j['runs-on'] === undefined) add('error', 'Job has runs-on', `Job "${id}" has no "runs-on:". GitHub does not know which machine to use.`, jl);
        else {
          const ro = j['runs-on'];
          const names = isArr(ro) ? ro.map(strOf) : isObj(ro) ? [] : [strOf(ro)];
          for (const r of names) if (GHA_DEAD_RUNNERS.test(r)) add('error', 'Runner still exists', `Job "${id}" asks for ${r}. GitHub has retired that machine image, so the job would wait forever. Use ubuntu-latest or a newer version.`, keyLine(j, 'runs-on'));
        }
        if (!isArr(j.steps) || !j.steps.length) add('error', 'Job has steps', `Job "${id}" has no "steps:".`, jl);
        if (j['timeout-minutes'] === undefined) missingTimeout.push(id);
      }
      if (j['continue-on-error'] === true) add('info', 'continue-on-error', `Job "${id}" can fail without failing the run.`, keyLine(j, 'continue-on-error'));
      const needs = j.needs === undefined ? [] : isArr(j.needs) ? j.needs.map(strOf) : [strOf(j.needs)];
      graph[id] = needs;
      for (const n of needs) {
        if (n === id) add('error', 'needs is valid', `Job "${id}" waits for itself.`, keyLine(j, 'needs'));
        else if (!ids.has(n)) add('error', 'needs is valid', `Job "${id}" needs "${n}", but there is no job with that name.`, keyLine(j, 'needs'));
      }
      // matrix
      let mkeys = new Set();
      const strat = isObj(j.strategy) ? j.strategy : null;
      if (strat && isObj(strat.matrix)) {
        for (const k of Object.keys(strat.matrix)) if (k !== 'include' && k !== 'exclude') mkeys.add(k);
        for (const inc of isArr(strat.matrix.include) ? strat.matrix.include : []) if (isObj(inc)) for (const k of Object.keys(inc)) mkeys.add(k);
      }
      const stepIds = new Set((isArr(j.steps) ? j.steps : []).filter(isObj).map((s) => s.id).filter(Boolean));

      // steps
      (isArr(j.steps) ? j.steps : []).forEach((s, i) => {
        if (!isObj(s)) return;
        const sl = lineOf(s) || jl;
        const label = s.name ? `"${s.name}"` : `step ${i + 1}`;
        const hasRun = s.run !== undefined;
        const hasUses = s.uses !== undefined;
        if (!hasRun && !hasUses) add('error', 'Step does something', `In job "${id}", ${label} has neither "run:" nor "uses:".`, sl);
        if (hasRun && hasUses) add('error', 'Step does something', `In job "${id}", ${label} has both "run:" and "uses:". A step does one or the other.`, sl);
        if (hasUses) {
          const u = usesInfo(s.uses);
          const ul = keyLine(s, 'uses');
          if (u.kind === 'bad' || (u.kind === 'repo' && !u.valid)) add('error', 'Action name is valid', `"${strOf(s.uses)}" is not written as owner/name@version.`, ul);
          else if (u.kind === 'repo') {
            if (!u.ref) add('error', 'Actions have a version', `"${u.name}" has no @version. Write something like ${u.name}@v1, so the step cannot change under you.`, ul);
            else if (/^(main|master|latest|HEAD|develop|dev)$/.test(u.ref)) add('warn', 'Actions are pinned', `"${u.name}@${u.ref}" follows a moving branch. Whatever its owner pushes next will run in your workflow. Use a version tag or a full commit ID.`, ul);
            else {
              if (GHA_DEAD[u.repoKey] && u.major !== null && u.major <= GHA_DEAD[u.repoKey]) add('error', 'Action version is alive', `${u.name}@${u.ref} was switched off by GitHub, so the step fails. Use a newer major version.`, ul);
              else if (GHA_OLD[u.repoKey] && u.major !== null && u.major <= GHA_OLD[u.repoKey]) add('warn', 'Action version is current', `${u.name}@${u.ref} is old and runs on a Node version GitHub no longer supports. Move to a newer major version.`, ul);
            }
            if (/^actions\/(upload|download)-artifact$/.test(u.repoKey) && /^v\d+/.test(u.ref)) {
              /* nothing more to say */
            }
          }
        }
        if (hasRun) {
          const code = strOf(s.run);
          const rl = keyLine(s, 'run');
          const m = code.match(GHA_INJECT);
          if (m) add('error', 'No script injection', `Job "${id}": ${m[0].trim()} is pasted straight into a shell command. Text from other people (titles, comments, branch names) can then run as code. Put it in env: first and read it as a shell variable.`, rl);
          else if (/\$\{\{\s*inputs\./.test(code)) add('warn', 'Inputs go through env', `Job "${id}": an input is pasted straight into a shell command. Pass it through env: and read it as a variable.`, rl);
          if (/\$\{\{\s*secrets\./.test(code)) add(/\becho\b/.test(code) ? 'error' : 'warn', 'Secrets stay in env', `Job "${id}": a secret is written directly in a command${/\becho\b/.test(code) ? ' that prints it' : ''}. Put it in env: and read it as a shell variable. Anything printed to the log can leak.`, rl);
          if (/::(set-output|save-state)\b|\bset-env\b|::add-path\b/.test(code)) add('error', 'Retired commands', `Job "${id}": ::set-output, ::save-state, set-env and add-path stopped working. Write to $GITHUB_OUTPUT, $GITHUB_STATE, $GITHUB_ENV or $GITHUB_PATH instead.`, rl);
          if (/curl[^\n|]*\|\s*(sudo\s+)?(ba)?sh\b/.test(code)) add('warn', 'No blind downloads', `Job "${id}": a script is downloaded and run in one go. If the site is hacked, so are you. Download it, check it, then run it.`, rl);
        }
        // literal secrets
        for (const sect of ['env', 'with']) {
          const m = s[sect];
          if (!isObj(m)) continue;
          for (const [k, v] of Object.entries(m)) {
            if (SECRET_NAME.test(k) && typeof v === 'string' && v && !/\$\{\{/.test(v) && !PLACEHOLDER.test(v)) add('error', 'No secrets in the file', `Job "${id}": ${k} holds a real-looking value written in the file. Use \${{ secrets.NAME }}. Treat this one as leaked and replace it.`, keyLine(m, k));
          }
        }
        // checkout of the pull request's own code under pull_request_target
        if (ev.pull_request_target && hasUses && /^actions\/checkout/.test(strOf(s.uses)) && isObj(s.with) && /github\.event\.pull_request\.head|github\.head_ref/.test(strOf(s.with.ref))) {
          add('error', 'Pull request code is not trusted', `Job "${id}": pull_request_target runs with your secrets, and this step checks out the pull request’s own code. A stranger’s code would run with your secrets.`, keyLine(s.with, 'ref'));
        }
        // expression checks on the whole step
        const stepText = JSON.stringify(s);
        for (const m2 of stepText.matchAll(/\bmatrix\.([A-Za-z_][\w-]*)/g)) {
          if (!mkeys.has(m2[1])) add('error', 'Matrix value exists', `Job "${id}" reads matrix.${m2[1]}, but its matrix has no "${m2[1]}".`, sl);
        }
        for (const m2 of stepText.matchAll(/\bneeds\.([A-Za-z_][\w-]*)/g)) {
          if (!needs.includes(m2[1])) add('error', 'needs lists what it reads', `Job "${id}" reads needs.${m2[1]}, but "${m2[1]}" is not in its needs: list.`, sl);
        }
        for (const m2 of stepText.matchAll(/\bsteps\.([A-Za-z_][\w-]*)\./g)) {
          if (!stepIds.has(m2[1])) add('warn', 'Step ID exists', `Job "${id}" reads steps.${m2[1]}, but no step in this job has "id: ${m2[1]}".`, sl);
        }
      });
    }
    // cycles
    const state = {};
    let cyc = null;
    const walk = (n, stack) => {
      if (cyc || !graph[n]) return;
      if (state[n] === 1) { cyc = [...stack.slice(stack.indexOf(n)), n]; return; }
      if (state[n] === 2) return;
      state[n] = 1;
      for (const m of graph[n]) walk(m, [...stack, n]);
      state[n] = 2;
    };
    for (const id of jobIds) walk(id, []);
    if (cyc) add('error', 'Jobs do not wait in a circle', `These jobs wait for each other forever: ${cyc.join(' → ')}.`);
    if (missingTimeout.length) add('info', 'Jobs have a time limit', `No timeout-minutes on: ${missingTimeout.join(', ')}. A stuck job can run for 6 hours and use your free minutes.`);

    // ${{ must close
    text.split('\n').forEach((l, i) => {
      const t = l.replace(/#.*$/, '');
      if ((t.match(/\$\{\{/g) || []).length !== (t.match(/\}\}/g) || []).length && !/\{\{[a-z]/.test(t)) add('error', 'Expressions are closed', 'A ${{ is not closed with }} on this line.', i + 1);
    });
    return { value, ev, jobs, text };
  }

  // ----- tiny evaluator for "if:" lines. Returns true, false or null (cannot tell).
  function evalCond(expr, ctx) {
    let e = strOf(expr).trim().replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
    if (e === '') return true;
    const tokens = [];
    const re = /\s*(&&|\|\||==|!=|!|\(|\)|,|'(?:[^']|'')*'|[A-Za-z_][\w.\-]*|\d+)/y;
    let m;
    let pos = 0;
    while (pos < e.length && (m = (re.lastIndex = pos, re.exec(e)))) { tokens.push(m[1]); pos = re.lastIndex; }
    if (pos < e.length && e.slice(pos).trim()) return null;
    let i = 0;
    const lit = (t) => (t[0] === "'" ? t.slice(1, -1).replace(/''/g, "'") : t);
    const val = (t) => {
      if (t[0] === "'") return lit(t);
      if (t === 'true') return true;
      if (t === 'false') return false;
      if (/^\d+$/.test(t)) return Number(t);
      if (Object.prototype.hasOwnProperty.call(ctx.vars, t)) return ctx.vars[t];
      return undefined;
    };
    const unknown = Symbol('unknown');
    function primary() {
      const t = tokens[i++];
      if (t === undefined) throw unknown;
      if (t === '!') { const v = primary(); if (v === unknown) return unknown; return !v; }
      if (t === '(') { const v = or(); if (tokens[i++] !== ')') throw unknown; return v; }
      if (tokens[i] === '(') {
        i++;
        const args = [];
        while (tokens[i] !== ')') { if (tokens[i] === undefined) throw unknown; if (tokens[i] === ',') { i++; continue; } args.push(or()); }
        i++;
        const [a, b] = args;
        if (a === unknown || (b === unknown && args.length > 1)) return unknown;
        const fn = t.toLowerCase();
        if (fn === 'always') return true;
        if (fn === 'success') return ctx.success !== false;
        if (fn === 'failure') return false;
        if (fn === 'cancelled') return false;
        if (fn === 'startswith') return strOf(a).toLowerCase().startsWith(strOf(b).toLowerCase());
        if (fn === 'endswith') return strOf(a).toLowerCase().endsWith(strOf(b).toLowerCase());
        if (fn === 'contains') return strOf(a).toLowerCase().includes(strOf(b).toLowerCase());
        return unknown;
      }
      const v = val(t);
      return v === undefined ? unknown : v;
    }
    function eq() {
      let l = primary();
      while (tokens[i] === '==' || tokens[i] === '!=') {
        const op = tokens[i++];
        const r = primary();
        if (l === unknown || r === unknown) { l = unknown; continue; }
        const same = strOf(l).toLowerCase() === strOf(r).toLowerCase();
        l = op === '==' ? same : !same;
      }
      return l;
    }
    function and() {
      let l = eq();
      while (tokens[i] === '&&') { i++; const r = eq(); l = l === false || r === false ? false : l === unknown || r === unknown ? unknown : Boolean(l) && Boolean(r); }
      return l;
    }
    function or() {
      let l = and();
      while (tokens[i] === '||') { i++; const r = and(); l = l === true || r === true ? true : l === unknown || r === unknown ? unknown : Boolean(l) || Boolean(r); }
      return l;
    }
    try {
      const v = or();
      if (i < tokens.length) return null;
      return v === unknown ? null : Boolean(v);
    } catch (x) {
      return null;
    }
  }

  function expandMatrix(strat) {
    if (!strat || !isObj(strat.matrix)) return null;
    const m = strat.matrix;
    const keys = Object.keys(m).filter((k) => k !== 'include' && k !== 'exclude');
    let cells = [{}];
    for (const k of keys) {
      const vals = m[k];
      if (!isArr(vals)) return { unknown: true, keys };
      cells = cells.flatMap((c) => vals.map((v) => ({ ...c, [k]: v })));
    }
    for (const ex of isArr(m.exclude) ? m.exclude : []) {
      if (!isObj(ex)) continue;
      cells = cells.filter((c) => !Object.entries(ex).every(([k, v]) => strOf(c[k]) === strOf(v)));
    }
    for (const inc of isArr(m.include) ? m.include : []) {
      if (!isObj(inc)) continue;
      const hits = cells.filter((c) => keys.every((k) => inc[k] === undefined || strOf(c[k]) === strOf(inc[k])));
      if (hits.length && keys.some((k) => inc[k] !== undefined)) hits.forEach((c) => Object.assign(c, inc));
      else cells.push({ ...inc });
    }
    return { cells, keys };
  }

  const ACTION_NOTES = {
    'actions/checkout': 'copies your repository onto the machine',
    'actions/setup-node': 'installs Node.js',
    'actions/setup-python': 'installs Python',
    'actions/setup-java': 'installs Java',
    'actions/setup-go': 'installs Go',
    'actions/cache': 'restores or saves a cache',
    'actions/upload-artifact': 'saves files from this run for download',
    'actions/download-artifact': 'fetches files an earlier job saved',
    'docker/setup-buildx-action': 'sets up the Docker builder',
    'docker/setup-qemu-action': 'lets the machine build for ARM',
    'docker/login-action': 'signs in to the registry',
    'docker/metadata-action': 'works out image names and tags',
    'docker/build-push-action': 'builds the image (and pushes it when allowed)',
    'actions/configure-pages': 'reads the Pages settings',
    'actions/upload-pages-artifact': 'packs the site for Pages',
    'actions/deploy-pages': 'publishes the site to GitHub Pages',
    'github/codeql-action': 'runs the CodeQL security scan',
  };

  function dryWorkflow(info) {
    const { value, ev, jobs } = info;
    const L = [];
    const mainBranch = (isObj(ev.push) && isArr(ev.push.branches) && strOf(ev.push.branches.find((b) => !/[*!]/.test(strOf(b))))) || 'main';
    const scenarios = [];
    const filt = (e, kind, name) => {
      if (!isObj(e)) return true;
      const list = kind === 'tag' ? e.tags : e.branches;
      const ign = kind === 'tag' ? e['tags-ignore'] : e['branches-ignore'];
      if (kind === 'tag') { if (e.tags === undefined && e.branches !== undefined) return false; } else if (e.branches === undefined && e.tags !== undefined && !e['branches-ignore']) return false;
      if (list !== undefined && !globAny(list, name)) return false;
      if (ign !== undefined && globAny(ign, name)) return false;
      return true;
    };
    if (ev.push) {
      scenarios.push({ label: `A push to the "${mainBranch}" branch`, event: 'push', ref: `refs/heads/${mainBranch}`, name: mainBranch, type: 'branch', ok: filt(ev.push, 'branch', mainBranch) });
      scenarios.push({ label: 'A push to a feature branch ("feature-x")', event: 'push', ref: 'refs/heads/feature-x', name: 'feature-x', type: 'branch', ok: filt(ev.push, 'branch', 'feature-x') });
      if (isObj(ev.push) && (ev.push.tags !== undefined || ev.push['tags-ignore'] !== undefined)) scenarios.push({ label: 'A push of the tag "v1.0.0"', event: 'push', ref: 'refs/tags/v1.0.0', name: 'v1.0.0', type: 'tag', ok: filt(ev.push, 'tag', 'v1.0.0') });
    }
    if (ev.pull_request || ev.pull_request_target) {
      const e = ev.pull_request || ev.pull_request_target;
      scenarios.push({ label: `A pull request into "${mainBranch}"`, event: ev.pull_request ? 'pull_request' : 'pull_request_target', ref: 'refs/pull/7/merge', name: '7/merge', type: 'branch', ok: isObj(e) && e.branches !== undefined ? globAny(e.branches, mainBranch) : true });
    }
    if (ev.schedule) scenarios.push({ label: 'The schedule fires', event: 'schedule', ref: `refs/heads/${mainBranch}`, name: mainBranch, type: 'branch', ok: true });
    if (ev.workflow_dispatch) scenarios.push({ label: 'Someone presses "Run workflow"', event: 'workflow_dispatch', ref: `refs/heads/${mainBranch}`, name: mainBranch, type: 'branch', ok: true });
    for (const k of Object.keys(ev)) if (!['push', 'pull_request', 'pull_request_target', 'schedule', 'workflow_dispatch'].includes(k) && GHA_EVENTS.has(k) && scenarios.length < 6) scenarios.push({ label: `The "${k}" event`, event: k, ref: `refs/heads/${mainBranch}`, name: mainBranch, type: 'branch', ok: true, generic: true });

    for (const sc of scenarios) {
      L.push(line(`━━ ${sc.label} ━━`, 'head'));
      if (!sc.ok) {
        L.push(line('No run. This event does not match the branch or tag filters in "on:".', 'skip'));
        L.push(line('# GitHub starts nothing, so nothing appears in the Actions tab.', 'why'));
        continue;
      }
      if (sc.generic) L.push(line('# Stanza does not know this event’s details, so conditions that depend on them are shown as "cannot tell".', 'why'));
      const vars = { 'github.event_name': sc.event, 'github.ref': sc.ref, 'github.ref_name': sc.name, 'github.ref_type': sc.type, 'github.actor': 'you', 'github.repository': 'you/your-repo', 'github.workflow': strOf(value.name) || 'workflow', 'github.base_ref': sc.event.startsWith('pull_request') ? mainBranch : '', 'github.head_ref': sc.event.startsWith('pull_request') ? 'feature-x' : '' };
      const ctx = { vars, success: true };
      L.push(line(`Event: ${sc.event}  ·  ref: ${sc.ref}`, 'out'));
      const ids = Object.keys(jobs);
      const status = {};
      const done = new Set();
      let wave = 0;
      let guard = 0;
      while (done.size < ids.length && guard++ < 20) {
        const ready = ids.filter((id) => !done.has(id) && (isObj(jobs[id]) ? (jobs[id].needs === undefined ? [] : isArr(jobs[id].needs) ? jobs[id].needs.map(strOf) : [strOf(jobs[id].needs)]) : []).every((n) => done.has(n) || !jobs[n]));
        if (!ready.length) break;
        wave++;
        if (ids.length > 1) L.push(line(`# Round ${wave}: ${ready.join(', ')} ${ready.length > 1 ? 'start at the same time' : 'starts'}.`, 'why'));
        for (const id of ready) {
          done.add(id);
          const j = jobs[id];
          if (!isObj(j)) { status[id] = 'skip'; continue; }
          const needs = j.needs === undefined ? [] : isArr(j.needs) ? j.needs.map(strOf) : [strOf(j.needs)];
          const alwaysCond = /always\(\)|failure\(\)|cancelled\(\)/.test(strOf(j.if));
          const skippedNeed = needs.find((n) => status[n] === 'skip');
          if (skippedNeed && !alwaysCond) {
            L.push(line(`Job "${id}": skipped, because "${skippedNeed}" was skipped.`, 'skip'));
            status[id] = 'skip';
            continue;
          }
          if (j.if !== undefined) {
            const r = evalCond(j.if, ctx);
            if (r === false) { L.push(line(`Job "${id}": skipped, its "if:" is false here.`, 'skip')); status[id] = 'skip'; continue; }
            if (r === null) L.push(line(`# Job "${id}" has an "if:" Stanza cannot work out, so it is shown as running.`, 'why'));
          }
          const mx = expandMatrix(isObj(j.strategy) ? j.strategy : null);
          if (mx && mx.unknown) L.push(line(`# Job "${id}" builds its matrix from an expression, so it is shown once.`, 'why'));
          const cells = mx && mx.cells ? mx.cells : [null];
          if (mx && mx.cells) L.push(line(`# Job "${id}" is a matrix: ${cells.length} job(s) at the same time, one for each combination.`, 'why'));
          for (const cell of cells) {
            const sub = (s) => strOf(s).replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (all, k) => (cell && cell[k] !== undefined ? strOf(cell[k]) : all)).replace(/\$\{\{\s*(github\.[\w.]+)\s*\}\}/g, (all, k) => (vars[k] !== undefined ? strOf(vars[k]) : all));
            const suffix = cell && mx.keys.length ? ` (${mx.keys.map((k) => strOf(cell[k])).join(', ')})` : '';
            const jname = sub(strOf(j.name) || id) + (j.name ? '' : suffix);
            const runner = isArr(j['runs-on']) ? j['runs-on'].map(sub).join(', ') : j.uses ? 'a reusable workflow' : sub(strOf(j['runs-on']) || 'a machine');
            L.push(line(`▶ ${jname}`, 'head'));
            if (j.environment) L.push(line(`  # Uses environment "${strOf(isObj(j.environment) ? j.environment.name : j.environment)}". If it has required reviewers, the job waits here for approval.`, 'why'));
            L.push(line(`  Runner: ${runner}`, 'out'));
            if (j.uses) { L.push(line(`  Calls the reusable workflow ${strOf(j.uses)}`, 'ok')); continue; }
            L.push(line('  ✓ Set up job', 'ok'));
            for (const s of isArr(j.steps) ? j.steps : []) {
              if (!isObj(s)) continue;
              const cctx = { ...ctx };
              if (s.if !== undefined) {
                const r = evalCond(sub(s.if), cctx);
                if (r === false) { L.push(line(`  – ${stepLabel(s, sub)}  (skipped: "if:" is false)`, 'skip')); continue; }
                if (r === null) L.push(line(`  # The "if:" on the next step is not something Stanza can work out. Shown as running.`, 'why'));
              }
              if (s.uses !== undefined) {
                const u = usesInfo(s.uses);
                const note = u.kind === 'repo' ? ACTION_NOTES[u.repoKey] || ACTION_NOTES[u.name] || ACTION_NOTES[u.name.split('/').slice(0, 2).join('/')] : null;
                L.push(line(`  ✓ ${stepLabel(s, sub)}${note ? `  → ${note}` : ''}`, 'ok'));
              } else if (s.run !== undefined) {
                L.push(line(`  ✓ ${s.name ? sub(s.name) : 'Run'}`, 'ok'));
                for (const cmd of sub(s.run).split('\n').filter((c) => c.trim()).slice(0, 6)) L.push(line(`    $ ${cmd.trim()}`, 'cmd'));
              }
            }
            L.push(line('  ✓ Complete job', 'ok'));
            status[id] = 'ok';
          }
          if (!status[id]) status[id] = 'ok';
        }
      }
      L.push(line('# Simulated: every command is assumed to succeed. Nothing is run.', 'why'));
    }
    if (!scenarios.length) L.push(line('No scenario to show: this workflow has no events Stanza can walk through.', 'out'));
    return L;
  }

  function stepLabel(s, sub) {
    if (s.name) return sub(s.name);
    if (s.uses !== undefined) return `Run ${sub(s.uses)}`;
    return `Run ${sub(strOf(s.run).split('\n')[0])}`;
  }

  const DEP_ECO = new Set(['bundler', 'cargo', 'composer', 'devcontainers', 'docker', 'docker-compose', 'dotnet-sdk', 'elm', 'github-actions', 'gitsubmodule', 'gomod', 'gradle', 'helm', 'maven', 'mix', 'npm', 'nuget', 'pip', 'pub', 'swift', 'terraform', 'uv', 'bun', 'opentofu', 'conda', 'rust-toolchain', 'vcpkg']);

  function checkDependabot(file, out) {
    const { value, errors } = parseYaml(textOf(file));
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (!errors.length) add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    if (errors.length || !isObj(value)) return null;
    if (value.version !== 2) add('error', 'Version is 2', 'The first line must be "version: 2".', keyLine(value, 'version'));
    else add('pass', 'Version is 2', 'The file format version is right.');
    if (!isArr(value.updates) || !value.updates.length) { add('error', 'Has updates', 'A dependabot.yml needs an "updates:" list with at least one entry.'); return null; }
    for (const u of value.updates) {
      if (!isObj(u)) continue;
      const eco = strOf(u['package-ecosystem']);
      const ul = lineOf(u);
      if (!eco) add('error', 'Ecosystem is named', 'An entry has no "package-ecosystem:".', ul);
      else if (!DEP_ECO.has(eco)) add('error', 'Ecosystem is real', `"${eco}" is not an ecosystem Dependabot knows. Examples: npm, pip, maven, gomod, docker, github-actions.`, keyLine(u, 'package-ecosystem'));
      else add('pass', 'Ecosystem is real', `${eco} is a valid ecosystem.`);
      if (u.directory === undefined && u.directories === undefined) add('error', 'Directory is set', `${eco || 'An entry'} needs "directory:" (use "/" for the top of the project).`, ul);
      else if (typeof u.directory === 'string' && !u.directory.startsWith('/')) add('error', 'Directory starts with /', `directory "${u.directory}" must start with "/".`, keyLine(u, 'directory'));
      if (!isObj(u.schedule) || !u.schedule.interval) add('error', 'Schedule is set', `${eco || 'An entry'} needs "schedule:" with an "interval:".`, ul);
      else if (!['daily', 'weekly', 'monthly', 'quarterly', 'semiannually', 'yearly', 'cron'].includes(strOf(u.schedule.interval))) add('error', 'Interval is valid', `"${u.schedule.interval}" is not an interval. Use daily, weekly or monthly.`, keyLine(u.schedule, 'interval'));
    }
    return value;
  }

  function dryDependabot(value) {
    const L = [line('Dependabot reads .github/dependabot.yml on the default branch:', 'cmd')];
    for (const u of value.updates) {
      if (!isObj(u)) continue;
      const lim = u['open-pull-requests-limit'] === undefined ? 5 : u['open-pull-requests-limit'];
      L.push(line(`${isObj(u.schedule) ? strOf(u.schedule.interval) : '?'}: checks ${strOf(u['package-ecosystem'])} in ${strOf(u.directory || (isArr(u.directories) ? u.directories.join(', ') : '?'))}`, 'changed'));
      L.push(line(`    opens up to ${lim} pull request(s) when a newer version exists`, 'out'));
    }
    L.push(line('# Dependabot is run by GitHub. This is a description, not a real scan.', 'why'));
    return L;
  }

  /* ---------------------------------------------------------------- *
   *  Argo CD (Application, ApplicationSet, AppProject)
   * ---------------------------------------------------------------- */

  const AC_SYNC_OPTS = new Set(['Validate', 'CreateNamespace', 'PrunePropagationPolicy', 'PruneLast', 'Replace', 'ServerSideApply', 'ApplyOutOfSyncOnly', 'RespectIgnoreDifferences', 'FailOnSharedResource', 'SkipDryRunOnMissingResource', 'Force', 'Prune', 'Delete', 'ClientSideApplyMigration']);
  const AC_HOOKS = new Set(['PreSync', 'Sync', 'PostSync', 'SyncFail', 'Skip', 'PostDelete']);
  const AC_GEN = new Set(['list', 'git', 'clusters', 'cluster', 'matrix', 'merge', 'scmProvider', 'pullRequest', 'clusterDecisionResource', 'plugin']);
  const AC_DUR = /^\d+(ms|s|m|h)$/;
  const AC_BUILTIN = new Set(['name', 'server', 'path', 'metadata', 'values', 'nameNormalized', 'project', 'branch', 'number', 'head_sha', 'labels', 'basename', 'basenameNormalized', 'segments', 'index']);

  function acDocs(text) {
    const lines = text.split('\n');
    const docs = [];
    let cur = { start: 0, lines: [] };
    const real = (d) => d.lines.some((x) => x.trim() && !x.trim().startsWith('#'));
    for (let i = 0; i < lines.length; i++) {
      if (/^---\s*$/.test(lines[i])) {
        if (real(cur)) docs.push(cur);
        cur = { start: i + 1, lines: [] };
      } else cur.lines.push(lines[i]);
    }
    if (real(cur)) docs.push(cur);
    return docs;
  }

  function acRepoCheck(url, ln, add) {
    if (/^https?:\/\/[^/@\s]+:[^/@\s]*@/.test(url) || /^https?:\/\/[^/@\s]*(token|ghp_|glpat-)[^/@\s]*@/i.test(url)) add('error', 'No password in the address', 'The repository address contains a login. Anyone who can read Git can read it. Add the repository with a Secret instead.', ln);
    else if (/^http:\/\//.test(url)) add('warn', 'Repository uses https', `"${url}" is plain http. Use https:// so nothing travels unencrypted.`, ln);
    else if (!/^(https:\/\/[^/\s]+\/\S+|ssh:\/\/git@\S+|git@[\w.-]+:\S+)$/.test(url)) add('error', 'Repository address looks right', `"${url}" is not an address Argo CD can use. Use https://host/owner/repo.git or git@host:owner/repo.git.`, ln);
    else add('pass', 'Repository address looks right', 'The repository address has a valid shape.');
  }

  function acSpec(spec, where, add, tpl) {
    // `tpl` true: values may hold {{ }} placeholders, so format rules are relaxed.
    const holes = (s) => tpl && /\{\{/.test(String(s));
    if (!isObj(spec)) { add('error', 'Has a spec', `${where} has no "spec:" section.`); return; }
    if (spec.project === undefined) add('error', 'Project is set', 'spec.project is missing. Name a project, for example "default".', lineOf(spec));
    else add('pass', 'Project is set', `Belongs to project "${spec.project}".`);
    const srcs = isArr(spec.sources) ? spec.sources : null;
    if (spec.source !== undefined && spec.sources !== undefined) add('error', 'One kind of source', 'Use "source" or "sources", not both.', keyLine(spec, 'sources'));
    const list = srcs || (isObj(spec.source) ? [spec.source] : []);
    if (!list.length) add('error', 'Has a source', 'No "source:" (or "sources:") was found. Argo CD needs to know where the config is.', lineOf(spec));
    for (const s of list) {
      if (!isObj(s)) continue;
      const ln = keyLine(s, 'repoURL');
      if (!s.repoURL) add('error', 'Repository is set', 'A source has no "repoURL:".', lineOf(s));
      else if (!holes(s.repoURL)) acRepoCheck(strOf(s.repoURL), ln, add);
      if (!s.path && !s.chart && !s.ref) add('error', 'Path or chart is set', 'A source needs "path:" (a folder in Git) or "chart:" (a Helm chart).', lineOf(s));
      if (s.path && s.chart) add('error', 'Path or chart, not both', 'Use "path" for Git or "chart" for a Helm repository.', keyLine(s, 'chart'));
      if (s.path !== undefined && !holes(s.path)) {
        const p = strOf(s.path);
        if (p.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(p)) add('error', 'Path stays inside the repository', `path "${p}" must be relative to the repository and must not use "..".`, keyLine(s, 'path'));
        else add('pass', 'Path stays inside the repository', `Reads the folder "${p}".`);
      }
      if (s.chart && s.targetRevision === undefined) add('warn', 'Chart version is pinned', 'No targetRevision for the chart. Give a version, or the newest one is used.', lineOf(s));
      if (s.targetRevision === undefined && !s.chart && !s.ref) add('info', 'Revision is set', 'No targetRevision, so Argo CD uses HEAD (the default branch).', lineOf(s));
      else if (/^(HEAD|main|master)$/.test(strOf(s.targetRevision)) && !s.chart) add('info', 'Revision follows a branch', `"${s.targetRevision}" moves with every push. A tag or commit stays put.`, keyLine(s, 'targetRevision'));
    }
    const d = spec.destination;
    if (!isObj(d)) add('error', 'Destination is set', 'No "destination:". Say which cluster and namespace to deploy to.', lineOf(spec));
    else {
      if (d.server && d.name) add('error', 'Server or name, not both', 'A destination uses "server" or "name" to pick the cluster, not both.', keyLine(d, 'name'));
      else if (!d.server && !d.name) add('error', 'Cluster is named', 'destination needs "server:" or "name:".', lineOf(d));
      else add('pass', 'Cluster is named', 'The destination cluster is named.');
      const ns = strOf(d.namespace);
      if (!ns) add('warn', 'Namespace is set', 'No destination namespace. Resources without their own namespace land in "default".', lineOf(d));
      else if (['kube-system', 'argocd', 'kube-public'].includes(ns)) add('warn', 'Not a system namespace', `Deploying into "${ns}" mixes your app with the cluster's own parts.`, keyLine(d, 'namespace'));
    }
    const sp = spec.syncPolicy;
    if (isObj(sp)) {
      if (isObj(sp.automated)) {
        const a = sp.automated;
        if (a.prune === true) add('info', 'Prune is on', 'Resources removed from Git are deleted from the cluster. Check this before moving files around.', keyLine(a, 'prune'));
        if (a.allowEmpty === true) add('warn', 'allowEmpty is on', 'If the folder ever renders nothing, Argo CD will delete everything. Leave this off unless needed.', keyLine(a, 'allowEmpty'));
        if (a.selfHeal === true) add('info', 'Self-heal is on', 'Changes made by hand in the cluster are undone.', keyLine(a, 'selfHeal'));
      } else add('info', 'Sync is manual', 'No "automated:" block, so syncs happen only when you press Sync.', keyLine(sp, 'automated'));
      if (isArr(sp.syncOptions)) for (const o of sp.syncOptions) {
        const t = strOf(o);
        const m = /^([A-Za-z]+)=(.+)$/.exec(t);
        const ol = keyLine(sp, 'syncOptions');
        if (!m) add('error', 'Sync option format', `"${t}" must look like Name=value, for example CreateNamespace=true.`, ol);
        else if (!AC_SYNC_OPTS.has(m[1])) add('warn', 'Sync option is known', `"${m[1]}" is not a sync option Argo CD knows. Check the spelling (names are case-sensitive).`, ol);
        else if (m[1] === 'Replace' && m[2] === 'true') add('warn', 'Replace=true is risky', 'Argo CD deletes and re-creates resources instead of patching them. That can cause downtime.', ol);
        else if (!/^(true|false)$/.test(m[2]) && !['PrunePropagationPolicy'].includes(m[1])) add('warn', 'Sync option value', `"${t}": the value is normally true or false.`, ol);
      }
      if (isObj(sp.retry)) {
        const r = sp.retry;
        if (r.limit !== undefined && typeof r.limit !== 'number') add('error', 'Retry limit is a number', `retry.limit "${r.limit}" must be a number.`, keyLine(r, 'limit'));
        if (isObj(r.backoff)) for (const k of ['duration', 'maxDuration']) if (r.backoff[k] !== undefined && !AC_DUR.test(strOf(r.backoff[k]))) add('error', 'Backoff time format', `backoff.${k} "${r.backoff[k]}" must look like 5s, 3m or 1h.`, keyLine(r.backoff, k));
        if (isObj(r.backoff) && r.backoff.factor !== undefined && typeof r.backoff.factor !== 'number') add('error', 'Backoff factor is a number', 'backoff.factor must be a number, such as 2.', keyLine(r.backoff, 'factor'));
      }
    } else add('info', 'Sync is manual', 'No syncPolicy, so syncs happen only when you press Sync.', lineOf(spec));
    if (isArr(spec.ignoreDifferences)) for (const e of spec.ignoreDifferences) {
      if (!isObj(e)) continue;
      if (!e.kind && !e.jsonPointers && !e.jqPathExpressions && !e.managedFieldsManagers) add('error', 'ignoreDifferences is complete', 'An entry says nothing to ignore. Add jsonPointers, jqPathExpressions or managedFieldsManagers.', lineOf(e));
      if (e.kind === undefined && !e.managedFieldsManagers) add('warn', 'ignoreDifferences names a kind', 'Without "kind:" the rule applies to every resource.', lineOf(e));
      if (isArr(e.jsonPointers)) for (const p of e.jsonPointers) if (!String(p).startsWith('/')) add('error', 'JSON pointer starts with /', `"${p}" must start with "/", for example /spec/replicas.`, keyLine(e, 'jsonPointers'));
    }
  }

  function acMeta(v, out, add) {
    const m = isObj(v.metadata) ? v.metadata : {};
    const nm = strOf(m.name);
    if (!nm && !(isObj(m) && m.generateName)) add('error', 'Has a name', 'metadata.name is missing.', keyLine(v, 'metadata'));
    else if (nm && !/\{\{/.test(nm)) {
      if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(nm) || nm.length > 253) add('error', 'Name is valid', `"${nm}" must use lowercase letters, digits, "-" and "." only, and start and end with a letter or digit.`, keyLine(m, 'name'));
      else add('pass', 'Name is valid', `The name "${nm}" is fine.`);
    }
    if (m.namespace !== undefined && m.namespace !== 'argocd') add('warn', 'Lives in the Argo CD namespace', `Argo CD only reads these objects from its own namespace (normally "argocd"), not "${m.namespace}".`, keyLine(m, 'namespace'));
    const ann = isObj(m.annotations) ? m.annotations : {};
    const w = ann['argocd.argoproj.io/sync-wave'];
    if (w !== undefined && !/^-?\d+$/.test(strOf(w))) add('error', 'Sync wave is a whole number', `sync-wave "${w}" must be a whole number written as text, like "1".`, keyLine(m, 'annotations'));
    const h = ann['argocd.argoproj.io/hook'];
    if (h !== undefined) for (const x of strOf(h).split(',').map((s) => s.trim())) if (!AC_HOOKS.has(x)) add('error', 'Hook phase is valid', `hook "${x}" is not a phase. Use PreSync, Sync, PostSync or SyncFail.`, keyLine(m, 'annotations'));
    if (isArr(m.finalizers)) for (const f of m.finalizers) {
      const t = strOf(f);
      if (/^resources-finalizer\.argocd\.argoproj\.io(\/(background|foreground))?$/.test(t)) add('pass', 'Finalizer is spelled right', 'Deleting this app also deletes what it deployed.', keyLine(m, 'finalizers'));
      else if (/argocd/i.test(t) && /finalizer/i.test(t)) add('error', 'Finalizer is spelled right', `"${t}" is not the real name, so it is ignored. Use resources-finalizer.argocd.argoproj.io.`, keyLine(m, 'finalizers'));
    } else if (v.kind === 'Application') add('info', 'No finalizer', 'Deleting this Application leaves what it deployed running with nothing managing it. Add resources-finalizer.argocd.argoproj.io to delete both.', keyLine(v, 'metadata'));
  }

  function acProject(v, add) {
    const s = isObj(v.spec) ? v.spec : {};
    const pname = strOf(isObj(v.metadata) ? v.metadata.name : '');
    if (!isArr(s.sourceRepos) || !s.sourceRepos.length) add('warn', 'Repositories are limited', 'No sourceRepos: no application can use this project.', lineOf(s));
    else if (s.sourceRepos.includes('*')) add('warn', 'Repositories are limited', 'sourceRepos "*" lets any repository deploy through this project.', keyLine(s, 'sourceRepos'));
    else add('pass', 'Repositories are limited', `${s.sourceRepos.length} repository pattern(s) allowed.`);
    if (!isArr(s.destinations) || !s.destinations.length) add('warn', 'Destinations are limited', 'No destinations: no application can deploy through this project.', lineOf(s));
    else for (const d of s.destinations) {
      if (!isObj(d)) continue;
      if (d.namespace === '*' || d.server === '*' || d.name === '*') add('warn', 'Destinations are limited', 'A destination uses "*", so apps can deploy to every namespace or cluster.', lineOf(d));
      if (d.server && d.name) add('error', 'Server or name, not both', 'A destination uses "server" or "name", not both.', lineOf(d));
    }
    for (const k of ['clusterResourceWhitelist', 'namespaceResourceBlacklist', 'clusterResourceBlacklist', 'namespaceResourceWhitelist']) {
      if (isArr(s[k])) for (const e of s[k]) if (isObj(e) && e.group === '*' && e.kind === '*' && /Whitelist/.test(k)) add('warn', 'Resource kinds are limited', `${k} allows every kind, including cluster-wide ones such as ClusterRole.`, lineOf(e));
    }
    if (isArr(s.roles)) for (const r of s.roles) {
      if (!isObj(r)) continue;
      const rn = strOf(r.name);
      for (const p of isArr(r.policies) ? r.policies : []) {
        const parts = strOf(p).split(',').map((x) => x.trim());
        const pl = keyLine(r, 'policies');
        if (parts.length !== 6 || parts[0] !== 'p') { add('error', 'Policy has six parts', `"${p}" must be: p, proj:PROJECT:ROLE, resource, action, PROJECT/object, allow|deny.`, pl); continue; }
        if (parts[1] !== `proj:${pname}:${rn}`) add('error', 'Policy names its role', `"${parts[1]}" should be proj:${pname}:${rn}.`, pl);
        if (!/^(allow|deny)$/.test(parts[5])) add('error', 'Policy effect', `"${parts[5]}" must be allow or deny.`, pl);
        if (!parts[4].startsWith(`${pname}/`) && parts[4] !== '*') add('error', 'Policy stays in the project', `"${parts[4]}" should start with "${pname}/".`, pl);
        if (parts[3] === '*' && parts[5] === 'allow') add('warn', 'Policy is narrow', 'Action "*" allows everything, including delete and override.', pl);
      }
    }
    add('pass', 'Project is a fence', 'The project has the parts Argo CD expects.');
  }

  function acSet(v, add) {
    const s = isObj(v.spec) ? v.spec : {};
    const gens = isArr(s.generators) ? s.generators : [];
    if (!gens.length) add('error', 'Has a generator', 'An ApplicationSet needs "generators:" with at least one entry.', lineOf(s));
    for (const g of gens) {
      if (!isObj(g)) continue;
      const keys = Object.keys(g).filter((k) => AC_GEN.has(k));
      if (keys.length !== 1) add('error', 'One generator type per entry', `Each generator entry uses exactly one type (${[...AC_GEN].slice(0, 4).join(', ')}...). Found ${keys.length}.`, lineOf(g));
    }
    const t = isObj(s.template) ? s.template : null;
    if (!t) { add('error', 'Has a template', 'No "template:". It describes the Applications to make.', lineOf(s)); return null; }
    const tname = strOf(isObj(t.metadata) ? t.metadata.name : '');
    if (!tname) add('error', 'Template has a name', 'template.metadata.name is missing.', lineOf(t));
    else if (!/\{\{/.test(tname)) add('error', 'Template name varies', `"${tname}" has no placeholder, so every generated Application would get the same name.`, lineOf(t));
    else add('pass', 'Template name varies', 'The name uses a placeholder, so each Application is unique.');
    const raw = JSON.stringify(t);
    const go = s.goTemplate === true;
    if (go && /\{\{\s*[A-Za-z_][\w-]*\s*\}\}/.test(raw)) add('warn', 'Placeholder style', 'goTemplate is on, but a placeholder has no dot. Write {{ .name }}, not {{name}}.', keyLine(s, 'goTemplate'));
    if (!go && /\{\{\s*\./.test(raw)) add('warn', 'Placeholder style', 'A placeholder starts with a dot, but goTemplate is off. Add "goTemplate: true", or write {{name}}.', keyLine(s, 'goTemplate'));
    if (go && !(isArr(s.goTemplateOptions) && s.goTemplateOptions.includes('missingkey=error'))) add('info', 'Missing keys are caught', 'Add goTemplateOptions: ["missingkey=error"] so a typo in a placeholder fails loudly instead of making an empty name.', keyLine(s, 'goTemplate'));
    if (isObj(s.syncPolicy) && s.syncPolicy.preserveResourcesOnDeletion === true) add('info', 'Apps survive deletion', 'preserveResourcesOnDeletion keeps deployed resources when the ApplicationSet is deleted.', keyLine(s, 'syncPolicy'));
    acSpec(t.spec, 'The template', add, true);
    // list generator: names must be unique, and placeholders must exist
    const lg = gens.length === 1 && isObj(gens[0]) && isObj(gens[0].list) && isArr(gens[0].list.elements) ? gens[0].list.elements.filter(isObj) : null;
    if (lg) {
      const have = new Set();
      for (const e of lg) for (const k of Object.keys(e)) have.add(k);
      for (const m of raw.matchAll(/\{\{\s*\.([A-Za-z_]\w*)/g)) if (!have.has(m[1]) && !AC_BUILTIN.has(m[1])) { add('error', 'Placeholder has a value', `The template uses {{ .${m[1]} }}, but no list element has a "${m[1]}" key.`, lineOf(t)); break; }
      const nk = /^\{\{\s*\.(\w+)\s*\}\}$/.exec(tname) || /\{\{\s*\.(\w+)\s*\}\}/.exec(tname);
      if (nk) {
        const vals = lg.map((e) => strOf(e[nk[1]]));
        const dup = vals.find((x, i) => x && vals.indexOf(x) !== i);
        if (dup) add('error', 'Names are unique', `Two list elements give "${nk[1]}" the value "${dup}", so two Applications would share a name.`, lineOf(gens[0]));
      }
    }
    return { gens, t, lg, tname, go };
  }

  function checkArgo(file, out) {
    const text = textOf(file);
    const F = file.path;
    const results = [];
    for (const doc of acDocs(text)) {
      const off = doc.start;
      const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln + off } : {}) });
      const { value: v, errors } = parseYaml(doc.lines.join('\n'));
      for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
      if (errors.length || !isObj(v)) { if (!errors.length) add('error', 'YAML syntax', 'This part of the file is not a YAML mapping.'); continue; }
      if (!errors.length) add('pass', 'YAML syntax', 'The file reads as valid YAML.');
      const av = strOf(v.apiVersion);
      if (!av.startsWith('argoproj.io/')) { add('error', 'apiVersion is Argo CD', `apiVersion "${av}" should be argoproj.io/v1alpha1.`, keyLine(v, 'apiVersion')); continue; }
      if (av !== 'argoproj.io/v1alpha1') add('warn', 'apiVersion is known', `"${av}" is not the usual argoproj.io/v1alpha1.`, keyLine(v, 'apiVersion'));
      else add('pass', 'apiVersion is right', 'argoproj.io/v1alpha1 is the version Argo CD uses.');
      const kind = strOf(v.kind);
      if (!['Application', 'ApplicationSet', 'AppProject'].includes(kind)) { add('error', 'Kind is known', `"${kind}" is not an Application, ApplicationSet or AppProject.`, keyLine(v, 'kind')); continue; }
      add('pass', 'Kind is known', `This is an ${kind}.`);
      acMeta(v, out, add);
      let info = null;
      if (kind === 'Application') acSpec(v.spec, 'This Application', add, false);
      else if (kind === 'ApplicationSet') info = acSet(v, add);
      else acProject(v, add);
      results.push({ kind, v, info });
    }
    return results;
  }

  const acSub = (s, el) => String(s).replace(/\{\{\s*\.(\w+)\s*\}\}/g, (m, k) => (el && el[k] !== undefined ? strOf(el[k]) : m));

  function dryArgo(r) {
    const { kind, v } = r;
    const L = [];
    const name = strOf(v.metadata && v.metadata.name);
    if (kind === 'AppProject') {
      const s = isObj(v.spec) ? v.spec : {};
      L.push(line(`Project "${name}" is a fence. Applications in it may only:`, 'cmd'));
      for (const x of isArr(s.sourceRepos) ? s.sourceRepos : []) L.push(line(`  read from   ${x}`, 'out'));
      for (const d of isArr(s.destinations) ? s.destinations : []) if (isObj(d)) L.push(line(`  deploy to   ${strOf(d.server || d.name)}  namespace ${strOf(d.namespace)}`, 'out'));
      L.push(line(isArr(s.clusterResourceWhitelist) && s.clusterResourceWhitelist.length ? '  create cluster-wide: ' + s.clusterResourceWhitelist.map((e) => `${strOf(e.group) || 'core'}/${strOf(e.kind)}`).join(', ') : '  create cluster-wide resources: none (Namespaces, ClusterRoles... are refused)', 'out'));
      for (const ro of isArr(s.roles) ? s.roles : []) if (isObj(ro)) L.push(line(`  role ${strOf(ro.name)}: ${(isArr(ro.policies) ? ro.policies : []).length} rule(s)`, 'out'));
      L.push(line('An application that asks for anything else is refused: "not permitted in project".', 'why'));
      return L;
    }
    if (kind === 'ApplicationSet') {
      const info = r.info;
      L.push(line(`ApplicationSet "${name}" makes Applications from its generator:`, 'cmd'));
      if (info && info.lg) {
        for (const e of info.lg) L.push(line(`  creates Application  ${acSub(info.tname, e)}`, 'changed'));
      } else if (info && info.gens[0] && isObj(info.gens[0].git)) {
        const g = info.gens[0].git;
        L.push(line(`  looks in ${strOf(g.repoURL)} (${strOf(g.revision)})`, 'out'));
        for (const d of isArr(g.directories) ? g.directories : []) if (isObj(d)) L.push(line(`  one Application for each folder matching ${strOf(d.path)}`, 'changed'));
        L.push(line('  adding a folder adds an Application. Deleting a folder removes one.', 'why'));
      } else if (info && info.gens[0] && isObj(info.gens[0].clusters)) L.push(line('  one Application for each cluster registered in Argo CD', 'changed'));
      else L.push(line('  one Application for every item the generator returns', 'out'));
      L.push(line('Deleting the ApplicationSet deletes the Applications it made.', 'why'));
      return L;
    }
    const spec = v.spec;
    const sp = isObj(spec.syncPolicy) ? spec.syncPolicy : {};
    const auto = isObj(sp.automated) ? sp.automated : null;
    const src = isObj(spec.source) ? spec.source : isArr(spec.sources) && isObj(spec.sources[0]) ? spec.sources[0] : {};
    const fin = isObj(v.metadata) && isArr(v.metadata.finalizers) && v.metadata.finalizers.some((f) => /^resources-finalizer/.test(strOf(f)));
    L.push(line(`Application "${name}":`, 'cmd'));
    L.push(line(`  reads   ${strOf(src.repoURL)}  at ${strOf(src.targetRevision || 'HEAD')}  folder ${strOf(src.path || src.chart || '')}`, 'out'));
    L.push(line(`  target  ${strOf(isObj(spec.destination) ? spec.destination.server || spec.destination.name : '')}  namespace ${strOf(isObj(spec.destination) ? spec.destination.namespace : '')}`, 'out'));
    L.push(line('', 'out'));
    L.push(line('When you push a change to Git:', 'cmd'));
    L.push(line(auto ? '  Argo CD sees it within about 3 minutes and syncs by itself.' : '  Status turns OutOfSync. Nothing changes until you press Sync (argocd app sync).', 'changed'));
    L.push(line('When someone edits a resource by hand in the cluster:', 'cmd'));
    L.push(line(auto && auto.selfHeal ? '  Argo CD puts it back to what Git says (self-heal).' : '  Status turns OutOfSync, but the hand edit stays until the next sync.', 'changed'));
    L.push(line('When a file is deleted from Git:', 'cmd'));
    L.push(line(auto && auto.prune ? '  The resource is deleted from the cluster (prune).' : '  The resource stays in the cluster, shown as needing pruning.', 'changed'));
    L.push(line('When a sync fails:', 'cmd'));
    L.push(line(isObj(sp.retry) ? `  Argo CD tries again, up to ${strOf(sp.retry.limit)} time(s), waiting longer each time.` : '  The sync stops with Failed. Fix Git or the cluster, then sync again.', 'changed'));
    L.push(line('When this Application is deleted:', 'cmd'));
    L.push(line(fin ? '  Everything it deployed is deleted too (finalizer).' : '  The deployed resources keep running, with nothing managing them.', 'changed'));
    L.push(line('# Argo CD runs in your cluster. This is a description, not a real sync.', 'why'));
    return L;
  }

  /* ---------------------------------------------------------------- *
   *  Dockerfile, .dockerignore and nginx.conf
   * ---------------------------------------------------------------- */

  // Reads a Dockerfile into instructions, joining lines that end with "\".
  function dkParse(text) {
    const raw = text.split('\n');
    const ins = [];
    for (let i = 0; i < raw.length; i++) {
      let s = raw[i].replace(/\r$/, '');
      if (!s.trim() || /^\s*#/.test(s)) continue;
      const start = i + 1;
      while (/\\\s*$/.test(s) && i + 1 < raw.length) {
        i++;
        const nx = raw[i].replace(/\r$/, '');
        if (/^\s*#/.test(nx)) { s = s.replace(/\\\s*$/, ''); continue; }
        s = s.replace(/\\\s*$/, ' ') + nx.trim();
      }
      const m = /^\s*([A-Za-z]+)\s*(.*)$/.exec(s);
      if (m) ins.push({ kw: m[1].toUpperCase(), args: m[2].trim(), line: start });
    }
    return ins;
  }

  function dkStages(ins) {
    const stages = [];
    for (const i of ins) {
      if (i.kw === 'FROM') {
        const m = /^(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(i.args);
        stages.push({ image: m ? m[1] : '', alias: m && m[2] ? m[2] : '', line: i.line, ins: [] });
      } else if (stages.length) stages[stages.length - 1].ins.push(i);
    }
    return stages;
  }

  const DK_INSTALL = /\b(pip3? install|npm ci|npm install|yarn install|pnpm install|go mod download|mvn\b[^\n]*(dependency|package)|bundle install|composer install)/;

  function checkDockerfile(file, files, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const ins = dkParse(textOf(file));
    const firstReal = ins.find((i) => i.kw !== 'ARG');
    if (!firstReal || firstReal.kw !== 'FROM') {
      add('error', 'Starts with FROM', 'A Dockerfile must start with FROM (only ARG may come before it).', firstReal ? firstReal.line : 1);
      return null;
    }
    add('pass', 'Starts with FROM', `Starts from ${firstReal.args.split(/\s/)[0]}.`);
    const stages = dkStages(ins);
    const names = new Set();
    let n = 0;
    for (const s of stages) {
      n++;
      const img = s.image;
      const prior = stages.slice(0, n - 1).some((p) => p.alias && p.alias.toLowerCase() === img.toLowerCase());
      if (s.alias) {
        if (names.has(s.alias.toLowerCase())) add('error', 'Stage names are unique', `Two stages are named "${s.alias}".`, s.line);
        names.add(s.alias.toLowerCase());
      }
      if (prior || img.toLowerCase() === 'scratch' || /\$\{?\w/.test(img)) continue;
      if (/@sha256:/.test(img)) add('pass', 'Image is pinned', `${img} is pinned to a digest.`, s.line);
      else if (!/:/.test(img.replace(/^[^/]*:\d+\//, '')) || /:latest$/.test(img)) add('warn', 'Image is pinned', `${img} has no fixed version tag, so a rebuild may pull something different. Write a tag such as python:3.13-slim.`, s.line);
      else add('pass', 'Image is pinned', `${img} has a version tag.`, s.line);
    }
    // COPY --from must name an earlier stage or an image
    stages.forEach((s, idx) => {
      for (const i of s.ins) {
        const m = /--from=(\S+)/i.exec(i.kw === 'COPY' ? i.args : '');
        if (!m) continue;
        const ref = m[1];
        const known = stages.slice(0, idx).some((p) => p.alias && p.alias.toLowerCase() === ref.toLowerCase());
        if (/^\d+$/.test(ref)) { if (Number(ref) >= idx) add('error', 'COPY --from points back', `Stage ${ref} is not before this one.`, i.line); }
        else if (!known && !/[/:.]/.test(ref)) add('error', 'COPY --from names a stage', `"${ref}" is not the name of an earlier stage. Name one with FROM ... AS ${ref}.`, i.line);
        else if (known) add('pass', 'COPY --from names a stage', `Copies from the stage "${ref}".`, i.line);
      }
    });
    const last = stages[stages.length - 1];
    const users = last.ins.filter((i) => i.kw === 'USER');
    const lu = users[users.length - 1];
    if (lu && !/^(root|0)(:|$)/i.test(lu.args)) add('pass', 'Runs as a normal user', `The last USER is ${lu.args}.`, lu.line);
    else if (lu) add('warn', 'Runs as a normal user', 'The last USER is root. If the app is ever hacked, the attacker is root inside the container. Add a normal user and switch to it.', lu.line);
    else add('warn', 'Runs as a normal user', 'No USER line, so the app runs as root. Add a normal user and switch to it with USER.');
    // text-level checks across all stages
    const all = ins;
    const hasIgnore = files.some((f) => base(f.path) === '.dockerignore');
    const outside = [];
    for (const i of all) {
      if (i.kw === 'COPY' || i.kw === 'ADD') {
        const parts = i.args.replace(/--\S+\s*/g, '').split(/\s+/).filter(Boolean);
        const srcs = parts.slice(0, -1);
        const fromStage = /--from=/.test(i.args);
        if (i.kw === 'ADD' && srcs.some((x) => /^https?:\/\//.test(x))) add('warn', 'ADD downloads a URL', 'ADD with a web address has no checksum and no cache control. Use RUN curl with a checksum, or COPY a file you already have.', i.line);
        else if (i.kw === 'ADD' && !srcs.some((x) => /\.(tar|tgz|gz|xz|bz2)$/.test(x))) add('info', 'Prefer COPY', 'ADD does more than copy (it unpacks archives and downloads). Use COPY unless you need that.', i.line);
        if (fromStage) continue;
        for (const s of srcs) {
          if (/^\.env($|\.)/.test(s) && !/example/.test(s)) add('error', 'No secrets are copied in', `${s} would put your real settings into the image. Pass them at run time with --env-file instead.`, i.line);
          if (s === '.' || /[*?]/.test(s) || s.startsWith('/') || /^https?:/.test(s)) continue;
          const hit = files.some((f) => f.path === s || base(f.path) === base(s));
          if (hit) add('pass', 'COPY source exists', `${s} is in the build.`, i.line);
          else outside.push(s);
        }
      }
      if (i.kw === 'ENV' || i.kw === 'ARG') {
        const pairs = [...i.args.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S+)/g)];
        const alt = pairs.length ? [] : /^([A-Za-z_][A-Za-z0-9_]*)\s+(\S.*)$/.exec(i.args) ? [/^([A-Za-z_][A-Za-z0-9_]*)\s+(\S.*)$/.exec(i.args)] : [];
        for (const m of [...pairs, ...alt]) {
          const v = m[2].replace(/^["']|["']$/g, '');
          if (SECRET_NAME.test(m[1]) && v && !PLACEHOLDER.test(v)) add('error', 'No secrets in the image', `${i.kw} ${m[1]} has a value written in the file. It stays in the image and shows in docker history. Pass it at run time instead.`, i.line);
        }
      }
      if (i.kw === 'RUN') {
        if (/apt-get install(?![^&;|]*\s-y\b)(?![^&;|]*--yes)/.test(i.args)) add('warn', 'apt-get has -y', 'apt-get install without -y stops and waits for a keypress during a build, so the build fails.', i.line);
        if (/apt-get update/.test(i.args) && !/apt-get install/.test(i.args)) add('warn', 'apt-get update and install together', 'Run apt-get update and apt-get install in the same RUN. Alone, the update is cached and later installs can fail with "Unable to locate package".', i.line);
        if (/apt-get install/.test(i.args) && !/rm -rf \/var\/lib\/apt\/lists/.test(i.args)) add('info', 'apt lists are cleaned', 'Add "&& rm -rf /var/lib/apt/lists/*" to the same RUN so the package lists do not stay in the image.', i.line);
        if (/\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba)?sh\b/.test(i.args)) add('warn', 'No blind downloads', 'Piping a download straight into a shell runs whatever the server sends. Download, check a checksum, then run.', i.line);
        if (/(^|[\s;&|])sudo\s/.test(i.args)) add('warn', 'No sudo in a Dockerfile', 'Build steps already run as root, and sudo is not installed in most images. Remove it.', i.line);
        if (/^cd\s/.test(i.args) || /&&\s*cd\s/.test(i.args)) add('info', 'Use WORKDIR', 'RUN cd ... only lasts for that one line. WORKDIR sets the folder for every later line.', i.line);
        if (/pip3? install/.test(i.args) && !/--no-cache-dir/.test(i.args) && !all.some((x) => x.kw === 'ENV' && /PIP_NO_CACHE_DIR/.test(x.args))) add('info', 'pip cache is off', 'Add --no-cache-dir to pip install (or ENV PIP_NO_CACHE_DIR=1). The cache only makes the image bigger.', i.line);
      }
      if (i.kw === 'EXPOSE') {
        for (const p of i.args.split(/\s+/)) {
          const num = /^(\d+)(\/(tcp|udp))?$/.exec(p);
          if (!num || Number(num[1]) < 1 || Number(num[1]) > 65535) { if (!/\$\{?\w/.test(p)) add('error', 'EXPOSE is a port', `"${p}" is not a port number (1 to 65535).`, i.line); }
          else if (Number(num[1]) < 1024 && lu && !/^(root|0)/i.test(lu.args)) add('info', 'Low port, normal user', `Port ${num[1]} is below 1024. A normal user cannot open it, so the app must listen on a higher port.`, i.line);
        }
      }
      if ((i.kw === 'CMD' || i.kw === 'ENTRYPOINT') && !/^\[/.test(i.args)) add('info', 'Exec form for CMD', `${i.kw} ${i.args.length > 40 ? i.args.slice(0, 38) + '...' : i.args} is in shell form. Write it as ${i.kw} ["program", "arg"] so the app receives stop signals and shuts down at once.`, i.line);
      if (i.kw === 'WORKDIR' && !/^[/$]/.test(i.args) && !/^[A-Za-z]:/.test(i.args)) add('info', 'WORKDIR is absolute', `WORKDIR ${i.args} is relative. Start it with / so it does not depend on an earlier WORKDIR.`, i.line);
    }
    if (outside.length) add('info', 'COPY sources', `${[...new Set(outside)].join(', ')} come from your project folder (the build context). They are not among these files, so make sure they exist next to the Dockerfile.`);
    // cache order: copying all code before installing packages
    stages.forEach((s) => {
      const copyAll = s.ins.findIndex((i) => i.kw === 'COPY' && !/--from=/.test(i.args) && /^(--\S+\s+)*\.\s+\S+/.test(i.args));
      if (copyAll < 0) return;
      const inst = s.ins.findIndex((i, k) => k > copyAll && i.kw === 'RUN' && DK_INSTALL.test(i.args));
      if (inst > -1) add('info', 'Install packages before copying code', 'All the code is copied before the packages are installed. Every code change then reinstalls every package. Copy only the package list first (requirements.txt, package.json, go.mod), install, and copy the rest after.', s.ins[inst].line);
    });
    if (all.some((i) => (i.kw === 'COPY' || i.kw === 'ADD') && /^(--\S+\s+)*\.\s+\S+/.test(i.args) && !/--from=/.test(i.args))) {
      if (!hasIgnore) add(files.length > 1 ? 'warn' : 'info', 'Has a .dockerignore', 'COPY . . copies everything, including .git and any .env file. Add a .dockerignore that lists what to leave out.');
      else add('pass', 'Has a .dockerignore', 'A .dockerignore keeps unwanted files out of the build.');
    }
    if (!all.some((i) => i.kw === 'HEALTHCHECK')) add('info', 'Health check', 'No HEALTHCHECK. Docker can only tell the app is running, not that it works. Compose or Kubernetes can supply one instead.');
    else add('pass', 'Health check', 'A HEALTHCHECK is set.');
    return { stages, ins, hasIgnore };
  }

  function dryDockerfile(info) {
    const L = [line('$ docker build -t myapp .', 'cmd')];
    let k = 0;
    let firstCode = -1;
    info.stages.forEach((s, si) => {
      L.push(line(`[stage ${si + 1}/${info.stages.length}] FROM ${s.image}${s.alias ? ' AS ' + s.alias : ''}`, 'changed'));
      L.push(line(`    pulls the base image${si === info.stages.length - 1 ? ' (this stage becomes the final image)' : ' (this stage is only used to build; it is thrown away)'}`, 'out'));
      for (const i of s.ins) {
        const meta = ['ENV', 'EXPOSE', 'USER', 'WORKDIR', 'CMD', 'ENTRYPOINT', 'HEALTHCHECK', 'LABEL', 'ARG', 'VOLUME', 'SHELL', 'STOPSIGNAL'].includes(i.kw);
        const txt = `${i.kw} ${i.args}`;
        const short = txt.length > 78 ? txt.slice(0, 76) + '...' : txt;
        if (meta) L.push(line(`    ${short}`, 'out'));
        else {
          k++;
          L.push(line(`    ${short}`, 'ok'));
          L.push(line(`        new layer ${k}${i.kw === 'COPY' ? (/--from=/.test(i.args) ? ': files from an earlier stage' : ': files from your project') : ''}`, 'why'));
          if (firstCode < 0 && i.kw === 'COPY' && !/--from=/.test(i.args) && /^(--\S+\s+)*\.\s+\S+/.test(i.args)) firstCode = k;
        }
      }
    });
    const f = info.stages[info.stages.length - 1];
    const get = (kw) => f.ins.filter((i) => i.kw === kw).pop();
    const u = get('USER');
    const e = get('EXPOSE');
    const c = get('CMD') || get('ENTRYPOINT');
    L.push(line('', 'out'));
    L.push(line('Final image:', 'cmd'));
    L.push(line(`    runs as ${u ? u.args : 'root'}`, u && !/^(root|0)/i.test(u.args) ? 'ok' : 'out'));
    if (e) L.push(line(`    listens on ${e.args} (open it with -p HOST:${e.args.split(/\s/)[0].split('/')[0]})`, 'out'));
    L.push(line(`    starts with ${c ? c.kw + ' ' + (c.args.length > 60 ? c.args.slice(0, 58) + '...' : c.args) : 'the base image’s own command'}`, 'out'));
    L.push(line('', 'out'));
    L.push(line('Next time you change one code file:', 'cmd'));
    if (firstCode > 0) L.push(line(`    layers before ${firstCode} come from the cache (instant). Layer ${firstCode} onward is rebuilt.`, 'changed'));
    else L.push(line('    only the layers after the changed file are rebuilt; everything before comes from the cache.', 'changed'));
    L.push(line('# Docker builds in your own machine. This is a description, not a real build.', 'why'));
    return L;
  }

  function checkDockerignore(file, files, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const rules = textOf(file).split('\n').map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !l.startsWith('#'));
    const has = (re) => rules.some(([l]) => re.test(l));
    add('pass', 'Has rules', `${rules.length} rule(s).`);
    if (has(/^\.git\/?$/)) add('pass', 'Skips .git', 'Your history stays out of the image.');
    else add('warn', 'Skips .git', 'Add ".git". Without it, your whole history is uploaded on every build and can end up in the image.');
    if (has(/^\.env(\*|\.\*)?$/) || has(/^\*\*?\/?\.env/)) add('pass', 'Skips .env', 'Real settings stay out of the image.');
    else add('warn', 'Skips .env', 'Add ".env". A .env file holds real passwords and must never be copied into an image.');
    const df = files.find((f) => base(f.path) === 'Dockerfile');
    if (df && /node_modules|npm/.test(textOf(df)) && !has(/^node_modules\/?$/)) add('warn', 'Skips node_modules', 'Your Dockerfile uses npm, but node_modules is not ignored. A copy from your machine can overwrite the packages installed inside the image.');
    const bad = rules.find(([l]) => /^\//.test(l) && l.length > 1);
    if (bad) add('info', 'Rule paths', `"${bad[0]}" starts with /. Paths here are relative to the build folder, and a leading / is ignored.`, bad[1]);
  }

  function checkNginx(file, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const text = textOf(file);
    const raw = text.split('\n');
    let depth = 0;
    let bad = null;
    raw.forEach((l, i) => {
      const s = l.replace(/#.*$/, '').trim();
      if (!s) return;
      for (const c of s) { if (c === '{') depth++; else if (c === '}') depth--; }
      if (!/[{};]$/.test(s) && !bad) bad = [s, i + 1];
    });
    if (depth !== 0) add('error', 'Braces match', depth > 0 ? 'A { is never closed.' : 'A } has no matching {.');
    else add('pass', 'Braces match', 'Every { has a }.');
    if (bad) add('error', 'Lines end with ;', `"${bad[0]}" must end with a semicolon.`, bad[1]);
    else add('pass', 'Lines end with ;', 'Every setting ends with ;.');
    const listen = /^\s*listen\s+(\d+)/m.exec(text);
    if (!listen) add('warn', 'Has listen', 'No "listen" line, so nginx uses its default port 80.');
    else if (Number(listen[1]) < 1024) add('warn', 'Port works without root', `listen ${listen[1]} is below 1024. A container that runs as a normal user cannot open it. Use 8080.`);
    else add('pass', 'Port works without root', `Listens on ${listen[1]}, which a normal user may open.`);
    if (/^\s*root\s/m.test(text) && /^\s*try_files/m.test(text)) add('pass', 'Serves files', 'Has root and try_files.');
    else if (!/proxy_pass/.test(text)) add('warn', 'Serves files', 'Needs "root" and a "location /" with try_files to serve your site.');
    if (/add_header/.test(text) && !/server_tokens\s+off/.test(text)) add('info', 'Hides the version', 'Add "server_tokens off;" so visitors cannot see the nginx version.');
    if (/location[^{]*\{[^}]*add_header/.test(text.replace(/\n/g, ' '))) add('info', 'add_header inside location', 'An add_header inside a location replaces every header set outside it. Put all the headers in one place.');
  }

  /* ---------------------------------------------------------------- *
   *  Kubernetes manifests
   * ---------------------------------------------------------------- */

  const KS_APIS = {
    Deployment: 'apps/v1', StatefulSet: 'apps/v1', DaemonSet: 'apps/v1', ReplicaSet: 'apps/v1',
    Pod: 'v1', Service: 'v1', ConfigMap: 'v1', Secret: 'v1', Namespace: 'v1', ServiceAccount: 'v1',
    PersistentVolumeClaim: 'v1', ResourceQuota: 'v1', LimitRange: 'v1',
    Ingress: 'networking.k8s.io/v1', NetworkPolicy: 'networking.k8s.io/v1',
    HorizontalPodAutoscaler: 'autoscaling/v2', CronJob: 'batch/v1', Job: 'batch/v1',
    PodDisruptionBudget: 'policy/v1', Role: 'rbac.authorization.k8s.io/v1', ClusterRole: 'rbac.authorization.k8s.io/v1',
    RoleBinding: 'rbac.authorization.k8s.io/v1', ClusterRoleBinding: 'rbac.authorization.k8s.io/v1',
  };
  const KS_REMOVED = new Set(['extensions/v1beta1', 'apps/v1beta1', 'apps/v1beta2', 'networking.k8s.io/v1beta1', 'autoscaling/v2beta1', 'autoscaling/v2beta2', 'batch/v1beta1', 'policy/v1beta1']);
  const KS_WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Pod']);
  const KS_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

  function ksCpu(s) {
    const t = String(s).trim();
    if (/^\d+m$/.test(t)) return parseInt(t, 10);
    if (/^\d*\.?\d+$/.test(t)) return Math.round(parseFloat(t) * 1000);
    return null;
  }
  function ksMem(s) {
    const m = /^(\d*\.?\d+)\s*(Ki|Mi|Gi|Ti|k|K|M|G|T)?$/.exec(String(s).trim());
    if (!m) return null;
    const u = { Ki: 1024, Mi: 1048576, Gi: 1073741824, Ti: 1099511627776, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12 };
    return parseFloat(m[1]) * (u[m[2]] || 1);
  }

  function ksIsManifest(text) {
    return /^apiVersion:\s*\S/m.test(text) && /^kind:\s*\S/m.test(text) && !/^apiVersion:\s*argoproj\.io\//m.test(text) && !/^kind:\s*Kustomization\b/m.test(text) && !/\{\{/.test(text);
  }

  // Every Kubernetes object in every file: [{file, off, v}]
  function ksCollect(files) {
    const all = [];
    for (const f of files) {
      if (!/\.ya?ml$/.test(f.path) || isPatchPath(f.path) || isHelmTemplatePath(f.path)) continue;
      const text = textOf(f);
      if (!ksIsManifest(text)) continue;
      for (const doc of acDocs(text)) {
        const { value: v, errors } = parseYaml(doc.lines.join('\n'));
        if (!errors.length && isObj(v) && v.kind && v.apiVersion) all.push({ file: f.path, off: doc.start, v });
      }
    }
    return all;
  }

  function ksPodSpec(v) {
    const k = strOf(v.kind);
    const s = isObj(v.spec) ? v.spec : {};
    if (k === 'Pod') return { ps: s, labels: isObj(v.metadata && v.metadata.labels) ? v.metadata.labels : {}, tpl: null };
    if (k === 'CronJob') {
      const t = s.jobTemplate && s.jobTemplate.spec && s.jobTemplate.spec.template;
      return isObj(t) ? { ps: isObj(t.spec) ? t.spec : {}, labels: isObj(t.metadata && t.metadata.labels) ? t.metadata.labels : {}, tpl: t } : null;
    }
    const t = s.template;
    return isObj(t) ? { ps: isObj(t.spec) ? t.spec : {}, labels: isObj(t.metadata && t.metadata.labels) ? t.metadata.labels : {}, tpl: t } : null;
  }

  const ksLabelsFit = (sel, labels) => isObj(sel) && Object.keys(sel).length > 0 && Object.entries(sel).every(([k, x]) => strOf(labels[k]) === strOf(x));

  function ksContainers(ps, add, kind) {
    const list = [].concat(isArr(ps.containers) ? ps.containers.map((c) => [c, false]) : [], isArr(ps.initContainers) ? ps.initContainers.map((c) => [c, true]) : []);
    const podSc = isObj(ps.securityContext) ? ps.securityContext : {};
    const vols = new Set(isArr(ps.volumes) ? ps.volumes.filter(isObj).map((x) => strOf(x.name)) : []);
    if (!isArr(ps.containers) || !ps.containers.length) { add('error', 'Has containers', 'The pod has no "containers:" list.', lineOf(ps)); return; }
    for (const [c, init] of list) {
      if (!isObj(c)) continue;
      const nm = strOf(c.name) || '(unnamed)';
      const ln = lineOf(c);
      if (!c.name) add('error', 'Container has a name', 'A container has no "name:".', ln);
      const img = strOf(c.image);
      if (!img) add('error', `Image is set (${nm})`, `Container "${nm}" has no image.`, ln);
      else if (/@sha256:[0-9a-f]{8,}/.test(img)) add('pass', `Image is pinned (${nm})`, 'Fixed by digest.', keyLine(c, 'image'));
      else {
        const tag = /^[^@]*?(?::([^:/@]+))?$/.exec(img.replace(/^[^/]*:\d+\//, '')) || [];
        if (!tag[1]) add('error', `Image is pinned (${nm})`, `"${img}" has no tag, so it means :latest. Name a version, such as ${img}:1.0.`, keyLine(c, 'image'));
        else if (tag[1] === 'latest') add('error', `Image is pinned (${nm})`, `"${img}" uses :latest. A new pod may get a different image from the old ones. Use a fixed version.`, keyLine(c, 'image'));
        else add('pass', `Image is pinned (${nm})`, `Uses the fixed tag :${tag[1]}.`, keyLine(c, 'image'));
      }
      // resources
      const r = isObj(c.resources) ? c.resources : {};
      const rq = isObj(r.requests) ? r.requests : {};
      const lm = isObj(r.limits) ? r.limits : {};
      if (!init) {
        if (!Object.keys(rq).length) add('warn', `Requests are set (${nm})`, 'No resource requests. The scheduler cannot place the pod well, and autoscaling by percent will not work.', keyLine(c, 'resources') || ln);
        else add('pass', `Requests are set (${nm})`, 'Reserves CPU and memory.', keyLine(c, 'resources'));
        if (!Object.keys(lm).length) add('warn', `Limits are set (${nm})`, 'No limits. One runaway container can use all the memory of the node.', keyLine(c, 'resources') || ln);
        else add('pass', `Limits are set (${nm})`, 'Caps CPU and memory.', keyLine(c, 'resources'));
      }
      for (const [res, conv] of [['cpu', ksCpu], ['memory', ksMem]]) {
        if (rq[res] === undefined && lm[res] === undefined) continue;
        const a = rq[res] !== undefined ? conv(rq[res]) : 0;
        const b = lm[res] !== undefined ? conv(lm[res]) : Infinity;
        if ((rq[res] !== undefined && a === null) || (lm[res] !== undefined && b === null)) add('error', `${res} amounts are valid (${nm})`, `A ${res} amount cannot be read. Use forms such as 100m, 0.5, 128Mi or 1Gi.`, keyLine(c, 'resources'));
        else if (a > b) add('error', `${res} limit is not below request (${nm})`, `The ${res} request (${rq[res]}) is bigger than the limit (${lm[res]}). Kubernetes refuses this.`, keyLine(c, 'resources'));
      }
      // security
      const sc = isObj(c.securityContext) ? c.securityContext : {};
      const eff = (k) => (sc[k] !== undefined ? sc[k] : podSc[k]);
      if (sc.privileged === true) add('error', `Not privileged (${nm})`, 'privileged: true gives this container nearly full control of the node.', keyLine(sc, 'privileged'));
      if (!init) {
        if (eff('runAsNonRoot') !== true && !(Number(eff('runAsUser')) > 0)) add('warn', `Runs as non-root (${nm})`, 'Nothing stops this container running as root. Set securityContext.runAsNonRoot: true and runAsUser to a number such as 10001.', keyLine(c, 'securityContext') || ln);
        else add('pass', `Runs as non-root (${nm})`, 'The container may not run as root.', keyLine(c, 'securityContext') || keyLine(ps, 'securityContext'));
        if (eff('runAsNonRoot') === true && eff('runAsUser') === undefined) add('info', `Numeric user (${nm})`, 'runAsNonRoot is set but runAsUser is not. If the image says USER with a name (such as "node"), the pod fails with CreateContainerConfigError. Add runAsUser with a number.', keyLine(sc, 'runAsNonRoot') || keyLine(podSc, 'runAsNonRoot'));
        if (sc.allowPrivilegeEscalation !== false) add('warn', `No privilege escalation (${nm})`, 'Add allowPrivilegeEscalation: false, so a program cannot gain more rights than it started with.', keyLine(c, 'securityContext') || ln);
        if (kind !== 'Job' && kind !== 'CronJob') {
          if (!c.readinessProbe) add('warn', `Readiness probe (${nm})`, 'No readinessProbe, so traffic arrives as soon as the container starts, even before the app is ready.', ln);
          else add('pass', `Readiness probe (${nm})`, 'Traffic waits until the check passes.', keyLine(c, 'readinessProbe'));
        }
      }
      // probe ports
      const ports = isArr(c.ports) ? c.ports.filter(isObj) : [];
      for (const pk of ['readinessProbe', 'livenessProbe', 'startupProbe']) {
        const pr = c[pk];
        if (!isObj(pr)) continue;
        const target = pr.httpGet || pr.tcpSocket;
        if (isObj(target) && typeof target.port === 'string' && !/^\d+$/.test(target.port) && !ports.some((p) => strOf(p.name) === target.port)) add('error', `Probe port exists (${nm})`, `${pk} uses the port name "${target.port}", but no container port has that name.`, keyLine(pr, pk) || keyLine(c, pk));
      }
      // env
      for (const e of isArr(c.env) ? c.env : []) {
        if (!isObj(e) || e.valueFrom !== undefined) continue;
        if (SECRET_NAME.test(strOf(e.name)) && strOf(e.value) && !PLACEHOLDER.test(strOf(e.value))) add('error', `No secret in plain text (${nm})`, `${strOf(e.name)} has its value written in the file. Anyone who reads the file or Git reads the secret. Use a Secret and secretKeyRef or envFrom.`, lineOf(e));
      }
      // mounts
      for (const m of isArr(c.volumeMounts) ? c.volumeMounts : []) {
        if (isObj(m) && !vols.has(strOf(m.name))) add('error', `Mounted volume exists (${nm})`, `volumeMounts uses "${strOf(m.name)}", which is not listed under volumes.`, lineOf(m));
      }
    }
    for (const k of ['hostNetwork', 'hostPID', 'hostIPC']) if (ps[k] === true) add('warn', `${k} is off`, `${k}: true lets the pod see the node's own network or processes.`, keyLine(ps, k));
    for (const v of isArr(ps.volumes) ? ps.volumes : []) if (isObj(v) && isObj(v.hostPath)) add('warn', 'No hostPath volume', `Volume "${strOf(v.name)}" mounts a folder of the node. It breaks when the pod moves, and it can expose the node.`, lineOf(v));
  }

  function checkKube(file, all, out) {
    const text = textOf(file);
    const F = file.path;
    const results = [];
    const mine = all.filter((x) => x.file === F);
    const docs = acDocs(text);
    if (!mine.length) {
      for (const doc of docs) {
        const { errors } = parseYaml(doc.lines.join('\n'));
        for (const e of errors) out.push({ file: F, level: 'error', name: 'YAML syntax', detail: e.msg, line: e.line + doc.start });
      }
      if (!out.some((c) => c.file === F && c.level === 'error')) out.push({ file: F, level: 'error', name: 'Has apiVersion and kind', detail: 'Every Kubernetes object starts with "apiVersion:" and "kind:".' });
      return results;
    }
    for (const doc of docs) {
      const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln + doc.start } : {}) });
      const { value: v, errors } = parseYaml(doc.lines.join('\n'));
      for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
      if (errors.length || !isObj(v)) { if (!errors.length) add('error', 'YAML syntax', 'This part of the file is not a YAML mapping.'); continue; }
      add('pass', 'YAML syntax', 'This part reads as valid YAML.');
      const kind = strOf(v.kind);
      const av = strOf(v.apiVersion);
      if (!kind || !av) { add('error', 'Has apiVersion and kind', 'Every object needs both "apiVersion:" and "kind:".', lineOf(v)); continue; }
      if (KS_REMOVED.has(av)) add('error', 'apiVersion still exists', `${av} was removed from Kubernetes. ${KS_APIS[kind] ? `Use ${KS_APIS[kind]} for a ${kind}.` : 'Look up the current version.'}`, keyLine(v, 'apiVersion'));
      else if (KS_APIS[kind] && KS_APIS[kind] !== av) {
        if (kind === 'HorizontalPodAutoscaler' && av === 'autoscaling/v1') add('info', 'apiVersion is current', 'autoscaling/v1 works but only scales on CPU. autoscaling/v2 is the current version.', keyLine(v, 'apiVersion'));
        else add('error', 'apiVersion matches kind', `A ${kind} uses apiVersion ${KS_APIS[kind]}, not ${av}.`, keyLine(v, 'apiVersion'));
      } else if (KS_APIS[kind]) add('pass', 'apiVersion matches kind', `${av} is right for a ${kind}.`, keyLine(v, 'apiVersion'));
      else add('info', 'Kind is known', `Stanza has no special checks for "${kind}", so only the general ones ran.`, keyLine(v, 'kind'));
      const md = isObj(v.metadata) ? v.metadata : null;
      const name = md ? strOf(md.name) : '';
      if (!md || (!name && !md.generateName)) add('error', 'Has a name', 'metadata.name is missing.', keyLine(v, 'metadata') || lineOf(v));
      else if (name) {
        const max = ['Service', 'Namespace'].includes(kind) ? 63 : 253;
        if (!KS_NAME.test(name) || name.length > max || (['Service', 'Namespace'].includes(kind) && name.includes('.'))) add('error', 'Name is valid', `"${name}" is not an allowed name. Use lowercase letters, digits and - (up to ${max} characters), starting and ending with a letter or digit.`, keyLine(md, 'name'));
        else add('pass', 'Name is valid', `"${name}" is a good name.`, keyLine(md, 'name'));
      }
      const spec = isObj(v.spec) ? v.spec : {};
      if (KS_WORKLOADS.has(kind)) {
        const pr = ksPodSpec(v);
        if (!pr) { add('error', 'Has a pod template', `A ${kind} needs "template:" under spec${kind === 'CronJob' ? '.jobTemplate.spec' : ''}.`, keyLine(v, 'spec') || lineOf(v)); continue; }
        if (['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind)) {
          const sel = spec.selector && spec.selector.matchLabels;
          if (!isObj(sel) || !Object.keys(sel).length) add('error', 'Selector is set', 'spec.selector.matchLabels is missing. It says which pods belong to this object.', keyLine(spec, 'selector') || keyLine(v, 'spec'));
          else if (!ksLabelsFit(sel, pr.labels)) add('error', 'Selector matches pod labels', 'The selector does not match the labels under template.metadata.labels. Kubernetes refuses this file: every selector label must also be a template label.', keyLine(spec, 'selector'));
          else add('pass', 'Selector matches pod labels', 'The selector and the pod labels agree.', keyLine(spec, 'selector'));
          if (kind === 'Deployment') {
            if (spec.replicas === undefined) add('info', 'Replica count', 'No replicas set, so there is 1 pod. Use 2 or more so an update or a crash does not cause downtime.', keyLine(v, 'spec'));
            else if (Number(spec.replicas) < 2) add('info', 'Replica count', 'Only 1 replica: during an update or a node failure the app is briefly down.', keyLine(spec, 'replicas'));
            else add('pass', 'Replica count', `${spec.replicas} copies run.`, keyLine(spec, 'replicas'));
          }
        }
        if (kind === 'CronJob') {
          const sc = strOf(spec.schedule);
          if (!sc) add('error', 'Has a schedule', 'spec.schedule is missing.', keyLine(v, 'spec'));
          else if (!/^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(sc) && sc.trim().split(/\s+/).length !== 5) add('error', 'Schedule has 5 fields', `"${sc}" needs 5 fields: minute hour day month weekday.`, keyLine(spec, 'schedule'));
          else add('pass', 'Schedule has 5 fields', `Runs on "${sc}".`, keyLine(spec, 'schedule'));
          if (spec.concurrencyPolicy !== undefined && !['Allow', 'Forbid', 'Replace'].includes(strOf(spec.concurrencyPolicy))) add('error', 'concurrencyPolicy is valid', 'Use Allow, Forbid or Replace.', keyLine(spec, 'concurrencyPolicy'));
          else if (spec.concurrencyPolicy === undefined) add('info', 'concurrencyPolicy', 'Not set, so a new run starts even if the last one is still going. Forbid is the safer choice for most jobs.', keyLine(v, 'spec'));
        }
        if (kind === 'CronJob' || kind === 'Job') {
          if (strOf(pr.ps.restartPolicy) === 'Always' || pr.ps.restartPolicy === undefined) add('error', 'restartPolicy is OnFailure or Never', 'A job pod must set restartPolicy to OnFailure or Never. The default, Always, is refused.', keyLine(pr.ps, 'restartPolicy') || lineOf(pr.ps));
          else add('pass', 'restartPolicy is OnFailure or Never', `Uses ${pr.ps.restartPolicy}.`, keyLine(pr.ps, 'restartPolicy'));
        }
        ksContainers(pr.ps, add, kind);
      } else if (kind === 'Service') {
        const t = strOf(spec.type) || 'ClusterIP';
        if (!['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].includes(t)) add('error', 'Service type is valid', `"${t}" is not a Service type. Use ClusterIP, NodePort or LoadBalancer.`, keyLine(spec, 'type'));
        if (t === 'LoadBalancer') add('info', 'LoadBalancer', 'On a cloud this creates a real load balancer, which usually costs money. Use one Ingress for many apps.', keyLine(spec, 'type'));
        if (t !== 'ExternalName') {
          if (!isObj(spec.selector) || !Object.keys(spec.selector).length) add('warn', 'Selector is set', 'No selector, so this Service has no pods unless you create endpoints by hand.', keyLine(v, 'spec'));
          else {
            const ws = all.filter((x) => KS_WORKLOADS.has(strOf(x.v.kind)) && (strOf(x.v.metadata && x.v.metadata.namespace) || 'default') === (strOf(md && md.namespace) || 'default'));
            if (!ws.length) add('info', 'Selector finds pods', 'No workload is in the files you checked, so Stanza cannot tell if the selector matches. Check with: kubectl get endpoints ' + (name || 'NAME'), keyLine(spec, 'selector'));
            else if (!ws.some((x) => { const p = ksPodSpec(x.v); return p && ksLabelsFit(spec.selector, p.labels); })) add('error', 'Selector finds pods', 'No workload has pod labels that match this selector. The Service would have no pods behind it.', keyLine(spec, 'selector'));
            else add('pass', 'Selector finds pods', 'A workload in your files has matching labels.', keyLine(spec, 'selector'));
          }
        }
        for (const p of isArr(spec.ports) ? spec.ports : []) {
          if (!isObj(p)) continue;
          const pn = Number(p.port);
          if (!Number.isInteger(pn) || pn < 1 || pn > 65535) add('error', 'Port is valid', `Port "${strOf(p.port)}" is not between 1 and 65535.`, lineOf(p));
          if (p.nodePort !== undefined && (t === 'ClusterIP' || Number(p.nodePort) < 30000 || Number(p.nodePort) > 32767)) add('error', 'nodePort is valid', t === 'ClusterIP' ? 'nodePort only works with type NodePort or LoadBalancer.' : `nodePort ${p.nodePort} is outside 30000-32767.`, keyLine(p, 'nodePort'));
        }
      } else if (kind === 'Ingress') {
        if (md && isObj(md.annotations) && md.annotations['kubernetes.io/ingress.class'] !== undefined) add('warn', 'ingressClassName', 'The annotation kubernetes.io/ingress.class is deprecated. Use spec.ingressClassName.', keyLine(md, 'annotations'));
        else if (spec.ingressClassName === 'nginx') add('info', 'Controller is maintained', 'ingressClassName nginx means ingress-nginx, which was retired in March 2026 and gets no more fixes or security updates. It keeps working, but plan a move to a maintained controller or to Gateway API.', keyLine(spec, 'ingressClassName'));
        else if (!spec.ingressClassName) add('info', 'ingressClassName', 'No ingressClassName. The cluster default controller is used, if one is set.', keyLine(v, 'spec'));
        const rules = isArr(spec.rules) ? spec.rules : [];
        if (!rules.length && !spec.defaultBackend) add('error', 'Has rules', 'No "rules:". Nothing would be routed.', keyLine(v, 'spec'));
        const svcs = all.filter((x) => strOf(x.v.kind) === 'Service' && (strOf(x.v.metadata && x.v.metadata.namespace) || 'default') === (strOf(md && md.namespace) || 'default'));
        for (const rule of rules) {
          if (!isObj(rule)) continue;
          if (rule.host && !/^(\*\.)?[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(strOf(rule.host))) add('error', 'Host is valid', `"${strOf(rule.host)}" is not a valid host name.`, keyLine(rule, 'host'));
          for (const p of isArr(rule.http && rule.http.paths) ? rule.http.paths : []) {
            if (!isObj(p)) continue;
            if (!p.pathType) add('error', 'pathType is set', 'Every path needs pathType: Prefix, Exact or ImplementationSpecific.', lineOf(p));
            else if (!['Prefix', 'Exact', 'ImplementationSpecific'].includes(strOf(p.pathType))) add('error', 'pathType is valid', `"${strOf(p.pathType)}" is not Prefix, Exact or ImplementationSpecific.`, keyLine(p, 'pathType'));
            if (p.path !== undefined && !strOf(p.path).startsWith('/')) add('error', 'Path starts with /', `Path "${strOf(p.path)}" must start with /.`, keyLine(p, 'path'));
            const be = isObj(p.backend) && isObj(p.backend.service) ? p.backend.service : null;
            if (!be) { add('error', 'Backend is a service', 'Each path needs backend.service with a name and a port.', lineOf(p)); continue; }
            const target = svcs.find((x) => strOf(x.v.metadata && x.v.metadata.name) === strOf(be.name));
            if (!svcs.length) add('info', 'Backend Service exists', `Service "${strOf(be.name)}" is not in the files you checked. It must exist in the same namespace.`, lineOf(p));
            else if (!target) add('error', 'Backend Service exists', `No Service named "${strOf(be.name)}" in the files. The Ingress would answer 503.`, lineOf(be) || lineOf(p));
            else {
              const pn = be.port && (be.port.number !== undefined ? Number(be.port.number) : null);
              const sp = isArr(target.v.spec && target.v.spec.ports) ? target.v.spec.ports : [];
              if (pn !== null && !sp.some((x) => isObj(x) && Number(x.port) === pn)) add('error', 'Backend port exists', `Service "${strOf(be.name)}" has no port ${pn}.`, lineOf(be) || lineOf(p));
              else add('pass', 'Backend Service exists', `"${strOf(be.name)}" is in your files.`, lineOf(p));
            }
          }
        }
        for (const t of isArr(spec.tls) ? spec.tls : []) if (isObj(t) && !t.secretName) add('warn', 'TLS has a secret', 'A tls entry without secretName uses the controller default certificate.', lineOf(t));
      } else if (kind === 'HorizontalPodAutoscaler') {
        const mn = spec.minReplicas === undefined ? 1 : Number(spec.minReplicas);
        const mx = Number(spec.maxReplicas);
        if (!Number.isInteger(mx)) add('error', 'maxReplicas is set', 'spec.maxReplicas is required.', keyLine(v, 'spec'));
        else if (mn > mx) add('error', 'min is not above max', `minReplicas (${mn}) is bigger than maxReplicas (${mx}).`, keyLine(spec, 'minReplicas'));
        else add('pass', 'min is not above max', `Scales between ${mn} and ${mx}.`, keyLine(spec, 'maxReplicas'));
        const ref = isObj(spec.scaleTargetRef) ? spec.scaleTargetRef : null;
        if (!ref) add('error', 'Has a target', 'spec.scaleTargetRef is missing.', keyLine(v, 'spec'));
        else {
          const tg = all.find((x) => strOf(x.v.kind) === strOf(ref.kind) && strOf(x.v.metadata && x.v.metadata.name) === strOf(ref.name));
          if (!tg) add('info', 'Target exists', `${strOf(ref.kind)} "${strOf(ref.name)}" is not in the files you checked.`, lineOf(ref));
          else {
            add('pass', 'Target exists', `${strOf(ref.kind)} "${strOf(ref.name)}" is in your files.`, lineOf(ref));
            const p = ksPodSpec(tg.v);
            const useCpu = JSON.stringify(spec.metrics || []).includes('"cpu"');
            if (p && useCpu && !(isArr(p.ps.containers) && p.ps.containers.every((c) => isObj(c) && isObj(c.resources) && isObj(c.resources.requests) && c.resources.requests.cpu !== undefined))) add('error', 'Target has CPU requests', 'The autoscaler measures CPU as a percent of the request. A container without a CPU request gives "unknown", and nothing scales.', keyLine(spec, 'metrics') || keyLine(v, 'spec'));
          }
        }
      } else if (kind === 'Secret') {
        if (isObj(v.data) || isObj(v.stringData)) add('warn', 'No secret values in a file', 'This file holds secret values. base64 is not encryption. Do not commit it. Create the Secret from a prompt instead (Stanza’s create-secret.sh does).', keyLine(v, 'data') || keyLine(v, 'stringData'));
        else add('pass', 'No secret values in a file', 'No values are written in this file.');
      } else if (kind === 'ConfigMap') {
        for (const k of Object.keys(isObj(v.data) ? v.data : {})) if (SECRET_NAME.test(k) && !PLACEHOLDER.test(strOf(v.data[k]))) add('error', 'No secrets in a ConfigMap', `"${k}" looks like a secret, and a ConfigMap is not protected. Use a Secret.`, keyLine(v.data, k));
      } else if (kind === 'Namespace') {
        add('pass', 'Namespace', `Creates the namespace "${name}".`, keyLine(v, 'metadata'));
      }
      results.push({ kind, v, name });
    }
    return results;
  }

  function dryKube(r, all) {
    const { kind, v, name } = r;
    const spec = isObj(v.spec) ? v.spec : {};
    const L = [];
    const ns = strOf(v.metadata && v.metadata.namespace) || 'default';
    if (KS_WORKLOADS.has(kind)) {
      const pr = ksPodSpec(v);
      const cs = pr && isArr(pr.ps.containers) ? pr.ps.containers.filter(isObj) : [];
      const n = kind === 'Deployment' || kind === 'StatefulSet' ? (spec.replicas === undefined ? 1 : Number(spec.replicas)) : 1;
      if (kind === 'Deployment') {
        L.push(line(`$ kubectl apply -f ${name || 'file'}.yaml`, 'cmd'));
        L.push(line(`deployment.apps/${name} created`, 'ok'));
        L.push(line(`# A ReplicaSet is made for you. It starts ${n} pod${n === 1 ? '' : 's'} named ${name}-<hash>-<id>.`, 'why'));
        const cpu = cs.reduce((s, c) => s + (ksCpu(c.resources && c.resources.requests && c.resources.requests.cpu) || 0), 0);
        const mem = cs.reduce((s, c) => s + (ksMem(c.resources && c.resources.requests && c.resources.requests.memory) || 0), 0);
        L.push(line(`Scheduler: each pod needs ${cpu ? cpu + 'm CPU' : 'no CPU reserved'} and ${mem ? Math.round(mem / 1048576) + 'Mi memory' : 'no memory reserved'}; it picks a node that has that free.`, 'out'));
        for (const c of cs) {
          L.push(line(`Container ${strOf(c.name)}: pulls ${strOf(c.image)}, then starts.`, 'out'));
          if (c.readinessProbe) L.push(line(`  readiness: ${c.readinessProbe.httpGet ? 'GET ' + strOf(c.readinessProbe.httpGet.path) : 'tcp/exec check'} - the pod gets traffic only after it passes.`, 'out'));
          if (c.livenessProbe) L.push(line('  liveness: if this keeps failing, the container is restarted.', 'out'));
        }
        const st = isObj(spec.strategy && spec.strategy.rollingUpdate) ? spec.strategy.rollingUpdate : null;
        if (st) L.push(line(`On an update: at most ${strOf(st.maxUnavailable)} pod(s) down and ${strOf(st.maxSurge)} extra at a time.`, 'why'));
        else L.push(line('On an update: the default rolling update keeps 75% of the pods up and may add 25% extra.', 'why'));
        L.push(line(`$ kubectl rollout status deployment/${name} -n ${ns}`, 'cmd'));
        L.push(line(`deployment "${name}" successfully rolled out`, 'ok'));
      } else if (kind === 'CronJob') {
        L.push(line(`$ kubectl apply -f ${name || 'file'}.yaml`, 'cmd'));
        L.push(line(`cronjob.batch/${name} created`, 'ok'));
        L.push(line(`# At "${strOf(spec.schedule)}" a Job is made, and it starts one pod running ${cs.map((c) => strOf(c.image)).join(', ')}.`, 'why'));
        L.push(line(`Concurrency: ${strOf(spec.concurrencyPolicy) || 'Allow'}. ${strOf(spec.concurrencyPolicy) === 'Forbid' ? 'If the last run is still going, the new run is skipped.' : 'Runs may overlap.'}`, 'out'));
        L.push(line(`$ kubectl create job --from=cronjob/${name} ${name}-test`, 'cmd'));
        L.push(line('# Run it once now, to test, without waiting for the schedule.', 'why'));
      } else {
        L.push(line(`$ kubectl apply -f ${name || 'file'}.yaml`, 'cmd'));
        L.push(line(`${kind.toLowerCase()}/${name} created`, 'ok'));
      }
      return L;
    }
    L.push(line(`$ kubectl apply -f ${name || 'file'}.yaml`, 'cmd'));
    if (kind === 'Service') {
      L.push(line(`service/${name} created`, 'ok'));
      const t = strOf(spec.type) || 'ClusterIP';
      L.push(line(`Gets a steady address. Type ${t}: ${t === 'ClusterIP' ? 'reachable only inside the cluster' : t === 'NodePort' ? 'also open on a port of every node' : 'also gets a load balancer from the cloud'}.`, 'out'));
      L.push(line(`Inside the cluster: http://${name}.${ns}.svc.cluster.local`, 'out'));
      for (const p of isArr(spec.ports) ? spec.ports : []) if (isObj(p)) L.push(line(`  port ${strOf(p.port)} → pod port ${strOf(p.targetPort === undefined ? p.port : p.targetPort)}`, 'out'));
      L.push(line(`# Check it: kubectl get endpoints ${name} -n ${ns}. "<none>" means no ready pod matches.`, 'why'));
    } else if (kind === 'Ingress') {
      L.push(line(`ingress.networking.k8s.io/${name} created`, 'ok'));
      for (const rule of isArr(spec.rules) ? spec.rules : []) for (const p of isArr(rule && rule.http && rule.http.paths) ? rule.http.paths : []) if (isObj(p) && isObj(p.backend && p.backend.service)) L.push(line(`${strOf(rule.host) || '*'}${strOf(p.path)}  →  Service ${strOf(p.backend.service.name)}:${strOf(p.backend.service.port && (p.backend.service.port.number || p.backend.service.port.name))}`, 'out'));
      L.push(line('# The ingress controller reads these rules and routes web requests. Without a controller installed, nothing happens.', 'why'));
    } else if (kind === 'HorizontalPodAutoscaler') {
      L.push(line(`horizontalpodautoscaler.autoscaling/${name} created`, 'ok'));
      L.push(line(`Watches ${strOf(spec.scaleTargetRef && spec.scaleTargetRef.kind)}/${strOf(spec.scaleTargetRef && spec.scaleTargetRef.name)}; keeps between ${spec.minReplicas === undefined ? 1 : strOf(spec.minReplicas)} and ${strOf(spec.maxReplicas)} pods.`, 'out'));
      L.push(line('# About every 15 seconds it compares real use with the target, then adds or removes pods. It needs metrics-server.', 'why'));
    } else if (kind === 'ConfigMap' || kind === 'Secret' || kind === 'Namespace') {
      L.push(line(`${kind.toLowerCase()}/${name} created`, 'ok'));
      if (kind === 'ConfigMap') L.push(line('# Pods read it when they start. After a change, run kubectl rollout restart on the workloads that use it.', 'why'));
      if (kind === 'Namespace') L.push(line('# A separate area of the cluster. Put -n ' + name + ' on later commands.', 'why'));
    } else L.push(line(`${kind.toLowerCase()}/${name} created`, 'ok'));
    return L;
  }

  /* ---------------------------------------------------------------- *
   *  Helm charts
   * ---------------------------------------------------------------- */

  const hkDir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  function hkJoin(dir, rel) {
    const out = [];
    for (const seg of (dir ? dir + '/' + rel : rel).split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') { if (out.length) out.pop(); else out.push('..'); } else out.push(seg);
    }
    return out.join('/');
  }

  const isHelmTemplatePath = (p) => /(^|\/)templates\/[^/]+\.(ya?ml|tpl|txt)$/.test(p);
  const isHelmValuesPath = (p) => /^values(-[\w.-]+)?\.ya?ml$/.test(base(p));
  const isKustomizationPath = (p) => /^(kustomization\.ya?ml|Kustomization)$/.test(base(p));
  const isPatchPath = (p) => /(^|[-_.])patch([-_.]|\.ya?ml$)/i.test(base(p)) && /\.ya?ml$/.test(p);

  function hkChartValues(files, dir) {
    const f = files.find((x) => x.path === hkJoin(dir, 'values.yaml'));
    if (!f) return null;
    const r = parseYaml(textOf(f));
    return !r.errors.length && isObj(r.value) ? r.value : null;
  }

  const HK_SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

  function checkHelmChartFile(file, files, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const { value: v, errors } = parseYaml(textOf(file));
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (errors.length || !isObj(v)) { if (!errors.length) add('error', 'YAML syntax', 'Chart.yaml must be a mapping of keys.'); return null; }
    add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    if (v.apiVersion === 'v2') add('pass', 'apiVersion is v2', 'v2 is the chart format for Helm 3 and later.', keyLine(v, 'apiVersion'));
    else if (v.apiVersion === 'v1') add('warn', 'apiVersion is v2', 'v1 is the old Helm 2 format. Use apiVersion: v2.', keyLine(v, 'apiVersion'));
    else add('error', 'apiVersion is v2', 'Chart.yaml must start with apiVersion: v2.', keyLine(v, 'apiVersion') || 1);
    const name = strOf(v.name);
    if (!name) add('error', 'Has a name', 'Chart.yaml has no "name:".');
    else if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) add('error', 'Name is valid', `"${name}" should be lowercase letters, digits and - only.`, keyLine(v, 'name'));
    else add('pass', 'Name is valid', `The chart is called "${name}".`, keyLine(v, 'name'));
    const ver = strOf(v.version);
    if (!ver) add('error', 'Has a version', 'Chart.yaml has no "version:". Helm refuses a chart without one.');
    else if (!HK_SEMVER.test(ver)) add('error', 'Version is semver', `"${ver}" is not three numbers like 0.1.0.`, keyLine(v, 'version'));
    else add('pass', 'Version is semver', `Chart version ${ver}.`, keyLine(v, 'version'));
    if (v.appVersion === undefined) add('info', 'Has an appVersion', 'No appVersion. It is only a label, but helm list shows it.');
    else if (typeof v.appVersion !== 'string') add('warn', 'appVersion is quoted', `appVersion is read as the number ${v.appVersion}. Write it in quotes, like "1.10", so it stays text.`, keyLine(v, 'appVersion'));
    else add('pass', 'appVersion is quoted', 'Read as text.', keyLine(v, 'appVersion'));
    if (v.type !== undefined && !['application', 'library'].includes(strOf(v.type))) add('error', 'Type is valid', 'type must be "application" or "library".', keyLine(v, 'type'));
    const dir = hkDir(F);
    if (files.length > 1 && !files.some((x) => x.path.startsWith(hkJoin(dir, 'templates') + '/'))) add('warn', 'Has templates', 'No files under templates/. A chart with no templates installs nothing.');
    return { v, dir };
  }

  function hkTemplateFiles(files, dir) {
    const t = hkJoin(dir, 'templates') + '/';
    return files.filter((x) => x.path.startsWith(t) && isHelmTemplatePath(x.path));
  }

  function hkDefines(files, dir) {
    const set = new Set();
    for (const f of hkTemplateFiles(files, dir)) for (const m of textOf(f).matchAll(/\{\{-?\s*(?:define|block)\s+"([^"]+)"/g)) set.add(m[1]);
    return set;
  }

  function hkTruthy(x) {
    return !(x === undefined || x === null || x === false || x === '' || x === 0 || (isArr(x) && !x.length) || (isObj(x) && !Object.keys(x).filter((k) => k !== '__line' && k !== '__lines').length));
  }
  function hkGet(values, path) {
    let cur = values;
    for (const seg of path) {
      if (!isObj(cur) || !(seg in cur)) return { found: false, parentOk: isObj(cur) };
      cur = cur[seg];
    }
    return { found: true, value: cur };
  }

  function checkHelmTemplate(file, files, out) {
    const F = file.path;
    const text = textOf(file);
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const dir = hkDir(hkDir(F));
    const lineAt = (idx) => text.slice(0, idx).split('\n').length;
    const opens = (text.match(/\{\{/g) || []).length;
    const closes = (text.match(/\}\}/g) || []).length;
    if (opens !== closes) { add('error', 'Braces match', `There are ${opens} "{{" and ${closes} "}}". Every blank needs both.`); return; }
    add('pass', 'Braces match', 'Every {{ has a }}.');
    const actions = [...text.matchAll(/\{\{-?\s*([\s\S]*?)\s*-?\}\}/g)].map((m) => ({ body: m[1].trim(), line: lineAt(m.index), idx: m.index }));
    // if / end balance
    let depth = 0;
    let bad = null;
    for (const a of actions) {
      if (a.body.startsWith('/*')) continue;
      if (/^(if|with|range|define|block)\b/.test(a.body)) depth++;
      else if (a.body === 'end') { depth--; if (depth < 0 && !bad) bad = a.line; }
    }
    if (depth > 0) add('error', 'Every if has an end', `${depth} block(s) (if, with, range or define) are never closed with {{ end }}. Helm reports "unexpected EOF".`);
    else if (bad) add('error', 'Every if has an end', 'An {{ end }} has nothing to close.', bad);
    else add('pass', 'Every if has an end', 'Every if, with, range and define is closed.');
    const isHelper = /^_/.test(base(F));
    const isNotes = base(F) === 'NOTES.txt';
    // include names and the dot
    const defined = hkDefines(files, dir);
    let incOk = true;
    for (const a of actions) {
      for (const m of a.body.matchAll(/\binclude\s+"([^"]+)"(\s+[^\s|)]+)?/g)) {
        if (!m[2]) { add('error', 'include has a dot', `include "${m[1]}" needs a second part, usually a dot: include "${m[1]}" .`, a.line); incOk = false; }
        else if (defined.size && !defined.has(m[1])) { add('error', 'include finds its template', `include "${m[1]}" has no matching define in this chart's templates.`, a.line); incOk = false; }
      }
    }
    if (incOk && actions.some((a) => /\binclude\b/.test(a.body))) add('pass', 'include finds its template', 'Every include names a define and passes the dot.');
    // toYaml spacing
    for (const a of actions) {
      if (/\btoYaml\b/.test(a.body) && !/\b(n?indent)\b/.test(a.body)) add('warn', 'toYaml is indented', 'toYaml output must be piped to nindent (or indent), or the YAML breaks: ... | toYaml | nindent 4.', a.line);
    }
    if (isHelper || isNotes) return;
    // .Values references
    const values = hkChartValues(files, dir);
    if (values) {
      const seen = new Set();
      let missing = 0;
      for (const a of actions) {
        for (const m of a.body.matchAll(/\$?\.Values((?:\.[A-Za-z_][\w-]*)+)/g)) {
          const path = m[1].slice(1).split('.');
          const key = path.join('.');
          if (seen.has(key)) continue;
          seen.add(key);
          const r = hkGet(values, path);
          if (!r.found) {
            missing++;
            const parent = hkGet(values, path.slice(0, -1));
            if (path.length > 1 && !parent.found) add('error', 'Value exists', `.Values.${key} reads "${path.slice(0, -1).join('.')}", which is not in values.yaml. Helm stops with "nil pointer evaluating interface {}".`, a.line);
            else add('warn', 'Value exists', `.Values.${key} is not in values.yaml, so it will be empty unless set at install time.`, a.line);
          }
        }
      }
      if (!missing && seen.size) add('pass', 'Values exist', `All ${seen.size} value(s) used here are in values.yaml.`);
    } else if (/\.Values\./.test(text)) add('info', 'Values exist', 'values.yaml is not among the files checked, so Stanza cannot tell if every value exists.');
    // image rules
    const img = /^\s*image:\s*(.+)$/m.exec(text);
    if (img) {
      const iv = img[1];
      if (/:latest\b/.test(iv)) add('error', 'Image is pinned', 'The image uses :latest. Use a fixed version tag.', lineAt(img.index));
      else if (/\.Values\.image\.tag/.test(iv) && !/\brequired\b|\bdefault\b/.test(iv)) add('info', 'Image tag is required', 'If image.tag is empty the image becomes "name:" and the pod cannot start. Use required "message" .Values.image.tag.', lineAt(img.index));
      else if (/\brequired\b/.test(iv)) add('pass', 'Image tag is required', 'The chart refuses to install without a tag.', lineAt(img.index));
    }
    if (/^\s*privileged:\s*true\b/m.test(text)) add('error', 'Not privileged', 'privileged: true gives the container nearly full control of the node.', lineAt(text.search(/^\s*privileged:\s*true\b/m)));
    if (/^kind:\s*Ingress/m.test(text) && /apiVersion:\s*(extensions|networking\.k8s\.io)\/v1beta1/.test(text)) add('error', 'apiVersion still exists', 'This apiVersion was removed from Kubernetes. Use networking.k8s.io/v1.', lineAt(text.search(/apiVersion:/)));
    if (/^kind:\s*Secret/m.test(text) && /^\s*(data|stringData):\s*$/m.test(text) && !/\.Values/.test(text.split(/^\s*(data|stringData):/m)[2] || '')) add('warn', 'No secret values in a chart', 'A Secret with fixed values in a chart ends up in Git.');
  }

  function checkHelmValues(file, files, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const { value: v, errors } = parseYaml(textOf(file));
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (errors.length) return null;
    if (v === null || v === undefined) { add('info', 'Has values', 'The file is empty.'); return null; }
    if (!isObj(v)) { add('error', 'YAML syntax', 'A values file must be a mapping of keys.'); return null; }
    add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    const isBase = base(F) === 'values.yaml';
    const tag = v.image && isObj(v.image) ? v.image.tag : undefined;
    if (tag !== undefined) {
      if (typeof tag !== 'string') add('warn', 'Tag is quoted', `image.tag is read as the number ${tag}. Write it in quotes, like "1.10", or 1.10 becomes 1.1.`, keyLine(v.image, 'tag'));
      else if (tag === 'latest') add('error', 'Tag is pinned', 'image.tag is "latest". Use a fixed version.', keyLine(v.image, 'tag'));
      else if (tag === '') add(isBase ? 'info' : 'warn', 'Tag is set', isBase ? 'image.tag is empty, so every install must set it (a chart using "required" stops otherwise).' : 'image.tag is empty here.', keyLine(v.image, 'tag'));
      else add('pass', 'Tag is pinned', `Runs image tag ${tag}.`, keyLine(v.image, 'tag'));
    }
    if (isObj(v.image) && typeof v.image.repository === 'string' && /:[^/:]+$/.test(v.image.repository) && !/:\d+\//.test(v.image.repository)) add('warn', 'Repository has no tag', `image.repository "${v.image.repository}" includes a tag. Put the tag in image.tag.`, keyLine(v.image, 'repository'));
    // secrets
    const walk = (o, path) => {
      if (!isObj(o)) return;
      for (const [k, x] of Object.entries(o)) {
        if (k === '__line' || k === '__lines') continue;
        if (isObj(x)) walk(x, path.concat(k));
        else if (typeof x === 'string' && SECRET_NAME.test(k) && x && !PLACEHOLDER.test(x) && !/^(secretName|existingSecret|.*Secret(Name)?)$/i.test(k)) add('error', 'No secrets in values', `"${path.concat(k).join('.')}" looks like a password or key with its value written in the file. Values files go into Git. Use a Secret made outside the chart.`, keyLine(o, k));
      }
    };
    walk(v, []);
    if (isBase) {
      if (isObj(v.resources) && (isObj(v.resources.requests) && isObj(v.resources.limits))) add('pass', 'Resources are set', 'Requests and limits are given.', keyLine(v, 'resources'));
      else add('warn', 'Resources are set', 'No resources with both requests and limits. Pods without them can use up a whole node, and autoscaling by percent will not work.', keyLine(v, 'resources') || 1);
      const sc = isObj(v.securityContext) ? v.securityContext : isObj(v.podSecurityContext) ? v.podSecurityContext : null;
      if (sc && sc.runAsNonRoot === true) add('pass', 'Runs as non-root', 'runAsNonRoot is on.', keyLine(v, 'securityContext'));
      else add('warn', 'Runs as non-root', 'No securityContext with runAsNonRoot: true. Add one, with a numeric runAsUser.');
      if (isObj(v.service) && v.service.type === 'LoadBalancer') add('info', 'Service type', 'LoadBalancer creates a cloud load balancer, which usually costs money. An Ingress shares one for many apps.', keyLine(v.service, 'type'));
    } else {
      // an environment file: keys should exist in the chart's own values.yaml
      const dir = hkDir(F);
      const baseVals = hkChartValues(files, dir) || hkChartValues(files, hkDir(dir));
      if (baseVals) {
        const unknown = Object.keys(v).filter((k) => k !== '__line' && k !== '__lines' && !(k in baseVals));
        if (unknown.length) for (const k of unknown) add('warn', 'Key exists in the chart', `"${k}" is not in the chart's values.yaml. If it is a typo, Helm silently ignores it.`, keyLine(v, k));
        else add('pass', 'Keys exist in the chart', 'Every top-level key is also in values.yaml.');
      } else add('info', 'Keys exist in the chart', 'The chart\'s values.yaml is not among the files checked, so Stanza cannot spot a misspelled key.');
    }
    return { v, isBase };
  }

  function dryHelmChart(chart, files) {
    const dir = chart.dir;
    const values = hkChartValues(files, dir) || {};
    const name = strOf(chart.v.name);
    const L = [line(`$ helm upgrade --install ${name} ./${name} --atomic --wait`, 'cmd')];
    L.push(line(`Rendering templates with the defaults in values.yaml...`, 'out'));
    let n = 0;
    for (const f of hkTemplateFiles(files, dir)) {
      const b = base(f.path);
      if (b.startsWith('_') || b === 'NOTES.txt') continue;
      const t = textOf(f);
      const kind = (/^kind:\s*(\S+)/m.exec(t) || [])[1] || 'object';
      const cond = /^\{\{-?\s*if\s+(?:not\s+)?\.Values((?:\.[\w-]+)+)\s*-?\}\}/.exec(t.trim());
      let on = true;
      if (cond) {
        const r = hkGet(values, cond[1].slice(1).split('.'));
        on = hkTruthy(r.found ? r.value : undefined);
        if (/^\{\{-?\s*if\s+not\b/.test(t.trim())) on = !on;
        if (!on) { L.push(line(`  skipped  ${kind}  (${cond[1].slice(1)} is off in values.yaml)`, 'skip')); continue; }
      }
      n++;
      L.push(line(`  created  ${kind}  from ${b}`, 'ok'));
    }
    L.push(line(`# ${n} object(s) would be sent to the cluster. A release called "${name}" is saved as revision 1.`, 'why'));
    L.push(line('# --wait holds until the pods are ready. --atomic undoes everything if they never are.', 'why'));
    const rc = (values.replicaCount !== undefined ? values.replicaCount : '?');
    L.push(line(`Deployment: ${strOf(rc)} pod(s), image ${isObj(values.image) ? strOf(values.image.repository) + ':' + strOf(values.image.tag) : '?'}`, 'out'));
    return L;
  }

  /* ---------------------------------------------------------------- *
   *  Kustomize
   * ---------------------------------------------------------------- */

  const KZ_DEPRECATED = {
    commonLabels: 'Use labels: with pairs and includeSelectors.',
    bases: 'List the folders under resources: instead.',
    patchesStrategicMerge: 'Use patches: with a path.',
    patchesJson6902: 'Use patches: with a target and a patch.',
    vars: 'Use replacements: instead.',
    commonAnnotations: 'Still works, but it also changes selectors in some versions. Prefer patches or labels.',
  };

  function kzLoad(files, path) {
    const f = files.find((x) => x.path === path);
    if (!f) return null;
    const r = parseYaml(textOf(f));
    return r.errors.length ? null : r.value;
  }

  function kzFindKustomization(files, dir) {
    for (const n of ['kustomization.yaml', 'kustomization.yml', 'Kustomization']) {
      const p = hkJoin(dir, n);
      if (files.some((x) => x.path === p)) return p;
    }
    return null;
  }

  function kzResolve(files, dir, entry) {
    // returns {kind:'file'|'dir'|'remote'|'missing'|'nodirkz', path}
    if (/^(https?:\/\/|git@|ssh:\/\/|github\.com\/)/.test(entry)) return { kind: 'remote' };
    const p = hkJoin(dir, entry);
    if (files.some((x) => x.path === p)) return { kind: 'file', path: p };
    const k = kzFindKustomization(files, p);
    if (k) return { kind: 'dir', path: p, kz: k };
    if (files.some((x) => x.path.startsWith(p + '/'))) return { kind: 'nodirkz', path: p };
    return { kind: 'missing', path: p };
  }

  // All objects a kustomization builds from its resources (names only).
  function kzObjects(files, kzPath, depth = 0) {
    const objs = [];
    if (depth > 6) return objs;
    const v = kzLoad(files, kzPath);
    if (!isObj(v)) return objs;
    const dir = hkDir(kzPath);
    for (const e of isArr(v.resources) ? v.resources : []) {
      const r = kzResolve(files, dir, strOf(e));
      if (r.kind === 'file') {
        const f = files.find((x) => x.path === r.path);
        for (const doc of acDocs(textOf(f))) {
          const o = parseYaml(doc.lines.join('\n')).value;
          if (isObj(o) && o.kind) objs.push({ kind: strOf(o.kind), name: strOf(o.metadata && o.metadata.name), v: o, from: r.path });
        }
      } else if (r.kind === 'dir') objs.push(...kzObjects(files, r.kz, depth + 1));
    }
    const gen = (kind, g) => { if (isObj(g) && !objs.some((o) => o.generated && o.kind === kind && o.name === strOf(g.name))) objs.push({ kind, name: strOf(g.name), generated: true }); };
    for (const g of isArr(v.configMapGenerator) ? v.configMapGenerator : []) gen('ConfigMap', g);
    for (const g of isArr(v.secretGenerator) ? v.secretGenerator : []) gen('Secret', g);
    return objs;
  }

  function checkKustomization(file, files, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const { value: v, errors } = parseYaml(textOf(file));
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (errors.length) return null;
    if (!isObj(v)) { add('error', 'YAML syntax', 'A kustomization.yaml must be a mapping of keys.'); return null; }
    add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    const dir = hkDir(F);
    const alone = files.filter((x) => /\.ya?ml$|Kustomization$/.test(x.path)).length <= 1;
    if (v.kind !== undefined && v.kind !== 'Kustomization') add('error', 'Kind is Kustomization', `kind is "${strOf(v.kind)}". It must be Kustomization.`, keyLine(v, 'kind'));
    if (v.apiVersion !== undefined && !/^kustomize\.config\.k8s\.io\/v1(beta1)?$/.test(strOf(v.apiVersion))) add('error', 'apiVersion is right', `apiVersion "${strOf(v.apiVersion)}" should be kustomize.config.k8s.io/v1beta1.`, keyLine(v, 'apiVersion'));
    else if (v.apiVersion === undefined) add('info', 'Has apiVersion and kind', 'Both lines are optional, but writing them is clearer.');
    for (const [k, msg] of Object.entries(KZ_DEPRECATED)) if (v[k] !== undefined) add('warn', 'No deprecated fields', `"${k}" is deprecated. ${msg} Run: kustomize edit fix`, keyLine(v, k));
    const known = new Set(['apiVersion', 'kind', 'metadata', 'resources', 'namespace', 'namePrefix', 'nameSuffix', 'labels', 'images', 'replicas', 'patches', 'configMapGenerator', 'secretGenerator', 'generatorOptions', 'components', 'replacements', 'crds', 'configurations', 'openapi', 'buildMetadata', 'sortOptions', 'helmCharts', 'helmGlobals', 'transformers', 'generators', 'annotations', 'labelsRemove', ...Object.keys(KZ_DEPRECATED), '__line', '__lines']);
    for (const k of Object.keys(v)) if (!known.has(k)) add('error', 'Field name is known', `"${k}" is not a kustomization.yaml field. Check the spelling (it is case-sensitive).`, keyLine(v, k));
    // resources
    const res = isArr(v.resources) ? v.resources : [];
    if (!res.length && !isArr(v.configMapGenerator) && !isArr(v.components) && !isArr(v.helmCharts)) add('error', 'Has resources', 'No "resources:" list, so there is nothing to build.', lineOf(v));
    let missing = 0;
    for (const e of res) {
      const r = kzResolve(files, dir, strOf(e));
      if (r.kind === 'remote') add(/[?&]ref=/.test(strOf(e)) ? 'info' : 'warn', 'Remote resource is pinned', `"${strOf(e)}" is fetched from the internet at build time. ${/[?&]ref=/.test(strOf(e)) ? 'It names a ref, good.' : 'Add ?ref=TAG so a later change cannot alter your deploy.'}`, keyLine(v, 'resources'));
      else if (r.kind === 'missing' && !/\.ya?ml$/.test(strOf(e))) add('info', 'Base folder is checked', `"${strOf(e)}" is a folder that is not among the files checked, so Stanza cannot look inside it. Check it too, or run kubectl kustomize.`, keyLine(v, 'resources'));
      else if (r.kind === 'missing') { if (!alone) { missing++; add('error', 'Resource exists', `"${strOf(e)}" is not among the files checked (looked for ${r.path}). Kustomize stops with "accumulating resources".`, keyLine(v, 'resources')); } }
      else if (r.kind === 'nodirkz') { missing++; add('error', 'Folder has a kustomization.yaml', `"${strOf(e)}" is a folder with no kustomization.yaml, so Kustomize cannot build it.`, keyLine(v, 'resources')); }
    }
    if (alone && res.length) add('info', 'Resource files exist', 'Only this file was checked, so Stanza cannot tell if the files in resources exist. Check them with the Check my file page, or run kubectl kustomize.', keyLine(v, 'resources'));
    else if (res.length && !missing) add('pass', 'Resource files exist', `All ${res.length} entries were found.`, keyLine(v, 'resources'));
    const dup = res.filter((e, i) => res.indexOf(e) !== i);
    if (dup.length) add('error', 'No file listed twice', `"${strOf(dup[0])}" is listed twice. Kustomize stops with "already registered id".`, keyLine(v, 'resources'));
    // namespace
    if (v.namespace !== undefined) {
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(strOf(v.namespace)) || strOf(v.namespace).length > 63) add('error', 'Namespace is valid', `"${strOf(v.namespace)}" is not a valid namespace name.`, keyLine(v, 'namespace'));
      else add('pass', 'Namespace is valid', `Everything goes in "${v.namespace}". Remember to create it first.`, keyLine(v, 'namespace'));
    }
    // images
    for (const im of isArr(v.images) ? v.images : []) {
      if (!isObj(im)) continue;
      if (!im.name) add('error', 'Image has a name', 'An images: entry needs "name:".', lineOf(im));
      if (im.newTag !== undefined) {
        if (typeof im.newTag !== 'string') add('warn', 'Tag is quoted', `newTag is read as the number ${im.newTag}. Write it in quotes, like "1.10".`, keyLine(im, 'newTag'));
        else if (im.newTag === 'latest') add('error', 'Tag is pinned', 'newTag is "latest". Use a fixed version.', keyLine(im, 'newTag'));
        else add('pass', 'Tag is pinned', `${strOf(im.name)} runs tag ${im.newTag}.`, keyLine(im, 'newTag'));
      }
    }
    const objs = kzObjects(files, F);
    const real = objs.filter((o) => !o.generated);
    // replicas
    for (const r of isArr(v.replicas) ? v.replicas : []) {
      if (!isObj(r)) continue;
      if (!Number.isInteger(Number(r.count)) || Number(r.count) < 0) add('error', 'Replica count is a number', `count "${strOf(r.count)}" is not a whole number.`, keyLine(r, 'count'));
      if (real.length && !real.some((o) => ['Deployment', 'StatefulSet'].includes(o.kind) && o.name === strOf(r.name))) add('error', 'Replica target exists', `No Deployment or StatefulSet named "${strOf(r.name)}" is in the resources.`, lineOf(r));
    }
    // patches
    for (const p of isArr(v.patches) ? v.patches : []) {
      if (!isObj(p)) continue;
      if (p.path) {
        const pf = hkJoin(dir, strOf(p.path));
        if (!alone && !files.some((x) => x.path === pf)) add('error', 'Patch file exists', `Patch file "${strOf(p.path)}" is not among the files checked.`, keyLine(p, 'path'));
        else if (!alone) {
          const pv = kzLoad(files, pf);
          if (isObj(pv) && !p.target && real.length && !real.some((o) => o.kind === strOf(pv.kind) && o.name === strOf(pv.metadata && pv.metadata.name))) add('error', 'Patch target exists', `The patch names ${strOf(pv.kind)} "${strOf(pv.metadata && pv.metadata.name)}", which is not in the resources. Use the name written in the base, without any prefix.`, keyLine(p, 'path'));
          else if (isObj(pv)) add('pass', 'Patch file exists', `${strOf(p.path)} patches ${strOf(pv.kind)} ${strOf(pv.metadata && pv.metadata.name)}.`, keyLine(p, 'path'));
        }
      } else if (!p.patch) add('error', 'Patch has content', 'A patches: entry needs "path:" or "patch:".', lineOf(p));
    }
    // generators
    for (const g of isArr(v.configMapGenerator) ? v.configMapGenerator : []) {
      if (!isObj(g)) continue;
      for (const lit of isArr(g.literals) ? g.literals : []) {
        const s = strOf(lit);
        const i = s.indexOf('=');
        const key = i < 0 ? s : s.slice(0, i);
        const val = i < 0 ? '' : s.slice(i + 1);
        if (SECRET_NAME.test(key) && val && !PLACEHOLDER.test(val)) add('error', 'No secrets in a ConfigMap', `"${key}" looks like a secret, and a ConfigMap is not protected. It would also be in Git. Make a Secret another way.`, keyLine(g, 'literals'));
      }
      if (['merge', 'replace'].includes(strOf(g.behavior))) {
        const baseGens = [];
        for (const e of res) { const r = kzResolve(files, dir, strOf(e)); if (r.kind === 'dir') baseGens.push(...kzObjects(files, r.kz).filter((o) => o.generated)); }
        const baseHas = baseGens.some((o) => o.kind === 'ConfigMap' && o.name === strOf(g.name));
        const canTell = res.some((e) => kzResolve(files, dir, strOf(e)).kind === 'dir');
        if (canTell && !baseHas) add('error', 'Generator has something to merge', `behavior: ${g.behavior} needs a configMapGenerator named "${strOf(g.name)}" in the base, and none was found.`, keyLine(g, 'behavior'));
        else if (baseHas) add('pass', 'Generator has something to merge', `"${strOf(g.name)}" exists in the base.`, keyLine(g, 'behavior'));
      }
    }
    for (const g of isArr(v.secretGenerator) ? v.secretGenerator : []) {
      if (!isObj(g)) continue;
      if (isArr(g.literals) && g.literals.length) add('error', 'No secrets in Git', `secretGenerator "${strOf(g.name)}" has literal values. They would be committed to Git. Make the Secret another way.`, keyLine(g, 'literals'));
      else if (isArr(g.files) && g.files.length) add('warn', 'Secret files are not committed', `secretGenerator "${strOf(g.name)}" reads files. Make sure those files are in .gitignore.`, keyLine(g, 'files'));
    }
    if (isObj(v.generatorOptions) && v.generatorOptions.disableNameSuffixHash === true) add('info', 'Name hash is off', 'Without the hash, pods do not restart when a ConfigMap changes. Run kubectl rollout restart yourself.', keyLine(v, 'generatorOptions'));
    for (const l of isArr(v.labels) ? v.labels : []) if (isObj(l) && l.includeSelectors === true) add('info', 'includeSelectors', 'includeSelectors puts the label in selectors. Selectors cannot change on a running app, so set it once and never change it.', lineOf(l));
    return { v, dir, objs };
  }

  function dryKustomize(k, files) {
    const v = k.v;
    const L = [line(`$ kubectl kustomize ${k.dir || '.'}`, 'cmd')];
    const objs = k.objs;
    const ns = v.namespace ? strOf(v.namespace) : '';
    const pre = strOf(v.namePrefix);
    const suf = strOf(v.nameSuffix);
    L.push(line(`# Reads ${isArr(v.resources) ? v.resources.length : 0} resource entr${(isArr(v.resources) ? v.resources.length : 0) === 1 ? 'y' : 'ies'}, then applies the changes below. Nothing is sent to the cluster.`, 'why'));
    for (const o of objs) {
      const nm = (pre || suf) && o.kind !== 'Namespace' ? `${pre}${o.name}${suf}` : o.name;
      L.push(line(`${o.kind}/${nm}${ns && o.kind !== 'Namespace' ? '  namespace: ' + ns : ''}${o.generated ? '  (generated, name gets a hash)' : ''}`, 'out'));
    }
    if (!objs.length) L.push(line('(no objects found among the files checked)', 'skip'));
    for (const im of isArr(v.images) ? v.images : []) if (isObj(im)) L.push(line(`image ${strOf(im.name)}  →  ${im.newName ? strOf(im.newName) : strOf(im.name)}:${strOf(im.newTag || '(unchanged)')}`, 'changed'));
    for (const r of isArr(v.replicas) ? v.replicas : []) if (isObj(r)) L.push(line(`replicas of ${strOf(r.name)}  →  ${strOf(r.count)}`, 'changed'));
    for (const p of isArr(v.patches) ? v.patches : []) if (isObj(p)) L.push(line(`patch ${strOf(p.path || 'inline')} merged in`, 'changed'));
    if (ns) L.push(line(`# Kustomize does not create namespace "${ns}". Create it first, or apply will fail with NotFound.`, 'why'));
    return L;
  }

  function checkKubePatch(file, out) {
    const F = file.path;
    const add = (level, name, detail, ln) => out.push({ file: F, level, name, detail, ...(ln ? { line: ln } : {}) });
    const { value: v, errors } = parseYaml(textOf(file));
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (errors.length) return;
    if (!isObj(v)) { add('error', 'YAML syntax', 'A patch must be a mapping of keys.'); return; }
    add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    if (!v.apiVersion || !v.kind) add('error', 'Names its target', 'A patch needs apiVersion and kind, to say which object it changes.');
    else add('pass', 'Names its target', `Patches ${strOf(v.kind)}.`, keyLine(v, 'kind'));
    if (!(v.metadata && v.metadata.name)) add('error', 'Has a name', 'A patch needs metadata.name, the name of the object in the base. Kustomize stops with "missing metadata.name".');
    const ps = ksPodSpec(v);
    if (ps && isArr(ps.ps.containers)) for (const c of ps.ps.containers) if (isObj(c) && !c.name) add('error', 'Container is named', 'A container in a patch is matched by its name. Without it the patch cannot find the container.', lineOf(c));
  }

  /* ---------------------------------------------------------------- *
   *  Monitoring: Prometheus, alert rules, Alertmanager, Grafana
   * ---------------------------------------------------------------- */

  const MN_SECRET_KEYS = /^(smtp_auth_password|auth_password|password|bearer_token|api_url|webhook_url|routing_key|service_key|token|bot_token|auth_secret|secret|client_secret|basicAuthPassword|secureJsonData)$/;

  function mnKind(p, text) {
    if (/\.json$/i.test(p)) return /"panels"\s*:/.test(text) && /"(title|uid|schemaVersion)"\s*:/.test(text) ? 'grafanajson' : null;
    if (!/\.ya?ml$/.test(p) || /\{\{\s*\.(Values|Release|Chart)/.test(text)) return null;
    if (/^scrape_configs\s*:/m.test(text)) return 'promconfig';
    if (/^groups\s*:/m.test(text) && /^\s*-?\s*(alert|record)\s*:/m.test(text)) return 'promrules';
    if (/^receivers\s*:/m.test(text) && /^route\s*:/m.test(text)) return 'alertmanager';
    if (/^apiVersion:\s*1\s*$/m.test(text) && /^(datasources|providers)\s*:/m.test(text)) return 'grafanaprov';
    return null;
  }

  const MN_DUR = /^(\d+(ms|s|m|h|d|w|y))+$/;
  const MN_HOSTPORT = /^[A-Za-z0-9]([-A-Za-z0-9.]*[A-Za-z0-9])?:\d{1,5}$/;

  function mnBalanced(expr) {
    let d = 0;
    let b = 0;
    let q = null;
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === '`') q = c;
      else if (c === '(') d++;
      else if (c === ')') d--;
      else if (c === '[') b++;
      else if (c === ']') b--;
      if (d < 0 || b < 0) return false;
    }
    return d === 0 && b === 0 && !q;
  }

  function mnYamlHead(file, out, what) {
    const add = (level, name, detail, ln) => out.push({ file: file.path, level, name, detail, ...(ln ? { line: ln } : {}) });
    const { value: v, errors } = parseYaml(textOf(file));
    for (const e of errors) add('error', 'YAML syntax', e.msg, e.line);
    if (errors.length) return { add, v: null };
    if (!isObj(v)) { add('error', 'YAML syntax', `${what} must be a mapping of keys.`); return { add, v: null }; }
    add('pass', 'YAML syntax', 'The file reads as valid YAML.');
    return { add, v };
  }

  function mnSecretScan(node, add, trail) {
    if (!isObj(node)) {
      if (isArr(node)) node.forEach((x) => mnSecretScan(x, add, trail));
      return;
    }
    for (const [k, val] of Object.entries(node)) {
      if (k === '__line' || k === '__lines') continue;
      if (typeof val === 'string' && MN_SECRET_KEYS.test(k) && !PLACEHOLDER.test(val) && val.length > 0) add('error', 'No secret written in the file', `"${k}" holds a value. Anyone who can read the file can use it. Use the _file form (like ${k}_file: /path) so the secret is read from a file kept out of Git.`, keyLine(node, k));
      else if (isObj(val) || isArr(val)) mnSecretScan(val, add, trail.concat(k));
    }
  }

  function checkPromConfig(file, files, out) {
    const { add, v } = mnYamlHead(file, out, 'prometheus.yml');
    if (!v) return null;
    const known = new Set(['global', 'alerting', 'rule_files', 'scrape_configs', 'remote_write', 'remote_read', 'storage', 'tracing', 'scrape_config_files', 'otlp', 'runtime', '__line', '__lines']);
    for (const k of Object.keys(v)) if (!known.has(k)) add('error', 'Field name is known', `"${k}" is not a prometheus.yml field. Prometheus refuses unknown keys. Check the spelling.`, keyLine(v, k));
    const g = isObj(v.global) ? v.global : {};
    for (const k of ['scrape_interval', 'evaluation_interval', 'scrape_timeout']) {
      if (g[k] !== undefined && !MN_DUR.test(strOf(g[k]))) add('error', 'Times are written right', `${k} "${strOf(g[k])}" is not a time. Write it like 15s or 1m.`, keyLine(g, k));
    }
    if (g.scrape_interval !== undefined && MN_DUR.test(strOf(g.scrape_interval))) {
      const m = /^(\d+)(ms|s|m|h)$/.exec(strOf(g.scrape_interval));
      const secs = m ? Number(m[1]) * { ms: 0.001, s: 1, m: 60, h: 3600 }[m[2]] : 15;
      if (secs < 5) add('warn', 'Collect interval is sensible', `Collecting every ${g.scrape_interval} uses a lot of disk and CPU. 15s to 1m is usual.`, keyLine(g, 'scrape_interval'));
      else if (secs > 120) add('warn', 'Collect interval is sensible', `Collecting every ${g.scrape_interval} is slower than 2 minutes. Prometheus then treats a target as stale and graphs get gaps.`, keyLine(g, 'scrape_interval'));
      else add('pass', 'Collect interval is sensible', `Collects every ${g.scrape_interval}.`, keyLine(g, 'scrape_interval'));
    }
    // scrape jobs
    const jobs = isArr(v.scrape_configs) ? v.scrape_configs : [];
    if (!jobs.length) add('error', 'Has scrape_configs', 'There are no jobs, so Prometheus would collect nothing.', lineOf(v));
    const names = new Set();
    let targets = 0;
    for (const j of jobs) {
      if (!isObj(j)) continue;
      const jn = strOf(j.job_name);
      if (!jn) { add('error', 'Job has a name', 'A job needs "job_name:".', lineOf(j)); continue; }
      if (names.has(jn)) add('error', 'Job names are unique', `Two jobs are called "${jn}". Prometheus stops with "found multiple scrape configs with job name".`, keyLine(j, 'job_name'));
      names.add(jn);
      const hasSd = Object.keys(j).some((k) => /_sd_configs$/.test(k) || k === 'static_configs' || k === 'file_sd_configs');
      if (!hasSd) add('warn', 'Job has targets', `Job "${jn}" has no static_configs or service discovery, so it collects from nothing.`, keyLine(j, 'job_name'));
      for (const sc of isArr(j.static_configs) ? j.static_configs : []) {
        for (const t of isArr(sc && sc.targets) ? sc.targets : []) {
          targets++;
          const s = strOf(t);
          if (/^https?:\/\//.test(s)) add('error', 'Targets are host:port', `"${s}" has a scheme. Write only host:port, and set scheme: on the job if you need https.`, keyLine(sc, 'targets'));
          else if (/\//.test(s)) add('error', 'Targets are host:port', `"${s}" has a path. Write only host:port, and set metrics_path: on the job.`, keyLine(sc, 'targets'));
          else if (!MN_HOSTPORT.test(s)) add('warn', 'Targets are host:port', `"${s}" is not host:port. A target without a port uses 80 (http) or 443 (https), which is rarely what you want.`, keyLine(sc, 'targets'));
        }
      }
      if (j.metrics_path !== undefined && !/^\//.test(strOf(j.metrics_path))) add('error', 'Metrics path starts with /', `metrics_path "${strOf(j.metrics_path)}" must start with /.`, keyLine(j, 'metrics_path'));
      for (const rc of isArr(j.relabel_configs) ? j.relabel_configs : []) {
        if (isObj(rc) && rc.action === 'replace' && !rc.target_label) add('error', 'Relabel rule is complete', 'A "replace" rule needs "target_label:".', lineOf(rc));
      }
    }
    if (jobs.length && names.size === jobs.length) add('pass', 'Job names are unique', `${jobs.length} job${jobs.length === 1 ? '' : 's'}, each with its own name.`, keyLine(v, 'scrape_configs'));
    if (targets) add('pass', 'Targets are host:port', `${targets} fixed target${targets === 1 ? '' : 's'} checked.`, keyLine(v, 'scrape_configs'));
    // alerting
    const am = v.alerting && v.alerting.alertmanagers;
    if (v.rule_files && !am) add('warn', 'Alerts have somewhere to go', 'Rules are loaded but no Alertmanager is set. Alerts fire in Prometheus but nobody is told.', keyLine(v, 'rule_files'));
    else if (v.rule_files && am) add('pass', 'Alerts have somewhere to go', 'Rules are sent to an Alertmanager.', keyLine(v, 'alerting'));
    if (!v.rule_files) add('info', 'Has alert rules', 'No rule_files. That is fine for graphs only. Add rules to be told when something breaks.', lineOf(v));
    for (const t of isArr(am) ? am : []) for (const sc of isArr(t && t.static_configs) ? t.static_configs : []) for (const x of isArr(sc && sc.targets) ? sc.targets : []) if (!MN_HOSTPORT.test(strOf(x))) add('error', 'Alertmanager address is host:port', `"${strOf(x)}" is not host:port, like alertmanager:9093.`, keyLine(sc, 'targets'));
    mnSecretScan(v, add, []);
    return { v, jobs, names };
  }

  function dryPromConfig(c) {
    const L = [line('$ promtool check config prometheus.yml', 'cmd')];
    const g = isObj(c.v.global) ? c.v.global : {};
    L.push(line(`# Would collect every ${strOf(g.scrape_interval) || '1m (the default)'} and check rules every ${strOf(g.evaluation_interval) || '1m (the default)'}.`, 'why'));
    for (const j of c.jobs) {
      if (!isObj(j)) continue;
      const t = [];
      for (const sc of isArr(j.static_configs) ? j.static_configs : []) for (const x of isArr(sc && sc.targets) ? sc.targets : []) t.push(strOf(x));
      const sd = Object.keys(j).filter((k) => /_sd_configs$/.test(k)).map((k) => k.replace('_sd_configs', ''));
      L.push(line(`job "${strOf(j.job_name)}": ${t.length ? t.map((x) => `http://${x}${strOf(j.metrics_path) || '/metrics'}`).join(', ') : sd.length ? `finds targets by itself (${sd.join(', ')} discovery)` : '(no targets)'}`, 'out'));
    }
    L.push(line('SUCCESS: the file loads. (Stanza cannot know if the targets are really up.)', 'ok'));
    return L;
  }

  function checkPromRules(file, out) {
    const { add, v } = mnYamlHead(file, out, 'A rules file');
    if (!v) return null;
    const groups = isArr(v.groups) ? v.groups : [];
    if (!groups.length) { add('error', 'Has groups', 'A rules file needs a "groups:" list.', lineOf(v)); return null; }
    for (const k of Object.keys(v)) if (!['groups', '__line', '__lines'].includes(k)) add('error', 'Field name is known', `"${k}" is not allowed at the top of a rules file. Only "groups:" is.`, keyLine(v, k));
    const seen = new Set();
    const list = [];
    for (const g of groups) {
      if (!isObj(g)) continue;
      if (!g.name) add('error', 'Group has a name', 'A group needs "name:".', lineOf(g));
      else if (seen.has(strOf(g.name))) add('error', 'Group names are unique', `Two groups are called "${strOf(g.name)}" in this file.`, keyLine(g, 'name'));
      seen.add(strOf(g.name));
      for (const r of isArr(g.rules) ? g.rules : []) {
        if (!isObj(r)) continue;
        const nm = strOf(r.alert || r.record);
        list.push({ g: strOf(g.name), r, nm });
        if (!r.alert && !r.record) { add('error', 'Rule has a name', 'A rule needs "alert:" or "record:".', lineOf(r)); continue; }
        if (r.alert && r.record) add('error', 'Rule is one kind', `"${nm}" has both alert and record.`, lineOf(r));
        if (!r.expr) { add('error', 'Rule has expr', `"${nm}" has no "expr:", the question to ask.`, lineOf(r)); continue; }
        const ex = strOf(r.expr);
        if (!mnBalanced(ex)) add('error', 'Expression brackets match', `"${nm}": the brackets or quotes in expr are not balanced, so promtool says "parse error".`, keyLine(r, 'expr'));
        if (/\brate\(\s*[A-Za-z_:][\w:]*(\{[^}]*\})?\s*\)/.test(ex)) add('error', 'rate() has a time range', `"${nm}": rate() needs a range like [5m]. Write rate(metric[5m]).`, keyLine(r, 'expr'));
        if (/\bhistogram_quantile\(/.test(ex) && !/\ble\b/.test(ex) && !/_bucket/.test(ex)) add('warn', 'Quantile uses buckets', `"${nm}": histogram_quantile needs a _bucket metric, and "le" kept in the sum by (...).`, keyLine(r, 'expr'));
        if (r.alert) {
          if (r.for === undefined) add('warn', 'Alert waits before firing', `"${nm}" has no "for:", so one bad moment fires it. Add for: 5m or similar.`, keyLine(r, 'alert'));
          else if (!MN_DUR.test(strOf(r.for))) add('error', 'Times are written right', `"${nm}": for "${strOf(r.for)}" is not a time. Write 5m or 1h.`, keyLine(r, 'for'));
          const lab = isObj(r.labels) ? r.labels : {};
          if (!lab.severity) add('warn', 'Alert has a severity', `"${nm}" has no severity label, so Alertmanager cannot treat urgent and minor alerts differently.`, keyLine(r, 'alert'));
          else if (!/^(critical|warning|info|page|ticket)$/.test(strOf(lab.severity))) add('info', 'Severity is a common word', `"${nm}": severity "${strOf(lab.severity)}". critical, warning and info are the usual ones, and routes match on them.`, keyLine(lab, 'severity'));
          const an = isObj(r.annotations) ? r.annotations : {};
          if (!an.summary && !an.description) add('warn', 'Alert explains itself', `"${nm}" has no summary or description, so the message will only show its name.`, keyLine(r, 'alert'));
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nm)) add('error', 'Alert name is valid', `"${nm}" has characters Prometheus does not allow. Use letters, digits and _.`, keyLine(r, 'alert'));
        }
      }
    }
    const alerts = list.filter((x) => x.r.alert);
    const dupAl = alerts.map((x) => x.nm).filter((n, i, a) => a.indexOf(n) !== i);
    if (dupAl.length) add('warn', 'Alert names are distinct', `"${dupAl[0]}" is used more than once. That is allowed, but their messages will look the same.`, lineOf(v));
    if (alerts.length) add('pass', 'Rules are complete', `${alerts.length} alert rule${alerts.length === 1 ? '' : 's'} read.`, keyLine(v, 'groups'));
    return { v, list };
  }

  function dryPromRules(r) {
    const L = [line('$ promtool check rules rules/alerts.yml', 'cmd')];
    for (const x of r.list) {
      if (x.r.alert) L.push(line(`alert ${x.nm}: fires when  ${strOf(x.r.expr).replace(/\s+/g, ' ').slice(0, 90)}  stays true for ${strOf(x.r.for) || '0s'}  [${strOf(x.r.labels && x.r.labels.severity) || 'no severity'}]`, 'out'));
      else L.push(line(`record ${x.nm}: stores the result of the expression as a new metric`, 'out'));
    }
    L.push(line(`SUCCESS: ${r.list.length} rules found. (Stanza reads the structure. promtool also checks the metric names and functions.)`, 'ok'));
    return L;
  }

  function checkAlertmanager(file, out) {
    const { add, v } = mnYamlHead(file, out, 'alertmanager.yml');
    if (!v) return null;
    const known = new Set(['global', 'route', 'receivers', 'inhibit_rules', 'time_intervals', 'mute_time_intervals', 'templates', '__line', '__lines']);
    for (const k of Object.keys(v)) if (!known.has(k)) add('error', 'Field name is known', `"${k}" is not an alertmanager.yml field. Check the spelling.`, keyLine(v, k));
    const recv = isArr(v.receivers) ? v.receivers : [];
    const names = new Set(recv.filter(isObj).map((r) => strOf(r.name)));
    if (!recv.length) add('error', 'Has receivers', 'No "receivers:", so there is nobody to tell.', lineOf(v));
    if (names.size !== recv.length) add('error', 'Receiver names are unique', 'Two receivers have the same name.', keyLine(v, 'receivers'));
    if (!isObj(v.route)) add('error', 'Has a route', 'A "route:" with a default receiver is required.', lineOf(v));
    else {
      const walk = (r, top) => {
        if (!isObj(r)) return;
        if (top && !r.receiver) add('error', 'Route has a receiver', 'The top route needs "receiver:".', lineOf(r));
        if (r.receiver && !names.has(strOf(r.receiver))) add('error', 'Receiver exists', `The route sends to "${strOf(r.receiver)}", but no receiver has that name. Alertmanager refuses to start.`, keyLine(r, 'receiver'));
        for (const k of ['group_wait', 'group_interval', 'repeat_interval']) if (r[k] !== undefined && !MN_DUR.test(strOf(r[k]))) add('error', 'Times are written right', `${k} "${strOf(r[k])}" is not a time. Write 30s, 5m or 4h.`, keyLine(r, k));
        for (const c of isArr(r.routes) ? r.routes : []) walk(c, false);
      };
      walk(v.route, true);
      if (!v.route.group_by) add('warn', 'Alerts are bundled', 'No group_by, so every alert is its own message. Add group_by: [alertname, job] to bundle them.', keyLine(v, 'route'));
      else add('pass', 'Alerts are bundled', 'group_by is set, so related alerts arrive in one message.', keyLine(v.route, 'group_by'));
      const ri = v.route.repeat_interval;
      if (ri !== undefined && /^(\d+)(s|m)$/.test(strOf(ri)) && (/^(\d+)s$/.test(strOf(ri)) || Number(/^(\d+)/.exec(strOf(ri))[1]) < 30)) add('warn', 'Reminders are not too frequent', `Repeating every ${strOf(ri)} will flood people. 1h to 12h is usual.`, keyLine(v.route, 'repeat_interval'));
    }
    mnSecretScan({ global: v.global, receivers: v.receivers }, add, []);
    if (JSON.stringify(v).includes('hooks.slack.com') && !/api_url_file/.test(textOf(file))) add('error', 'No secret written in the file', 'A Slack webhook address is written in the file. It works like a password. Use api_url_file: instead.');
    if (isObj(v.global) && v.global.smtp_smarthost && !v.global.smtp_require_tls && v.global.smtp_require_tls !== undefined) add('warn', 'Mail uses TLS', 'smtp_require_tls is false, so mail may travel unencrypted.', keyLine(v.global, 'smtp_require_tls'));
    for (const ir of isArr(v.inhibit_rules) ? v.inhibit_rules : []) if (isObj(ir) && !isArr(ir.equal)) add('warn', 'Inhibit rule has equal', 'Without "equal:", ANY critical alert hides ALL warnings, even unrelated ones.', lineOf(ir));
    return { v, recv };
  }

  function dryAlertmanager(a) {
    const L = [line('$ amtool check-config alertmanager.yml', 'cmd')];
    const r = a.v.route || {};
    L.push(line(`# Default receiver: ${strOf(r.receiver)}. Alerts are bundled by [${isArr(r.group_by) ? r.group_by.map(strOf).join(', ') : 'nothing'}].`, 'why'));
    for (const x of a.recv) {
      if (!isObj(x)) continue;
      const kinds = Object.keys(x).filter((k) => /_configs$/.test(k)).map((k) => k.replace('_configs', ''));
      L.push(line(`receiver ${strOf(x.name)}: ${kinds.join(', ') || 'no channel set (messages go nowhere)'}`, 'out'));
    }
    L.push(line(`Waits ${strOf(r.group_wait) || '30s'} for the first message, then reminds every ${strOf(r.repeat_interval) || '4h'}.`, 'out'));
    L.push(line('SUCCESS: the file loads. (Stanza cannot test that a message really arrives.)', 'ok'));
    return L;
  }

  function checkGrafanaProv(file, out) {
    const { add, v } = mnYamlHead(file, out, 'A Grafana provisioning file');
    if (!v) return;
    if (v.apiVersion !== 1) add('error', 'apiVersion is 1', 'Provisioning files must start with apiVersion: 1.', keyLine(v, 'apiVersion'));
    for (const d of isArr(v.datasources) ? v.datasources : []) {
      if (!isObj(d)) continue;
      if (!d.name) add('error', 'Data source has a name', 'A data source needs "name:".', lineOf(d));
      if (!d.type) add('error', 'Data source has a type', 'A data source needs "type:", such as prometheus.', lineOf(d));
      if (!d.url) add('error', 'Data source has a url', 'A data source needs "url:".', lineOf(d));
      else if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(strOf(d.url))) add('warn', 'URL works from Grafana', 'localhost means the Grafana container itself. In Docker use the service name, like http://prometheus:9090.', keyLine(d, 'url'));
      else add('pass', 'Data source has a url', `Reads from ${strOf(d.url)}.`, keyLine(d, 'url'));
      if (d.access === 'direct') add('warn', 'Grafana, not the browser, connects', 'access: direct makes every viewer’s browser contact the data source. Use access: proxy.', keyLine(d, 'access'));
      if (d.basicAuthPassword || (isObj(d.secureJsonData) && Object.keys(d.secureJsonData).some((k) => !PLACEHOLDER.test(strOf(d.secureJsonData[k]))))) add('error', 'No secret written in the file', 'A password or token is written in this file. Use an environment variable like $__env{PROM_PASSWORD}.', lineOf(d));
      if (d.editable === true) add('info', 'File is the truth', 'editable: true lets people change this in the web page, and the change is lost or fights with the file. editable: false is safer.', keyLine(d, 'editable'));
    }
    for (const p of isArr(v.providers) ? v.providers : []) {
      if (!isObj(p)) continue;
      if (!isObj(p.options) || !p.options.path) add('error', 'Provider has a path', 'A dashboard provider needs options: path:, where the JSON files are.', lineOf(p));
      else add('pass', 'Provider has a path', `Loads dashboards from ${strOf(p.options.path)}.`, keyLine(p.options, 'path'));
    }
  }

  function checkGrafanaJson(file, out) {
    const add = (level, name, detail, ln) => out.push({ file: file.path, level, name, detail, ...(ln ? { line: ln } : {}) });
    let d;
    try { d = JSON.parse(textOf(file)); } catch (e) { add('error', 'JSON syntax', `Not valid JSON: ${e.message}`); return; }
    if (!isObj(d)) { add('error', 'JSON syntax', 'A dashboard is one JSON object.'); return; }
    add('pass', 'JSON syntax', 'The file reads as valid JSON.');
    if (!d.title) add('error', 'Dashboard has a title', 'A dashboard needs "title".');
    if (!d.uid) add('warn', 'Dashboard has a uid', 'Without a "uid", links to this dashboard change each time it is loaded.');
    if (d.id !== undefined && d.id !== null) add('warn', 'No database id', 'The "id" field belongs to one Grafana’s database. Set it to null in files you share.');
    const panels = isArr(d.panels) ? d.panels : [];
    if (!panels.length) add('warn', 'Has panels', 'There are no panels, so the dashboard is empty.');
    const ids = new Set();
    for (const p of panels) {
      if (!isObj(p)) continue;
      if (ids.has(p.id)) add('error', 'Panel ids are unique', `Two panels have id ${p.id}.`);
      ids.add(p.id);
      if (!p.type) add('error', 'Panel has a type', `Panel "${strOf(p.title)}" has no "type".`);
      if (!isObj(p.gridPos)) add('warn', 'Panel has a position', `Panel "${strOf(p.title)}" has no gridPos, so Grafana places it by guess.`);
      else if (p.gridPos.w > 24) add('error', 'Panel fits the grid', `Panel "${strOf(p.title)}" is ${p.gridPos.w} wide. The grid is 24 wide.`);
      for (const t of isArr(p.targets) ? p.targets : []) if (isObj(t) && typeof t.expr === 'string' && !mnBalanced(t.expr)) add('error', 'Query brackets match', `Panel "${strOf(p.title)}": the brackets in a query are not balanced.`);
      if (isObj(p.datasource) && typeof p.datasource.uid === 'string' && /^[A-Za-z0-9]{8,14}$/.test(p.datasource.uid) && !/^\$/.test(p.datasource.uid) && !/prometheus/i.test(p.datasource.uid)) add('info', 'Data source is portable', `Panel "${strOf(p.title)}" points at a data source id (${p.datasource.uid}) that exists only in one Grafana. Use a variable like \${DS_PROMETHEUS}.`);
    }
    if (panels.length && ids.size === panels.length) add('pass', 'Panels are complete', `${panels.length} panel${panels.length === 1 ? '' : 's'} read.`);
  }

  /* ---------------------------------------------------------------- *
   *  Entry point
   * ---------------------------------------------------------------- */

  function test(files) {
    const checks = [];
    const runs = [];
    const skipped = [];
    const inv = inventoryOf(files);
    let tf = null;
    let tfDone = false;
    let ksAll = null;

    const roleTasks = (name) => {
      const f = files.find((x) => new RegExp(`roles/${name}/tasks/main\\.ya?ml$`).test(x.path));
      if (!f) return null;
      const v = parseYaml(textOf(f)).value;
      return isArr(v) ? v : null;
    };

    for (const f of files) {
      const p = f.path;
      const b = base(p);
      try {
        if (b === 'inventory.ini') {
          checkInventory(f, checks);
          if (inv) runs.push({ title: 'What Ansible sees in this inventory', note: 'Simulated: shows how Ansible would group your machines.', lines: dryInventory(f, inv) });
        } else if (b === 'ansible.cfg') checkAnsibleCfg(f, checks);
        else if (/\.tf$/.test(p)) {
          if (!tfDone) {
            tfDone = true;
            tf = checkTerraform(files, checks);
            if (tf) runs.push({ title: 'What Terraform would do', note: 'Simulated: Stanza reads your .tf files and shows init, validate and plan. It never contacts AWS.', lines: dryTerraform(tf, files) });
          }
        } else if (b === 'terraform.tfvars') checkTfvars(f, checks);
        else if (b === '.gitignore') checkGitignore(f, files, checks);
        else if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(p)) {
          const w = checkWorkflow(f, files, checks);
          if (w) runs.push({ title: 'What GitHub would do', note: 'Simulated: Stanza walks through your triggers and jobs the way GitHub would. Your own commands are not run.', lines: dryWorkflow(w) });
        } else if (/(^|\/)\.github\/dependabot\.ya?ml$/.test(p)) {
          const d = checkDependabot(f, checks);
          if (d) runs.push({ title: 'What Dependabot would do', note: 'Simulated: describes what Dependabot would watch.', lines: dryDependabot(d) });
        } else if (b === 'Chart.yaml') {
          const c = checkHelmChartFile(f, files, checks);
          if (c) runs.push({ title: `What Helm would do: chart ${strOf(c.v.name)}`.trim(), note: 'Simulated: shows which templates Helm would turn into objects with the default values. Nothing contacts a cluster.', lines: dryHelmChart(c, files) });
        } else if (isHelmTemplatePath(p)) {
          checkHelmTemplate(f, files, checks);
        } else if (isHelmValuesPath(p) && !ksIsManifest(textOf(f))) {
          checkHelmValues(f, files, checks);
        } else if (isKustomizationPath(p)) {
          const k = checkKustomization(f, files, checks);
          if (k) runs.push({ title: `What Kustomize would build: ${k.dir || '.'}`, note: 'Simulated: lists what kubectl kustomize would print. Nothing contacts a cluster.', lines: dryKustomize(k, files) });
        } else if (mnKind(p, textOf(f))) {
          const mk = mnKind(p, textOf(f));
          if (mk === 'promconfig') {
            const c = checkPromConfig(f, files, checks);
            if (c) runs.push({ title: 'What Prometheus would do', note: 'Simulated: shows what promtool check config and Prometheus would load. Nothing is contacted.', lines: dryPromConfig(c) });
          } else if (mk === 'promrules') {
            const r = checkPromRules(f, checks);
            if (r) runs.push({ title: 'What the rules would do', note: 'Simulated: lists each rule the way promtool would read it.', lines: dryPromRules(r) });
          } else if (mk === 'alertmanager') {
            const a = checkAlertmanager(f, checks);
            if (a) runs.push({ title: 'What Alertmanager would do', note: 'Simulated: shows who would be told. No message is sent.', lines: dryAlertmanager(a) });
          } else if (mk === 'grafanaprov') checkGrafanaProv(f, checks);
          else checkGrafanaJson(f, checks);
        } else if (isPatchPath(p) && /^kind:\s*\S/m.test(textOf(f))) {
          checkKubePatch(f, checks);
        } else if (/\.ya?ml$/.test(p) && /^apiVersion:\s*argoproj\.io\//m.test(textOf(f))) {
          for (const r of checkArgo(f, checks)) runs.push({ title: `What Argo CD would do: ${r.kind} ${strOf(r.v.metadata && r.v.metadata.name)}`.trim(), note: 'Simulated: describes what Argo CD would do with this file. Nothing contacts a cluster.', lines: dryArgo(r) });
        } else if (/\.ya?ml$/.test(p) && ksIsManifest(textOf(f))) {
          if (!ksAll) ksAll = ksCollect(files);
          for (const r of checkKube(f, ksAll, checks)) runs.push({ title: `What Kubernetes would do: ${r.kind} ${r.name}`.trim(), note: 'Simulated: describes what the cluster would do with this file. Nothing contacts a cluster.', lines: dryKube(r, ksAll) });
        } else if (b === 'Jenkinsfile') {
          const info = checkJenkinsfile(f, checks);
          if (info && info.pipe) runs.push({ title: 'What Jenkins would do', note: 'Simulated: Stanza walks through your stages the way Jenkins would. Your own commands are not run.', lines: dryJenkins(info) });
        } else if (/\.groovy$/.test(p)) checkGroovyLib(f, checks);
        else if (b === 'plugins.txt') checkPlugins(f, checks);
        else if (b === 'Dockerfile') {
          const d = checkDockerfile(f, files, checks);
          if (d) runs.push({ title: 'What Docker would do', note: 'Simulated: walks through the build the way Docker would. Nothing is built or run.', lines: dryDockerfile(d) });
        } else if (b === '.dockerignore') checkDockerignore(f, files, checks);
        else if (b === 'nginx.conf') checkNginx(f, checks);
        else if (b === 'docker-compose.yml' || /docker-compose\..*\.ya?ml$/.test(b) || /^compose(\..*)?\.ya?ml$/.test(b)) {
          const c = checkCompose(f, files, checks);
          if (c) runs.push({ title: 'What Docker Compose would do', note: 'Simulated: shows what "docker compose up -d" would create.', lines: dryCompose(f, c) });
        } else if (b === 'jenkins.yaml') {
          const v = checkCasc(f, files, checks);
          if (v) runs.push({ title: 'What Jenkins would configure', note: 'Simulated: lists what the Configuration as Code file sets up when Jenkins starts.', lines: dryCasc(v) });
        } else if (b === '.env.example') checkEnvExample(f, checks);
        else if (/\.sh$/.test(p)) {
          if (b === 'adhoc-command.sh') {
            const info = checkAdhoc(f, checks);
            if (info) runs.push({ title: 'What this ad-hoc command would do', note: 'Simulated: shows the kind of output Ansible prints for each machine.', lines: dryAdhoc(info, inv) });
          } else {
            checkShell(f, checks);
            runs.push({ title: 'What this script would do', note: 'Simulated: lists the commands in order. Nothing is run.', lines: dryShell(f) });
          }
        } else if (/\.ya?ml$/.test(p)) {
          const r = checkAnsibleYaml(f, files, checks);
          if (r && r.kind === 'plays' && r.info) {
            for (const play of r.info.plays) if (play.hosts) runs.push({ title: `What Ansible would do: ${play.name || play.hosts}`, note: 'Simulated "check mode": shows what each task would report. Nothing is changed.', lines: dryAnsiblePlay(play, files, inv, roleTasks) });
          } else if (r && r.kind === 'tasks' && r.info && r.info.taskFile) {
            skipped.push(p + ' (the role runs when a play uses it)');
          }
        } else if (/\.(md|j2|txt)$/.test(p)) skipped.push(p);
      } catch (e) {
        checks.push({ file: p, level: 'warn', name: 'Could not check', detail: 'The checker hit a problem reading this file: ' + e.message });
      }
    }
    const counts = { pass: 0, warn: 0, error: 0, info: 0 };
    for (const c of checks) counts[c.level]++;
    return { checks, runs, counts, skipped };
  }

  return { test, parseYaml };
})();

if (typeof module !== 'undefined') module.exports = { Tester };
