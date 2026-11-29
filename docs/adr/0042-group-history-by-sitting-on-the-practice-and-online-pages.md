---
status: accepted
---

# Group history by Sitting on the Practice and Online pages

[ADR-0041](0041-add-table-history-replay-and-overall-history.md)'s Overall History put every decision a User made, Practice and Online mixed, in one list on a History tab beside Practice and Online, under a wall of filters. Those two tabs already list every table the User has played at, so the same story was told twice and neither told it well. We retire Overall History: each mode's tables page becomes that mode's history, grouped into **Sittings**. This supersedes the Overall History part of ADR-0041; Table History and Replay are unchanged.

## Decisions

- **History lives on the Practice and Online pages.** The History tab and its route are deleted outright, with no redirect and no carrying over of old filters. Practice and Online history never mix; the server still scopes every read to the User and one mode.
- **The ledger's rows are Sittings.** A Sitting is a User's continuous run of completed Hands they were dealt into at one Table Session, split wherever 30 minutes pass between consecutive Hands. Leaving and rejoining does not split it; only the gap does, identically at Practice and Online Tables. Sittings are numbered per table, oldest first. Only a table's latest Sitting carries the table's status and its way back to play. A Closed Table's row opens its Table History.
- **Filters split by what they describe.** Above the ledger, Sitting filters choose which Sittings are listed: **Table** (a set), **Played** (a date range; a Sitting partly inside it is admitted) and **Result** (Won or Lost, on the Sitting's net; a Sitting that broke even shows only when the filter is off). In the Sitting's sheet, hand filters choose which Hands show: **Street**, **Position**, **Action** and **More** (Pot faced, Decision Score, Action Rank Score). A Hand passes when its Position passes and, if any decision-level filter is set, at least one of the User's decisions in it passes them all; Hands with no decision drop out when any decision-level filter is set. The hand filters stay set between Sittings, and the ledger's Hands column shows the matching count ("3 / 14").
- **Find hands** opens one sheet with every Hand of the Sittings the ledger lists, grouped under their Sittings, with the same hand filters. A User looks across tables by choosing tables in Table and narrowing by Hand in the sheet. It has no summary of its own: **Summarize all** covers the same set, and each Sitting's sheet has **Summarize this Sitting**.
- **The server works out Sittings.** The browser never loads every Table History to group them. A Hand's completion time becomes required, so Sittings can be placed; records without one are wiped or backfilled under [ADR-0014](0014-allow-pre-release-record-breaking-changes.md), and no fallback rule places time-less Hands. A Hand as the viewer reads it gains the viewer's net result, in chips, worked out in big blinds at that table's big blind.
- **Overall History's machinery is extended, not replaced.** The filter encoding, the score-gated list, the Score Summary jobs under `history-analysis` ([ADR-0019](0019-route-computation-through-one-job-runner.md)) and progress on the user channel all stand, as ADR-0041 set them. Their unit moves from single decisions to Hands grouped by Sitting. The filter gains a set of tables, a time window and a result; the mode dimension leaves the User-facing filter. Score Summary breakdowns become Street, Position, Action and Table (Mode is dropped; a single Sitting offers no Table breakdown). A Decision Score or Action Rank Score range still waits for every analysis of the set the other filters admit, showing Analyzing or Error until then. A Hand completing at a table notifies the User over the user channel so the Current Table's Sitting, an open sheet and Find hands update live.
- **Page state lives in the address**: both filter sets, the open sheet and the Score Summary options, encoded as Overall History's address was.
- **Results are styled neutrally.** No colour signals win or loss.

## Considered options

- **Keep the History tab and simplify its filters.** Rejected because it leaves two places telling one story, and decisions without when and where they were played still overwhelm.
- **Group by Table Session only.** Rejected because a table played over three evenings would read as one row, and "that evening" is how a User remembers play.
- **Pick Sittings by hand to combine, or a separate Hands page.** Prototyped and not chosen; Table, Played and Result already choose the Sittings, and Find hands covers the rest.
- **Group by a "Session" term.** Rejected: **Table Session** already means the whole table.

The layout was chosen from prototypes (winner B3a), kept on the local `prototype/history-ledger` branch.

## Consequences

- Supersedes Overall History in ADR-0041 (its list, History tab, and mode filter). ADR-0041 carries a note pointing here.
- GLOSSARY.md gains **Sitting** and drops **Overall History**.
- DESIGN.md and `docs/server-protocol.md` still describe Overall History until the tickets that replace it land.
