'use strict';

/*
  monitoring.js — Prometheus, Alertmanager and Grafana generators.

    Prometheus (prometheus.yml) · Alert rules · Alertmanager ·
    Grafana (data source + dashboard) · Full stack (Docker Compose)

  Rules every generator follows:
    - Every typed value is checked before it reaches the file.
    - Pinned image tags, never "latest".
    - Web ports are published on 127.0.0.1 only.
    - No password or webhook address is ever typed here or written to a file.
      Secrets are read from files, and a small script makes those files with
      a hidden prompt.
*/

const MN_HOST_RE = /^([a-zA-Z0-9]([-a-zA-Z0-9]*[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([-a-zA-Z0-9]*[a-zA-Z0-9])?)*$/;
const MN_NAME_RE = /^[a-z][a-z0-9_-]{0,40}$/;
const MN_METRIC_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]{0,100}$/;
const MN_LABEL_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,50}$/;
const MN_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,100}$/;
const MN_DUR_RE = /^[1-9]\d{0,3}(s|m|h)$/;
const MN_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const MN_URL_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~\/-]*)?$/;
const MN_TITLE_RE = /^[A-Za-z0-9 ._()\/-]{1,60}$/;

const mnJson = (s) => JSON.stringify(String(s));
const mnInt = (s, lo, hi) => /^\d{1,6}$/.test(String(s).trim()) && Number(s) >= lo && Number(s) <= hi;

// The images the full stack uses. Tags age: raise them from time to time.
const MN_IMG = {
  prometheus: 'prom/prometheus:v3.17.0',
  alertmanager: 'prom/alertmanager:v0.35.1',
  grafana: 'grafana/grafana:13.4.0',
  node: 'prom/node-exporter:v1.13.1',
};

function mnFile() {
  const lines = [];
  const add = (t, n = null) => lines.push({ t, n });
  return { lines, add };
}

function mnTargets(text) {
  return String(text).split('\n').map((s) => s.trim()).filter(Boolean);
}

function mnTargetCheck(text) {
  const t = mnTargets(text);
  if (!t.length) return 'Write at least one target, like node1:9100.';
  for (const x of t) {
    const m = /^(.+):(\d{1,5})$/.exec(x);
    if (!m || !MN_HOST_RE.test(m[1]) || Number(m[2]) < 1 || Number(m[2]) > 65535) return `"${x}" is not host:port. Write it like node1:9100 or 10.0.0.5:9100.`;
  }
  if (new Set(t).size !== t.length) return 'A target appears twice.';
  return null;
}

const MN_WHERE =
  'Run these on a Linux machine (VM console or SSH) where Prometheus is installed, or use the Full stack generator to run everything in Docker. Write the files in Notepad on your PC and copy them with SCP, for example: scp prometheus.yml user@vm-address:~/monitoring/.';

const MN_FLAGS = [
  { flag: 'promtool check config', meaning: 'Check prometheus.yml (and the rule files it lists) for mistakes, without starting Prometheus.' },
  { flag: 'promtool check rules', meaning: 'Check an alert rules file, including that each expression is valid PromQL.' },
  { flag: 'amtool check-config', meaning: 'Check an Alertmanager file for mistakes.' },
  { flag: '--config.file', meaning: 'Which prometheus.yml to read.' },
  { flag: '--storage.tsdb.retention.time', meaning: 'How long to keep data, such as 15d. The default is 15 days.' },
  { flag: '--web.listen-address', meaning: 'Where the web page listens. 127.0.0.1:9090 keeps it private to this machine.' },
];

/* =====================================================================
   Builders shared by several generators
   ===================================================================== */

function mnPromLines(o) {
  const { lines, add } = mnFile();
  add('global:', 'Settings for every job unless a job says otherwise.');
  add(`  scrape_interval: ${o.interval}`, 'How often Prometheus collects numbers from each target.');
  add(`  evaluation_interval: ${o.interval}`, 'How often it checks the alert rules.');
  add('  external_labels:', 'Labels added to every alert and to data sent elsewhere. They say where an alert came from.');
  add(`    monitor: ${mnJson(o.monitor)}`);
  if (o.alertmanager) {
    add('');
    add('alerting:', 'Where to send alerts.');
    add('  alertmanagers:');
    add('    - static_configs:');
    add('        - targets:');
    add(`            - ${o.alertmanager}`, 'The Alertmanager address, host:port. It decides who gets told, and when.');
  }
  if (o.rules) {
    add('');
    add('rule_files:', 'Files with alert rules. Wildcards are allowed.');
    add(`  - ${o.rules}`, 'Prometheus reads these and fires alerts when an expression is true.');
  }
  add('');
  add('scrape_configs:', 'The list of jobs. A job is a group of things to collect numbers from.');
  if (o.self) {
    add('  - job_name: prometheus', 'The job name becomes the "job" label on every number from it.');
    add('    static_configs:', 'A fixed list of targets.');
    add('      - targets:');
    add(`          - ${o.selfTarget}`, 'Prometheus watches itself. Useful to see it is healthy.');
  }
  if (o.node) {
    add('  - job_name: node', 'Machine numbers (CPU, memory, disk) from node_exporter.');
    add('    static_configs:');
    add('      - targets:');
    for (const t of o.nodeTargets) add(`          - ${t}`, 'node_exporter listens on port 9100 by default.');
  }
  if (o.app) {
    add(`  - job_name: ${o.appName}`, 'Your own application.');
    if (o.appPath !== '/metrics') add(`    metrics_path: ${o.appPath}`, 'The path Prometheus fetches. The default is /metrics.');
    add('    static_configs:');
    add('      - targets:');
    for (const t of o.appTargets) add(`          - ${t}`, 'host:port of the app. It must serve numbers in Prometheus format at the path above.');
  }
  if (o.k8s) {
    add('  - job_name: kubernetes-pods', 'Finds pods by itself, so you do not list them.');
    add('    kubernetes_sd_configs:', 'Service discovery: ask Kubernetes what exists.');
    add('      - role: pod', 'Look at every pod.');
    add('    relabel_configs:', 'Rules that filter and rename the discovered targets.');
    add('      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]', 'Look at the pod annotation prometheus.io/scrape.');
    add('        action: keep', 'Keep only pods where it matches the regex below. All others are ignored.');
    add('        regex: "true"', 'Pods opt in with the annotation prometheus.io/scrape: "true".');
    add('      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]');
    add('        action: replace');
    add('        target_label: __metrics_path__', 'The path to fetch.');
    add('        regex: (.+)', 'Only when the annotation is set. Otherwise /metrics stays.');
    add('      - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]');
    add('        action: replace');
    add('        target_label: __address__', 'The address to fetch from.');
    add('        regex: ([^:]+)(?::\\d+)?;(\\d+)', 'Take the pod IP and the port from the annotation.');
    add('        replacement: $1:$2');
    add('      - source_labels: [__meta_kubernetes_namespace]');
    add('        target_label: namespace', 'Keep the namespace as a label, to search by.');
    add('      - source_labels: [__meta_kubernetes_pod_name]');
    add('        target_label: pod');
  }
  return lines;
}

