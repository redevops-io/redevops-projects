# What waits for the person: the UI contract

This is how the UI reads and shows "what is waiting for me to decide". The app's approval reader answers one question for every screen, and
the UI keeps one copy of the answer, so the menu badge, Approvals, Today, Attention, Summary and the dashboards cannot disagree and none of
them can turn "I could not read it" into "nothing". A screen that is left open follows it: nobody has to leave a screen and come back.

## What the app sends

`GET /api/approvals` (the installed app) answers

```
{ waiting: [card…], recent: [card…], problems: [string…], status: { state, count, authoritative, reason, as_of, notes, cannot_tell, dismissals } }
```

`status.state` is one of five states. A deployment that has no approval list of its own can send only the same `status` object, as `pending`
in `GET /api/projects/<id>/priorities`.

| state | meaning | `waiting` holds | `count` |
|---|---|---|---|
| `ok` | the reader answered | everything that waits (may be empty) | a number |
| `unavailable` | it could not be read, or a product that holds approvals did not answer | nothing | null |
| `stale` | it could not be read now; `waiting` is what the last good read of this session showed, at `as_of` | last known | null in the UI (the app's number is flagged `authoritative: false`) |
| `forbidden` | the caller is not the person these approvals belong to | nothing | null |
| `unsupported` | this deployment has no pending reader | nothing | null |

A card has `requires_dismissal` and `dismissal_reason` when nobody can approve it any more (its agent was disconnected). The app offers reject
only for it. An app that predates `status` sends no `status`: its list is taken as its answer (`ok`).

Attention rows of `kind: "unavailable"` say that a state is not an answer. They are a state, not a thing to decide.

## How soon

**In the installed app, while its window is visible, every surface shows a change in what waits within 10 seconds** (`STATE_BOUND_MS`).
A change is a proposal made, approved, rejected, expired, or made dismissal-only because its agent was disconnected or its authority ended,
and the approvals becoming unreadable or readable again. It is measured from the moment the app has done it. "Visible" includes a window
that does not have the focus. Surfaces: the two menu badges, Today, Attention, Summary, Approvals, an open approval's detail, dashboards and
an open drill-down, the "needs you" pill and the window title. Sidekick answers when asked, from what waits at that moment. The released
desktop app has no tray count.

**Hidden or in the background** (minimised, another tab in front): the app goes on reading about every 30 s, but a browser may slow or
suspend a hidden page's timers, so nothing is promised until the page is shown again. **On return to the foreground** it reads at once, and
the same 10 seconds apply from that moment.

The bound is about what waits for a decision. Other items that fall due with time (a reminder, a host check) follow the screens' 30-second
re-read. A hosted deployment polls its priorities every 30 s and makes no 10-second promise. A forbidden or unsupported answer follows the
same bound; a read that hangs is given up on after 15 s, so "cannot tell" can take up to 20 s then.

**Loading has an end.** A read that has not finished, body included, within 15 s has failed. A screen then says what could not be loaded,
what happened and what the person can do, with "Try again", and goes on trying: in the installed app a failed screen recovers within 10 s of
the source answering again, and within 30 s where there is no pending store.

## Health

The top bar says one of: **Health: not checked** (no check has run), **Health: checking…** (a check is running; after 20 s it is said to be
unavailable), **Health: unavailable** (the check could not be done, or the app could not be asked), or **Health: checked, …** with the
result. It is green only for "checked, OK". It reads `project.health_check = {state, result, detail}`; from a runtime that predates that
field, `health` of `ok`, `degraded` or `error` means checked and anything else means not checked.

## What the UI does with it

One store (`src/data/pending.ts`, `PendingStore`), one polling loop, read by every screen through `usePending()` (`src/hooks/usePending.tsx`).

* **Reading.** `fromListing` (the installed app) and `fromProjection` (a deployment's `pending` object) both end in `readingFrom`, so a state
  means the same wherever it came from. A list is read only out of `ok` (and, labelled as last known, out of `stale`). A count is a number only
  for `ok`; `badgeOf` is `?` for every other state, never `0` and never the last known number. An answer that cannot be understood (no list, a
  state this build does not know, `ok` without a count from a deployment) is `unavailable`, never an empty list.
* **A failed read is an answer too.** The app not answering keeps the last list as `stale` (with the time of that read), or is `unavailable`
  when nothing was known. HTTP 401/403 is `forbidden`; 404/501 is `unsupported`. A read that has not answered within 15 s has failed. A
  deployment known only through its priorities that has never said anything and fails to answer is `unreported` (no claim); once it has said
  something, a failure is `unavailable`.
* **Polling.** One loop: every 5 s while the page is visible (30 s for a hosted deployment's priorities source), every 30 s while it is hidden,
  and at once when it is shown again or focused. A tick never overtakes a read still in flight; a return to the page does not wait for one.
  Screens do not poll the list.
* **Screens that show a server projection** (Today, Attention, Summary and the health pill, the mission list, an approval's detail) use
  `useLiveRead` (`src/hooks/useLiveRead.ts`): read when the screen opens, again whenever what is known about what waits changes (`rev`), on a
  30 s timer while visible, and after a failed read at each of the store's readings until one succeeds. The newest read wins. A failed read
  keeps what was read before, says it may be out of date, and may not say "nothing".
* **After the person's own decision.** `store.decided(ref, card)` drops the card from what waits as soon as the app has confirmed the decision
  (and puts it under Recent), then reads again to confirm. A read that began before the decision cannot bring the card back. A refused decision
  changes nothing. Disconnecting an agent reads again at once.
* **Is this the installed app?** `GET /api/desktop` answers "no" only with 404, 501, a web page, or an answer without the feature list.
  Anything else is a question that failed: it is asked again every 5 s, and the desktop screens say it could not be asked.
* **Words.** `cannotTell(state)` gives the same sentence everywhere:

  | state | headline |
  |---|---|
  | `unavailable` | I cannot tell right now what is waiting for you |
  | `stale` | I cannot confirm right now what is waiting for you (and: this is what was waiting at HH:MM) |
  | `forbidden` | I cannot show what is waiting for you here |
  | `unsupported` | This deployment cannot tell what is waiting for you |

| screen | what it shows |
|---|---|
| menu badge (Today and Approvals) | the count, or `?` with the sentence above as its accessible name; nothing when `ok` and empty. It does not disappear when the app cannot be asked: not even when the app cannot say what it offers. The window title is `(?)` while unknown. On a narrow window the badge sits on the corner of the icon. |
| the "needs you" pill | the count; "N last known" or "Can't tell what needs you" while unknown (it does not disappear) |
| rows that stand for an approval | also say who asked (`asked by …`), which with the id is what tells two equal titles apart; each opens exactly that approval. A link to an approval that does not exist says so. |
| Approvals | the list from the store; approvals that can no longer be approved are listed apart ("Needs dismissal"). For a state that is not an answer: the sentence, "Try again", and no "nothing is waiting"; for `stale`, the list labelled last known. |
| an approval's detail | read again while open. A card that needs dismissal offers Reject only and says rejecting dismisses it. If the digest changes while open, the person is told and an earlier tick is taken back. |
| Attention | a group for `unavailable` rows, worded from the state; for `stale`, a banner with the time and each approval labelled last known; an approval row opens Approvals on that item (`#/approvals/<source>:<id>`), or Missions only where there is no Approvals screen |
| Summary | "Needs you N", or "Needs you ?" with the reason while unknown; an approval row opens Approvals on that item |
| Today | the same notice under the headline; the headline is the server's, except that it never says "nothing needs you" while the app cannot tell, while the feed could not be read again, or while the app's own list shows something waiting. An approval item (its `source_refs` hold `approval:<source>:<id>`, the card's `item_id`) has a button that opens it in Approvals. Deciding stays in Approvals. |
| dashboards | the notice above the dashboard; the dashboard and an open drill-down are read again when what waits changes; an approval record in a drill-down opens it in Approvals |
| notification toasts | headed "Last known, not confirmed" while what waits is unknown |

**A screen that cannot be loaded** says so in plain words (never the transport's or the parser's own message), says what that means ("so it is
not known whether anything needs you"), offers "Try again", and recovers by itself when the source returns.

## What a deployment must provide for the UI to work as above

For the installed app, nothing more than agentic-os `release/0.6.0` (the shared reader, `status`, `requires_dismissal`, the `unavailable`
Attention rows and the Today headline).

For a **hosted** deployment the UI is ready and the backend is not. Until it is, a hosted deployment answers nothing about what waits, the UI makes
no claim about it (no badge, no Approvals screen), and where the server says it cannot tell the UI shows that. The backend work, which is separate
from this repository:

1. **A pending reader for the hosted provider.** Today every provider without a reader answers `unsupported()` (`pending.py`). A hosted reader
   must answer the same five states for the signed-in person of the tenant, with the same rules: only `ok` may say "nothing"; a store or product
   that cannot be read is `unavailable` or `stale` (with `as_of`), kept per session and per authorization epoch; a caller that is not the person
   is `forbidden`.
2. **The hosted approval list and decision routes.** The UI offers Approvals only where `GET /api/desktop` says `approvals: true`, and reads
   `GET /api/approvals`, `GET /api/approvals/<source>/<id>` and `POST …/decision`. A hosted deployment needs these routes (or an equivalent the UI
   is pointed at) behind its own sign-in instead of the desktop gate's session, with the same card (digest, attestation, `decisions`,
   `requires_dismissal`, `dismissal_reason`).
3. **The hosted `/approvals` HTML pages** (`ApprovalPages`) must read through the same reader, so the page and the UI cannot disagree, and show
   the same states. They count and list on their own today.
4. **`pending` in `/priorities`** for every hosted provider that has priorities, and the `kind: "unavailable"` Attention row, the Today headline
   and the dashboards' "Waiting for a person" tile all taken from that reader. A provider that sends `/priorities` without `pending` is read as
   "says nothing".
5. **Optional, to simplify the UI:** a `state` field on the `unavailable` Attention row and a `pending` object on the Today feed, so a screen need
   not read the state from a second request; `requires_dismissal` on Today items (the UI looks the card up in the store today).

## When the app cannot trust an approval record

The installed app (agentic-os `approval_stores`, `PendingDecisions`, `GovernedWrites.decide`) checks its approval records while it runs. What the
UI does with what it says:

* **The app's own sentence is shown as written.** `status.cannot_tell` (it names the file at fault) appears under the notice on the Approvals
  list and detail, whatever the state: `stale`, `unavailable`, or an `ok` that does not say `authoritative: true` (read as `stale` when it lists
  cards, `unavailable` when it lists none: an answer the app does not vouch for is no answer).
* **A list that is not authoritative is marked out of date** ("Waiting for you (out of date, last known)", an "Out of date" mark on each card, a
  badge of "?") and nothing in it can be approved or rejected. The app may still answer the card itself with `decisions`; the detail does not
  offer them, nor "you can only dismiss this", nor the card's blocking note while the list is not authoritative. It says "Not confirmed" and why.
  The buttons return by themselves when the app vouches for the list again.
* **A refused decision** (`{error: "refused", detail}`, whatever the status, usually 503) shows the app's sentence as written, under "Not done."
  The item stays open and listed, and nothing is counted as decided.
* **Any other failure of a decision** (a bare 500, no answer, an answer that cannot be read) says "The decision was not confirmed. I cannot tell
  whether it was made", never that it is done and never that it is not done. The card and the list are read again, and what the app then says
  about it is what is shown.

## Sidekick answers that carry the app's own statement (agentic-os #989: a model only picks lines)

A reply of the installed app no longer contains a word a model wrote. What the UI does with its parts:

* **The quotation is the answer, so it is drawn open.** When the reply says `extractive`, each passage is in an open quotation block, labelled as the app's quotation
  of the person's files, and as picked by a model and not verified when `model_selected`. A passage of which only some lines were picked says "Lines picked from this
  passage". The passage is drawn once, in the block, and nowhere else. A reply that does not say `extractive` keeps its folded passage. The built-in help has its own kind
  ("Built-in help"). The Settings > Sidekick chat draws the same.
* **The app's own sentence says when it was read.** `reply.app_state` is kept with the message and a note under it says when the app read what it says, in the clock
  of the sentence (UTC). The note says "out of date: ask again" when a read of what waits made AFTER the reply was composed gives another state or count (a read older
  than the reply only means the shared poll is behind). The reply's text is never edited.
* **Agent-written titles are labelled** "requested as" in the Approvals list and on the card, and wrap instead of drawing a second line that looks like a status.

## Saved notes and reminders (agentic-os #995)

`feed.captures.state` is `ok`, `unsupported` (nothing is said) or `unavailable`. While the notes cannot be read or saved, Today shows one line that cannot be dismissed,
"Reminder status unavailable — saved notes could not be read.", above the list, and its headline never says that nothing needs the person: with nothing else waiting it
says "I cannot tell right now whether a reminder is due."; with something waiting it counts that, as the app does. A capture route answered `503 capture_unavailable`
shows the app's own sentence inline, keeps what is on screen, and keeps the words the person typed in the box so they can retry; a note that could not be saved is never
shown as saved ("Not saved. …"). The line stays until a save, a link or an archive works (the app may answer a list from memory, which says nothing about the file), and
while only the feed says the notes cannot be read, Today asks again every 5 seconds. A due reminder saved before a restart is in the first Today after it.

`captures.state` can also be `loading`: another request is still reading the notes. Today then shows the app's own sentence ("Reminder status loading — saved notes are being read.") as
a line that cannot be dismissed, its headline is never an all-clear ("I cannot tell yet whether a reminder is due." when nothing else waits), and it asks again every 2 s, for at
most 30 s, until the state is `ok` (no reload). After the limit it says what an unreadable store says and goes on asking every 5 s.

## Checks

* `npm test`: `src/data/pending.test.ts` (the store and the words, each state), `src/hooks/useLiveRead.test.tsx`, `src/Pending.test.tsx`
  (the behaviours through the real `App`, a fixture per state, axe), `src/ApprovalRecords.test.tsx` (the five cases above), `src/SidekickReplyState.test.tsx`, `src/components/SidekickQuotations.test.tsx` and `src/views/TodayCaptureStore.test.tsx` (the three above), `src/OpenScreens.test.tsx` (every screen mounted once and left open
  while what waits changes; every screen opened while the source fails), `src/styles.pending.test.ts`.
* The real-browser run against a real sidecar is agentic-os `packaging/acceptance/open_screens_ui.mjs`. It serves a UI build to a packaged
  sidecar with `AA_UI_DIR`, so a change can be checked before it is released and pinned.
* agentic-os `packaging/acceptance/approval_records_ui.mjs` runs the same cases in a real browser against a real sidecar whose approval records are
  really damaged while the pages are open (a deleted ledger, a flipped byte in it, a request record that is no database), so the sentences and
  statuses are the app's, not a fixture's.
* agentic-os `packaging/acceptance/capture_ui.mjs` runs the saved-notes cases in a real browser against a real sidecar (a due reminder in the first Today after a restart, a note
  that cannot be saved, the line, the retry), with the file of a throwaway profile really damaged and put back.
