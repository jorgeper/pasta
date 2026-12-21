# pasta

<p align="center">
  <img src="docs/pasta.png" alt="Pasta clipboard with red noodles and a tomato on gold" width="128" height="128">
</p>

A scratchpad for your own devices, served over [Tailscale](https://tailscale.com). Paste text, an image or a
file on your laptop and copy it on your phone, or the other way round. No accounts and no cloud: it runs on a
machine of yours, and being on your tailnet is the only key.

It exists to replace emailing things to yourself.

<p>
  <img src="docs/screenshot.png" alt="The scratchpad on a laptop: a paste box, then a code snippet, a Markdown note and a link, each with Copy, Download and Shelve" width="68%">
  <img src="docs/phone.png" alt="The same scratchpad on a phone" width="26%" align="top">
</p>

## What it does

- **One page, two jobs.** An empty paste box at the top, focused when the page opens, and the newest thing you
  pasted right under it. Both are on screen from the page's first response.
- **Anything goes in.** Text, images and files: `⌘V` anywhere on the page, drag and drop, the file picker, or
  `curl`.
- **Copy first.** Every item's first button is Copy. Text is copied as text, pictures as pictures, and other
  files as a link. `⌘C` with nothing selected copies the newest item.
- **Preview or raw.** Links, Markdown and code are detected and drawn (code is coloured); a switch shows the raw
  text. Detection is a guess, so the type chip on each item lets you correct it.
- **Full screen.** Any text item opens over the whole screen, scrolling both ways.
- **The pantry.** Shelving takes an item out of the pot and keeps it in the pantry (the archive), which is
  searchable; items can be restored. Toss (delete) removes an item for good.
- **Pots.** What you paste goes in a pot. Each person on the tailnet has their own, **Mine**, at `/`, with no
  sign-in: Tailscale says who is asking. **Everyone** is the pot everybody shares, at `/all`. A pot can also be
  shared by a few people, such as you and a friend, at `/pot/<name>`: only the people in it see it. The owner
  makes those, gives each a title like “Ana & Me”, and says who is in it, on the command line. The name in the
  top bar switches between your pots, and an item can be moved from one to another.
- **Links.** Anything in the Everyone pot can be shared: **Share** gives it a link named from its first
  words, like `go/pasta/deploy-checklist`, or a pasta shape when it has none, like `go/pasta/fusilli-417`, and
  copies it. The name above the item renames the link or takes it
  away. The link opens a page with that one item on it, which can be copied and downloaded but not changed.
- **Live.** Every open page updates the moment something changes on another device.
- **Settings.** The gear in the bar: light, dark or auto (what the device says), kept in that browser, and the
  versions of pasta, tofu and spacemonkey that are running. `pasta versions` prints the same.
- **English or Spanish.** The page speaks the browser's language when it is one of these, and English
  otherwise; Settings picks one for that browser. In Spanish, pots are cacerolas. The command line, the tools
  for agents and this README are in English only.
- **Dictation.** With [saywhat](https://github.com/jorgeper/saywhat) set up (see "Dictation" below), a
  microphone beside the paste box types what you say into it, at the cursor, as you speak, in English or
  Spanish. Nothing is sent until you send it.
- **Fast on a slow link.** What you send appears at once and can be copied before the server has answered.

## Using it

| | Laptop | Phone |
|---|---|---|
| Paste | `⌘V` anywhere, or drop a file on the page | the blue button, then the browser's own "Paste" bubble |
| Copy the newest item | `⌘C` with nothing selected | **Copy** on the item |
| Type something | type in the box, `Return` (`Shift`+`Return` for a new line) | type in the box, the blue button |
| Add a photo or file | `+` | `+` |
| Dictate | the microphone in the box, to start and to stop; then `Return` | the same; then the blue button |

From a terminal:

```sh
echo hello | curl --data-binary @- https://pasta.<tailnet>.ts.net/    # add text
curl -T photo.jpg https://pasta.<tailnet>.ts.net/                     # add a file
curl https://pasta.<tailnet>.ts.net/raw                               # print the newest item
curl https://pasta.<tailnet>.ts.net/deploy-checklist                  # print a shared item
```

These use your Mine pot. For Everyone, put `all` in the path: `…/all`, `…/all/photo.jpg`,
`…/all/raw`. For a pot you are in, `pot/<name>`: `…/pot/ana-me`, `…/pot/ana-me/photo.jpg`,
`…/pot/ana-me/raw`.

### On the machine it runs on: `pasta`

Everything the page does is also a command, for the user pasta runs as (`scripts/install.sh` puts `pasta` in
that user's `~/.local/bin`):

```sh
pasta add "milk and eggs"          # put text in the Everyone pot
make 2>&1 | pasta add -            # the same, from a pipe
pasta put /home/you/photo.jpg      # a file, by its whole path
pasta list                         # what is there, newest first: an id and the first words of each
pasta raw                          # the newest item, as it was pasted
pasta link <id>                    # give it a shared link, and print it
pasta help                         # all of them
```

The command line has no Tailscale login, so it works on the Everyone pot. It is the owner's, though, and the
owner alone may add `--for you@example.com` to work on a person's Mine pot, and `--space <pot>` to work on any
other pot.

Pots are made and changed here, and nowhere else:

```sh
pasta pot make "Ana & Me" you@github ana@github   # a pot, with the people in it: at /pot/ana-me
pasta pot make "Ana & Me" … --name ana             # the same, at /pot/ana
pasta pot rename ana-me "Ana, Ben & Me"            # a new title; the address stays
pasta pot add ana-me ben@github                    # more people
pasta pot remove ana-me ben@github                 # fewer; what is in it stays
pasta pot list                                     # every pot, its title, and who is in it
pasta pot delete ana-me                            # only when it is empty, or with --toss
```

### For agents: MCP tools

An agent token gets `add`, `list`, `get`, `raw` and the paste tools below, in the Everyone pot only.
It cannot see a person's Mine pot or any other pot, and cannot shelve, toss, move or share anything.

```sh
pasta token create helper          # prints an access token, once
```

- Over stdio, on the same machine: run `pasta mcp` with the token in `PASTA_MCP_TOKEN`.
- Over HTTP, on the same machine: `POST http://127.0.0.1:7277/mcp` with `Authorization: Bearer <token>`.

`pasta token list` and `pasta token revoke helper` are the rest of it.

### Interactive paste tools

With an MCP Apps host, `paste_browse` opens the newest active text. Search by words or filename, select
another paste, switch between Preview and Raw, copy or download it, or prepare a question in chat.
`paste_draft` opens an editable draft with a pot and optional filename. Nothing is saved by either view.
**Request approval** asks the host to confirm `paste_send` separately. Without a view, the tools still
return text. The views bundle tofu locally and talk only to the host, not to the standalone page.

To connect a chat app to Mine, Everyone or a managed pot, [grant one pot through Administration](docs/access/README.md#interactive-pastes).
An existing local agent token remains limited to Everyone. The standard Bun install applies the
Space Monkey patch for interactive results and editing connected apps.

### iPhone shortcuts

iOS does not let a web page appear in the share sheet, but a Shortcut can. These recipes follow from the API and
have not been tried on a phone yet. In the Shortcuts app:

- **Send to Pasta** (share sheet): turn on *Show in Share Sheet*, then one action, *Get Contents of URL*:
  URL `https://pasta.<tailnet>.ts.net/api/items`, Method `POST`, Request Body `File`, File `Shortcut Input`.
- **Clipboard to Pasta**: *Get Clipboard*, then the same action with File set to `Clipboard`.
- **Pasta to clipboard**: *Get Contents of URL* `https://pasta.<tailnet>.ts.net/raw`, then *Copy to Clipboard*.

The page can also be put on the home screen (Share, *Add to Home Screen*).

## Windows

Use a dedicated installation clone. Add its `bin` directory to your user Path once.
In PowerShell, from the root of that clone, run

```powershell
bun install --frozen-lockfile
pasta setup
pasta start
pasta doctor
pasta web link
```

Open the private link on this computer within five minutes. It works once. Signing in again
replaces the previous local session.
The signed-in Windows user is the administrator. Both the page (127.0.0.1 on port 7378)
and core (port 7377) listen only on this computer. Windows requires a private link and ignores
`PASTA_ADMIN` and `PASTA_URL`. Data lives under `~/.pasta/state/data`. An existing Linux
installation has its own data.

To [create a pot for yourself and connect an app](docs/access/README.md#on-a-personal-windows-installation),
open Settings → Administration → Pots. Choose your role under **Create for myself**.

Use `pasta status`, `pasta stop`, `pasta start` or `pasta restart` from any directory.
Pasta runs as your user. Start it again after a restart of Windows.

### Private tailnet access on Windows

By default only this PC can open the Windows page. To use HTTPS, set the full machine name
of your Pasta node in `~/.pasta/config.toml`. Replace the example below with the actual
lower-case name, without a scheme, port or slash.

```toml
[web]
tailnet_host = "pasta.example.ts.net"
```

Run `pasta restart`, then `pasta doctor`. Use Tailscale Serve on that node to forward HTTPS
on port 443 to the page at `http://127.0.0.1:7378`. Never publish the core on port 7377 or
use Funnel. Check that the HTTPS page asks you to sign in before generating a link.

- For your scratchpad, run `pasta web link tailnet`. Anyone who redeems the link gets your
  scratchpad and pot permissions, but cannot administer Pasta or approve apps.
- For Administration and app approval, run `pasta web link tailnet --admin <your-tailscale-login>`.
  Only that login can redeem it. In the same browser, [check Connected apps](docs/access/README.md#on-a-personal-windows-installation)
  and connect from Daemon using Pasta's HTTPS base address, without `/admin` or `/mcp`.
  Select one pot and approve only the actions you need. Switching from a local connection
  requires fresh consent. Keep the same HTTPS address across updates.

Open each private link within five minutes. A new link replaces the unused tailnet link.
Each device needs a Tailscale user identity. A session stays tied to the login that redeemed
the link. Up to eight HTTPS sessions can coexist. A ninth replaces the oldest.
Remove `tailnet_host` and restart
to stop accepting tailnet visits, then turn off that node's Serve proxy.

### Managing signed-in browsers on Windows

Sign in once per browser after upgrading from a version that kept sessions in memory.
Then bookmark the regular page address. Local and tailnet sign-ins, including administrator
access, survive restarts and updates. Each expires after 90 days of inactivity. If you
clear cookies, switch browsers or change the address, open a fresh link.

On the Windows PC, run `pasta web sessions` to see each browser's ID, access level
and last use. To sign out a lost device, run `pasta web revoke <id>` with its ID.
Use `pasta web revoke --all` to sign out every browser, including the local one.
Approved app connections are separate and remain connected.

### Updating Windows Pasta

From the installation clone, `bun scripts/update.ts --branch main` fetches the branch from
origin, checks out its commit, installs dependencies and restarts Pasta. Substitute the
branch you want to try. Only versions with Windows support can be installed. The updater
requires the default data directory for your Pasta home. Use `--list` to see tags and
backups, a tag or `--latest` to install a release, and `--rollback` to put back the code
and data saved before the last update. Changes since the update are set aside under
`~/.pasta/backups` and disappear from the running app. Keep these backups private.

## Try it on Linux

Needs [Bun](https://bun.sh).

```sh
git clone https://github.com/jorgeper/pasta && cd pasta
bun install
bun start        # http://127.0.0.1:7278
```

`bun start` is `bun src/main.ts setup` (once: it makes `~/.pasta`, with the owner's token) and then
`bun src/main.ts serve`. `bun link` makes that file the `pasta` command.

`bun test` runs the tests and `bun run typecheck` checks the types.

Settings come from the environment:

| | default | |
|---|---|---|
| `PASTA_PORT` | `7278` | the page's port on localhost: the one to publish |
| `PASTA_CORE_PORT` | `7277` | the port the command line and agents use, on this machine only: never publish it |
| `PASTA_DATA` | `~/.local/share/pasta` | where everything pasted is kept (`pasta.db` and `blobs/`) |
| `PASTA_MAX_MB` | `100` | the largest single upload |
| `PASTA_URL` | none | the full HTTPS address; with it, any other name or plain HTTP is redirected there |
| `PASTA_LINK` | the page's address | what shared links start with, e.g. `go/pasta` |
| `PASTA_HOME` | `~/.pasta` | the owner's token (`.env`), the lock and the log |
| `PASTA_SAYWHAT_URL` | none | saywhat's stream, for dictation: `ws://127.0.0.1:8093/v1/realtime`, or `wss://<machine>.<tailnet>.ts.net:8443/v1/realtime`. Without it, no microphone |
| `PASTA_SAYWHAT_TOKEN` | none | the access token pasta opens that stream with; it never reaches the page |

Both ports listen on 127.0.0.1 only; Tailscale publishes the page's.

## Putting it on your tailnet

Pasta listens on localhost only. Tailscale gives it an HTTPS address that only your devices can reach. HTTPS
matters: browsers let a page read and write the clipboard only on a secure address. Your tailnet needs MagicDNS
and HTTPS certificates turned on (DNS, in the admin console).

### At its own name: `https://pasta.<tailnet>.ts.net`

A Tailscale address is a machine's name, so for pasta to have its own, it gets its own small Tailscale node: a
second `tailscaled` that runs as an ordinary user, without root, next to the machine's own. On a Linux server:

```sh
git clone https://github.com/jorgeper/pasta ~/pasta && cd ~/pasta
scripts/install.sh
```

The script installs two systemd user services (the app, and the node), the `pasta` command for that user, and
prints the `tailscale` commands that log the node in as `pasta` and publish the port. To update later: `git pull && scripts/install.sh`.

Running it as a user of its own is worth the few minutes: pasta takes uploads from anything on the tailnet, and
a separate user keeps it away from your keys and other services.

### Under the machine's name

If you would rather not add a node:

```sh
tailscale serve --bg --https=8443 7278     # https://<machine>.<tailnet>.ts.net:8443
```

### A shorter name

[golink](https://github.com/tailscale/golink) gives a tailnet short links, so `go/pasta` can lead here, and
`go/pasta/all` to the Everyone pot. golink passes on the rest of the path, so `go/pasta/deploy-checklist`
reaches a shared item. Set `PASTA_LINK=go/pasta` (for `install.sh`, in its environment) so that Share copies
links in that form.

### Dictation

The microphone comes from [saywhat](https://github.com/jorgeper/saywhat), a speech-to-text service that runs a
model on a GPU machine of your own, so what you say stays on your tailnet. The page never talks to saywhat: it
streams the microphone to pasta (`/api/dictate`), and pasta passes it on with its own access token, so the token
never leaves the server.

1. **On the machine saywhat runs on**, once it is set up (its README says how), make pasta a token, and publish
   saywhat's stream on the tailnet if pasta runs on another machine:

   ```sh
   saywhat token create pasta        # printed once
   tailscale serve --bg --https=8443 --set-path=/v1/realtime http://127.0.0.1:8093
   ```

   `https://<machine>.<tailnet>.ts.net:8443/v1/realtime/health` then says whether the model is ready.

2. **For pasta**, put both settings in `~/.pasta/saywhat.env` of the user pasta runs as, readable by that user
   alone. The service `install.sh` makes reads that file, and no install or deploy touches it:

   ```sh
   PASTA_SAYWHAT_URL=wss://<machine>.<tailnet>.ts.net:8443/v1/realtime
   PASTA_SAYWHAT_TOKEN=<the token>
   ```

   ```sh
   chmod 600 ~/.pasta/saywhat.env && systemctl --user restart pasta
   ```

The microphone shows on the Mine, Everyone and pot pages, never on a shared item's page, and only over HTTPS
(or on localhost): browsers give a page the microphone nowhere else. If saywhat is down, or the browser is not
allowed the microphone, a message says so and what was already said stays in the box. `saywhat token revoke
pasta` takes dictation away.

## What to know

- **Anyone on the tailnet can read and change the Everyone pot**, including devices shared into it. Narrow
  that with a Tailscale access rule on the `pasta` node if you need to. Requests that come through Tailscale
  Funnel (the public internet) are refused.
- **Your Mine pot is private from other people using the page, not from whoever runs the server**: it is
  all one database on their disk. Who you are comes from the headers `tailscale serve` adds, so a program on the
  server itself, which can reach the app without Tailscale, can claim to be anyone. The same goes for a pot.
- **Anyone in a pot can do anything to what is in it**: shelve it, toss it, or move it to their Mine pot or
  to Everyone. Someone taken out of a pot no longer sees it; what is in it stays for the rest.
- **A link is not a secret.** Anyone on the tailnet who has one, or guesses its name, can see that item. Only
  items in the Everyone pot can have a link, so nothing private is shared this way. An archived item keeps
  its link. Moving it to another pot, deleting it, or taking the link away ends the link.
- **A device with no user** (a tagged one) has no Mine pot: it sees Everyone only.
- **Coming from a version without private scratchpads**, everything already pasted goes to the first person who
  opens the page after the update.
- **Shelving keeps, tossing removes.** A password you pasted stays in the pantry until you toss it.
- **Pasted HTML is never run.** Raw files are served sandboxed, Markdown is sanitised, and other sites open in
  the same browser cannot write here.
- **The command line and access tokens are the server's.** Whoever can run commands as the user pasta runs as
  is its owner and can read every pot. An access token reads and adds to the Everyone pot, from the
  same machine only.
- **Dictation goes through pasta to saywhat, and is not kept by pasta.** What you say is streamed to the
  machine saywhat runs on; only the words you then send become a paste. Anyone who can paste can dictate.
- **Back up `PASTA_DATA`** if the archive matters to you.
- **Tailscale device keys expire** unless you turn expiry off for the `pasta` node in the admin console.

## How it is built

Bun and TypeScript. [spacemonkey](https://github.com/jorgeper/spacemonkey) gives it its shape: what pasta can
do is one table of methods, and from that table come the service, the command line and the tools for agents
(with [zod](https://zod.dev) to describe what each method takes and gives). Five more dependencies are for the page:
[tofu](https://github.com/jorgeper/tofu) for its look and its microphone button, `saywhat/web` from
[saywhat](https://github.com/jorgeper/saywhat) to stream the microphone, and three for drawing previews
([marked](https://github.com/markedjs/marked), [DOMPurify](https://github.com/cure53/DOMPurify),
[highlight.js](https://highlightjs.org)).

Tofu is the look pasta shares with other self-hosted apps: the colours, the bar, buttons, cards, fields, the
toast, the dialogs, the icons and the fonts (Nunito and JetBrains Mono, served from here, not from another
site). It is pinned to a tag in `package.json`, so pasta changes only when that tag is moved. The page moves
at tofu's full motion setting unless a person has chosen less in their browser, and pasta's own motion (the
noodles, the hop when something arrives) follows the same setting. `src/web/app.css`
holds only what is pasta's own: the layout, the paste box, the live light, the pot, and how Markdown and code
are drawn.

| | |
|---|---|
| `src/main.ts` | the `pasta` command: `serve` is the service, the rest are its commands; settings from the environment |
| `src/methods.ts` | everything pasta can do, each method saying who may call it |
| `src/app.ts` | the HTTP side: the page, the API, the routes for `curl`, all calling the methods; uploads and downloads |
| `src/store.ts` | SQLite for items and text, one file on disk per upload |
| `src/detect.ts` | guesses whether text is a link, Markdown, code or plain words |
| `src/dictate.ts` | dictation: the socket that passes the page's microphone to saywhat, and its settings |
| `src/web/` | the page: `index.html`, `app.css` (pasta's own styles, on top of tofu's), `app.ts`, and `render.ts` for Markdown and code |
| `api.json` | the methods as callers may count on them, kept by `tests/contract.test.ts` |
| `scripts/` | `install.sh` for a server; `deploy.sh` and its receiver for the setup described below |

The page is made to be usable from its first response. It carries its own styles (tofu's and pasta's, bundled
into one sheet at startup) and the scratchpad's contents, so the paste box and the newest item need nothing more. The script comes in two pieces: a small one that makes
the page work, and the Markdown and code-colouring libraries, fetched afterwards.

### The API

| | |
|---|---|
| `GET /api/items` | your Mine pot, newest first; `?archived=1&q=words` for the archive; `?space=all` for Everyone, `?space=<pot>` for a pot you are in |
| `POST /api/items` | add: a text body, any other body as a file (`?name=`), or a multipart form; `?space=` likewise |
| `GET /api/items/:id/raw` | the item itself; `?download` to save it |
| `POST /api/items/:id/archive`, `/restore` | move it between the pot and the archive |
| `PATCH /api/items/:id` | `{"show": "code"}` to say what it is, `null` to go back to the guess; `{"space": "all"}`, `"mine"` or a pot's name to move it; `{"slug": true}` to link a common item (or `"a-name"`, or `null` to unlink) |
| `GET /:slug` | a linked item: a page for a browser, the item itself for anything else; `/:slug/raw` always the item |
| `DELETE /api/items/:id` | remove it for good |
| `POST /api/archive-all` | archive the whole pot (`?space=` as above) |
| `GET /api/me` | who Tailscale says you are |
| `GET /api/events` | a stream that says when anything changed |
| `GET /api/dictate` | a WebSocket to saywhat's stream, when dictation is set up: audio in, saywhat's events out, unchanged |

Each of these but the upload, the download and the two streams is one of the methods, called as whoever is asking.
The same port also takes spacemonkey's own `POST /rpc` (`{"method": "list", "params": {}}`), which calls
them directly. `api.json` says what each method takes and gives, and who may call it: it is what to write a
client from, and a test fails if a change would stop one working (see "An API that only grows" in
spacemonkey's README).

### Deploying from the machine you develop on

When pasta runs under its own user on the same machine as your checkout, `scripts/deploy.sh` sends a commit
across and restarts it. Its one-time setup, and the rules agents follow when they deploy, are in `AGENTS.md`.
