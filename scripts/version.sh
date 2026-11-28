#!/bin/sh
# Versionsangabe „JJJJ.MM.TT (build)“: Datum des Commits (deutsche Zeit) und sein Kurz-Hash,
# z. B. „2026.11.28 (16c218f)“. Gleicher Commit = gleiche Version. Gebraucht beim Bauen (APP_VERSION):
#   APP_VERSION=$(sh scripts/version.sh) docker compose up -d --build
set -eu
cd "$(dirname "$0")/.."
g() { git -c safe.directory='*' "$@"; }
printf '%s (%s)\n' "$(TZ=Europe/Berlin g log -1 --date=format-local:%Y.%m.%d --format=%cd)" "$(g rev-parse --short HEAD)"
