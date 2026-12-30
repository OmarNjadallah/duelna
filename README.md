# Duelna

Venue management for sports clubs: soccer (football), padel, tennis, basketball, pickleball and more. Customers book from one link, the front desk works from one screen, and the owner sees bookings, subscriptions, loyalty cards and money in one place. An owner can also run the venue through an AI assistant. English and Arabic, on a phone and a computer.

![The owner's bookings, and the page where customers book](docs/img/duelna.webp)

It is free and open source (MIT). It was built in December 2026 for venues in Amman, and its maker has no time to run it as a business. Take it, run it, change it.

## Try it in two minutes

You need [Node](https://nodejs.org) 22 or newer. Nothing else, no database and no account.

    git clone https://github.com/OmarNjadallah/duelna.git
    cd duelna
    npm install
    npm run demo

Open http://localhost:3000. Sign in as Huda to run two sample venues, or as Omar to book a court. Everybody in it is made up. Delete `data/demo` to start again.

No git? [Download the zip](https://github.com/OmarNjadallah/duelna/releases/latest/download/duelna.zip).

## What it looks like

| A customer books | The front desk collects |
| --- | --- |
| ![A customer books from the link, and it lands in the calendar](docs/img/booking.gif) | ![The front desk collects a payment and counts the cash](docs/img/front-desk.gif) |

**The owner's side:**

![The owner accepts a request, books a free hour and collects a payment](docs/img/manager.gif)

**Soccer pitches, padel courts, or both in one venue:**

![The booking page of a soccer venue with two pitches](docs/img/soccer.webp)

**Subscriptions and loyalty cards:**

![The owner sells a membership, then sets up the loyalty card](docs/img/members.gif)

## What it does

- **Bookings:** a calendar for each court, dragging, weekly groups, waiting lists, split courts, blocked time.
- **Booking link:** customers pick a court on a drawing of the venue. No account needed.
- **Front desk:** take payments, split a bill, count the cash, each staff member with a PIN.
- **Money:** prices by hour and season, deposits, expenses that repeat, coaches, a small shop.
- **Subscriptions:** a membership takes a percentage off every booking for some months, a package is a number of games or lessons paid at once. The venue sells them and sees who has one and when it ends. Nothing is charged again by itself.
- **Loyalty cards:** every game played counts towards a free one. The venue picks which game is free, how long it is, and the card's colour.
- **Customers:** who comes often, who didn't turn up, ready messages for WhatsApp.
- **Assistants:** an MCP server with tools for owners, front desk staff and customers.
- **Players:** open games on public courts, ranks, teams and tournaments. Less finished, and off by default.

## Run a real venue on it

**On your own computer first.** `npm start` prints a link for the first admin and keeps its own database, with nothing to install. Add a venue at `/manage/new`:

![Opening a venue: courts, hours and prices, then the booking page](docs/img/setup.gif)

Not in Amman? Before the first venue: `npm run city -- berlin "Berlin" DE Europe/Berlin EUR 49` (short name, name, country, time zone, currency, dialling code).

**Then online.** With a server, Docker and a web address:

    cp environments/server.env.example .env     # five lines to fill in
    docker compose up -d --build

That starts the app, its Postgres database, https and a daily backup. **[docs/hosting.md](docs/hosting.md)** goes from the empty server to the first booking, with updates and putting a backup back.

Before real customers, read "What is proven" below, and look at the page `/privacy`, which has to be true for you. `BRAND_NAME="Your Club"` puts your own name on everything.

## With Claude

The repository is also a Claude Code plugin with seven skills:

| Skill | Say, for example |
| --- | --- |
| [set-up-duelna](skills/set-up-duelna/SKILL.md) | "Set up Duelna for my club" |
| [set-up-a-venue](skills/set-up-a-venue/SKILL.md) | "Add my club with two soccer pitches", "Start a membership" |
| [run-a-venue-day](skills/run-a-venue-day/SKILL.md) | "How is my venue doing today?" |
| [venue-words](skills/venue-words/SKILL.md) | "Write this for my customers in Arabic" |
| [improve-setup](skills/improve-setup/SKILL.md) | "Set up improve-ui" (once, before the next two) |
| [improve-ui](skills/improve-ui/SKILL.md) | "Improve the UI" |
| [improve-code](skills/improve-code/SKILL.md) | "Find a real fault and repair it" |

Install all seven in Claude Code:

    claude plugin marketplace add OmarNjadallah/duelna
    claude plugin install venue-management@duelna

Or open this folder in Claude Code: they are there already. The three `improve` skills work on any web app, and also live [on their own](https://github.com/OmarNjadallah/guides).

To let an assistant run a venue, connect it to `https://<your address>/mcp/venue`. In Claude Code:

    claude mcp add --transport http my-venue https://<your address>/mcp/venue

You sign in, and choose how much it may do: only look, ask before big changes, or everything. In production, `ASSISTANTS=on` opens this. Customers' assistants use `/mcp`.

## What is proven, and what isn't

More than 600 automated tests cover the rules, the pages and the assistants' tools. **No real venue has run on it yet.** Please know this before you rely on it:

| Part | State |
| --- | --- |
| Bookings, front desk, cash, prices | Tested by programs and a few people. No real venue. |
| Assistants | Tested with an MCP client. Not over weeks with a real owner. |
| Hosting | The steps were run from start to finish with a made-up address. Duelna's own sites ran on Cloudflare. |
| Online payments | Not there. The venue writes down what it was paid. Splitting a bill between friends is practice only. |
| WhatsApp messages | Reached one phone, with Meta's test number. You need your own Meta account and Meta's approval of the texts. |
| Tax invoices (JoFotara, Jordan only) | Written from the official documents, never sent to the real service. Ask a tax adviser first. |
| Apple and Google Wallet cards | A picture of how it would look. The passes are not built. |
| Shop, loyalty cards, customers booking lessons | The newest parts. They had no security review of their own; most of the rest had one, by AI, not by a company. |
| Privacy page | Written with care, not by a lawyer. |
| Other countries | Time zone, currency and phone numbers follow the city. Behind the front page there is only English and Arabic, times are shown as AM and PM, the admin's dashboard counts days in Amman's time, and some payment words, such as CliQ, are Jordanian. |
| The street map | Amman only. Other cities work without it, or [make your own](docs/how-it-works.md#city-maps). |

## Can a venue run itself?

This is the question we would most like to learn about.

**What is there today.** Customers book, change and cancel by themselves. The site confirms, reminds, renews what repeats, and says which hours stay empty. An assistant can do nearly everything the owner can: answer requests, change prices and hours, collect, plan. Some things always wait for a person's yes on our own page, whatever the assistant was allowed: who has access, where money is sent, tax, and every word customers read. The reason is that a stranger can write a note in a booking, and an assistant reads it.

**What isn't.** Nothing in here decides by itself. An assistant acts when its owner asks it, or when you run one on a schedule. It can't open a door, switch on lights, take a card payment, count a drawer or answer the phone. Nobody has let one run a venue for a week.

If you try it, tell us in an [issue](https://github.com/OmarNjadallah/duelna/issues): what you let it do alone, what it got wrong, and what you took back. Leave out customers' names and numbers. An assistant that lacks a tool can say so with `report_missing_feature`, and you read that at `/admin/feedback`.

## Change it

    npm run typecheck
    npm test

TypeScript, [Hono](https://hono.dev), Postgres (or PGlite, built in), pages made on the server, no framework in the browser. `src/core` holds the rules, `src/web` the pages, `src/mcp*.ts` the assistants' tools, `src/migrations` the database. The full reference is [docs/how-it-works.md](docs/how-it-works.md). [CONTRIBUTING.md](CONTRIBUTING.md) has the few rules, [SECURITY.md](SECURITY.md) how to report a hole.

There is no team behind this, so an answer may take a while. A fork is welcome.

## Licences

The code is under the [MIT licence](LICENSE). The map file, the area names and the fonts have licences of their own: [THIRD-PARTY.md](THIRD-PARTY.md). The credit on the map has to stay.
