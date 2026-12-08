const path=require('path');const ROOT=path.resolve(__dirname,'..');const {SUITES}=require(path.join(ROOT,'tools.js'));const {Tester}=require(path.join(ROOT,'tester.js'));
let n=0,bad=0;
const def=t=>{const v={};for(const g of t.groups)for(const f of g.fields)v[f.id]=f.default;return v};
const key='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKlWEwgSh9vUk2F8Wa7hdRlPA x@y';
function variants(t){const v=def(t);if(t.id==='agent')v.pubKey=key;const out=[v];
 // flip every checkbox and cycle every select option, one at a time
 for(const g of t.groups)for(const f of g.fields){if(f.type==='check')out.push({...v,[f.id]:!v[f.id]});if(f.type==='select')for(const o of f.options)out.push({...v,[f.id]:Array.isArray(o)?o[0]:(o.value??o)});}
 if(t.id==='agent')out.push({...v,method:'inbound'});
 return out}
for(const s of SUITES)for(const t of s.tools||[]){if(!t.build)continue;
 for(const v of variants(t)){if(Object.keys(t.validate(v)).length)continue;n++;
  let r;try{r=Tester.test(t.build(v))}catch(e){bad++;console.log('THROW',s.id,t.id,e.message);continue}
  const errs=r.checks.filter(c=>c.level==='error');
  if(errs.length){bad++;console.log('ERR',s.id,t.id,JSON.stringify(v).slice(0,120),errs.map(e=>e.file+': '+e.name+' - '+e.detail).join(' | '))}
  if(!r.checks.length){bad++;console.log('NO CHECKS',s.id,t.id)}}}
