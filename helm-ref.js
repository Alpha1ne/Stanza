'use strict';

/*
  helm-ref.js — four Helm reference pages: concepts, commands,
  template syntax and errors. Same shape as kubernetes-ref.js.
*/

/* ===================================================================== *
 *  Concepts
 * ===================================================================== */

const HM_CONCEPT_WORDS = [
  ['Chart', 'A package of Kubernetes files with blanks in them.'],
  ['Release', 'One install of a chart. Install it twice and you have two releases.'],
  ['Values', 'The settings that fill in the blanks.'],
  ['Template', 'A Kubernetes YAML file with {{ }} blanks.'],
  ['Revision', 'The number of an install or upgrade of a release: 1, 2, 3...'],
  ['Repository', 'A web address that holds charts, like an app store.'],
];

const HM_CONCEPT_GROUPS = [
  {
    id: 'idea',
    tool: 'The idea',
    kind: 'text',
    title: 'The idea: one chart, many installs',
    blurb: 'Plain Kubernetes YAML is copied and edited for every environment. Helm keeps one copy with blanks, and a small values file for each environment.',
    commands: [
      {
        id: 'pieces',
        cmd: `chart (templates + defaults)  +  values (your settings)
        ↓ helm renders
   plain Kubernetes YAML  →  your cluster`,
        title: 'Chart plus values',
        what: 'Helm fills the blanks in the templates with your values, makes ordinary Kubernetes YAML, and applies it.',
        use: 'Install the same chart as 1 small pod in dev and 10 big pods in prod, by changing only the values.',
        parts: [['chart', 'The package: templates and default values.'], ['values', 'Your settings. They win over the defaults.'], ['render', 'Filling in the blanks. helm template does only this.']],
        tips: ['Helm does not run anything itself. It makes YAML and gives it to Kubernetes, just like kubectl apply.'],
      },
      {
        id: 'release',
        cmd: `helm install shop-dev ./myapp   # release "shop-dev"
helm install shop-prod ./myapp  # release "shop-prod"`,
        title: 'Releases',
        what: 'Each install of a chart gets a name. That name is the release.',
        use: 'Upgrade, roll back or remove one install without touching the others.',
        parts: [['shop-dev', 'The release name you choose.'], ['./myapp', 'The chart folder.']],
        tips: ['Helm stores each release’s history in the cluster, as Secrets in the same namespace.', 'Release names are unique inside a namespace.'],
      },
      {
        id: 'revisions',
        cmd: `helm history myapp
REVISION  STATUS      DESCRIPTION
1         superseded  Install complete
2         deployed    Upgrade complete`,
        title: 'Revisions and rollback',
        what: 'Every upgrade makes a new numbered revision. Helm keeps the old ones.',
        use: 'After a bad upgrade: helm rollback myapp 1 goes back to revision 1.',
        parts: [['REVISION', 'The number. A rollback makes a NEW revision with the old content.'], ['STATUS', 'deployed is the live one. failed means it did not work.']],
      },
    ],
  },
  {
    id: 'layout',
    tool: 'Chart layout',
    kind: 'text',
    title: 'What is inside a chart folder',
    blurb: 'Helm expects these names, so the folder looks the same everywhere.',
    commands: [
      {
        id: 'tree',
        cmd: `myapp/
  Chart.yaml        name, version, description
  values.yaml       the default settings
  templates/        the YAML with blanks
    _helpers.tpl    shared names and labels
    deployment.yaml
    service.yaml
    NOTES.txt       message shown after install
  .helmignore       files to leave out`,
        title: 'The folder',
        what: 'Chart.yaml describes the chart. values.yaml holds defaults. templates/ holds what is installed.',
        use: 'The layout Stanza’s Chart generator writes.',
        parts: [['Chart.yaml', 'Required.'], ['values.yaml', 'The defaults. Anyone can override them.'], ['templates/', 'Every file here is rendered, except those starting with _.'], ['NOTES.txt', 'Printed after install. Not applied to the cluster.']],
        tips: ['Files starting with _ (like _helpers.tpl) only define pieces to reuse. They make no objects.'],
      },
      {
        id: 'versions',
        cmd: `version: 0.1.0      # the CHART
appVersion: "1.0.0" # the APP inside`,
        title: 'version versus appVersion',
        what: 'Two numbers, for two things: the chart, and the app it installs.',
        use: 'Raise version whenever the chart changes. Raise appVersion when you ship a new app.',
        parts: [['version', 'Chart version. Must be three numbers (semver).'], ['appVersion', 'A label for people. It does not choose the image: image.tag does.']],
      },
      {
        id: 'order',
        cmd: `--values a.yaml   (lowest)
-f b.yaml
--set x=1        (highest)`,
        title: 'Which value wins',
        what: 'Chart defaults first, then each -f file in order, then --set.',
        use: 'Put shared settings in values.yaml, environment settings in values-prod.yaml.',
        parts: [['values.yaml', 'Chart defaults.'], ['-f file', 'Later files beat earlier ones.'], ['--set', 'Beats everything.']],
        careful: 'Maps are merged key by key. A list is replaced as a whole, not merged.',
      },
    ],
  },
  {
    id: 'safe',
    tool: 'Safe habits',
    kind: 'text',
    title: 'Habits that prevent trouble',
    blurb: 'Why Stanza’s charts are written the way they are.',
    commands: [
      {
        id: 'required',
        cmd: 'image: "{{ .Values.image.repository }}:{{ required "image.tag is required" .Values.image.tag }}"',
        title: 'No image tag, no install',
        what: 'The chart stops with a clear message if the tag is empty, instead of installing an untagged (latest) image.',
        use: 'The same version runs everywhere, and a rollback really goes back.',
        parts: [['required', 'Fail with this message if the value is empty.']],
      },
      {
        id: 'atomic',
        cmd: 'helm upgrade --install myapp ./myapp --atomic --wait',
        title: '--atomic and --wait',
        what: 'Wait for the pods to be ready. If they never are, undo the upgrade.',
        use: 'A broken upgrade does not leave you with a half-working app.',
        parts: [['--wait', 'Wait until pods are ready.'], ['--atomic', 'Roll back by itself on failure. It also implies --wait. Helm 4 renamed it --rollback-on-failure and keeps --atomic as a deprecated alias.']],
      },
      {
        id: 'secrets',
        cmd: 'kubectl create secret generic myapp-secret --from-file=DB_PASSWORD',
        title: 'No passwords in values',
        what: 'Values files go into Git. Passwords do not.',
        use: 'Make the Secret outside the chart (Stanza’s create-secret.sh asks with a hidden prompt) and refer to it by name.',
        parts: [['Secret', 'Made once, by hand or by a secrets tool.']],
        careful: 'Helm stores a release’s values in the cluster in a Secret that anyone with read access can decode. Another reason not to put passwords in values.',
      },
    ],
  },
];

