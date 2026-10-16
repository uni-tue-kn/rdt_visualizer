#!/usr/bin/env bash
# Deploys only the files the web app needs to the static web root.
#
#   ./deploy.sh user@host            -> user@host:/srv/transport_gdi/
#   ./deploy.sh user@host:/some/dir  -> custom remote directory
#   ./deploy.sh /srv/transport_gdi   -> local directory (when run on the server)
#   ./deploy.sh -n user@host         -> dry run: show what would change
#
# The target can also be set with DEPLOY_TARGET. Never deployed: .git, tests,
# docs, README, private material (PDFs) and the disabled TCP parts.
set -euo pipefail

cd "$(dirname "$0")"

DRY=()
if [[ "${1:-}" == "-n" || "${1:-}" == "--dry-run" ]]; then
  DRY=(--dry-run)
  shift
fi

TARGET="${1:-${DEPLOY_TARGET:-}}"
if [[ -z "$TARGET" ]]; then
  echo "usage: $0 [-n] user@host[:/path] | /local/path   (or set DEPLOY_TARGET)" >&2
  exit 1
fi
# bare "user@host" -> default web root
if [[ "$TARGET" != *:* && "$TARGET" != /* ]]; then
  TARGET="$TARGET:/srv/transport_gdi"
fi
TARGET="${TARGET%/}/"

FILES=(index.html LICENSE COPYRIGHT css js assets)
for f in "${FILES[@]}"; do
  [[ -e "$f" ]] || { echo "missing $f" >&2; exit 1; }
done

if command -v node >/dev/null 2>&1; then
  echo "Running tests ..."
  node --test tests/*.test.js >/dev/null || { echo "tests failed, not deploying" >&2; exit 1; }
fi

echo "Deploying to $TARGET ${DRY[*]:-}"
rsync -rlt --delete --itemize-changes --chmod=D755,F644 "${DRY[@]}" \
  --exclude 'js/cc/' \
  --exclude 'js/protocols/tcpconn.js' \
  --exclude '.*' \
  --exclude '*.pdf' \
  "${FILES[@]}" "$TARGET"
