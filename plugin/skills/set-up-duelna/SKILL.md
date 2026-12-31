---
name: set-up-duelna
description: Install, start or put online Duelna, the open source venue management platform for sports clubs. Use when somebody wants to try it, run it for their own club, add their city, deploy it, connect an assistant to it, or get back in as admin.
---

# Set up Duelna

The code is at https://github.com/OmarNjadallah/duelna. docs/hosting.md has the steps for a server. Go by the files if they differ from this page.

First find out which of the two the person wants. If they are not sure, start with the demo.

## Look at it

    git clone https://github.com/OmarNjadallah/duelna.git && cd duelna
    npm install
    npm run demo

Needs Node 22 or newer. Open http://localhost:3000. Huda runs two sample venues. Everything is made up.

## Use it for a real venue

**On their own computer:** `npm start` keeps its own database. The log prints "First admin, open this once: ...". A venue added at `/manage/new` is open at once.

**Online:** read docs/hosting.md and follow it line by line. In short, on a server with Docker and a web address that points to it:

    cp environments/server.env.example .env    # fill in five lines
    docker compose up -d --build
    docker compose logs app | grep "First admin"

Then the owner adds the venue, and the admin says yes on the dashboard. The guide has this order, and backups.

- **City first**, unless they are in Amman, and before the first venue: `npm run city -- <short-name> "<Name>" <country> <time zone> <currency> <dialling code>`. On a server, put `docker compose run --rm app` in front. Time zone and currency can't change once the city has venues, so confirm them.
- The admin sets their own password and authenticator app. Never ask for either.
- Something doesn't start: `docker compose logs app` names the wrong setting.
- Run one copy only and keep it awake, because it sends the reminders itself.

Before buying a domain, a plan or a database, say what it costs and wait for a yes. Secrets go into the host's settings, never into the repository or the chat. `ADMIN_APP_KEY` (from `openssl rand -base64 32`) has to stay the same forever, so tell them to keep a copy.

## Before real customers

Say these plainly, once:

- No real venue has run on Duelna yet. Start with one court or one quiet day beside the old way of booking.
- It takes no online payments. It writes down what the venue was paid.
- WhatsApp messages need a Meta account of their own. Until then the owner presses send on ready messages.
- Tax invoices exist for Jordan only and were never sent to the real service. A tax adviser comes first.
- `/privacy` has to be true for them, and a lawyer should read it.
- Put one backup back into a second database before the first booking (docs/hosting.md, "Check a backup").

## Connect an assistant

Production needs `ASSISTANTS=on`. The owner's address is `https://<address>/mcp/venue`, in Claude Code: `claude mcp add --transport http my-venue https://<address>/mcp/venue`, then `/mcp` to sign in. Suggest "ask before big changes". Front desk staff use the same address once Settings allows it. Customers use `/mcp`. Assistants on the web can't reach localhost; Claude Code on the same computer can.

## Trouble

- "This database belongs to the ... environment": `APP_ENV` changed. Don't edit the database, use the right one.
- Lost admin password or phone: `npm run admin-link` on the server, with the same settings (`docker compose run --rm app npm run admin-link`).
- A person can't get in: the admin makes a sign-in link at `/admin/people`.
