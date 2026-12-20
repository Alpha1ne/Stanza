'use strict';

/*
  kustomize.js — Kustomize generators.

    Base (Deployment, Service, kustomization.yaml)
    Overlay (one environment on top of the base)

  Kustomize needs no templates. You write plain Kubernetes YAML once (the
  base) and describe the changes per environment (overlays).

  Rules:
    - Every typed value is checked before it reaches the file.
    - Images carry a version tag, never "latest".
    - Pods run as a normal user, with no extra powers.
    - No secret is written. configMapGenerator refuses names that look like secrets.
*/

const KM_NAME_RE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;
const KM_REPO_RE = /^([a-z0-9.-]+(:\d+)?\/)?[a-z0-9][a-z0-9._\/-]{0,100}$/;
const KM_TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const KM_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,100}$/;
const KM_CPU_RE = /^(\d+m|\d+(\.\d+)?)$/;
const KM_MEM_RE = /^\d+(Ki|Mi|Gi)$/;
const KM_KEY_RE = /^[A-Za-z0-9._-]{1,100}$/;
const KM_SECRETISH = /(PASS|SECRET|TOKEN|KEY|CREDENTIAL|PRIVATE)/i;

const kmInt = (s, lo, hi) => /^\d{1,5}$/.test(String(s).trim()) && Number(s) >= lo && Number(s) <= hi;
const kmQty = (q) => {
  const m = /^(\d+(?:\.\d+)?)(m|Ki|Mi|Gi)?$/.exec(q);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return { m: n, Ki: n * 1024, Mi: n * 1048576, Gi: n * 1073741824 }[m[2]] || n * 1000;
};
const kmJson = (s) => JSON.stringify(String(s));

function kmFile() {
  const lines = [];
  const add = (t, n = null) => lines.push({ t, n });
  return { lines, add };
}

function kmEntries(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const i = l.indexOf('=');
    out.push(i < 0 ? { key: l, val: null, raw: l } : { key: l.slice(0, i).trim(), val: l.slice(i + 1), raw: l });
  }
  return out;
}

