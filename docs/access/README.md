# Give a connected app access to a pot

Pasta uses [Space Monkey v0.8.0](https://github.com/jorgeper/spacemonkey/tree/v0.8.0).
Run `bun install --frozen-lockfile` to install the pinned version and apply the bundled patch
for MCP Apps, Connected apps editing and a second HTTPS issuer for MCP. Remove the patch
when upgrading to a tag that includes all three changes.

To test changes to Space Monkey locally, run `bun scripts/local-kit.ts <kit-worktree>`
from the committed Pasta checkout. It verifies the library in a scratch copy and prints
the folder and both revisions. In that copy run `bun run typecheck`, `bun test` and
`bun run dev` with fresh PASTA_HOME and PASTA_DATA and unused PASTA_PORT and
PASTA_CORE_PORT. Keep the local dependency in the scratch copy only.

## Installation and recovery

On Windows use the local account and `pasta web link` or the
[private tailnet administrator link](../../README.md#private-tailnet-access-on-windows).
On Linux the operator sets PASTA_ADMIN to a trusted lowercase login and PASTA_URL to the canonical
page origin. Use a trusted identity proxy that strips incoming identity headers and supplies
the real login. Keep both listeners on loopback. Only the page may be proxied. Use HTTPS
except for a local 127.0.0.1 trial. Recover access by replacing the administrator login and
restarting. No visitor claims the site. Never enable a test identity provider on a live site.

Back up first. Enabling creates six kit tables plus managed_pots and text_requests. Paste sends
also add a store migration for retry receipts (`paste_requests`), even without Administration.
Existing named pots retain membership-based access and stay local, as do existing links.
Existing agent tokens retain their original reach. For connected apps, named pots must be
created in Administration. Membership and a role are both required. Removing the
administrator setting after enabling stops startup to protect those pots. Restore that
setting or roll back the code and the matching backup together.

## On a personal Windows installation

For a tailnet connection, run `pasta web link tailnet --admin <your-tailscale-login>` and
open the private link in the browser you use for Daemon. The ordinary tailnet link cannot approve
apps. Use the HTTPS address for both discovery and MCP calls. Local and HTTPS connections
share the client registration but approvals and tokens are specific to each address.

1. In Settings → Administration → Pots, use **Create for myself**. Enter a new name
   such as **Demo**, choose **Text author** to read and add text, and press **Create for me**.
   Check the name and account in the confirmation. **Viewer** allows reading only.
2. In People, find **My access · Demo** and press **Preview my access**. You can remove
   or restore a role up to the one chosen at creation. Removing yourself from the
   member list permanently ends this ability. Existing pots cannot be claimed here.
3. In Connected apps, enter the client ID and exact callback shown by the connecting
   app, including the trailing slash. Check **List and read items**, **Add text** and
   **Demo**. Press **Register**. Start the connection from the other app in this
   browser and review the separate consent screen. Revoke it here at any time.

If a connection fails, follow the explanation in the browser. **Open Connected apps**
takes an administrator to the registration list. Check an existing entry before adding
one. After correcting the registration or if an approval expired, start a new
connection from the other app.

Windows stores the initial role in `pot_creators` alongside the membership.
The browser never receives the local owner's credential.

## In the browser

1. As administrator open Settings → Administration. Check the provider in Overview. Under
   Interfaces open text.add to see its schema, action, command, tool name and granting roles.
2. Open Pots. Enter Demo and members a, b. Save members. Create Private with member other.
   The login names refer to accounts from your identity provider. Editing a pot replaces
   its member list. The administrator does not receive content access.
3. In Roles create Scratchpad contributor with List and read items and Add text. Create
   Reader with List and read items alone.

![Role checkboxes](pasta-role.png)

4. In People assign a the contributor role on demo, b Reader on demo, and other the
   contributor role on private. Use Preview to check each. As other paste a synthetic
   marker in Private. Sign in as a and b separately to verify Demo and try Private by URL.
5. In Connected apps use the client's ID and exact callback, select both actions and
   only Demo. Register. Start sign-in from your client as a and approve Demo. As b only
   read should appear. Read Audit after a refusal. Use Revoke on the grant to end access.

![Register on a phone](pasta-client.png)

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
2. In **Administration → People**, assign **Viewer** to the login for reading, **Text author**
   for reading and adding, or a custom role for adding alone. On Windows, use **My access**
   for Mine or Everyone and press **Add Viewer** or **Add Text author**. For a managed pot,
   make the person a member first. Old local pots and agent tokens cannot opt into Mine.
3. In **Connected apps**, register the client's ID, exact callback, requested actions and
   intended pot. Start the connection from the app. The person reviews and approves actions
   on **one pot**. Even if more are registered, the selector only shows the approved pot.
   Revoke the grant there to end the connection. Removing a role stops the affected actions
   immediately; it does not revoke a previously approved grant.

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

Run as local owner in the configured scratch copy. Repeat the resource operation to edit
members. Use remove in place of assign to withdraw a role.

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
```