/* ===================================================================== *
 *  Commands
 * ===================================================================== */

const HM_COMMAND_WORDS = [
  ['helm', 'The command-line tool. Say "helm".'],
  ['Release name', 'The name you give an install.'],
  ['Chart reference', 'A folder (./myapp), an archive (myapp-0.1.0.tgz) or repo/name.'],
];

const HM_COMMAND_GROUPS = [
  {
    id: 'build',
    tool: 'Build and check',
    title: 'Make a chart and check it',
    blurb: 'These work without a cluster.',
    commands: [
      { id: 'create', cmd: 'helm create myapp', title: 'Start a chart', what: 'Makes a new chart folder with example files.', use: 'To see the standard layout. Stanza’s Chart generator gives you a tidier, safer one.', parts: [['create', 'Make a chart.'], ['myapp', 'The folder and chart name.']] },
      { id: 'lint', cmd: 'helm lint ./myapp -f values-prod.yaml', title: 'Check for mistakes', what: 'Looks for problems in the chart and in how it uses the values.', use: 'Before every install, and in CI.', parts: [['lint', 'Check.'], ['-f FILE', 'Check with this values file too.']], tips: ['"1 chart(s) linted, 0 chart(s) failed" is a pass. [INFO] lines are only hints.'] },
      { id: 'template', cmd: 'helm template shop ./myapp -f values-prod.yaml --namespace prod', title: 'See the YAML', what: 'Fills in the templates and prints the YAML. Nothing is sent to the cluster.', use: 'To read exactly what you would install. The best way to debug templates.', parts: [['template', 'Render only.'], ['shop', 'A release name for the {{ .Release.Name }} blank.'], ['-f FILE', 'Values to use.']], tips: ['--show-only templates/deployment.yaml prints one file.', '--debug shows more when it fails.'] },
      { id: 'package', cmd: 'helm package ./myapp', title: 'Make an archive', what: 'Packs the chart into myapp-0.1.0.tgz.', use: 'To publish a chart to a repository.', parts: [['package', 'Make the archive.']], tips: ['The file name comes from name and version in Chart.yaml.'] },
      { id: 'showvalues', cmd: 'helm show values bitnami/nginx', title: 'Read a chart’s defaults', what: 'Prints a chart’s values.yaml, with its comments.', use: 'Before installing someone else’s chart: these are the settings you can change.', parts: [['show values', 'Print the defaults.'], ['bitnami/nginx', 'repo/chart.']] },
    ],
  },
  {
    id: 'run',
    tool: 'Install and update',
    title: 'Put a chart on the cluster',
    blurb: 'These change the cluster.',
    commands: [
      { id: 'install', cmd: 'helm upgrade --install shop ./myapp -f values-prod.yaml --namespace prod --create-namespace --atomic --wait', title: 'Install or upgrade', what: 'Installs the release, or upgrades it if it exists. One command for both.', use: 'The usual command, in scripts and CI.', parts: [['upgrade --install', 'Upgrade if it exists, otherwise install.'], ['shop', 'Release name.'], ['./myapp', 'Chart.'], ['-f FILE', 'Values file.'], ['--namespace prod', 'Where to put it.'], ['--create-namespace', 'Make the namespace if missing.'], ['--atomic', 'Undo on failure.'], ['--wait', 'Wait for ready pods.']] },
      { id: 'dryrun', cmd: 'helm upgrade --install shop ./myapp --dry-run --debug', title: 'Rehearse', what: 'Does everything except save the result in the cluster.', use: 'To see what an upgrade would do, with the cluster’s own checks.', parts: [['--dry-run', 'Pretend.'], ['--debug', 'Print the YAML.']] },
      { id: 'setone', cmd: 'helm upgrade shop ./myapp --reuse-values --set image.tag=1.0.1', title: 'Change one value', what: 'Upgrades with one value changed and everything else as it was.', use: 'A quick release of a new image.', parts: [['--reuse-values', 'Keep the values from the last revision.'], ['--set image.tag=1.0.1', 'Change this one.']], tips: ['For anything lasting, change the values file and commit it.'], careful: '--reuse-values ignores new defaults added to the chart. Prefer -f values-prod.yaml.' },
      { id: 'rollback', cmd: 'helm rollback shop 1 --namespace prod', title: 'Roll back', what: 'Goes back to revision 1, as a new revision.', use: 'After a bad release.', parts: [['rollback', 'Go back.'], ['shop', 'Release name.'], ['1', 'Revision number. Find it with helm history.']] },
      { id: 'uninstall', cmd: 'helm uninstall shop --namespace prod', title: 'Remove', what: 'Deletes everything the release made.', use: 'To clean up.', parts: [['uninstall', 'Remove the release.']], careful: 'Storage the chart created (PersistentVolumeClaims) may be deleted with it. Check first.' },
    ],
  },
  {
    id: 'inspect',
    tool: 'Inspect',
    title: 'See what is installed',
    blurb: 'Read-only commands for a running cluster.',
    commands: [
      { id: 'list', cmd: 'helm list -A', title: 'List releases', what: 'Shows each release, its namespace, revision, status and chart.', use: 'To see what is installed.', parts: [['list', 'Show releases.'], ['-A', 'In every namespace.']] },
      { id: 'status', cmd: 'helm status shop -n prod', title: 'One release', what: 'Shows its status and the NOTES message.', use: 'To check a release, or to see the NOTES again.', parts: [['status', 'Show.']] },
      { id: 'history', cmd: 'helm history shop -n prod', title: 'Revisions', what: 'Lists each revision with its status.', use: 'To find the one to roll back to.', parts: [['history', 'List revisions.']] },
      { id: 'getvalues', cmd: 'helm get values shop -n prod --all', title: 'Values in use', what: 'Prints the values the release was installed with.', use: 'To learn what was really set.', parts: [['get values', 'Your values.'], ['--all', 'Defaults too.']] },
      { id: 'getmanifest', cmd: 'helm get manifest shop -n prod', title: 'YAML in use', what: 'Prints the YAML Helm applied.', use: 'To compare with what is in the cluster.', parts: [['get manifest', 'The rendered YAML.']] },
    ],
  },
  {
    id: 'repo',
    tool: 'Repositories',
    title: 'Using other people’s charts',
    blurb: 'Charts for common software are shared in repositories.',
    commands: [
      { id: 'repoadd', cmd: 'helm repo add bitnami https://charts.bitnami.com/bitnami', title: 'Add a repository', what: 'Saves a repository under a short name.', use: 'Once, before using its charts.', parts: [['repo add', 'Save a repository.'], ['bitnami', 'Your short name for it.'], ['https://...', 'Its address.']], careful: 'Only add repositories you trust. A chart can install anything.' },
      { id: 'repoupdate', cmd: 'helm repo update', title: 'Refresh the list', what: 'Downloads the latest list of charts from every repository.', use: 'Before searching or installing.', parts: [['repo update', 'Refresh.']] },
      { id: 'search', cmd: 'helm search repo nginx', title: 'Search', what: 'Lists charts matching a word.', use: 'To find a chart.', parts: [['search repo', 'Search the saved repositories.']] },
      { id: 'depupdate', cmd: 'helm dependency update ./myapp', title: 'Download dependencies', what: 'Fetches the charts listed under dependencies: in Chart.yaml into charts/.', use: 'When your chart needs another, such as a database.', parts: [['dependency update', 'Download them.']] },
    ],
  },
];

