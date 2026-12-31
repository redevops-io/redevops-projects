import { useCallback, useEffect, useRef, useState } from "react";
import { useAutoRetry } from "../hooks/useAutoRetry";
import { storeClosed, useModelStatusRefresh } from "../hooks/useModelStatusRefresh";
import { CouldNotLoad } from "../components/CouldNotLoad";
import type { DataClient } from "../data/client";
import { deployment } from "../data/deployment";
import { appIdentity } from "../data/appIdentity";
import type { Authorize, ContextApi, ContextState, Egress, Endpoint, EndpointTest, LocalModels, ModelList, Place, SuiteEnvLines } from "../data/context";
import type { Env } from "./ContextShared";
import { endpointStatus, keepsKeysByDefault, selectedWords, statusPill } from "../data/modelStatus";

// Three small screens that are not about entries: the folders Sidekick remembers, the model addresses it may use,
// and removing everything.

// ---- Your folders ---------------------------------------------------------------------------------------------------
export function ContextPlaces({ api, client, knowledge }: { api: ContextApi; client: DataClient; knowledge?: ContextState["knowledge"] }) {
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [broken, setBroken] = useState<unknown>(null);
  // a list that could not be read is not an empty one: it is never drawn as "No folder is remembered"
  const load = useCallback(async () => {
    try { setPlaces(await api.locations()); setError(null); setBroken(null); } catch (e) { setBroken(e); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null, load);

  // The existing way to give access: Sidekick reads the place back from the sentence, then it is confirmed. The place
  // is only ever in a request body, never in an address.
  async function registerAgain(path: string) {
    setAsking(null); setError(null); setMessage(null);
    // the place is written in double quotes so that spaces in it stay part of it; a quote or a line break cannot be quoted
    if (/["\r\n]/.test(path)) { setError("This place has a double quote or a line break in its name, so Sidekick cannot read it back safely. Add it again under Connections, Data sources."); return; }
    setBusy(path);
    try {
      const proposal = await client.proposeSource(deployment.projectId, `use the files in "${path}" as context`);
      if (proposal.questions.length > 0) { setError(`Sidekick needs to ask first: ${proposal.questions.join(" ")} Add this place again under Connections, Data sources.`); return; }
      const spec = proposal.sources.find((s) => s.kind === "files");
      if (!spec) { setError("Sidekick could not read this place back as a folder of files. Add it under Connections, Data sources."); return; }
      await client.confirmSources(deployment.projectId, [{ ...spec, kind: "files", location: path }], "you");
      setMessage("Registered. Sidekick can read this folder now.");
    } catch (e) { setError((e as Error).message || "That did not work."); } finally { setBusy(null); }
  }
  async function forget(path: string) {
    setError(null); setMessage(null);
    try { await api.forgetLocation(path); setMessage("Forgotten. The folder itself was not touched."); await load(); } catch (e) { setError((e as Error).message); }
  }

  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">Your folders</h2></div><div className="bd">
      <p>These are places you used before. <strong>Remembering a place does not give access.</strong> {appIdentity.store
        ? `${appIdentity.name} reads only folders you allowed in the ${appIdentity.name} window, under Folders; they stay allowed until you remove them there.`
        : "You confirm each time you start the app."}</p>
      {knowledge && typeof knowledge.pdf === "boolean" && <p className="s">Documents: {knowledge.pdf ? "PDF supported" : "PDF not available in this build"}.</p>}
      <div aria-live="polite">{message && <p className="ctx-note">{message}</p>}</div>
      {error && <p role="alert" className="ctx-err">{error}</p>}
      {broken !== null && <CouldNotLoad what="the remembered folders" meaning="so nothing is shown here, which does not mean there is nothing" error={broken} onRetry={() => void load()} />}
      {!places ? (broken === null && <div className="placeholder" role="status">Loading…</div>) : places.length === 0 ? <div className="placeholder">No folder is remembered.</div> : places.map((p) => (
        <div className="row" key={p.path}>
          <div className="grow"><div className="t">{p.label || p.path}</div>{p.label && <div className="s ctx-path">{p.path}</div>}</div>
          {asking === p.path ? (
            <span role="group" aria-label={`Register ${p.label || p.path} again?`}>
              <span className="s">Let Sidekick read the files in this folder?</span>{" "}
              <button className="btn sm pri" onClick={() => void registerAgain(p.path)}>Yes, register it</button>{" "}
              <button className="btn sm" onClick={() => setAsking(null)}>Cancel</button>
            </span>
          ) : (<>
            <button className="btn sm" disabled={busy === p.path} aria-label={`Register again: ${p.label || p.path}`} onClick={() => setAsking(p.path)}>Register again</button>
            <button className="btn sm" aria-label={`Forget this place: ${p.label || p.path}`} onClick={() => void forget(p.path)}>Forget this place</button>
          </>)}
        </div>
      ))}
    </div></div>
  );
}

// ---- Where your words may go ----------------------------------------------------------------------------------------
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Who may use an address, in the person's words; the app sends only the ones ticked. */
export const ROLE_WORDS: Record<string, string> = { sidekick: "Sidekick", apps: "Your apps and suite services", planner: "Mission planning" };
const ROLES = Object.keys(ROLE_WORDS);
/** What each use needs to receive (agentic_os/model_egress.py ROLE_CATEGORIES): checked here before anything is sent or tested. */
const ROLE_NEEDS: Record<string, string[]> = { sidekick: ["question"], apps: ["app_state"], planner: ["question"] };
/** The address as the app stores it (model_egress.normalize_base): no trailing slash, no trailing /chat/completions or /v1. */
export function baseOf(url: string): string {
  let u = url.trim().replace(/\/+$/, "");
  for (const tail of ["/chat/completions", "/v1"]) if (u.endsWith(tail)) u = u.slice(0, -tail.length).replace(/\/+$/, "");
  return u;
}

/** the "Key:" line of an authorized address with a saved key, by whether that key can be read now */
function keyWords(eg: Egress, e: Endpoint): string {
  const { key, problem } = endpointStatus(eg, e);
  // a row that cannot answer for another reason too (its address needs confirming, or a key may not travel there) is not promised to answer
  // once the store opens (B8-01 N-R2): only that the key is not removed
  if (key === "inaccessible" && problem && problem !== "key_inaccessible") return "Key: saved, but it cannot be read now. It is not removed.";
  if (key === "inaccessible") return "Key: saved, but it cannot be read now. It is not removed: once the app's credential store opens again, it is used without being entered again.";
  // its file is gone while the store is closed (B8-01 N-FD1): missing, and the API key field is shown only once the store is open
  if (key === "missing" && eg?.credentials?.available !== true) return "Key: missing. It can be typed again under API key once the app's credential store is open, then Authorize this address again.";
  if (key === "missing") return "Key: missing. Type it again under API key below, then Authorize this address again.";
  return "Key: saved. This app keeps it on this computer and never shows it again.";
}

/** Your context, Where your words may go: what leaves this computer, in short. The model itself is chosen and changed in one place, Settings › Models. */
export function ContextEgressSummary({ api, toModels }: { api: ContextApi; toModels?: () => void }) {
  const [eg, setEg] = useState<Egress | null>(null);
  const [broken, setBroken] = useState<unknown>(null);
  const load = useCallback(async () => {
    try { setEg(await api.egress()); setBroken(null); } catch (e) { setBroken(e); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null, load);
  useModelStatusRefresh(load, storeClosed(eg));            // the store opened after this page did: said without a reload (B8-01 N-L1)
  const serving = eg ? selectedWords(eg) : "";
  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">Where your words may go</h2></div><div className="bd">
      {broken !== null && <CouldNotLoad what="where your words may go" meaning="so it is not known whether anything leaves this computer" error={broken} onRetry={() => void load()} />}
      {!eg ? (broken === null && <div className="placeholder" role="status">Loading…</div>) : (<>
        {eg.endpoints.length === 0
          ? <p><strong>Nothing leaves this computer.</strong> No model address is authorized.</p>
          : <p>{eg.endpoints.length === 1 ? "One model address is authorized" : `${eg.endpoints.length} model addresses are authorized`}; each receives only the kinds of content you ticked for it.</p>}
        {eg.endpoints.some((e) => e.needs_consent) && <p className="s">{eg.endpoints.filter((e) => e.needs_consent).length === 1 ? "One of them needs" : "Some of them need"} your confirmation again: nothing is sent there until you confirm it in Settings › Models.</p>}
        {serving && <p role="status">{serving}</p>}
        {eg.environment.some((e) => e.state !== "authorized") && <p className="s">A model address is configured for this app but not authorized: nothing is sent to it until you authorize it.</p>}
      </>)}
      <p className="s">You choose the model, enter its key, test it and revoke it in Settings › Models.</p>
      {toModels
        ? <button className="btn sm pri" onClick={toModels}>Open Settings › Models</button>
        : <a className="btn sm pri" href="#/settings/models">Open Settings › Models</a>}
    </div></div>
  );
}

export function ContextEndpoints({ api }: { api: ContextApi }) {
  const [eg, setEg] = useState<Egress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [url, setUrl] = useState(""), [model, setModel] = useState(""), [keyEnv, setKeyEnv] = useState("");
  // The key is never React state: the input is uncontrolled (React never writes it into the page as a value attribute) and is
  // emptied after every save attempt. A key typed for an attempt that did not save is held here, in memory only, for Save anyway
  // or the retry after consent, until the address or the key changes.
  const keyBox = useRef<HTMLInputElement>(null);
  const heldKey = useRef("");
  const [hasKey, setHasKey] = useState(false), [held, setHeld] = useState(false);
  const [forgetKey, setForgetKey] = useState(false);
  // the key variable of an address configured through the environment (an upgrade from 0.1.11): on Authorize, the app moves that key into its
  // encrypted store itself, so that the key never passes through this page; the variable is left as it is (Windows audit W-4)
  const [moveEnv, setMoveEnv] = useState("");
  const [failWords, setFailWords] = useState("");
  const [suite, setSuite] = useState<SuiteEnvLines | null>(null), [copied, setCopied] = useState(false);
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [roles, setRoles] = useState<Set<string>>(new Set());
  const [outside, setOutside] = useState(false), [allow, setAllow] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Save tests the address first; when that test failed, the person may keep it anyway (the words of what failed are shown)
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState<LocalModels | null>(null), [looking, setLooking] = useState(false);
  const [tests, setTests] = useState<Record<string, EndpointTest | "busy">>({});
  // the models the server at the typed address listed (a picker; typing a model name stays possible)
  const [listed, setListed] = useState<ModelList | null>(null), [listing, setListing] = useState(false), [noList, setNoList] = useState(false);

  const [broken, setBroken] = useState<unknown>(null);
  const readSuite = useCallback(async () => {
    // the Store build writes no model.env outside its own folder: it says which lines to put there (never the key)
    if (appIdentity.store && api.suiteEnvLines) {
      try { const r = await api.suiteEnvLines(); setSuite(r.store_build ? r : null); } catch { setSuite(null); }
    }
  }, [api]);
  const load = useCallback(async () => {
    try { setEg(await api.egress()); setError(null); setBroken(null); } catch (e) { setBroken(e); }
    await readSuite();
  }, [api, readSuite]);
  // the status read again (page returned to; the store still closed): what the person was told and is typing stays as it is
  const refresh = useCallback(async () => {
    try { setEg(await api.egress()); setBroken(null); } catch (e) { setBroken(e); }
    await readSuite();
  }, [api, readSuite]);
  // An app that reports `credentials` keeps a key itself (the key is typed here and never shown again) and can look for a
  // model server on this computer and test an address; an older app only reads a key from a named environment variable.
  const newer = eg?.credentials !== undefined;
  const keeps = eg?.credentials?.available === true;
  const byDefault = keepsKeysByDefault(eg);
  const store = eg?.credentials?.store ?? "";
  const storeWords = eg?.credentials?.words ?? "";
  // while the store is not open: a key named by an environment variable is offered only where one can reach this app (not an
  // installed macOS build: an app opened from Finder gets no shell variables); an app that does not say keeps the field
  const envKeys = !keeps && eg?.credentials?.env_keys !== false;
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null, load);
  useModelStatusRefresh(refresh, storeClosed(eg));         // the store opened after this page did: said without a reload (B8-01 N-L1)

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    await save(false);
  }
  function dropKey() {
    heldKey.current = ""; setHeld(false); setHasKey(false);
    if (keyBox.current) keyBox.current.value = "";
  }
  /** the key typed now, else the one held from the last attempt; the box is emptied either way */
  function takeKey(): string {
    const typed = keyBox.current?.value.trim() ?? "";
    if (keyBox.current) keyBox.current.value = "";
    setHasKey(false);
    if (typed) { heldKey.current = typed; setHeld(true); }
    return heldKey.current;
  }
  async function save(anyway: boolean) {
    setError(null); setMessage(null); setFailed(false);
    const typed = keeps ? takeKey() : "";                  // out of the page at once, whatever happens next
    if (envKeys && keyEnv.trim() && !ENV_NAME.test(keyEnv.trim())) { setError("That is not the name of an environment variable. Write only the name, never the key itself."); return; }
    // a use needs its kind of content: said here, before the address is tested (the app would refuse it after the test)
    for (const r of ROLES.filter((x) => roles.has(x))) {
      const missing = (ROLE_NEEDS[r] ?? []).filter((c) => !cats.has(c));
      if (missing.length) { setError(`To be used by ${ROLE_WORDS[r]}, it must also be allowed to receive: ${missing.map(words).join(", ")}.`); return; }
    }
    const body: Authorize = { url: url.trim(), categories: [...cats] };
    if (model.trim()) body.model = model.trim();
    if (typed) body.key = typed;
    // a blank key field keeps the key already saved for this address and model, also while the store is closed; removing it is the
    // separate box below. An app that keeps it by default is sent nothing about the key; an older one is asked to keep it.
    const keepsSaved = keeps && !typed && !!saved && !forgetKey;
    if (keepsSaved && !byDefault) body.keep_key = true;
    const forgets = keeps && !typed && !!saved && forgetKey;
    if (forgets && byDefault) body.forget_key = true;
    const moving = keeps && !typed && !keepsSaved && !!moveEnv;
    if (moving) body.key_from_env = moveEnv;
    if (envKeys && keyEnv.trim()) body.key_env = keyEnv.trim();
    // what the message may say: kept unless the key was replaced or removed (and the app's answer does not say otherwise)
    const keptSaved = byDefault ? !!savedRow && !typed && !forgetKey && !body.key_env && !body.key_from_env : keepsSaved;
    if (roles.size > 0) body.roles = ROLES.filter((r) => roles.has(r));
    if (outside && allow) body.allow_external = true;       // only after the server said so and the person ticked
    if (anyway) body.save_anyway = true;                     // only after the test failed and the person chose to keep it
    setBusy(true);
    try {
      const r = await api.authorize(body);
      // the app stores the address in its own form (for example without a trailing /v1): say what it kept
      const kept = r?.authorization?.url;
      // with Save anyway the app does not test again: the words of the test that failed are said again
      const why = r?.check?.words || (anyway ? failWords : "");
      const tested = anyway ? (why ? ` The address was kept although its test did not pass: ${why}` : " The address was kept although its test did not pass.") : r?.check?.words ? ` Test: ${r.check.words}` : "";
      const keyWords = keptSaved && r?.authorization?.key_stored !== false ? " Its saved key was kept." : forgets ? " Its saved key was removed." : "";
      const movedWords = r?.moved_from_env?.words ? ` ${r.moved_from_env.words}` : "";
      setMessage(`Authorized${kept ? ` ${kept}` : ""}. Only the kinds you ticked may be sent there.${keyWords}${movedWords}${tested}`);
      setMoveEnv("");
      setUrl(""); setModel(""); setKeyEnv(""); dropKey(); setForgetKey(false); setFailWords(""); setCats(new Set()); setRoles(new Set()); setOutside(false); setAllow(false); setListed(null);
      await load();
      if (local) setLocal(await api.localModels().catch(() => local));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "external_not_allowed") { setOutside(true); setAllow(false); setError((e as Error).message); }
      else if (code === "test_failed") { setFailed(true); setFailWords((e as Error).message); setError(`Not saved: the test failed. ${(e as Error).message} Check the address, the model name and the key, or choose Save anyway.`); }
      else setError((e as Error).message);
    } finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setRevoking(null); setError(null); setMessage(null);
    try { await api.revokeEndpoint(id); setMessage("Revoked. Nothing more goes there, starting with your next question."); await load(); } catch (e) { setError((e as Error).message); }
  }
  async function test(id: string) {
    setTests((t) => ({ ...t, [id]: "busy" }));
    let r: EndpointTest;
    try { r = await api.testEndpoint(id); } catch (e) { r = { ok: false, words: (e as Error).message }; }
    setTests((t) => ({ ...t, [id]: r }));
  }
  async function look() {
    setLooking(true); setError(null);
    try { setLocal(await api.localModels()); } catch (e) { setError((e as Error).message); } finally { setLooking(false); }
  }
  async function listModels() {
    setListing(true); setError(null); setListed(null);
    const body: { url: string; key?: string; allow_external?: boolean } = { url: url.trim() };
    const k = keeps ? (keyBox.current?.value.trim() || heldKey.current) : "";
    if (k) body.key = k;                                  // used for this one request; the app does not keep it
    if (outside && allow) body.allow_external = true;     // an address outside your network is asked only after you confirmed it
    try {
      const r = await api.listModels(body);
      setListed(r);
      if (r.ok && r.models.length === 1 && !model.trim()) setModel(r.models[0]);
    } catch (e) {
      // an app that cannot list a server's models answers 404 (or 405, when it has other routes under that path): the name is typed instead
      const st = (e as { status?: number }).status;
      if ((st === 404 || st === 405) && !(e as { code?: string }).code) setNoList(true);
      else if ((e as { code?: string }).code === "external_not_allowed") { setOutside(true); setAllow(false); setError((e as Error).message); }
      else setError((e as Error).message);
    } finally { setListing(false); }
  }
  function pick(base: string, m: string) {
    setUrl(base); setModel(m); dropKey(); setKeyEnv(""); setMoveEnv(""); setForgetKey(false); setOutside(false); setAllow(false); setError(null); setListed(null);
    setMessage(`Tick what may be sent to ${m}, then Authorize.`);
    document.getElementById("ctx-egress-url")?.focus();
  }
  function confirmAgain(e: Endpoint) {
    setUrl(e.url); setModel(e.model); setCats(new Set(e.categories)); setRoles(new Set((e.roles ?? []).filter((r) => ROLES.includes(r))));
    dropKey(); setKeyEnv(e.key_env); setMoveEnv(""); setForgetKey(false); setOutside(true); setAllow(false); setError(null); setListed(null); setFailed(false);
    const dropsEnv = !!e.key_env && !keeps && !envKeys;   // the variable cannot reach this app here: the new authorization does not name it
    // nothing about the key is sent: an app that keeps a saved key by default keeps it, with its store open or closed
    const kept = !!e.key_stored && (byDefault || keeps);
    setMessage(`Tick the confirmation below, then Authorize ${e.url} again.${kept ? " Its saved key is kept." : ""}${dropsEnv ? ` The variable ${e.key_env} is no longer named: it cannot reach this app here.` : ""}`);
    document.getElementById("ctx-egress-url")?.focus();
  }
  async function copyLines() {
    if (!suite) return;
    try { await navigator.clipboard.writeText(suite.lines.join("\n") + "\n"); setCopied(true); } catch { setCopied(false); }
  }
  // the address and model typed match one already authorized with a saved key (removable only while the store is open)
  const savedRow = url.trim() ? eg?.endpoints.find((e) => e.key_stored && baseOf(e.url) === baseOf(url) && e.model === model.trim()) : undefined;
  const saved = keeps ? savedRow : undefined;
  const words = (c: string) => eg?.categories?.[c] ?? c.replace(/_/g, " ");
  const tick = (c: string) => setCats((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const tickRole = (r: string) => setRoles((s) => { const n = new Set(s); if (n.has(r)) n.delete(r); else n.add(r); return n; });

  return (
    <div className="ctx-stack">
      <div className="card"><div className="hd"><h2 className="eyebrow">Where your words may go</h2></div><div className="bd">
        <div aria-live="polite">{message && <p className="ctx-note">{message}</p>}</div>
        {error && <p role="alert" className="ctx-err">{error}</p>}
        {broken !== null && <CouldNotLoad what="where your words may go" meaning="so it is not known whether anything leaves this computer" error={broken} onRetry={() => void load()} />}
        {!eg ? (broken === null && <div className="placeholder" role="status">Loading…</div>) : (<>
          {eg.local_only && <p><strong>Nothing leaves this computer.</strong> No model address is authorized.</p>}
          {eg.note && <p className="s">{eg.note}</p>}
          {selectedWords(eg) && <p role="status">{selectedWords(eg)}</p>}
          {eg.endpoints.map((e) => { const pill = statusPill(endpointStatus(eg, e)); const missingEnv = !e.key_stored && endpointStatus(eg, e).key === "missing"; return (
            <div className="row" key={e.id}>
              <div className="grow">
                <div className="t">{e.url}{e.model ? ` (${e.model})` : ""}</div>
                {pill && <div className="s"><span className={`pill ${pill.tone}`}><span className="dot" />{pill.label}</span></div>}
                {e.needs_consent
                  ? <div className="s ctx-warn">Needs your confirmation again: this address now counts as outside your network, so nothing is sent there until you confirm it.</div>
                  : <div className="s">{e.boundary === "outside" ? "Outside your network" : "Inside your network"}</div>}
                <ul className="grants">{e.categories.map((c) => <li key={c}>{words(c)}</li>)}</ul>
                {e.roles && e.roles.length > 0 && <div className="s">Used by: {e.roles.map((r) => ROLE_WORDS[r] ?? r).join(", ")}.</div>}
                {e.key_stored && <div className="s">{keyWords(eg, e)}</div>}
                {e.key_env && (missingEnv
                  ? <div className="s">Its key was to be read from the variable named {e.key_env}, which is not set for this app, so no key is sent.</div>
                  : envKeys || keeps
                  ? <div className="s">Its key is read from the variable named {e.key_env}.</div>
                  : <div className="s">Its key was to be read from the variable named {e.key_env}, which cannot reach this app here, so no key is sent.</div>)}
                {tests[e.id] && tests[e.id] !== "busy" && (
                  <div className="s" role="status"><span className={`pill ${(tests[e.id] as EndpointTest).ok ? "ok" : "warn"}`}><span className="dot" />{(tests[e.id] as EndpointTest).ok ? "Answered" : "Did not answer"}</span>{" "}{(tests[e.id] as EndpointTest).words}</div>
                )}
              </div>
              {e.needs_consent && <><button className="btn sm pri" aria-label={`Confirm ${e.url} again`} onClick={() => confirmAgain(e)}>Confirm again…</button>{" "}</>}
              {newer && <><button className="btn sm" aria-label={`Test ${e.url}`} disabled={tests[e.id] === "busy"} onClick={() => void test(e.id)}>{tests[e.id] === "busy" ? "Testing…" : "Test"}</button>{" "}</>}
              {revoking === e.id ? (
                <span role="group" aria-label={`Revoke ${e.url}?`}>
                  <button className="btn sm pri" onClick={() => void revoke(e.id)}>Revoke now</button>{" "}
                  <button className="btn sm" onClick={() => setRevoking(null)}>Keep</button>
                </span>
              ) : <button className="btn sm" aria-label={`Revoke ${e.url}`} onClick={() => setRevoking(e.id)}>Revoke</button>}
            </div>
          ); })}
          {eg.environment.map((e) => e.state === "authorized" ? (
            <div className="row" key={e.name + e.url}>
              <div className="grow"><div className="t">The model address configured for this app ({e.url}) is authorized above.</div>
                {e.key_env_words && <div className="s">{e.key_env_words}</div>}</div>
            </div>
          ) : (
            <div className="row" key={e.name + e.url}>
              <div className="grow"><div className="t">A model address is configured ({e.url}) but NOT authorized: nothing is sent to it.</div>
                {e.key_env_words && <div className="s">{e.key_env_words}</div>}</div>
              <button className="btn sm" aria-label={`Authorize ${e.url}`} onClick={() => {
                setUrl(e.url); setModel(e.model ?? ""); setOutside(false); setAllow(false); setListed(null); setFailed(false); dropKey(); setForgetKey(false);
                // the key it already has: moved into the store by the app where one can be kept, else read from that variable as before
                if (keeps && e.key_env) { setMoveEnv(e.key_env); setKeyEnv(""); } else { setMoveEnv(""); setKeyEnv(envKeys && e.key_env ? e.key_env : ""); }
                document.getElementById("ctx-egress-url")?.focus();
              }}>Authorize…</button>
            </div>
          ))}
        </>)}
      </div></div>
      <div className="card"><div className="hd"><h2 className="eyebrow">Authorize a model address</h2></div><div className="bd">
        <p className="s">Any OpenAI-compatible server: one on this computer or your network, or a hosted one. Give its address and, if it needs one, its key.</p>
        <form className="form" aria-label="Authorize a model address" onSubmit={(e) => void submit(e)}>
          <label>Address<input id="ctx-egress-url" value={url} required placeholder="http://127.0.0.1:8000" onChange={(e) => { setUrl(e.target.value); setOutside(false); setAllow(false); setListed(null); setFailed(false); dropKey(); setForgetKey(false); setMoveEnv(""); }} /></label>
          {keeps
            ? <label key="api-key">API key (optional; this app keeps it on this computer and never shows it again)<input ref={keyBox} type="password" defaultValue="" autoComplete="off" spellCheck={false} aria-describedby={storeWords ? "ctx-egress-store" : undefined} onChange={(e) => { const has = e.target.value.trim() !== ""; setHasKey(has); if (has) { heldKey.current = ""; setHeld(false); setForgetKey(false); } setFailed(false); }} /></label>
            : envKeys && <label key="key-env">Environment variable that holds the key (the name, not the key)<input value={keyEnv} autoComplete="off" spellCheck={false} onChange={(e) => setKeyEnv(e.target.value)} /></label>}
          {keeps && storeWords && (store === "key-file"
            ? <p id="ctx-egress-store" role="note" className="ctx-warn"><strong>Caution:</strong> {storeWords}</p>
            : <p id="ctx-egress-store" className="s">{storeWords}</p>)}
          {keeps && held && !hasKey && <p className="s">The key you typed is held for this address (not shown) until it is saved or you change the address.</p>}
          {keeps && moveEnv && !held && !hasKey && (!saved || forgetKey) && <p className="s">On Authorize, this app moves the key from {moveEnv} into its encrypted store; the variable itself is left as it is. Type a key above to use another one.</p>}
          {saved && !hasKey && !held && (
            <label className="grant"><input type="checkbox" checked={forgetKey} onChange={(e) => { setForgetKey(e.target.checked); setFailed(false); }} />
              Remove the key saved for this address and model. Unticked, a blank key field keeps it.</label>
          )}
          {newer && !keeps && (eg?.credentials?.remedy || eg?.credentials?.env_keys === false
            ? <div role="note" className="ctx-warn">
                <p><strong>New keys cannot be saved right now.</strong> {storeWords}</p>
                {eg?.credentials?.remedy && <p>{eg.credentials.remedy}</p>}
                {envKeys
                  ? <p className="s">Meanwhile, a key can be read from an environment variable you name.{eg?.credentials?.env_words ? ` ${eg.credentials.env_words}` : ""}</p>
                  : <p className="s">Meanwhile, a model server that needs no key (for example one on this computer) can still be used.{eg?.credentials?.env_words ? ` ${eg.credentials.env_words}` : ""}</p>}
              </div>
            : <p className="s">This app cannot keep a key itself here, so a key is read from an environment variable you name.{eg?.credentials?.env_words ? ` ${eg.credentials.env_words}` : ""}</p>)}
          <label>Model name (optional)<input value={model} list="ctx-egress-models" autoComplete="off" spellCheck={false} onChange={(e) => { setModel(e.target.value); setFailed(false); }} /></label>
          <datalist id="ctx-egress-models">{(listed?.models ?? []).map((m) => <option key={m} value={m} />)}</datalist>
          {newer && !noList && (
            <div>
              <button type="button" className="btn sm" disabled={listing || !url.trim()} onClick={() => void listModels()}>{listing ? "Asking the server…" : "List models"}</button>
              <div aria-live="polite">
                {listed && !listed.ok && <p className="s">{listed.words || "The server did not list its models."} You can still type the model name.</p>}
                {listed && listed.ok && listed.models.length === 0 && <p className="s">{listed.words || "The server lists no model."} You can still type the model name.</p>}
                {listed && listed.ok && listed.models.length > 0 && (
                  <div role="group" aria-label="Models the server lists">
                    <p className="s">{listed.words || `The server lists ${listed.models.length} model${listed.models.length === 1 ? "" : "s"}.`} Pick one, or type another name.</p>
                    {listed.models.map((m) => (
                      <button type="button" key={m} className={`btn sm${model === m ? " pri" : ""}`} aria-pressed={model === m} onClick={() => setModel(m)}>{m}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {newer && noList && <p className="s">This version of the app cannot ask a server for its models: type the model name.</p>}
          <fieldset><legend>What may be sent there</legend>
            {Object.keys(eg?.categories ?? {}).map((c) => (
              <label className="grant" key={c}><input type="checkbox" checked={cats.has(c)} onChange={() => tick(c)} /> {words(c)}</label>
            ))}
          </fieldset>
          {newer && (
            <fieldset><legend>Who may use it (optional)</legend>
              <p className="s">Tick none and any of them may use it. Sidekick and mission planning need the question; your apps need their records.</p>
              {ROLES.map((r) => (
                <label className="grant" key={r}><input type="checkbox" checked={roles.has(r)} onChange={() => tickRole(r)} /> {ROLE_WORDS[r]}</label>
              ))}
            </fieldset>
          )}
          {outside && (
            <label className="grant ctx-warn"><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />
              This address is outside your network. I understand what I authorize would leave this computer.</label>
          )}
          <button className="btn pri" type="submit" disabled={busy || !url.trim() || cats.size === 0 || (outside && !allow)}>Authorize</button>
          {failed && <>{" "}<button className="btn" type="button" disabled={busy} onClick={() => void save(true)}>Save anyway</button></>}
        </form>
      </div></div>
      {newer && (
        <div className="card"><div className="hd"><h2 className="eyebrow">A model server on this computer</h2></div><div className="bd">
          <p className="s">A model server running on this computer (for example Ollama, LM Studio, llama.cpp, vLLM or Jan) keeps what you send on this computer and needs no key. A server counts as found only when it lists its models.</p>
          <button className="btn sm" disabled={looking} onClick={() => void look()}>{looking ? "Looking…" : "Look for a model server on this computer"}</button>
          <div aria-live="polite">
            {local && local.found.length === 0 && (
              <p className="s">No model server answered on this computer{local.checked.length ? ` (asked ${local.checked.map((c) => `${c.server} at ${c.url}`).join(" and ")})` : ""}. Start one, then look again, or give its address above.</p>
            )}
            {local?.found.map((f) => f.models.map((m) => (
              <div className="row" key={f.url + m}>
                <div className="grow"><div className="t">{m}</div><div className="s">{f.server} at {f.url}</div></div>
                {f.authorized?.includes(m)
                  ? <span className="pill ok"><span className="dot" />Authorized</span>
                  : <button className="btn sm" aria-label={`Use ${m} from ${f.server}`} onClick={() => pick(f.url, m)}>Use this model</button>}
              </div>
            )))}
          </div>
        </div></div>
      )}
      {suite && (
        <div className="card"><div className="hd"><h2 className="eyebrow">Suite services</h2></div><div className="bd">
          {suite.words && <p className="s">{suite.words}</p>}
          {suite.lines.length > 0 && <>
            <pre className="note" aria-label="Lines for the suite's model.env">{suite.lines.join("\n")}</pre>
            <button className="btn sm" type="button" onClick={() => void copyLines()}>Copy the lines</button>
            <span aria-live="polite">{copied && <span className="s"> Copied.</span>}</span>
          </>}
        </div></div>
      )}
    </div>
  );
}

// ---- Danger zone ----------------------------------------------------------------------------------------------------
export const REMOVE_PHRASE = "remove all my context";

export function ContextDanger({ env }: { env: Env }) {
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    setError(null); setDone(null);
    try { const r = await env.api.removeAll(typed); setDone(r.removed); setTyped(""); await env.reload(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">Remove everything</h2></div><div className="bd">
      <p>This deletes every preference, rule, workflow, objective, word and note you gave Sidekick. It cannot be undone. Save a file first if you may want them back.</p>
      <div className="form">
        <label>To confirm, type: {REMOVE_PHRASE}<input value={typed} autoComplete="off" disabled={env.locked} onChange={(e) => setTyped(e.target.value)} /></label>
        <button className="btn pri" disabled={typed !== REMOVE_PHRASE || env.locked} onClick={() => void remove()}>Remove all my context</button>
      </div>
      <div aria-live="polite">{done !== null && <p className="ctx-note">Removed {done} {done === 1 ? "entry" : "entries"}.</p>}</div>
      {error && <p role="alert" className="ctx-err">{error}</p>}
    </div></div>
  );
}
