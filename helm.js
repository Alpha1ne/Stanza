'use strict';

/*
  helm.js — Helm chart generators.

    Chart (a complete chart: Chart.yaml, values.yaml, templates, install script)
    Values file (one override file per environment)

  Rules:
    - Every typed value is checked before it reaches the file.
    - The chart refuses to render without an image tag (no silent "latest").
    - Pods run as a normal user, with no extra powers.
    - No secret is ever written. Passwords belong in a Secret made outside the chart.
*/

const HM_NAME_RE = /^[a-z]([-a-z0-9]{0,40}[a-z0-9])?$/;
const HM_REPO_RE = /^([a-z0-9.-]+(:\d+)?\/)?[a-z0-9][a-z0-9._\/-]{0,100}$/;
const HM_TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const HM_SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const HM_HOST_RE = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?\.)+[a-z]{2,}$/;
const HM_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,100}$/;
const HM_CPU_RE = /^(\d+m|\d+(\.\d+)?)$/;
const HM_MEM_RE = /^\d+(Ki|Mi|Gi)$/;
const HM_NS_RE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;
const HM_DESC_RE = /^[A-Za-z0-9 .,()_'\/-]{0,120}$/;

const hmInt = (s, lo, hi) => /^\d{1,5}$/.test(String(s).trim()) && Number(s) >= lo && Number(s) <= hi;
const hmQty = (q) => {
  const m = /^(\d+(?:\.\d+)?)(m|Ki|Mi|Gi)?$/.exec(q);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return { m: n, Ki: n * 1024, Mi: n * 1048576, Gi: n * 1073741824 }[m[2]] || n * 1000;
};
const hmJson = (s) => JSON.stringify(String(s));

function hmFile() {
  const lines = [];
  const add = (t, n = null) => lines.push({ t, n });
  return { lines, add };
}

const HM_WHERE =
  'Run these in a terminal with helm and kubectl installed, and a cluster they can reach: a Linux VM (VM console or SSH) with minikube, kind or k3s, or your cloud cluster. Check first with: helm version and kubectl get nodes. Write the files in Notepad on your PC and copy the whole chart folder to the VM with SCP, for example: scp -r myapp user@vm-address:~/charts/.';

const HM_FLAGS = [
  { flag: 'helm lint', meaning: 'Check the chart for mistakes, without a cluster.' },
  { flag: 'helm template', meaning: 'Fill in the templates and print the YAML. Nothing is sent to the cluster.' },
  { flag: 'helm upgrade --install', meaning: 'Install the chart, or upgrade it if a release of that name exists. One command for both.' },
  { flag: '--namespace NAME', meaning: 'The namespace to install into.' },
  { flag: '--create-namespace', meaning: 'Make the namespace if it does not exist.' },
  { flag: '--atomic', meaning: 'If the upgrade fails, roll back by itself. Helm 4 renamed it --rollback-on-failure and treats --atomic as deprecated.' },
  { flag: '--wait', meaning: 'Wait until the pods are ready before reporting success. Helm 4 lets it take a strategy, and a bare --wait still works.' },
  { flag: '-f FILE', meaning: 'Read values from this file. They override the chart’s values.yaml. Later files win.' },
  { flag: '--set key=value', meaning: 'Override one value on the command line. Prefer -f for anything you want to keep.' },
  { flag: 'helm rollback', meaning: 'Go back to an earlier revision of a release.' },
];

const hmResFields = [
  { id: 'cpuReq', type: 'text', label: 'CPU to reserve', hint: 'For example 100m (a tenth of a core) or 1.', default: '100m' },
  { id: 'cpuLim', type: 'text', label: 'CPU limit', hint: 'The most CPU it may use. Not less than the reserve.', default: '500m' },
  { id: 'memReq', type: 'text', label: 'Memory to reserve', hint: 'For example 128Mi or 1Gi.', default: '128Mi' },
  { id: 'memLim', type: 'text', label: 'Memory limit', hint: 'The most memory it may use. Not less than the reserve.', default: '256Mi' },
];

function hmResCheck(v, e) {
  if (!HM_CPU_RE.test(v.cpuReq.trim())) e.cpuReq = 'Write it like 100m or 0.5 or 1.';
  if (!HM_CPU_RE.test(v.cpuLim.trim())) e.cpuLim = 'Write it like 500m or 1.';
  if (!HM_MEM_RE.test(v.memReq.trim())) e.memReq = 'Write it like 128Mi or 1Gi.';
  if (!HM_MEM_RE.test(v.memLim.trim())) e.memLim = 'Write it like 256Mi or 1Gi.';
  if (!e.cpuReq && !e.cpuLim && hmQty(v.cpuLim.trim()) < hmQty(v.cpuReq.trim())) e.cpuLim = 'The limit cannot be lower than the amount reserved.';
  if (!e.memReq && !e.memLim && hmQty(v.memLim.trim()) < hmQty(v.memReq.trim())) e.memLim = 'The limit cannot be lower than the amount reserved.';
}

/* =====================================================================
   1. Chart
   ===================================================================== */

const hmChart = {
  id: 'chart',
  label: 'Chart',
  ready: true,
  title: 'Helm chart',
  intro: 'A chart is a package of Kubernetes files with blanks in them. You fill the blanks from one values file, so the same chart installs a small dev copy or a big production one.',

  groups: [
    {
      legend: 'The chart',
      fields: [
        { id: 'name', type: 'text', label: 'Chart name', hint: 'Lowercase letters, digits and -, starting with a letter. It is also the folder name.', default: 'myapp' },
        { id: 'description', type: 'text', label: 'Description', hint: 'One line about what the chart installs.', default: 'My web application' },
        { id: 'version', type: 'text', label: 'Chart version', hint: 'The version of the chart itself. Three numbers, like 0.1.0. Raise it when you change the chart.', default: '0.1.0' },
        { id: 'appVersion', type: 'text', label: 'App version', hint: 'The version of the app inside, such as 1.0.0. Shown by helm list. It does not choose the image.', default: '1.0.0' },
      ],
    },
    {
      legend: 'Your app',
      fields: [
        { id: 'repo', type: 'text', label: 'Image name', hint: 'The image WITHOUT the tag, such as myuser/myapp. The tag goes in the values file.', default: 'myuser/myapp' },
        { id: 'tag', type: 'text', label: 'Image tag', hint: 'The version tag to install by default. Not latest: Kubernetes could not tell which version runs.', default: '1.0.0' },
        { id: 'port', type: 'text', label: 'Port the app listens on', hint: 'The port inside the container.', default: '8080' },
        { id: 'replicas', type: 'text', label: 'Copies (replicas)', hint: 'How many identical pods. Two or more keeps the app up during updates.', default: '2' },
      ],
    },
    {
      legend: 'Reaching it',
      fields: [
        { id: 'svcType', type: 'select', label: 'Service type', options: [['ClusterIP', 'Only inside the cluster (ClusterIP)'], ['NodePort', 'Also on a port of every node (NodePort)'], ['LoadBalancer', 'Cloud load balancer (LoadBalancer)']], default: 'ClusterIP' },
        { id: 'svcPort', type: 'text', label: 'Service port', hint: 'The port other things use. 80 is usual.', default: '80' },
        { id: 'ingress', type: 'check', label: 'Include an Ingress template', default: true, hint: 'A web address that routes to the app. It is OFF in values.yaml until you switch it on.' },
        { id: 'host', type: 'text', label: 'Host name', hint: 'The address visitors type, such as app.example.com.', default: 'app.example.com', showIf: { field: 'ingress', in: [true] } },
        { id: 'className', type: 'text', label: 'Ingress class', hint: 'Which controller handles it. Use your cluster’s class. nginx means ingress-nginx, which was retired in March 2026.', default: 'nginx', showIf: { field: 'ingress', in: [true] } },
      ],
    },
    {
      legend: 'Health and growth',
      optional: true,
      fields: [
        { id: 'probes', type: 'check', label: 'Add health checks (probes)', default: true, hint: 'Kubernetes asks the app "are you ready?". Without it, traffic arrives while the app is still starting.' },
        { id: 'probePath', type: 'text', label: 'Health address', hint: 'A path your app answers with a success code. It must exist, or the app is never ready.', default: '/healthz', showIf: { field: 'probes', in: [true] } },
        { id: 'hpa', type: 'check', label: 'Include autoscaling template', default: true, hint: 'Adds pods when the app is busy. OFF in values.yaml until you switch it on.' },
        { id: 'maxReplicas', type: 'text', label: 'Most copies when busy', hint: 'The autoscaler will never go above this.', default: '5', showIf: { field: 'hpa', in: [true] } },
      ],
    },
    { legend: 'Resources', fields: hmResFields },
    {
      legend: 'Safety',
      fields: [
        { id: 'uid', type: 'text', label: 'Numeric user to run as', hint: 'Stanza’s Dockerfiles use 10001 (nginx: 101, Node: 1000). It must match the user in your image.', default: '10001' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!HM_NAME_RE.test(v.name.trim())) e.name = 'Use lowercase letters, digits and - only, starting with a letter. Up to 42 characters.';
    if (!HM_DESC_RE.test(v.description.trim())) e.description = 'Use letters, digits and ordinary punctuation, up to 120 characters.';
    if (!HM_SEMVER_RE.test(v.version.trim())) e.version = 'Write three numbers, like 0.1.0.';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(v.appVersion.trim())) e.appVersion = 'Use letters, digits and . _ - only, like 1.0.0.';
    if (!HM_REPO_RE.test(v.repo.trim()) || /:/.test(v.repo.trim().split('/').pop())) e.repo = 'Write the image name without a tag, like myuser/myapp.';
    if (!HM_TAG_RE.test(v.tag.trim()) || v.tag.trim() === 'latest') e.tag = 'Write a version, like 1.0.0. It cannot be "latest".';
    if (!hmInt(v.port, 1, 65535)) e.port = 'Use a port number from 1 to 65535.';
    if (!hmInt(v.replicas, 1, 100)) e.replicas = 'Use a number from 1 to 100.';
    if (!hmInt(v.svcPort, 1, 65535)) e.svcPort = 'Use a port number from 1 to 65535.';
    if (v.ingress) {
      if (!HM_HOST_RE.test(v.host.trim())) e.host = 'Write a host name like app.example.com.';
      if (!/^[a-z0-9]([-a-z0-9.]{0,60}[a-z0-9])?$/.test(v.className.trim())) e.className = 'Use lowercase letters, digits, - and . only.';
    }
    if (v.probes && !HM_PATH_RE.test(v.probePath.trim())) e.probePath = 'Start with / and use letters, digits and . _ ~ / - only.';
    if (v.hpa && !hmInt(v.maxReplicas, 2, 200)) e.maxReplicas = 'Use a number from 2 to 200.';
    if (v.hpa && !e.maxReplicas && !e.replicas && Number(v.maxReplicas) < Number(v.replicas)) e.maxReplicas = 'This cannot be less than the number of copies.';
    hmResCheck(v, e);
    if (!hmInt(v.uid, 1, 65534)) e.uid = 'Use a number from 1 to 65534. Not 0: that is root.';
    return e;
  },

  build(v) {
    const n = v.name.trim();
    const dir = n + '/';
    const files = [];

    // ---- Chart.yaml
    {
      const { lines, add } = hmFile();
      add('apiVersion: v2', 'The chart format. v2 is for Helm 3 and later.');
      add(`name: ${n}`, 'The chart’s name. Templates read it as .Chart.Name.');
      add(`description: ${hmJson(v.description.trim())}`, 'One line shown by helm search and helm show chart.');
      add('type: application', '"application" means it installs things. The other kind, "library", only shares templates.');
      add(`version: ${v.version.trim()}`, 'The version of THIS CHART. Raise it every time you change the chart.');
      add(`appVersion: ${hmJson(v.appVersion.trim())}`, 'The version of the app inside. Quoted so 1.10 stays text. It is only a label: the image tag comes from values.yaml.');
      files.push({ path: dir + 'Chart.yaml', label: 'Chart.yaml', lines });
    }

    // ---- values.yaml
    {
      const { lines, add } = hmFile();
      add('# The default settings. Anything here can be changed at install time with -f or --set.');
      add('replicaCount: ' + v.replicas.trim(), 'How many pods. Ignored when autoscaling is switched on, because the autoscaler decides.');
      add('');
      add('image:', 'Which container image to run.');
      add(`  repository: ${v.repo.trim()}`, 'The image name, without a tag.');
      add(`  tag: ${hmJson(v.tag.trim())}`, 'The version tag. Quoted so 1.10 does not become 1.1. The chart refuses to install if this is empty.');
      add('  pullPolicy: IfNotPresent', 'Download the image only if the node does not have it. Safe with fixed tags.');
      add('');
      add('imagePullSecrets: []', 'Names of registry Secrets, for a private image. For example: [{name: my-registry}].');
      add('');
      add(`containerPort: ${v.port.trim()}`, 'The port the app listens on inside the container.');
      add('');
      add('service:', 'The Service: a steady address in front of the pods.');
      add(`  type: ${v.svcType}`, 'ClusterIP: only inside the cluster. NodePort and LoadBalancer also open it to the outside.');
      add(`  port: ${v.svcPort.trim()}`, 'The port other things use to reach the Service.');
      if (v.ingress) {
        add('');
        add('ingress:', 'A web address that routes to the Service.');
        add('  enabled: false', 'Off by default. Switch on with --set ingress.enabled=true, or in a values file.');
        add(`  className: ${v.className.trim()}`, 'Which ingress controller handles it.');
        add(`  host: ${v.host.trim()}`, 'The address visitors type.');
        add('  tlsSecretName: ""', 'Name of a TLS Secret for https. Leave empty for plain http.');
      }
      if (v.hpa) {
        add('');
        add('autoscaling:', 'Adds and removes pods by itself, based on CPU.');
        add('  enabled: false', 'Off by default. It needs metrics-server in the cluster.');
        add(`  minReplicas: ${v.replicas.trim()}`, 'Never fewer than this.');
        add(`  maxReplicas: ${v.maxReplicas.trim()}`, 'Never more than this.');
        add('  targetCPUUtilizationPercentage: 70', 'Add pods when the average CPU use passes 70% of the amount reserved.');
      }
      if (v.probes) {
        add('');
        add('probes:', 'Health checks.');
        add('  enabled: true', 'Turn them off only to debug.');
        add(`  path: ${v.probePath.trim()}`, 'The address Kubernetes asks. It must answer with a success code.');
      }
      add('');
      add('resources:', 'How much CPU and memory each pod needs and may use.');
      add('  requests:', 'RESERVED for the pod. The scheduler uses it to pick a node.');
      add(`    cpu: ${v.cpuReq.trim()}`, '1000m is one core. 100m is a tenth of a core.');
      add(`    memory: ${v.memReq.trim()}`, 'Mi = mebibytes.');
      add('  limits:', 'The most the pod may use.');
      add(`    cpu: ${v.cpuLim.trim()}`, 'Above this the pod is slowed down.');
      add(`    memory: ${v.memLim.trim()}`, 'Above this the pod is killed (OOMKilled).');
      add('');
      add('securityContext:', 'Limits what the process may do.');
      add('  runAsNonRoot: true', 'Refuse to start if the container would run as root.');
      add(`  runAsUser: ${v.uid.trim()}`, 'A numeric user. It must match the user in your image.');
      add('  allowPrivilegeEscalation: false', 'The process cannot gain more rights than it started with.');
      add('  capabilities:', 'Linux splits root’s powers into "capabilities".');
      add('    drop: ["ALL"]', 'Remove all of them.');
      add('  seccompProfile:', 'Limits which system calls the process may make.');
      add('    type: RuntimeDefault', 'Use the container runtime’s standard filter. The Restricted Pod Security level requires it.');
      files.push({ path: dir + 'values.yaml', label: 'values.yaml', lines });
    }

    // ---- templates/_helpers.tpl
    {
      const { lines, add } = hmFile();
      add('{{/* Names and labels used by every template. Files starting with _ make no objects. */}}');
      add('');
      add(`{{- define "${n}.fullname" -}}`, '"define" makes a reusable named piece. The {{- trims blank space before it.');
      add('{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}', 'release name + chart name, cut to 63 characters (the Kubernetes limit), with no trailing dash. A release is one install of a chart.');
      add('{{- end }}', 'Ends the define.');
      add('');
      add(`{{- define "${n}.selectorLabels" -}}`, 'The labels that tie a Deployment to its pods and a Service to its pods. They must never change after the first install.');
      add('app.kubernetes.io/name: {{ .Chart.Name }}', 'The standard label for the app’s name.');
      add('app.kubernetes.io/instance: {{ .Release.Name }}', 'Tells two installs of the same chart apart.');
      add('{{- end }}');
      add('');
      add(`{{- define "${n}.labels" -}}`, 'Labels put on every object, for people and tools to search by.');
      add(`{{ include "${n}.selectorLabels" . }}`, 'Start with the selector labels.');
      add('app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}', '| quote wraps the value in quotes, so 1.10 stays text.');
      add('app.kubernetes.io/managed-by: {{ .Release.Service }}', 'Says "Helm made this".');
      add('helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}', 'Which chart and version made the object.');
      add('{{- end }}');
      files.push({ path: dir + 'templates/_helpers.tpl', label: '_helpers.tpl', lines });
    }

    // ---- templates/deployment.yaml
    {
      const { lines, add } = hmFile();
      add('apiVersion: apps/v1', 'Deployments live in the "apps" group.');
      add('kind: Deployment', 'Keep a set number of pods running and update them safely.');
      add('metadata:');
      add(`  name: {{ include "${n}.fullname" . }}`, '"include" pastes a named piece from _helpers.tpl. The "." passes it everything it needs.');
      add('  labels:');
      add(`    {{- include "${n}.labels" . | nindent 4 }}`, '| nindent 4 starts a new line and indents every line by 4 spaces. YAML needs the right indent.');
      add('spec:');
      if (v.hpa) {
        add('  {{- if not .Values.autoscaling.enabled }}', 'Only write replicas when the autoscaler is OFF. Otherwise the autoscaler owns the count.');
        add('  replicas: {{ .Values.replicaCount }}', '.Values is your values.yaml. This reads replicaCount.');
        add('  {{- end }}', 'Ends the if.');
      } else add('  replicas: {{ .Values.replicaCount }}', '.Values is your values.yaml. This reads replicaCount.');
      add('  selector:');
      add('    matchLabels:');
      add(`      {{- include "${n}.selectorLabels" . | nindent 6 }}`, 'Which pods belong to this Deployment.');
      add('  strategy:');
      add('    rollingUpdate:', 'Replace pods a few at a time.');
      add('      maxUnavailable: 0', 'Never remove an old pod before a new one is ready.');
      add('      maxSurge: 1', 'May run one extra pod while updating.');
      add('  template:');
      add('    metadata:');
      add('      labels:');
      add(`        {{- include "${n}.selectorLabels" . | nindent 8 }}`, 'Every pod gets these labels. They must include the selector labels above.');
      add('    spec:');
      add('      {{- with .Values.imagePullSecrets }}', '"with" runs its block only when the value is not empty.');
      add('      imagePullSecrets:');
      add('        {{- toYaml . | nindent 8 }}', 'toYaml turns a value back into YAML text. The "." is now the list itself.');
      add('      {{- end }}');
      add('      containers:');
      add('        - name: {{ .Chart.Name }}');
      add('          image: "{{ .Values.image.repository }}:{{ required "image.tag is required: set it in values.yaml or with --set image.tag=1.0.0" .Values.image.tag }}"', '"required" stops the install with this message when the tag is empty. That prevents an accidental untagged (latest) image.');
      add('          imagePullPolicy: {{ .Values.image.pullPolicy }}');
      add('          ports:');
      add('            - name: http', 'A name for the port, so probes and Services can say "http" instead of a number.');
      add('              containerPort: {{ .Values.containerPort }}');
      if (v.probes) {
        add('          {{- if .Values.probes.enabled }}');
        add('          readinessProbe:', 'Traffic is sent only after this passes.');
        add('            httpGet:');
        add('              path: {{ .Values.probes.path }}');
        add('              port: http');
        add('            periodSeconds: 10');
        add('          livenessProbe:', 'If this keeps failing, the container is restarted.');
        add('            httpGet:');
        add('              path: {{ .Values.probes.path }}');
        add('              port: http');
        add('            initialDelaySeconds: 15', 'Wait before the first check, so a slow start is not mistaken for a hang.');
        add('            periodSeconds: 20');
        add('          {{- end }}');
      }
      add('          resources:');
      add('            {{- toYaml .Values.resources | nindent 12 }}', 'Copies the whole resources block from values.yaml.');
      add('          securityContext:');
      add('            {{- toYaml .Values.securityContext | nindent 12 }}', 'Copies the whole securityContext block from values.yaml.');
      files.push({ path: dir + 'templates/deployment.yaml', label: 'deployment.yaml', lines });
    }

    // ---- templates/service.yaml
    {
      const { lines, add } = hmFile();
      add('apiVersion: v1', 'Services are in the core group, which is just "v1".');
      add('kind: Service', 'A steady address in front of the pods.');
      add('metadata:');
      add(`  name: {{ include "${n}.fullname" . }}`);
      add('  labels:');
      add(`    {{- include "${n}.labels" . | nindent 4 }}`);
      add('spec:');
      add('  type: {{ .Values.service.type }}');
      add('  ports:');
      add('    - port: {{ .Values.service.port }}', 'The port of the Service.');
      add('      targetPort: http', 'The pod’s port, by the NAME given in the Deployment.');
      add('      protocol: TCP');
      add('  selector:');
      add(`    {{- include "${n}.selectorLabels" . | nindent 4 }}`, 'Send traffic to pods with these labels.');
      files.push({ path: dir + 'templates/service.yaml', label: 'service.yaml', lines });
    }

    // ---- templates/ingress.yaml
    if (v.ingress) {
      const { lines, add } = hmFile();
      add('{{- if .Values.ingress.enabled }}', 'Make an Ingress only when it is switched on.');
      add('apiVersion: networking.k8s.io/v1', 'The current Ingress version.');
      add('kind: Ingress', 'Routes web requests to a Service, by host name and path.');
      add('metadata:');
      add(`  name: {{ include "${n}.fullname" . }}`);
      add('  labels:');
      add(`    {{- include "${n}.labels" . | nindent 4 }}`);
      add('spec:');
      add('  ingressClassName: {{ .Values.ingress.className }}', 'Which controller handles it.');
      add('  {{- if .Values.ingress.tlsSecretName }}', 'Add https only when a certificate Secret is named.');
      add('  tls:');
      add('    - hosts:');
      add('        - {{ .Values.ingress.host | quote }}');
      add('      secretName: {{ .Values.ingress.tlsSecretName }}');
      add('  {{- end }}');
      add('  rules:');
      add('    - host: {{ .Values.ingress.host | quote }}', 'The address visitors type.');
      add('      http:');
      add('        paths:');
      add('          - path: /');
      add('            pathType: Prefix', 'Required. Prefix: / matches every path.');
      add('            backend:');
      add('              service:');
      add(`                name: {{ include "${n}.fullname" . }}`, 'The Service made by service.yaml.');
      add('                port:');
      add('                  number: {{ .Values.service.port }}');
      add('{{- end }}');
      files.push({ path: dir + 'templates/ingress.yaml', label: 'ingress.yaml', lines });
    }

    // ---- templates/hpa.yaml
    if (v.hpa) {
      const { lines, add } = hmFile();
      add('{{- if .Values.autoscaling.enabled }}', 'Make an autoscaler only when it is switched on.');
      add('apiVersion: autoscaling/v2', 'The current autoscaling version.');
      add('kind: HorizontalPodAutoscaler', 'Adds and removes pods by itself.');
      add('metadata:');
      add(`  name: {{ include "${n}.fullname" . }}`);
      add('  labels:');
      add(`    {{- include "${n}.labels" . | nindent 4 }}`);
      add('spec:');
      add('  scaleTargetRef:', 'What to scale.');
      add('    apiVersion: apps/v1');
      add('    kind: Deployment');
      add(`    name: {{ include "${n}.fullname" . }}`);
      add('  minReplicas: {{ .Values.autoscaling.minReplicas }}');
      add('  maxReplicas: {{ .Values.autoscaling.maxReplicas }}');
      add('  metrics:');
      add('    - type: Resource');
      add('      resource:');
      add('        name: cpu');
      add('        target:');
      add('          type: Utilization');
      add('          averageUtilization: {{ .Values.autoscaling.targetCPUUtilizationPercentage }}', 'A percent of the CPU REQUEST. It needs the pods to have a CPU request.');
      add('{{- end }}');
      files.push({ path: dir + 'templates/hpa.yaml', label: 'hpa.yaml', lines });
    }

    // ---- templates/NOTES.txt
    {
      const { lines, add } = hmFile();
      add('{{ .Chart.Name }} {{ .Chart.AppVersion }} is installed as "{{ .Release.Name }}" in namespace "{{ .Release.Namespace }}".', 'Helm prints this after an install. Use it to tell the user what to do next.');
      add('');
      add('See the pods:');
      add('  kubectl get pods -n {{ .Release.Namespace }} -l app.kubernetes.io/instance={{ .Release.Name }}');
      add('');
      add('Try it from your machine:');
      add(`  kubectl port-forward -n {{ .Release.Namespace }} service/{{ include "${n}.fullname" . }} 8080:{{ .Values.service.port }}`);
      add('  then open http://localhost:8080');
      files.push({ path: dir + 'templates/NOTES.txt', label: 'NOTES.txt', lines });
    }

    // ---- .helmignore
    {
      const { lines, add } = hmFile();
      add('# Files helm package leaves out of the chart.');
      add('.git/', 'Git history is not part of a chart.');
      add('.gitignore');
      add('*.swp', 'Editor temporary files.');
      add('*.bak');
      add('*.tmp');
      add('.DS_Store');
      add('values-*.yaml', 'Per-environment values stay next to the chart, not inside the package.');
      files.push({ path: dir + '.helmignore', label: '.helmignore', lines });
    }

    // ---- helm-install.sh
    {
      const { lines, add } = hmFile();
      add('#!/usr/bin/env bash', 'Run this file with bash.');
      add('set -euo pipefail', 'Stop at the first error, treat unset variables as errors, and fail a pipe if any part fails.');
      add('');
      add('# Run from inside the chart folder:   bash helm-install.sh');
      add('# Change the release or namespace without editing:   RELEASE=shop NAMESPACE=prod bash helm-install.sh');
      add(`RELEASE="\${RELEASE:-${n}}"`, 'The name of this install. Use the chart name unless you install it twice.');
      add('NAMESPACE="${NAMESPACE:-default}"', 'Where to install.');
      add('');
      add('echo "1/3 Checking the chart..."');
      add('helm lint .', 'Reports mistakes in the chart, without a cluster.');
      add('');
      add('echo "2/3 Filling in the templates..."');
      add('helm template "$RELEASE" . --namespace "$NAMESPACE" > /dev/null', 'Renders the YAML to check the templates work. Output is thrown away.');
      add('');
      add('echo "3/3 Installing..."');
      add('helm upgrade --install "$RELEASE" . \\', 'Install, or upgrade if it already exists.');
      add('  --namespace "$NAMESPACE" --create-namespace \\', 'Make the namespace if it is missing.');
      add('  --atomic --wait --timeout 5m', 'Wait up to 5 minutes for the pods to be ready. If it fails, roll back by itself.');
      add('');
      add('helm status "$RELEASE" --namespace "$NAMESPACE"', 'Shows what was installed, and the NOTES.');
      files.push({ path: dir + 'helm-install.sh', label: 'helm-install.sh', lines });
    }

    return files;
  },

  zipName: () => 'helm-chart.zip',

  run(v) {
    const n = v.name.trim();
    return {
      where: HM_WHERE,
      commands: [
        { cmd: `cd ${n}`, what: 'Go into the chart folder.' },
        { cmd: 'helm lint .', what: 'Checks the chart for mistakes. "0 chart(s) failed" is good.' },
        { cmd: `helm template ${n} . | less`, what: 'Prints the YAML Helm would send, so you can read it. Nothing is installed.' },
        { cmd: `helm upgrade --install ${n} . --namespace default --create-namespace --atomic --wait`, what: 'Installs the chart, or upgrades it. Rolls back by itself on failure.' },
        { cmd: `helm list --namespace default`, what: 'Lists installed releases and their revision numbers.' },
        { cmd: `helm upgrade ${n} . --reuse-values --set image.tag=1.0.1 --namespace default`, what: 'Changes one value (the image tag) and upgrades.' },
        { cmd: `helm rollback ${n} 1 --namespace default`, what: 'Goes back to revision 1.' },
        { cmd: `helm uninstall ${n} --namespace default`, what: 'Removes everything the release created.' },
      ],
      flags: HM_FLAGS,
    };
  },
};

/* =====================================================================
   2. Values file
   ===================================================================== */

const hmValues = {
  id: 'values',
  label: 'Values file',
  ready: true,
  title: 'Values file for one environment',
  intro: 'A values file overrides the chart’s defaults. Keep one per environment (dev, staging, prod) and use the same chart everywhere. Only write what is different.',

  groups: [
    {
      legend: 'Environment',
      fields: [
        { id: 'env', type: 'select', label: 'Environment', options: [['dev', 'dev'], ['staging', 'staging'], ['prod', 'prod']], default: 'prod' },
        { id: 'release', type: 'text', label: 'Release name', hint: 'The name used at install time. Usually the chart name.', default: 'myapp' },
        { id: 'namespace', type: 'text', label: 'Namespace', hint: 'Where to install this environment.', default: 'prod' },
      ],
    },
    {
      legend: 'What is different here',
      fields: [
        { id: 'tag', type: 'text', label: 'Image tag', hint: 'The version to run in this environment. Not latest.', default: '1.0.0' },
        { id: 'replicas', type: 'text', label: 'Copies (replicas)', hint: 'More in prod, fewer in dev.', default: '3' },
        { id: 'ingress', type: 'check', label: 'Switch the Ingress on', default: true },
        { id: 'host', type: 'text', label: 'Host name', hint: 'The address for this environment, such as app.example.com.', default: 'app.example.com', showIf: { field: 'ingress', in: [true] } },
        { id: 'tls', type: 'text', label: 'TLS Secret name (optional)', hint: 'A Secret holding the certificate, for https. Leave empty for http. cert-manager can make it for you.', default: '', showIf: { field: 'ingress', in: [true] } },
        { id: 'hpa', type: 'check', label: 'Switch autoscaling on', default: false, hint: 'The chart must include the autoscaling template.' },
        { id: 'minReplicas', type: 'text', label: 'Fewest copies', default: '3', showIf: { field: 'hpa', in: [true] } },
        { id: 'maxReplicas', type: 'text', label: 'Most copies', default: '10', showIf: { field: 'hpa', in: [true] } },
      ],
    },
    { legend: 'Resources', fields: hmResFields.map((f) => ({ ...f, default: { cpuReq: '250m', cpuLim: '1', memReq: '256Mi', memLim: '512Mi' }[f.id] })) },
  ],

  validate(v) {
    const e = {};
    if (!HM_NAME_RE.test(v.release.trim())) e.release = 'Use lowercase letters, digits and - only.';
    if (!HM_NS_RE.test(v.namespace.trim())) e.namespace = 'Use lowercase letters, digits and - only.';
    if (!HM_TAG_RE.test(v.tag.trim()) || v.tag.trim() === 'latest') e.tag = 'Write a version, like 1.0.0. It cannot be "latest".';
    if (!hmInt(v.replicas, 1, 100)) e.replicas = 'Use a number from 1 to 100.';
    if (v.ingress) {
      if (!HM_HOST_RE.test(v.host.trim())) e.host = 'Write a host name like app.example.com.';
      if (v.tls.trim() && !/^[a-z0-9]([-a-z0-9.]{0,60}[a-z0-9])?$/.test(v.tls.trim())) e.tls = 'Use lowercase letters, digits, - and . only, or leave it empty.';
    }
    if (v.hpa) {
      if (!hmInt(v.minReplicas, 1, 100)) e.minReplicas = 'Use a number from 1 to 100.';
      if (!hmInt(v.maxReplicas, 2, 200)) e.maxReplicas = 'Use a number from 2 to 200.';
      if (!e.minReplicas && !e.maxReplicas && Number(v.maxReplicas) < Number(v.minReplicas)) e.maxReplicas = 'This cannot be less than the fewest copies.';
    }
    hmResCheck(v, e);
    return e;
  },

  build(v) {
    const { lines, add } = hmFile();
    add(`# Settings for ${v.env}. Only what differs from the chart's values.yaml. Later -f files win.`);
    add(`replicaCount: ${v.replicas.trim()}`, 'Overrides the default number of pods. Ignored while autoscaling is on.');
    add('');
    add('image:', 'Only the keys you write are replaced. The rest of "image" keeps its default.');
    add(`  tag: ${hmJson(v.tag.trim())}`, 'The exact version to run here. Quoted so 1.10 stays text.');
    if (v.ingress) {
      add('');
      add('ingress:');
      add('  enabled: true', 'Switch the Ingress on for this environment.');
      add(`  host: ${v.host.trim()}`, 'The address visitors type here.');
      if (v.tls.trim()) add(`  tlsSecretName: ${v.tls.trim()}`, 'The Secret holding the certificate, so the site uses https.');
    }
    if (v.hpa) {
      add('');
      add('autoscaling:');
      add('  enabled: true', 'Let the autoscaler decide the number of pods.');
      add(`  minReplicas: ${v.minReplicas.trim()}`, 'Never fewer than this.');
      add(`  maxReplicas: ${v.maxReplicas.trim()}`, 'Never more than this.');
    }
    add('');
    add('resources:', 'Replaces the whole block only for the keys written. Both requests and limits are given, so nothing is left unlimited.');
    add('  requests:');
    add(`    cpu: ${v.cpuReq.trim()}`);
    add(`    memory: ${v.memReq.trim()}`);
    add('  limits:');
    add(`    cpu: ${v.cpuLim.trim()}`);
    add(`    memory: ${v.memLim.trim()}`);
    return [{ path: `values-${v.env}.yaml`, label: `values-${v.env}.yaml`, lines }];
  },

  zipName: (v) => `helm-values-${v.env}.zip`,

  run(v) {
    const r = v.release.trim();
    const ns = v.namespace.trim();
    const f = `values-${v.env}.yaml`;
    return {
      where: HM_WHERE,
      commands: [
        { cmd: `helm template ${r} ./${r} -f ${f} | less`, what: 'Prints the YAML with this file’s values filled in. Read it before installing.' },
        { cmd: `helm diff upgrade ${r} ./${r} -f ${f} -n ${ns}`, what: 'Shows what would change. It needs the helm-diff plugin: helm plugin install https://github.com/databus23/helm-diff.' },
        { cmd: `helm upgrade --install ${r} ./${r} -f ${f} --namespace ${ns} --create-namespace --atomic --wait`, what: 'Installs or upgrades with this environment’s values. Rolls back by itself on failure.' },
        { cmd: `helm get values ${r} -n ${ns}`, what: 'Shows the values you gave this release.' },
        { cmd: `helm get values ${r} -n ${ns} --all`, what: 'Shows every value in use, defaults included.' },
      ],
      flags: HM_FLAGS,
    };
  },
};

const HELM_TOOLS = [hmChart, hmValues];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = { HELM_TOOLS };
