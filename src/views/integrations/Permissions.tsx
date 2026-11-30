import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorSummary, SchemaForm } from "../../components/SchemaForm";
import { codeWords, dateWords, newKey, type Activity, type Binding, type Descriptors, type IntegrationsApi, type Policy, type PolicyEvent, type Usage, whenWords } from "../../data/integrations";
import { checkSchema, money, startValue, type FieldError, type UiSchema } from "../../data/uiSchema";
import { Chip, Frame, Unavailable, said, shortLabel, type Go } from "./Frame";

// "What Sidekick is allowed to do on its own": the standing permissions a person has given (routine messages inside limits, and record changes inside limits),
// how much of each has been used, and what ran under them. A permission never changes in place: changing one gives a new one and ends the old one, and the
// screen says so before it happens. Every word and every choice in the forms comes from the app's descriptors and form schemas.
const label = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? id.replace(/_/g, " ");
const opLabel = (d: Descriptors, op: string) => d.capabilities.find((c) => c.id === op)?.label ?? op.replace(/[._]/g, " ");

export function policyWords(p: Policy, d: Descriptors): string {
  if (p.authority === "terms_grant") return `Make these changes on its own: ${p.operations.map((o) => opLabel(d, o)).join("; ")}.`;
  const classes = (p.message_classes ?? []).map((c) => label(d.message_classes, c).toLowerCase()).join("; ");
  const ch = d.channels.find((c) => c.id === p.channel)?.label ?? p.channel ?? "";
  const who = label(d.recipient_selectors, p.recipient_selector ?? "").toLowerCase();
  return `Send, by ${ch.toLowerCase()}, to ${who}: ${classes}.`;
}
export function limitWords(p: Policy): string {
  const l = p.limits, what = p.authority === "terms_grant" ? "changes" : "messages";
  const spend = l.spend_limit_minor === 0 ? "no spending allowed" : `up to ${money(l.spend_limit_minor, l.currency)} in total (${money(l.spent_minor, l.currency)} used)`;
  return `${l.calls_used} of ${l.max_calls} ${what} used; ${spend}; ends ${dateWords(p.expires_at)}.`;
}

type View = { kind: "list" } | { kind: "new" } | { kind: "change"; id: string };

export function Permissions({ api, item, go, open }: { api: IntegrationsApi; item: string | null; go: Go; open: (item: string | null) => void }) {
  return (
    <Frame api={api} eyebrow="Nothing outside what you allow" title="What Sidekick may do on its own">
      {(d, killRev) => d.features.policies ? <Body api={api} d={d} item={item} go={go} open={open} killRev={killRev} /> : <Unavailable what="Standing permissions" />}
    </Frame>
  );
}

function Body({ api, d, item, go, open, killRev }: { api: IntegrationsApi; d: Descriptors; item: string | null; go: Go; open: (i: string | null) => void; killRev: number }) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [rev, setRev] = useState(0);
  const bump = () => setRev((n) => n + 1);
  if (item) return <Detail api={api} d={d} id={item} go={go} back={() => open(null)} change={() => { setView({ kind: "change", id: item }); }} view={view} onChanged={bump} done={() => setView({ kind: "list" })} killRev={killRev + rev} />;
  if (view.kind === "new") return <NewPermission api={api} d={d} back={() => setView({ kind: "list" })} created={(p) => { setView({ kind: "list" }); open(p.policy_id); }} />;
  return <List api={api} d={d} open={open} add={() => setView({ kind: "new" })} killRev={killRev + rev} onChanged={bump} />;
}

function UsageCard({ usage, d }: { usage: Usage; d: Descriptors }) {
  void d;
  if (usage.groups.length === 0 && usage.needs_reauthorization.length === 0) return null;
  return (
    <div className="card"><div className="hd"><h2 className="eyebrow">How much has been used</h2></div><div className="bd">
      {usage.groups.map((g) => (
        <p key={g.currency}>{g.calls_used} of {g.max_calls} allowed actions used across {g.policies} permission{g.policies === 1 ? "" : "s"}; {g.spend_limit_minor === 0 ? "no spending allowed" : `${money(g.spent_minor, g.currency)} of ${money(g.spend_limit_minor, g.currency)} spent`}.</p>
      ))}
      {usage.expiring_soon.length > 0 && <p role="note">Ending within a week: {usage.expiring_soon.map((x) => `${x.policy_id} (${dateWords(x.expires_at)})`).join(", ")}.</p>}
      {usage.needs_reauthorization.length > 0 && <p role="note">{usage.needs_reauthorization.length} permission{usage.needs_reauthorization.length === 1 ? "" : "s"} allow nothing now because the connection changed. Give {usage.needs_reauthorization.length === 1 ? "it" : "them"} again to use {usage.needs_reauthorization.length === 1 ? "it" : "them"}.</p>}
    </div></div>
  );
}

