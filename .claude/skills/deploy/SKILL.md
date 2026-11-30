---
name: deploy
description: Deploy pasta to the server it runs on (this machine, as the `pasta` user). Use when asked to deploy, release, ship or update pasta, e.g. "deploy from main", "deploy pasta", "push this live".
---

# Deploying pasta

Pasta runs on this machine as two systemd user services of the `pasta` user (`scripts/install.sh` explains them)
and is served at its tailnet address by that user's own Tailscale node. A deploy replaces `/home/pasta/pasta` with
a commit from this repository and restarts the app. What people pasted lives in `/home/pasta/.local/share/pasta`
and is never touched. The owner's token, the lock and the core's log are in `/home/pasta/.pasta`, which the
install makes once and then keeps.

## Steps

1. **Say what will go.** Only committed work is deployed. Run `git status --short` and `git log -1 --oneline main`.
   If there are uncommitted changes, or the current branch is ahead of `main`, tell the person what will be left
   out. Do not commit or merge for them unless they ask.
2. **Check it.** `bun run typecheck` and `bun test`. If either fails, stop and report; do not deploy.
3. **Deploy.** `scripts/deploy.sh main` (or the ref the person named). It sends that commit to the `pasta` user,
   runs the install there, and waits for the app to answer.
   To set what shared links start with, `PASTA_LINK=go/pasta scripts/deploy.sh main`; once set, later deploys
   keep it.
4. **Report** the commit deployed and the script's last line. If it says pasta does not answer, say so plainly:
   the previous checkout is at `/home/pasta/pasta.old`, and the app's log is
   `journalctl --user -u pasta -n 30` run as `pasta`, which only the person can do.

## Rules

- Never run `tailscale`. A deploy changes nothing about how the page is published.
- Never deploy a ref the person did not name. With none named, it is `main`.
- Only the page's port (7278) is published. The core's (7277) is for the command line and agents on this
  machine: never suggest publishing it.
- A ref whose `package.json` depends on a folder of this machine (`file:../spacemonkey`) cannot be deployed:
  the script refuses it. Say so; pinning it to a tag is the person's call.
- The core also logs to `/home/pasta/.pasta/logs/core.log`, which only the person can read.
- `sudo` is only ever used through `scripts/deploy.sh`. If anything else seems to need it, stop and ask.

## One-time setup

`scripts/deploy.sh` exits with status 2 and "the one-time setup has not been done" until the person has run
these, from their own account (they need the sudo password, so give them the commands; do not try them):

```sh
sudo install -m 755 -o root -g root scripts/deploy-receive.sh /usr/local/bin/pasta-deploy-receive
echo "$USER ALL=(pasta) NOPASSWD: /usr/local/bin/pasta-deploy-receive" | sudo tee /etc/sudoers.d/pasta-deploy
sudo chmod 440 /etc/sudoers.d/pasta-deploy
sudo visudo -cf /etc/sudoers.d/pasta-deploy
```

This lets that account run one program as `pasta` without a password: the receiver, which unpacks what it is sent
and runs its install script. If `scripts/deploy-receive.sh` changes, the first line has to be run again.
