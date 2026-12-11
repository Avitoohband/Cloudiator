# Bug and fix notices: design (2.0.3, idea 145)

**Status:** decided 2026-12-11. Avi chose "You, from an owner tab (Recommended)" and "A: within 30 s, everyone (Recommended)",
then said "skip questions for now. do recommendations": every other call below is Claude's, marked so, for Avi to check on the
screenshots of the built feature (they replace the mockup this time, Claude's call under that instruction).

## Why

Avi, 2026-12-04, after the 4 December outage (one Deep trip held every player's changes for about 15 hours): "a toast or
something ... whenever someone enters the game, that will say a bug is known about here ... and when it fixed for like few
hours ... I want the player to be like feel involved with the bugs and fixes." Then: "at the header of the game ... one line or
something that he can press X, and it appears for a few hours when every time a player enters the game, and it's gone."
Success: during the next incident Avi posts one line from his phone and every player, already playing or arriving, sees it
within 30 seconds; when it is fixed he posts "Fixed: …" and it fades out by itself after the hours he chose.

## Goals, non-goals, anti-goals

- Goals: Avi (any Game Info editor) posts a Known bug or Fixed line with a duration; everyone, visitors included, sees the newest
  live one in the camp's notice column within 30 s; X hides it on that device; it ends by itself or by End now.
- Non-goals: rich text, links, images, per-player targeting, a notices history page for players, push notifications.
- Anti-goals: a notice that covers a scene or a dialog, steals focus or blocks play; a slower 30-second read (the view runs for
  every client every 30 s); a stolen editor session able to flood players (caps below); any text rendered as HTML.

## Approaches (delivery; Avi chose A)

- **A. In the 30-second read (chosen).** `public.world_revision` gains one last column `notices` with the live notices. Reaches
  everyone within 30 s, players mid-incident too. Cost: a tiny subquery in the hottest read, kept bounded (at most 3 rows).
- B. A separate read when the game opens. Players already in the game miss a notice until they reload. Not chosen.
- C. A Game Info document (draft and publish). Heaviest for one line, and still needs a header read. Not chosen.

The owner side follows the Codes tab (2026-12-08 design): the `game-info` Edge function, the editor check
(`private.game_info_editors`), the shared rate budget, exact-key parsing, a `security invoker` database function granted to
`service_role` only.

## What the player sees (Claude's calls)

- In the notice column under the top chip, below the new-patch notice: one line, a bold lead **Known bug:** (amber edge) or
  **Fixed:** (green edge), the text, and × named "Dismiss notice". Desktop and phone alike; the text wraps on a phone.
- The newest live notice this device has not dismissed. × hides it on this device for good (its id is kept in localStorage,
  the 20 newest ids); the next live one, if any, then shows. A new notice shows even if older ones were dismissed.
- Hidden while a scene, a modal dialog, the away summary, joining or a look editor is open, as the new-patch notice is. It never
  takes focus; its line is a polite status, so it is announced when it arrives.
- Signed-in players and visitors alike. It disappears when it ends (by time or End now) at the next 30-second read.

## What the owner sees (Game Info › Notices, Claude's calls)

Shown when the editor probe says the account is an editor, next to Codes. Read only when the tab opens.

```
Post a notice
  (•) Known bug  ( ) Fixed
  Text [A Deep trip is holding changes. We're on it.        ] 48/140
  Show for [6] hours (1-48)                           [Post]
  N of 20 posted today
Live now (newest first)
  Known bug · ends in 5 h 40 min · "A Deep trip is holding…"   [End now]
Ended (last 10)
  Fixed · ended 10 Dec 21:04 · "Schedule changes work again."
```

- Text 1 to 140 characters, one line (line breaks refused), plain text. Hours 1 to 48, default 6.
- At most 3 live at once: a 4th is refused ("3 notices are live. End one first."). At most 20 posted per UTC day across all
  editors ("You posted 20 notices today. Try again tomorrow."). The server checks every limit; the form checks them too.
- End now ends a live notice at once, no confirm (posting again undoes it). Refusals are shown in words, as the Codes tab does.

## Server

- SQL source `66-bug-notices.sql`, migration M58:
  - `public.game_notices(id uuid pk, kind text check in ('bug','fixed'), body text check 1..140 chars and no line break,
    created_at_ms bigint, ends_at_ms bigint, ended_at_ms bigint null, created_by uuid)`, row security on; `anon` and
    `authenticated` may select only `id, kind, body, ends_at_ms`, and only live rows (policy); writes only by `service_role`
    through `public.owner_notices`. Index on `ends_at_ms`.
  - `public.world_revision`: 21-economy.sql's definition restated with one last column `notices` (a jsonb array, newest first,
    at most 3: `{id, kind, text, endsAtMs}` of rows not ended and ending after now). Old clients ignore the column.
  - `public.owner_notices(actor_id uuid, mcp boolean, input jsonb) returns jsonb`, `security invoker`, `search_path = ''`,
    execute to `service_role` only: refuses unless not MCP and an editor; `list` (live + 10 most recently ended +
    `postedToday`), `post` (limits above), `end` (`not-found`, `conflict` when not live).
- `game-info` Edge function: `{ tab: 'notices', action: 'list' }`, `{ tab: 'notices', action: 'post', kind, text, hours }`,
  `{ tab: 'notices', action: 'end', id }`; MCP forbidden; the shared budget first; answers rebuilt from expected keys.
- Project rules: classify the table in `tests/performance/capacity-model.ts`; append the source to `reapplyEconomy()`'s chain
  (it restates a 21-economy definition); access audit and `tests/db/access-matrix.test.ts`; migration completeness checks
  (grants, RLS, view settings, fingerprint, lint).

## Release

M58, then the `game-info` Edge function, then the client, each on Avi's go (M58 first: the new client reads `notices`).
At release: Wiki line in Game Info's topic, Future Updates drops `bug-fix-notices`.

## Left to the builder

File layout and names, exact colours, test names, wording of minor errors.
