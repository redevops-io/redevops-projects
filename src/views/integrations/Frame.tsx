import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pill } from "../../components/Pill";
import { IntegrationError, newKey, toneClass, vocab, whenWords, type Descriptors, type IntegrationsApi, type KillSwitch, type Tone } from "../../data/integrations";
import type { Section } from "../../nav";

// What every integration screen shares: the descriptors (what this installation can do and the words for it), and the control that stops everything.
// Nothing here names a workflow, a provider or a key.
export type Go = (s: Section, item?: string) => void;

export const said = (e: unknown): string => (e instanceof IntegrationError || e instanceof Error ? e.message : "That did not work.");

export function Chip({ d, vocabulary, id }: { d: Descriptors | null; vocabulary: string; id: string }) {
  const t: Tone = vocab(d, vocabulary, id);
  return <span title={t.help || undefined}><Pill tone={toneClass(t.tone)}>{t.label}</Pill></span>;
}

export function Unavailable({ what }: { what: string }) {
  return <div className="card"><div className="bd"><div className="placeholder" role="note">{what} is not available in this installation.</div></div></div>;
}

/** Loads the descriptors once and shows the stop-everything control above whatever the screen is. */
export function Frame({ api, eyebrow, title, children }: { api: IntegrationsApi; eyebrow: string; title: string; children: (d: Descriptors, killRev: number) => ReactNode }) {
  const [d, setD] = useState<Descriptors | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [killRev, setKillRev] = useState(0);
  const load = useCallback(() => { setError(null); api.descriptors().then(setD).catch((e) => setError(said(e))); }, [api]);
  useEffect(load, [load]);
  return (
    <section className="content">
      <div><div className="eyebrow">{eyebrow}</div><h1 className="h">{title}</h1></div>
      {error && <div className="card" role="alert"><div className="bd"><p>{error}</p><button className="btn sm" onClick={load}>Try again</button></div></div>}
      {!d && !error && <div className="placeholder" role="status">Loading…</div>}
      {d && (<>
        {d.features.kill_switch && <StopBar api={api} onChanged={() => setKillRev((n) => n + 1)} />}
        {children(d, killRev)}
      </>)}
    </section>
  );
}

/** "Stop everything": one control, always visible on these screens, confirmed once because it stops work (and so is its undo). */
export function StopBar({ api, onChanged }: { api: IntegrationsApi; onChanged?: () => void }) {
  const [k, setK] = useState<KillSwitch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { api.killSwitch().then((x) => { setK(x); setError(null); }).catch((e) => setError(said(e))); }, [api]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    window.addEventListener("focus", load);
    return () => { clearInterval(t); window.removeEventListener("focus", load); };
  }, [load]);
  useEffect(() => { if (confirming) box.current?.focus(); }, [confirming]);

  async function flip(on: boolean) {
    setBusy(true); setError(null);
    try { setK(await api.setKillSwitch(on, "", key.current)); setConfirming(false); key.current = newKey(); onChanged?.(); }
    catch (e) { setError(said(e)); }
    finally { setBusy(false); }
  }
  if (!k && !error) return null;
  const stopped = !!k?.halted;
  return (
    <section className={`stopbar${stopped ? " on" : ""}`} aria-label="Stop everything">
      <div className="stopbar-line">
        <div className="grow" role="status">
          {k && (stopped
            ? <><strong>Everything is stopped.</strong> Nothing is sent or changed on its own{k.since ? ` (since ${whenWords(k.since)})` : ""}. Things that need you still wait for you.</>
            : <>Sidekick acts on its own only inside what you allowed. {k.affects.active_policies + k.affects.grants > 0 ? `${k.affects.active_policies + k.affects.grants} permission${k.affects.active_policies + k.affects.grants === 1 ? "" : "s"} in use.` : "No permission is in use."}</>)}
        </div>
        {!confirming && k && <button className={`btn${stopped ? "" : " stop"}`} onClick={() => setConfirming(true)} aria-expanded={false}>{stopped ? "Let Sidekick act on its own again" : "Stop everything"}</button>}
      </div>
      {confirming && (
        <div ref={box} tabIndex={-1} role="group" aria-label={stopped ? "Let Sidekick act on its own again?" : "Stop everything now?"} className="stopbar-confirm">
          <p>{stopped ? "Permissions you gave come back as they were. Anything you paused stays paused." : "Nothing will be sent or changed on its own until you switch it back on. Approvals you already gave will not go out."}</p>
          <div className="actions">
            <button className="btn pri" disabled={busy} onClick={() => void flip(!stopped)}>{stopped ? "Yes, let it act again" : "Yes, stop everything"}</button>
            <button className="btn" disabled={busy} onClick={() => setConfirming(false)}>Not now</button>
          </div>
        </div>
      )}
      <div aria-live="polite">{error && <p role="alert" className="ctx-err">{error}</p>}</div>
    </section>
  );
}

export function Pager<T>({ items, empty }: { items: T[]; empty: ReactNode }) { return <>{items.length === 0 ? empty : null}</>; }

/** a provider's name without the account explanation the app puts in brackets after it */
export const shortLabel = (label: string): string => label.replace(/\s*\(.*$/, "");
