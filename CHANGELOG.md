# Changelog

Release notes of the Projects UI. Each release is a version-bump commit on `main`; its tag is signed by the release owner.

## 0.5.19

Replaces 0.5.18, which was never tagged: 0.5.19 is the release that carries owner decision D6 complete, together with the agentic-os
change that sends the response envelope cut down to the figures it lets through (agentic-os #1274).

Since 0.5.17:

- **What could not be read (owner decision D6)** (#96, #98). Sidekick draws the reply's `coverage` record wherever contract figures are
  shown.
  - A figure that something the app could not read may bear on is withheld. Its card gives its name and the server's reason ("not shown
    because … could not be read, and what was not read could contain a later amendment or a superseding agreement of this contract"), and
    no value, candidate, history or review.
  - The answer says which folders were searched in full, which folder was not searched and which part was not read, with the access fix.
  - A figure let through although something was not read is shown with its value, from the envelope cut down to the kept figures, with
    "… is shown although …: <why that part cannot bear on it>" (#98). A kept figure without a current value says "What was not read does
    not withhold …".
  - Figures are named with their contract when two contracts have a figure of the same name.
  - Fails closed: a coverage record the screen cannot read, a figure the coverage does not name, or an envelope that still carries a withheld
    figure withholds every figure. When every figure is withheld, the earlier wording stays.
- **Models: an environment-configured address** (#95, W-4). Settings > Models shows an address set by an environment variable as the app
  says, and Authorize moves its key into the store; choosing another address or confirming one again moves no key.
