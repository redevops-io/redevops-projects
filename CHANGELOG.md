# Changelog

Release notes of the Projects UI, from 0.5.19 on. Each release is a version-bump commit on `main`; from 0.5.14 on, its tag is signed by the release
owner.

## 0.5.27

A saved key whose file is gone is called missing even while the credential store is closed: its key line says "Key: missing. It can be typed again under API key once the app's credential store is open, then Authorize this address again.", because the API key field is shown only while the store is open. It no longer says the key is saved and will be used once the store opens. 0.5.26 was not tagged or released; this release contains its changes and those of 0.5.22 to 0.5.25.

## 0.5.26

The key line of a saved key that cannot be read now promises that the key is used once the credential store opens only when nothing else stops the row from answering. On a row whose address must be confirmed again, or whose key may not be sent to its plain-http address, it says only "Key: saved, but it cannot be read now. It is not removed." 0.5.25 was not tagged or released; this release contains its changes and those of 0.5.22, 0.5.23 and 0.5.24.

## 0.5.25

The key line of a saved key that cannot be read now says "It is not removed: once the app's credential store opens again, it is used without being entered again." It no longer claims that nothing needs to be entered again, which is not true when the app's item in the computer's secret store was removed or replaced. 0.5.24 was not tagged or released; this release contains its changes and those of 0.5.22 and 0.5.23.

## 0.5.24

Wording that does not contradict a kept key: while the credential store is closed, Settings › Models says "New keys cannot be saved right now." (not that keys cannot be kept), and Save anyway after removing a key says "The address was kept although its test did not pass". 0.5.23 was not tagged or released; this release contains its changes and those of 0.5.22.

## 0.5.23

The model status follows the credential store: when the store opens again (after an unlock), Settings › Models, Your context, Summary and the Set up card update without a reload, and the selected model answers with its kept key; nothing is entered again. Summary shows one pill per problem: "Selected · cannot answer now" for a key that cannot be read now, "Selected · key missing" for a missing key, and "Selected · needs your confirmation" for an address that needs confirming again. The Set up card says when a model needs your confirmation. 0.5.22 was not tagged or released; this release contains its changes.

## 0.5.22

Model status separates the selected model from one that can answer. Settings › Models, Your context, Summary and the Set up card on Today say "Selected" and, when the selected model cannot answer, why: its key cannot be read now (the credential store is not open; the key is kept), its key is missing, or its address needs confirming again. "In use" is no longer shown. Setup step 1 is done only when the selected model can answer. Confirm again keeps a saved key; removing it is the explicit box.

## 0.5.21

Resume QA and Sentinel investigations after a browser session ends. Selected records reopen on matching source revisions. Native evidence opens on selection.

## 0.5.20

Sidekick opens QA and Sentinel reviews in place. Returning to a step restores its selection on the same source revision and shows available review history.

## 0.5.19

Replaces 0.5.18, which was never tagged: 0.5.19 is the release that carries owner decision D6 complete. Showing the figures let through
beside a withheld one needs the agentic-os change that sends the response envelope cut down to them (agentic-os #1274); against a server
without it, those figures say "What was not read does not withhold …" and show no value.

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
  - Where something was not read, figures are named with their contract (in the server's words), so two figures of the same name read apart.
  - Fails closed: a figure the coverage does not name is withheld; a coverage record the screen cannot read, or an envelope that still carries
    a withheld figure, withholds every figure. When every figure is withheld, the earlier wording stays.
- **Models: an environment-configured address** (#95, W-4). Settings > Models shows an address set by an environment variable as the app
  says, and Authorize moves its key into the store; choosing another address or confirming one again moves no key.
