'use strict';

/*
  monitoring-ref.js — four monitoring reference pages: concepts, PromQL,
  config fields and errors. Same shape as helm-ref.js.
*/

const MN_CONCEPT_WORDS = [
  ['Metric', 'A number that is measured again and again, such as CPU use.'],
  ['Scrape', 'Prometheus fetching the numbers from a target.'],
  ['Target', 'Something Prometheus collects from, as host:port.'],
  ['Label', 'A name=value tag on a metric, such as instance="web1".'],
  ['Alert', 'A rule that is true for long enough to matter.'],
  ['Exporter', 'A small program that turns a machine’s numbers into metrics.'],
];

const MN_CONCEPT_GROUPS = [
  {
    id: 'idea',
    tool: 'The idea',
    kind: 'text',
    title: 'The idea: four programs, four jobs',
    blurb: 'Monitoring answers "is it healthy, and will someone know when it is not?". Each program does one part.',
    commands: [
      {
        id: 'pipeline',
        cmd: `exporter / your app   serves numbers at /metrics
Prometheus            collects them, stores them, checks the rules
Alertmanager          decides who is told, and bundles messages
Grafana               draws graphs`,
        title: 'The four parts',
        what: 'Prometheus PULLS: it visits each target every few seconds and reads its numbers. Nothing has to be sent to it.',
        use: 'If a target stops answering, Prometheus notices at once. That is what "up == 0" means.',
        parts: [['exporter', 'Translates a machine or program into metrics.'], ['Prometheus', 'The collector and database.'], ['Alertmanager', 'Sends the messages.'], ['Grafana', 'The graphs.']],
        tips: ['Prometheus decides WHEN something is wrong. Alertmanager decides WHO is told.'],
      },
      {
        id: 'metric',
        cmd: 'http_requests_total{job="myapp", instance="web1:8080", status="500"} 42',
        title: 'What a metric looks like',
        what: 'A name, labels in braces, and the current value.',
        use: 'Labels let you ask "only the errors" or "only web1".',
        parts: [['http_requests_total', 'The name.'], ['{ ... }', 'Labels: tags used to filter and group.'], ['42', 'The value right now.']],
        tips: ['A name ending in _total is a counter: it only goes up. Use rate() on it.'],
      },
      {
        id: 'types',
        cmd: `counter     only goes up        requests served
gauge       up and down         memory in use
histogram   counts in buckets   how long requests took`,
        title: 'The metric types',
        what: 'The type decides which PromQL you use on it.',
        use: 'rate() for counters, plain value for gauges, histogram_quantile() for histograms.',
        parts: [['counter', 'Use rate() or increase().'], ['gauge', 'Read as is.'], ['histogram', 'Has _bucket, _sum and _count series.']],
      },
      {
        id: 'lifecycle',
        cmd: `inactive  ->  pending  ->  firing
          (true, but not for long enough)   (true for the "for:" time)`,
        title: 'Life of an alert',
        what: 'An alert is "pending" while its rule is true but the for: time has not passed. Then it fires.',
        use: 'for: is why a 10-second spike does not wake anyone.',
        parts: [['pending', 'True, waiting out for:.'], ['firing', 'Sent to Alertmanager.']],
        tips: ['Alert on symptoms people feel (errors, slowness, down) more than on causes (CPU).'],
      },
    ],
  },
];

const MN_PROMQL_WORDS = [
  ['Instant vector', 'One value per series, right now.'],
  ['Range vector', 'Values over a time, like [5m].'],
  ['rate()', 'Per-second growth of a counter.'],
  ['by (x)', 'Keep only label x when adding up.'],
];

