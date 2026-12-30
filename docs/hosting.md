# From an empty server to the first booking

Every command here was run from start to finish on 30 December 2026, on one computer with a made-up address. Two things could not be tried that way: a certificate for a real domain, and weeks of real use.

You need a server with Linux and [Docker](https://docs.docker.com/engine/install/) (2 GB of memory is enough to start), and a web address whose DNS record points to it. Ports 80 and 443 have to be open.

## 1. Get the code

    git clone https://github.com/OmarNjadallah/duelna.git
    cd duelna

## 2. Fill in the settings

    cp environments/server.env.example .env

Open `.env` and fill in the five lines at the top. For the two secrets:

    openssl rand -hex 24        # POSTGRES_PASSWORD
    openssl rand -base64 32     # ADMIN_APP_KEY

Keep a copy of `.env` somewhere safe. Without the same `ADMIN_APP_KEY`, the admin's authenticator app stops working.

## 3. Start it

    docker compose up -d --build

This starts four things: the app, a Postgres database, https, and a backup every day. The database is made and filled by itself: there is nothing to install or import. When a setting is wrong, the app says which one: `docker compose logs app`.

Not in Amman? Add your city now, before the first venue:

    docker compose run --rm app npm run city -- berlin "Berlin" DE Europe/Berlin EUR 49

## 4. Become the admin

    docker compose logs app | grep "First admin"

Open the newest link once. Type your name and number, then set a password and an authenticator app, and keep the ten recovery codes. From then on you sign in at `/admin/login`.

## 5. Open the first venue

On a public site, somebody checks each venue before it appears, also yours. An admin's sign-in works for the dashboard only, so a venue is run from an ordinary sign-in:

1. **The owner's link.** In the dashboard, open People. "Make a link" invites an owner. For yourself, open your own name and press "Sign-in link". Open the link in another browser or a private window.
2. **The owner adds the venue** at `/manage/new`. A name and one sport are enough.
3. **The admin says yes** on the dashboard, under "Venue requests".
4. **The owner opens Manage**, types the courts, hours and prices, and presses "Start taking bookings".

Now the page shows the booking link. Open it on a phone, book an hour, and see it in the calendar. At first the owner accepts each booking; "Booking rules" in Settings can confirm them at once.

## Look after it

**Update.** Read what changed, then:

    git pull
    docker compose up -d --build

The database changes by itself at the start. The site is away for about ten seconds.

**Backups** are in `backups/`, one a day, and none is ever deleted, so clear old ones yourself. Copy the folder to another place too, because a lost server takes it along. One right now:

    docker compose exec backup pg_dump -h db -U duelna -Fc -f /backups/now.dump duelna

**Check a backup** in a database of its own. Do this before the first real booking, and every few months:

    docker compose exec db createdb -U duelna look
    docker compose exec -T db pg_restore -U duelna -d look < backups/now.dump
    docker compose exec db psql -U duelna -d look -c "select count(*) from bookings"

**Put a backup back.** This replaces everything that happened since:

    docker compose stop app
    docker compose exec -T db pg_restore -U duelna -d duelna --clean --if-exists --single-transaction < backups/now.dump
    docker compose start app

**Lost the admin password or phone:**

    docker compose run --rm app npm run admin-link

**Another setting:** put it into `.env`, then `docker compose up -d`. All of them are in [How it works](how-it-works.md#environments). `ASSISTANTS=on` lets AI assistants connect.

## Somewhere else

- **A host that runs containers** (Render, Railway, Fly and others): one copy of the `Dockerfile`, a Postgres 15 or newer beside it, and the settings from [`environments/production.env.example`](../environments/production.env.example). Turn off "sleep when idle", because the app sends the reminders itself. Not tried by us.
- **Cloudflare:** prepared in `environments/cloudflare`, with steps in [How it works](how-it-works.md#production-on-cloudflare). This is where Duelna's own sites ran.
- **Your own computer:** `npm start` needs no database, it keeps its own in `data/live`. Only that computer can open it.