function kmEntryCheck(text, required) {
  const ent = kmEntries(text);
  if (!ent.length) return required ? 'Write at least one setting, like APP_ENV=production.' : null;
  const seen = new Set();
  for (const x of ent) {
    if (x.val === null) return `"${x.raw}" needs an = sign: NAME=value.`;
    if (!KM_KEY_RE.test(x.key)) return `"${x.key}" is not a valid name. Use letters, digits and . _ - only.`;
    if (KM_SECRETISH.test(x.key)) return `"${x.key}" looks like a password or key. Do not put it here: these values end up in Git and in a ConfigMap, which is not protected.`;
    if (/[\r\n"]/.test(x.val)) return `The value of ${x.key} cannot contain quotes.`;
    if (seen.has(x.key)) return `"${x.key}" appears twice.`;
    seen.add(x.key);
  }
  return null;
}

const KM_WHERE =
  'Run these in a terminal where kubectl can reach your cluster: a Linux VM (VM console or SSH) with kubectl installed (it has Kustomize built in) and a cluster such as minikube, kind or k3s. Check the connection first with: kubectl get nodes. Write the files in Notepad on your PC and copy the whole folder to the VM with SCP, for example: scp -r k8s user@vm-address:~/.';

const KM_FLAGS = [
  { flag: 'kubectl kustomize DIR', meaning: 'Build the folder and print the final YAML. Nothing is sent to the cluster.' },
  { flag: 'kubectl apply -k DIR', meaning: 'Build the folder, then apply the result. -k means "this folder is a Kustomize folder".' },
  { flag: 'kubectl diff -k DIR', meaning: 'Show what would change in the cluster, without changing it.' },
  { flag: 'kubectl delete -k DIR', meaning: 'Delete everything the folder builds.' },
  { flag: 'kubectl get -n NAME', meaning: 'Look in this namespace.' },
];

const kmResFields = (d) => [
  { id: 'cpuReq', type: 'text', label: 'CPU to reserve', hint: 'For example 100m (a tenth of a core) or 1.', default: d[0] },
  { id: 'cpuLim', type: 'text', label: 'CPU limit', hint: 'The most CPU it may use. Not less than the reserve.', default: d[1] },
  { id: 'memReq', type: 'text', label: 'Memory to reserve', hint: 'For example 128Mi or 1Gi.', default: d[2] },
  { id: 'memLim', type: 'text', label: 'Memory limit', hint: 'The most memory it may use. Not less than the reserve.', default: d[3] },
];

function kmResCheck(v, e) {
  if (!KM_CPU_RE.test(v.cpuReq.trim())) e.cpuReq = 'Write it like 100m or 0.5 or 1.';
  if (!KM_CPU_RE.test(v.cpuLim.trim())) e.cpuLim = 'Write it like 500m or 1.';
  if (!KM_MEM_RE.test(v.memReq.trim())) e.memReq = 'Write it like 128Mi or 1Gi.';
  if (!KM_MEM_RE.test(v.memLim.trim())) e.memLim = 'Write it like 256Mi or 1Gi.';
  if (!e.cpuReq && !e.cpuLim && kmQty(v.cpuLim.trim()) < kmQty(v.cpuReq.trim())) e.cpuLim = 'The limit cannot be lower than the amount reserved.';
  if (!e.memReq && !e.memLim && kmQty(v.memLim.trim()) < kmQty(v.memReq.trim())) e.memLim = 'The limit cannot be lower than the amount reserved.';
}

/* =====================================================================
   1. Base
   ===================================================================== */

const kmBase = {
  id: 'base',
  label: 'Base',
  ready: true,
  title: 'Kustomize base',
  intro: 'The base is your app written once, as plain Kubernetes YAML, plus a kustomization.yaml that lists it. Overlays then change it for dev, staging and prod without copying it.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        { id: 'name', type: 'text', label: 'App name', hint: 'Lowercase letters, digits and -, starting with a letter.', default: 'myapp' },
        { id: 'image', type: 'text', label: 'Image', hint: 'Name and version tag, such as myuser/myapp:1.0. Not :latest.', default: 'myuser/myapp:1.0' },
        { id: 'replicas', type: 'text', label: 'Copies (replicas)', hint: 'The default. Overlays may change it.', default: '2' },
        { id: 'port', type: 'text', label: 'Port the app listens on', hint: 'The port inside the container.', default: '8080' },
        { id: 'svcPort', type: 'text', label: 'Service port', hint: 'The port other things use to reach the app. 80 is usual.', default: '80' },
      ],
    },
    {
      legend: 'Settings',
      optional: true,
      fields: [
        { id: 'cfg', type: 'check', label: 'Make a ConfigMap from settings', default: true, hint: 'Kustomize adds a hash to its name, so changing a setting restarts the pods by itself.' },
        { id: 'entries', type: 'area', label: 'Settings, one per line', hint: 'NAME=value. Not for passwords: names with PASSWORD, SECRET, TOKEN or KEY are refused.', default: 'APP_ENV=production\nLOG_LEVEL=info', showIf: { field: 'cfg', in: [true] } },
      ],
    },
    {
      legend: 'Health and resources',
      fields: [
        { id: 'probes', type: 'check', label: 'Add health checks (probes)', default: true },
        { id: 'probePath', type: 'text', label: 'Health address', hint: 'A path your app answers with a success code.', default: '/healthz', showIf: { field: 'probes', in: [true] } },
        ...kmResFields(['100m', '500m', '128Mi', '256Mi']),
        { id: 'uid', type: 'text', label: 'Numeric user to run as', hint: 'Stanza’s Dockerfiles use 10001. It must match the user in your image.', default: '10001' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!KM_NAME_RE.test(v.name.trim())) e.name = 'Use lowercase letters, digits and - only, starting with a letter and ending with a letter or digit.';
    const img = v.image.trim();
    const im = /^(.+):([^:/]+)$/.exec(img);
    if (!im || !KM_REPO_RE.test(im[1]) || !KM_TAG_RE.test(im[2]) || im[2] === 'latest') e.image = 'Write name:tag, for example myuser/myapp:1.0. The tag cannot be "latest".';
    if (!kmInt(v.replicas, 1, 100)) e.replicas = 'Use a number from 1 to 100.';
    if (!kmInt(v.port, 1, 65535)) e.port = 'Use a port number from 1 to 65535.';
    if (!kmInt(v.svcPort, 1, 65535)) e.svcPort = 'Use a port number from 1 to 65535.';
    if (v.cfg) { const m = kmEntryCheck(v.entries, true); if (m) e.entries = m; }
    if (v.probes && !KM_PATH_RE.test(v.probePath.trim())) e.probePath = 'Start with / and use letters, digits and . _ ~ / - only.';
    kmResCheck(v, e);
    if (!kmInt(v.uid, 1, 65534)) e.uid = 'Use a number from 1 to 65534. Not 0: that is root.';
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const files = [];

    // ---- base/kustomization.yaml
    {
      const { lines, add } = kmFile();
      add('apiVersion: kustomize.config.k8s.io/v1beta1', 'Kustomize’s own API version. This file is read by Kustomize, not sent to the cluster.');
      add('kind: Kustomization', 'The type: "build these files together".');
      add('');
      add('resources:', 'The files to include. Paths are relative to this file.');
      add('  - deployment.yaml');
      add('  - service.yaml');
      add('');
      add('labels:', 'Labels to add to everything. (This replaces the old commonLabels.)');
      add(`  - pairs:`);
      add(`      app.kubernetes.io/name: ${n}`, 'The standard label for the app’s name.');
      add('    includeSelectors: true', 'Also put it in selectors, so the Service finds the pods. Set it once and never change it: selectors cannot change after creation.');
      if (v.cfg) {
        add('');
        add('configMapGenerator:', 'Makes a ConfigMap from plain text, so you do not write one by hand.');
        add(`  - name: ${n}-config`, 'The ConfigMap name. Kustomize adds a hash to the end and updates every use of the name.');
        add('    literals:', 'Key=value pairs.');
        for (const x of kmEntries(v.entries)) add(`      - ${x.key}=${x.val}`);
      }
      files.push({ path: 'base/kustomization.yaml', label: 'base/kustomization.yaml', lines });
    }

    // ---- base/deployment.yaml
    {
      const { lines, add } = kmFile();
      add('apiVersion: apps/v1', 'Deployments live in the "apps" group.');
      add('kind: Deployment', 'Keep a set number of pods running and update them safely.');
      add('metadata:');
      add(`  name: ${n}`, 'No namespace here: each overlay chooses it.');
      add('spec:');
      add(`  replicas: ${v.replicas.trim()}`, 'The default. An overlay can change it with the replicas: field.');
      add('  selector:');
      add('    matchLabels:');
      add(`      app: ${n}`, 'Which pods belong to this Deployment.');
      add('  strategy:');
      add('    rollingUpdate:');
      add('      maxUnavailable: 0', 'Never remove an old pod before a new one is ready.');
      add('      maxSurge: 1');
      add('  template:');
      add('    metadata:');
      add('      labels:');
      add(`        app: ${n}`, 'Every pod gets this label. The Service looks for it.');
      add('    spec:');
      add('      containers:');
      add(`        - name: ${n}`);
      add(`          image: ${v.image.trim()}`, 'An overlay can change the tag with images:, without editing this file.');
      add('          ports:');
      add('            - name: http', 'A name for the port.');
      add(`              containerPort: ${v.port.trim()}`);
      if (v.cfg) {
        add('          envFrom:', 'Load settings as environment variables.');
        add('            - configMapRef:');
        add(`                name: ${n}-config`, 'Kustomize rewrites this to the hashed name.');
      }
      if (v.probes) {
        add('          readinessProbe:', 'Traffic is sent only after this passes.');
        add('            httpGet:');
        add(`              path: ${v.probePath.trim()}`);
        add('              port: http');
        add('            periodSeconds: 10');
        add('          livenessProbe:', 'If this keeps failing, the container is restarted.');
        add('            httpGet:');
        add(`              path: ${v.probePath.trim()}`);
        add('              port: http');
        add('            initialDelaySeconds: 15');
        add('            periodSeconds: 20');
      }
      add('          resources:');
      add('            requests:', 'RESERVED for the pod.');
      add(`              cpu: ${v.cpuReq.trim()}`);
      add(`              memory: ${v.memReq.trim()}`);
      add('            limits:', 'The most the pod may use.');
      add(`              cpu: ${v.cpuLim.trim()}`);
      add(`              memory: ${v.memLim.trim()}`);
      add('          securityContext:', 'Limits what the process may do.');
      add('            runAsNonRoot: true');
      add(`            runAsUser: ${v.uid.trim()}`, 'A numeric user, matching your image.');
      add('            allowPrivilegeEscalation: false');
      add('            capabilities:');
      add('              drop: ["ALL"]');
      add('            seccompProfile:', 'Limits which system calls the process may make.');
      add('              type: RuntimeDefault', 'The runtime’s standard filter. The Restricted Pod Security level requires it.');
      files.push({ path: 'base/deployment.yaml', label: 'base/deployment.yaml', lines });
    }

    // ---- base/service.yaml
    {
      const { lines, add } = kmFile();
      add('apiVersion: v1');
      add('kind: Service', 'A steady address in front of the pods.');
      add('metadata:');
      add(`  name: ${n}`);
      add('spec:');
      add('  selector:');
      add(`    app: ${n}`, 'Send traffic to pods with this label.');
      add('  ports:');
      add(`    - port: ${v.svcPort.trim()}`, 'The Service’s port.');
      add('      targetPort: http', 'The pod’s port, by name.');
      files.push({ path: 'base/service.yaml', label: 'base/service.yaml', lines });
    }

    return files;
  },

  zipName: () => 'kustomize-base.zip',

  run(v) {
    return {
      where: KM_WHERE,
      commands: [
        { cmd: 'kubectl kustomize base', what: 'Builds the base and prints the final YAML. Nothing is sent to the cluster. Read it to see what you get.' },
        { cmd: 'kubectl apply -k base', what: 'Builds the base and applies it to the cluster.' },
        { cmd: `kubectl get deployment,service,configmap -l app.kubernetes.io/name=${v.name.trim()}`, what: 'Lists what was created, by the label the base added.' },
        { cmd: 'kubectl delete -k base', what: 'Removes everything the base created.' },
      ],
      flags: KM_FLAGS,
    };
  },
};

/* =====================================================================
   2. Overlay
   ===================================================================== */

const kmOverlay = {
  id: 'overlay',
  label: 'Overlay',
  ready: true,
  title: 'Kustomize overlay',
  intro: 'An overlay is one environment on top of the base. It names the base, then lists only what is different: namespace, replicas, image tag, resources and settings. The base file is never edited.',

  groups: [
    {
      legend: 'Environment',
      fields: [
        { id: 'env', type: 'select', label: 'Environment', options: [['dev', 'dev'], ['staging', 'staging'], ['prod', 'prod']], default: 'prod' },
        { id: 'namespace', type: 'text', label: 'Namespace', hint: 'Everything in this overlay goes here. Make it first (the Kubernetes Namespace generator).', default: 'prod' },
        { id: 'prefix', type: 'check', label: 'Add the environment to every name', default: false, hint: 'myapp becomes prod-myapp. Only needed if two environments share one namespace.' },
      ],
    },
    {
      legend: 'What is different here',
      fields: [
        { id: 'appName', type: 'text', label: 'Deployment name in the base', hint: 'The name written in base/deployment.yaml. The overlay patches it by name.', default: 'myapp' },
        { id: 'imageName', type: 'text', label: 'Image name in the base', hint: 'The image WITHOUT the tag, as written in the base.', default: 'myuser/myapp' },
        { id: 'tag', type: 'text', label: 'Image tag for this environment', hint: 'The version to run here. Not latest.', default: '1.0.0' },
        { id: 'replicas', type: 'text', label: 'Copies (replicas)', hint: 'More in prod, fewer in dev.', default: '3' },
        { id: 'patchRes', type: 'check', label: 'Change CPU and memory here', default: true, hint: 'Writes a small patch file that replaces the base values.' },
      ],
    },
    {
      legend: 'Resources',
      fields: kmResFields(['250m', '1', '256Mi', '512Mi']).map((f) => ({ ...f, showIf: { field: 'patchRes', in: [true] } })),
    },
    {
      legend: 'Settings',
      optional: true,
      fields: [
        { id: 'cfg', type: 'check', label: 'Change or add settings', default: true },
        { id: 'cfgName', type: 'text', label: 'ConfigMap name in the base', hint: 'The configMapGenerator name in base/kustomization.yaml, such as myapp-config.', default: 'myapp-config', showIf: { field: 'cfg', in: [true] } },
        { id: 'entries', type: 'area', label: 'Settings, one per line', hint: 'NAME=value. These replace the same names in the base and add new ones. No passwords.', default: 'APP_ENV=production\nLOG_LEVEL=warn', showIf: { field: 'cfg', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!KM_NAME_RE.test(v.namespace.trim())) e.namespace = 'Use lowercase letters, digits and - only.';
    if (!KM_NAME_RE.test(v.appName.trim())) e.appName = 'Use lowercase letters, digits and - only.';
    if (!KM_REPO_RE.test(v.imageName.trim()) || /:/.test(v.imageName.trim().split('/').pop())) e.imageName = 'Write the image name without a tag, like myuser/myapp.';
    if (!KM_TAG_RE.test(v.tag.trim()) || v.tag.trim() === 'latest') e.tag = 'Write a version, like 1.0.0. It cannot be "latest".';
    if (!kmInt(v.replicas, 1, 100)) e.replicas = 'Use a number from 1 to 100.';
    if (v.patchRes) kmResCheck(v, e);
    if (v.cfg) {
      if (!KM_NAME_RE.test(v.cfgName.trim())) e.cfgName = 'Use lowercase letters, digits and - only.';
      const m = kmEntryCheck(v.entries, true);
      if (m) e.entries = m;
    }
    return e;
  },

  build(v) {
    const env = v.env;
    const dir = `overlays/${env}/`;
    const app = v.appName.trim();
    const files = [];
    {
      const { lines, add } = kmFile();
      add('apiVersion: kustomize.config.k8s.io/v1beta1', 'Kustomize’s own API version.');
      add('kind: Kustomization');
      add('');
      add(`namespace: ${v.namespace.trim()}`, 'Puts every object in this namespace. The base files do not name one.');
      if (v.prefix) add(`namePrefix: ${env}-`, 'Adds this to the start of every name. References between objects are updated too.');
      add('');
      add('resources:', 'What to build. An overlay starts from the base.');
      add('  - ../../base', 'Two folders up, then base. Overlays live in overlays/NAME/.');
      add('');
      add('images:', 'Change an image without editing the base.');
      add(`  - name: ${v.imageName.trim()}`, 'Match every container using this image name, whatever its tag.');
      add(`    newTag: ${kmJson(v.tag.trim())}`, 'Use this tag here. Quoted so 1.10 stays text.');
      add('');
      add('replicas:', 'Change the number of pods without a patch.');
      add(`  - name: ${app}`, 'The Deployment’s name in the base (before any prefix).');
      add(`    count: ${v.replicas.trim()}`);
      if (v.patchRes) {
        add('');
        add('patches:', 'Small files that are merged into base objects.');
        add('  - path: resources-patch.yaml', 'Merged into the Deployment it names. Only the fields written there change.');
      }
      if (v.cfg) {
        add('');
        add('configMapGenerator:');
        add(`  - name: ${v.cfgName.trim()}`, 'The SAME name as in the base.');
        add('    behavior: merge', 'merge: keep the base values and change or add these. replace would throw the base ones away.');
        add('    literals:');
        for (const x of kmEntries(v.entries)) add(`      - ${x.key}=${x.val}`);
      }
      files.push({ path: dir + 'kustomization.yaml', label: `${dir}kustomization.yaml`, lines });
    }
    if (v.patchRes) {
      const { lines, add } = kmFile();
      add('apiVersion: apps/v1', 'Which object to patch: its apiVersion, kind and name must match the base.');
      add('kind: Deployment');
      add('metadata:');
      add(`  name: ${app}`, 'The name in the base.');
      add('spec:');
      add('  template:');
      add('    spec:');
      add('      containers:');
      add(`        - name: ${app}`, 'The container is matched by NAME. Lists are merged by name, so other containers stay as they are.');
      add('          resources:');
      add('            requests:');
      add(`              cpu: ${v.cpuReq.trim()}`);
      add(`              memory: ${v.memReq.trim()}`);
      add('            limits:');
      add(`              cpu: ${v.cpuLim.trim()}`);
      add(`              memory: ${v.memLim.trim()}`);
      files.push({ path: dir + 'resources-patch.yaml', label: `${dir}resources-patch.yaml`, lines });
    }
    return files;
  },

  zipName: (v) => `kustomize-overlay-${v.env}.zip`,

  run(v) {
    const d = `overlays/${v.env}`;
    const ns = v.namespace.trim();
    return {
      where: KM_WHERE,
      commands: [
        { cmd: `kubectl kustomize ${d}`, what: 'Builds base + overlay and prints the final YAML. Nothing is sent to the cluster.' },
        { cmd: `kubectl diff -k ${d}`, what: 'Shows what would change in the cluster.' },
        { cmd: `kubectl apply -k ${d}`, what: 'Builds and applies this environment.' },
        { cmd: `kubectl get all -n ${ns}`, what: 'Lists what is running in the namespace.' },
        { cmd: `kubectl rollout status deployment/${v.prefix ? v.env + '-' : ''}${v.appName.trim()} -n ${ns}`, what: 'Waits until the update has finished.' },
        { cmd: `kubectl delete -k ${d}`, what: 'Removes everything this overlay built.' },
      ],
      flags: KM_FLAGS,
    };
  },
};

const KUSTOMIZE_TOOLS = [kmBase, kmOverlay];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = { KUSTOMIZE_TOOLS };
