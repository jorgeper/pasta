# pasta

<p align="center">
  <img src="docs/pasta.png" alt="Pasta clipboard with red noodles and a tomato on gold" width="128" height="128">
</p>

A scratchpad for your own devices, reached over [Tailscale](https://tailscale.com). Paste text, an image or a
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
- **Settings.** The gear in the bar opens the settings every Space Monkey app has: light, dark or what the
  device says, kept in that browser; the versions and the build that are running; Administration, for the
  administrator; and Sign out. `pasta about` prints the versions.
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

Everything the page does is also a command, for the user pasta runs as:

```sh
pasta add "milk and eggs"          # put text in the Everyone pot
bun test 2>&1 | pasta add -        # the same, from a pipe
pasta put C:\Users\you\photo.jpg   # a file, by its whole path
pasta list                         # what is there, newest first: an id and the first words of each
pasta raw                          # the newest item, as it was pasted
pasta link <id>                    # give it a shared link, and print it
pasta help                         # all of them
```

The command line has no login, so it works on the Everyone pot. It is the owner's, though, and the
owner alone may add `--for you@example.com` to work on a person's Mine pot, and `--space <pot>` to work on any
other pot.

A pot that a connected app may be given is made in Administration
([Give a connected app access to a pot](docs/access/README.md)). Every other pot is made and changed here, and nowhere else:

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

- Over stdio, on the same machine: run `pasta mcp` with the token in `PASTA_MCP_TOKEN`, as a variable or as
  a line in `~/.pasta/.env`. The variable comes first.
- Over HTTP, on the same machine: `POST http://127.0.0.1:<port>/mcp` with `Authorization: Bearer <token>`.
  `pasta status` says the address, port included, as `Core`.

`pasta token list` and `pasta token revoke helper` are the rest of it.

### Interactive paste tools

With an MCP Apps host, `paste_browse` opens the newest active text. Search by words or filename, select
another paste, switch between Preview and Raw, copy or download it, or prepare a question in chat.
`paste_draft` opens an editable draft with a pot and optional filename. Nothing is saved by either view.
**Request approval** asks the host to confirm `paste_send` separately. Without a view, the tools still
return text. The views bundle tofu locally and talk only to the host, not to the standalone page.

To connect a chat app to Mine, Everyone or a managed pot, [grant one pot through Administration](docs/access/README.md#interactive-pastes).
An existing local agent token remains limited to Everyone.

### iPhone shortcuts

iOS does not let a web page appear in the share sheet, but a Shortcut can. These recipes follow from the API and
have not been tried on a phone yet. In the Shortcuts app:

- **Send to Pasta** (share sheet): turn on *Show in Share Sheet*, then one action, *Get Contents of URL*:
  URL `https://pasta.<tailnet>.ts.net/api/items`, Method `POST`, Request Body `File`, File `Shortcut Input`.
- **Clipboard to Pasta**: *Get Clipboard*, then the same action with File set to `Clipboard`.
- **Pasta to clipboard**: *Get Contents of URL* `https://pasta.<tailnet>.ts.net/raw`, then *Copy to Clipboard*.

The page can also be put on the home screen (Share, *Add to Home Screen*).

## Installing it

Pasta runs on Windows. With [Bun](https://bun.sh), Git and, to reach it from your other devices,
[Tailscale](https://tailscale.com) on the computer, in a clone of this repository:

```sh
bun install
bun src/main.ts install      # a copy in ~/.pasta/app, started, with the command `pasta`
```

What runs is that copy, never the clone. It starts again when you sign in to Windows. After that, from anywhere:

```sh
pasta help                   # everything it can do
pasta web link               # a link that signs a browser on this computer in to the page
pasta network tailscale      # put the page on your tailnet, under a name of its own
pasta install main           # the newest `main` of the clone
pasta install release        # the newest release
pasta rollback               # back to the build before, with the data as it was
pasta stop                   # and `start`, `restart`, `status`
```

### Reaching it, and who you are

One setting says how the page is reached, and that decides how you sign in:

| `pasta network …` | The page is at | You sign in with |
|---|---|---|
| `local` (to begin with) | an address on this computer only, which `pasta web link` prints | that link: it works once, within five minutes, and that browser stays signed in |
| `tailscale` | `https://pasta.<tailnet>.ts.net`, from any of your devices | nothing more: Tailscale says who you are |
| `dev-tunnel` | the tunnel's address | the same link, made for that address |

`pasta network tailscale` gives Pasta a small Tailscale device of its own, so it has its own name. The first
time, it prints an address to open in a browser to add that device to your tailnet; run the command again
afterwards. Your tailnet needs MagicDNS and HTTPS certificates turned on (DNS, in the admin console). HTTPS
matters: browsers let a page read and write the clipboard only on a secure address.

On a tailnet each person has a Mine pot under their Tailscale login. With the sign-in link there is one
person, the Windows account Pasta was installed by. Switching between the two changes the name your things are
filed under, so what was in Mine before the switch is not shown after it.

`pasta web sessions` lists the browsers the link signed in, and `pasta web revoke <id>` signs one out.
Settings has **Sign out** for the browser you are in.

Whoever installed Pasta is its administrator: Settings → Administration has the pots that connected apps may
use, the apps themselves, who did what and which versions run. To
[create a pot for yourself and connect an app](docs/access/README.md#on-a-personal-installation), open
Administration → Pots.

### Where things are kept

Everything is in `~/.pasta`: the installed code (`app`, and `app.previous` for `pasta rollback`), what was
pasted (`state/data`: `pasta.db` and `blobs/`), settings (`config.toml`), the owner's token (`.env`),
backups and logs. Installing saves the data first when a build changes the store's tables.

## Settings

The ports, the network and the administrator are written by the commands above. Pasta's own settings go in the
`[pasta]` section of `~/.pasta/config.toml`; run `pasta restart` after changing one:

```toml
[pasta]
link = "go/pasta"                                 # what shared links start with; default: the page's address
max_mb = 100                                      # the largest single upload
saywhat_url = "ws://127.0.0.1:8093/v1/realtime"   # saywhat's stream, for dictation; without it, no microphone
```

The access token Pasta opens saywhat's stream with is a secret, so it goes in `~/.pasta/.env`, as
`PASTA_SAYWHAT_TOKEN=…`. It never reaches the page.

To work on Pasta itself, `AGENTS.md` says how. In short: `bun run typecheck`, `bun test`, and
`bun run standard`, which says where Pasta departs from what every Space Monkey app has.

### A shorter name

[golink](https://github.com/tailscale/golink) gives a tailnet short links, so `go/pasta` can lead here, and
`go/pasta/all` to the Everyone pot. golink passes on the rest of the path, so `go/pasta/deploy-checklist`
reaches a shared item. Set `link = "go/pasta"` under `[pasta]` so that Share copies links in that form.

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

2. **For pasta**, put the stream's address in `config.toml` (`saywhat_url`, under `[pasta]`) and the token in
   `~/.pasta/.env` (`PASTA_SAYWHAT_TOKEN=<the token>`), as **Settings** above says, then `pasta restart`.

The microphone shows on the Mine, Everyone and pot pages, never on a shared item's page, and only over HTTPS
(or on localhost): browsers give a page the microphone nowhere else. If saywhat is down, or the browser is not
allowed the microphone, a message says so and what was already said stays in the box. `saywhat token revoke
pasta` takes dictation away.

## What to know

- **Anyone on the tailnet who has a login can read and change the Everyone pot.** Narrow that with a Tailscale
  access rule on the `pasta` device if you need to. Requests that come through Funnel (the public internet)
  are refused.
- **Your Mine pot is private from other people using the page, not from whoever runs the server**: it is
  all one database on their disk. On a tailnet, who you are comes from headers Tailscale adds to each request, so
  a program on the computer itself, which can reach the page without Tailscale, can claim to be anyone. The same
  goes for a pot.
- **Anyone in a pot can do anything to what is in it**: shelve it, toss it, or move it to their Mine pot or
  to Everyone. Someone taken out of a pot no longer sees it; what is in it stays for the rest.
- **A link is not a secret.** Anyone on the tailnet who has one, or guesses its name, can see that item. Only
  items in the Everyone pot can have a link, so nothing private is shared this way. An archived item keeps
  its link. Moving it to another pot, deleting it, or taking the link away ends the link.
- **A device with no user** (a tagged one) is let in to nothing.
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
- **Back up `~/.pasta/state`** if the archive matters to you.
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
| `src/main.ts` | the `pasta` command: `serve` is the service, the rest are its commands |
| `src/settings.ts` | Pasta's settings, read from its home |
| `src/methods.ts` | everything pasta can do, each method saying who may call it |
| `src/app.ts` | the HTTP side: the page, the API, the routes for `curl`, all calling the methods; uploads and downloads |
| `src/store.ts` | SQLite for items and text, one file on disk per upload |
| `src/detect.ts` | guesses whether text is a link, Markdown, code or plain words |
| `src/dictate.ts` | dictation: the socket that passes the page's microphone to saywhat, and its settings |
| `src/web/` | the page: `index.html`, `app.css` (pasta's own styles, on top of tofu's), `app.ts`, and `render.ts` for Markdown and code |
| `api.json` | the methods as callers may count on them, kept by `tests/contract.test.ts` |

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
| `GET /api/me` | who you are signed in as |
| `GET /api/events` | a stream that says when anything changed |
| `GET /api/dictate` | a WebSocket to saywhat's stream, when dictation is set up: audio in, saywhat's events out, unchanged |

Each of these but the upload, the download and the two streams is one of the methods, called as whoever is asking.
The same port also takes spacemonkey's own `POST /rpc` (`{"method": "list", "params": {}}`), which calls
them directly. `api.json` says what each method takes and gives, and who may call it: it is what to write a
client from, and a test fails if a change would stop one working (see "An API that only grows" in
spacemonkey's README).
