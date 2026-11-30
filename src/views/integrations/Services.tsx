import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorSummary, SchemaForm } from "../../components/SchemaForm";
import {
  ENV_WORDS, IntegrationError, MODE_WORDS, newKey, whenWords, type Binding, type Descriptors, type IntegrationsApi, type PaidAuthorization, type RoleItem, type SwitchPreview, type Switched,
} from "../../data/integrations";
import { blankValue, checkSchema, money, startValue, type FieldError, type UiSchema } from "../../data/uiSchema";
import { Chip, Frame, Unavailable, said, shortLabel, type Go } from "./Frame";

// "Connections to other services": which accounts Sidekick may use, whether each is set up, which one each job uses, and what changing that ends. No way of
// connecting is preferred over another: your own account, a server you run and a managed service are listed alike and described by what they are. Switching
// never happens by itself, ends what was given for the old connection, and never moves to a paid connection without an authorization you set a limit on.
type Tab = "connections" | "which" | "paid";
const modeWords = (m: string) => MODE_WORDS[m] ?? m.replace("_", " ");
const envWords = (e: string) => ENV_WORDS[e] ?? e;

export function Services({ api, go }: { api: IntegrationsApi; go: Go }) {
  return (
    <Frame api={api} eyebrow="Nothing is used that you did not connect" title="Connections to other services">
      {(d) => <Body api={api} d={d} go={go} />}
    </Frame>
  );
}

