'use strict';

/*
  kubernetes.js — Kubernetes manifest generators.

    Deployment (+ optional Service) · Service · Ingress ·
    ConfigMap and Secret · Autoscaling (HPA + PodDisruptionBudget) ·
    Namespace (quota, limits, network lock-down) · CronJob

  Rules every generator follows:
    - Every typed value is checked before it reaches the file.
    - Images carry a version tag, never "latest".
    - Pods run as a normal user, with no extra powers.
    - CPU and memory are always requested and limited.
    - No secret value is ever typed here or written to a file. The Secret
      script asks for each value with a hidden prompt.
*/

const KS_NAME_RE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;
const KS_IMAGE_RE = /^([a-z0-9.-]+(:\d+)?\/)?[a-z0-9][a-z0-9._\/-]{0,100}:[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const KS_HOST_RE = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?\.)+[a-z]{2,}$/;
const KS_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,100}$/;
const KS_CPU_RE = /^(\d+m|\d+(\.\d+)?)$/;
const KS_MEM_RE = /^\d+(Ki|Mi|Gi)$/;
const KS_CMD_RE = /^[A-Za-z0-9 ._\/:=@%+,~-]{1,100}$/;
const KS_KEY_RE = /^[A-Za-z0-9._-]{1,100}$/;
const KS_CRON_RE = /^(\S+\s+){4}\S+$/;
const KS_CRONF_RE = /^[0-9*\/,-]+$/;
const KS_SECRETISH = /(PASS|SECRET|TOKEN|KEY|CREDENTIAL|PRIVATE)/i;
const KS_ISSUER_RE = /^[a-z0-9]([-a-z0-9.]{0,60}[a-z0-9])?$/;

const ksPort = (s) => /^\d{1,5}$/.test(String(s).trim()) && Number(s) >= 1 && Number(s) <= 65535;
const ksInt = (s, lo, hi) => /^\d{1,5}$/.test(String(s).trim()) && Number(s) >= lo && Number(s) <= hi;

function ksQty(q) {
  q = String(q);
  let m = /^(\d+)m$/.exec(q);
  if (m) return Number(m[1]);
  m = /^(\d+(?:\.\d+)?)$/.exec(q);
  if (m) return Number(m[1]) * 1000;
  m = /^(\d+)(Ki|Mi|Gi)$/.exec(q);
  if (m) return Number(m[1]) * { Ki: 1, Mi: 1024, Gi: 1024 * 1024 }[m[2]];
  return NaN;
}

function ksFile() {
  const lines = [];
  const add = (t, n = null) => lines.push({ t, n });
  return { lines, add };
}

const ksJson = (s) => JSON.stringify(String(s));

const KS_WHERE =
  'Run these in a terminal where kubectl can reach your cluster: a Linux VM (VM console or SSH) with kubectl installed and a cluster such as minikube, kind or k3s, or your cloud cluster. Check the connection first with: kubectl get nodes. Write the files in Notepad on your PC and copy them to the VM with SCP, for example: scp deployment.yaml user@vm-address:~/k8s/.';

const KS_FLAGS = [
  { flag: 'kubectl apply', meaning: 'Create or update what the file describes, so the cluster matches it.' },
  { flag: '-f FILE', meaning: 'Read the objects from this file.' },
  { flag: 'kubectl get', meaning: 'List objects of one kind.' },
  { flag: '-n NAME', meaning: 'Use this namespace. Without it, kubectl uses "default".' },
  { flag: '-l key=value', meaning: 'Label selector: only objects with this label.' },
  { flag: 'kubectl describe', meaning: 'Show details and recent events for one object. The Events at the bottom explain most problems.' },
  { flag: 'kubectl logs', meaning: 'Show what a container printed. -f follows new lines.' },
  { flag: 'kubectl delete -f', meaning: 'Delete everything the file describes.' },
];

const ksNsLine = (add, ns) => { if (ns) add(`  namespace: ${ns}`, 'The namespace this object lives in. Namespaces split one cluster into separate areas.'); };
const ksNsFlag = (ns) => (ns ? ` -n ${ns}` : '');

const nameField = (def, label) => ({ id: 'name', type: 'text', label: label || 'Name', hint: 'Lowercase letters, digits and -, starting with a letter. Up to 63 characters.', default: def });
const nsField = { id: 'namespace', type: 'text', label: 'Namespace', hint: 'Leave empty to use "default". Create it first with the Namespace generator.', default: '' };

function ksNameChecks(v, e, fields) {
  for (const f of fields) if (!KS_NAME_RE.test(String(v[f]).trim())) e[f] = 'Use lowercase letters, digits and - only, starting with a letter and ending with a letter or digit. Up to 63 characters.';
  if (v.namespace && v.namespace.trim() && !KS_NAME_RE.test(v.namespace.trim())) e.namespace = 'Use lowercase letters, digits and - only, or leave it empty.';
}

/* pod securityContext + container securityContext, shared */

function ksSecurity(add, ind, v) {
  add(`${ind}securityContext:`, 'Limits what the process may do. Think of it as a lock on the container.');
  add(`${ind}  runAsNonRoot: true`, 'Kubernetes refuses to start the container if it would run as root.');
  add(`${ind}  runAsUser: ${v.uid.trim()}`, 'The numeric user. It must be a number, because Kubernetes cannot check a name like "node" is not root. Match the user in your Dockerfile.');
  add(`${ind}  allowPrivilegeEscalation: false`, 'The process cannot gain more rights than it started with (for example through setuid programs).');
  add(`${ind}  capabilities:`, 'Linux splits root’s powers into "capabilities".');
  add(`${ind}    drop: ["ALL"]`, 'Remove all of them. A normal web app needs none.');
  add(`${ind}  seccompProfile:`, 'Limits which system calls the process may make.');
  add(`${ind}    type: RuntimeDefault`, 'Use the container runtime’s standard filter. The Restricted Pod Security level requires it to be set.');
  if (v.roFs) add(`${ind}  readOnlyRootFilesystem: true`, 'The container cannot write to its own disk, so an attacker cannot drop files there. Writable space comes from the /tmp volume below.');
}

function ksResources(add, ind, v) {
  add(`${ind}resources:`, 'How much CPU and memory the container needs and may use.');
  add(`${ind}  requests:`, 'The amount Kubernetes RESERVES. The scheduler uses it to pick a node with room.');
  add(`${ind}    cpu: ${v.cpuReq.trim()}`, '1000m is one CPU core. 100m is a tenth of a core.');
  add(`${ind}    memory: ${v.memReq.trim()}`, 'Mi = mebibytes (about a megabyte).');
  add(`${ind}  limits:`, 'The most it may use.');
  add(`${ind}    cpu: ${v.cpuLim.trim()}`, 'Above this, the container is slowed down (throttled).');
  add(`${ind}    memory: ${v.memLim.trim()}`, 'Above this, the container is killed with OOMKilled. Leave headroom.');
}

const resFields = (cr, cl, mr, ml) => [
  { id: 'cpuReq', type: 'text', label: 'CPU to reserve', hint: 'For example 100m (a tenth of a core) or 1.', default: cr },
  { id: 'cpuLim', type: 'text', label: 'CPU limit', hint: 'The most CPU it may use. Not less than the reserve.', default: cl },
  { id: 'memReq', type: 'text', label: 'Memory to reserve', hint: 'For example 128Mi or 1Gi.', default: mr },
  { id: 'memLim', type: 'text', label: 'Memory limit', hint: 'The most memory it may use. Not less than the reserve.', default: ml },
];