/* ===================================================================== *
 *  Template syntax
 * ===================================================================== */

const HM_TEMPLATE_WORDS = [
  ['{{ }}', 'A blank. Helm replaces it with a value.'],
  ['.', 'The current thing. At the top it holds Values, Chart and Release.'],
  ['|', 'Pipe: pass the value on the left to the function on the right.'],
  ['{{-', 'Trim the blank space before this blank.'],
];

const HM_TEMPLATE_GROUPS = [
  {
    id: 'values',
    tool: 'Reading values',
    kind: 'yaml',
    title: 'Putting values in',
    blurb: 'Everything inside {{ }} is a template action.',
    commands: [
      { id: 'dotvalues', cmd: 'replicas: {{ .Values.replicaCount }}', title: '.Values', what: 'Reads a setting from values.yaml, or from -f and --set.', use: 'Every setting you want to change per install.', parts: [['{{ }}', 'The blank.'], ['.Values', 'All your values.'], ['.replicaCount', 'The key to read.']], tips: ['Nested keys use more dots: .Values.image.tag.'] },
      { id: 'builtin', cmd: `name: {{ .Release.Name }}
namespace: {{ .Release.Namespace }}
chart: {{ .Chart.Name }}-{{ .Chart.Version }}`, title: 'Built-in objects', what: 'Facts Helm knows: the release, and the chart.', use: 'Names that differ per install.', parts: [['.Release.Name', 'The release name.'], ['.Release.Namespace', 'The namespace.'], ['.Chart.Name', 'From Chart.yaml.'], ['.Chart.AppVersion', 'From Chart.yaml.']] },
      { id: 'quote', cmd: 'version: {{ .Values.appVersion | quote }}', title: 'quote', what: 'Wraps the value in double quotes.', use: 'So 1.10 stays text and does not become 1.1, and yes does not become true.', parts: [['|', 'Pass the value on.'], ['quote', 'Add quotes.']] },
      { id: 'default', cmd: 'tag: {{ .Values.image.tag | default .Chart.AppVersion }}', title: 'default', what: 'Use a fallback when the value is empty.', use: 'Optional settings.', parts: [['default X', 'Use X if the value is empty.']], careful: 'Falling back to appVersion for an image tag can install an image that does not exist. Stanza uses required instead.' },
      { id: 'required', cmd: 'tag: {{ required "image.tag is required" .Values.image.tag }}', title: 'required', what: 'Stops the install with your message if the value is empty.', use: 'Settings with no safe default.', parts: [['required "message" value', 'Fail unless the value is set.']] },
      { id: 'printf', cmd: 'name: {{ printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}', title: 'printf, trunc, trimSuffix', what: 'Join text, cut it to 63 characters, and remove a trailing dash.', use: 'Object names must be 63 characters or less.', parts: [['printf "%s-%s" a b', 'Join a and b with a dash.'], ['trunc 63', 'Keep 63 characters.'], ['trimSuffix "-"', 'Remove a dash at the end.']] },
    ],
  },
  {
    id: 'flow',
    tool: 'Choices and loops',
    kind: 'yaml',
    title: 'If, with and range',
    blurb: 'Write a block only sometimes, or once per item.',
    commands: [
      { id: 'if', cmd: `{{- if .Values.ingress.enabled }}
kind: Ingress
{{- end }}`, title: 'if / end', what: 'Writes the block only when the value is true (or not empty).', use: 'Switch whole objects on and off.', parts: [['if X', 'Start.'], ['end', 'Every if needs one.']], tips: ['Empty text, 0, false and an empty list all count as false.'] },
      { id: 'else', cmd: `{{- if eq .Values.service.type "NodePort" }}
nodePort: 30080
{{- else }}
# no nodePort
{{- end }}`, title: 'else and eq', what: 'Choose between two blocks. eq tests that two things are equal.', use: 'Settings that depend on another setting.', parts: [['eq A B', 'Equal?'], ['ne A B', 'Not equal?'], ['and / or / not', 'Combine tests.']] },
      { id: 'with', cmd: `{{- with .Values.imagePullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}`, title: 'with', what: 'Writes the block only if the value is not empty, and inside it "." means that value.', use: 'Optional lists and maps.', parts: [['with X', 'If X is not empty, use it as "."'], ['.', 'Now the list itself.']], careful: 'Inside with, "." is no longer the top. To reach .Values again, use $.Values.' },
      { id: 'range', cmd: `env:
{{- range $key, $val := .Values.env }}
  - name: {{ $key }}
    value: {{ $val | quote }}
{{- end }}`, title: 'range', what: 'Repeats the block once for each item of a list or map.', use: 'A list of environment variables, hosts or ports.', parts: [['range', 'Loop.'], ['$key, $val', 'Names for the key and the value.'], [':=', 'Make a variable.']] },
    ],
  },
  {
    id: 'spacing',
    tool: 'YAML spacing',
    kind: 'yaml',
    title: 'Getting the spaces right',
    blurb: 'YAML depends on indentation. These functions keep it correct.',
    commands: [
      { id: 'toyaml', cmd: `resources:
  {{- toYaml .Values.resources | nindent 2 }}`, title: 'toYaml and nindent', what: 'toYaml turns a value back into YAML text. nindent starts a new line and indents every line.', use: 'Copy a whole block, such as resources, from values.yaml.', parts: [['toYaml', 'Value to YAML.'], ['nindent 2', 'New line, then indent by 2 spaces.'], ['indent 2', 'Indent without the new line.']], tips: ['The number must match where the block sits in the file.'] },
      { id: 'trim', cmd: `{{- if .Values.a }}   # trim before
{{ .Values.b -}}      # trim after`, title: '{{- and -}}', what: 'A dash next to the braces removes the blank space and the line break on that side.', use: 'Without it, a template leaves empty lines, which are harmless but untidy, or breaks indentation.', parts: [['{{-', 'Remove space before.'], ['-}}', 'Remove space after.']] },
      { id: 'comment', cmd: '{{/* This note is not in the output */}}', title: 'Comments', what: 'A comment that Helm removes.', use: 'Notes for chart authors.', parts: [['{{/* */}}', 'The comment markers.']], tips: ['A normal YAML # comment is kept in the output.'] },
    ],
  },
  {
    id: 'reuse',
    tool: 'Reusing pieces',
    kind: 'yaml',
    title: 'define and include',
    blurb: 'Write labels and names once.',
    commands: [
      { id: 'define', cmd: `{{- define "myapp.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
{{- end }}`, title: 'define', what: 'Gives a name to a piece of template.', use: 'Usually in _helpers.tpl. Prefix the name with the chart’s name, so it cannot clash with other charts.', parts: [['define "name"', 'Start the piece.'], ['end', 'End it.']] },
      { id: 'include', cmd: `labels:
  {{- include "myapp.labels" . | nindent 2 }}`, title: 'include', what: 'Pastes a named piece here.', use: 'Every object that needs the labels.', parts: [['include "name" .', 'Paste it. The "." gives it the values and chart.'], ['| nindent 2', 'Then indent it.']], careful: 'Do not forget the "." after the name. Without it the piece cannot see .Values.' },
      { id: 'var', cmd: `{{- $name := include "myapp.fullname" . }}
name: {{ $name }}`, title: 'Variables', what: 'Saves a value under a name starting with $.', use: 'A value you use several times, or one you need inside with or range.', parts: [['$name :=', 'Make a variable.']], tips: ['$ alone means the top-level context, even inside with and range.'] },
    ],
  },
];

