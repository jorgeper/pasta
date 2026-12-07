#!/usr/bin/env bash
# Sets pasta up on a Linux machine as two systemd user services:
#   pasta            the app, on localhost: the page's port, which is published, and the core's, which never is
#   pasta-tailscale  a second Tailscale node, named "pasta", that only this user runs. It is what gives the
#                    app its own address (https://pasta.<tailnet>.ts.net) apart from the machine's.
# Run it from the checkout, as the user that will own it. It asks for nothing and needs no root, except the
# one `loginctl` line it prints at the end. Safe to run again after `git pull`.
# It also makes ~/.pasta (the owner's token, the lock and the log) and the `pasta` command in ~/.local/bin.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
bun="$(command -v bun || echo "$HOME/.bun/bin/bun")"
tailscaled="$(command -v tailscaled || echo /usr/sbin/tailscaled)"
port="${PASTA_PORT:-7278}"
# What shared links start with, e.g. `PASTA_LINK=go/pasta scripts/install.sh` when a golink leads here.
# A deploy sends it in `deploy.env`; with neither, the one the service already has is kept.
link="${PASTA_LINK:-}"
if [ -z "$link" ] && [ -f "$here/deploy.env" ]; then link="$(sed -n 's/^PASTA_LINK=//p' "$here/deploy.env")"; fi
if [ -z "$link" ] && [ -f "$HOME/.config/systemd/user/pasta.service" ]; then
  link="$(sed -n 's/^Environment=PASTA_LINK=//p' "$HOME/.config/systemd/user/pasta.service")"
fi
units="$HOME/.config/systemd/user"
state="$HOME/.local/share/pasta-tailscale"
sock="\$XDG_RUNTIME_DIR/pasta-tailscale.sock"

[ -x "$bun" ] || { echo "bun was not found: install it from https://bun.sh first" >&2; exit 1; }
[ -x "$tailscaled" ] || { echo "tailscaled was not found: install Tailscale first" >&2; exit 1; }

(cd "$here" && "$bun" install --frozen-lockfile --production)
mkdir -p "$units" "$state" "$HOME/.local/share/pasta" "$HOME/.local/bin"

# The folder with the owner's token, which the command line reads. Run again, it keeps the token it made.
"$bun" "$here/src/main.ts" setup >/dev/null

# `pasta list`, `pasta add`, `pasta token create …` for this user, who is the owner.
printf '#!/bin/sh\nexec "%s" "%s/src/main.ts" "$@"\n' "$bun" "$here" > "$HOME/.local/bin/pasta"
chmod 755 "$HOME/.local/bin/pasta"

# The full address, once the node is logged in: with it the app sends `http://pasta/` on to the HTTPS page.
url=""
real_sock="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/pasta-tailscale.sock"
if [ -S "$real_sock" ]; then
  name="$(tailscale --socket="$real_sock" status --json 2>/dev/null \
    | "$bun" -e 'try { console.log(JSON.parse(await Bun.stdin.text()).CertDomains?.[0] ?? "") } catch {}' 2>/dev/null || true)"
  [ -n "$name" ] && url="https://$name"
fi

cat > "$units/pasta.service" <<EOF
[Unit]
Description=pasta
After=network-online.target

[Service]
WorkingDirectory=$here
ExecStart=$bun $here/src/main.ts serve
Environment=PASTA_PORT=$port
Environment=PASTA_URL=$url
Environment=PASTA_LINK=$link
# Dictation, when it is set up: PASTA_SAYWHAT_URL and PASTA_SAYWHAT_TOKEN, in a file only this user can read,
# which no install or deploy touches. See "Dictation" in the README.
EnvironmentFile=-$HOME/.pasta/saywhat.env
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

cat > "$units/pasta-tailscale.service" <<EOF
[Unit]
Description=Tailscale node for pasta
After=network-online.target

[Service]
ExecStart=$tailscaled --tun=userspace-networking --statedir=$state --socket=%t/pasta-tailscale.sock --port=0
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable pasta pasta-tailscale
systemctl --user restart pasta pasta-tailscale

cat <<EOF

pasta is running on http://127.0.0.1:$port
${url:+and served at $url}
Its command line, for this user only, is ~/.local/bin/pasta: try "pasta help".

If this is the first time, these put it on your tailnet:

  tailscale --socket=$sock up --hostname=pasta
      (prints a link: open it and approve the new device)
  tailscale --socket=$sock serve --bg $port
      (prints the address, https://pasta.<your-tailnet>.ts.net)
  tailscale --socket=$sock serve --bg --http=80 $port
      (so that typing pasta/ in a browser works too)
  scripts/install.sh
      (once more, so the app learns its address and can send pasta/ on to it)

And once, as root, so it keeps running while you are logged out:

  sudo loginctl enable-linger $USER
EOF