function List({ api, d, open, add, killRev, onChanged }: { api: IntegrationsApi; d: Descriptors; open: (i: string | null) => void; add: () => void; killRev: number; onChanged: () => void }) {
  const [items, setItems] = useState<Policy[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([api.policies(), api.usage()]).then(([l, u]) => { setItems(l.items); setUsage(u); setError(null); }).catch((e) => setError(said(e)));
  }, [api]);
  useEffect(load, [load, killRev]);
  const live = (items ?? []).filter((p) => !["revoked", "expired"].includes(p.state));
  const ended = (items ?? []).filter((p) => ["revoked", "expired"].includes(p.state));
  const row = (p: Policy) => (
    <div className="row perm-row" key={p.policy_id}>
      <div className="grow">
        <div className="t">{policyWords(p, d)}</div>
        <div className="s">{limitWords(p)}</div>
        <div className="s">Through {shortLabel(p.binding.provider_label)}, {p.binding.mode.replace("_", "-")} · <Chip d={d} vocabulary="policy_state" id={p.state} /></div>
      </div>
      <button className="btn sm" onClick={() => open(p.policy_id)} aria-label={`Open: ${policyWords(p, d)}`}>Open</button>
    </div>
  );
  return (
    <>
      <p className="s">Sidekick sends and changes things only when you approve each one, unless you allow a kind of thing here, with limits you set. Everything below can be taken back at any time.</p>
      {error && <div className="card" role="alert"><div className="bd"><p>{error}</p><button className="btn sm" onClick={load}>Try again</button></div></div>}
      {!items && !error && <div className="placeholder" role="status">Loading…</div>}
      {usage && <UsageCard usage={usage} d={d} />}
      {items && (
        <>
          <div className="actions"><button className="btn pri" onClick={add}>Allow something new</button></div>
          <div className="card"><div className="hd"><h2 className="eyebrow">Allowed now</h2></div><div className="bd">
            {live.length === 0 ? <div className="placeholder">You have not allowed Sidekick to do anything on its own. Every message and change waits for your approval.</div> : live.map(row)}
          </div></div>
          {ended.length > 0 && <div className="card"><div className="hd"><h2 className="eyebrow">Ended</h2></div><div className="bd">{ended.map(row)}</div></div>}
        </>
      )}
      <button className="sr-only" onClick={onChanged} tabIndex={-1} aria-hidden="true">refresh</button>
    </>
  );
}

// ---- a new permission ---------------------------------------------------------------------------------------------

