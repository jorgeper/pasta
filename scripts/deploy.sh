#!/usr/bin/env bash
# Deploys a commit (default: main) to the pasta service on this machine. Only what is committed goes.
#   scripts/deploy.sh [ref]
# PASTA_LINK, when set, goes with it (sudo would drop it from the environment): `PASTA_LINK=go/pasta scripts/deploy.sh`.
# It needs the one-time setup in .claude/skills/deploy/SKILL.md.
set -euo pipefail

cd "$(dirname "$0")/.."
ref="${1:-main}"
port="${PASTA_PORT:-7278}"
receive=/usr/local/bin/pasta-deploy-receive

commit="$(git rev-parse --short "$ref^{commit}")"
echo "deploying $ref ($commit): $(git log -1 --format=%s "$ref")"

if ! sudo -n -l -u pasta "$receive" >/dev/null 2>&1; then
  echo "the one-time setup has not been done: see .claude/skills/deploy/SKILL.md" >&2
  exit 2
fi

# A dependency that is a folder of this machine is not there for the pasta user: the install would fail with the
# new checkout already in place.
if git show "$ref:package.json" | grep -qE '"(file|link):'; then
  echo "$ref depends on a folder of this machine (see package.json): pin it to a tag before deploying" >&2
  exit 1
fi

extra=()
if [ -n "${PASTA_LINK:-}" ]; then
  case "$PASTA_LINK" in *[!A-Za-z0-9./:_-]*) echo "PASTA_LINK may only hold letters, digits and . / : _ -" >&2; exit 1 ;; esac
  extra=(--add-virtual-file="deploy.env:PASTA_LINK=$PASTA_LINK")
fi
git archive "${extra[@]}" "$ref" | sudo -n -H -u pasta "$receive"

# The service was just restarted: give it a moment, then ask it for the page.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fs -m 2 "http://127.0.0.1:$port/" | grep -q "<title>Pasta</title>"; then
    echo "deployed $commit: pasta answers on port $port"
    exit 0
  fi
  sleep 1
done
echo "deployed $commit, but pasta does not answer on port $port" >&2
exit 1
