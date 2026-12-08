# Server protocol reference

This document uses the names in the code. A "Sitting" here is what the [glossary](../GLOSSARY.md) and the screen call a **Session**, and a "Table Session" is a **Table** ([ADR-0042](adr/0042-group-history-by-sitting-on-the-practice-and-online-pages.md)).

Concrete request formats and recovery mechanics for the current local server.
Canonical request/response types live in
[`packages/contracts/src/index.ts`](../packages/contracts/src/index.ts);
routes live in [`apps/server/src/server.ts`](../apps/server/src/server.ts).
See [the workspace map](architecture.md) for package responsibilities and
[local development](local-development.md) for running the server and its fixtures.

Hosted entrypoints expose `/healthz` for listener liveness and `/readyz` for
restored application readiness and the deployed Git revision. Application routes
return HTTP 503 during handoff; the frontend retains unresolved mutation attempts
on these transient failures. See
[ADR-0030](adr/0030-handoff-hosted-authority-after-listener-readiness.md) and the
[deployment guide](deployment_guide.md) for the hosted startup lifecycle.

## Identity and routes

`GET /api/identity` establishes an opaque server-issued `poker_local` cookie with
HttpOnly, SameSite=Strict, and path `/`. Retaining that cookie retains local
ownership after reload or server restart. Browser storage holds only device
preferences (card animations, the analysis panel) and never establishes
permission. Clearing the cookie creates a different Guest, who cannot reach the
old one's tables ([ADR-0037](adr/0037-keep-guests-browser-bound-with-their-data-on-the-server.md)).

A Guest seen again at least a day after the server last saw them gets the cookie
set again, for a fresh year, on that response; the server writes their last-seen
time at most once a day. Every day the server purges Guests last seen over 90 days
ago who have no display name and no table, creation request or membership.

`POST /api/table-sessions/:id/opened` (empty body, 401 without an identity) records
that the User opened a table they have a membership at, by the server's clock, and
answers `{ ok: true }`; any other table answers 404 `not-found`. `GET /api/table-sessions`
returns that time as `openedAt` on each entry, absent until the table is first
opened. The Trainer orders saved lists by it, most recent first.

`GET /api/identity` also returns the User's `displayName` once set. `PUT
/api/display-name` with `{ displayName }` sets or edits it. Names are trimmed and
must be 1-20 characters of letters, digits, spaces and basic punctuation
(`. , ' - _ ! ? ( )`), with no control characters; otherwise the server answers
400 `invalid-display-name`. Table creation answers 400 `display-name-required`
until a name exists, and the player takes the User's name at creation
and keeps it when the User later edits their name.

The User's Trainer Configuration (their Reference Strategy and Live Analysis
setting) belongs to the User, not to any table ([ADR-0041](adr/0041-add-table-history-replay-and-overall-history.md)).
It is stored with their identity; a User who never changed it has the default,
with Live Analysis on. `GET /api/trainer-configuration` answers `{ ok: true,
trainerConfiguration }`. `PUT /api/trainer-configuration` with `{ requestId,
trainerConfiguration }` changes it for every table and answers the same shape.
It carries no table revision. The same `requestId` and configuration apply once
and answer the original outcome again; the same `requestId` with another
configuration is 409 `request-id-conflict`. Anything but a complete
`referenceStrategy` and boolean `liveAnalysis` is 400
`invalid-trainer-configuration`, and an unsupported Strategy 400
`unsupported-strategy`. Both routes answer 401 without an identity. Once a change
commits, every `/api/live` connection of that User receives
`{ type: 'trainer-configuration-changed' }`, with nothing else: each tab reads the
configuration and its table views and analysis again over HTTP. Every analysis or
summary request captures the Reference Strategy at request time, and keeps it
after later changes.

#### Progress on the user channel