const MN_PROMQL_GROUPS = [
  {
    id: 'basics',
    tool: 'Basics',
    kind: 'promql',
    title: 'PromQL: asking questions of your numbers',
    blurb: 'Type these into the Prometheus page at http://localhost:9090 and press Execute.',
    commands: [
      { id: 'up', cmd: 'up', title: 'Is it alive?', what: 'Gives 1 for every target whose last scrape worked, 0 for those that failed.', use: 'The first query to try.', parts: [['up', 'A metric Prometheus makes itself for every target.']], tips: ['up == 0 shows only the broken ones.'] },
      { id: 'filter', cmd: 'node_memory_MemAvailable_bytes{instance="web1:9100"}', title: 'Filter by label', what: 'Only the series that match the labels in braces.', use: 'Look at one machine or one job.', parts: [['{instance="web1:9100"}', 'Exactly equal.'], ['!=', 'Not equal.'], ['=~', 'Matches a regex.'], ['!~', 'Does not match a regex.']] },
      { id: 'rate', cmd: 'rate(http_requests_total[5m])', title: 'Per second', what: 'How fast a counter grew, averaged over the last 5 minutes.', use: 'A counter on its own is a huge number that only rises. rate() shows how busy things are NOW.', parts: [['rate(', 'Per-second growth.'], ['[5m]', 'Look back 5 minutes.']], tips: ['Use a window of at least 4 times the scrape interval.', 'increase() gives the total growth in the window instead.'] },
      { id: 'sum', cmd: 'sum by (job) (rate(http_requests_total[5m]))', title: 'Add up, by group', what: 'Adds the series together, keeping one result per job.', use: 'Total traffic of each app, instead of one line per pod.', parts: [['sum', 'Add. Others: avg, max, min, count.'], ['by (job)', 'Keep the job label, drop the rest.']] },
      { id: 'percent', cmd: '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)', title: 'CPU use in percent', what: 'The CPU counter counts idle seconds, so busy = 100 minus idle.', use: 'The classic machine graph.', parts: [['mode="idle"', 'Only the idle time.'], ['avg by (instance)', 'Average the cores of each machine.'], ['100 - ...', 'Flip idle into busy.']] },
      { id: 'errors', cmd: 'sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) * 100', title: 'Error percentage', what: 'Failed requests divided by all requests.', use: 'Alert when it passes a few percent.', parts: [['status=~"5.."', 'Any code from 500 to 599.'], ['/', 'Divide.']], tips: ['If there is no traffic this gives "no data" instead of 0.'] },
      { id: 'quantile', cmd: 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', title: 'Slowest 5 percent', what: 'The time that 95 of every 100 requests beat.', use: 'Averages hide slow requests. Percentiles show them.', parts: [['0.95', 'The 95th percentile.'], ['le', 'The bucket limit label. It must be kept in sum by.']] },
      { id: 'predict', cmd: 'predict_linear(node_filesystem_avail_bytes[6h], 4 * 3600) < 0', title: 'Will the disk fill in 4 hours?', what: 'Draws a line through the last 6 hours and looks 4 hours ahead.', use: 'A warning before the disk is full, not after.', parts: [['[6h]', 'Learn from the last 6 hours.'], ['4 * 3600', 'Look 4 hours (in seconds) ahead.'], ['< 0', 'True when it would run out.']] },
    ],
  },
];

const MN_FIELD_WORDS = [
  ['Job', 'A group of targets that do the same thing.'],
  ['Relabeling', 'Rules that filter or rename targets before scraping.'],
  ['Receiver', 'Where Alertmanager sends a message.'],
  ['Matcher', 'A label test like severity="critical".'],
];

const MN_FIELD_GROUPS = [
  {
    id: 'prom',
    tool: 'prometheus.yml',
    kind: 'yaml',
    title: 'prometheus.yml fields',
    blurb: 'The main settings file of Prometheus.',
    commands: [
      { id: 'global', cmd: `global:
  scrape_interval: 15s
  evaluation_interval: 15s`, title: 'global', what: 'Defaults for every job.', use: 'scrape_interval is how often to collect. evaluation_interval is how often to check rules.', parts: [['scrape_interval', 'Shorter means finer graphs and more disk.'], ['evaluation_interval', 'Keep the same as scrape_interval.']] },
      { id: 'scrape', cmd: `scrape_configs:
  - job_name: node
    static_configs:
      - targets: ['web1:9100']`, title: 'scrape_configs', what: 'The jobs and what each one collects from.', use: 'One job per kind of thing.', parts: [['job_name', 'Becomes the job label on every series.'], ['static_configs', 'A fixed list of targets.'], ['targets', 'host:port entries.']], tips: ['Add metrics_path if the path is not /metrics.'] },
      { id: 'sd', cmd: `kubernetes_sd_configs:
  - role: pod`, title: 'Service discovery', what: 'Prometheus asks a system (Kubernetes, Consul, EC2) what exists instead of using a fixed list.', use: 'For things that come and go.', parts: [['role: pod', 'Find pods. Others: node, service, endpoints, ingress.']], tips: ['Prometheus needs permission to list pods (a ServiceAccount with a ClusterRole).'] },
      { id: 'relabel', cmd: `relabel_configs:
  - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
    action: keep
    regex: "true"`, title: 'relabel_configs', what: 'Filter and rename targets BEFORE scraping.', use: 'Keep only pods that opt in.', parts: [['source_labels', 'The labels to look at.'], ['action: keep', 'Drop every target that does not match.'], ['action: replace', 'Write a new value into target_label.'], ['regex', 'What to match.']], tips: ['Labels starting with __ are hidden helpers and are removed after relabeling.'] },
      { id: 'rules', cmd: `rule_files:
  - /etc/prometheus/rules/*.yml`, title: 'rule_files', what: 'Which files hold alert rules.', use: 'A wildcard loads every file in a folder.', parts: [['*.yml', 'Any file ending in .yml.']] },
    ],
  },
  {
    id: 'rulesf',
    tool: 'Alert rules',
    kind: 'yaml',
    title: 'Alert rule fields',
    blurb: 'Fields inside a rules file.',
    commands: [
      { id: 'alertrule', cmd: `- alert: TargetDown
  expr: up == 0
  for: 2m
  labels:
    severity: critical
  annotations:
    summary: "{{ $labels.instance }} is down"`, title: 'One rule', what: 'A name, a question, a wait time, tags and text.', use: 'Every alert has this shape.', parts: [['alert', 'The name.'], ['expr', 'A PromQL question. The alert fires while it returns anything.'], ['for', 'How long it must stay true.'], ['labels', 'Used to route the alert.'], ['annotations', 'Text for people. {{ $labels.x }} and {{ $value }} are filled in.']], tips: ['Run promtool check rules before loading a file.'] },
    ],
  },
  {
    id: 'am',
    tool: 'Alertmanager',
    kind: 'yaml',
    title: 'alertmanager.yml fields',
    blurb: 'Who is told, and how messages are bundled.',
    commands: [
      { id: 'route', cmd: `route:
  receiver: team
  group_by: [alertname, job]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h`, title: 'route', what: 'The decision tree for every alert.', use: 'group_by bundles alerts into one message.', parts: [['receiver', 'Where alerts go by default.'], ['group_wait', 'Delay before the first message.'], ['group_interval', 'Delay before news about a group already sent.'], ['repeat_interval', 'Reminder while still firing.']] },
      { id: 'receivers', cmd: `receivers:
  - name: team
    slack_configs:
      - api_url_file: /etc/alertmanager/secrets/slack_webhook
        channel: "#alerts"`, title: 'receivers', what: 'The places that get messages: email, Slack, PagerDuty, webhooks.', use: 'Use the _file form for secrets, so they are not in the YAML.', parts: [['api_url_file', 'Reads the secret from a file.'], ['channel', 'Where to post.']] },
      { id: 'inhibit', cmd: `inhibit_rules:
  - source_matchers: [severity="critical"]
    target_matchers: [severity="warning"]
    equal: [alertname, instance]`, title: 'inhibit_rules', what: 'Silence one alert while a bigger one fires.', use: 'One message about a down machine, not fifty about what depends on it.', parts: [['source_matchers', 'The big alert.'], ['target_matchers', 'The ones to hide.'], ['equal', 'Only when these labels are the same.']] },
    ],
  },
];

const MN_ERROR_WORDS = [
  ['promtool', 'The tool that checks Prometheus files.'],
  ['amtool', 'The tool that checks Alertmanager files.'],
  ['WAL', 'Prometheus’s write-ahead log, on disk.'],
];

const MN_ERROR_GROUPS = [
  {
    id: 'config',
    tool: 'Config errors',
    kind: 'log',
    title: 'Prometheus will not start or load',
    blurb: 'Run promtool check config prometheus.yml first. It finds most of these.',
    commands: [
      { id: 'yaml', cmd: 'Error loading config: parsing YAML file prometheus.yml: yaml: line 12: did not find expected key', title: 'YAML error', what: 'The file is not valid YAML. Usually wrong indentation.', use: 'A tab, or a line indented the wrong amount.', parts: [['line 12', 'Look here and one line above.']], tips: ['Use spaces only. Paste the file into Stanza’s Check my file page.'] },
      { id: 'field', cmd: 'field scrape_intervals not found in type config.GlobalConfig', title: 'Unknown field', what: 'A key is misspelled or in the wrong place.', use: 'Prometheus is strict: it refuses keys it does not know.', parts: [['scrape_intervals', 'The misspelled key.']], tips: ['Compare with the Config fields page.'] },
      { id: 'rulefile', cmd: 'rule_files: "/etc/prometheus/rules/*.yml" ... no such file or directory', title: 'Rules path does not match', what: 'The path is where the file is on your machine, not where Prometheus can see it.', use: 'Common in Docker: the folder was not mounted.', parts: [['no such file', 'Nothing there.']], tips: ['Check the volumes: section of docker-compose.yml.'] },
      { id: 'promql', cmd: 'parse error: unexpected identifier "by" in aggregation, expected "(" ... ', title: 'PromQL syntax error', what: 'An expression is written wrongly.', use: 'by (...) in the wrong place, a missing bracket or a missing [5m].', parts: [['unexpected ...', 'Where parsing stopped.']], tips: ['Try the query on the Prometheus page first. promtool check rules also finds this.'] },
    ],
  },
  {
    id: 'runtime',
    tool: 'Running',
    kind: 'log',
    title: 'It runs, but something is wrong',
    blurb: 'Open Status > Targets on the Prometheus page.',
    commands: [
      { id: 'refused', cmd: 'Get "http://web1:9100/metrics": dial tcp 10.0.0.5:9100: connect: connection refused', title: 'Target is down: connection refused', what: 'Nothing is listening on that port.', use: 'node_exporter is not running, or a firewall blocks the port.', parts: [['connection refused', 'The machine answered "no".']], tips: ['curl http://web1:9100/metrics from the Prometheus machine.', 'In Docker, use the service name, not localhost.'] },
      { id: 'timeout', cmd: 'context deadline exceeded', title: 'Scrape timed out', what: 'The target did not answer in time.', use: 'A slow app, or a network that drops packets silently.', parts: [['deadline exceeded', 'The scrape_timeout passed.']], tips: ['A firewall that drops (not rejects) looks like this.'] },
      { id: 'nodata', cmd: 'Empty query result', title: 'A query shows nothing', what: 'No series match.', use: 'A wrong metric name or label, or the time range is before the data.', parts: [['Empty query result', 'Not an error: nothing matched.']], tips: ['Type just the metric name first, then add labels one at a time.'] },
      { id: 'nowrite', cmd: 'opening storage failed: lock DB directory: resource temporarily unavailable', title: 'Storage is locked', what: 'Another Prometheus is using the same data folder.', use: 'Two containers on one volume, or the old one has not stopped.', parts: [['lock DB directory', 'The data folder has a lock file.']], tips: ['docker compose ps to look for a second copy.'] },
      { id: 'perm', cmd: 'opening storage failed: ... permission denied', title: 'Cannot write the data folder', what: 'The user inside the container cannot write the folder.', use: 'A bind-mounted folder owned by someone else.', parts: [['permission denied', 'Wrong owner.']], tips: ['Use a named volume, as the Full stack generator does.'] },
    ],
  },
  {
    id: 'alertsrv',
    tool: 'Alerts',
    kind: 'log',
    title: 'Alerts do not arrive',
    blurb: 'Follow the alert: rule, Prometheus, Alertmanager, receiver.',
    commands: [
      { id: 'notfire', cmd: 'Alert stays "pending" and never fires', title: 'Pending forever', what: 'The rule is true, but not for the whole for: time, or it flips on and off.', use: 'A flapping value, or for: set too long.', parts: [['pending', 'True, waiting.']], tips: ['Open Alerts on the Prometheus page to see the state.'] },
      { id: 'noam', cmd: 'Error sending alert ... dial tcp: lookup alertmanager: no such host', title: 'Cannot reach Alertmanager', what: 'The address in alerting: is wrong.', use: 'A wrong service name or port.', parts: [['no such host', 'The name does not resolve.']], tips: ['In Docker Compose both must be on the same network (the default).'] },
      { id: 'smtp', cmd: 'notify retry canceled ... smtp: 535 Authentication failed', title: 'Email login refused', what: 'The mail server rejected the account or password.', use: 'Wrong password, or the provider needs an app password.', parts: [['535', 'SMTP code for failed login.']], tips: ['Run make-secret.sh again. Many providers refuse the normal password.'] },
      { id: 'slack', cmd: 'notify retry canceled ... unexpected status code 404: no_service', title: 'Slack webhook rejected', what: 'The webhook address is wrong or was revoked.', use: 'A typo, or the app was removed.', parts: [['404 no_service', 'Slack does not know that address.']], tips: ['Make a new webhook and run make-secret.sh again.'] },
    ],
  },
];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = {
  MN_CONCEPT_GROUPS, MN_CONCEPT_WORDS, MN_PROMQL_GROUPS, MN_PROMQL_WORDS,
  MN_FIELD_GROUPS, MN_FIELD_WORDS, MN_ERROR_GROUPS, MN_ERROR_WORDS,
};
