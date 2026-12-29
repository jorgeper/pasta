# Give a connected app access to a pot

Administration, connected apps and the sign-in are Space Monkey's, at the release `package.json` pins.
Pasta says only which actions there are on a pot, and who is in one.

## Installation and recovery

The administrator is whoever installed Pasta: with the sign-in link, the one account that can ask for a link;
on a tailnet, the login `pasta network tailscale` wrote as `[admin] login` in `~/.pasta/config.toml`
([Reaching it, and who you are](../../README.md#reaching-it-and-who-you-are)). Both ports listen on this
computer only, and only the page is ever published. Recover access by correcting that login and running
`pasta restart`. No visitor claims the site.

Back up first. Enabling creates six kit tables plus managed_pots and text_requests. Paste sends
also add a store migration for retry receipts (`paste_requests`), even without Administration.
Existing named pots retain membership-based access and stay local, as do existing links.
Existing agent tokens retain their original reach. For connected apps, named pots must be
created in Administration. Membership and a role are both required. Removing the
administrator setting after enabling stops startup to protect those pots. Restore that
setting or roll back the code and the matching backup together.

## What a role can give

A role gives actions on the things in a pot: reading them, adding text, uploading files, shelving, restoring,
deleting, moving, links and how a thing is shown. Making a pot, renaming or removing one, and saying who is
in it are not among them, and no role or connected app can be given them. The administrator does that in
Administration → Pots, for the pots made there, and the owner does it on the command line (`pasta pot …`)
for the others. Being in a pot and having a role on it are both needed: neither gives anything alone.

## On a personal installation

Open Pasta, signed in as its administrator, in the browser you use for Daemon. Apps are approved at the
page's one address: the HTTPS one on a tailnet or through a Dev Tunnel, the one on this computer otherwise. Use it for both
discovery and MCP calls. Approvals and tokens are specific to that address, so an app approved before the
network setting was changed is connected again.

1. In Settings → Administration → Pots, press **Create for me**. Enter a new name
   such as **Demo**, choose **Text author** to read and add text, and press **Create**.
   **Viewer** allows reading only.
2. In People, open your own name and press **Check access** to see what you can do. You can
   remove your role there, and add one again up to the one chosen at creation. Removing yourself
   from the member list permanently ends this ability. Existing pots cannot be claimed here.
3. In Connected apps, press **Connect an app**. Enter the name the connecting app shows as its
   client ID and the address it sends people back to (its callback), exactly as the app shows
   it, including the trailing slash. Check **List and read items**, **Add text** and **Demo**,
   and press **Connect**. Start the connection from the other app in this browser and review
   the separate consent screen. The app has a page of its own in Connected apps: **Revoke** there
   signs it out for one person, and **Remove this app** signs it out for everyone and forgets it.

If a connection fails, follow the explanation in the browser. **Open Connected apps**
takes an administrator to the list. Check an existing entry before adding
one. After correcting it or if an approval expired, start a new
connection from the other app.

The initial role is stored in `pot_creators` alongside the membership.
The browser never receives the local owner's credential.

## In the browser

To try this without touching your own Pasta, give it a home of its own, on ports nothing uses:

```sh
PASTA_HOME=<scratch folder> bun src/main.ts setup
PASTA_HOME=<scratch folder> PASTA_PORT=<free port> bun src/main.ts serve
PASTA_HOME=<scratch folder> PASTA_PORT=<free port> bun src/main.ts web link
```

Open the link it prints: you are the administrator. To look at Pasta as one of the members below, stop it and
start it again with `serve --as a`: every browser is then `a`, with no sign-in. That is for a trial on this
computer only, never for a Pasta other people can reach.

1. As administrator open Settings → Administration. Its rows are in three groups: who can do what,
   other apps, and this app. Each opens a page of its own, and the link above a page's title leads
   back. Sign-in says how people sign in. In Methods open text.add to see how it is called, what it
   takes, the action it needs and the roles that may.
2. Open Pots and press **New**. Create Demo with members a, b, then Private with member other.
   The login names refer to accounts from your identity provider. **Edit members** on a pot's page
   changes who is in it. The administrator does not receive content access.
3. In Roles press **New role** and create Scratchpad contributor with List and read items and Add
   text. Create Reader with List and read items alone.

![A new role](pasta-role.png)

4. In People press **Give access** and give a the contributor role in Demo, b Reader in Demo, and
   other the contributor role in Private. Use **Check access** on each one's page.
5. As a, open `/pot/demo` and paste a synthetic marker: it is saved. A file is refused, because
   the role has no Upload files. As b, the marker can be read and nothing can be added. As other,
   Demo is not there at all: a pot you are not in answers as one that does not exist. Private
   takes other's paste, and neither a nor b can open it by its address. The administrator made
   both pots and sees nothing in either.
6. As administrator, open a in People and press Remove beside the role. From a's next request Demo is
   refused, though a is still in the pot, and a's own Mine is as it was. **Add a role** gives it back.
7. In Connected apps press **Connect an app**, use the client's ID and exact callback, select both
   actions and only Demo. Start sign-in from your client as a and approve Demo. As b only
   read should appear. Look in Activity, under Refused, after a refusal: it names who was refused
   what, and never what was pasted. On the app's page, Revoke ends one person's access and
   Remove this app ends everyone's.

![Connecting an app on a phone](pasta-client.png)

Protected JSON MCP is POST /mcp on the page origin. Discover it at
/.well-known/oauth-protected-resource/mcp and /.well-known/oauth-authorization-server.
Request items.read for text_list({pot}) returning up to 50 IDs and timestamps and
text_read({pot,id?}) returning id and text, latest by default. Request items.createText
for text_add({pot,text,request}) returning id. Use the same UUID request on retries.
Only active text up to 32,768 UTF-16 units can be read or created through these text tools.
The local stdio tools remain separate.

## Interactive pastes

Use a host that supports MCP Apps and confirms writes, such as daemon.

1. Pick one pot: `mine` (the approving person's private scratchpad), `all` (Everyone), or a
   managed pot's name, such as `demo`. Mine and Everyone are built in; **do not** create or
   edit them in Pots. Neither gives a connected app access by default.
2. In **Administration → People**, give the person **Viewer** for reading, **Text author**
   for reading and adding, or a custom role for adding alone. For yourself, open your own name and
   press **Add a role**, also for Mine and Everyone. For a managed pot, **Give access** makes
   the person a member too. For somebody else's first role on Mine or Everyone, use the command
   line, as below: the page takes these two for pots with a member list and refuses. Once it is
   given, their page can change or remove it. Its "Not a member" there means nothing for these two.
   Old local pots and agent tokens cannot opt into Mine.
3. In **Connected apps**, press **Connect an app** and enter the client's ID, exact callback,
   requested actions and intended pot. Start the connection from the app. The person reviews and
   approves actions on **one pot**. Even if more are chosen there, the selector only shows the
   approved pot. **Revoke** on the app's page ends the connection for one person. Removing a role
   stops the affected actions immediately; it does not revoke a previously approved grant.

To give somebody Viewer on Everyone (`all`) or on their own Mine (`mine`):

```powershell
'{"op":"assign","subject":"a","name":"Viewer","resources":["all"]}' | pasta admin change -
```

The original `text_*` tools and these tools share the same pot boundary. For a local agent the
only choice is `all`; for OAuth an omitted pot means the approved pot. An explicit `mine` never
falls back to Everyone. Only active text up to 32,768 UTF-16 units is shown, not uploads or the pantry.

| Tool | Action | Result |
| --- | --- | --- |
| `paste_browse({pot?, q?, id?, limit?})` | `items.read` | Recent text summaries (12 by default, 1–50), optionally searched by text or name, and one selected text, newest by default. |
| `paste_draft({pot?, text, name?})` | `items.createText` | An editable draft, not a write. |
| `paste_send({pot, text, name?, request})` | `items.createText` | Saves a paste and returns its pot and ID. Retry the same submission with the same UUID. |

The first two tools return `pot` and `pots` (permitted IDs and titles) with their data. Views are
served as `ui://pasta/browse` and `ui://pasta/composer`; no token or private data goes in the HTML.
The host must confirm the exact send separately. App-only visibility is a display hint, not an
authorization check: a client with Add text can already write with `text_add`. Grant read alone
if the client must not write. Copy, download and question previews depend on host support.

## Optional CLI appendix

Run as the local owner, with `pasta` or `bun src/main.ts` in a clone. Repeat the resource operation to edit
members. Use remove in place of assign to withdraw a role, and removeClient to remove a connected app.

```powershell
bun src/main.ts admin inspect
'{"op":"resource","name":"Demo","members":["a","b"]}' | bun src/main.ts admin change -
'{"op":"resource","name":"Private","members":["other"]}' | bun src/main.ts admin change -
'{"op":"role","name":"Scratchpad contributor","actions":["items.read","items.createText"]}' | bun src/main.ts admin change -
'{"op":"role","name":"Reader","actions":["items.read"]}' | bun src/main.ts admin change -
'{"op":"assign","subject":"a","name":"Scratchpad contributor","resources":["demo"]}' | bun src/main.ts admin change -
'{"op":"assign","subject":"b","name":"Reader","resources":["demo"]}' | bun src/main.ts admin change -
'{"op":"assign","subject":"other","name":"Scratchpad contributor","resources":["private"]}' | bun src/main.ts admin change -
'{"op":"preview","name":"b","resources":["demo"]}' | bun src/main.ts admin change -
'{"op":"client","name":"trial","redirect":"http://127.0.0.1:38243/callback","actions":["items.read","items.createText"],"resources":["demo"]}' | bun src/main.ts admin change -
'{"op":"removeClient","name":"trial"}' | bun src/main.ts admin change -
```
