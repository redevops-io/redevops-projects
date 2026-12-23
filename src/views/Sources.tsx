import { useCallback, useEffect, useState } from "react";
import { usePending } from "../hooks/usePending";
import { useLiveRead } from "../hooks/useLiveRead";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import type { Section } from "../components/Rail";
import { Pill } from "../components/Pill";
import type { ContextSource, Health, SourceHealthState, SourceProposal } from "../data/types";
import { deployment } from "../data/deployment";
import type { AllowedFolders, DesktopApi } from "../data/desktop";
import { appIdentity } from "../data/appIdentity";
import { examplePath } from "../data/examplePath";


type Tab = "connected" | "add" | "indexes" | "permissions" | "health";

const TABS: { id: Tab; label: string }[] = [
  { id: "connected", label: "Connected" },
  { id: "add", label: "Add source" },
  { id: "indexes", label: "Indexes" },
  { id: "permissions", label: "Permissions" },
  { id: "health", label: "Health" },
];

// Map a source's health state → a Pill tone + friendly mark. Sources use their own health
// vocabulary (doc §18), distinct from Mission/App states.
const HEALTH: Record<SourceHealthState, { tone: Health; mark: string; label: string }> = {
  healthy: { tone: "ok", mark: "●", label: "Healthy" },
  stale: { tone: "warn", mark: "⚠", label: "Stale" },
  degraded: { tone: "warn", mark: "⚠", label: "Degraded" },
  error: { tone: "bad", mark: "✕", label: "Error" },
};

// Business-language name for a source kind.
const KIND_LABEL: Record<ContextSource["kind"], string> = {
  files: "Local files",
  cloud_files: "Cloud drive",
  database: "Database",
  app_evidence: "Business app",
  website: "Website / API",
};

// Render the per-kind stats compactly (files: discovered/indexed/skipped, or schemas/tables,
// or a bare file count) without the frontend knowing more than the projection.
function statLine(s: ContextSource): string {
  const st = s.stats;
  if ("discovered" in st || "skipped" in st) {
    return `${st.discovered ?? 0} discovered · ${st.indexed ?? 0} indexed · ${st.skipped ?? 0} skipped`;
  }
  if ("schemas" in st || "tables" in st) {
    return `${st.schemas ?? 0} schemas · ${st.tables ?? 0} tables`;
  }
  if ("files" in st) {
    return `${st.files ?? 0} files${st.indexed != null ? ` · ${st.indexed} indexed` : ""}`;
  }
  return "No statistics yet";
}

const CONTENT_TYPES: { id: string; label: string; def: boolean }[] = [
  { id: "pdf", label: "PDF", def: true },
  { id: "docx", label: "DOCX", def: true },
  { id: "markdown", label: "Markdown", def: true },
  { id: "text", label: "Text", def: true },
  { id: "csv", label: "CSV", def: true },
  { id: "images", label: "Images", def: false },
  { id: "audio_video", label: "Audio / video", def: false },
];

// What a scan reports for a folder: how many files were read and how many were left out, and why. The reasons come as
// counts by reason, a list, or one sentence, depending on the app; all are shown as words.
function skippedReasons(v: unknown): string[] {
  if (v === null || v === undefined || v === "" || v === 0) return [];
  if (Array.isArray(v)) return v.flatMap(skippedReasons);
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, n]) => `${k.replace(/_/g, " ")}${typeof n === "number" || typeof n === "string" ? `: ${n}` : ""}`);
  return [String(v).replace(/_/g, " ")];
}
function scanWords(s: ContextSource): { line: string; reasons: string[] } {
  const st = s.stats as Record<string, unknown>;
  return { line: `${st.indexed ?? 0} indexed · ${st.skipped ?? 0} skipped`, reasons: skippedReasons(st.index_skipped) };
}

const ADD_CHOICES = ["Local files", "Cloud drive", "Database", "Business app", "Website / API", "Ask Sidekick"] as const;
type AddChoice = (typeof ADD_CHOICES)[number];