function NewPermission({ api, d, back, created }: { api: IntegrationsApi; d: Descriptors; back: () => void; created: (p: Policy) => void }) {
  const kinds = useMemo(() => [
    ...(d.capabilities.some((c) => c.standing_authority === "standing_policy") ? [{ id: "standing_policy" as const, label: "Send routine messages", help: "For example asking someone for a missing detail. Limited to kinds of message that are safe to send without you." }] : []),
    ...(d.capabilities.some((c) => c.standing_authority === "terms_grant") ? [{ id: "terms_grant" as const, label: "Make changes to my records", help: "For example adding a person to your customer records. Limited to the changes you list." }] : []),
  ], [d]);
  const [authority, setAuthority] = useState<"standing_policy" | "terms_grant">(kinds[0]?.id ?? "standing_policy");
  const [bindings, setBindings] = useState<Binding[] | null>(null);
  const [bid, setBid] = useState("");
  const [form, setForm] = useState<UiSchema | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [value, setValue] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const prefix = "np";

  useEffect(() => { api.bindings().then((l) => setBindings(l.items)).catch((e) => setProblem(said(e))); }, [api]);
  const usable = useMemo(() => (bindings ?? []).filter((b) => {
    const prov = d.providers.find((p) => p.id === b.provider);
    return authority === "standing_policy" ? (prov?.channels.length ?? 0) > 0 : (prov?.channels.length ?? 0) === 0;
  }), [bindings, authority, d]);
  useEffect(() => { if (!usable.find((b) => b.binding_id === bid)) setBid(usable[0]?.binding_id ?? ""); }, [usable]);       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setForm(null); setErrors([]);
    if (!bid) return;
    api.policyForm(bid, authority).then((r) => {
      setForm(r.form); setNotes(r.notes ?? []);
      setValue({ ...startValue(r.form), binding_id: bid });
    }).catch((e) => setProblem(said(e)));
  }, [api, bid, authority]);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!form) return;
    setProblem(null);
    const errs = checkSchema(form, value);
    if (errs.length) { setErrors(errs); return; }
    setErrors([]); setBusy(true);
    try { const r = await api.createPolicy({ ...value, authority }, key.current); key.current = newKey(); created(r.policy); }
    catch (e) { const err = e as { fields?: FieldError[] }; if (err.fields?.length) setErrors(err.fields); setProblem(said(e)); }
    finally { setBusy(false); }
  }

  return (
    <>
      <p><button className="btn sm" onClick={back}>All permissions</button></p>
      <div className="card"><div className="hd"><h2 className="eyebrow">Allow something new</h2></div><div className="bd">
        <form className="form sf-form" noValidate onSubmit={(e) => void submit(e)} aria-label="Allow something new">
          {kinds.length === 0 && <p role="note">Nothing here can run on its own: every message and change needs your approval.</p>}
          {kinds.length > 1 && (
            <fieldset className="sf-group"><legend>What may Sidekick do on its own?</legend>
              {kinds.map((k) => <label key={k.id} className="sf-radio"><input type="radio" name="kind" checked={authority === k.id} onChange={() => setAuthority(k.id)} /><span><strong>{k.label}</strong> <span className="s">{k.help}</span></span></label>)}
            </fieldset>
          )}
          {bindings && usable.length === 0 && kinds.length > 0 && <p role="note">There is no connection for this yet. Add one under Connections first.</p>}
          {usable.length > 0 && (
            <div className="sf-field"><label htmlFor="np-conn">Through which connection</label>
              <select id="np-conn" value={bid} onChange={(e) => setBid(e.target.value)}>
                {usable.map((b) => <option key={b.binding_id} value={b.binding_id}>{shortLabel(b.provider_label)}: {b.mode.replace("_", "-")} ({b.environment === "production" ? "real account" : "test account"})</option>)}
              </select>
            </div>
          )}
          {notes.map((n) => <p key={n} role="note">{n}</p>)}
          {form && <><ErrorSummary errors={errors} prefix={prefix} /><SchemaForm schema={form} value={value} onChange={(v) => setValue(v as Record<string, unknown>)} errors={errors} prefix={prefix} disabled={busy} hide={["binding_id"]} /></>}
          {problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}
          <p className="s">A permission always ends on the date you give, and you can take it back before then. Money is counted in the currency you choose.</p>
          <div className="actions">
            <button className="btn pri" type="submit" disabled={busy || !form}>Allow this</button>
            <button className="btn" type="button" onClick={back}>Cancel</button>
          </div>
        </form>
      </div></div>
    </>
  );
}

// ---- one permission: its state, what ran under it, and what can be done to it -------------------------------------------