A Score Summary request that is pending (a Sittings summary, the score analysis a Sittings read waits on, or a table's Hand,
Session or Table History summary) reports how many of the analyses it needs have succeeded, out of all of them, as
`progress: { succeeded, total }` in every HTTP response ([ADR-0041](adr/0041-add-table-history-replay-and-overall-history.md)).
Each User's `/api/live` connections also hear it as `{ type: 'progress', progress: [{ resource, requestId, succeeded,
total }, …] }`, where `resource` is `sittings-summary`, `sittings-scored` or `summary` (a table's). The
message carries the latest running count of every request of that User's still pending, and counts only, never a
result. The first change is sent at once; later changes are coalesced into one message a second, by the server clock. A
request leaves it when its notice is sent: `history-analysis-update` (`{ type, resource, requestId, attemptId, status }`) for the Sittings resources, and the
`analysis-update` of `resource: 'summary'` for a table's, each `complete` or `error`. Only the requesting User's
connections receive any of it. Progress is never stored: after a reconnect the client reads each request once over
HTTP. Nothing polls ([ADR-0026](adr/0026-retain-numerical-trainer-analysis-independently-of-gameplay.md)).

A Hand the User was dealt into completing, at any table of theirs, is announced on their connections only, once the Hand is
readable, as `{ type: 'hand-completed', tableSessionId, mode }` ([ADR-0042](adr/0042-group-history-by-sitting-on-the-practice-and-online-pages.md)).
Like every notice it carries no result: the page reads that mode's Sittings (the ledger, an open Sitting's sheet, Find hands)
again over HTTP, which places the Hand in its Sitting, or in a new one after a 30-minute gap, and asks an open Score Summary of
that mode or table for anew, since a summary is frozen when it is requested. Bots have no User and hear nothing.

An Online Table's address is its Join Link ([ADR-0033](adr/0033-use-the-online-table-address-as-its-join-link.md)):
the web Trainer's `/online/:tableSessionId`, which shows the table to its Participants and the
join form to any other User. It never changes, and every Participant can pass it on, since
the Table Session ID is already in their view. There is no separate token. Joining and its
preview live under the Table Session, and need an established User identity (401 otherwise):

| Method and path | Request and result |
| --- | --- |
| `GET /api/table-sessions/:id/join-preview` | What the link shows a User before they join, read from the stored table without loading it: `ownerName`, the public `configuration` and `options`, `placesTaken` (of the table's 20 places, see `table-full` below), whether the User is `alreadyJoined`, and `returningAs`, the Participant name of a User who left and would return. At a table with a [Table Password](#table-password), a User who is not at it gets only `{ ok, ownerName, passwordRequired: true }`. A [Closed Table](#closed-tables) answers 410 `table-closed` to every User. |
| `POST /api/table-sessions/:id/join-table` | Requires `requestId`: the joiner has not seen the table, so there is no expected revision. A User who is not at a table with a Table Password also gives `tablePassword`. Joins the User as one unseated Participant under their stored display name and returns `{ ok, tableSessionId, participantId, pokerRevision, sessionRevision }`. Joining again, with any request ID, returns the same Participant without another commit, and a User who left, a former Table Owner included, returns as that Participant under the original name, with their earlier history and no ownership. |

An ID that names no table, a malformed ID (anything but a lowercase UUID) and a Practice
Table's ID all get one identical 404 `not-found`, at both routes and for every User, a
Practice Table's own player included, so neither route tells them apart. Such a request
never loads a table; a join to an Online Table that exists loads it.

Join rejections: 404 `not-found`; 410 `table-closed` (a [Closed Table](#closed-tables)); 400 `display-name-required`; 409
`name-taken` (ignoring case, among all Participants of the table, Bots and departed
Participants included); 409 `table-full` (all 20 places are taken: by the joined players and by
the Bots the owner has not removed; no place is held for anyone who left, a former Table Owner included); 403 `table-password-required` (the table has a Table Password and
the request gave none) and 403 `wrong-table-password` (see [Table Password](#table-password));
409 `request-id-conflict`; 429 `rate-limited` (see [Public hosting safeguards](#public-hosting-safeguards)). Like creation, definitive rejections are
remembered per request ID, so retry with a new one after fixing the cause. The two password rejections are the
exception: they are definitive but never remembered, so the same request ID can be tried again with the right password. A
Participant's name is fixed when they join. Joining is a CashGame `join-table`
command, so it advances both revisions and the Participant observes the live table from that point. The view's
history covers the whole Table Session, including Hands from before they joined and the earlier actions of a Hand in
progress ([ADR-0040](adr/0040-cover-the-whole-table-session-in-observable-session-history.md)).

A User is at no more than one open Online Table at a time, their Current Table, watching
included; Practice Tables don't count. Creating an Online Table, and joining or returning to
another one, answer 409 `current-table-elsewhere` while the User is joined at an Online Table,
with that table's ID as `rejection.currentTableId`. Joining the Current Table itself is no
refusal. Creation checks it once the request is otherwise valid, and joining before the table's
own checks, the Table Password included. Unlike other definitive rejections it is not remembered under the request ID: once
the User leaves their Current Table, the same request succeeds. Each User's creations and
joins run one at a time, whatever table they are for, so two requests from two browser tabs
cannot both pass the check.

All table paths below start with `/api/table-sessions`:

| Method and path | Request and result |
| --- | --- |
| `POST` to the base path | There is no per-User table cap, so a User may own any number of tables; 429 `rate-limited` when the address is over its limit (see [Public hosting safeguards](#public-hosting-safeguards)). Requires `requestId`; accepts optional `mode` (`practice`, the default, or `online`, fixed for the table's life), observable `configuration` overrides, `options` (`actionTimeLimitSeconds` of 15, 30 or 60, and `allowLiveAnalysis`), `bots`, each with `name` and `playingStrategy`, and an Online Table's `tablePassword` (see [Table Password](#table-password)). An Online Table defaults to a 30 second limit and always has one; a Practice Table defaults to none (`null`). Both default to Live Analysis allowed. Creates the table and returns its Table Session ID and safe Participant bindings, without seats. At an Online Table the owner joins unseated, and every Participant name, Bots included, must differ ignoring case (`name-taken`). A table's limit is enforced through Action Deadlines (see [Play timing](#play-timing)). |
| `GET` to the base path | Returns `{ tables: [{ tableSessionId, mode, left?, closed?, openedAt?, seatCount?, stakes? }] }`: every table the User has a membership at, including those they left. A table the User has left carries `left: true`, and a [Closed Table](#closed-tables) `closed: true` as well. `openedAt` is when the User last opened the table (see above), absent until they have. Each table's size and blinds come with it, so a table the User has left still shows them: `seatCount` and `stakes` (`smallBlind`, `bigBlind`, `ante`). They are omitted only while the stored table cannot be read. The list is built from stored rows and never loads a table, so it says nothing of play: how a Hand stands and the User's stack come only from the Current Table. |
| `GET /:id` | Returns the committed participant-safe view for the User's own Participant: `mode`, `options`, `viewerParticipantId` and `ownerParticipantId`, application-owned revisions, safe bindings, and the viewing User's current `trainerConfiguration`, beside the table's Allow Live Analysis in `options`. At an Online Table `inspection.adminMode` is always `false`. |
| `GET /:id/history` | Table History: `{ tableSessionId, viewerParticipantId, mode, seatCount, stakes, left?, closed?, hands, sittings }`, every completed Hand oldest first, each with its table-wide `handNumber`, `completedAt`, `dealtIn` with names, `viewerDealtIn`, the final `board`, `showdown` and `payouts`, and, in a Hand the viewer was dealt into, `viewerNet`: their net result in chips (payouts and uncalled bets returned, less every chip they put in; below zero when they lost), their `position`, their `decisions` (`{ decisionId, step, street, action }`, each opening at `step` of the Hand's replay) and the number of the `sitting` it belongs to. `sittings` lists the viewer's Sittings at the table, `{ number, startedAt, endedAt, handCount, net }`, numbered and counted as the Sittings ledger counts them; a Hand they were not dealt into (a Watched Hand) belongs to none. Cards show only where they are the viewer's own or a showdown revealed them. Any User who has ever been a Participant at the table reads it, after leaving and at a Closed Table (see [Table History](#table-history)); anyone else gets 404 `not-found`. Reading never loads the table. |
| `GET /:id/history/:handId` | One completed Hand's Replay Steps ([ADR-0041](adr/0041-add-table-history-replay-and-overall-history.md)), under the same access as the list: `{ tableSessionId, mode, viewerParticipantId, handId, hand, configuration, participants, steps }`. `hand` is the Hand's list row and `participants` names everyone seated in it, and says whether each is a Bot; every step's actor is one of them. Each step is `{ kind, state, transition, viewerDecisionId? }`: `kind` is `decision` (the table as that decision opened, any actor's, with legal actions only for the viewer's own), `street` (after each street reveal, every all-in runout street included) or `result`. `state` shows only the viewer's own hole cards before the result; a showdown's reveals appear at the result only. `transition` is what the step presents: the decision taken at the step before (`acted`), and the `deal`, `street`, `showdown` and `payout` in the shapes of Presentation Phase inputs. `viewerDecisionId` marks the viewer's own decisions. A Hand that is not complete, or not at the table, is 404 `hand-not-found`. Reading never loads the table. |
| `POST /:id/seat-participant` | Requires `requestId`, `expectedPokerRevision`, a bound `participantId`, and a one-based `seat`; optional `buyIn` defaults to the configured amount. Buy-in limits are inclusive. |
| `POST /:id/set-sitting-out`, `/stand-up-participant`, `/leave-table` | `/leave-table` is refused with 403 `unavailable-at-practice-tables` at a Practice Table, which its player never leaves; Stand Up and Sitting Out work there. Each requires `requestId`, `expectedPokerRevision` and a `participantId` (and `sittingOut` for the first). A player may name only their own Participant. Between Hands they apply at once. During a Hand they are recorded to apply after it and answer `{ ok, ..., afterHand: true }`, see [After-Hand requests](#after-hand-requests). `leave-table` stands the Participant up first if seated, then ends their membership: a place is freed, and the table stays in their saved list, marked `left`. When the Table Owner's Leave Table takes effect, ownership passes or the table closes in the same transition, see [Ownership](#ownership). Naming a Bot is 400 `participant-not-player`. A response without `afterHand` means the change has been applied. |
| `POST /:id/move-participant`, `/top-up-to` | Between Hands only: 400 `active-hand` during a Hand, and until the Settle after its payout ends. They are never deferred. |
| `POST /:id/remove-participant` | Removal. Table Owner only (403 `table-owner-required` for anyone else, themselves included). Requires `requestId`, `expectedPokerRevision` and the `participantId` of a joined player. 400 `cannot-remove-owner` for the owner and `participant-not-player` for a Bot; 400 `participant-not-joined` for a player who has already left. Between Hands it applies at once: the User stands up (cashing out) and leaves the table, exactly as by Leave Table, and nothing records that the owner did it. During a Hand, seat or not, it is an After-Hand Request (`change: 'remove'`, answering `afterHand: true`) that applies when the Hand ends, see [After-Hand requests](#after-hand-requests). A removed User can no longer read the live table until they join again, which the Join Link allows like anyone else (same Participant); the table stays in their saved list, and its [Table History](#table-history) stays open to them. |
| `POST /:id/add-bot`, `/remove-bot` | Table Owner only, either mode, at any time. Add a Bot (seated at once, dealt in from the next Hand) or remove one (after a Hand in progress). See [Owner controls](#owner-controls-bots-and-table-options). |
| `POST /:id/set-table-options` | Table Owner only, Online Tables only, between Hands. Requires `requestId`, `expectedSessionRevision` and a non-empty partial `options` (`actionTimeLimitSeconds`, `allowLiveAnalysis`, `allowSeatChanges`). See [Owner controls](#owner-controls-bots-and-table-options) and [Allow Live Analysis](#allow-live-analysis). |
| `POST /:id/set-table-password` | Table Owner only, Online Tables only, at any time, even during a Hand. Requires `requestId` and `tablePassword`, a string to set or change the password or `null` to remove it; there is no expected revision. See [Table Password](#table-password). |
| `POST /:id/analysis` | Requires `decisionId`, the requesting User's own current or accepted decision (400 `decision-unavailable` otherwise), and either an optional `live: true` that schedules it as Live Analysis or an optional `history: true` for a request from Table History. A history request names one of the User's own accepted decisions in a table whose history they may read (404 `not-found` otherwise, 400 `decision-unavailable` for anyone else's decision or one not yet taken), captures it without loading the table, and schedules it as `history-analysis` (see [Computation and inspection](#computation-and-inspection)). An optional `strategy` (a complete supported Strategy descriptor; 400 `unsupported-strategy` otherwise) analyzes an accepted decision under that Strategy instead of the User's Reference Strategy, for a Counterfactual Comparison: the same frozen inputs and seeds, so each Strategy is its own request with its own result, Retry and cached result (identity includes the Strategy), and the User's Trainer Configuration never changes. It names only an accepted decision (400 `decision-unavailable` for the current one, a Bot's or anyone else's) and cannot be combined with `live` (400 `invalid-analysis-request`). Returns the analysis state (see [ADR-0026](adr/0026-retain-numerical-trainer-analysis-independently-of-gameplay.md)). Analysis of the current decision before it is accepted is Live Analysis, `live` or not: 403 `live-analysis-disallowed` when its Action Window captured Allow Live Analysis as off. |
| `POST /:id/inspect-hand` | Accepts only `handId`; requires Table Ownership, a completed Hand, and enabled Admin Mode. Always 403 `unavailable-at-online-tables` at an Online Table. |
| `POST /:id/analysis/:requestId/retry` | Accepts an empty object. Reuses successful/active analysis or retries a failure with its original immutable inputs and seeds and a new execution attempt. This path ID identifies analysis work, not a poker mutation. |
| `POST /:id/start-hand` | Table Owner only, at Practice Tables only: 403 `unavailable-at-online-tables` at an Online Table, where the server deals (see [Automatic Dealing](#automatic-dealing-at-online-tables)). Accepted once the previous Hand has ended, with the Settle after its payout (409 `hand-not-ended` before), see [Play timing](#play-timing). Rebuy & deal sends optional `refills`, each a `participantId` with no chips (the requester's own, or a Bot's) and a `targetStack`, rebought in the commit that deals so the deal presents them; a Participant who still has chips is 400 `refill-not-empty`, and a target outside the buy-in limits is 400 `invalid-top-up`. |
| `POST /:id/retry-bot` | Table Owner only, at Practice Tables only: an Online Table retries a failed Bot decision itself, so the owner receives 403 `unavailable-at-online-tables` there. |
| `GET /:id/live` | Earlier table-specific WebSocket endpoint, retained for existing transport consumers. |

## Authorization

Every table route and live subscription is authorized through the requesting
User's own player, as its Controller. The User must be bound to
a joined Participant of that table, and must not have left or been removed. Every
view is projected for that Participant. Any other User receives the same 404
`not-found` as for a table that does not exist. Two requests are checked before
request idempotency, so a remembered outcome is replayed only to a requester
allowed to make that request:

- A request naming another player's Participant is rejected with 403
  `not-your-participant`, even from the Table Owner. This covers every
  Participant-naming kind, `leave-table` included. The one exception is the
  owner's Removal (`remove-participant`), which exists to name another player.
- Dealing (`start-hand`), `set-button`, adding and removing Bots, managing a Bot (seating,
  Stand Up, moving, sitting out, top-ups, `set-playing-strategy`, `retry-bot`),
  `set-table-options`, completed-Hand inspection and Removal
  require Table Ownership. Other
  Participants receive 403 `table-owner-required`. At an Online Table Dealing and
  `set-button` are refused even to the owner (403 `unavailable-at-online-tables`):
  Automatic Dealing deals each Hand and moves the button.

At a Practice Table the owner is the only player, so neither applies there. Acting
for a Bot remains the definitive rejection 403 `actor-not-authorized`.

### Sittings

`GET /api/sittings?mode=practice|online&limit&offset` is User-scoped and one mode's ([ADR-0042](adr/0042-group-history-by-sitting-on-the-practice-and-online-pages.md)).
It answers `{ mode, total, offset, sittings, tableSessionIds }`. A Sitting is the User's continuous run of completed Hands
they were dealt into at one table, split wherever 30 minutes or more pass between two consecutive ones; Hands played
while they had left or sat out are in none, and leaving and rejoining does not split one. Every table of the mode the
User has ever been a Participant at counts, a table they left and a Closed Table included. Each Sitting is
`{ tableSessionId, mode, seatCount, stakes, number, startedAt, endedAt, handCount, net, latest }`: its `number` at its
table (oldest 1), the completion times of its first and last Hands, how many Hands it has (those without a decision of
the User's included), the User's `net` result over them in chips (the sum of each Hand's `viewerNet`), and whether it is
the table's `latest`. They come newest first (latest `endedAt`), paged by `limit` (1–50, default 10) and `offset`.
`tableSessionIds` names every table of the mode with a Sitting, whatever the page, so a table missing from it has no
Hands yet. A saved table whose record can't be restored adds none (the saved-tables list shows it unreadable). A
missing or unknown `mode` is 400 `invalid-mode`; a stranger gets 401. Reading never loads a table.

#### Sitting filters and Hands

The Sittings reads take the Sitting filters and the hand filters in one flat encoding, the one the browser's address uses
(`historyFilterParams` / `decodeHistoryFilter` in contracts), and `mode` as a query parameter of its own. Unknown values are
dropped:

| Parameter | Meaning |
| --- | --- |
| `tables` | Sitting filter: comma-separated Table Session IDs a Sitting must be at. |
| `windowFrom`, `windowTo` | Sitting filter, Played: server milliseconds, inclusive; a Sitting is admitted when any part of it, from its first Hand's completion to its last, falls inside. |
| `result` | Sitting filter: `won` (net above zero) or `lost` (below); a Sitting that broke even is admitted by neither. |
| `street`, `position`, `action` | Hand filters: comma-separated values; a decision passes when it has any of them. Positions are BTN, SB, BB, UTG, UTG+1, UTG+2, LJ, HJ, CO and (heads-up) BTN/SB. |
| `potMin`, `potMax` | Hand filter: pot in big blinds as the actor faced it before deciding: every chip committed to the Hand so far, antes, blinds and current-street wagers included. Inclusive. |
| `decisionScoreMin`/`decisionScoreMax`, `actionRankScoreMin`/`actionRankScoreMax` | Hand filters: score ranges on a 0 to 1 scale, inclusive; see [Score ranges](#score-ranges). |

`GET /api/table-sessions/:id/sittings/:number/hands?limit&offset` lists one Sitting's Hands ([ADR-0042](adr/0042-group-history-by-sitting-on-the-practice-and-online-pages.md)): `{ sitting, total, offset, hands, scoreAnalysis? }`, the most recently completed first, paged by `limit` (1–50, default 50). The Sitting is named by its table and its number there; whoever was ever a Participant at the table reads their own, and any other table or Sitting is 404 `not-found`. The hand filters choose which Hands are listed: a Hand passes when its Position passes and, if any decision-level filter is set, at least one of the User's decisions in it passes them all. Each Hand carries `handId`, `handNumber`, `completedAt`, `position`, the viewer's own `holeCards` and the `board`, `net` in chips and its `decisions` (each opens at `step=decision-N` of its Hand's Replay).

`GET /api/sittings/hands?mode&limit&offset` is Find hands: the Hands the hand filters admit in every Sitting the ledger lists under the Sitting filters, newest first, as `{ mode, listedSittings, total, sittings, offset, groups, scoreAnalysis? }` with `groups` placing them under their Sittings. A page counts Hands, not Sittings. A missing or unknown `mode` is 400 `invalid-mode`. The ledger answers the same filters with each Sitting's `matchingHandCount`.

Every Sittings read is the User's own, loads no table and shows no decision of anyone else's; a table whose saved record can't be restored adds no Sitting.

#### Score ranges

A Decision Score or Action Rank Score range is decided only by analysis, under the User's Reference Strategy. A Sittings read holding one first answers under the other filters alone, reporting a `scoreAnalysis` (`{ requestId, attemptId, referenceStrategy, status, progress, error? }`): `pending` (Analyzing, with how many of the analyses of the decisions the other filters admit have succeeded), `error` (an analysis failed; it stays until a Retry succeeds) or `complete`, after which the read answers under the range too. Nothing is narrowed by score before every analysis has succeeded. The analyses are the User's `history-analysis`: matching cached analyses and stored results are reused, and the rest are submitted under the per-User bound of 8 outstanding jobs. Reading the same set again follows the same request, so reading again never starts another or loses its count; a different set (a Hand completed since, another filter) is another request. Its count travels on the user channel as `sittings-scored`, with its completion or failure notice, after which the client reads again. `POST /api/sittings/score-analyses/:requestId/retry` (empty body) asks again only for the failed analyses and starts a new `attemptId`; 404 to another User, 401 to a stranger.

#### Sittings Score Summaries

`POST /api/sittings/summaries` `{ mode, filter?, breakdown?, strategy? }` asks for a Score Summary over the User's decisions in the Sittings of `mode` that the Sitting filters of `filter` (the flat encoding, as an object of strings) admit, narrowed by its hand filters, under the User's Reference Strategy at request time: Summarize all. Summarize this Sitting is the same request with `tables` set to the Sitting's table and `windowFrom`/`windowTo` to its span. `breakdown` is one of `street`, `position`, `action` (the action type taken) or `table`; anything else, an unknown key or a missing `mode` is 400 `invalid-summary-request`. It answers at once with `SittingsSummary { ok, requestId, attemptId, mode, filter, breakdown?, referenceStrategy, summary, buckets?, decisions? }`. `summary` covers the whole set; with a breakdown, `buckets` holds one `{ value, summary }` per value the set has, in declared order (a table's value is its Table Session ID). Each is an ordinary Score Summary over its own frozen set: `{ status, decisionCount, progress: { succeeded, total } }` plus `averages` when `complete` or `error` when one of its analyses failed (Error takes precedence over Analyzing; never a partial mean; `empty`, with no score, for no decisions). Once the whole set's summary is complete, `decisions` lists every decision it covers with its `decisionScore` and `actionRankScore`. Like every summary, the request is transient.

A summary keeps its score ranges: every summary in it needs the analyses of the decisions the non-score restrictions admit, and `progress` counts those. It stays `pending` or `error` until every one has succeeded; then the ranges decide which decisions it covers, and `decisionCount` is absent until then.

The body may also carry `strategy`, a complete supported Strategy (otherwise 400 `unsupported-strategy`), to summarize the same set under it instead of the User's Reference Strategy (side-by-side comparison). Each Strategy is its own request, with its own `requestId`, progress, Error and Retry; they share the frozen decisions and the cached analyses, and none reads or changes the User's Trainer Configuration. `POST /:id/session-summaries` and `POST /:id/hand-summaries` take the same optional `strategy` for a table's own summaries (Table History compares those). A table's summary that is `complete` also lists in `decisions` every decision it covers, `{ decisionId, decisionScore, actionRankScore }`, so Table History can show each one's Decision Score.

Every analysis a summary needs is the User's `history-analysis`, under the same per-User bound. `GET /api/sittings/summaries/:requestId` reads its state and progress; the web app reads it again on its notices (resource `sittings-summary`) and reconnects, never on a timer (see [Progress on the user channel](#progress-on-the-user-channel)). `POST /api/sittings/summaries/:requestId/retry` (empty body) asks again for every failed analysis and starts a new `attemptId`. Both answer 404 to any other User and 401 to a stranger. A result is accepted only while every table its decisions come from still accepts its Participant's results (the same check each table's own results pass); reading the tables loads none of them.

The Overall History endpoints under `/api/overall-history` that [ADR-0042](adr/0042-group-history-by-sitting-on-the-practice-and-online-pages.md) replaced no longer exist: each answers 404.

### Table History

Table History belongs to the table ([ADR-0041](adr/0041-add-table-history-replay-and-overall-history.md)).
Anyone who has ever been a Participant there reads all of it, read-only: after a Leave Table or a Removal, Hands
completed since included, and at a [Closed Table](#closed-tables). That is the one exception to joined-only
authorization above, and it covers only reading history and studying one's own decisions: `GET /:id/history` and its
Replay Steps `GET /:id/history/:handId`, and the `analysis` (history requests and named Strategies included), `hand-summaries` and `session-summaries` routes with their reads and retries. Everything else,
the live view and subscription included, still needs a joined Participant at a table that is not closed. A former
Participant studies only decisions they made, never a current one. The response says `left: true` for a former
Participant and `closed: true` (with `left: true`) at a Closed Table.

Reading never loads a table. A loaded table serves the read from its committed copy; any other table is rebuilt
read-only from its record, with no handle, subscription, schedule or scheduled work. Study works the same way for a
former Participant, and accepting an analysis result writes only derived analysis, never poker state, so it is
accepted at a Closed Table too.

Analysis Results, scores and summaries belong to the Participant whose decisions
they analyze. Each one uses the Reference Strategy its User had when it was requested, and only
that player's User can capture, read or retry it or receive its
`analysis-update`. Its inputs are the Participant's own observable view at the
original decision (`getView({ at })`), so later streets, showdown reveals and later
Hands never reach it. Responses carry no game view, cards, deck or master seed, only
the derived evaluation and selection seeds that reproduce them.

The Persisted Table Session is version 4. It records the table `mode`, and each
player binding's User and `membership` (`joined` or `left`), the table `options`, and the
`pendingChanges` (after-Hand requests, empty by default). It holds no Trainer Configuration.
A player's controller kind is `'player'`, beside `'bot'`; versions 1 to 3 wrote it `'human'`, and
each loads with it renamed. Version-2 records, whose player bindings each kept one, and version-1 records, which kept one
for the table, load with it discarded, so their Users use their own; version 1 loads as a
Practice Table. All three are rewritten at their next commit. Any SQL on the stored controller kind must accept both
values. Each version names one
format: a row that lacks part of its version's format fails restoration (503 `record-restoration-failed`)
rather than receiving defaults ([ADR-0032](adr/0032-extend-table-sessions-for-shared-online-play.md)
on ADR-0014). The
`table_memberships` index (User, table, Participant, status, last-opened time) is written in the
same transaction as every aggregate write that changes a membership (see
[`membership.ts`](../apps/server/src/membership.ts)). Startup backfills it for
version-1 records. It serves the saved-tables list and the authorization of
tables that are not yet loaded.

A table is in memory only while something needs it
([ADR-0035](adr/0035-close-idle-online-tables-and-load-tables-only-while-needed.md)):
a live subscription to it, a request being handled at it, or its scheduled work (an
Action Deadline, a Presentation Phase, a Next-Hand Countdown, a Bot decision, or
After-Hand Requests to apply). One minute after the last of these ends, it unloads;
anything that needs it within that minute keeps it. When next needed, it loads again
from its record ([`table-registry.ts`](../apps/server/src/table-registry.ts)). A
request from a User who is not joined at a table is answered from the membership
index and never loads it; joining an Online Table does. A Join Link preview reads
the stored table without loading it.

Each `table_sessions` row stores `load_at_startup`, true exactly while the table has
scheduled work that runs with nobody at it: an Action Deadline, a Bot decision, a
Next-Hand Countdown, or After-Hand Requests to apply. It is written in the same
commit that creates or ends that work (`hasScheduledWork` in
[`membership.ts`](../apps/server/src/membership.ts)). Startup loads only those
tables and runs their schedules; in practice they are Online Tables in play and
timed Practice Tables with a Hand in progress. Every other table loads the first
time a request needs it.

Creation rejects hidden or unknown configuration fields and supplied
ownership/Participant identifiers. Seating rejects unexpected fields, unassigned
Participants, occupied/invalid seats, duplicate seating, and invalid buy-ins.
Seating is accepted during an active Hand; the newcomer is dealt in from the
next Hand. See
[`validation.ts`](../apps/server/src/validation.ts),
[`permissions.ts`](../apps/server/src/permissions.ts) (who may ask for what) and
[`mutations.ts`](../apps/server/src/mutations.ts) for validation, and
[`rejections.ts`](../apps/server/src/rejections.ts) for the HTTP status of each rejection.

The Trainer uses the authenticated `GET /api/live` WebSocket with typed
`subscribe-table` and `unsubscribe-table` messages. Its full-view envelopes,
subscription authorization, revision ordering, status messages, and reconnect
rules are defined in [ADR-0017](adr/0017-bind-observability-with-participant-cash-game.md).
One connection may be subscribed to several tables at once. The Trainer follows
the User's Current Table from every page, and also the table being viewed when
that is a different one, so a User stays connected to their Current Table, and
dealt in, while any tab of the app is open.

## Play timing

The server owns play timing ([ADR-0032](adr/0032-extend-table-sessions-for-shared-online-play.md)).
All of it reads one injectable clock, the `clock` server option
([`clock.ts`](../apps/server/src/clock.ts)), which defaults to system time.
Tests substitute a manually advanced clock.

Each accepted transition schedules its Presentation Phases
([`schedule.ts`](../apps/server/src/schedule.ts)), in the order of the
transition's events: a `deal` phase when a Hand starts, a `showdown`
phase when the remaining hands are turned up, a `street` phase for each
street dealt, and a `payout` phase when the Hand completes. Each of these is
followed by a `settle` phase, the Settle, in which nothing moves and nobody may act:
0.3 s after the deal and after each street, 1.2 s after the showdown, and after the
payout 0.6 s at a Practice Table and 3 s at an Online Table. The lengths are shared
constants (`settleLengths` in contracts' presentation module), and a Settle of 0 is
not scheduled. An all-in runout
is one accepted action, so it schedules the showdown, then every remaining
street, then the payout, each with its Settle; a river showdown schedules the
showdown and the payout; a Hand won by folds has only the payout. For the showdown and the
payout, `street` is the street the Hand had reached, and a Settle's is that of the phase it follows. Each phase starts when the
previous one ends, or at the commit. The deal's length is not fixed: it carries
what it presents as `inputs` (`dealt`, who is dealt in, in the engine's dealing
order, with each one's `cardCount`; `blinds`, in the order they go in; and
`refills`, each Participant refilled with the deal by Rebuy & deal, with the
`amount`; a rebuy made on its own between Hands is not one), and lasts as long as the shared deal beats take for
them (`dealBeats` in [`presentation.ts`](../packages/contracts/src/presentation.ts),
[ADR-0039](adr/0039-derive-presentation-phase-lengths-from-shared-choreography.md)):
longer with more cards dealt and with a refill. A street reveal and the showdown
are timed the same way. A `street` phase's `inputs` are `swept`, whose wagers it
sweeps into the pot, in seat order, and `cardCount`, the board cards it reveals;
it lasts as long as `streetBeats` take: the sweep, then the burn once the last
swept chip reaches the pot, then the board cards. A `showdown` phase's `inputs`
are `swept` and `shown`, whose hands are turned up, in the order shown, with each
one's `cardCount`; it lasts as long as `showdownBeats` take: the sweep, then each
hand turning; the Settle after it is the time to read the turned hands. The line is swept by the first street reveal or showdown of the
transition that ends the betting, so in an all-in runout the showdown sweeps it
and the streets after it sweep nothing. The payout is timed the same way: its
`inputs` hold `awards`, each Participant it pushes chips to, in seat order, with
what they `won` from every pot and what was `returned` to them uncalled, and it
lasts as long as `payoutBeats` take to land each award in turn: longer with more
winners. The inputs are public in the view.
The schedule is persisted in the Persisted
Table Session in the same transaction as that commit; phases are never poker
commands. It holds the current Hand's phases (`kind`, `handId`, `street`,
`startsAt`, `endsAt`, `durationMs`, and each presenting phase's `inputs`) and the current decision's `actionWindow`
(`participantId`, `decisionId`, `opensAt`), which opens when the last phase, a Settle, ends.
A Hand ends when its last phase, the Settle after its payout, ends.
Every complete view and `table-update` carries this `schedule` and the
`serverTime` at which it was produced, in milliseconds since the Unix epoch.
Once no betting decision remains, the view and update that arrive already hold
the complete result; the schedule says when each step of it is presented.

An `act` for the window's Participant received before `opensAt` is rejected with
409 `action-window-not-open`; a player request is judged by the time the server
received it. A `start-hand` (Deal) received before the latest Hand has ended
is rejected with 409 `hand-not-ended`, and accepted from that
instant. At a Practice Table Deal also ends the dealing player's voluntary
sit-out, and makes Rebuy & deal's `refills`, as `set-sitting-out`, each
`top-up-to`, then `start-hand` in one commit (one revision step); if the Hand
cannot start, none of them takes effect. A Bot's decision is
requested only once its window opens: the server wakes the table at `opensAt`
and at the end of the Hand, including after a restart, which restores
the persisted schedule unchanged. A table written before scheduled play restores
its current decision with a window open since time 0, and has no payout phase to
wait for.

Under the table's Action Time Limit (optional at a Practice Table, always present
at an Online Table), each player Action Window also carries its Action Deadline,
`deadlineAt` = `opensAt` plus the limit, so it is measured from the end of the Settle. Bot windows never have one. A player `act` that the
server receives after `deadlineAt` is rejected with 409 `action-deadline-passed`,
both while the Timeout Action is still due and after it has applied (a late act
that expected the timed-out decision's revision); one received at `deadlineAt` is
on time and is never displaced. From the first millisecond after the deadline, the
server plays the Timeout Action: Check when it is legal, otherwise Fold, as an
ordinary accepted `act` for that Participant. Its request ID is
`timeout:<decisionId>`, and its fingerprint source is `server`, so timers,
retries and restarts resolve to one outcome. Only an attempt proven never to have
committed is followed by a further derived ID (`timeout:<decisionId>:2`, and so
on); one that could not be saved is tried again a second later. A Timeout Action
is the player's own decision: it starts automatic post-action analysis and counts
in Decision Scores, Action Rank Scores and Hand and Session summaries. Later
decisions the player misses in that Hand time out too. At a Practice Table the
player is never sat out, and the next Hand waits for their Deal. At an Online
Table the commit of each server-played Timeout Action also records a `sit-out`
after-Hand request for its Participant (see below), so they are sat out once
the Hand ends, connected or not; resuming is their own
`set-sitting-out` to `false`. A deadline that expired while the server was down
plays its Timeout Action at startup, before any request is served: a table with an
Action Deadline is always loaded at startup, and resolves it exactly once.

### Allow Live Analysis

Allow Live Analysis (`options.allowLiveAnalysis`) is an Online Table option, on by
default, in every Participant's view. The owner changes it between Hands with
`set-table-options`. Each player Action Window captures it when it opens: a window
opened while it was off carries `liveAnalysisDisallowed: true`, persisted with the
schedule and kept through restarts. Live Analysis of that decision (any `analysis`
request for the current decision before it is accepted) is then refused with 403
`live-analysis-disallowed`, so a change applies from the next decision. Post-action
analysis is not affected: an accepted decision, a Timeout Action included, is still
analyzed automatically, scored, and counted in Hand and Session summaries. A Practice
Table keeps the option it was created with (on unless the creation request turned it off).

### After-Hand requests

A Hand lasts until the Settle after its payout ends, not until its last decision. During it
([`after-hand.ts`](../apps/server/src/after-hand.ts)), a player's own `set-sitting-out`
(to `true`), `stand-up-participant` and `leave-table` (when seated) are not applied:
they are recorded in the Persisted Table Session as `pendingChanges`, one
`{ participantId, change }` per Participant (`sit-out`, `stand-up` or `leave-table`, and
the owner's Removal, `remove`),
and every complete view carries them, so everyone at the table sees "leaving after
this hand". Only the session revision advances; the acknowledgement carries
`afterHand: true`. A stronger request replaces a weaker pending one
(`sit-out` < `stand-up` < `leave-table` < `remove`, `afterHandRequestStrength` in contracts); a weaker or
equal request, with any request ID, changes nothing. An unseated Participant's
`leave-table` applies at once, as it needs no Seat. The owner's management of a Bot
is deferred the same way for two requests: `set-sitting-out` (to `true`) and
`remove-bot` for a seated Bot (see [Owner controls](#owner-controls-bots-and-table-options)).
Every other management during a Hand is refused (`active-hand`), and so are moves,
top-ups, Stand Up and resuming.

When the latest Hand ends, the server applies every pending change in
one committed transition: all the engine commands (Stand Up, sitting out, Leave Table)
and the cleared list commit together, as one poker revision step and one session
revision step, and a Leave Table also marks the binding `left`, which the membership
index follows in the same transaction. The step runs from the table's wake-up at the
end of the Hand (including after a restart, for a Hand that ended during the
outage) and at the start of every player request, so a Deal can never be accepted
ahead of it. A Deal that arrives before the wake-up still finds the changes applied,
and names a poker revision they have made stale (409 `stale-poker-revision`). The
transition's request ID is derived from the session revision (`after-hand:<n>`), so
it applies once however often it is retried. At an Online Table Automatic Dealing
announces the next Next-Hand Countdown after this transition.

Removal is the strongest pending change (`sit-out` < `stand-up` < `leave-table` <
`remove`): a User's own later request to leave or stand up is acknowledged and changes
nothing, so nothing a User asks for undoes it. A Removal during a Hand waits for the
Hand whether or not the User is seated, and survives a restart like any pending change.
When it applies, the User stands up and leaves the table in the same commit as every
other pending change, and their binding becomes `left`, as for Leave Table (the membership index follows
in that transaction).

A User whose Participant leaves or is removed receives one `table-membership-ended` live
message on their subscription, then no more updates for
that table. When the table closes, everyone subscribed gets it, with `closed: true`.

### Closed tables

An Online Table with no committed change for 24 hours becomes a Closed Table
([ADR-0035](adr/0035-close-idle-online-tables-and-load-tables-only-while-needed.md)).
Practice Tables never close. Each `table_sessions` row stores `last_committed_at`, the
server time of its last commit, and `closed`, both written by every commit. A sweep every
ten minutes, judged against the server clock
([`closing.ts`](../apps/server/src/closing.ts)), closes the open Online Tables whose last
commit is more than 24 hours old. A table in memory closes in its own turn, through the
ordinary commit path (`close:<session revision>`), and leaves memory at once. One that is
not loaded closes with a database update and is never loaded.

Closing ends every membership (the bindings and the membership index become `left`),
clears the After-Hand Requests and `load_at_startup`, and publishes
`table-membership-ended` with `closed: true` to everyone subscribed. A Closed Table is
never loaded again. Its live reads, subscriptions and every route except Table History and study answer 404
`not-found`, as to anyone not at a table; its Join Link preview and joining answer 410
`table-closed`. It stays in the saved lists of everyone who was at it, marked
`left: true, closed: true`, and its [Table History](#table-history) stays readable to every former
Participant, who can still study their own decisions there. Its Users are free to create or
join another Online Table.

### Owner controls: Bots and table options

The Table Owner fills and tunes the table without waiting for a pause, at either table
mode. None of this gives the owner any control over, or sight of, another player.

- **`POST /:id/add-bot`** adds a Bot at any time, even during a Hand. It is a poker
  mutation: `requestId`, `expectedPokerRevision`, `name`, `playingStrategy`, and optionally
  `seat` and `buyIn`. In one commit it binds a new Bot Participant and seats it (CashGame
  `seat-participant`) at the named open Seat, or the lowest open one, with the buy-in named
  (the table's default otherwise). Hand participants are frozen, so a Bot added during a
  Hand is dealt in from the next one, with no missed blind. The name follows the rules for
  every Participant's name, a User's display name included (trimmed, 1-20 letters, digits,
  spaces and basic punctuation, so no invisible character can disguise a taken name; Bots
  named at creation follow them too), and must differ from every other Participant's,
  ignoring case, departed ones included (409 `name-taken`); other rejections are 400
  `invalid-bot-name`, `unsupported-strategy`, `no-empty-seat` and CashGame's `invalid-buy-in`,
  `seat-occupied` and `invalid-seat`. An Online Table whose 20 places are all taken (see
  `table-full` under [Identity and routes](#identity-and-routes)) takes no more Bots: 409 `table-full`. A User
  who is not the owner receives 403 `table-owner-required`.
- **`POST /:id/remove-bot`** removes a Bot (`requestId`, `expectedPokerRevision`,
  `participantId`). The Bot stands up, cashing out, and leaves the table; its binding stays
  marked `removed` so its name stays taken and the Hands it played keep their names. A
  seated Bot is removed after a Hand in progress (an After-Hand Request, `change: 'remove'`,
  acknowledged with `afterHand: true`); a Bot without a Seat goes at once. Naming a player is
  refused (403 `not-your-participant`, 400 `participant-not-bot` for the owner's own
  Participant), and a removed Bot cannot be seated, managed, retuned or removed again (400
  `bot-removed`).
- The owner's other Bot management is the existing mutations, owner-only: `set-playing-strategy`
  (any time), `top-up-to` and `stand-up-participant` and resuming (between Hands), and
  `set-sitting-out`, which during a Hand is an After-Hand Request like a player's own. At an
  Online Table a Bot that sat out after a failure is resumed with `set-sitting-out: false`.
- **`POST /:id/set-table-options`** changes an Online Table's options between Hands. It is
  the application path (`configure`): `requestId`, `expectedSessionRevision` and
  `options`, a non-empty partial object of `actionTimeLimitSeconds` (15, 30 or 60),
  `allowLiveAnalysis` and `allowSeatChanges` (booleans). Anything else is 400
  `invalid-table-options`. Owner only (403 `table-owner-required`); 403
  `unavailable-at-practice-tables` at a Practice Table, which keeps the options it was
  created with; 400 `active-hand` while a Hand is played or its payout and the Settle after it shown. An option
  set to its current value is acknowledged without a commit. `allowSeatChanges` is the one
  option CashGame owns: it runs the `set-seat-changes` command in the same transaction (one
  poker revision step, `seat-changes-changed` in the live update's `presentationEvents`), so the
  Observable Game Configuration always shows the current value; the others change the
  aggregate's `options` only. Every request advances the session revision once. Everyone at
  the table sees the new options in their next view and live update. Changing an option does
  not disturb a running Next-Hand Countdown: the Hand it deals uses the new Action Time Limit.
- **Who has left.** Every complete view lists `departedParticipantIds` once anyone has
  left: players who left or were removed, and removed Bots. It is public and carries no reason.

### Ownership

When the Table Owner of an Online Table leaves ([ADR-0034](adr/0034-pass-online-table-ownership-to-the-earliest-joined-player.md)),
ownership passes in the same committed transition as their Leave Table, which is the after-Hand transition when
they leave during a Hand. It passes to the player still at the table who joined earliest, watchers
included, ordered by each Participant's latest `join-table` command in the poker record (a User who left and
returned joined again then). A Bot never owns a table. If no other player is at the table, it becomes a
[Closed Table](#closed-tables) in that transition instead: everyone subscribed gets `table-membership-ended` with
`closed: true`.

- Everyone's next view and live update carry the new `ownerParticipantId`. The new owner has every owner
  capability, including Bots, table options and setting a new Table Password; they never learn the old one.
- No place is held for a former owner. They return like any other User, through the Join Link and any Table Password.
- The owner's own view of an Online Table carries `ownerSuccession`: `{ successorParticipantId }` for who would
  become owner if they left now, or `{ closes: true }`. When their leave would wait for the Hand, Users with a
  pending Leave Table or Removal are not counted, since they leave in the same transition. No one else's view has it.

### Table Password

An Online Table may have a Table Password ([ADR-0033](adr/0033-use-the-online-table-address-as-its-join-link.md)):
4 to 64 characters, case-sensitive, never trimmed. Anything else is 400 `invalid-table-password`.

- **Setting it.** Creation accepts an optional `tablePassword` for an Online Table (400
  `invalid-creation-settings` with `field: 'tablePassword'` for a Practice Table, which has
  no Join Link). Afterwards the Table Owner sets, changes or removes it with
  `POST /:id/set-table-password` (`requestId`, and `tablePassword` or `null`), at any time,
  even during a Hand: there is no expected revision, and the latest password wins. Each
  change advances the session revision once and nothing else, so nobody at the table is
  affected. 403 `table-owner-required` for anyone else, 403 `unavailable-at-practice-tables`
  at a Practice Table.
- **Who needs it.** Anyone not currently at the table: a newcomer, a User who left or was
  removed, and the Table Owner after leaving. A User at the table joins again without it.
  The join is checked against the stored table before it loads, and again in the table's
  turn if the password changed meanwhile.
- **Wrong passwords.** 403 `wrong-table-password` (or `table-password-required` without
  one) is a definitive rejection that is not remembered under the request ID, so the User
  can try again with the same request. Attempts are limited per address by the
  `table-password` rate limit (see [Public hosting safeguards](#public-hosting-safeguards)).
- **What is kept and shown.** The Persisted Table Session keeps only a salted scrypt hash,
  server-only: never in the Table Session Record, a projection, a response or a fingerprint.
  Everyone at the table sees `options.hasTablePassword: true` while one is set (absent
  otherwise), never the password. The preview of a protected table shows a User who is not
  at it only the owner's name and `passwordRequired: true`. Creation fingerprints exclude the
  password, and the set-password fingerprint records only whether it sets or removes it, so a
  request ID used again with another password is the same request.

### Automatic Dealing at Online Tables

An Online Table never accepts Deal: the server deals
([`automatic-dealing.ts`](../apps/server/src/automatic-dealing.ts)). An Eligible
Participant is seated with chips, not sitting out, and either a Bot or a connected
player. The table can deal while at least two Eligible Participants remain, at least
one of them a player.

- **Announcing.** Between Hands, once the last Hand has ended (its payout and the
  3 s Settle after it) and its after-Hand requests are applied, the server announces a Next-Hand
  Countdown if the table can deal: `schedule.nextHandCountdown` =
  `{ startsAt, endsAt, durationMs }`, 5 s. It is a committed schedule change (a
  session revision step, delivered as a complete `table-update`). Before the first
  Hand there is no Hand to end, so the countdown is announced as soon as the table can
  deal. Otherwise none is announced, and any later commit or connection change that
  lets the table deal announces one.
- **Expiry.** When the countdown ends, eligibility is rechecked in one committed
  transition: every seated player who is not sitting out and is still disconnected
  is sat out (`set-sitting-out`), then the Hand starts if the table can still deal;
  otherwise the countdown is cancelled. A disconnect during the countdown does not
  cancel it. The deal schedules the Hand's deal phase and first Action Window like
  any Hand start. Nobody is resumed automatically: resuming is always the player's
  own request.
- **Request IDs.** The announcement is `countdown:<session revision>`, a deal
  `deal:<Hand ID>` (from the Hand sequence, such as `deal:hand-3`), and a
  cancellation `no-deal:<session revision>`, so timers, retries and restarts resolve
  to one outcome. As for Timeout Actions, only an attempt proven never to have
  committed retires its ID for `:2`, `:3`…, and work that could not be saved is
  tried again a second later.
- **Restarts.** A persisted countdown survives a restart. One that expired during
  the outage runs its recheck at startup, before any request is served; as every
  player then counts as disconnected, the seated players are sat out and nothing is
  dealt (fairer outage handling belongs to M12).

**Connection status.** A player is connected while at least one live connection of
their User (`/api/live` subscription or the table socket) is subscribed to the
table. It is public and transient: never persisted, no revision. Every view of an
Online Table carries `connectedParticipantIds`, and each change is sent to everyone
subscribed as `{ type: 'table-presence', tableSessionId, connectedParticipantIds }`.
After a restart every player counts as disconnected until they reconnect. A player
who disconnects mid-Hand stays in it, and their Action Deadline keeps running.
Practice Tables have one player, so their views carry no connection status.

**Bot failures.** At an Online Table a failed Bot decision (a Strategy error or
timeout, an invalid action, or an action that could not be saved) is retried once with identical inputs and seeds. If the retry fails too, a
`table-status` with `phase: 'failed'` goes to everyone at the table, and the server
plays the Bot's Timeout Action (`timeout:<decisionId>`, source `server`), which also
records a `sit-out` after-Hand request for the Bot. The failure stays shown until
the Hand it happened in is over. The owner resumes the Bot with `set-sitting-out`.
Practice Tables keep explicit Retry and Playing Strategy recovery.

The Trainer estimates the server clock from `serverTime` (the least-delayed of
recent views), shows hole cards, each street, the opponents' hands at showdown
and the result from their phase's start, plays nothing during a Settle, enables
Deal when the Hand ends, and enables action controls only inside its own Action Window and before
its Action Deadline, whose countdown it shows to everyone. At an Online Table it
also shows the Next-Hand Countdown (or why none is running), who is disconnected,
pending sit-outs, a Return to play control and Bot failures. Elapsed phases are
skipped, and presentation never sends or delays a request.

Game Configuration defaults and seating rules are documented in
[ADR-0025](adr/0025-document-standard-cash-game-rules.md). Current Strategy defaults
and analysis behavior are documented in
[ADR-0026](adr/0026-retain-numerical-trainer-analysis-independently-of-gameplay.md)
and [Simple Heuristic](specs/simple-heuristic.md). Existing stored Strategies and
captured analyses retain their original descriptors.

## Public hosting safeguards

The hosted product is open to the public, so the server limits what one address and one
User can ask of it.


**Client addresses.** The `trustedProxies` server option (environment `TRUSTED_PROXIES`,
comma-separated addresses or CIDR ranges) names the reverse proxy in front of the server.
Forwarding headers such as `X-Forwarded-For` are believed only on a connection from one of
those addresses, and `request.ip` is then the client's address; from any other connection
they are ignored, so a client cannot choose its own address. With none named, no proxy is
trusted. The production stack names Caddy alone: `deploy/compose.yaml` gives Caddy a fixed
address on the Compose network and passes it as `TRUSTED_PROXIES`, and Caddy replaces any
`X-Forwarded-For` a client sends with the address it saw.

**Per-IP rate limits** ([`rate-limit.ts`](../apps/server/src/rate-limit.ts), the `rateLimits`
server option; environment `POKER_RATE_LIMITS`, on by default in production only). A sliding
window per kind and address; every request counts, whatever its outcome, and a refused
request is not recorded, so waiting out the stated time is always enough. Defaults, per
address and 10 minutes:

| Kind | Routes | Default limit |
| --- | --- | --- |
| `creation` | `POST /api/table-sessions` | 10 |
| `joining` | `POST /:id/join-table` | 30 |
| `table-password` | `POST /:id/join-table`: each check of a Table Password, right or wrong. A join refused before the password is checked (`current-table-elsewhere`, for one) spends none | 10 |

A refusal is HTTP 429 with a `Retry-After` header (seconds) and
`{ ok: false, rejection: { code: 'rate-limited', message } }`; the message says how long
to wait. The `creation` and `joining` limits are checked before authentication; `table-password` only when a password
is about to be checked. No limit is ever remembered with a request ID.

**Tables per User.** There is no cap: a User can own any number of tables, and Practice Tables are a permanent practice history.

## Request fingerprints

Fingerprints are SHA-256 hex digests of the UTF-8 prefix followed immediately by
canonical JSON:

| Request family | Prefix | Canonical JSON input | Attempt scope |
| --- | --- | --- | --- |
| Table creation | `create-table-v1:` | Complete request contents excluding `requestId` and `tablePassword` | Authenticated user and `requestId` |
| Joining through a Join Link | `join-table-v1:` | `{ userId }` (never the Table Password) | Table Session and `requestId` |
| Setting the Table Password | `table-password-v1:` | `{ userId, sets }`, where `sets` is whether it sets (`true`) or removes (`false`) the password | Table Session and `requestId` |
| Applying after-Hand requests (server-initiated, request ID `after-hand:<session revision>`) | `after-hand-v1:` | `{ changes }`, the pending changes | Table Session and `requestId` |
| Automatic Dealing (server-initiated, request IDs `countdown:<session revision>`, `deal:<Hand ID>`, `no-deal:<session revision>`) | `next-hand-v2:` | `{ sessionRevision, step }`, where `step` is `announce`, or `expire` with `sittingOut` (the disconnected players sat out) and `deal` | Table Session and `requestId` |
| Poker mutation (`add-bot` and `remove-bot` included) | `poker-mutation-v1:` | `{ source, kind, contents }` | Table Session and `requestId` |
| Controller, Trainer configuration or table options mutation | `controller-mutation-v2:` | `{ userId, kind, contents }`, where `userId` is the requesting User | Table Session and `requestId` |

For poker mutations, `source` is `player`, `bot`, or `server` for the scheduler's
own Timeout Actions (a player's, and an Online Bot's after its retry failed). `kind` is the command name;
`contents` is the complete request body excluding `requestId`. Expected revisions
and omitted versus explicit `buyIn` therefore affect the fingerprint.

[`canonical.ts`](../apps/server/src/canonical.ts) sorts object keys
lexicographically, preserves array order, and uses JSON serialization for scalars.
Creation and mutation callers are in
[`creation.ts`](../apps/server/src/creation.ts) and
[`mutations.ts`](../apps/server/src/mutations.ts).

Matching retries return the original small outcome; changed contents return
`request-id-conflict`. Current views are read separately. Table request IDs are
scoped to the Table Session, so all of its Users share them. A User who reuses
another User's request ID receives `request-id-conflict`, never that User's
outcome. The acceptance,
revision, and retained-outcome rules are defined in
[ADR-0016](adr/0016-separate-semantic-and-durable-authority.md),
[ADR-0018](adr/0018-wrap-poker-records-in-a-backend-aggregate.md), and
[ADR-0020](adr/0020-remember-definitive-mutation-outcomes.md).

## Unknown-COMMIT resolution

[`AcceptanceTransactions`](../apps/server/src/db/acceptance.ts) wraps creation,
poker mutations, controller changes, definitive rejections, and Bot Retry
acknowledgements in real `pg` transactions. Before target COMMIT, an independent
bounded pool writes an `acceptance_attempts` journal entry containing attempt
scope, versioned fingerprint, decimal `xid8`, and an optional created Table Session
hint. It stores no candidate cards, seed, or game; the hint has no foreign key to
the target's uncommitted row.

Resolution uses a fresh primary READ COMMITTED `pg_xact_status(xid8)` statement,
followed by a separate definitive-outcome read:

- `committed`: require the matching stored outcome. For an existing Table Session,
  reload the game, both revisions, controllers, and provenance together inside
  its existing FIFO, then publish the current complete safe view.
- `aborted`: retain a `noncommit` journal tombstone and return `commit-not-applied`.
  Checking that old request ID never executes the attempt again, including after
  restart. Deliberate resubmission requires a new request ID; Bot orchestration
  creates a fresh evaluation identity.
- `in progress`, NULL, query failure, or a committed transaction with no matching
  outcome: remain unresolved. An absent processed-request row alone never proves
  abort.

Lost COMMIT confirmation reports `commit-outcome-unknown`; the affected Table
Session pauses submissions with `session-recovering`. Creation is scoped by user
and request ID before a Table Session ID is known, and unresolved creation gates
further creation for that user. Other users and independent Table Sessions can
continue. An ordinary pre-COMMIT failure reports `persistence-unavailable` with no
definitive outcome and preserves explicit same-ID retry behavior.

Startup loads recovery gates before restoring sessions or resuming Bots. HTTP
reads, initial live snapshots, and transient `table-status` feedback expose
recovery while preserving confirmed gameplay facts. Shutdown invalidates waiting
callbacks before HTTP drains. See
[M1-15 implementation evidence](specs/m1-15-implementation.md) for the recovery
verification and [local development](local-development.md#recovery-browser-fixture)
for the fixture recipe.

## Computation and inspection

The [JobRunner](../apps/server/src/job-runner.ts) defaults to two active jobs,
sixteen queued jobs, and a ten-second logical timeout. Running work retains
capacity until it actually settles. Bot decisions have one more running slot that
no other work may use, and are admitted however full the queue is, so analysis
never delays or refuses one: a Bot decision never fails for capacity. Analysis
asked for from history runs as `history-analysis`, at priority 3 behind every play
and live-study purpose (simulation is 4). Each User has at most 8 such jobs queued
or running; the rest wait in the server, in order, and are submitted as earlier
ones settle, so they never fail for capacity either
([history-analysis.ts](../apps/server/src/history-analysis.ts)). Arbitrary CPU backends require an isolated
execution adapter because timers cannot preempt synchronous JavaScript.
[ADR-0019](adr/0019-route-computation-through-one-job-runner.md) defines scheduling,
immutable inputs, and result validity.

Inspection capability comes from the current WebSocket connection; a delayed
HTTP/cache read cannot enable a previous server's Admin setting. Completed-Hand
inspection uses Research through the same JobRunner. Its visibility boundaries
are defined in [ADR-0021](adr/0021-expose-authoritative-facts-through-cash-game.md).