function ksResCheck(v, e) {
  if (!KS_CPU_RE.test(v.cpuReq.trim())) e.cpuReq = 'Write it like 100m or 0.5 or 1.';
  if (!KS_CPU_RE.test(v.cpuLim.trim())) e.cpuLim = 'Write it like 500m or 1.';
  if (!KS_MEM_RE.test(v.memReq.trim())) e.memReq = 'Write it like 128Mi or 1Gi.';
  if (!KS_MEM_RE.test(v.memLim.trim())) e.memLim = 'Write it like 256Mi or 1Gi.';
  if (!e.cpuReq && !e.cpuLim && ksQty(v.cpuLim.trim()) < ksQty(v.cpuReq.trim())) e.cpuLim = 'The limit cannot be lower than the amount reserved.';
  if (!e.memReq && !e.memLim && ksQty(v.memLim.trim()) < ksQty(v.memReq.trim())) e.memLim = 'The limit cannot be lower than the amount reserved.';
}

const secFields = [
  { id: 'uid', type: 'text', label: 'Numeric user to run as', hint: 'Stanza’s Dockerfiles use 10001 (nginx: 101, Node: 1000). It must match the user in your image.', default: '10001' },
  { id: 'roFs', type: 'check', label: 'Make the container’s disk read-only', default: false, hint: 'Safer. Adds a writable /tmp. Turn it on once your app works without it.' },
];

function ksSecCheck(v, e) {
  if (!ksInt(v.uid, 1, 65534)) e.uid = 'Use a number from 1 to 65534. Not 0: that is root.';
}

/* =====================================================================
   1. Deployment
   ===================================================================== */

const ksDeployment = {
  id: 'deployment',
  label: 'Deployment',
  ready: true,
  title: 'Deployment (+ Service)',
  intro: 'Run your container image on Kubernetes, with several copies, health checks and safe updates. The Service in the same file gives the copies one steady address.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        nameField('myapp', 'App name'),
        nsField,
        { id: 'image', type: 'text', label: 'Image', hint: 'Name and version tag, such as myuser/myapp:1.0. Not :latest: Kubernetes could not tell which version runs.', default: 'myuser/myapp:1.0' },
        { id: 'replicas', type: 'text', label: 'Copies (replicas)', hint: 'How many identical copies to run. Two or more keeps the app up when one fails or while updating.', default: '2' },
        { id: 'port', type: 'text', label: 'Port the app listens on', hint: 'The port inside the container.', default: '8080' },
        { id: 'withService', type: 'check', label: 'Also make a Service', default: true, hint: 'A steady address in front of the copies. Other things in the cluster reach your app through it.' },
        { id: 'svcPort', type: 'text', label: 'Service port', hint: 'The port other things use to reach the Service. 80 is usual.', default: '80', showIf: { field: 'withService', in: [true] } },
      ],
    },
    {
      legend: 'Settings',
      optional: true,
      fields: [
        { id: 'cfg', type: 'check', label: 'Read settings from a ConfigMap', default: false },
        { id: 'cfgName', type: 'text', label: 'ConfigMap name', default: 'myapp-config', hint: 'Make it with the Config generator.', showIf: { field: 'cfg', in: [true] } },
        { id: 'sec', type: 'check', label: 'Read passwords from a Secret', default: false },
        { id: 'secName', type: 'text', label: 'Secret name', default: 'myapp-secret', hint: 'Make it with the Config generator. Its script asks for values with a hidden prompt.', showIf: { field: 'sec', in: [true] } },
        { id: 'pull', type: 'text', label: 'Image pull secret (private registry)', default: '', hint: 'Leave empty for a public image. Otherwise the name of a registry Secret.' },
      ],
    },
    {
      legend: 'Resources',
      fields: resFields('100m', '500m', '128Mi', '256Mi'),
    },
    {
      legend: 'Health checks',
      optional: true,
      fields: [
        { id: 'probes', type: 'check', label: 'Add health checks (probes)', default: true, hint: 'Kubernetes asks the app "are you ready?" and "are you alive?". Without them, it sends traffic to an app that is still starting.' },
        { id: 'probePath', type: 'text', label: 'Health address', hint: 'A path your app answers with a success code. It must exist, or the app is never marked ready.', default: '/healthz', showIf: { field: 'probes', in: [true] } },
      ],
    },
    {
      legend: 'Safety and updates',
      fields: [
        ...secFields,
        { id: 'zero', type: 'check', label: 'Update with no downtime', default: true, hint: 'Start a new copy and wait until it is ready before stopping an old one.' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name']);
    if (!KS_IMAGE_RE.test(v.image.trim()) || /:latest$/.test(v.image.trim())) e.image = 'Write name:tag, for example myuser/myapp:1.0. The tag cannot be "latest".';
    if (!ksInt(v.replicas, 1, 100)) e.replicas = 'Use a number from 1 to 100.';
    if (!ksPort(v.port)) e.port = 'Use a port number from 1 to 65535.';
    if (v.withService && !ksPort(v.svcPort)) e.svcPort = 'Use a port number from 1 to 65535.';
    if (v.cfg && !KS_NAME_RE.test(v.cfgName.trim())) e.cfgName = 'Use lowercase letters, digits and - only.';
    if (v.sec && !KS_NAME_RE.test(v.secName.trim())) e.secName = 'Use lowercase letters, digits and - only.';
    if (v.pull.trim() && !KS_NAME_RE.test(v.pull.trim())) e.pull = 'Use lowercase letters, digits and - only, or leave it empty.';
    if (v.probes && !KS_PATH_RE.test(v.probePath.trim())) e.probePath = 'Start with / and use letters, digits and . _ ~ / - only.';
    ksResCheck(v, e);
    ksSecCheck(v, e);
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: apps/v1', 'Which version of the Kubernetes API this object belongs to. Deployments live in the "apps" group.');
    add('kind: Deployment', 'The type of object: "keep this many copies of a pod running, and update them safely".');
    add('metadata:', 'Names and labels for this object.');
    add(`  name: ${n}`, 'The Deployment’s name. kubectl commands use it.');
    ksNsLine(add, ns);
    add('  labels:', 'Tags you choose, used to find and group objects.');
    add(`    app: ${n}`, 'A label named "app". The Service finds the pods by it.');
    add('spec:', 'What you want.');
    add(`  replicas: ${v.replicas.trim()}`, 'How many identical copies (pods) to keep running. If one dies, Kubernetes starts another.');
    add('  selector:', 'How the Deployment finds the pods that belong to it.');
    add('    matchLabels:');
    add(`      app: ${n}`, 'Pods with this label are mine. It MUST match the labels in the template below, or Kubernetes refuses the file.');
    if (v.zero) {
      add('  strategy:', 'How to replace old pods with new ones.');
      add('    type: RollingUpdate', 'Replace them a few at a time, not all at once.');
      add('    rollingUpdate:');
      add('      maxUnavailable: 0', 'Never take an old pod down before a new one is ready. No downtime.');
      add('      maxSurge: 1', 'Allow one extra pod while updating.');
    }
    add('  template:', 'The blueprint for each pod.');
    add('    metadata:');
    add('      labels:');
    add(`        app: ${n}`, 'Each pod gets this label. It must match the selector above.');
    add('    spec:', 'What each pod runs.');
    if (v.pull.trim()) {
      add('      imagePullSecrets:', 'Logins used to download the image from a private registry.');
      add(`        - name: ${v.pull.trim()}`);
    }
    add('      containers:', 'The programs in the pod. Most pods have one.');
    add(`        - name: ${n}`, 'The container’s name.');
    add(`          image: ${v.image.trim()}`, 'The image to run, with a fixed version.');
    add('          ports:');
    add(`            - name: http`, 'A name for the port. The Service and probes can use it.');
    add(`              containerPort: ${v.port.trim()}`, 'The port the app listens on inside the pod. It documents the port; it does not open anything by itself.');
    if (v.cfg || v.sec) {
      add('          envFrom:', 'Load environment variables from other objects.');
      if (v.cfg) { add('            - configMapRef:'); add(`                name: ${v.cfgName.trim()}`, 'Every entry in this ConfigMap becomes an environment variable.'); }
      if (v.sec) { add('            - secretRef:'); add(`                name: ${v.secName.trim()}`, 'Every entry in this Secret becomes an environment variable. Passwords come from here, never from this file.'); }
    }
    ksResources(add, '          ', v);
    if (v.probes) {
      const p = v.probePath.trim();
      add('          readinessProbe:', 'Is the app READY for traffic? Until it passes, the Service sends it nothing.');
      add('            httpGet:', 'Ask over HTTP.');
      add(`              path: ${p}`, 'The address to ask.');
      add('              port: http', 'The named port from above.');
      add('            initialDelaySeconds: 5', 'Wait this long before the first check.');
      add('            periodSeconds: 10', 'Check every 10 seconds.');
      add('          livenessProbe:', 'Is the app still ALIVE? If it keeps failing, Kubernetes restarts the container.');
      add('            httpGet:');
      add(`              path: ${p}`);
      add('              port: http');
      add('            initialDelaySeconds: 15', 'Longer than the readiness delay, so a slow start is not mistaken for a crash.');
      add('            periodSeconds: 20');
      add('            failureThreshold: 3', 'Three failures in a row, then restart.');
    }
    ksSecurity(add, '          ', v);
    if (v.roFs) {
      add('          volumeMounts:');
      add('            - name: tmp');
      add('              mountPath: /tmp', 'The one place the app may write.');
      add('      volumes:');
      add('        - name: tmp');
      add('          emptyDir: {}', 'Scratch space that disappears when the pod does.');
    }
    if (v.withService) {
      add('---', 'Starts a second object in the same file.');
      add('apiVersion: v1', 'Services are part of the core API group, so it is just "v1".');
      add('kind: Service', 'A steady name and address in front of changing pods.');
      add('metadata:');
      add(`  name: ${n}`, 'Other pods reach the app at http://' + n + (ns ? '.' + ns : '') + ' inside the cluster.');
      ksNsLine(add, ns);
      add('  labels:');
      add(`    app: ${n}`);
      add('spec:');
      add('  type: ClusterIP', 'Reachable only inside the cluster. Use an Ingress to open it to the world.');
      add('  selector:', 'Which pods receive the traffic.');
      add(`    app: ${n}`, 'All pods with this label. It must match the pod labels above.');
      add('  ports:');
      add(`    - name: http`);
      add(`      port: ${v.svcPort.trim()}`, 'The port the Service listens on.');
      add('      targetPort: http', 'Send to the pod’s port named "http".');
    }
    return [{ path: 'deployment.yaml', label: 'deployment.yaml', lines }];
  },

  zipName: () => 'k8s-deployment.zip',

  run(v) {
    const n = v.name.trim();
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE,
      commands: [
        { cmd: `kubectl apply -f deployment.yaml`, what: 'Creates the Deployment (and Service). Run it again after any change to the file.' },
        { cmd: `kubectl rollout status deployment/${n}${f}`, what: 'Waits and reports until all copies are updated and ready.' },
        { cmd: `kubectl get pods -l app=${n}${f}`, what: 'Lists the pods. You want STATUS "Running" and READY "1/1".' },
        { cmd: `kubectl describe pod -l app=${n}${f}`, what: 'Shows each pod’s details. Read the Events at the bottom when a pod is not starting.' },
        { cmd: `kubectl logs deployment/${n}${f}`, what: 'Prints what the app wrote.' },
        ...(v.withService ? [{ cmd: `kubectl port-forward service/${n} 8080:${v.svcPort.trim()}${f}`, what: 'Opens the Service on port 8080 of this machine, so curl http://localhost:8080 reaches your app. Press Ctrl+C to stop.' }] : []),
        { cmd: `kubectl delete -f deployment.yaml`, what: 'Removes everything the file created.' },
      ],
      flags: [...KS_FLAGS, { flag: 'rollout status', meaning: 'Wait for an update to finish.' }, { flag: 'port-forward', meaning: 'Temporarily connect a port on this machine to the Service.' }],
    };
  },
};