function ConnectedCard({ s, onPermissions }: { s: ContextSource; onPermissions: () => void }) {
  const h = HEALTH[s.health.state];
  return (
    <div className="appcard">
      <div className="top">
        <div className="ico">{h.mark}</div>
        <div className="grow"><div className="nm">{s.name}</div></div>
        <Pill tone={h.tone}>{h.label}</Pill>
      </div>
      <div className="uf">
        {KIND_LABEL[s.kind]}{s.provider ? ` · ${s.provider}` : ""} · {s.location} · Read only
      </div>
      <div className="verified">{statLine(s)}</div>
      <div className="act">
        <button className="btn sm" onClick={() => { /* view evidence — stub */ }}>View evidence</button>
        <button className="btn sm" onClick={() => { /* rescan — stub */ }}>Rescan</button>
        <button className="btn sm" onClick={onPermissions}>Permissions</button>
      </div>
    </div>
  );
}

function chip(text: string, kind: "allow" | "deny") {
  const style =
    kind === "deny"
      ? { background: "var(--bad-wash, rgba(220,38,38,.12))", color: "var(--bad, #b91c1c)" }
      : undefined;
  // reuse the .scope chip look; DENY chips get a minimal inline red wash.
  return <span className="scope" key={kind + text} style={style}>{kind === "deny" ? "DENY " : ""}{text}</span>;
}

