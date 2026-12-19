# Stanza

Stanza is a no-backend web app that writes DevOps configuration files for you. Pick a tool, answer a few plain questions, and get a finished file. Beside every line, Stanza shows a short note in plain English explaining what that line does and why it is there.

## What is included

Each suite has generators (forms that write files, with a note beside every line) and reference pages (plain-English explanations with a "?" breakdown of every example).

| Suite | Generators | Reference pages |
|---|---|---|
| Ansible | inventory, ad-hoc commands, playbooks, roles | commands, modules, concepts |
| Terraform | provider, security groups, EC2, S3 | commands, HCL language, AWS resources |
| Jenkins | pipelines, multibranch, matrix, deploy, shared library, server and agent setup | concepts, steps, variables, plugins, errors, admin and CLI |
| GitHub Actions | CI, matrix, Docker, release, deploy, schedule, security | concepts and more |
| Argo CD | install, repository, project, application, ApplicationSet | concepts, fields, statuses |
| Docker | Dockerfiles for Python, Django, Node.js, static sites, front-end builds, Go and Java, plus Compose | commands and more |
| Kubernetes | Deployment, Service, Ingress, ConfigMap and Secret script, autoscaling, Namespace, CronJob | concepts, commands, and more |
| Helm | a full chart, a values file per environment | concepts, commands, template syntax, errors |
| Kustomize | base, overlay per environment | concepts, commands, kustomization.yaml fields, errors |
| Monitoring | prometheus.yml, alert rules, Alertmanager, Grafana data source and dashboard, a full Docker Compose stack | concepts, PromQL, config fields, errors |

**Check my file.** Paste or open a file and Stanza checks it (syntax, missing pieces, risky settings), shows a simulated dry run, and can **Explain** it: each line is matched with the notes Stanza writes for its own files. Matches by name are marked as guesses. Nothing is uploaded.

**Study notes.** Every generator has a Study notes button that downloads a Markdown sheet: your choices, each file with a line-by-line table, the commands and flags, and a few questions to test yourself. Convert it to PDF with any Markdown tool.

**Works offline.** After the first visit a service worker saves the app, and browsers that support it can install Stanza as an app. It stores only Stanza's own files.

## Running it

No install and no server.

1. Download or clone this repository.
2. Open `index.html` in a browser.

Nothing is uploaded. Everything runs in the browser with plain HTML, CSS and JavaScript. You can download each generated file, or all of them as a zip.

## Project layout

| File | What it does |
|---|---|
| `index.html` | The page structure. |
| `style.css` | Layout, colours (Frost and Midnight themes) and responsive rules. |
| `app.js` | Routing, the form, the file tabs, the notes and the reference pages. |
| `tools.js` | The Ansible generators and the list of suites and tools shown in the menu. |
| `terraform.js` | The Terraform generators. |
| `jenkins.js` | The Jenkins pipeline generators (Jenkinsfile). |
| `jenkins-more.js` | Multibranch, matrix, library, server setup and agent generators. |
| `commands.js`, `modules.js`, `concepts.js` | Ansible reference data. |
| `tf-commands.js`, `tf-concepts.js`, `tf-resources.js` | Terraform reference data. |
| `jk-ref.js`, `jk-ref2.js` | Jenkins reference data. |
| `gha.js`, `argocd.js`, `docker.js`, `kubernetes.js`, `helm.js`, `kustomize.js`, `monitoring.js` | The other generators. The matching `*-ref.js` files hold their reference pages. |
| `tester.js` | The checker and the simulated dry runs. |
| `study.js`, `explain.js` | Study-notes download and "Explain my config". |
| `sw.js`, `manifest.webmanifest` | Offline support and installability. |
| `zip.js` | Builds the downloadable zip without any library. |
| `brand/`, `fonts/` | Logos, icons and bundled fonts, so the page works offline. |
| `tests/` | Checker tests, browser tests (Playwright), an offline test and an accessibility check (axe-core). See `tests/README.md`. The same tests run in GitHub Actions. |

## Notes

- The reference examples were checked against real tools: `ansible-core` 2.22, OpenTofu 1.9.1 (a stand-in for Terraform) and a Groovy parser for the Jenkinsfiles. AWS resource arguments were checked against the AWS provider documentation. Nothing was applied to a real AWS account.
- Generated files were linted with shellcheck, hadolint, actionlint, kubeconform, kustomize, promtool, amtool and `docker compose config`. Helm charts were rendered with a stand-in template engine, and CI runs the real `helm lint` and `helm template`. Nothing was run on a real cluster, engine or AWS account. Image and action versions age. They were last checked against upstream releases on 19 December 2026 (Prometheus 3.17, Alertmanager 0.35, Grafana 13.4, node_exporter 1.13, Node 22/24/26, Python 3.12 to 3.14, Go 1.26/1.27, Java 17/21/25, Kubernetes schemas up to 1.38). Look up current ones before a real deployment.
- Product names are trademarks of their owners (Red Hat, HashiCorp, the Jenkins project, GitHub, Docker, Inc., The Linux Foundation, the CNCF projects Argo, Helm and Prometheus, and Grafana Labs). Stanza is an independent project and is not affiliated with them.