/* =====================================================================
   2. Service
   ===================================================================== */

const ksService = {
  id: 'service',
  label: 'Service',
  ready: true,
  title: 'Service',
  intro: 'A steady name and address in front of a changing set of pods. Pods come and go; the Service stays.',

  groups: [
    {
      legend: 'Service',
      fields: [
        nameField('myapp', 'Service name'),
        nsField,
        { id: 'selector', type: 'text', label: 'Send traffic to pods with label app =', hint: 'The "app" label of your pods. It must match the label in your Deployment.', default: 'myapp' },
        { id: 'type', type: 'select', label: 'Who can reach it?', options: [['ClusterIP', 'Only things inside the cluster (ClusterIP)'], ['NodePort', 'Also from outside, on a port of every node (NodePort)'], ['LoadBalancer', 'From the internet, with a cloud load balancer (LoadBalancer)']], default: 'ClusterIP' },
        { id: 'port', type: 'text', label: 'Service port', hint: 'The port people use. 80 is usual.', default: '80' },
        { id: 'targetPort', type: 'text', label: 'Pod port', hint: 'A number, or the port’s name such as http. The port your app listens on.', default: '8080' },
        { id: 'nodePort', type: 'text', label: 'Node port', hint: 'From 30000 to 32767. Leave empty to let Kubernetes pick.', default: '', showIf: { field: 'type', in: ['NodePort'] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name']);
    if (!KS_NAME_RE.test(v.selector.trim())) e.selector = 'Use lowercase letters, digits and - only.';
    if (!ksPort(v.port)) e.port = 'Use a port number from 1 to 65535.';
    if (!(ksPort(v.targetPort) || /^[a-z]([-a-z0-9]{0,13}[a-z0-9])?$/.test(v.targetPort.trim()))) e.targetPort = 'Use a port number, or a name of up to 15 lowercase letters, digits and -.';
    if (v.type === 'NodePort' && v.nodePort.trim() && !ksInt(v.nodePort, 30000, 32767)) e.nodePort = 'Use a number from 30000 to 32767, or leave it empty.';
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: v1', 'Services are part of the core API group, so it is just "v1".');
    add('kind: Service', 'A steady name and address in front of pods.');
    add('metadata:');
    add(`  name: ${n}`, 'Inside the cluster, other pods reach it at http://' + n + '.');
    ksNsLine(add, ns);
    add('  labels:');
    add(`    app: ${v.selector.trim()}`);
    add('spec:');
    add(`  type: ${v.type}`, { ClusterIP: 'Reachable only from inside the cluster. The default, and the safest.', NodePort: 'Also opens a port on every node. Fine for tests. Most real setups use an Ingress instead.', LoadBalancer: 'Asks your cloud for a public load balancer. It costs money and needs a cloud (or MetalLB).' }[v.type]);
    add('  selector:', 'Which pods receive the traffic.');
    add(`    app: ${v.selector.trim()}`, 'All pods with this label. If no pod matches, the Service has no endpoints and nothing answers.');
    add('  ports:');
    add('    - name: http', 'A name for this port.');
    add(`      port: ${v.port.trim()}`, 'The port the Service listens on.');
    add(`      targetPort: ${v.targetPort.trim()}`, 'The pod’s port the traffic is sent to.');
    if (v.type === 'NodePort' && v.nodePort.trim()) add(`      nodePort: ${v.nodePort.trim()}`, 'The port opened on every node. Reach it at http://NODE-IP:' + v.nodePort.trim() + '.');
    return [{ path: 'service.yaml', label: 'service.yaml', lines }];
  },

  zipName: () => 'k8s-service.zip',

  run(v) {
    const n = v.name.trim();
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE,
      commands: [
        { cmd: 'kubectl apply -f service.yaml', what: 'Creates the Service.' },
        { cmd: `kubectl get service ${n}${f}`, what: 'Shows its type, address and ports.' },
        { cmd: `kubectl get endpointslice -l kubernetes.io/service-name=${n}${f}`, what: 'Lists the pod addresses behind the Service. If the ENDPOINTS column is empty or says <unset>, the selector matches no ready pod.' },
        { cmd: `kubectl port-forward service/${n} 8080:${v.port.trim()}${f}`, what: 'Opens it on port 8080 of this machine for a quick test.' },
      ],
      flags: [...KS_FLAGS, { flag: 'endpointslice', meaning: 'The real pod addresses a Service sends traffic to. It replaces the older "endpoints" object, which is deprecated.' }],
    };
  },
};

/* =====================================================================
   3. Ingress
   ===================================================================== */

const ksIngress = {
  id: 'ingress',
  label: 'Ingress',
  ready: true,
  title: 'Ingress',
  intro: 'Send web addresses (such as app.example.com) to Services, with optional HTTPS. It needs an ingress controller installed in the cluster. Note: ingress-nginx was retired in March 2026 and gets no more fixes. Pick a maintained controller, or look at Gateway API.',

  groups: [
    {
      legend: 'Where traffic goes',
      fields: [
        nameField('myapp', 'Ingress name'),
        nsField,
        { id: 'host', type: 'text', label: 'Host name', hint: 'The address visitors type, such as app.example.com. Its DNS record must point to your ingress controller.', default: 'app.example.com' },
        { id: 'path', type: 'text', label: 'Path', hint: 'Start with /. A single / sends everything.', default: '/' },
        { id: 'pathType', type: 'select', label: 'Path match', options: [['Prefix', 'Prefix: /shop also matches /shop/cart'], ['Exact', 'Exact: only this path']], default: 'Prefix' },
        { id: 'service', type: 'text', label: 'Service to send it to', hint: 'The name of your Service.', default: 'myapp' },
        { id: 'svcPort', type: 'text', label: 'Service port', hint: 'The Service’s port.', default: '80' },
        { id: 'class', type: 'text', label: 'Ingress class', hint: 'Which controller handles it. Use the class of the controller your cluster runs, and ask its admin if unsure. nginx means ingress-nginx, which was retired in March 2026.', default: 'nginx' },
      ],
    },
    {
      legend: 'HTTPS',
      optional: true,
      fields: [
        { id: 'tls', type: 'check', label: 'Use HTTPS', default: true },
        { id: 'tlsSecret', type: 'text', label: 'Certificate Secret name', hint: 'Where the certificate is kept. cert-manager creates it for you.', default: 'myapp-tls', showIf: { field: 'tls', in: [true] } },
        { id: 'cm', type: 'check', label: 'Get the certificate automatically (cert-manager)', default: true, hint: 'Needs cert-manager and a ClusterIssuer installed in the cluster.', showIf: { field: 'tls', in: [true] } },
        { id: 'issuer', type: 'text', label: 'ClusterIssuer name', hint: 'The cert-manager issuer to use.', default: 'letsencrypt-prod', showIf: { field: 'cm', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name', 'service', 'class']);
    if (!KS_HOST_RE.test(v.host.trim())) e.host = 'Write a full host name such as app.example.com.';
    if (!KS_PATH_RE.test(v.path.trim())) e.path = 'Start with / and use letters, digits and . _ ~ / - only.';
    if (!ksPort(v.svcPort)) e.svcPort = 'Use a port number from 1 to 65535.';
    if (v.tls && !KS_NAME_RE.test(v.tlsSecret.trim())) e.tlsSecret = 'Use lowercase letters, digits and - only.';
    if (v.tls && v.cm && !KS_ISSUER_RE.test(v.issuer.trim())) e.issuer = 'Use lowercase letters, digits, - and . only.';
    return e;
  },

  build(v) {
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: networking.k8s.io/v1', 'Ingress lives in the networking group. The old extensions/v1beta1 version was removed.');
    add('kind: Ingress', 'Rules that send web addresses to Services.');
    add('metadata:');
    add(`  name: ${v.name.trim()}`);
    ksNsLine(add, ns);
    if (v.tls && v.cm) {
      add('  annotations:', 'Extra settings for add-ons.');
      add(`    cert-manager.io/cluster-issuer: ${v.issuer.trim()}`, 'Tells cert-manager to get a certificate for this host, and to renew it.');
    }
    add('spec:');
    add(`  ingressClassName: ${v.class.trim()}`, 'Which ingress controller should handle this. Several can live in one cluster.');
    if (v.tls) {
      add('  tls:', 'HTTPS settings.');
      add('    - hosts:');
      add(`        - ${v.host.trim()}`, 'The host the certificate is for.');
      add(`      secretName: ${v.tlsSecret.trim()}`, 'The Secret that holds the certificate and its key. ' + (v.cm ? 'cert-manager makes it.' : 'You must create it yourself.'));
    }
    add('  rules:');
    add(`    - host: ${v.host.trim()}`, 'Requests for this name use the rule below.');
    add('      http:');
    add('        paths:');
    add(`          - path: ${v.path.trim()}`, 'Which part of the address.');
    add(`            pathType: ${v.pathType}`, 'Required. ' + (v.pathType === 'Prefix' ? 'Prefix matches the path and everything below it.' : 'Exact matches only this path.'));
    add('            backend:', 'Where to send matching requests.');
    add('              service:');
    add(`                name: ${v.service.trim()}`, 'Your Service. It must be in the same namespace.');
    add('                port:');
    add(`                  number: ${v.svcPort.trim()}`, 'The Service’s port.');
    return [{ path: 'ingress.yaml', label: 'ingress.yaml', lines }];
  },

  zipName: () => 'k8s-ingress.zip',

  run(v) {
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE + ' The cluster needs an ingress controller. Check with: kubectl get pods -A | grep ingress.',
      commands: [
        { cmd: 'kubectl apply -f ingress.yaml', what: 'Creates the Ingress.' },
        { cmd: `kubectl get ingress${f}`, what: 'Shows the host and the ADDRESS of the controller. The address can take a minute to appear.' },
        { cmd: `kubectl describe ingress ${v.name.trim()}${f}`, what: 'Shows the rules and any warnings, such as a Service it cannot find.' },
        { cmd: `curl -H "Host: ${v.host.trim()}" http://ADDRESS/`, what: 'Tests the rule without waiting for DNS: replace ADDRESS with the address from the previous command.' },
      ],
      flags: [...KS_FLAGS, { flag: '-H "Host: ..."', meaning: 'Send the web address in a header, so the controller picks the right rule.' }],
    };
  },
};

/* =====================================================================
   4. Config: ConfigMap + Secret script
   ===================================================================== */

function ksParseEntries(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const i = l.indexOf('=');
    out.push(i < 0 ? { key: l, val: null, raw: l } : { key: l.slice(0, i).trim(), val: l.slice(i + 1), raw: l });
  }
  return out;
}

const ksConfig = {
  id: 'config',
  label: 'Config & Secret',
  ready: true,
  title: 'ConfigMap and Secret',
  intro: 'Keep settings out of your image. A ConfigMap holds ordinary settings. A Secret holds passwords: its script asks for each value with a hidden prompt, so no password is typed here or saved in a file.',

  groups: [
    {
      legend: 'Settings (ConfigMap)',
      fields: [
        nameField('myapp-config', 'ConfigMap name'),
        nsField,
        { id: 'entries', type: 'area', label: 'Settings, one per line', hint: 'NAME=value. Not for passwords: names with PASSWORD, SECRET, TOKEN or KEY are refused here.', default: 'APP_ENV=production\nLOG_LEVEL=info' },
      ],
    },
    {
      legend: 'Passwords (Secret)',
      optional: true,
      fields: [
        { id: 'secret', type: 'check', label: 'Also make a script for a Secret', default: true },
        { id: 'secName', type: 'text', label: 'Secret name', hint: 'Lowercase letters, digits and -.', default: 'myapp-secret', showIf: { field: 'secret', in: [true] } },
        { id: 'secKeys', type: 'area', label: 'Names of the secret values, one per line', hint: 'Only the NAMES. The script asks for each value when you run it.', default: 'DB_PASSWORD\nAPI_TOKEN', showIf: { field: 'secret', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name']);
    const ent = ksParseEntries(v.entries);
    if (!ent.length) e.entries = 'Write at least one setting, like APP_ENV=production.';
    else {
      const seen = new Set();
      for (const x of ent) {
        if (x.val === null) { e.entries = `"${x.raw}" needs an = sign: NAME=value.`; break; }
        if (!KS_KEY_RE.test(x.key)) { e.entries = `"${x.key}" is not a valid name. Use letters, digits and . _ - only.`; break; }
        if (KS_SECRETISH.test(x.key)) { e.entries = `"${x.key}" looks like a password or key. Put it in the Secret below, not in a ConfigMap: a ConfigMap is not protected.`; break; }
        if (seen.has(x.key)) { e.entries = `"${x.key}" appears twice.`; break; }
        seen.add(x.key);
      }
    }
    if (v.secret) {
      if (!KS_NAME_RE.test(v.secName.trim())) e.secName = 'Use lowercase letters, digits and - only.';
      const keys = String(v.secKeys).split('\n').map((s) => s.trim()).filter(Boolean);
      if (!keys.length) e.secKeys = 'Write at least one name, like DB_PASSWORD.';
      else if (keys.some((k) => !KS_KEY_RE.test(k))) e.secKeys = 'Names may use letters, digits and . _ - only. Write only the name, never the value.';
      else if (new Set(keys).size !== keys.length) e.secKeys = 'A name appears twice.';
    }
    return e;
  },

  build(v) {
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: v1', 'ConfigMaps are part of the core API group.');
    add('kind: ConfigMap', 'A bag of named, non-secret settings.');
    add('metadata:');
    add(`  name: ${v.name.trim()}`, 'The name a Deployment uses to find it.');
    ksNsLine(add, ns);
    add('data:', 'The settings. Every value is text.');
    for (const x of ksParseEntries(v.entries)) add(`  ${x.key}: ${ksJson(x.val)}`, 'Quoted, so numbers and true/false stay text, which is what environment variables are.');
    const out = [{ path: 'configmap.yaml', label: 'configmap.yaml', lines }];
    if (v.secret) {
      const keys = String(v.secKeys).split('\n').map((s) => s.trim()).filter(Boolean);
      const s = ksFile();
      s.add('#!/usr/bin/env bash', 'Run this with bash.');
      s.add('# Creates the Secret by asking for each value with a hidden prompt.');
      s.add('set -euo pipefail', 'Stop on the first error, on an unset variable, and on a failure inside a pipe.');
      s.add('');
      s.add(`SECRET_NAME=${v.secName.trim()}`, 'The name of the Secret.');
      if (ns) s.add(`NAMESPACE=${ns}`, 'The namespace to put it in.');
      s.add('');
      s.add('umask 077', 'Files made from here on can be read by this user only.');
      s.add('TMP="$(mktemp -d)"', 'A private temporary folder. The values pass through it for a moment.');
      s.add('trap \'rm -rf "$TMP"\' EXIT', 'Delete that folder when the script ends, even if it fails.');
      s.add('');
      s.add(`for KEY in ${keys.join(' ')}; do`, 'Go through each name.');
      s.add('  read -rs -p "Value for $KEY: " VALUE', '-s hides what you type. -r keeps backslashes. -p shows the question.');
      s.add('  echo', 'Moves to a new line, because the hidden typing leaves the cursor in place.');
      s.add('  printf \'%s\' "$VALUE" > "$TMP/$KEY"', 'Write the value to a file named after the key. printf is built into the shell, so the value never appears in a command’s arguments, where other users could see it.');
      s.add('done');
      s.add('unset VALUE', 'Forget the last value.');
      s.add('');
      s.add(`kubectl create secret generic "$SECRET_NAME" ${ns ? '--namespace "$NAMESPACE" ' : ''}--from-file="$TMP" \\`, 'Make the Secret from the folder: one entry per file, named after the file.');
      s.add('  --dry-run=client -o yaml | kubectl apply -f -', 'Instead of failing when the Secret exists, make the YAML and apply it, so running the script again updates it. The values never reach a file in your project.');
      s.add('');
      s.add('echo "Secret $SECRET_NAME is ready."');
      out.push({ path: 'create-secret.sh', label: 'create-secret.sh', lines: s.lines });
    }
    return out;
  },

  zipName: () => 'k8s-config.zip',

  run(v) {
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE + ' The script asks for passwords, so run it in an interactive terminal (VM console or SSH), not from a pipeline.',
      commands: [
        { cmd: 'kubectl apply -f configmap.yaml', what: 'Creates the ConfigMap.' },
        ...(v.secret ? [
          { cmd: 'bash create-secret.sh', what: 'Asks for each secret value (nothing shows as you type), then creates the Secret.' },
          { cmd: `kubectl get secret ${v.secName.trim()}${f}`, what: 'Confirms it exists. It does not print the values.' },
        ] : []),
        { cmd: `kubectl get configmap ${v.name.trim()}${f} -o yaml`, what: 'Shows the ConfigMap as stored.' },
        { cmd: 'Restart the Deployment: kubectl rollout restart deployment/NAME', what: 'Pods read their settings when they start. After a change, restart them to pick it up.' },
      ],
      flags: [...KS_FLAGS, { flag: 'bash FILE', meaning: 'Run a script with bash.' }, { flag: '-o yaml', meaning: 'Print the object as YAML.' }, { flag: 'rollout restart', meaning: 'Replace the pods one by one, with no downtime.' }],
    };
  },
};

/* =====================================================================
   5. Autoscaling
   ===================================================================== */

const ksHpa = {
  id: 'hpa',
  label: 'Autoscaling',
  ready: true,
  title: 'Autoscaling (HPA) and disruption budget',
  intro: 'Add copies when the app is busy and remove them when it is quiet. A disruption budget keeps enough copies running while a node is being updated.',

  groups: [
    {
      legend: 'What to scale',
      fields: [
        nameField('myapp', 'Autoscaler name'),
        nsField,
        { id: 'target', type: 'text', label: 'Deployment to scale', hint: 'The name of your Deployment. It must have CPU requests set, or percentages mean nothing.', default: 'myapp' },
        { id: 'min', type: 'text', label: 'Fewest copies', hint: 'Never go below this. Two keeps the app up if one fails.', default: '2' },
        { id: 'max', type: 'text', label: 'Most copies', hint: 'Never go above this. It caps your cost.', default: '10' },
        { id: 'cpu', type: 'text', label: 'Target CPU use (%)', hint: 'Add copies when the average use of the reserved CPU is above this. 70 is usual.', default: '70' },
        { id: 'memOn', type: 'check', label: 'Also scale on memory', default: false },
        { id: 'mem', type: 'text', label: 'Target memory use (%)', hint: 'Percent of the reserved memory.', default: '80', showIf: { field: 'memOn', in: [true] } },
        { id: 'slow', type: 'check', label: 'Wait longer before removing copies', default: true, hint: 'Wait 10 minutes of low use before removing copies, so the count does not bounce up and down. Kubernetes waits 5 minutes if you leave this off.' },
      ],
    },
    {
      legend: 'Disruption budget',
      optional: true,
      fields: [
        { id: 'pdb', type: 'check', label: 'Also add a PodDisruptionBudget', default: true },
        { id: 'avail', type: 'text', label: 'Copies that must stay up', hint: 'During planned node work, at least this many stay running. Less than the fewest copies.', default: '1', showIf: { field: 'pdb', in: [true] } },
        { id: 'label', type: 'text', label: 'Pods with label app =', hint: 'The "app" label of your pods.', default: 'myapp', showIf: { field: 'pdb', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name', 'target']);
    if (!ksInt(v.min, 1, 1000)) e.min = 'Use a whole number of at least 1.';
    if (!ksInt(v.max, 1, 1000)) e.max = 'Use a whole number of at least 1.';
    if (!e.min && !e.max && Number(v.max) < Number(v.min)) e.max = 'The most cannot be lower than the fewest.';
    if (!ksInt(v.cpu, 1, 100)) e.cpu = 'Use a percent from 1 to 100.';
    if (v.memOn && !ksInt(v.mem, 1, 100)) e.mem = 'Use a percent from 1 to 100.';
    if (v.pdb) {
      if (!ksInt(v.avail, 1, 1000)) e.avail = 'Use a whole number of at least 1.';
      else if (!e.min && Number(v.avail) >= Number(v.min)) e.avail = 'It must be lower than the fewest copies, or no copy could ever be moved.';
      if (!KS_NAME_RE.test(v.label.trim())) e.label = 'Use lowercase letters, digits and - only.';
    }
    return e;
  },

  build(v) {
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: autoscaling/v2', 'The current autoscaling API. v2beta2 was removed.');
    add('kind: HorizontalPodAutoscaler', 'Changes a Deployment’s number of copies by itself.');
    add('metadata:');
    add(`  name: ${v.name.trim()}`);
    ksNsLine(add, ns);
    add('spec:');
    add('  scaleTargetRef:', 'What to scale.');
    add('    apiVersion: apps/v1');
    add('    kind: Deployment');
    add(`    name: ${v.target.trim()}`, 'Your Deployment. Do not also set a fixed replica count there that you edit by hand: the two would fight.');
    add(`  minReplicas: ${v.min.trim()}`, 'The fewest copies.');
    add(`  maxReplicas: ${v.max.trim()}`, 'The most copies.');
    add('  metrics:', 'What to watch.');
    add('    - type: Resource');
    add('      resource:');
    add('        name: cpu');
    add('        target:');
    add('          type: Utilization', 'Measured as a percent of what the pod REQUESTED.');
    add(`          averageUtilization: ${v.cpu.trim()}`, 'Above this average, add copies. Below, remove them.');
    if (v.memOn) {
      add('    - type: Resource');
      add('      resource:');
      add('        name: memory');
      add('        target:');
      add('          type: Utilization');
      add(`          averageUtilization: ${v.mem.trim()}`, 'The same idea, for memory. Many apps never give memory back, so this one can only scale up.');
    }
    if (v.slow) {
      add('  behavior:', 'How fast to scale.');
      add('    scaleDown:');
      add('      stabilizationWindowSeconds: 600', 'Look at the last 10 minutes before removing copies, and use the highest need seen. The default is 5 minutes.');
    }
    if (v.pdb) {
      add('---');
      add('apiVersion: policy/v1', 'PodDisruptionBudgets are in the policy group.');
      add('kind: PodDisruptionBudget', 'A promise about how many copies stay up during planned work, such as a node being drained for an update.');
      add('metadata:');
      add(`  name: ${v.name.trim()}`);
      ksNsLine(add, ns);
      add('spec:');
      add(`  minAvailable: ${v.avail.trim()}`, 'At least this many pods must stay up. A drain waits until it can keep this promise.');
      add('  selector:');
      add('    matchLabels:');
      add(`      app: ${v.label.trim()}`, 'Which pods the promise covers.');
    }
    return [{ path: 'hpa.yaml', label: 'hpa.yaml', lines }];
  },

  zipName: () => 'k8s-autoscaling.zip',

  run(v) {
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE + ' Autoscaling needs the metrics-server add-on. Check with: kubectl top pods.',
      commands: [
        { cmd: 'kubectl apply -f hpa.yaml', what: 'Creates the autoscaler.' },
        { cmd: `kubectl get hpa ${v.name.trim()}${f} --watch`, what: 'Shows current use against the target and the number of copies. Press Ctrl+C to stop watching. "<unknown>" means no metrics yet.' },
        { cmd: `kubectl top pods${f}`, what: 'Live CPU and memory use of each pod. It needs metrics-server.' },
        { cmd: `kubectl describe hpa ${v.name.trim()}${f}`, what: 'Explains each scaling decision in the Events.' },
      ],
      flags: [...KS_FLAGS, { flag: '--watch', meaning: 'Keep printing changes as they happen.' }, { flag: 'kubectl top', meaning: 'Show CPU and memory use.' }],
    };
  },
};

/* =====================================================================
   6. Namespace
   ===================================================================== */

const ksNamespace = {
  id: 'namespace',
  label: 'Namespace',
  ready: true,
  title: 'Namespace with limits and lock-down',
  intro: 'A separate area of the cluster for one team or app, with a size cap, sensible defaults and a network that starts closed.',

  groups: [
    {
      legend: 'Namespace',
      fields: [
        nameField('shop', 'Namespace name'),
        { id: 'psa', type: 'select', label: 'Pod security level', options: [['restricted', 'Restricted (strictest: normal users, no extra powers)'], ['baseline', 'Baseline (blocks the worst settings)'], ['privileged', 'Privileged (no limits: only for system tools)']], default: 'baseline', hint: 'Kubernetes refuses pods that break the level. Start with baseline, move to restricted once your pods pass.' },
      ],
    },
    {
      legend: 'Size limits',
      optional: true,
      fields: [
        { id: 'quota', type: 'check', label: 'Limit the total size of the namespace (ResourceQuota)', default: true, hint: 'One team cannot use up the whole cluster.' },
        { id: 'qCpu', type: 'text', label: 'Total CPU that may be reserved', default: '4', hint: 'For example 4 (cores) or 2000m.', showIf: { field: 'quota', in: [true] } },
        { id: 'qMem', type: 'text', label: 'Total memory that may be reserved', default: '8Gi', hint: 'For example 8Gi.', showIf: { field: 'quota', in: [true] } },
        { id: 'qPods', type: 'text', label: 'Most pods', default: '30', hint: 'A whole number.', showIf: { field: 'quota', in: [true] } },
      ],
    },
    {
      legend: 'Defaults',
      optional: true,
      fields: [
        { id: 'lr', type: 'check', label: 'Give pods default resources (LimitRange)', default: true, hint: 'A container with no resources set gets these, so nothing runs without limits.' },
        { id: 'dCpu', type: 'text', label: 'Default CPU limit', default: '500m', showIf: { field: 'lr', in: [true] } },
        { id: 'dMem', type: 'text', label: 'Default memory limit', default: '256Mi', showIf: { field: 'lr', in: [true] } },
        { id: 'np', type: 'check', label: 'Block all incoming traffic by default (NetworkPolicy)', default: true, hint: 'Pods in this namespace accept nothing until you allow it. Needs a network add-on that enforces policies (Calico, Cilium).' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name']);
    if (v.quota) {
      if (!KS_CPU_RE.test(v.qCpu.trim())) e.qCpu = 'Write it like 4 or 2000m.';
      if (!KS_MEM_RE.test(v.qMem.trim())) e.qMem = 'Write it like 8Gi or 512Mi.';
      if (!ksInt(v.qPods, 1, 10000)) e.qPods = 'Use a whole number from 1 to 10000.';
    }
    if (v.lr) {
      if (!KS_CPU_RE.test(v.dCpu.trim())) e.dCpu = 'Write it like 500m or 1.';
      if (!KS_MEM_RE.test(v.dMem.trim())) e.dMem = 'Write it like 256Mi or 1Gi.';
    }
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const { lines, add } = ksFile();
    add('apiVersion: v1');
    add('kind: Namespace', 'A separate area of the cluster. Names only need to be unique inside it.');
    add('metadata:');
    add(`  name: ${n}`);
    add('  labels:', 'Pod Security Admission reads these labels.');
    add(`    pod-security.kubernetes.io/enforce: ${v.psa}`, 'Pods that break this level are REFUSED.');
    add('    pod-security.kubernetes.io/warn: restricted', 'Also print a warning when a pod would fail the strict level, so you can fix it ahead of time.');
    if (v.quota) {
      add('---');
      add('apiVersion: v1');
      add('kind: ResourceQuota', 'A cap on the namespace’s total use.');
      add('metadata:');
      add('  name: compute-quota');
      add(`  namespace: ${n}`);
      add('spec:');
      add('  hard:', 'The limits. New pods that would pass them are refused.');
      add(`    requests.cpu: ${ksJson(v.qCpu.trim())}`, 'Total CPU all pods together may reserve.');
      add(`    requests.memory: ${v.qMem.trim()}`, 'Total memory they may reserve.');
      add(`    pods: ${ksJson(v.qPods.trim())}`, 'The most pods.');
    }
    if (v.lr) {
      add('---');
      add('apiVersion: v1');
      add('kind: LimitRange', 'Defaults for containers that say nothing about resources.');
      add('metadata:');
      add('  name: default-limits');
      add(`  namespace: ${n}`);
      add('spec:');
      add('  limits:');
      add('    - type: Container');
      add('      default:', 'The limit given to a container that has none.');
      add(`        cpu: ${v.dCpu.trim()}`);
      add(`        memory: ${v.dMem.trim()}`);
      add('      defaultRequest:', 'The amount reserved for a container that asks for none. Half the limit is a fair guess.');
      add(`        cpu: ${ksCpuHalf(v.dCpu.trim())}`);
      add(`        memory: ${ksMemHalf(v.dMem.trim())}`);
    }
    if (v.np) {
      add('---');
      add('apiVersion: networking.k8s.io/v1');
      add('kind: NetworkPolicy', 'A firewall rule for pods.');
      add('metadata:');
      add('  name: default-deny-ingress');
      add(`  namespace: ${n}`);
      add('spec:');
      add('  podSelector: {}', 'An empty selector means EVERY pod in the namespace.');
      add('  policyTypes:');
      add('    - Ingress', 'Applies to incoming traffic. With no allow rules, nothing may come in. Add a policy for each connection you want.');
    }
    return [{ path: 'namespace.yaml', label: 'namespace.yaml', lines }];
  },

  zipName: () => 'k8s-namespace.zip',

  run(v) {
    const n = v.name.trim();
    return {
      where: KS_WHERE,
      commands: [
        { cmd: 'kubectl apply -f namespace.yaml', what: 'Creates the namespace and its limits.' },
        { cmd: `kubectl describe namespace ${n}`, what: 'Shows the quota, how much is used and the default limits.' },
        { cmd: `kubectl config set-context --current --namespace=${n}`, what: 'Makes ' + n + ' your default, so you can leave out -n.' },
        { cmd: 'kubectl get namespaces', what: 'Lists all namespaces.' },
      ],
      flags: [...KS_FLAGS, { flag: 'config set-context', meaning: 'Change settings of your current connection.' }, { flag: '--current', meaning: 'Use the connection you are using now.' }, { flag: '--namespace=NAME', meaning: 'The default namespace for later commands.' }],
    };
  },
};

function ksCpuHalf(c) {
  const m = ksQty(c) / 2;
  return `${Math.max(1, Math.round(m))}m`;
}
function ksMemHalf(q) {
  const m = /^(\d+)(Ki|Mi|Gi)$/.exec(q);
  const n = Math.max(1, Math.round(Number(m[1]) / 2));
  return `${n}${m[2]}`;
}

/* =====================================================================
   7. CronJob
   ===================================================================== */

const ksCron = {
  id: 'cronjob',
  label: 'CronJob',
  ready: true,
  title: 'CronJob',
  intro: 'Run a container on a schedule: backups, reports, clean-ups. Each run is a Job that starts, finishes and stops.',

  groups: [
    {
      legend: 'What to run',
      fields: [
        nameField('nightly-backup', 'Job name'),
        nsField,
        { id: 'image', type: 'text', label: 'Image', hint: 'Name and version tag. Not :latest.', default: 'myuser/backup:1.0' },
        { id: 'cmd', type: 'text', label: 'Command (optional)', hint: 'Words separated by spaces, such as python backup.py. Leave empty to use the image’s own command.', default: '' },
        { id: 'schedule', type: 'text', label: 'Schedule', hint: 'Five fields: minute hour day-of-month month day-of-week. "30 2 * * *" is 02:30 every day. Times use the time zone chosen below.', default: '30 2 * * *' },
        { id: 'tz', type: 'text', label: 'Time zone', hint: 'Which clock the schedule uses, such as Etc/UTC or Asia/Kolkata (a name from the tz database).', default: 'Etc/UTC' },
      ],
    },
    {
      legend: 'Behaviour',
      fields: [
        { id: 'conc', type: 'select', label: 'If the last run is still going', options: [['Forbid', 'Skip the new run (Forbid)'], ['Replace', 'Stop the old one, start the new (Replace)'], ['Allow', 'Run both at once (Allow)']], default: 'Forbid' },
        { id: 'retries', type: 'text', label: 'Retries after a failure', hint: 'How many times to try again before giving up on this run.', default: '2' },
        { id: 'deadline', type: 'text', label: 'Stop a run after (seconds)', hint: 'A run that takes longer is killed. 3600 is one hour.', default: '3600' },
        { id: 'keep', type: 'text', label: 'Finished runs to keep', hint: 'Kept so you can read their logs. Older ones are deleted.', default: '3' },
      ],
    },
    {
      legend: 'Resources and safety',
      fields: [...resFields('50m', '250m', '64Mi', '128Mi'), ...secFields],
    },
  ],

  validate(v) {
    const e = {};
    ksNameChecks(v, e, ['name']);
    if (v.name.trim().length > 52) e.name = 'A CronJob name can be at most 52 characters.';
    if (!KS_IMAGE_RE.test(v.image.trim()) || /:latest$/.test(v.image.trim())) e.image = 'Write name:tag, for example myuser/backup:1.0. The tag cannot be "latest".';
    if (v.cmd.trim() && !KS_CMD_RE.test(v.cmd.trim())) e.cmd = 'Use letters, digits, spaces and . _ / : = @ % + , ~ - only.';
    if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(v.tz.trim())) e.tz = 'Write a time zone name such as Etc/UTC or Asia/Kolkata.';
    const sch = v.schedule.trim();
    if (!KS_CRON_RE.test(sch) || !sch.split(/\s+/).every((f) => KS_CRONF_RE.test(f))) e.schedule = 'Write five fields of digits and * / , - separated by spaces, such as 30 2 * * *.';
    else {
      const r = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
      sch.split(/\s+/).forEach((f, i) => {
        for (const n of f.match(/\d+/g) || []) if (Number(n) < r[i][0] || Number(n) > r[i][1]) e.schedule = `${n} is out of range in field ${i + 1} (${r[i][0]} to ${r[i][1]}).`;
      });
    }
    if (!ksInt(v.retries, 0, 20)) e.retries = 'Use a number from 0 to 20.';
    if (!ksInt(v.deadline, 10, 86400)) e.deadline = 'Use a number of seconds from 10 to 86400.';
    if (!ksInt(v.keep, 0, 100)) e.keep = 'Use a number from 0 to 100.';
    ksResCheck(v, e);
    ksSecCheck(v, e);
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const ns = v.namespace.trim();
    const { lines, add } = ksFile();
    add('apiVersion: batch/v1', 'Jobs and CronJobs are in the batch group. The old v1beta1 was removed.');
    add('kind: CronJob', 'A Job that Kubernetes creates again and again, on a schedule.');
    add('metadata:');
    add(`  name: ${n}`);
    ksNsLine(add, ns);
    add('spec:');
    add(`  timeZone: ${ksJson(v.tz.trim())}`, 'Which clock the schedule uses. Without it Kubernetes uses the controller’s own time zone, which you may not know.');
    add(`  schedule: ${ksJson(v.schedule.trim())}`, 'When to run: minute, hour, day of month, month, day of week. A * means "every". Quoted, so YAML does not misread the stars.');
    add(`  concurrencyPolicy: ${v.conc}`, { Forbid: 'If the last run has not finished, skip this one.', Replace: 'Stop the old run and start the new one.', Allow: 'Let runs overlap. Only safe if the job can run twice at once.' }[v.conc]);
    add(`  successfulJobsHistoryLimit: ${v.keep.trim()}`, 'How many finished runs to keep, for their logs.');
    add(`  failedJobsHistoryLimit: ${v.keep.trim()}`, 'The same, for failed runs.');
    add('  jobTemplate:', 'The Job to create each time.');
    add('    spec:');
    add(`      backoffLimit: ${v.retries.trim()}`, 'How many times to retry a failed run.');
    add(`      activeDeadlineSeconds: ${v.deadline.trim()}`, 'Kill a run that takes longer than this, so a stuck job cannot run forever.');
    add('      template:');
    add('        spec:');
    add('          restartPolicy: OnFailure', 'Required for jobs: Never or OnFailure. "Always" (the default for pods) would never let a job finish.');
    add('          containers:');
    add(`            - name: ${n}`);
    add(`              image: ${v.image.trim()}`);
    if (v.cmd.trim()) {
      add('              command:', 'Replaces the image’s own command.');
      for (const w of v.cmd.trim().split(/\s+/)) add(`                - ${ksJson(w)}`);
    }
    ksResources(add, '              ', v);
    ksSecurity(add, '              ', v);
    if (v.roFs) {
      add('              volumeMounts:');
      add('                - name: tmp');
      add('                  mountPath: /tmp');
      add('          volumes:');
      add('            - name: tmp');
      add('              emptyDir: {}');
    }
    return [{ path: 'cronjob.yaml', label: 'cronjob.yaml', lines }];
  },

  zipName: () => 'k8s-cronjob.zip',

  run(v) {
    const n = v.name.trim();
    const f = ksNsFlag(v.namespace.trim());
    return {
      where: KS_WHERE,
      commands: [
        { cmd: 'kubectl apply -f cronjob.yaml', what: 'Creates the CronJob.' },
        { cmd: `kubectl get cronjob ${n}${f}`, what: 'Shows the schedule and when it last ran.' },
        { cmd: `kubectl create job ${n}-test --from=cronjob/${n}${f}`, what: 'Runs it once right now, to test, without waiting for the schedule.' },
        { cmd: `kubectl get jobs${f}`, what: 'Lists the runs and whether each completed.' },
        { cmd: `kubectl logs job/${n}-test${f}`, what: 'Prints what the test run wrote.' },
        { cmd: `kubectl delete job ${n}-test${f}`, what: 'Removes the test run.' },
      ],
      flags: [...KS_FLAGS, { flag: 'create job', meaning: 'Make a Job.' }, { flag: '--from=cronjob/NAME', meaning: 'Copy the Job blueprint from a CronJob.' }],
    };
  },
};

const KUBERNETES_TOOLS = [ksDeployment, ksService, ksIngress, ksConfig, ksHpa, ksNamespace, ksCron];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = { KUBERNETES_TOOLS };