function Detail({ api, d, id, go, back, change, view, onChanged, done, killRev }: {
  api: IntegrationsApi; d: Descriptors; id: string; go: Go; back: () => void; change: () => void; view: View; onChanged: () => void; done: () => void; killRev: number;
}) {
  const [p, setP] = useState<Policy | null>(null);
  const [events, setEvents] = useState<PolicyEvent[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"revoke" | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const key = useRef(newKey());
  const load = useCallback(() => {
    api.policy(id).then((r) => { setP(r.policy); setEvents(r.events); setError(null); }).catch((e) => setError(said(e)));
    api.activity(id).then((r) => setActivity(r.items)).catch(() => setActivity([]));
  }, [api, id]);
  useEffect(load, [load, killRev]);

  async function run(f: () => Promise<{ policy: Policy }>, ok: string) {
    setBusy(true); setError(null); setMsg(null);
    try { const r = await f(); setP(r.policy); setMsg(ok); key.current = newKey(); setConfirm(null); onChanged(); load(); }
    catch (e) { setError(said(e)); }
    finally { setBusy(false); }
  }
  if (view.kind === "change" && p) return <Change api={api} d={d} p={p} back={done} changed={(np) => { done(); onChanged(); go("permissions", np.policy_id); }} />;
  const ended = !!p && ["revoked", "expired"].includes(p.state);
  return (
    <>
      <p><button className="btn sm" onClick={back}>All permissions</button></p>
      <div aria-live="polite">{msg && <p className="ctx-note">{msg}</p>}{error && <div className="ctx-err" role="alert"><p>{error}</p></div>}</div>
      {!p && !error && <div className="placeholder" role="status">Loading…</div>}
      {p && (
        <>
          <div className="card"><div className="hd"><h2 className="eyebrow">This permission</h2></div><div className="bd">
            <p className="t">{policyWords(p, d)}</p>
            <p><Chip d={d} vocabulary="policy_state" id={p.state} /> {p.state === "needs_reauthorization" && "The connection changed after you gave this, so it allows nothing. Give it again for the connection as it is now."}</p>
            <table className="facts" aria-label="Details"><tbody>
              <tr><th scope="row">Through</th><td>{shortLabel(p.binding.provider_label)}, {p.binding.mode.replace("_", "-")} ({p.binding.environment === "production" ? "real account" : "test account"})</td></tr>
              <tr><th scope="row">How much</th><td>{limitWords(p)}</td></tr>
              {p.limits.per_action_cap_minor ? <tr><th scope="row">Most for one</th><td>{money(p.limits.per_action_cap_minor, p.limits.currency)}</td></tr> : null}
              {p.quiet_hours && <tr><th scope="row">Quiet hours</th><td>{p.quiet_hours.start} to {p.quiet_hours.end} ({p.quiet_hours.timezone})</td></tr>}
              <tr><th scope="row">Given by</th><td>{p.granted_by.replace("person:", "")}{p.created_at ? `, ${whenWords(p.created_at)}` : ""}</td></tr>
              {p.replaces && <tr><th scope="row">Replaces</th><td>{p.replaces}</td></tr>}
              {p.replaced_by && <tr><th scope="row">Replaced by</th><td><button className="btn sm" onClick={() => go("permissions", p.replaced_by ?? undefined)}>{p.replaced_by}</button></td></tr>}
            </tbody></table>
            {!ended && (
              <div className="actions">
                {p.authority === "standing_policy" && (p.state === "paused"
                  ? <button className="btn" disabled={busy} onClick={() => void run(() => api.resumePolicy(id, key.current), "Resumed.")}>Resume</button>
                  : <button className="btn" disabled={busy} onClick={() => void run(() => api.pausePolicy(id, key.current), "Paused. It allows nothing until you resume it.")}>Pause</button>)}
                {p.authority === "standing_policy" && (p.state === "shadow"
                  ? <button className="btn" disabled={busy} onClick={() => void run(() => api.policyMode(id, "enforce", "turned on from the screen", key.current), "It is on.")}>Turn on</button>
                  : p.state === "active" && <button className="btn" disabled={busy} onClick={() => void run(() => api.policyMode(id, "shadow", "watching only, from the screen", key.current), "Watching only: it records what it would allow and allows nothing.")}>Only watch</button>)}
                <button className="btn" disabled={busy} onClick={change}>Change it</button>
                <button className="btn" disabled={busy} onClick={() => setConfirm("revoke")}>Take it back</button>
              </div>
            )}
            {confirm === "revoke" && (
              <div role="group" aria-label="Take this permission back?" className="stopbar-confirm" tabIndex={-1} ref={(el) => el?.focus()}>
                <p>Taking it back ends it for good. Sidekick will wait for your approval again for these. You can give a new permission later.</p>
                <label className="sf-field">Why (a few words, kept with the record)<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>
                <div className="actions">
                  <button className="btn pri" disabled={busy} onClick={() => void run(() => api.revokePolicy(id, reason.trim() || "taken back on the screen", key.current), "Taken back.")}>Yes, take it back</button>
                  <button className="btn" onClick={() => setConfirm(null)}>Keep it</button>
                </div>
              </div>
            )}
          </div></div>
          <div className="card"><div className="hd"><h2 className="eyebrow">What ran under it</h2></div><div className="bd">
            {activity.length === 0 ? <div className="placeholder">Nothing has run under this yet.</div> : activity.map((a) => (
              <div className="row" key={`${a.effect_id}-${a.at}`}>
                <div className="grow">
                  <div className="t">{a.outcome === "allowed" ? "Went ahead" : a.outcome === "refused" ? "Stopped" : a.outcome === "shadow_allow" ? "Would have gone ahead" : "Would have been stopped"}{a.recipient ? ` · ${a.recipient}` : ""}</div>
                  <div className="s">{whenWords(a.at)}{a.code && a.code !== "ok" ? ` · ${codeWords(d, a.code).label}` : ""}{a.receipt_state ? ` · ${a.receipt_state.replace("_", " ")}` : ""}</div>
                </div>
                <button className="btn sm" onClick={() => go("receipts", a.effect_id)} aria-label={`Open the record from ${whenWords(a.at)}`}>Open the record</button>
              </div>
            ))}
          </div></div>
          <details className="card"><summary className="eyebrow">History</summary><div className="bd">
            {events.map((e) => <p className="s" key={e.seq}>{whenWords(e.at)} · {e.event.replace(/_/g, " ")} · {e.actor.replace("person:", "")}{e.reason ? ` · ${e.reason}` : ""}</p>)}
          </div></details>
          <details className="card"><summary className="eyebrow">Technical details</summary><div className="bd"><pre className="technical" tabIndex={0}>{JSON.stringify({ policy_id: p.policy_id, authority: p.authority, binding: p.binding.binding_id, operations: p.operations }, null, 2)}</pre></div></details>
        </>
      )}
    </>
  );
}

function Change({ api, d, p, back, changed }: { api: IntegrationsApi; d: Descriptors; p: Policy; back: () => void; changed: (p: Policy) => void }) {
  const [form, setForm] = useState<UiSchema | null>(null);
  const [value, setValue] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  useEffect(() => {
    api.policyForm(p.binding.binding_id, p.authority).then((r) => {
      setForm(r.form);
      setValue({ binding_id: p.binding.binding_id, ...(p.authority === "standing_policy" ? { channel: p.channel, recipient_selector: p.recipient_selector, message_classes: p.message_classes } : {}),
        operations: p.operations, max_calls: p.limits.max_calls, spend_limit_minor: p.limits.spend_limit_minor, currency: p.limits.currency, expires_at: p.expires_at, ...(p.quiet_hours ? { quiet_hours: p.quiet_hours } : {}) });
    }).catch((e) => setProblem(said(e)));
  }, [api, p]);
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!form) return;
    const errs = checkSchema(form, value);
    if (errs.length) { setErrors(errs); return; }
    setErrors([]); setBusy(true); setProblem(null);
    try { const { binding_id: _b, ...rest } = value; const r = await api.revisePolicy(p.policy_id, { ...rest, reason: "changed on the screen" }, key.current); changed(r.policy); }
    catch (e) { const err = e as { fields?: FieldError[] }; if (err.fields?.length) setErrors(err.fields); setProblem(said(e)); }
    finally { setBusy(false); }
  }
  return (
    <>
      <p><button className="btn sm" onClick={back}>Back</button></p>
      <div className="card"><div className="hd"><h2 className="eyebrow">Change this permission</h2></div><div className="bd">
        <p role="note">A permission is never changed in place. Saving gives a new permission with what you set below and ends this one. The counts start again from zero.</p>
        <form className="form sf-form" noValidate onSubmit={(e) => void submit(e)} aria-label="Change this permission">
          {form && <><ErrorSummary errors={errors} prefix="chg" /><SchemaForm schema={{ ...form, properties: { ...form.properties, binding_id: { ...(form.properties?.binding_id ?? {}), readOnly: true } } }} value={value} onChange={(v) => setValue(v as Record<string, unknown>)} errors={errors} prefix="chg" disabled={busy} hide={["binding_id"]} /></>}
          {problem && <div className="ctx-err" role="alert"><p>{problem}</p></div>}
          <div className="actions"><button className="btn pri" type="submit" disabled={busy || !form}>Give the new permission and end this one</button><button className="btn" type="button" onClick={back}>Cancel</button></div>
        </form>
      </div></div>
      <p className="s">{d.never_automatic.length > 0 ? `Always needs you, whatever you set: ${d.never_automatic.map((n) => n.label.toLowerCase()).join(", ")}.` : ""}</p>
    </>
  );
}