const MN_RULES = {
  down: { label: 'Target is down', def: true },
  cpu: { label: 'High CPU', def: true },
  mem: { label: 'High memory', def: true },
  disk: { label: 'Disk filling up', def: true },
  errors: { label: 'High error rate', def: false },
  latency: { label: 'Slow responses', def: false },
  crash: { label: 'Pod restarting (Kubernetes)', def: false },
};

function mnRuleLines(o) {
  const { lines, add } = mnFile();
  add('groups:', 'Rules are organised in groups. A group is evaluated together.');
  add(`  - name: ${o.group}`, 'The group name.');
  add('    rules:');
  const rule = (name, expr, dur, sev, summary, desc, notes) => {
    add(`      - alert: ${name}`, notes.alert);
    add(`        expr: ${expr}`, notes.expr);
    add(`        for: ${dur}`, 'It must stay true this long before the alert fires. That filters out short spikes.');
    add('        labels:', 'Labels are used by Alertmanager to route the alert.');
    add(`          severity: ${sev}`, 'critical: wake someone. warning: look in working hours.');
    add('        annotations:', 'Text for people, shown in the message.');
    add(`          summary: ${mnJson(summary)}`);
    add(`          description: ${mnJson(desc)}`, '{{ $labels.instance }} and {{ $value }} are filled in when the alert fires.');
  };
  if (o.down) rule('TargetDown', 'up == 0', o.downFor, 'critical', 'Target {{ $labels.job }} {{ $labels.instance }} is down', '{{ $labels.instance }} has not answered a scrape for {{ $labels.job }} for ' + o.downFor + '.', {
    alert: 'The alert name. It appears in messages.',
    expr: '"up" is 1 when the last scrape worked and 0 when it failed. This catches anything that stopped answering.',
  });
  if (o.cpu) rule('HighCpu', `100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100) > ${o.cpuAt}`, o.cpuFor, 'warning', 'High CPU on {{ $labels.instance }}', 'CPU use is {{ printf "%.0f" $value }}% on {{ $labels.instance }}.', {
    alert: 'Fires when a machine is busy for a long time.',
    expr: 'Idle time per second over 5 minutes, turned into a "percent busy". The threshold is your number.',
  });
  if (o.mem) rule('HighMemory', `(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100 > ${o.memAt}`, o.memFor, 'warning', 'High memory on {{ $labels.instance }}', 'Memory use is {{ printf "%.0f" $value }}% on {{ $labels.instance }}.', {
    alert: 'Fires when a machine is running out of memory.',
    expr: 'Memory in use, as a percent. "Available" counts memory the system could free, so it is fairer than "free".',
  });
  if (o.disk) rule('DiskFillingUp', `(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"}) * 100 < ${o.diskAt}`, o.diskFor, 'warning', 'Disk almost full on {{ $labels.instance }}', '{{ $labels.mountpoint }} on {{ $labels.instance }} has {{ printf "%.0f" $value }}% free.', {
    alert: 'Fires when a disk has little space left.',
    expr: 'Percent FREE on each real disk. The fstype filter leaves out temporary and read-only file systems, which are always full.',
  });
  if (o.errors) rule('HighErrorRate', `sum by (job) (rate(${o.reqMetric}{${o.codeLabel}=~"5.."}[5m])) / sum by (job) (rate(${o.reqMetric}[5m])) * 100 > ${o.errAt}`, o.errFor, 'critical', 'High error rate in {{ $labels.job }}', '{{ printf "%.1f" $value }}% of requests to {{ $labels.job }} are failing with a 5xx code.', {
    alert: 'Fires when many requests fail.',
    expr: 'Failed requests (status 5xx) divided by all requests, as a percent. rate() turns a growing counter into "per second".',
  });
  if (o.latency) rule('SlowResponses', `histogram_quantile(0.95, sum by (le, job) (rate(${o.histMetric}[5m]))) > ${o.latAt}`, o.latFor, 'warning', 'Slow responses in {{ $labels.job }}', '95% of requests to {{ $labels.job }} finish in under {{ printf "%.2f" $value }} seconds, which is slower than your limit.', {
    alert: 'Fires when the slowest 5% of requests are too slow.',
    expr: 'The 95th percentile: 95 of every 100 requests were faster than this many seconds. It needs a histogram metric ending in _bucket.',
  });
  if (o.crash) rule('PodRestarting', 'increase(kube_pod_container_status_restarts_total[15m]) > 3', '5m', 'warning', 'Pod {{ $labels.namespace }}/{{ $labels.pod }} keeps restarting', 'The container {{ $labels.container }} restarted {{ printf "%.0f" $value }} times in 15 minutes.', {
    alert: 'Fires when a pod is crash-looping.',
    expr: 'How many times a container restarted in 15 minutes. It needs kube-state-metrics in the cluster.',
  });
  return lines;
}

/* =====================================================================
   1. prometheus.yml
   ===================================================================== */

