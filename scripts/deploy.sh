#!/usr/bin/env bash
# Deploys a commit (default: main) to the pasta service on this machine. Only what is committed goes.
#   scripts/deploy.sh [ref]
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

git archive "$ref" | sudo -n -H -u pasta "$receive"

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