/* ===================================================================== *
 *  Errors
 * ===================================================================== */

const HM_ERROR_WORDS = [
  ['Render', 'Filling in the templates.'],
  ['Release', 'One install of a chart.'],
  ['Manifest', 'The YAML Helm sends to Kubernetes.'],
];

const HM_ERROR_GROUPS = [
  {
    id: 'cluster',
    tool: 'Connecting and installing',
    kind: 'log',
    title: 'Helm cannot reach or change the cluster',
    blurb: 'Messages from helm install and helm upgrade.',
    commands: [
      { id: 'unreach', cmd: 'Error: Kubernetes cluster unreachable: Get "http://localhost:8080/version": dial tcp 127.0.0.1:8080: connect: connection refused', title: 'Cluster unreachable', what: 'Helm uses the same connection settings as kubectl, and found none that work.', use: 'No kubeconfig, a stopped minikube or kind cluster, or the wrong context.', parts: [['localhost:8080', 'The default when no configuration is found.']], tips: ['Check kubectl get nodes first. If kubectl works, Helm will.', 'Check KUBECONFIG and kubectl config current-context.'] },
      { id: 'inuse', cmd: 'Error: INSTALLATION FAILED: cannot re-use a name that is still in use', title: 'Name still in use', what: 'A release with this name already exists in the namespace.', use: 'You ran helm install twice.', parts: [['name that is still in use', 'The release name is taken.']], tips: ['Use helm upgrade --install, which works both times.', 'helm list -A shows what exists.'] },
      { id: 'inprogress', cmd: 'Error: UPGRADE FAILED: another operation (install/upgrade/rollback) is in progress', title: 'Another operation is in progress', what: 'The release is stuck in a "pending" state, often after a cancelled upgrade.', use: 'Pressing Ctrl+C in the middle of an upgrade, or a CI job that was killed.', parts: [['pending', 'The release never finished.']], tips: ['helm history NAME shows a pending revision.', 'helm rollback NAME REVISION to the last good one.', 'As a last resort, delete the pending release Secret (sh.helm.release.v1.NAME.vN) with kubectl.'] },
      { id: 'nodeployed', cmd: 'Error: UPGRADE FAILED: "myapp" has no deployed releases', title: 'No deployed releases', what: 'The first install failed, so there is nothing to upgrade.', use: 'A failed first install without --atomic.', parts: [['no deployed releases', 'Every revision is failed.']], tips: ['helm uninstall NAME, fix the problem, then install again.'] },
      { id: 'timeout', cmd: 'Error: INSTALLATION FAILED: context deadline exceeded', title: 'Timed out waiting', what: 'With --wait, the pods did not become ready in time (5 minutes by default).', use: 'A pod that cannot start: image not found, failing probe, not enough CPU.', parts: [['context deadline exceeded', 'The timeout passed.']], tips: ['Look at the pods: kubectl get pods, kubectl describe pod.', 'Raise the wait with --timeout 10m for a slow app.'] },
      { id: 'exists', cmd: 'Error: rendered manifests contain a resource that already exists. Unable to continue with install: Service "myapp" in namespace "default" exists and cannot be imported into the current release', title: 'Resource already exists', what: 'Something with the same name was made by kubectl or another release.', use: 'You applied YAML by hand before using Helm.', parts: [['cannot be imported', 'Helm only manages what it made.']], tips: ['Delete the old object, or use another release name.'] },
    ],
  },
  {
    id: 'render',
    tool: 'Rendering',
    kind: 'log',
    title: 'The templates will not render',
    blurb: 'Find these with helm template or helm lint, no cluster needed.',
    commands: [
      { id: 'nochart', cmd: 'Error: Chart.yaml file is missing', title: 'Chart.yaml is missing', what: 'Helm looked in this folder and found no Chart.yaml.', use: 'Running helm from the wrong folder.', parts: [['Chart.yaml', 'The file every chart needs.']], tips: ['cd into the chart folder, or give its path: helm lint ./myapp.'] },
      { id: 'nilptr', cmd: 'Error: template: myapp/templates/deployment.yaml:21:28: executing "myapp/templates/deployment.yaml" at <.Values.probes.path>: nil pointer evaluating interface {}.path', title: 'nil pointer evaluating', what: 'The template asked for a value that is not in values.yaml.', use: 'A typo, a missing key, or a parent that is not set.', parts: [['deployment.yaml:21:28', 'File, line and column.'], ['.Values.probes.path', 'The value it wanted.'], ['nil pointer', '"probes" does not exist, so it has no "path".']], tips: ['Add the key to values.yaml.', 'To make it optional: {{- if .Values.probes }} ... {{- end }}.'] },
      { id: 'parseerr', cmd: 'Error: YAML parse error on myapp/templates/deployment.yaml: error converting YAML to JSON: yaml: line 18: did not find expected key', title: 'YAML parse error', what: 'The template rendered, but the result is not valid YAML. Usually wrong indentation.', use: 'A nindent number that does not match the place it sits in.', parts: [['line 18', 'A line of the RENDERED output, not of the template.']], tips: ['helm template ... --debug prints the broken YAML.', 'Check each nindent: the number is the column the block should start in.'] },
      { id: 'reqval', cmd: 'Error: execution error at (myapp/templates/deployment.yaml:23:21): image.tag is required: set it in values.yaml or with --set image.tag=1.0.0', title: 'A required value is missing', what: 'The chart refuses to render without this value.', use: 'This is on purpose: it prevents an untagged image.', parts: [['image.tag is required', 'Your chart’s own message.']], tips: ['Set it: --set image.tag=1.0.0, or add it to a values file.'] },
      { id: 'nofunc', cmd: 'Error: parse error at (myapp/templates/service.yaml:8): function "toYml" not defined', title: 'Function not defined', what: 'A function name is misspelled.', use: 'toYml instead of toYaml.', parts: [['toYml', 'The name that does not exist.']], tips: ['Names are case-sensitive: toYaml, nindent, trimSuffix.'] },
      { id: 'unclosed', cmd: 'Error: parse error at (myapp/templates/ingress.yaml:30): unexpected EOF', title: 'Unexpected EOF', what: 'An if, with or range was never closed.', use: 'A missing {{- end }}.', parts: [['EOF', 'End of file: Helm reached it still waiting for an end.']], tips: ['Count them: every if, with, range and define needs one end.'] },
      { id: 'nokey', cmd: 'Error: template: myapp/templates/deployment.yaml:8:20: executing ... at <.Values.autoscaling.enabled>: nil pointer evaluating interface {}.enabled', title: 'Parent key missing', what: 'The key before the last dot is not in values.yaml.', use: 'A template that uses autoscaling, with no autoscaling: block in values.', parts: [['autoscaling', 'Missing, so ".enabled" has nothing to read from.']], tips: ['Add the block with enabled: false.'] },
    ],
  },
  {
    id: 'apply',
    tool: 'Kubernetes refuses',
    kind: 'log',
    title: 'Rendered fine, but Kubernetes says no',
    blurb: 'The YAML is valid, but not accepted by the cluster.',
    commands: [
      { id: 'unknownfield', cmd: 'Error: INSTALLATION FAILED: unable to build kubernetes objects from release manifest: error validating "": error validating data: ValidationError(Deployment.spec.template.spec.containers[0]): unknown field "port" in io.k8s.api.core.v1.Container', title: 'Unknown field', what: 'A key does not exist at that level in a Kubernetes object.', use: 'A typo (port instead of ports), or a block at the wrong indent.', parts: [['Deployment.spec.template.spec.containers[0]', 'Where.'], ['unknown field "port"', 'What.']], tips: ['kubectl explain deployment.spec.template.spec.containers lists the real fields.'] },
      { id: 'nomatch', cmd: 'Error: unable to build kubernetes objects from release manifest: resource mapping not found for name: "myapp" namespace: "" from "": no matches for kind "Ingress" in version "networking.k8s.io/v1beta1"', title: 'No matches for kind in version', what: 'The apiVersion in a template was removed from Kubernetes, or a custom kind is not installed.', use: 'An old chart on a new cluster.', parts: [['networking.k8s.io/v1beta1', 'Removed.']], tips: ['Use networking.k8s.io/v1 for Ingress, autoscaling/v2 for HPA, batch/v1 for CronJob.'] },
      { id: 'forbidden', cmd: 'Error: INSTALLATION FAILED: namespaces "prod" is forbidden: User "alice" cannot get resource "namespaces" in API group "" in the namespace "prod"', title: 'Forbidden', what: 'Your account may not do this in the cluster.', use: 'Missing permissions (RBAC).', parts: [['forbidden', 'Refused.'], ['User "alice"', 'Who.']], tips: ['kubectl auth can-i create deployments -n prod.', 'Ask for a Role and RoleBinding.'] },
      { id: 'immutable', cmd: 'Error: UPGRADE FAILED: cannot patch "myapp" with kind Deployment: Deployment.apps "myapp" is invalid: spec.selector: Invalid value: ... field is immutable', title: 'Field is immutable', what: 'A field that cannot change after creation was changed. A Deployment’s selector is the usual one.', use: 'Changed the labels used in selectorLabels.', parts: [['immutable', 'Cannot be changed in place.']], tips: ['Keep selector labels the same forever.', 'To change them: helm uninstall and install again, which causes a short outage.'] },
      { id: 'schema', cmd: 'Error: values don\'t meet the specifications of the schema(s) in the following chart(s): myapp: - replicaCount: Invalid type. Expected: integer, given: string', title: 'Values do not meet the schema', what: 'The chart has a values.schema.json and your value does not match it.', use: 'A number written in quotes, or a missing required key.', parts: [['replicaCount', 'The value.'], ['Expected: integer', 'What the schema wants.']], tips: ['Write replicaCount: 3, not "3". With --set use --set-string only for text.'] },
    ],
  },
];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = {
  HM_CONCEPT_GROUPS, HM_CONCEPT_WORDS, HM_COMMAND_GROUPS, HM_COMMAND_WORDS,
  HM_TEMPLATE_GROUPS, HM_TEMPLATE_WORDS, HM_ERROR_GROUPS, HM_ERROR_WORDS,
};