console.log('variants tested',n,'problems',bad);
// negative tests: the tester must catch real mistakes
const mk=(path,text)=>({path,lines:text.split('\n').map(t=>({t}))});
const must=(name,files,pred)=>{const r=Tester.test(files);const ok=pred(r);if(!ok){bad++;console.log('MISSED',name,JSON.stringify(r.checks.filter(c=>c.level!=='pass').map(c=>c.name)))}else console.log('caught',name)};
must('yaml tab',[mk('site.yml','- name: x\n  hosts: all\n\ttasks: []')],r=>r.checks.some(c=>c.level==='error'));
must('play without hosts',[mk('site.yml','- name: x\n  tasks:\n    - ansible.builtin.ping:\n')],r=>r.checks.some(c=>c.level==='error'));
must('missing handler',[mk('site.yml','- hosts: all\n  tasks:\n    - name: a\n      ansible.builtin.copy:\n        src: a\n        dest: b\n      notify: restart nginx\n')],r=>r.checks.some(c=>c.name==='Handler exists'&&c.level==='error'));
must('inventory bad child',[mk('inventory.ini','[web]\nh1\n\n[prod:children]\nnope\n')],r=>r.checks.some(c=>c.name==='Group exists'&&c.level==='error'));
must('tf unbalanced',[mk('main.tf','resource "aws_instance" "a" {\n  ami = "x"\n')],r=>r.checks.some(c=>c.level==='error'));
must('tf missing arg',[mk('main.tf','resource "aws_instance" "a" {\n  ami = "x"\n}\n')],r=>r.checks.some(c=>c.name==='Required arguments'&&c.level==='error'));
must('tf aws key',[mk('main.tf','provider "aws" {\n  access_key = "AKIAABCDEFGHIJKLMNOP"\n}\n')],r=>r.checks.some(c=>c.name==='No keys in the code'&&c.level==='error'));
must('tf ssh open',[mk('sg.tf','resource "aws_security_group" "a" {\n  ingress {\n    from_port = 22\n    to_port = 22\n    cidr_blocks = ["0.0.0.0/0"]\n  }\n}\n')],r=>r.checks.some(c=>c.level==='warn'&&/SSH/.test(c.name)));
must('jenkins unbalanced',[mk('Jenkinsfile',"pipeline {\n  agent any\n  stages {\n    stage('a') {\n      steps {\n        sh 'x'\n      }\n    }\n")],r=>r.checks.some(c=>c.level==='error'));
must('jenkins no steps',[mk('Jenkinsfile',"pipeline {\n  agent any\n  stages {\n    stage('a') {\n    }\n  }\n}\n")],r=>r.checks.some(c=>c.name==='Stage has steps'&&c.level==='error'));
must('jenkins secret',[mk('Jenkinsfile',"pipeline {\n  agent any\n  stages {\n    stage('a') {\n      steps {\n        sh \"deploy --token ${API_TOKEN}\"\n      }\n    }\n  }\n}\n")],r=>r.checks.some(c=>c.level==='warn'&&/Secrets/.test(c.name)));
must('jenkins hardcoded pw',[mk('Jenkinsfile',"pipeline {\n  agent any\n  stages {\n    stage('a') {\n      steps {\n        sh 'x'\n      }\n    }\n  }\n  environment { password = 'hunter2hunter2' }\n}\n")],r=>r.checks.some(c=>c.level==='error'));
must('compose literal secret',[mk('docker-compose.yml','services:\n  a:\n    image: x\n    environment:\n      DB_PASSWORD: hunter2\n')],r=>r.checks.some(c=>c.name==='No secrets in compose'&&c.level==='error'));
must('compose missing volume',[mk('docker-compose.yml','services:\n  a:\n    image: x\n    volumes:\n      - data:/d\n')],r=>r.checks.some(c=>c.name==='Volume is declared'&&c.level==='error'));
must('gitignore lacks .env',[mk('.env.example','A=1'),mk('.gitignore','node_modules')],r=>r.checks.some(c=>c.name==='.env is ignored'&&c.level==='error'));
must('shell chmod 777',[mk('x.sh','#!/usr/bin/env bash\nchmod 777 /tmp/x\n')],r=>r.checks.some(c=>c.level==='error'));
const has=(r,name,lvl)=>r.checks.some(c=>c.name.startsWith(name)&&c.level===lvl);
const dep=(extra='',img='myapp:1.0',sel='myapp',lab='myapp')=>`apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: myapp\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: ${sel}\n  template:\n    metadata:\n      labels:\n        app: ${lab}\n    spec:\n      containers:\n        - name: myapp\n          image: ${img}\n${extra}`;
must('latest tag',[mk('d.yaml',dep('','myapp:latest'))],r=>has(r,'Image is pinned','error'));
must('no tag',[mk('d.yaml',dep('','myapp'))],r=>has(r,'Image is pinned','error'));
must('selector mismatch',[mk('d.yaml',dep('','myapp:1.0','a','b'))],r=>has(r,'Selector matches','error'));
must('no limits',[mk('d.yaml',dep())],r=>has(r,'Limits are set','warn'));
must('privileged',[mk('d.yaml',dep('          securityContext:\n            privileged: true\n'))],r=>has(r,'Not privileged','error'));
must('plain secret env',[mk('d.yaml',dep('          env:\n            - name: DB_PASSWORD\n              value: hunter2\n'))],r=>has(r,'No secret in plain','error'));
must('limit<request',[mk('d.yaml',dep('          resources:\n            requests: {cpu: 500m}\n            limits: {cpu: 100m}\n'))],r=>has(r,'cpu limit','error'));
must('removed api',[mk('d.yaml','apiVersion: extensions/v1beta1\nkind: Deployment\nmetadata:\n  name: a\n')],r=>has(r,'apiVersion still','error'));
must('bad name',[mk('d.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: My_Config\n')],r=>has(r,'Name is valid','error'));
must('svc no match',[mk('a.yaml',dep()),mk('s.yaml','apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  selector:\n    app: other\n  ports:\n    - port: 80\n')],r=>has(r,'Selector finds','error'));
must('nodeport range',[mk('s.yaml','apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  type: NodePort\n  selector:\n    app: a\n  ports:\n    - port: 80\n      nodePort: 80\n')],r=>has(r,'nodePort','error'));
must('ingress no pathType',[mk('i.yaml','apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: i\nspec:\n  rules:\n    - host: a.example.com\n      http:\n        paths:\n          - path: /\n            backend:\n              service:\n                name: s\n                port:\n                  number: 80\n')],r=>has(r,'pathType is set','error'));
must('ingress missing svc',[mk('a.yaml','apiVersion: v1\nkind: Service\nmetadata:\n  name: other\nspec:\n  ports:\n    - port: 80\n'),mk('i.yaml','apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: i\nspec:\n  rules:\n    - http:\n        paths:\n          - path: /\n            pathType: Prefix\n            backend:\n              service:\n                name: s\n                port:\n                  number: 80\n')],r=>has(r,'Backend Service exists','error'));
must('hpa min>max',[mk('h.yaml','apiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: h\nspec:\n  minReplicas: 5\n  maxReplicas: 2\n  scaleTargetRef:\n    apiVersion: apps/v1\n    kind: Deployment\n    name: myapp\n')],r=>has(r,'min is not above','error'));
must('hpa no cpu req',[mk('a.yaml',dep()),mk('h.yaml','apiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: h\nspec:\n  minReplicas: 1\n  maxReplicas: 3\n  scaleTargetRef:\n    apiVersion: apps/v1\n    kind: Deployment\n    name: myapp\n  metrics:\n    - type: Resource\n      resource:\n        name: cpu\n        target:\n          type: Utilization\n          averageUtilization: 70\n')],r=>has(r,'Target has CPU','error'));
must('cron bad schedule',[mk('c.yaml','apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: c\nspec:\n  schedule: "* * *"\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: Always\n          containers:\n            - name: c\n              image: x:1\n')],r=>has(r,'Schedule has 5','error')&&has(r,'restartPolicy','error'));
must('secret file',[mk('s.yaml','apiVersion: v1\nkind: Secret\nmetadata:\n  name: s\ndata:\n  a: Yg==\n')],r=>has(r,'No secret values','warn'));
must('configmap secret',[mk('c.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: c\ndata:\n  API_TOKEN: abc123abc\n')],r=>has(r,'No secrets in a ConfigMap','error'));
must('probe port name',[mk('d.yaml',dep('          readinessProbe:\n            httpGet:\n              path: /\n              port: web\n'))],r=>has(r,'Probe port exists','error'));
must('mount no volume',[mk('d.yaml',dep('          volumeMounts:\n            - name: v\n              mountPath: /v\n'))],r=>has(r,'Mounted volume exists','error'));
must('argo not k8s',[mk('a.yaml','apiVersion: argoproj.io/v1alpha1\nkind: Application\nmetadata:\n  name: a\n')],r=>r.checks.some(c=>c.name==='No finalizer'));
must('yaml tab',[mk('d.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n\tname: a\n')],r=>r.checks.some(c=>c.level==='error'));
must('dockerfile latest',[mk('Dockerfile','FROM node:latest\nCMD ["node","a.js"]\n')],r=>r.checks.some(c=>c.level!=='pass'&&/latest|pinned|tag/i.test(c.name+c.detail)));
must('dockerfile root',[mk('Dockerfile','FROM alpine:3.22\nCMD ["sh"]\n')],r=>r.checks.some(c=>c.level!=='pass'&&/root|USER/i.test(c.name+c.detail)));

