// Writes every file Stanza can generate (default answers + each option flipped
// once) into a folder, sorted by kind, so real linters can read them.
//   node tests/dump_outputs.js /tmp/out
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { SUITES } = require(path.join(ROOT, 'tools.js'));
const out = process.argv[2] || path.join(ROOT, 'out');
const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKlWEwgSh9vUk2F8Wa7hdRlPA x@y';
let n = 0;
for (const s of SUITES) for (const t of s.tools) {
  if (!t.build) continue;
  const base = {};
  for (const g of t.groups) for (const f of g.fields) base[f.id] = f.default;
  if (t.id === 'agent') base.pubKey = key;
  const vs = [base];
  for (const g of t.groups) for (const f of g.fields) {
    if (f.type === 'check') vs.push({ ...base, [f.id]: !base[f.id] });
    if (f.type === 'select') for (const o of f.options) vs.push({ ...base, [f.id]: Array.isArray(o) ? o[0] : (o.value ?? o) });
  }
  vs.forEach((v, i) => {
    if (Object.keys(t.validate(v)).length) return;
    for (const f of t.build(v)) {
      const dir = path.join(out, s.id, `${t.id}-${i}`);
      const file = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.lines.map((l) => l.t).join('\n') + '\n');
      n++;
    }
  });
}

// A complete Kustomize project (base + all three overlays), so kustomize can build it.
const km = SUITES.find((x) => x.id === 'kustomize');
if (km) {
  const get = (id) => km.tools.find((t) => t.id === id);
  const def = (t) => Object.fromEntries(t.groups.flatMap((g) => g.fields.map((f) => [f.id, f.default])));
  const write = (f) => {
    const file = path.join(out, 'kustomize-project', f.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, f.lines.map((l) => l.t).join('\n') + '\n');
    n++;
  };
  get('base').build(def(get('base'))).forEach(write);
  for (const env of ['dev', 'staging', 'prod']) get('overlay').build({ ...def(get('overlay')), env, namespace: env }).forEach(write);
}
console.log(`wrote ${n} files to ${out}`);
