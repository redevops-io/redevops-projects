# What waits for the person: the UI contract

This is how the UI reads and shows "what is waiting for me to decide". The app's approval reader answers one question for every screen, and
the UI keeps one copy of the answer, so the menu badge, Approvals, Today, Attention and the dashboards cannot disagree and none of them can
turn "I could not read it" into "nothing".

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

## What the UI does with it

One store (`src/data/pending.ts`, `PendingStore`), one polling loop, read by every screen through `usePending()` (`src/hooks/usePending.tsx`).

* **Reading.** `fromListing` (the installed app) and `fromProjection` (a deployment's `pending` object) both end in `readingFrom`, so a state
  means the same wherever it came from. A list is read only out of `ok` (and, labelled as last known, out of `stale`). A count is a number only
  for `ok`; `badgeOf` is `?` for every other state, never `0` and never the last known number.
* **A failed read is an answer too.** The app not answering keeps the last list as `stale` (reason "the app did not answer", with the time of
  that read), or is `unavailable` when nothing was known. HTTP 401/403 is `forbidden`; 404/501 is `unsupported`. A deployment known only through
  its priorities that fails to answer is `unreported`: no claim either way.
* **Polling.** One loop, every 8 s while the page is visible (30 s for the priorities source), none while it is hidden, an immediate read when
  the page is shown again or focused. Screens do not poll the list. Approvals reads once when it opens (for Recent).
* **After the person's own decision.** `store.decided(ref, card)` drops the card from what waits as soon as the app has confirmed the decision
  (and puts it under Recent), then reads again to confirm. A read that began before the decision cannot bring the card back. A refused decision
  changes nothing. Today, Attention and the dashboards re-read their own projections whenever what is known changes (`rev`).
* **Words.** `cannotTell(state)` gives the same sentence everywhere:

  | state | headline |
  |---|---|
  | `unavailable` | I cannot tell right now what is waiting for you |
  | `stale` | I cannot confirm right now what is waiting for you (and: this is what was waiting at HH:MM) |
  | `forbidden` | I cannot show what is waiting for you here |
  | `unsupported` | This deployment cannot tell what is waiting for you |

| screen | what it shows |
|---|---|
| menu badge | the count, or `?` with the sentence above as its accessible name; nothing when `ok` and empty. On a narrow window the badge sits on the corner of the icon. |
| Approvals | a header "N to decide · M need dismissal"; two groups (to decide, needs dismissal); for a state that is not an answer, the sentence and no "nothing is waiting"; for `stale`, the list labelled last known. The detail shows "Needs dismissal" and its reason, and offers Dismiss only. |
| Attention | a group for `unavailable` rows, worded from the state; for `stale`, a banner with the time and each approval labelled last known; an approval row opens Approvals on that item (`#/approvals/<source>:<id>`), or Missions only where there is no Approvals screen |
| Today | the same notice under the headline; the headline is the server's, except that it never says "nothing needs you" while the app's own reading is that it cannot tell; an approval row (its `source_refs` hold `approval:<source>/<id>`) shows the proposal and the same Approve / Reject (or Dismiss only) component as Approvals, with the same confirmation |
| dashboards | the notice above the dashboard, and the dashboard is read again when what waits changes; its "Waiting for a person" figure is the server's, and it says "not known" when it cannot tell |

The decision component is `src/components/ApprovalActions.tsx`. It sends `{decision, digest, attested}` exactly as Approvals always did, and
filters `decisions` to `reject` for a card with `requires_dismissal` whatever the app sent.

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

## Checks

* `npm test`: `src/data/pending.test.ts` (the store and the words, each state), `src/Pending.test.tsx` (the six behaviours through the real
  `App`, fixtures for each state, axe), `src/styles.pending.test.ts`.
* `e2e/pending-decisions.mjs` (real browser, real sidecar, the UI built with `VITE_PROJECTS_API=/ npm run build -- --base=/`): see its header. It
  makes the store unreadable with `e2e/support/sidecar_breakable.py`, checks 400 px layout and axe (with colour contrast) on every screen, and
  simulates a hosted deployment by answering the two routes it would answer.
