#!/usr/bin/env bash
# The receiving end of scripts/deploy.sh. It runs as the `pasta` user, reads a tar of the checkout on its input,
# puts it in place of ~/pasta, and runs scripts/install.sh from it. What was there before is kept as ~/pasta.old.
# Everything pasted lives in ~/.local/share/pasta, which this never touches.
#
# Installed once, as root, at /usr/local/bin/pasta-deploy-receive, with a sudoers line that lets the deploying
# user run exactly this as pasta without a password (see the deploy skill).
set -euo pipefail

[ "$(id -un)" = pasta ] || { echo "this runs as the pasta user" >&2; exit 1; }
export HOME="$(getent passwd pasta | cut -d: -f6)"
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export PATH="$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin"

cd "$HOME"
new="$(mktemp -d "$HOME/pasta.new.XXXXXX")"
trap 'rm -rf "$new"' EXIT
tar -x -C "$new" --no-same-owner
[ -x "$new/scripts/install.sh" ] || { echo "what was sent is not a pasta checkout" >&2; exit 1; }

# Installed packages carry over, so the install only fetches what changed.
if [ -d "$HOME/pasta/node_modules" ]; then mv "$HOME/pasta/node_modules" "$new/node_modules"; fi
rm -rf "$HOME/pasta.old"
if [ -e "$HOME/pasta" ]; then mv "$HOME/pasta" "$HOME/pasta.old"; fi
mv "$new" "$HOME/pasta"
trap - EXIT

cd "$HOME/pasta"
exec scripts/install.sh
