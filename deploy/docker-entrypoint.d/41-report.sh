#!/bin/sh
# Writes /report.json (src/report/settings.ts) from FEEDBACK_URL, the service that receives "Report a problem", and
# POSTHOG_KEY, the PostHog project key. Both empty: no file, no button, no statistics.
#
# The file is public. A PostHog personal key (phx_…) reads the project's data, so it is refused here.
set -eu

out=/usr/share/nginx/html/report.json
url="${FEEDBACK_URL:-}"
key="${POSTHOG_KEY:-}"

if [ -z "$url$key" ]; then
  rm -f "$out"
  echo "41-report: FEEDBACK_URL and POSTHOG_KEY unset, no /report.json"
  exit 0
fi
case "$url" in
  "" | https://*) ;;
  *) echo "41-report: FEEDBACK_URL must be https://…" >&2; exit 1 ;;
esac
case "$url" in
  *'"'* | *'\'* | *' '*) echo "41-report: FEEDBACK_URL holds a quote, backslash or space" >&2; exit 1 ;;
esac
case "$key" in
  "") ;;
  phc_*[!A-Za-z0-9_]* | phc_) echo "41-report: POSTHOG_KEY holds something else than a key" >&2; exit 1 ;;
  phc_*) ;;
  *) echo "41-report: POSTHOG_KEY must be the project key (phc_…): this file is public" >&2; exit 1 ;;
esac

printf '{ "feedbackUrl": "%s", "posthogKey": "%s" }\n' "$url" "$key" > "$out"
echo "41-report: wrote /report.json"