const mnProm = {
  id: 'prometheus',
  label: 'Prometheus',
  ready: true,
  title: 'Prometheus configuration',
  intro: 'Prometheus collects numbers (metrics) from your machines and apps every few seconds, and stores them so you can graph them and alert on them. This file says what to collect from.',

  groups: [
    {
      legend: 'How it runs',
      fields: [
        { id: 'interval', type: 'select', label: 'Collect every', options: [['15s', '15 seconds (the usual)'], ['30s', '30 seconds'], ['1m', '1 minute']], default: '15s' },
        { id: 'monitor', type: 'text', label: 'Name of this monitoring setup', hint: 'A label added to every alert, such as home-lab or prod. It says where an alert came from.', default: 'home-lab' },
      ],
    },
    {
      legend: 'What to watch',
      fields: [
        { id: 'self', type: 'check', label: 'Prometheus itself', default: true, hint: 'To see that Prometheus is healthy.' },
        { id: 'node', type: 'check', label: 'Machines (node_exporter)', default: true, hint: 'CPU, memory and disk of each Linux machine. Run node_exporter on each one.' },
        { id: 'nodeTargets', type: 'area', label: 'Machines, one per line', hint: 'host:port. node_exporter uses port 9100.', default: 'localhost:9100', showIf: { field: 'node', in: [true] } },
        { id: 'app', type: 'check', label: 'Your own application', default: false, hint: 'An app that serves metrics in Prometheus format.' },
        { id: 'appName', type: 'text', label: 'Job name', hint: 'Lowercase letters, digits, _ and -.', default: 'myapp', showIf: { field: 'app', in: [true] } },
        { id: 'appTargets', type: 'area', label: 'App addresses, one per line', hint: 'host:port.', default: 'myapp:8080', showIf: { field: 'app', in: [true] } },
        { id: 'appPath', type: 'text', label: 'Metrics path', hint: 'Where the app serves its metrics. /metrics is the usual.', default: '/metrics', showIf: { field: 'app', in: [true] } },
        { id: 'k8s', type: 'check', label: 'Kubernetes pods (by annotation)', default: false, hint: 'Prometheus must run inside the cluster. Pods opt in with prometheus.io/scrape: "true".' },
      ],
    },
    {
      legend: 'Alerts',
      optional: true,
      fields: [
        { id: 'rules', type: 'check', label: 'Load alert rules', default: true, hint: 'Make the rules file with the Alert rules generator.' },
        { id: 'rulePath', type: 'text', label: 'Rules path', hint: 'Where the rules file sits, as Prometheus sees it. A * matches many files.', default: '/etc/prometheus/rules/*.yml', showIf: { field: 'rules', in: [true] } },
        { id: 'am', type: 'check', label: 'Send alerts to Alertmanager', default: true },
        { id: 'amTarget', type: 'text', label: 'Alertmanager address', hint: 'host:port. Alertmanager uses port 9093.', default: 'alertmanager:9093', showIf: { field: 'am', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!/^[A-Za-z0-9 ._-]{1,40}$/.test(v.monitor.trim())) e.monitor = 'Use letters, digits, spaces and . _ - only.';
    if (v.node) { const m = mnTargetCheck(v.nodeTargets); if (m) e.nodeTargets = m; }
    if (v.app) {
      if (!MN_NAME_RE.test(v.appName.trim())) e.appName = 'Use lowercase letters, digits, _ and - only, starting with a letter.';
      const m = mnTargetCheck(v.appTargets); if (m) e.appTargets = m;
      if (!MN_PATH_RE.test(v.appPath.trim())) e.appPath = 'Start with / and use letters, digits and . _ ~ / - only.';
    }
    if (v.rules && !/^\/[A-Za-z0-9._*\/-]{1,100}$/.test(v.rulePath.trim())) e.rulePath = 'Write a path starting with /, like /etc/prometheus/rules/*.yml.';
    if (v.am) {
      const m = /^(.+):(\d{1,5})$/.exec(v.amTarget.trim());
      if (!m || !MN_HOST_RE.test(m[1]) || Number(m[2]) < 1 || Number(m[2]) > 65535) e.amTarget = 'Write host:port, like alertmanager:9093.';
    }
    if (!v.self && !v.node && !v.app && !v.k8s) e.self = 'Choose at least one thing to watch.';
    return e;
  },

  build(v) {
    const lines = mnPromLines({
      interval: v.interval, monitor: v.monitor.trim(), self: v.self, selfTarget: 'localhost:9090',
      node: v.node, nodeTargets: v.node ? mnTargets(v.nodeTargets) : [],
      app: v.app, appName: v.appName.trim(), appPath: v.appPath.trim(), appTargets: v.app ? mnTargets(v.appTargets) : [],
      k8s: v.k8s, rules: v.rules ? v.rulePath.trim() : '', alertmanager: v.am ? v.amTarget.trim() : '',
    });
    return [{ path: 'prometheus.yml', label: 'prometheus.yml', lines }];
  },

  zipName: () => 'prometheus.zip',

  run() {
    return {
      where: MN_WHERE,
      commands: [
        { cmd: 'promtool check config prometheus.yml', what: 'Checks the file, and the rule files it lists, for mistakes. "SUCCESS" is good.' },
        { cmd: 'prometheus --config.file=prometheus.yml --storage.tsdb.retention.time=15d --web.listen-address=127.0.0.1:9090', what: 'Starts Prometheus, keeping 15 days of data, reachable only from this machine. Open http://localhost:9090.' },
        { cmd: 'curl -s localhost:9090/api/v1/targets | head -c 600', what: 'Lists what Prometheus is scraping and whether each target is up.' },
        { cmd: 'curl -s -X POST localhost:9090/-/reload', what: 'Reloads the file without a restart. It only works if Prometheus was started with --web.enable-lifecycle, which is off by default for safety.' },
      ],
      flags: MN_FLAGS,
    };
  },
};

/* =====================================================================
   2. Alert rules
   ===================================================================== */

const mnRules = {
  id: 'alerts',
  label: 'Alert rules',
  ready: true,
  title: 'Alert rules',
  intro: 'A rule is a yes-or-no question asked of your numbers every few seconds, such as "is any machine above 85% CPU?". When the answer stays yes for long enough, an alert fires and Alertmanager tells someone.',

  groups: [
    {
      legend: 'Which alerts',
      fields: [
        { id: 'group', type: 'text', label: 'Group name', hint: 'Lowercase letters, digits, _ and -.', default: 'basic-alerts' },
        { id: 'down', type: 'check', label: MN_RULES.down.label, default: true, hint: 'Something stopped answering.' },
        { id: 'downFor', type: 'text', label: 'Down for', hint: 'How long it must stay down. Like 2m or 5m.', default: '2m', showIf: { field: 'down', in: [true] } },
        { id: 'cpu', type: 'check', label: MN_RULES.cpu.label, default: true },
        { id: 'cpuAt', type: 'text', label: 'CPU above (percent)', default: '85', showIf: { field: 'cpu', in: [true] } },
        { id: 'cpuFor', type: 'text', label: 'For', hint: 'How long it must stay above.', default: '10m', showIf: { field: 'cpu', in: [true] } },
        { id: 'mem', type: 'check', label: MN_RULES.mem.label, default: true },
        { id: 'memAt', type: 'text', label: 'Memory above (percent)', default: '90', showIf: { field: 'mem', in: [true] } },
        { id: 'memFor', type: 'text', label: 'For', default: '10m', showIf: { field: 'mem', in: [true] } },
        { id: 'disk', type: 'check', label: MN_RULES.disk.label, default: true },
        { id: 'diskAt', type: 'text', label: 'Free space below (percent)', default: '15', showIf: { field: 'disk', in: [true] } },
        { id: 'diskFor', type: 'text', label: 'For', default: '10m', showIf: { field: 'disk', in: [true] } },
      ],
    },
    {
      legend: 'Your application',
      optional: true,
      fields: [
        { id: 'errors', type: 'check', label: MN_RULES.errors.label, default: false, hint: 'Needs a counter of requests with a status code label, such as http_requests_total.' },
        { id: 'reqMetric', type: 'text', label: 'Requests metric', hint: 'The name of your request counter.', default: 'http_requests_total', showIf: { field: 'errors', in: [true] } },
        { id: 'codeLabel', type: 'text', label: 'Status code label', hint: 'The label that holds the HTTP code. Often "status" or "code".', default: 'status', showIf: { field: 'errors', in: [true] } },
        { id: 'errAt', type: 'text', label: 'Errors above (percent)', default: '5', showIf: { field: 'errors', in: [true] } },
        { id: 'errFor', type: 'text', label: 'For', default: '5m', showIf: { field: 'errors', in: [true] } },
        { id: 'latency', type: 'check', label: MN_RULES.latency.label, default: false, hint: 'Needs a histogram of request time, with _bucket in its name.' },
        { id: 'histMetric', type: 'text', label: 'Duration histogram metric', default: 'http_request_duration_seconds_bucket', showIf: { field: 'latency', in: [true] } },
        { id: 'latAt', type: 'text', label: 'Slower than (seconds)', hint: 'The 95th percentile above this fires the alert.', default: '1', showIf: { field: 'latency', in: [true] } },
        { id: 'latFor', type: 'text', label: 'For', default: '10m', showIf: { field: 'latency', in: [true] } },
        { id: 'crash', type: 'check', label: MN_RULES.crash.label, default: false, hint: 'Needs kube-state-metrics in your cluster.' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!MN_NAME_RE.test(v.group.trim())) e.group = 'Use lowercase letters, digits, _ and - only, starting with a letter.';
    const dur = (id) => { if (!MN_DUR_RE.test(v[id].trim())) e[id] = 'Write a time like 30s, 5m or 1h.'; };
    const pct = (id) => { if (!/^\d{1,3}(\.\d+)?$/.test(v[id].trim()) || Number(v[id]) <= 0 || Number(v[id]) > 100) e[id] = 'Write a number above 0 up to 100.'; };
    if (v.down) dur('downFor');
    if (v.cpu) { pct('cpuAt'); dur('cpuFor'); }
    if (v.mem) { pct('memAt'); dur('memFor'); }
    if (v.disk) { pct('diskAt'); dur('diskFor'); }
    if (v.errors) {
      if (!MN_METRIC_RE.test(v.reqMetric.trim())) e.reqMetric = 'Use letters, digits, _ and : only.';
      if (!MN_LABEL_RE.test(v.codeLabel.trim())) e.codeLabel = 'Use letters, digits and _ only.';
      pct('errAt'); dur('errFor');
    }
    if (v.latency) {
      if (!MN_METRIC_RE.test(v.histMetric.trim()) || !/_bucket$/.test(v.histMetric.trim())) e.histMetric = 'A histogram metric ends in _bucket, like http_request_duration_seconds_bucket.';
      if (!/^\d{1,3}(\.\d+)?$/.test(v.latAt.trim()) || Number(v.latAt) <= 0) e.latAt = 'Write a number above 0.';
      dur('latFor');
    }
    if (!v.down && !v.cpu && !v.mem && !v.disk && !v.errors && !v.latency && !v.crash) e.down = 'Choose at least one alert.';
    return e;
  },

  build(v) {
    const lines = mnRuleLines({
      group: v.group.trim(), down: v.down, downFor: v.downFor.trim(), cpu: v.cpu, cpuAt: v.cpuAt.trim(), cpuFor: v.cpuFor.trim(),
      mem: v.mem, memAt: v.memAt.trim(), memFor: v.memFor.trim(), disk: v.disk, diskAt: v.diskAt.trim(), diskFor: v.diskFor.trim(),
      errors: v.errors, reqMetric: v.reqMetric.trim(), codeLabel: v.codeLabel.trim(), errAt: v.errAt.trim(), errFor: v.errFor.trim(),
      latency: v.latency, histMetric: v.histMetric.trim(), latAt: v.latAt.trim(), latFor: v.latFor.trim(), crash: v.crash,
    });
    return [{ path: 'rules/alerts.yml', label: 'rules/alerts.yml', lines }];
  },

  zipName: () => 'alert-rules.zip',

  run() {
    return {
      where: MN_WHERE,
      commands: [
        { cmd: 'promtool check rules rules/alerts.yml', what: 'Checks the file and every expression. "SUCCESS: N rules found" is good.' },
        { cmd: 'curl -s localhost:9090/api/v1/rules | head -c 600', what: 'Shows the rules Prometheus loaded and whether each is firing.' },
        { cmd: 'curl -s localhost:9090/api/v1/alerts | head -c 600', what: 'Lists alerts that are pending or firing right now.' },
      ],
      flags: MN_FLAGS,
    };
  },
};

/* =====================================================================
   3. Alertmanager
   ===================================================================== */

function mnAmLines(o) {
  const { lines, add } = mnFile();
  add('global:', 'Settings shared by every receiver.');
  add('  resolve_timeout: 5m', 'If an alert stops being sent, treat it as resolved after this long.');
  if (o.kind === 'email') {
    add(`  smtp_smarthost: ${mnJson(o.smarthost)}`, 'Your mail server, host:port.');
    add(`  smtp_from: ${mnJson(o.from)}`, 'The sender address.');
    add(`  smtp_auth_username: ${mnJson(o.user)}`, 'The mail account.');
    add('  smtp_auth_password_file: /etc/alertmanager/secrets/smtp_password', 'The password is read from a FILE, so it is never written here. The script below makes the file with a hidden prompt.');
    add('  smtp_require_tls: true', 'Refuse to send mail without encryption.');
  }
  add('');
  add('route:', 'The decision tree: which alerts go to whom, and how they are bundled.');
  add(`  receiver: ${o.receiverName}`, 'Where alerts go unless a rule below says otherwise.');
  add(`  group_by: [${o.groupBy.join(', ')}]`, 'Alerts that share these labels are sent in ONE message, so ten alerts are not ten messages.');
  add(`  group_wait: ${o.groupWait}`, 'Wait this long for more alerts of the same group before the first message.');
  add(`  group_interval: ${o.groupInterval}`, 'Wait this long before telling about NEW alerts added to a group already sent.');
  add(`  repeat_interval: ${o.repeat}`, 'Remind again after this long if the alert is still firing.');
  if (o.critical) {
    add('  routes:', 'Special cases. The first one that matches wins.');
    add('    - matchers:', 'Which alerts this applies to.');
    add('        - severity="critical"', 'Alerts labelled critical by the rules.');
    add(`      receiver: ${o.receiverName}`, 'Same receiver here. Change it to page someone.');
    add(`      repeat_interval: ${o.criticalRepeat}`, 'Remind more often about critical alerts.');
  }
  if (o.inhibit) {
    add('');
    add('inhibit_rules:', 'Rules that silence one alert when another, more important one is firing.');
    add('  - source_matchers:', 'If an alert matching this is firing...');
    add('      - severity="critical"');
    add('    target_matchers:', '...do not also send alerts matching this.');
    add('      - severity="warning"');
    add('    equal: [alertname, instance]', 'Only when they are about the same alert and machine. A critical CPU alert hides the warning CPU alert.');
  }
  add('');
  add('receivers:', 'The people or places that get messages.');
  add(`  - name: ${o.receiverName}`);
  if (o.kind === 'email') {
    add('    email_configs:');
    add(`      - to: ${mnJson(o.to)}`, 'Who gets the email.');
    add('        send_resolved: true', 'Also send a message when the problem is fixed.');
  } else if (o.kind === 'slack') {
    add('    slack_configs:');
    add('      - api_url_file: /etc/alertmanager/secrets/slack_webhook', 'The Slack webhook address is read from a FILE. The address works like a password: anyone with it can post to your channel. The script below makes the file with a hidden prompt.');
    add(`        channel: ${mnJson(o.channel)}`, 'Which channel to post in.');
    add('        send_resolved: true', 'Also post when the problem is fixed.');
    add('        title: \'{{ .CommonLabels.alertname }} ({{ .Status }})\'', 'The message title. {{ }} blanks are filled in from the alert.');
    add('        text: \'{{ range .Alerts }}{{ .Annotations.summary }}\\n{{ end }}\'', 'The body: one line per alert, from the "summary" in your rules.');
  } else {
    add('    webhook_configs:', 'Send alerts as JSON to a web address, for your own tool.');
    add(`      - url: ${mnJson(o.url)}`, 'Where to send them. Use https.');
    add('        send_resolved: true');
  }
  return lines;
}

function mnAmScript(kind) {
  const { lines, add } = mnFile();
  const file = kind === 'email' ? 'smtp_password' : 'slack_webhook';
  const what = kind === 'email' ? 'the mail account password' : 'the Slack webhook address';
  add('#!/usr/bin/env bash', 'Run this file with bash.');
  add('set -euo pipefail', 'Stop at the first error and treat unset variables as errors.');
  add('');
  add('# Makes the secret file Alertmanager reads. Nothing you type is shown or saved in your history.');
  add('umask 077', 'New files are readable only by you.');
  add('mkdir -p secrets', 'The folder for secret files. Keep it out of Git.');
  add('');
  add(`read -rs -p "Enter ${what}: " value`, '-s hides what you type. -r keeps backslashes as they are. The answer goes in a variable, never on a command line, where other users could see it.');
  add('echo', 'A new line, because the hidden prompt does not print one.');
  add('[ -n "$value" ] || { echo "Nothing entered." >&2; exit 1; }', 'Stop if you pressed Enter by mistake.');
  add(`printf '%s' "$value" > secrets/${file}`, 'printf writes the value with no extra new line at the end, so it does not become part of the secret.');
  add('unset value', 'Forget it.');
  add('');
  add(`echo "Saved secrets/${file}. Add secrets/ to .gitignore."`);
  return lines;
}

const mnAlertmanager = {
  id: 'alertmanager',
  label: 'Alertmanager',
  ready: true,
  title: 'Alertmanager configuration',
  intro: 'Prometheus decides WHEN something is wrong. Alertmanager decides WHO is told, bundles repeated alerts into one message, and stays quiet when something bigger is already broken. Passwords and webhook addresses are read from files, never written here.',

  groups: [
    {
      legend: 'Where messages go',
      fields: [
        { id: 'kind', type: 'select', label: 'Send alerts by', options: [['email', 'Email'], ['slack', 'Slack'], ['webhook', 'A web address (webhook)']], default: 'email' },
        { id: 'recv', type: 'text', label: 'Receiver name', hint: 'Any short name. Letters, digits, _ and -.', default: 'team', },
        { id: 'to', type: 'text', label: 'Send to', hint: 'The email address that should get alerts.', default: 'oncall@example.com', showIf: { field: 'kind', in: ['email'] } },
        { id: 'from', type: 'text', label: 'Send from', hint: 'The sender address.', default: 'alerts@example.com', showIf: { field: 'kind', in: ['email'] } },
        { id: 'smarthost', type: 'text', label: 'Mail server (host:port)', hint: 'For example smtp.example.com:587.', default: 'smtp.example.com:587', showIf: { field: 'kind', in: ['email'] } },
        { id: 'user', type: 'text', label: 'Mail account', hint: 'The login for the mail server. Its password is asked for by the script, not here.', default: 'alerts@example.com', showIf: { field: 'kind', in: ['email'] } },
        { id: 'channel', type: 'text', label: 'Slack channel', hint: 'Like #alerts. The webhook address is asked for by the script, not here.', default: '#alerts', showIf: { field: 'kind', in: ['slack'] } },
        { id: 'url', type: 'text', label: 'Webhook address', hint: 'An https address of your own tool. Do not use one with a secret key inside it.', default: 'https://hooks.example.com/alerts', showIf: { field: 'kind', in: ['webhook'] } },
      ],
    },
    {
      legend: 'How messages are bundled',
      fields: [
        { id: 'groupBy', type: 'text', label: 'Bundle alerts by', hint: 'Label names, separated by commas. alertname, job puts alerts of one kind and job in one message.', default: 'alertname, job' },
        { id: 'groupWait', type: 'text', label: 'Wait before the first message', hint: 'Lets related alerts arrive together.', default: '30s' },
        { id: 'groupInterval', type: 'text', label: 'Wait before more of the same group', default: '5m' },
        { id: 'repeat', type: 'text', label: 'Remind again after', hint: 'For alerts that are still firing.', default: '4h' },
        { id: 'critical', type: 'check', label: 'Remind more often about critical alerts', default: true },
        { id: 'criticalRepeat', type: 'text', label: 'Critical reminder every', default: '1h', showIf: { field: 'critical', in: [true] } },
        { id: 'inhibit', type: 'check', label: 'Hide a warning when its critical alert fires', default: true, hint: 'One message instead of two about the same thing.' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!MN_NAME_RE.test(v.recv.trim())) e.recv = 'Use lowercase letters, digits, _ and - only, starting with a letter.';
    if (v.kind === 'email') {
      if (!MN_EMAIL_RE.test(v.to.trim())) e.to = 'Write an email address.';
      if (!MN_EMAIL_RE.test(v.from.trim())) e.from = 'Write an email address.';
      const m = /^(.+):(\d{1,5})$/.exec(v.smarthost.trim());
      if (!m || !MN_HOST_RE.test(m[1]) || Number(m[2]) < 1 || Number(m[2]) > 65535) e.smarthost = 'Write host:port, like smtp.example.com:587.';
      if (!/^[A-Za-z0-9._%+@-]{1,80}$/.test(v.user.trim())) e.user = 'Use letters, digits and . _ % + @ - only.';
    }
    if (v.kind === 'slack' && !/^#[a-z0-9_-]{1,80}$/.test(v.channel.trim())) e.channel = 'Write a channel like #alerts.';
    if (v.kind === 'webhook') {
      if (!/^https:\/\//.test(v.url.trim()) || !MN_URL_RE.test(v.url.trim())) e.url = 'Write an https address, like https://hooks.example.com/alerts.';
      else if (/[?@]/.test(v.url.trim())) e.url = 'Do not put a key or login inside the address.';
    }
    const labels = v.groupBy.split(',').map((s) => s.trim()).filter(Boolean);
    if (!labels.length || labels.some((l) => !MN_LABEL_RE.test(l))) e.groupBy = 'Write label names like alertname, job.';
    for (const id of ['groupWait', 'groupInterval', 'repeat']) if (!MN_DUR_RE.test(v[id].trim())) e[id] = 'Write a time like 30s, 5m or 4h.';
    if (v.critical && !MN_DUR_RE.test(v.criticalRepeat.trim())) e.criticalRepeat = 'Write a time like 30m or 1h.';
    return e;
  },

  build(v) {
    const lines = mnAmLines({
      kind: v.kind, receiverName: v.recv.trim(), to: v.to.trim(), from: v.from.trim(), smarthost: v.smarthost.trim(), user: v.user.trim(),
      channel: v.channel.trim(), url: v.url.trim(), groupBy: v.groupBy.split(',').map((s) => s.trim()).filter(Boolean),
      groupWait: v.groupWait.trim(), groupInterval: v.groupInterval.trim(), repeat: v.repeat.trim(),
      critical: v.critical, criticalRepeat: v.criticalRepeat.trim(), inhibit: v.inhibit,
    });
    const files = [{ path: 'alertmanager.yml', label: 'alertmanager.yml', lines }];
    if (v.kind !== 'webhook') files.push({ path: 'make-secret.sh', label: 'make-secret.sh', lines: mnAmScript(v.kind) });
    return files;
  },

  zipName: () => 'alertmanager.zip',

  run(v) {
    const cmds = [{ cmd: 'amtool check-config alertmanager.yml', what: 'Checks the file for mistakes. "SUCCESS" is good. (It also checks that the secret file exists.)' }];
    if (v.kind !== 'webhook') cmds.unshift({ cmd: 'bash make-secret.sh', what: 'Asks for the password or webhook address with a hidden prompt, and saves it to secrets/. Run it once, before Alertmanager.' });
    cmds.push({ cmd: 'alertmanager --config.file=alertmanager.yml --web.listen-address=127.0.0.1:9093', what: 'Starts Alertmanager, reachable only from this machine.' });
    cmds.push({ cmd: 'amtool alert add alertname=TestAlert severity=warning --annotation=summary="This is a test" --alertmanager.url=http://localhost:9093', what: 'Sends a test alert, to see that a message arrives.' });
    return { where: MN_WHERE, commands: cmds, flags: MN_FLAGS };
  },
};

/* =====================================================================
   4. Grafana
   ===================================================================== */

function mnDsLines(o) {
  const { lines, add } = mnFile();
  add('apiVersion: 1', 'The format of provisioning files. Always 1.');
  add('');
  add('datasources:', 'The databases Grafana reads from.');
  add(`  - name: ${o.name}`, 'The name shown in Grafana.');
  add('    type: prometheus', 'What kind of data source this is.');
  add('    uid: prometheus', 'A fixed ID. The dashboard files refer to the data source by this ID, so it must not change.');
  add('    access: proxy', 'Grafana’s server talks to Prometheus, not your browser. That keeps Prometheus private.');
  add(`    url: ${o.url}`, 'Where Prometheus is, as seen from Grafana.');
  add('    isDefault: true', 'Use this one for new panels.');
  add('    editable: false', 'Changes must be made in this file, not in the web page. Then the file stays the truth.');
  add('    jsonData:');
  add(`      timeInterval: ${o.interval}`, 'Tells Grafana how often Prometheus collects, so graphs do not ask for finer detail than exists.');
  return lines;
}

const MN_PANELS = {
  up: { title: 'Targets up', expr: 'sum(up)', type: 'stat', desc: 'How many targets answered their last scrape.' },
  cpu: { title: 'CPU use (%)', expr: '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)', type: 'timeseries', desc: 'Percent busy, per machine.' },
  mem: { title: 'Memory use (%)', expr: '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100', type: 'timeseries', desc: 'Percent of memory in use, per machine.' },
  disk: { title: 'Disk free (%)', expr: '(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"}) * 100', type: 'timeseries', desc: 'Percent free, per disk.' },
  rate: { title: 'Requests per second', expr: 'sum by (job) (rate(http_requests_total[5m]))', type: 'timeseries', desc: 'How busy your app is. Needs an http_requests_total counter.' },
  err: { title: 'Error rate (%)', expr: 'sum by (job) (rate(http_requests_total{status=~"5.."}[5m])) / sum by (job) (rate(http_requests_total[5m])) * 100', type: 'timeseries', desc: 'Share of failing requests. Needs http_requests_total with a status label.' },
};

function mnDashboard(o) {
  const panels = [];
  let id = 1;
  let x = 0;
  let y = 0;
  for (const key of ['up', 'cpu', 'mem', 'disk', 'rate', 'err']) {
    if (!o[key]) continue;
    const p = MN_PANELS[key];
    const stat = p.type === 'stat';
    const w = stat ? 6 : 12;
    if (x + w > 24) { x = 0; y += 8; }
    panels.push({
      id: id++,
      type: p.type,
      title: p.title,
      description: p.desc,
      datasource: { type: 'prometheus', uid: 'prometheus' },
      gridPos: { h: stat ? 4 : 8, w, x, y },
      targets: [{ refId: 'A', expr: p.expr, legendFormat: stat ? '' : '{{instance}}{{job}}' }],
    });
    x += w;
    if (stat) { /* stats share a row */ }
  }
  return {
    title: o.title,
    uid: o.uid,
    schemaVersion: 42,
    version: 1,
    editable: false,
    refresh: '30s',
    time: { from: 'now-6h', to: 'now' },
    tags: ['stanza'],
    panels,
  };
}

const mnGrafana = {
  id: 'grafana',
  label: 'Grafana',
  ready: true,
  title: 'Grafana data source and dashboard',
  intro: 'Grafana draws your Prometheus numbers as graphs. These files set it up by themselves when it starts, so nobody has to click through the web page, and the setup is kept in Git.',

  groups: [
    {
      legend: 'Data source',
      fields: [
        { id: 'dsName', type: 'text', label: 'Data source name', hint: 'The name shown in Grafana.', default: 'Prometheus' },
        { id: 'dsUrl', type: 'text', label: 'Prometheus address', hint: 'As seen from Grafana. In Docker Compose this is http://prometheus:9090.', default: 'http://prometheus:9090' },
        { id: 'interval', type: 'select', label: 'Prometheus collects every', options: [['15s', '15 seconds'], ['30s', '30 seconds'], ['1m', '1 minute']], default: '15s' },
      ],
    },
    {
      legend: 'Dashboard',
      fields: [
        { id: 'title', type: 'text', label: 'Dashboard title', default: 'Overview' },
        { id: 'up', type: 'check', label: 'Targets up', default: true },
        { id: 'cpu', type: 'check', label: 'CPU use', default: true },
        { id: 'mem', type: 'check', label: 'Memory use', default: true },
        { id: 'disk', type: 'check', label: 'Disk free', default: true },
        { id: 'rate', type: 'check', label: 'Requests per second (your app)', default: false },
        { id: 'err', type: 'check', label: 'Error rate (your app)', default: false },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!MN_TITLE_RE.test(v.dsName.trim())) e.dsName = 'Use letters, digits, spaces and . _ ( ) / - only.';
    if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(v.dsUrl.trim())) e.dsUrl = 'Write an address like http://prometheus:9090, with no path and no login.';
    if (!MN_TITLE_RE.test(v.title.trim())) e.title = 'Use letters, digits, spaces and . _ ( ) / - only.';
    if (!v.up && !v.cpu && !v.mem && !v.disk && !v.rate && !v.err) e.up = 'Choose at least one panel.';
    return e;
  },

  build(v) {
    const ds = mnDsLines({ name: v.dsName.trim(), url: v.dsUrl.trim(), interval: v.interval });
    const prov = mnFile();
    prov.add('apiVersion: 1');
    prov.add('');
    prov.add('providers:', 'Tells Grafana to load dashboards from a folder.');
    prov.add('  - name: stanza', 'A name for this group of dashboards.');
    prov.add('    folder: ""', 'The Grafana folder to show them in. Empty is the top level.');
    prov.add('    type: file', 'Read dashboards from files.');
    prov.add('    disableDeletion: true', 'Dashboards cannot be deleted in the web page. The files are the truth.');
    prov.add('    allowUiUpdates: false', 'Changes made in the web page are not kept. Edit the file instead.');
    prov.add('    options:');
    prov.add('      path: /var/lib/grafana/dashboards', 'Where the JSON files are inside the Grafana container.');
    const uid = 'stanza-' + v.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    const dash = mnDashboard({ ...v, title: v.title.trim(), uid });
    const json = JSON.stringify(dash, null, 2).split('\n');
    const notes = [
      [/^  "title":/, 'The dashboard’s title.'],
      [/^  "uid":/, 'A fixed id, so links to this dashboard keep working.'],
      [/^  "editable":/, 'false: cannot be edited in the web page.'],
      [/^  "refresh":/, 'How often the page reloads its numbers.'],
      [/^  "time":/, 'The time range shown at first: the last 6 hours.'],
      [/^  "panels":/, 'The boxes on the page. Each one is a graph or a number.'],
      [/^      "type":/, 'stat: one big number. timeseries: a line graph.'],
      [/^      "title":/, 'The title above the panel.'],
      [/^      "gridPos":/, 'Where it sits on a grid 24 wide: size (w, h) and position (x, y).'],
      [/^      "targets":/, 'The questions asked of Prometheus.'],
      [/^          "expr":/, 'The PromQL question. See the PromQL reference page.'],
      [/^          "legendFormat":/, 'The label for each line. {{instance}} is replaced by the machine name.'],
    ];
    const seen = new Set();
    const lines = json.map((t) => {
      const hit = notes.find(([re]) => re.test(t));
      if (hit && !seen.has(String(hit[0]) + (hit[0].source.startsWith('^      ') ? t : ''))) {
        // Note the first line of each kind only, so the sheet stays readable.
        seen.add(String(hit[0]) + (hit[0].source.startsWith('^      ') ? t : ''));
        return { t, n: hit[1] };
      }
      return { t, n: null };
    });
    return [
      { path: 'grafana/provisioning/datasources/prometheus.yml', label: 'datasources/prometheus.yml', lines: ds },
      { path: 'grafana/provisioning/dashboards/dashboards.yml', label: 'dashboards/dashboards.yml', lines: prov.lines },
      { path: `grafana/dashboards/${uid}.json`, label: `${uid}.json`, lines },
    ];
  },

  zipName: () => 'grafana-provisioning.zip',

  run() {
    return {
      where: 'Run these where Grafana runs. With Docker, mount the grafana/ folder into the container (the Full stack generator does it for you). Copy the folder with SCP, for example: scp -r grafana user@vm-address:~/monitoring/.',
      commands: [
        { cmd: 'python3 -m json.tool grafana/dashboards/*.json > /dev/null && echo "JSON is valid"', what: 'Checks the dashboard file is valid JSON.' },
        { cmd: 'docker restart grafana', what: 'Grafana reads provisioning files when it starts, so restart it after a change.' },
        { cmd: 'curl -s localhost:3000/api/health', what: 'Checks Grafana is up. It answers with "database": "ok".' },
      ],
      flags: [
        { flag: 'python3 -m json.tool', meaning: 'Reads JSON and prints it tidily. It stops with an error if the JSON is broken.' },
        { flag: 'docker restart NAME', meaning: 'Stop and start a container.' },
        { flag: 'curl -s URL', meaning: 'Fetch a web address. -s hides the progress bar.' },
      ],
    };
  },
};

/* =====================================================================
   5. Full stack (Docker Compose)
   ===================================================================== */

const mnStack = {
  id: 'stack',
  label: 'Full stack',
  ready: true,
  title: 'Monitoring stack with Docker Compose',
  intro: 'Prometheus, Alertmanager, Grafana and node_exporter, started together with one command. Every web page is reachable only from this machine. Passwords are asked for by a script, never written in a file.',

  groups: [
    {
      legend: 'Choose',
      fields: [
        { id: 'am', type: 'check', label: 'Include Alertmanager', default: true },
        { id: 'node', type: 'check', label: 'Include node_exporter (this machine’s CPU, memory, disk)', default: true },
        { id: 'retention', type: 'text', label: 'Keep data for (days)', hint: 'Older data is deleted. More days need more disk.', default: '15' },
        { id: 'monitor', type: 'text', label: 'Name of this setup', hint: 'A label added to every alert.', default: 'home-lab' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!mnInt(v.retention, 1, 3650)) e.retention = 'Use a number of days from 1 to 3650.';
    if (!/^[A-Za-z0-9 ._-]{1,40}$/.test(v.monitor.trim())) e.monitor = 'Use letters, digits, spaces and . _ - only.';
    return e;
  },

  build(v) {
    const files = [];
    // ---- docker-compose.yml
    {
      const { lines, add } = mnFile();
      add('name: monitoring', 'The project name. It prefixes container, network and volume names.');
      add('');
      add('services:', 'The containers to run.');
      add('  prometheus:', 'Collects and stores the numbers.');
      add(`    image: ${MN_IMG.prometheus}`, 'A fixed version. "latest" could change under you.');
      add('    command:', 'Options for Prometheus.');
      add('      - --config.file=/etc/prometheus/prometheus.yml', 'The config file, as seen inside the container.');
      add('      - --storage.tsdb.path=/prometheus', 'Where the data is stored. A volume keeps it between restarts.');
      add(`      - --storage.tsdb.retention.time=${v.retention.trim()}d`, 'Delete data older than this.');
      add('    volumes:');
      add('      - ./prometheus:/etc/prometheus:ro', 'Your config and rules, mounted read-only (:ro). The container cannot change them.');
      add('      - prometheus-data:/prometheus', 'A named volume for the data.');
      add('    ports:');
      add('      - "127.0.0.1:9090:9090"', '127.0.0.1 means only THIS machine can open it. Without it, anyone on the network could.');
      add('    restart: unless-stopped', 'Start again after a crash or a reboot.');
      if (v.am) {
        add('    depends_on:');
        add('      - alertmanager');
      }
      if (v.am) {
        add('');
        add('  alertmanager:', 'Decides who is told about alerts.');
        add(`    image: ${MN_IMG.alertmanager}`);
        add('    command:');
        add('      - --config.file=/etc/alertmanager/alertmanager.yml');
        add('      - --storage.path=/alertmanager');
        add('    volumes:');
        add('      - ./alertmanager:/etc/alertmanager:ro', 'The config, read-only.');
        add('      - alertmanager-data:/alertmanager', 'Remembers silences between restarts.');
        add('    ports:');
        add('      - "127.0.0.1:9093:9093"');
        add('    restart: unless-stopped');
      }
      if (v.node) {
        add('');
        add('  node-exporter:', 'Reports this machine’s CPU, memory and disk.');
        add(`    image: ${MN_IMG.node}`);
        add('    command:');
        add('      - --path.rootfs=/host', 'Read the real machine’s files from where they are mounted below.');
        add('    pid: host', 'See the machine’s processes, not just the container’s.');
        add('    volumes:');
        add('      - /:/host:ro,rslave', 'The machine’s whole file system, read-only. Needed to read disk numbers.');
        add('    restart: unless-stopped');
      }
      add('');
      add('  grafana:', 'Draws the graphs.');
      add(`    image: ${MN_IMG.grafana}`);
      add('    environment:');
      add('      GF_SECURITY_ADMIN_USER: admin', 'The login name.');
      add('      GF_SECURITY_ADMIN_PASSWORD: ${GRAFANA_ADMIN_PASSWORD:?Run make-env.sh first}', 'The password comes from the .env file. The :? makes Compose stop with this message if it is missing, instead of starting with a weak one.');
      add('      GF_USERS_ALLOW_SIGN_UP: "false"', 'Nobody can make an account from the login page.');
      add('    volumes:');
      add('      - ./grafana/provisioning:/etc/grafana/provisioning:ro', 'The data source, read-only.');
      add('      - ./grafana/dashboards:/var/lib/grafana/dashboards:ro', 'The dashboard files, read-only.');
      add('      - grafana-data:/var/lib/grafana', 'Grafana’s own data (users, settings).');
      add('    ports:');
      add('      - "127.0.0.1:3000:3000"', 'Open http://localhost:3000 on this machine.');
      add('    depends_on:');
      add('      - prometheus');
      add('    restart: unless-stopped');
      add('');
      add('volumes:', 'Storage that survives container restarts.');
      add('  prometheus-data:');
      if (v.am) add('  alertmanager-data:');
      add('  grafana-data:');
      files.push({ path: 'docker-compose.yml', label: 'docker-compose.yml', lines });
    }
    // ---- .env.example and make-env.sh
    {
      const { lines, add } = mnFile();
      add('# Copy to .env (or run make-env.sh). Never commit the real .env.');
      add('GRAFANA_ADMIN_PASSWORD=', 'Left empty on purpose. Compose refuses to start until it is set.');
      files.push({ path: '.env.example', label: '.env.example', lines });
    }
    {
      const { lines, add } = mnFile();
      add('#!/usr/bin/env bash', 'Run this file with bash.');
      add('set -euo pipefail', 'Stop at the first error.');
      add('umask 077', 'The .env file will be readable only by you.');
      add('');
      add('read -rs -p "Choose a Grafana admin password: " pw', '-s hides what you type, so it is not on screen or in your shell history.');
      add('echo');
      add('[ "${#pw}" -ge 12 ] || { echo "Use at least 12 characters." >&2; exit 1; }', 'A short password is easy to guess.');
      add('printf \'GRAFANA_ADMIN_PASSWORD=%s\\n\' "$pw" > .env', 'Writes it to .env, which Compose reads. It never appears on a command line.');
      add('unset pw');
      add('echo "Saved .env. Add it to .gitignore."');
      files.push({ path: 'make-env.sh', label: 'make-env.sh', lines });
    }
    // ---- prometheus
    files.push({
      path: 'prometheus/prometheus.yml',
      label: 'prometheus/prometheus.yml',
      lines: mnPromLines({
        interval: '15s', monitor: v.monitor.trim(), self: true, selfTarget: 'localhost:9090',
        node: v.node, nodeTargets: ['node-exporter:9100'], app: false, appTargets: [], k8s: false,
        rules: '/etc/prometheus/rules/*.yml', alertmanager: v.am ? 'alertmanager:9093' : '',
      }),
    });
    files.push({
      path: 'prometheus/rules/alerts.yml',
      label: 'prometheus/rules/alerts.yml',
      lines: mnRuleLines({ group: 'basic-alerts', down: true, downFor: '2m', cpu: v.node, cpuAt: '85', cpuFor: '10m', mem: v.node, memAt: '90', memFor: '10m', disk: v.node, diskAt: '15', diskFor: '10m' }),
    });
    // ---- alertmanager
    if (v.am) {
      const lines = mnAmLines({ kind: 'webhook', receiverName: 'default', url: 'https://hooks.example.com/alerts', groupBy: ['alertname', 'job'], groupWait: '30s', groupInterval: '5m', repeat: '4h', critical: false, inhibit: true });
      lines.unshift({ t: '# Edit the receiver below, or make one with the Alertmanager generator. This address is only an example.', n: null });
      files.push({ path: 'alertmanager/alertmanager.yml', label: 'alertmanager/alertmanager.yml', lines });
    }
    // ---- grafana
    files.push({ path: 'grafana/provisioning/datasources/prometheus.yml', label: 'grafana/…/prometheus.yml', lines: mnDsLines({ name: 'Prometheus', url: 'http://prometheus:9090', interval: '15s' }) });
    {
      const { lines, add } = mnFile();
      add('apiVersion: 1');
      add('');
      add('providers:');
      add('  - name: stanza');
      add('    folder: ""');
      add('    type: file');
      add('    disableDeletion: true');
      add('    allowUiUpdates: false');
      add('    options:');
      add('      path: /var/lib/grafana/dashboards', 'Matches the volume mounted in docker-compose.yml.');
      files.push({ path: 'grafana/provisioning/dashboards/dashboards.yml', label: 'grafana/…/dashboards.yml', lines });
    }
    {
      const json = JSON.stringify(mnDashboard({ title: 'Overview', uid: 'stanza-overview', up: true, cpu: v.node, mem: v.node, disk: v.node }), null, 2).split('\n');
      files.push({ path: 'grafana/dashboards/overview.json', label: 'grafana/dashboards/overview.json', lines: json.map((t) => ({ t, n: null })) });
    }
    return files;
  },

  zipName: () => 'monitoring-stack.zip',

  run(v) {
    return {
      where: 'Run these on a Linux machine with Docker and Docker Compose (VM console or SSH). Write the files in Notepad on your PC and copy the whole folder with SCP, for example: scp -r monitoring user@vm-address:~/.',
      commands: [
        { cmd: 'bash make-env.sh', what: 'Asks for the Grafana password with a hidden prompt, and saves it in .env. Run it once.' },
        { cmd: 'docker compose config --quiet && echo "compose file is valid"', what: 'Checks the compose file and that .env is set.' },
        { cmd: 'docker compose up -d', what: 'Starts everything in the background.' },
        { cmd: 'docker compose ps', what: 'Shows each container and whether it is running.' },
        { cmd: 'docker compose logs -f prometheus', what: 'Follows Prometheus’s log. Press Ctrl+C to stop watching.' },
        { cmd: 'curl -s localhost:9090/-/healthy', what: 'Prometheus answers "Prometheus Server is Healthy." when it is fine.' },
        { cmd: 'docker compose down', what: 'Stops and removes the containers. The data volumes stay.' },
      ],
      flags: [
        { flag: 'docker compose up -d', meaning: 'Create and start the containers. -d runs them in the background.' },
        { flag: 'docker compose config', meaning: 'Print the final file, or an error if it is wrong.' },
        { flag: 'docker compose logs -f NAME', meaning: 'Show a container’s log. -f follows new lines.' },
        { flag: 'docker compose down', meaning: 'Stop and remove the containers. Add -v to delete the data volumes too.' },
        ...MN_FLAGS.slice(0, 3),
      ],
    };
  },
};

const MONITORING_TOOLS = [mnProm, mnRules, mnAlertmanager, mnGrafana, mnStack];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = { MONITORING_TOOLS };
