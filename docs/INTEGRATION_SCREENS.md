# Integration screens

What Sidekick may do on its own, what was sent and done, and the connections to other services. Offered only in the installed app and only where `/api/desktop` says `integrations: true`; every part is also gated by the app's descriptors (`features`), so a part the installation lacks says so instead of showing sample data.

The screens are generic: they render the app's descriptors (capabilities, providers, channels, roles), form schemas (`aos.ui-schema/v1`) and vocabularies. The contract is `docs/integrations/UI_CONTRACTS.md` in the agentic-os repository (`aos.integration-ui/v1`); nothing here names a workflow, a provider or a setting.

| Screen | Where | Source |
|---|---|---|
| What Sidekick may do on its own | Approvals, "Allowed on its own" | `src/views/integrations/Permissions.tsx` |
| What was sent and done, and what happened to each one | Activity, "Sent and done" | `src/views/integrations/Receipts.tsx` |
| Connections to other services | Connections, "Other services" | `src/views/integrations/Services.tsx` |
| The approval card for a message to a person | Approvals, a card with a typed form | `src/components/TypedCommsCard.tsx` |
| Settings with several parts (criteria, hours, hand-offs) | Your context, "Add or edit" | `src/views/ContextStructured.tsx` |
| The form renderer | all of the above | `src/components/SchemaForm.tsx`, `src/data/uiSchema.ts` |

## Tests

`npm test` runs everything. `src/Integrations.test.tsx` drives the screens against `src/testing/integrationsFixture.ts`, a stand-in for the app's routes built from `src/testing/scenario.json`, which is the recorded answer of the app's own generic routes after a short run against its simulators. It is test infrastructure and is not imported by the application. Every screen is checked with axe (`src/testing/axe.ts`) in each state; colour contrast and the 400 px layout are checked in a browser run, not in jsdom.

Each change a person makes sends an `Idempotency-Key` (one per dialog opened); a failed attempt keeps its key for the retry and a successful one starts a new key.