// The Add-source entry screen (doc §7). Local files must actually call confirmSources.
function AddSource({ client, go, onConnected, desktop }: {
  client: DataClient; go: (s: Section) => void; onConnected: (s: ContextSource) => void; desktop?: DesktopApi | null;
}) {
  const [choice, setChoice] = useState<AddChoice | null>(null);
  // empty: a pre-filled example would be connected (or refused) as if the person had written it
  const [path, setPath] = useState("");
  // the folders this app may read, when the app says (the Mac App Store build reads only folders the person allowed)
  const [folders, setFolders] = useState<AllowedFolders | null>(null);
  useEffect(() => {
    if (choice !== "Local files" || !desktop?.folders) return;
    let live = true;
    desktop.folders().then((f) => { if (live) setFolders(f); }, () => { if (live) setFolders(null); });
    return () => { live = false; };
  }, [choice, desktop]);
  const [types, setTypes] = useState<Record<string, boolean>>(
    Object.fromEntries(CONTENT_TYPES.map((c) => [c.id, c.def])),
  );
  const [access, setAccess] = useState<"read_only" | "allow_generated">("read_only");
  const [indexing, setIndexing] = useState<"automatic" | "on_demand">("automatic");
  const [scanned, setScanned] = useState<ContextSource | null>(null);
  const [dbHost, setDbHost] = useState("localhost");
  const [dbName, setDbName] = useState("customer_ops");
  const [dbSchemas, setDbSchemas] = useState("public, support");
  const [dbSecured, setDbSecured] = useState(false);
  const [driveFolder, setDriveFolder] = useState("Refund Policies");
  const [driveAuthed, setDriveAuthed] = useState(false);
  // what the person must be told: a failure of any kind (never silent), or what Sidekick asks and assumes before it connects
  const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ questions: string[]; assumptions: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const said = (e: unknown) => (e as Error)?.message || "That did not work, and nothing was connected.";

  async function connectSpec(spec: SourceProposal["sources"][number]) {
    setProblem(null); setAsked(null); setBusy(true);
    try {
      const [created] = await client.confirmSources(deployment.projectId, [spec], "you");
      if (created) { setScanned(created); onConnected(created); }
    } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  }

  // A folder is connected only after it has been proposed: the app refuses one nobody proposed. The proposal is read from the
  // same sentence Sidekick reads, with the path in double quotes so that spaces in it stay part of it.
  async function connectAndScan() {
    setProblem(null); setAsked(null); setScanned(null);
    const where = path.trim();
    if (!where) { setProblem("Write the path of the folder first."); return; }
    if (/["\r\n]/.test(where)) { setProblem("A double quote or a line break in the folder's name cannot be read back safely. Rename the folder, or ask Sidekick."); return; }
    setBusy(true);
    try {
      const proposal = await client.proposeSource(deployment.projectId, `use the files in "${where}" as context`);
      setAsked({ questions: proposal.questions ?? [], assumptions: proposal.assumptions ?? [] });
      if (proposal.questions?.length) return;                       // Sidekick needs an answer first; nothing is connected
      if (!proposal.sources?.length) { setProblem("Sidekick could not read that as a folder of files, so nothing was connected."); return; }
      const allowed = CONTENT_TYPES.filter((c) => types[c.id]).map((c) => c.id);
      // exactly what was proposed, with the choices made on this form
      const specs = proposal.sources.map((s) => s.kind === "files" ? { ...s, access_mode: access, allowed_content_types: allowed, indexing_policy: indexing } : s);
      const created = await client.confirmSources(deployment.projectId, specs, "you");
      if (!created.length) { setProblem("The app did not report the folder as connected. Nothing was added."); return; }
      setScanned(created[0]);
      created.forEach(onConnected);
    } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  }

  return (
    <div className="card">
      <div className="hd"><span className="eyebrow">Add a source of evidence</span></div>
      <div className="bd">
        <div className="row" style={{ flexWrap: "wrap", border: 0, padding: "4px 0" }}>
          {ADD_CHOICES.map((c) => (
            <button
              key={c}
              className={`btn${choice === c ? " pri" : ""}`}
              aria-pressed={choice === c}
              onClick={() => {
                setScanned(null); setProblem(null); setAsked(null);
                if (c === "Ask Sidekick") { go("sidekick"); return; }
                setChoice(c);
              }}
            >
              {c}
            </button>
          ))}
        </div>

        {problem ? <p role="alert" className="ctx-err" style={{ marginTop: 10 }}>{problem}</p> : null}

        {choice === "Local files" ? (
          <div className="setup" style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 8 }}>
            {folders?.store ? (
              <div className="s" data-testid="allowed-folders" style={{ marginBottom: 8 }}>
                {folders.granted.length > 0 ? (
                  <>
                    <div>{folders.app.name} may read these folders, and folders inside them:</div>
                    <ul style={{ margin: "6px 0", paddingLeft: 18 }}>
                      {folders.granted.map((g) => (
                        <li key={g}>
                          <code>{g}</code>{" "}
                          <button className="btn sm" onClick={() => setPath(g)} aria-label={`Use ${g}`}>Use this folder</button>
                        </li>
                      ))}
                    </ul>
                    <div>To read another folder, allow it first. {folders.how}</div>
                  </>
                ) : (
                  <div role="status">{folders.app.name} has not been allowed to read any folder yet. {folders.how}</div>
                )}
              </div>
            ) : null}
            <div className="field">
              <input aria-label="Folder path" type="text" value={path} placeholder={`The folder's full path, for example ${examplePath()}`} onChange={(e) => setPath(e.target.value)} />
            </div>

            <div className="eyebrow" style={{ marginTop: 8 }}>Content types</div>
            <div className="scopes">
              {CONTENT_TYPES.map((c) => (
                <label key={c.id} className="scope" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    aria-label={c.label}
                    checked={!!types[c.id]}
                    onChange={(e) => setTypes((p) => ({ ...p, [c.id]: e.target.checked }))}
                  />
                  {c.label}
                </label>
              ))}
            </div>

            <div className="eyebrow" style={{ marginTop: 8 }}>Access</div>
            <div className="scopes">
              <label className="scope" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                <input type="radio" name="access" aria-label="Read only" checked={access === "read_only"} onChange={() => setAccess("read_only")} />
                Read only
              </label>
              <label className="scope" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                <input type="radio" name="access" aria-label="Allow generated" checked={access === "allow_generated"} onChange={() => setAccess("allow_generated")} />
                Allow generated
              </label>
            </div>

            <div className="eyebrow" style={{ marginTop: 8 }}>Indexing</div>
            <div className="scopes">
              <label className="scope" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                <input type="radio" name="indexing" aria-label="Automatic" checked={indexing === "automatic"} onChange={() => setIndexing("automatic")} />
                Automatic
              </label>
              <label className="scope" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                <input type="radio" name="indexing" aria-label="On demand" checked={indexing === "on_demand"} onChange={() => setIndexing("on_demand")} />
                On demand
              </label>
            </div>

            <div className="lock" style={{ marginTop: 10 }}>🔒 Files here are only read, as background for answers. Connecting a folder does not let any app change it or act on it.</div>
            <div className="act" style={{ padding: "12px 0 0" }}>
              <button className="btn pri sm" disabled={busy} onClick={() => void connectAndScan()}>Connect &amp; scan</button>
            </div>

            {asked && (asked.questions.length > 0 || asked.assumptions.length > 0) ? (
              <div className="s" style={{ marginTop: 10 }} role="status">
                {asked.assumptions.length > 0 ? <div>Assuming: {asked.assumptions.join("; ")}.</div> : null}
                {asked.questions.length > 0 ? <div>Sidekick needs to ask first: {asked.questions.join(" ")} Nothing was connected; answer in Sidekick, then add it again.</div> : null}
              </div>
            ) : null}

            {scanned && scanned.kind === "files" ? (
              <div className="s" style={{ marginTop: 10 }} role="status">
                Added {scanned.name || scanned.location}: {scanWords(scanned).line}.
                {scanWords(scanned).reasons.length > 0 ? <> Left out: {scanWords(scanned).reasons.join("; ")}.</> : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {choice === "Database" ? (
          <div className="setup" style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 8 }}>
            <div className="field"><input aria-label="Database type" type="text" value="PostgreSQL" readOnly /></div>
            <div className="field"><input aria-label="Host" type="text" value={dbHost} onChange={(e) => setDbHost(e.target.value)} /></div>
            <div className="field"><input aria-label="Database" type="text" value={dbName} onChange={(e) => setDbName(e.target.value)} /></div>
            <div className="eyebrow" style={{ marginTop: 8 }}>Allowed schemas (read-only)</div>
            <div className="field"><input aria-label="Allowed schemas" type="text" value={dbSchemas} onChange={(e) => setDbSchemas(e.target.value)} /></div>
            <div className="lock" style={{ marginTop: 10 }}>
              🔒 {dbSecured ? "Credential stored in the broker — never shown to the model." : "Connect securely — the credential goes to the broker, resolved at use."}
            </div>
            <div className="act" style={{ padding: "12px 0 0", gap: 8 }}>
              {!dbSecured
                ? <button className="btn sm" onClick={() => setDbSecured(true)}>Connect securely</button>
                : <button className="btn pri sm" onClick={() => connectSpec({
                    kind: "database", provider: "postgres", location: `${dbHost}/${dbName}`,
                    access_mode: "read_only", allowed_content_types: [],
                    allowed_schemas: dbSchemas.split(",").map((s) => s.trim()).filter(Boolean),
                    indexing_policy: "on_demand", name: dbName,
                  })}>Verify &amp; discover schema</button>}
            </div>
            {scanned && scanned.kind === "database" ? (
              <div className="s" style={{ marginTop: 10 }}>
                {scanned.health.state === "healthy"
                  ? `Connected read-only: ${statLine(scanned)}.`
                  : `${scanned.health.state}: ${scanned.health.detail}`}
              </div>
            ) : null}
          </div>
        ) : null}

        {choice === "Cloud drive" ? (
          <div className="setup" style={{ borderTop: "1px solid var(--line)", paddingTop: 12, marginTop: 8 }}>
            <div className="s">Google Drive uses provider-native OAuth — no token pasting.</div>
            <div className="act" style={{ padding: "10px 0", gap: 8 }}>
              {!driveAuthed
                ? <button className="btn sm" onClick={() => setDriveAuthed(true)}>Connect Google Drive</button>
                : <Pill tone="ok">Authorized</Pill>}
            </div>
            {driveAuthed ? (
              <>
                <div className="eyebrow">Folder</div>
                <div className="field"><input aria-label="Drive folder" type="text" value={driveFolder} onChange={(e) => setDriveFolder(e.target.value)} /></div>
                <div className="act" style={{ padding: "12px 0 0" }}>
                  <button className="btn pri sm" onClick={() => connectSpec({
                    kind: "cloud_files", provider: "google_drive", location: driveFolder,
                    access_mode: "read_only", allowed_content_types: [], allowed_schemas: [],
                    indexing_policy: "automatic", name: driveFolder,
                  })}>Connect &amp; index</button>
                </div>
                {scanned && scanned.kind === "cloud_files" ? (
                  <div className="s" style={{ marginTop: 10 }}>
                    {scanned.health.state === "healthy" ? `Indexed: ${statLine(scanned)}.` : `${scanned.health.state}: ${scanned.health.detail}`}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {choice && !["Local files", "Database", "Cloud drive"].includes(choice) ? (
          <div className="placeholder" style={{ marginTop: 10 }}>
            {choice} — ask Sidekick to propose this connection ("use my … as context").
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Sources({ client, go, desktop }: { client: DataClient; go: (s: Section) => void; desktop?: DesktopApi | null }) {
  const { pending: tick } = usePending();
  const readIt = useCallback(() => client.getSources(deployment.projectId), [client]);
  const { data: sources, error: loadError, failed: loadFailed, reload: reloadIt, set: setIt } = useLiveRead<ContextSource[]>(readIt, tick);
  const setSources = (next: ContextSource[] | null | ((before: ContextSource[] | null) => ContextSource[] | null)) => { const v = typeof next === "function" ? next(sources) : next; if (v) setIt(v); };
  const [tab, setTab] = useState<Tab>("connected");

  if (!sources) {
    return <section className="content">{loadFailed ? <CouldNotLoad what="the sources" meaning="so it is not known what is connected" error={loadError} onRetry={() => void reloadIt()} /> : <div className="placeholder" role="status">Loading…</div>}</section>;
  }

  return (
    <section className="content">
      <div>
        <div className="eyebrow">What {appIdentity.name} may read for context</div>
        <h1 className="h">Sources</h1>
      </div>

      <div className="tabsrow" role="tablist">
        {TABS.map((t) => (
          <button role="tab" key={t.id} aria-selected={t.id === tab} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {tab === "connected" ? (
        <div className="apps">
          {sources.length === 0
            ? <div className="placeholder" style={{ gridColumn: "1 / -1" }}>Nothing is connected yet. Open the Add source tab to connect one.</div>
            : sources.map((s) => (
              <ConnectedCard key={s.source_id} s={s} onPermissions={() => setTab("permissions")} />
            ))}
        </div>
      ) : null}

      {tab === "add" ? (
        <AddSource client={client} go={go} desktop={desktop} onConnected={(s) => setSources((prev) => [...(prev ?? []), s])} />
      ) : null}

      {tab === "indexes" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Indexes</span>
            <span className="eyebrow" style={{ marginLeft: "auto" }}>{sources.length}</span></div>
          <div className="bd">
            {sources.map((s) => (
              <div className="row" key={s.source_id}>
                <div className="grow"><div className="t">{s.name}</div>
                  <div className="s">{statLine(s)}</div></div>
                <div className="colw tnum">{s.stats.indexed != null ? `${s.stats.indexed} indexed` : "—"}</div>
                <div className="colw">{s.indexing_policy === "automatic" ? "Automatic" : "On demand"}</div>
                <div className="colw">{s.health.last_observed_at}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "permissions" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">What may be read</span></div>
          <div className="bd">
            <div className="s" style={{ marginBottom: 6 }}>
              Allowing a source to be read for context is separate from allowing an app to act: reading a folder never lets an app change it.
            </div>
            {sources.map((s) => (
              <div className="row" key={s.source_id}>
                <div className="grow">
                  <div className="t">{s.name}</div>
                  <div className="scopes" style={{ marginTop: 6 }}>
                    {s.allowed_content_types.map((c) => chip(c, "allow"))}
                    {s.allowed_schemas.map((c) => chip(c, "allow"))}
                    {s.allowed_tables.map((c) => chip(c, "allow"))}
                    {s.denied.map((c) => chip(c, "deny"))}
                    {s.allowed_content_types.length + s.allowed_schemas.length + s.allowed_tables.length + s.denied.length === 0
                      ? <span className="s">No explicit grants</span> : null}
                  </div>
                </div>
                <div className="colw">{s.access_mode === "read_only" ? "Read only" : "Allow generated"}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "health" ? (
        <div className="card">
          <div className="hd"><span className="eyebrow">Source health</span>
            <span className="eyebrow" style={{ marginLeft: "auto" }}>{sources.length}</span></div>
          <div className="bd">
            {sources.map((s) => {
              const h = HEALTH[s.health.state];
              return (
                <div className="row" key={s.source_id}>
                  <div className="grow">
                    <div className="t">{s.name}</div>
                    <div className="s">{s.health.detail} · {s.health.last_observed_at}</div>
                  </div>
                  {s.health.state === "stale" || s.health.state === "error"
                    ? <button className="btn sm" onClick={() => { /* reconnect — stub */ }}>Reconnect</button>
                    : null}
                  <Pill tone={h.tone}>{h.label}</Pill>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {deployment.sample
        ? <div className="demoflag">Sources define what evidence is available — Context Runtime decides how to retrieve and represent it. Example data via the mock Projects API client.</div>
        : <div className="demoflag">Sources are the places {appIdentity.name} may read for context. Nothing is read from a place until you add it.</div>}
    </section>
  );
}