// ---- Helm
const chart=(extra='')=>[mk('c/Chart.yaml','apiVersion: v2\nname: c\nversion: 0.1.0\nappVersion: "1"\n'+extra),mk('c/values.yaml','image:\n  repository: a/b\n  tag: "1.0"\nreplicaCount: 1\nresources:\n  requests: {cpu: 1m}\n  limits: {cpu: 2m}\nsecurityContext:\n  runAsNonRoot: true\n')];
const tpl=(body)=>mk('c/templates/deployment.yaml',body);
must('helm bad version',[mk('Chart.yaml','apiVersion: v2\nname: c\nversion: one\n')],r=>has(r,'Version is semver','error'));
must('helm v1',[mk('Chart.yaml','apiVersion: v1\nname: c\nversion: 0.1.0\n')],r=>has(r,'apiVersion is v2','warn'));
must('helm missing end',[...chart(),tpl('apiVersion: apps/v1\nkind: Deployment\n{{- if .Values.replicaCount }}\nspec: {}\n')],r=>has(r,'Every if has an end','error'));
must('helm unmatched braces',[tpl('name: {{ .Values.x }\n')],r=>has(r,'Braces match','error'));
must('helm nil pointer',[...chart(),tpl('apiVersion: apps/v1\nkind: Deployment\nspec:\n  r: {{ .Values.probes.path }}\n')],r=>has(r,'Value exists','error'));
must('helm missing leaf',[...chart(),tpl('apiVersion: apps/v1\nkind: Deployment\nspec:\n  r: {{ .Values.nothing }}\n')],r=>has(r,'Value exists','warn'));
must('helm include no dot',[...chart(),mk('c/templates/_helpers.tpl','{{- define "c.name" -}}x{{- end }}'),tpl('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ include "c.name" }}\n')],r=>has(r,'include has a dot','error'));
must('helm include undefined',[...chart(),mk('c/templates/_helpers.tpl','{{- define "c.name" -}}x{{- end }}'),tpl('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ include "c.nope" . }}\n')],r=>has(r,'include finds','error'));
must('helm toYaml no indent',[...chart(),tpl('apiVersion: apps/v1\nkind: Deployment\nspec:\n  r: {{ toYaml .Values.resources }}\n')],r=>has(r,'toYaml is indented','warn'));
must('helm latest image',[...chart(),tpl('apiVersion: apps/v1\nkind: Deployment\nspec:\n  image: nginx:latest\n')],r=>has(r,'Image is pinned','error'));
must('helm values secret',[mk('values.yaml','db:\n  password: hunter2hunter2\n')],r=>has(r,'No secrets in values','error'));
must('helm values latest',[mk('values.yaml','image:\n  tag: latest\n')],r=>has(r,'Tag is pinned','error'));
must('helm values number tag',[mk('values.yaml','image:\n  tag: 1.10\n')],r=>has(r,'Tag is quoted','warn'));
must('helm env values typo',[...chart(),mk('c/values-prod.yaml','replicaCout: 3\n')],r=>has(r,'Key exists in the chart','warn'));
// ---- Kustomize
const kz=(t)=>mk('k/kustomization.yaml',t);
must('kz deprecated',[kz('resources:\n  - a.yaml\ncommonLabels:\n  a: b\n')],r=>has(r,'No deprecated','warn'));
must('kz unknown field',[kz('resource:\n  - a.yaml\n')],r=>has(r,'Field name is known','error'));
must('kz missing file',[kz('resources:\n  - gone.yaml\n'),mk('k/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'Resource exists','error'));
must('kz dup file',[kz('resources:\n  - a.yaml\n  - a.yaml\n'),mk('k/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'No file listed twice','error'));
must('kz latest tag',[kz('resources:\n  - a.yaml\nimages:\n  - name: x\n    newTag: latest\n'),mk('k/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'Tag is pinned','error'));
must('kz secret literal',[kz('resources:\n  - a.yaml\nsecretGenerator:\n  - name: s\n    literals:\n      - PASSWORD=hunter2\n'),mk('k/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'No secrets in Git','error'));
must('kz cm secret',[kz('configMapGenerator:\n  - name: c\n    literals:\n      - API_TOKEN=abcdef123456\n')],r=>has(r,'No secrets in a ConfigMap','error'));
must('kz replicas target',[kz('resources:\n  - d.yaml\nreplicas:\n  - name: other\n    count: 3\n'),mk('k/d.yaml','apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: app\nspec:\n  selector:\n    matchLabels: {a: b}\n  template:\n    metadata:\n      labels: {a: b}\n    spec:\n      containers:\n        - name: app\n          image: x:1\n')],r=>has(r,'Replica target exists','error'));
must('kz merge without base',[kz('resources:\n  - ../base\nconfigMapGenerator:\n  - name: c\n    behavior: merge\n    literals:\n      - A=b\n'),mk('base/kustomization.yaml','resources:\n  - a.yaml\n'),mk('base/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'Generator has something to merge','error'));
must('kz patch no name',[mk('patch-x.yaml','apiVersion: apps/v1\nkind: Deployment\nspec: {}\n')],r=>has(r,'Has a name','error'));
must('kz bad folder',[kz('resources:\n  - ../base\n'),mk('base/a.yaml','apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')],r=>has(r,'Folder has a kustomization','error'));

// ---- monitoring negatives
const PROM='global:\n  scrape_interval: 15s\nscrape_configs:\n  - job_name: node\n    static_configs:\n      - targets:\n          - web1:9100\n';
const RULE=(expr,extra='    for: 5m\n    labels:\n      severity: critical\n    annotations:\n      summary: x\n')=>`groups:\n  - name: g\n    rules:\n      - alert: A\n        expr: ${expr}\n${extra.split('\n').map(l=>l?'    '+l:l).join('\n')}`;
must('prom bad interval',[mk('prometheus.yml',PROM.replace('15s','fast'))],r=>has(r,'Times are written','error'));
must('prom unknown key',[mk('prometheus.yml',PROM+'scrape_intervals: 1\n')],r=>has(r,'Field name is known','error'));
must('prom dup job',[mk('prometheus.yml',PROM+'  - job_name: node\n    static_configs:\n      - targets: [a:1]\n')],r=>has(r,'Job names are unique','error'));
must('prom target scheme',[mk('prometheus.yml',PROM.replace('web1:9100','http://web1:9100'))],r=>has(r,'Targets are host:port','error'));
must('prom no port',[mk('prometheus.yml',PROM.replace('web1:9100','web1'))],r=>has(r,'Targets are host:port','warn'));
must('prom no jobs',[mk('prometheus.yml','global:\n  scrape_interval: 15s\nscrape_configs: []\n')],r=>has(r,'Has scrape_configs','error'));
must('prom rules no am',[mk('prometheus.yml',PROM+'rule_files:\n  - r.yml\n')],r=>has(r,'Alerts have somewhere','warn'));
must('prom inline password',[mk('prometheus.yml',PROM.replace('    static_configs','    basic_auth:\n      username: u\n      password: hunter2hunter2\n    static_configs'))],r=>has(r,'No secret written','error'));
must('rule unbalanced',[mk('rules.yml',RULE('up == 0 and (x'))],r=>has(r,'Expression brackets','error'));
must('rule rate no range',[mk('rules.yml',RULE('rate(http_requests_total) > 1'))],r=>has(r,'rate() has a time range','error'));
must('rule no for',[mk('rules.yml',RULE('up == 0','    labels:\n      severity: critical\n    annotations:\n      summary: x\n'))],r=>has(r,'Alert waits','warn'));
must('rule bad for',[mk('rules.yml',RULE('up == 0','    for: soon\n    labels:\n      severity: critical\n'))],r=>has(r,'Times are written','error'));
must('rule no severity',[mk('rules.yml',RULE('up == 0','    for: 5m\n    annotations:\n      summary: x\n'))],r=>has(r,'Alert has a severity','warn'));
must('rule no expr',[mk('rules.yml','groups:\n  - name: g\n    rules:\n      - alert: A\n        for: 5m\n')],r=>has(r,'Rule has expr','error'));
const AM='route:\n  receiver: team\n  group_by: [alertname]\nreceivers:\n  - name: team\n    webhook_configs:\n      - url: https://x.example.com/a\n';
must('am missing receiver',[mk('alertmanager.yml',AM.replace('receiver: team','receiver: nope'))],r=>has(r,'Receiver exists','error'));
must('am inline smtp pw',[mk('alertmanager.yml','global:\n  smtp_auth_password: hunter2hunter2\n'+AM)],r=>has(r,'No secret written','error'));
must('am slack url',[mk('alertmanager.yml',AM.replace('webhook_configs:\n      - url: https://x.example.com/a','slack_configs:\n      - api_url: https://hooks.slack.com/services/T0/B0/abc'))],r=>has(r,'No secret written','error'));
must('am no group_by',[mk('alertmanager.yml',AM.replace('  group_by: [alertname]\n',''))],r=>has(r,'Alerts are bundled','warn'));
must('am bad time',[mk('alertmanager.yml',AM.replace('group_by','group_wait: soon\n  group_by'))],r=>has(r,'Times are written','error'));
must('am inhibit no equal',[mk('alertmanager.yml',AM+'inhibit_rules:\n  - source_matchers: [severity="critical"]\n    target_matchers: [severity="warning"]\n')],r=>has(r,'Inhibit rule has equal','warn'));
const DS='apiVersion: 1\ndatasources:\n  - name: P\n    type: prometheus\n    url: http://prometheus:9090\n';
must('grafana no url',[mk('p.yml','apiVersion: 1\ndatasources:\n  - name: P\n    type: prometheus\n')],r=>has(r,'Data source has a url','error'));
must('grafana localhost',[mk('p.yml',DS.replace('prometheus:9090','localhost:9090'))],r=>has(r,'URL works from Grafana','warn'));
must('grafana secret',[mk('p.yml',DS+'    basicAuthPassword: hunter2hunter2\n')],r=>has(r,'No secret written','error'));
must('grafana bad json',[mk('d.json','{"title": "x", "panels": [')],r=>has(r,'JSON syntax','error'));
must('grafana dup panel',[mk('d.json',JSON.stringify({title:'x',uid:'u',panels:[{id:1,type:'stat',gridPos:{w:6}},{id:1,type:'stat',gridPos:{w:6}}]}))],r=>has(r,'Panel ids are unique','error'));
must('grafana wide panel',[mk('d.json',JSON.stringify({title:'x',uid:'u',panels:[{id:1,type:'stat',gridPos:{w:30}}]}))],r=>has(r,'Panel fits the grid','error'));
process.exit(bad?1:0);
