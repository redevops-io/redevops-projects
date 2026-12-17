import { useCallback, useEffect, useState } from "react";
import { CouldNotLoad } from "../components/CouldNotLoad";
import { Pill } from "../components/Pill";
import { useAutoRetry } from "../hooks/useAutoRetry";
import type { DesktopApi, KeptItem, LocalSettings, Retention } from "../data/desktop";
import type { Section } from "../nav";
import type { Health } from "../data/types";

// Settings for the one person at the installed app. On a hosted deployment Members, Security and Retention belong to its operator; in the
// installed app the person IS the operator, so these tabs show what the app itself reports (agentic_os/projects/local_settings.py): who is
// here, the protections in force, and what is kept on this computer with a way to clear it. Nothing is shown that the app did not report.

export type LocalTab = "Members" | "Security" | "Retention";

/** 1536 -> "1.5 KB": sizes as the Finder writes them (powers of 1000). */
export function bytesWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1000) return `${n} byte${n === 1 ? "" : "s"}`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1000, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i += 1; }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

const TONE: Record<string, Health> = { ok: "ok", warn: "warn", mut: "mut" };

export function LocalSettingsTab({ tab, desktop, go }: { tab: LocalTab; desktop: DesktopApi; go: (s: Section) => void }) {
  const [data, setData] = useState<LocalSettings | null>(null);
  const [broken, setBroken] = useState<unknown>(null);
  const load = useCallback(async () => {
    try { setData(await desktop.settings!()); setBroken(null); } catch (e) { setBroken(e); }
  }, [desktop]);
  useEffect(() => { void load(); }, [load]);
  useAutoRetry(broken !== null && !data, load);

  if (!data) {
    return broken !== null
      ? <CouldNotLoad what={`the ${tab.toLowerCase()} settings`} meaning="so nothing is shown here, which does not mean there is nothing" error={broken} onRetry={() => void load()} />
      : <div className="row" role="status"><div className="grow s">Loading…</div></div>;
  }
  if (tab === "Members") return <Members data={data} go={go} />;
  if (tab === "Security") return <Security data={data} />;
  return <RetentionView retention={data.retention} desktop={desktop} go={go} onChanged={(r) => setData({ ...data, retention: r })} />;
}

function Members({ data, go }: { data: LocalSettings; go: (s: Section) => void }) {
  const p = data.members.person;
  const who = p.full_name ? (p.login ? `${p.full_name} (${p.login})` : p.full_name) : p.login || "This computer's user";
  return (
    <>
      <div className="row">
        <div className="grow"><div className="t">{who}</div><div className="s">You, signed in to this computer</div></div>
        <Pill tone="mut">Owner</Pill>
      </div>
      {data.members.sentences.map((s, i) => <div className="row" key={i}><div className="grow s">{s}</div></div>)}
      {data.members.agents_active > 0 && (
        <div className="row"><div className="grow s">Connected agents are listed under Connections, Agents.</div>
          <button className="btn sm" onClick={() => go("agents")}>Open Agents</button></div>
      )}
    </>
  );
}

function Security({ data }: { data: LocalSettings }) {
  return (
    <>
      {data.security.rows.map((r) => (
        <div className="row" key={r.label}>
          <div className="grow"><div className="t">{r.label}</div><div className="s">{r.detail}</div></div>
          <Pill tone={TONE[r.tone] ?? "mut"}>{r.value}</Pill>
        </div>
      ))}
    </>
  );
}

function RetentionView({ retention, desktop, go, onChanged }: { retention: Retention; desktop: DesktopApi; go: (s: Section) => void; onChanged: (r: Retention) => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  async function clear(it: KeptItem) {
    setBusy(true); setNote(null);
    try {
      const r = await desktop.clearKept!(it.id);
      onChanged(r.retention); setNote({ tone: "ok", text: r.said });
    } catch (e) { setNote({ tone: "bad", text: `Nothing was deleted. ${(e as Error).message || ""}`.trim() }); }
    finally { setBusy(false); setAsking(null); }
  }
  const total = retention.total;
  return (
    <>
      {retention.sentences.map((s, i) => <div className="row" key={`s${i}`}><div className="grow s">{s}</div></div>)}
      <div className="row"><div className="grow"><div className="t">On this computer in all</div></div>
        <span className="s">{total.complete ? "" : "at least "}{bytesWords(total.bytes)}</span></div>
      <div aria-live="polite">{note && <div className={`banner ${note.tone === "bad" ? "bad" : ""}`} role={note.tone === "bad" ? "alert" : "status"}>{note.text}</div>}</div>
      {retention.items.map((it) => (
        <div className="row" key={it.id} style={{ flexWrap: "wrap" }}>
          <div className="grow">
            <div className="t">{it.label}</div>
            <div className="s">{[it.count_words, `${it.complete ? "" : "at least "}${bytesWords(it.bytes)}`, it.where ? `shown in ${it.where}` : ""].filter(Boolean).join(" · ")}</div>
            {it.clear === null && it.kept_because && <div className="s">{it.kept_because}</div>}
          </div>
          {it.clear?.here && asking !== it.id && (
            <button className="btn sm" disabled={busy || it.count === 0} onClick={() => { setNote(null); setAsking(it.id); }}>{it.clear.words}…</button>
          )}
          {it.clear && !it.clear.here && it.clear.section && (
            <button className="btn sm" onClick={() => go(it.clear!.section as Section)}>{it.clear.words}</button>
          )}
          {it.clear && !it.clear.here && !it.clear.section && <span className="s">{it.clear.words}</span>}
          {it.clear?.here && asking === it.id && (
            <div role="group" aria-label={`Confirm: ${it.clear.words}`} style={{ flexBasis: "100%", marginTop: 8 }}>
              <p className="s">{it.clear.warning}</p>
              <div className="actions">
                <button className="btn pri sm" disabled={busy} onClick={() => void clear(it)}>{busy ? "Deleting…" : `Yes, ${it.clear.words.charAt(0).toLowerCase()}${it.clear.words.slice(1)}`}</button>
                <button className="btn sm" disabled={busy} onClick={() => setAsking(null)}>Keep them</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
