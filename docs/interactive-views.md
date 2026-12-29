# Interactive workflow views

Build Projects with the HTTP client enabled using `VITE_PROJECTS_API=/ npm run build` for a same-origin deployment. Configure the existing Products registry and Projects credentials in Agentic OS. Ask Sidekick to show a specific Edge Sentinel case or QA run by ID. The resulting review opens on the same page. Use **Open in source console** to continue through that product's normal sign-in, approvals and controls. A step question goes back to the originating Sidekick panel or tab. It can explain available evidence and gaps. It cannot approve, start a run or remediate.

The latest opened view in each project and surface is remembered in session storage using only opaque references and a kind. The URL identifies a step. On reload Projects re-reads the source and server scope before displaying anything. This resumes the review, without persisting a chat transcript, question text or selected row. Projects keeps origin bookmarks in its writes directory when available, otherwise in memory. Access and the current product are checked again. Expired, unavailable and revised evidence requires a fresh read. There is no new conversation service.

## Contract

The native module in `src/components/interactive` implements `aos.interactive-view/v1`. A product reply can add `interactive_view` with a view ID, thread ID, kind and optional step ID. An older server can omit this field. The HTTP client resolves it through `GET /api/products/interactive/{view_id}` with project and thread parameters.

* Each projection supplies the schema, opaque view ID, origin, source revision, title, status, availability, ordered steps and named bindings. A step has a stable ID, label, typed blocks, input definitions and supported intent IDs.
* Blocks reference arrays of source records. The renderer accepts status, source coverage, timeline, assertions, changes, evidence and receipt blocks. Values become text nodes. Only the host implements operations. A filter never posts.
* The explicit ask uses the existing Sidekick POST, with `ctx.interactive` carrying the event ID, thread, view, step, revision and optional binding and row index. The server re-reads, checks revision and resolves that index within the step. No record values, labels or credentials are accepted as proof. A source change invalidates the question. The answer carries the original step reference.
* The connected projections show the current page of events. Continue in the local console for detailed evidence, additional pages, comparison and all mutations. Local QA and Sentinel work independently of Projects. They show Sidekick as unavailable without an originating conversation.

## Packaging and checks

The standalone consoles vendor the shared CSS and JS at build time. Their tested v1 snapshot has JS SHA-256 `69793252b6b4023695caf3183ef24c02037339bb00b8a6d96ad04374f5ff8ebb` and CSS `1cbb34f4f1512bcac7feb4f90cd138765c7678c60129cf94dca0f438871e7c5d`. Projects extends that snapshot with return-to-step, unmount cleanup, declared ask intent and own-property checks. To update, copy workflow.js and workflow.css together to each product's UI directory, rebuild, and rerun all three browser journeys.

Run `npm test` and the production build. In the matching Agentic OS checkout set `PROJECTS_CHECKOUT` to this checkout and `PYTHONPATH=.:apps`. Run `scripts/check_projects_sentinel_views.py` using a Python environment with Playwright and Chromium. It starts disposable loopback services with separate credentials and synthetic Sentinel fixture records. It checks selected evidence, typed ask, return, refresh, native navigation to the same record, viewport overflow and pane-scoped axe violations. This drill gives no live efficacy or production deployment evidence.
