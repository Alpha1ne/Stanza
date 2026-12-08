#!/usr/bin/env bash
# Validates every generated monitoring file with the real tools.
# Usage: tests/check_monitoring.sh DUMP_DIR [BIN_DIR]
#   DUMP_DIR  the folder tests/dump_outputs.js wrote
#   BIN_DIR   folder holding promtool and amtool (default: use PATH)
set -euo pipefail
dump="${1:?dump dir}"
bin="${2:-}"
promtool="${bin:+$bin/}promtool"
amtool="${bin:+$bin/}amtool"
mon="$dump/monitoring"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail=0

# Prometheus files name rule and secret paths from inside a container, so
# point them at somewhere the check can see.
for f in "$mon"/prometheus-*/prometheus.yml "$mon"/stack-*/prometheus/prometheus.yml; do
  [ -f "$f" ] || continue
  sed 's#/etc/prometheus/rules/\*\.yml#/nonexistent/none-*.yml#' "$f" > "$work/p.yml"
  "$promtool" check config "$work/p.yml" > "$work/out" 2>&1 || { echo "FAIL $f"; cat "$work/out"; fail=1; }
done
for f in "$mon"/alerts-*/rules/alerts.yml "$mon"/stack-*/prometheus/rules/alerts.yml; do
  [ -f "$f" ] || continue
  "$promtool" check rules "$f" > "$work/out" 2>&1 || { echo "FAIL $f"; cat "$work/out"; fail=1; }
done
mkdir -p "$work/secrets"
echo x > "$work/secrets/smtp_password"
echo https://hooks.example.com/x > "$work/secrets/slack_webhook"
for f in "$mon"/alertmanager-*/alertmanager.yml "$mon"/stack-*/alertmanager/alertmanager.yml; do
  [ -f "$f" ] || continue
  sed "s#/etc/alertmanager/secrets#$work/secrets#" "$f" > "$work/a.yml"
  "$amtool" check-config "$work/a.yml" > "$work/out" 2>&1 || { echo "FAIL $f"; cat "$work/out"; fail=1; }
done
for d in "$mon"/stack-*; do
  [ -f "$d/docker-compose.yml" ] || continue
  (cd "$d" && GRAFANA_ADMIN_PASSWORD=abcdefghijkl123 docker compose config --quiet) || { echo "FAIL compose $d"; fail=1; }
  if (cd "$d" && env -u GRAFANA_ADMIN_PASSWORD docker compose config --quiet >/dev/null 2>&1); then
    echo "FAIL $d: compose started without a Grafana password"; fail=1
  fi
done
for j in "$mon"/grafana-*/grafana/dashboards/*.json "$mon"/stack-*/grafana/dashboards/*.json; do
  [ -f "$j" ] || continue
  python3 -m json.tool "$j" > /dev/null || { echo "FAIL $j"; fail=1; }
done
echo "monitoring check finished, fail=$fail"
exit "$fail"
