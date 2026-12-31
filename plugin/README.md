# Duelna: venue management for sports clubs

Four skills that help Claude set up and run a sports venue: soccer, padel, tennis, basketball and more. They work with [Duelna](https://github.com/OmarNjadallah/duelna), a free and open source platform for bookings, the front desk, subscriptions, loyalty cards and money. You run Duelna yourself, on your computer or your own server.

![The owner's bookings, and the page where customers book](https://raw.githubusercontent.com/OmarNjadallah/duelna/main/docs/img/duelna.webp)

| Skill | What it does |
| --- | --- |
| `set-up-duelna` | Starts the demo, or puts Duelna online for a real club |
| `set-up-a-venue` | Adds a venue with its courts, hours, prices, rules and booking link |
| `run-a-venue-day` | Morning look, booking requests, payments, the cash count, a review of the week |
| `venue-words` | The trade's words in English and Arabic, for messages and pages |

## Try it

- "Show me the Duelna demo."
- "Add my club: two soccer pitches, open 4 PM to midnight, 35 an hour."
- "How is my venue doing today?"
- "Write this offer for my customers in Arabic."

`venue-words` works on its own. The first skill needs git and Node 22 or newer. Running a venue's day needs Claude connected to your own Duelna, at `https://<your address>/mcp/venue`. `set-up-duelna` explains how.

## What it runs, and your data

The plugin is text only: no scripts, no hooks, no server, and it collects nothing. When you ask for a setup, Claude downloads Duelna from its GitHub repository and runs the commands shown in the skill (`git clone`, `npm install`, `npm run demo`, or `docker compose` on a server). Bookings and customers stay in your own Duelna. Claude sees what you let your Duelna show it, and you choose there whether it may only look, has to ask before big changes, or may do everything.

More: [Privacy](https://github.com/OmarNjadallah/duelna/blob/main/plugin/PRIVACY.md).

Duelna takes no online payments and moves no money. It writes down what a venue was paid. Claude prepares messages to customers, and a person sends them.

No real venue has run on Duelna yet. [What is proven, and what isn't](https://github.com/OmarNjadallah/duelna#what-is-proven-and-what-isnt) says more.

## Help

Something is wrong or unclear? [Open an issue](https://github.com/OmarNjadallah/duelna/issues). For a security hole, see [SECURITY.md](https://github.com/OmarNjadallah/duelna/blob/main/SECURITY.md). Licence: [MIT](LICENSE).