function Body({ api, d, go }: { api: IntegrationsApi; d: Descriptors; go: Go }) {
  const tabs: { id: Tab; label: string }[] = [
    ...(d.features.bindings ? [{ id: "connections" as const, label: "Your connections" }] : []),
    ...(d.features.routes ? [{ id: "which" as const, label: "Which one is used" }] : []),
    ...(d.features.paid_authorizations ? [{ id: "paid" as const, label: "Paid connections" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "connections");
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  if (tabs.length === 0) return <Unavailable what="Connections" />;
  const move = (i: number, e: React.KeyboardEvent) => {
    const to = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
    if (to < 0) return; e.preventDefault(); setTab(tabs[to].id); refs.current[tabs[to].id]?.focus();
  };
  return (
    <>
      <div className="tabsrow" role="tablist" aria-label="Connections to other services">
        {tabs.map((t, i) => <button key={t.id} role="tab" id={`sv-tab-${t.id}`} aria-controls={`sv-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} ref={(el) => { refs.current[t.id] = el; }}
          onClick={() => setTab(t.id)} onKeyDown={(e) => move(i, e)}>{t.label}</button>)}
      </div>
      <div role="tabpanel" id={`sv-panel-${tab}`} aria-labelledby={`sv-tab-${tab}`} className="ctx-panel">
        {tab === "connections" && <Connections api={api} d={d} />}
        {tab === "which" && <Which api={api} d={d} go={go} />}
        {tab === "paid" && <Paid api={api} />}
      </div>
    </>
  );
}

// ---- your connections -----------------------------------------------------------------------------------------------

function Connections({ api, d }: { api: IntegrationsApi; d: Descriptors }) {
  const [items, setItems] = useState<Binding[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { api.bindings().then((l) => { setItems(l.items); setError(null); }).catch((e) => setError(said(e))); }, [api]);
  useEffect(load, [load]);
  return (
    <>
      {error && <div className="card" role="alert"><div className="bd"><p>{error}</p><button className="btn sm" onClick={load}>Try again</button></div></div>}
      {!items && !error && <div className="placeholder" role="status">Loading…</div>}
      {adding && <AddConnection api={api} d={d} done={() => { setAdding(false); load(); }} cancel={() => setAdding(false)} />}
      {items && !adding && <div className="actions"><button className="btn pri" onClick={() => setAdding(true)}>Add a connection</button></div>}
      {items && items.length === 0 && !adding && <div className="card"><div className="bd"><div className="placeholder">No service is connected. Add one to let Sidekick work with it.</div></div></div>}
      {items?.map((b) => <ConnectionCard key={b.binding_id} api={api} d={d} b={b} changed={load} />)}
    </>
  );
}

function AddConnection({ api, d, done, cancel }: { api: IntegrationsApi; d: Descriptors; done: () => void; cancel: () => void }) {
  const [form, setForm] = useState<UiSchema | null>(null);
  const [value, setValue] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  useEffect(() => { api.bindingForm().then((r) => { setForm(r.form); setValue(blankValue(r.form) as Record<string, unknown>); }).catch((e) => setProblem(said(e))); }, [api]);
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!form) return;
    const clean = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== "" && v !== undefined));
    const errs = checkSchema(form, clean);
    if (errs.length) { setErrors(errs); return; }
    setErrors([]); setBusy(true); setProblem(null);
    try { await api.createBinding(clean, key.current); key.current = newKey(); done(); }
    catch (e) { const f = (e as { fields?: FieldError[] }).fields; if (f?.length) setErrors(f); setProblem(said(e)); } finally { setBusy(false); }
  }
  void d;
  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">Add a connection</h2></div><div className="bd">
      <form className="form sf-form" noValidate onSubmit={(e) => void submit(e)} aria-label="Add a connection">
        {form && <><ErrorSummary errors={errors} prefix="addc" /><SchemaForm schema={form} value={value} onChange={(v) => setValue(v as Record<string, unknown>)} errors={errors} prefix="addc" disabled={busy} /></>}
        <p className="s">The credential itself is added on the next step, once the connection exists. It is stored on this computer and never shown again.</p>
        {problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}
        <div className="actions"><button className="btn pri" type="submit" disabled={busy || !form}>Add it</button><button className="btn" type="button" onClick={cancel}>Cancel</button></div>
      </form>
    </div></div>
  );
}

function ConnectionCard({ api, d, b, changed }: { api: IntegrationsApi; d: Descriptors; b: Binding; changed: () => void }) {
  const [panel, setPanel] = useState<"" | "credential" | "details" | "edit">("");
  const [secret, setSecret] = useState("");
  const [url, setUrl] = useState(b.base_url);
  const [voids, setVoids] = useState<{ id: string; label: string }[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState<Binding | null>(null);
  const key = useRef(newKey());
  const provider = d.providers.find((p) => p.id === b.provider);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null); setProblem(null);
    try { await f(); key.current = newKey(); setMsg(ok); changed(); } catch (e) { setProblem(said(e)); throw e; } finally { setBusy(false); }
  };
  useEffect(() => { if (panel === "details" && !full) api.binding(b.binding_id).then(setFull).catch((e) => setProblem(said(e))); }, [panel]);        // eslint-disable-line react-hooks/exhaustive-deps
  async function saveEdit(confirm: boolean) {
    setBusy(true); setProblem(null); setMsg(null);
    try { await api.updateBinding(b.binding_id, { base_url: url, ...(confirm ? { confirm_voids: true } : {}) }, key.current); key.current = newKey(); setVoids(null); setPanel(""); setMsg("Saved."); changed(); }
    catch (e) { if (e instanceof IntegrationError && e.code === "confirmation_required") setVoids((e.extra.voids as { id: string; label: string }[]) ?? []); else setProblem(said(e)); }
    finally { setBusy(false); }
  }
  const st = full?.status;
  return (
    <div className="card conn" role="group" aria-label={`${shortLabel(b.provider_label)}, ${modeWords(b.mode)}`}><div className="hd"><h2 className="eyebrow">{shortLabel(b.provider_label)}</h2></div><div className="bd">
      <p className="t">{modeWords(b.mode)[0].toUpperCase() + modeWords(b.mode).slice(1)} · {envWords(b.environment)} <Chip d={d} vocabulary="setup_state" id={b.setup.state} /></p>
      <p className="s">Name: {b.binding_id}{b.roles.length ? ` · used for ${b.roles.map((r) => d.roles.find((x) => x.id === r)?.label ?? r).join(", ").toLowerCase()}` : ""}{b.metered ? " · someone bills for this connection" : ""}</p>
      <p className="s">Credential: {b.credential.present ? "stored" : "not stored yet"}{b.authorizations.policies + b.authorizations.grants > 0 ? ` · ${b.authorizations.policies + b.authorizations.grants} permission${b.authorizations.policies + b.authorizations.grants === 1 ? "" : "s"} given for it` : ""}</p>
      {b.setup.needed.length > 0 && (
        <ul className="ctx-list" aria-label="Still needed">
          {b.setup.needed.map((n) => <li key={n.code} className="s"><strong>{n.label}.</strong> {n.detail}{n.who_can_act === "owner" ? "" : ` (${n.who_can_act === "product" ? "not something you can fix here" : n.who_can_act.replace("_", " ")})`}</li>)}
        </ul>
      )}
      <div aria-live="polite">{msg && <p className="ctx-note">{msg}</p>}{problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}</div>
      <div className="actions">
        {d.features.credential_write && <button className="btn" aria-expanded={panel === "credential"} onClick={() => setPanel(panel === "credential" ? "" : "credential")}>{b.credential.present ? "Replace the credential" : "Add the credential"}</button>}
        <button className="btn" disabled={busy} onClick={() => void run(() => api.checkBinding(b.binding_id, newKey()), "Checked.").catch(() => undefined)}>Check it</button>
        <button className="btn" aria-expanded={panel === "edit"} onClick={() => { setPanel(panel === "edit" ? "" : "edit"); setUrl(b.base_url); setVoids(null); }}>Change its address</button>
        <button className="btn" aria-expanded={panel === "details"} onClick={() => setPanel(panel === "details" ? "" : "details")}>Details</button>
      </div>
      {panel === "credential" && (
        <form className="form sf-form" aria-label="Add the credential" onSubmit={(e) => { e.preventDefault(); void run(() => api.setCredential(b.binding_id, secret, key.current), "Stored. It is not shown again.").then(() => { setSecret(""); setPanel(""); }).catch(() => undefined); }}>
          <div className="sf-field"><label htmlFor={`cred-${b.binding_id}`}>The credential for {shortLabel(b.provider_label)}</label>
            <p id={`cred-${b.binding_id}-help`} className="s">Paste it as one line. It is kept on this computer, is never shown again and is never sent anywhere except to this service.</p>
            <input id={`cred-${b.binding_id}`} type="password" autoComplete="off" spellCheck={false} value={secret} aria-describedby={`cred-${b.binding_id}-help`} onChange={(e) => setSecret(e.target.value)} />
          </div>
          <div className="actions"><button className="btn pri" type="submit" disabled={busy || !secret.trim()}>Store it</button><button className="btn" type="button" onClick={() => { setSecret(""); setPanel(""); }}>Cancel</button></div>
        </form>
      )}
      {panel === "edit" && (
        <form className="form sf-form" aria-label="Change its address" onSubmit={(e) => { e.preventDefault(); void saveEdit(false); }}>
          <div className="sf-field"><label htmlFor={`url-${b.binding_id}`}>Address of the service</label><input id={`url-${b.binding_id}`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></div>
          {voids && (
            <div role="group" aria-label="This ends permissions" className="stopbar-confirm" tabIndex={-1} ref={(el) => el?.focus()}>
              <p>Changing this ends what you allowed for it. You would need to give these again:</p>
              <ul>{voids.map((v) => <li key={v.id}>{v.label}</li>)}</ul>
              <div className="actions"><button className="btn pri" type="button" disabled={busy} onClick={() => void saveEdit(true)}>Yes, change it and end these</button><button className="btn" type="button" onClick={() => setVoids(null)}>Keep it as it is</button></div>
            </div>
          )}
          {!voids && <div className="actions"><button className="btn pri" type="submit" disabled={busy}>Save</button><button className="btn" type="button" onClick={() => setPanel("")}>Cancel</button></div>}
        </form>
      )}
      {panel === "details" && (
        <div className="conn-details">
          {!full && <div className="placeholder" role="status">Loading…</div>}
          {full && (
            <table className="facts" aria-label="What is known about this connection"><tbody>
              <tr><th scope="row">Last check</th><td>{st?.connectivity ? (st.connectivity.status === "not_checked" ? "Never checked" : `${st.connectivity.status.replace("_", " ")}${st.connectivity.checked_at ? `, ${whenWords(st.connectivity.checked_at)}` : ""}`) : "Not known"}</td></tr>
              {st?.connectivity?.source && <tr><th scope="row">The check ran against</th><td>{st.connectivity.source.replace("_", " ")}{st.connectivity.evidence_for_this_binding ? "" : " (that does not show your real account works)"}</td></tr>}
              {st?.connectivity?.detail && <tr><th scope="row">What it said</th><td>{st.connectivity.detail}</td></tr>}
              {provider && provider.onboarding.required_scopes.length > 0 && <tr><th scope="row">Permissions it needs</th><td>{provider.onboarding.required_scopes.join(", ")}</td></tr>}
              {st?.scopes?.note && <tr><th scope="row">About them</th><td>{st.scopes.note}</td></tr>}
              {provider?.onboarding.sandbox?.note && <tr><th scope="row">A test account</th><td>{provider.onboarding.sandbox.note}</td></tr>}
              {st?.capability_class && <tr><th scope="row">How far this has been tested</th><td>{st.capability_class.overall.replace(/-/g, " ")}</td></tr>}
              {st?.costs?.provider_fees && <tr><th scope="row">The provider's own fees</th><td>{st.costs.provider_fees.metered_by === "none" ? "None" : `Billed by ${st.costs.provider_fees.metered_by.replace("_", " ")}`}</td></tr>}
            </tbody></table>
          )}
        </div>
      )}
    </div></div>
  );
}

// ---- which one is used ------------------------------------------------------------------------------------------------

function Which({ api, d, go }: { api: IntegrationsApi; d: Descriptors; go: Go }) {
  const [roles, setRoles] = useState<RoleItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Switched | null>(null);
  const load = useCallback(() => { api.roles().then((l) => { setRoles(l.items); setError(null); }).catch((e) => setError(said(e))); }, [api]);
  useEffect(load, [load]);
  return (
    <>
      <p className="s">Sidekick never switches connections by itself, and never moves to a paid one on its own. A switch is always yours, and it ends what you allowed for the one you leave.</p>
      {error && <div className="card" role="alert"><div className="bd"><p>{error}</p><button className="btn sm" onClick={load}>Try again</button></div></div>}
      {!roles && !error && <div className="placeholder" role="status">Loading…</div>}
      {result && <Switched res={result} api={api} d={d} go={go} close={() => setResult(null)} />}
      {roles && roles.length === 0 && <div className="card"><div className="bd"><div className="placeholder">Nothing here uses a connection yet.</div></div></div>}
      {roles?.map((r) => <Role key={r.role} api={api} r={r} switched={(s) => { setResult(s); load(); }} />)}
    </>
  );
}

function Role({ api, r, switched }: { api: IntegrationsApi; r: RoleItem; switched: (s: Switched) => void }) {
  const [to, setTo] = useState<string | null>(null);
  const [preview, setPreview] = useState<SwitchPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<FieldError[]>([]);
  const key = useRef(newKey());
  const others = r.candidates.filter((c) => c.binding_id !== r.binding_id);
  const current = r.candidates.find((c) => c.binding_id === r.binding_id);

  async function look(id: string) {
    setTo(id); setPreview(null); setProblem(null); setErrors([]); setBusy(true);
    try { const p = await api.switchPreview(r.role, id); setPreview(p); setPaid(p.paid_authorization_form ? startValue(p.paid_authorization_form) : {}); }
    catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  }
  async function confirm() {
    if (!preview || !to) return;
    const body: Record<string, unknown> = { to_binding_id: to, preview_digest: preview.preview_digest, reason: "switched on the screen" };
    if (preview.needs_paid_authorization && preview.paid_authorization_form) {
      const errs = checkSchema(preview.paid_authorization_form, paid);
      if (errs.length) { setErrors(errs.map((e) => ({ ...e, path: e.path }))); return; }
      body.paid_authorization = paid;
    }
    setBusy(true); setProblem(null);
    try { const s = await api.switchRole(r.role, body, key.current); key.current = newKey(); setTo(null); setPreview(null); switched(s); }
    catch (e) {
      if (e instanceof IntegrationError && e.code === "stale_preview") { setPreview(e.extra.preview as SwitchPreview); setProblem("Things changed while you were looking. Check what would happen now."); }
      else { const f = (e as IntegrationError).fields; if (f?.length) setErrors(f.map((x) => ({ ...x, path: x.path.replace(/^\/paid_authorization/, "") }))); setProblem(said(e)); }
    } finally { setBusy(false); }
  }
  const cand = (c: RoleItem["candidates"][number]) => `${shortLabel(c.provider_label)}: ${modeWords(c.mode)}, ${envWords(c.environment)}${c.metered ? ", billed by someone" : ""}`;
  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">{r.label}</h2></div><div className="bd">
      <p className="t">{current ? `Using: ${cand(current)}` : "No connection is chosen yet."}</p>
      {r.candidates.length === 0 && <p role="note">There is no connection that can do this. Add one under Your connections.</p>}
      {others.length > 0 && (
        <fieldset className="sf-group"><legend>{current ? "Use another connection instead" : "Choose a connection"}</legend>
          {others.map((c) => (
            <div className="row" key={c.binding_id}>
              <div className="grow"><div className="t">{cand(c)}</div><div className="s">{c.setup_state === "ready" ? "Set up" : "Not fully set up yet"}{c.authorizations.policies + c.authorizations.grants ? ` · ${c.authorizations.policies + c.authorizations.grants} permission(s) given for it` : ""}</div></div>
              <button className="btn sm" disabled={busy} onClick={() => void look(c.binding_id)} aria-label={`See what would change if you use: ${cand(c)}`}>See what would change</button>
            </div>
          ))}
        </fieldset>
      )}
      {problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}
      {preview && (
        <div role="group" aria-label="What switching would do" className="stopbar-confirm" tabIndex={-1} ref={(el) => el?.focus()}>
          <h3 className="ctx-h">If you switch to {shortLabel(preview.to.provider_label ?? "")}, {modeWords(preview.to.mode ?? "")}</h3>
          {preview.voids.length === 0 ? <p>Nothing you allowed ends.</p> : (
            <><p>These end, because they were given for the connection you are leaving. Nothing follows you to the new one; give them again if you want them:</p>
              <ul>{preview.voids.map((v) => <li key={v.id}>{v.label}</li>)}</ul></>
          )}
          {preview.queued.map((q) => <p key={q.id} className="s">Waiting to go out: {q.consequence}</p>)}
          {preview.consent.carry_over_required && <p className="s">{preview.consent.records} consent record{preview.consent.records === 1 ? "" : "s"} were given through the old connection. They do not carry over unless you say so afterwards.</p>}
          {preview.warnings.includes("setup_needed") && <p role="note">The new connection is not fully set up, so nothing can go through it until it is: {preview.setup.needed.map((n) => n.label.toLowerCase()).join("; ")}.</p>}
          {preview.needs_paid_authorization && preview.paid_authorization_form && (
            <div><p role="note"><strong>Someone bills for this connection.</strong> It is only used if you allow it a spending limit, which you set here.</p>
              <ErrorSummary errors={errors} prefix="paid" />
              <SchemaForm schema={preview.paid_authorization_form} value={paid} onChange={(v) => setPaid(v as Record<string, unknown>)} errors={errors} prefix="paid" disabled={busy} /></div>
          )}
          {preview.metered && !preview.needs_paid_authorization && <p role="note">Someone bills for this connection. You are choosing it for the first time, so no limit is asked for now.</p>}
          <div className="actions"><button className="btn pri" disabled={busy} onClick={() => void confirm()}>Switch</button><button className="btn" disabled={busy} onClick={() => { setTo(null); setPreview(null); }}>Keep things as they are</button></div>
        </div>
      )}
      {r.history.length > 1 && <details><summary className="s">Earlier choices</summary>{r.history.map((h, i) => <p className="s" key={i}>{whenWords(h.at)} · {h.binding_id} · {h.actor.replace("person:", "")}</p>)}</details>}
    </div></div>
  );
}

function Switched({ res, api, d, go, close }: { res: Switched; api: IntegrationsApi; d: Descriptors; go: Go; close: () => void }) {
  const [evidence, setEvidence] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  void d;
  const from = res.role.history.length > 1 ? res.role.history[res.role.history.length - 2].binding_id : "";
  async function carry() {
    setProblem(null);
    try { await api.carryOver(from, res.role.binding_id ?? "", evidence.trim(), newKey()); setMsg("Recorded. Consent given through the old connection now holds for the new one."); }
    catch (e) { setProblem(said(e)); }
  }
  return (
    <div className="card" role="region" aria-label="Switched"><div className="bd">
      <p className="ctx-note" role="status">Switched. {res.voided.length > 0 ? `${res.voided.length} thing${res.voided.length === 1 ? "" : "s"} you allowed for the old connection ${res.voided.length === 1 ? "has" : "have"} ended.` : ""}</p>
      {res.reauthorization_required.length > 0 && <div className="actions"><p className="s">To let Sidekick do those things on its own with the new connection, give them again.</p><button className="btn" onClick={() => go("permissions")}>Go to what Sidekick may do on its own</button></div>}
      {res.consent.carry_over_required && !msg && from && (
        <form className="form sf-form" aria-label="Carry consent over" onSubmit={(e) => { e.preventDefault(); void carry(); }}>
          <div className="sf-field"><label htmlFor="carry-ev">Do your customers' consents still hold for the new connection? Say how you know.</label>
            <input id="carry-ev" value={evidence} maxLength={200} onChange={(e) => setEvidence(e.target.value)} placeholder="For example: same sender address, same business" /></div>
          <div className="actions"><button className="btn" type="submit" disabled={evidence.trim().length < 3}>Their consent still holds</button></div>
        </form>
      )}
      <div aria-live="polite">{msg && <p className="ctx-note">{msg}</p>}{problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}</div>
      <div className="actions"><button className="btn" onClick={close}>Done</button></div>
    </div></div>
  );
}

// ---- paid connections --------------------------------------------------------------------------------------------------

function Paid({ api }: { api: IntegrationsApi }) {
  const [items, setItems] = useState<PaidAuthorization[] | null>(null);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<UiSchema | null>(null);
  const [value, setValue] = useState<Record<string, unknown>>({});
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const load = useCallback(() => { api.paid().then((l) => { setItems(l.items); setError(null); }).catch((e) => setError(said(e))); api.bindings().then((l) => setBindings(l.items)).catch(() => undefined); }, [api]);
  useEffect(load, [load]);
  const metered = bindings.filter((b) => b.metered);
  useEffect(() => {
    if (!adding || form) return;
    api.paidForm().then((r) => { setForm(r.form); setValue(startValue(r.form)); }).catch((e) => setError(said(e)));
  }, [adding, form, api]);
  const name = (id: string) => { const b = bindings.find((x) => x.binding_id === id); return b ? `${shortLabel(b.provider_label)}: ${modeWords(b.mode)}` : id; };
  async function create(ev: React.FormEvent) {
    ev.preventDefault(); if (!form) return;
    const errs = checkSchema(form, value); if (errs.length || !from || !to) { setErrors(errs); return; }
    setBusy(true); setErrors([]);
    try { await api.createPaid({ from_binding_id: from, to_binding_id: to, ...value }, key.current); key.current = newKey(); setAdding(false); load(); }
    catch (e) { const f = (e as IntegrationError).fields; if (f?.length) setErrors(f); setError(said(e)); } finally { setBusy(false); }
  }
  return (
    <>
      <p className="s">A paid connection is one someone bills for. Sidekick uses one only when you switch to it yourself, with a spending limit you set. It is never used as a stand-in when another connection fails.</p>
      {error && <div className="ctx-err" role="alert"><p>{error}</p></div>}
      {!items && !error && <div className="placeholder" role="status">Loading…</div>}
      {items && <div className="card"><div className="bd">
        {items.length === 0 ? <div className="placeholder">You have not allowed any paid connection.</div> : items.map((a) => (
          <div className="row" key={a.authorization_id}>
            <div className="grow"><div className="t">From {name(a.from_binding_id)} to {name(a.to_binding_id)}</div>
              <div className="s">Up to {money(a.cost_cap_minor, a.currency)} ({money(a.spent_minor, a.currency)} used) · ends {new Date(a.expires_at).toLocaleDateString()} · {a.state === "active" ? "In force" : a.state === "revoked" ? "Taken back" : "Ran out"}</div></div>
            {a.state === "active" && <button className="btn sm" onClick={() => void api.revokePaid(a.authorization_id, newKey()).then(load).catch((e) => setError(said(e)))} aria-label={`Take back: from ${name(a.from_binding_id)} to ${name(a.to_binding_id)}`}>Take it back</button>}
          </div>
        ))}
      </div></div>}
      {metered.length > 0 && !adding && <div className="actions"><button className="btn" onClick={() => { setAdding(true); setFrom(bindings.find((b) => b.binding_id !== metered[0].binding_id)?.binding_id ?? ""); setTo(metered[0].binding_id); }}>Allow a paid connection</button></div>}
      {adding && (
        <div className="card"><div className="hd"><h2 className="eyebrow">Allow a paid connection</h2></div><div className="bd">
          <form className="form sf-form" noValidate onSubmit={(e) => void create(e)} aria-label="Allow a paid connection">
            <div className="sf-field"><label htmlFor="pa-from">Instead of</label><select id="pa-from" value={from} onChange={(e) => setFrom(e.target.value)}>{bindings.filter((b) => b.binding_id !== to).map((b) => <option key={b.binding_id} value={b.binding_id}>{name(b.binding_id)}</option>)}</select></div>
            <div className="sf-field"><label htmlFor="pa-to">Use this one</label><select id="pa-to" value={to} onChange={(e) => setTo(e.target.value)}>{metered.map((b) => <option key={b.binding_id} value={b.binding_id}>{name(b.binding_id)}</option>)}</select></div>
            {form && <><ErrorSummary errors={errors} prefix="pa" /><SchemaForm schema={form} value={value} onChange={(v) => setValue(v as Record<string, unknown>)} errors={errors} prefix="pa" disabled={busy} /></>}
            <div className="actions"><button className="btn pri" type="submit" disabled={busy || !form}>Allow it</button><button className="btn" type="button" onClick={() => setAdding(false)}>Cancel</button></div>
          </form>
        </div></div>
      )}
    </>
  );
}
