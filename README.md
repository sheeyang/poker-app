<p align="center">
  <img src="docs/images/banner.webp" width="100%" alt="Poker Trainer: play no-limit Hold'em and improve your game, hand by hand">
</p>

# Poker Trainer

Play no-limit Hold'em against bots or other people, then see how each of your
decisions lines up with a strategy you choose.

**[Try the live demo](https://pokertrainer.duckdns.org/)**. It runs in the browser on desktop and mobile, with no account needed.

<p align="center">
  <img src="docs/images/hand.webp" width="100%" alt="Playing a hand at a 6-max practice table: betting top pair of queens on the turn and river, then winning 1,110 chips at showdown">
</p>

## Play

Start a Practice Table against bots, heads-up to full ring, or open an Online
Table and share its link. Online Tables deal automatically, with a time limit
on every turn and an optional password.

<p align="center">
  <img src="docs/images/online.webp" width="100%" alt="An online table with four players, facing a 130-chip bet on the flop"><br>
  <em>An Online Table, with the time left to act shown at your seat</em>
</p>

### The table in motion

Cards and chips move on the server's clock, so everyone at the table sees the
same moment.

|                                 Deal                                 |                                       Flop                                        |
| :------------------------------------------------------------------: | :-------------------------------------------------------------------------------: |
|    ![Cards dealt around the table](docs/images/motion/deal.webp)     | ![Bets swept into the pot and the flop turned over](docs/images/motion/flop.webp) |
|                             **Showdown**                             |                                    **Payout**                                     |
| ![Opponents' cards turned face up](docs/images/motion/showdown.webp) |      ![The pot pushed to the winner's stack](docs/images/motion/payout.webp)      |

## Study

### Live Analysis

See what your Reference Strategy would do while it's your turn: the probability
of each action, the bet sizes it considers, and the action it picked this time.

<p align="center">
  <img src="docs/images/analysis.webp" width="100%" alt="Live Analysis on the turn: fold 0.10, call 0.50, raise 0.40">
</p>

### Replay every hand

Table History keeps every completed hand. Step through one and the analysis
follows your decisions, with up to three more strategies to compare.

<p align="center">
  <img src="docs/images/replay.webp" width="100%" alt="Stepping through a past hand while the analysis follows each decision">
</p>

### Review your sessions

Filter your hands by street, position, action, pot size or score, and summarize
your scores across sessions.

<p align="center">
  <img src="docs/images/review.webp" width="100%" alt="A score summary over all sessions, beside one session's hands and decision scores">
</p>

Scores measure how closely your play matches the Reference Strategy, not how
good it is. The built-in strategies are simple baselines, not solvers.

### On your phone

<p align="center">
  <img src="docs/images/phone-table.webp" width="300" alt="The table on a phone">
  &nbsp;&nbsp;
  <img src="docs/images/phone-analysis.webp" width="300" alt="Hand analysis on a phone">
</p>

## Under the hood

- **Authoritative server:** Fastify and WebSockets. Browsers only receive what their player is allowed to see.
- **Deterministic engine:** every hand can be rebuilt from its seed and accepted actions.
- **Durable tables:** PostgreSQL and Drizzle, with tables restored after a restart.
- **Web app:** React, Vite, TanStack Router and Query, and Zustand.
- **Enforced boundaries:** a check keeps browser code from importing the engine or strategies.

```
apps/
  server/      API, live updates, persistence and play timing
  web/         The Trainer
packages/
  engine/      No-limit Hold'em rules, records and replay
  strategies/  Bot and reference strategies
  research/    Decision analysis
  client/      Shared HTTP and live-update client
  contracts/   Types and timing shared by the server and browser
  solver/      Placeholder for a future solver
  simulation/  Placeholder for future bot-vs-bot runs
docs/          Architecture, decisions, specs and README images
```

See [workspace architecture](docs/architecture.md) and [milestones](docs/milestones.md) for more.

## Development setup

Install Node.js 24 or newer and pnpm 11.25.0, then run from the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm dev:trainer
```

The development command starts the API, the Trainer, and a managed local
PostgreSQL database, and prints the Trainer's address. Every run gets its own
throwaway database and its own free ports, so any number of runs can go at once
without conflict. No `.env` file or manual database initialization is required.

Keep the terminal running. Ctrl+C stops the development processes and removes
the run's database, so each run starts empty. From another terminal,
`pnpm dev:status` lists the runs and `pnpm dev:stop` stops this checkout's runs.

## Checks

```powershell
pnpm check
```

See [local development](docs/local-development.md) for additional commands,
configuration, platform support, browser fixtures, and troubleshooting.
