import { useState } from "react";
import type { ImportReview, ReviewRow } from "../data/context";
import { keyDecl, valueWords, type Env } from "./ContextShared";

// Save what Sidekick knows to a file, or bring a file from another installation. Imported entries always arrive
// switched off: nothing a file says is used until the person turns it on, one entry at a time.
const STATUS_WORDS: Record<ReviewRow["status"], string> = {
  new: "New", already_here: "Already here", conflicts: "Clashes with one of yours", refused: "Refused",
};
const KIND_WORDS: Record<string, string> = { preference: "Preference", rule: "Rule", convention: "Workflow", objective: "Objective", term: "Your word", note: "Note" };

export function ContextPack({ env, toList }: { env: Env; toList: () => void }) {
  const { api, locked, decl } = env;
  const [error, setError] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [pack, setPack] = useState<unknown>(null);
  const [fileName, setFileName] = useState("");
  const [review, setReview] = useState<ImportReview | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<{ added: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function download() {
    setError(null); setExported(null);
    try {
      const { text, count } = await api.exportPack();
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = "your-context.json"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setExported(`Saved ${count} ${count === 1 ? "entry" : "entries"} to a file named your-context.json in your downloads.`);
    } catch (e) { setError((e as Error).message); }
  }

  function choose(file: File | undefined) {
    setReview(null); setResult(null); setPack(null); setError(null);
    if (!file) return;
    setFileName(file.name);
    const rd = new FileReader();
    rd.onerror = () => setError("That file could not be read.");
    rd.onload = () => {
      let parsed: unknown;
      try { parsed = JSON.parse(String(rd.result)); } catch { setError("That is not a file saved from Your context."); return; }
      setPack(parsed);
      api.reviewImport(parsed).then((r) => {
        setReview(r);
        setPicked(new Set(r.entries.filter((x) => x.status === "new").map((x) => x.index)));
      }).catch((e: Error) => setError(e.message));
    };
    rd.readAsText(file);
  }

  async function apply() {
    if (!review || pack === null) return;
    setBusy(true); setError(null);
    try {
      const r = await api.applyImport(pack, [...picked].sort((a, b) => a - b));
      setResult({ added: r.added, message: r.message }); setReview(null); setPack(null); setFileName("");
      await env.reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const flip = (i: number) => setPicked((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const what = (r: ReviewRow) => (r.kind === "term" ? `“${r.key}” means “${valueWords(r.value)}”` : r.kind === "note" ? r.text : r.kind === "objective" && !r.key ? r.text : `${keyDecl(decl, r.key)?.description ?? r.key.replace(/[_.]/g, " ")}: ${r.text || valueWords(r.value)}`);

  return (
    <div className="ctx-stack">
      <div aria-live="polite">{error && <p role="alert" className="ctx-err">{error}</p>}</div>
      <div className="card"><div className="hd"><h2 className="eyebrow">Save to a file</h2></div><div className="bd">
        <p>Save everything Sidekick knows about how you work to one file, to keep or to bring to another computer. The file is made on this computer and goes nowhere.</p>
        <button className="btn" onClick={() => void download()}>Save to a file</button>
        <div aria-live="polite">{exported && <p className="ctx-note">{exported}</p>}</div>
      </div></div>
      <div className="card"><div className="hd"><h2 className="eyebrow">Bring in a file</h2></div><div className="bd">
        <p className="ctx-warn"><strong>Everything you bring in arrives switched off.</strong> Sidekick uses none of it until you turn each entry on, one by one, under “What Sidekick knows”.</p>
        <div className="form">
          <label>File saved from Your context<input type="file" accept=".json,application/json" disabled={locked} onChange={(e) => choose(e.target.files?.[0])} /></label>
          {fileName && <p className="s">File: {fileName}</p>}
        </div>
        {review && (
          <div>
            <p>{review.count} in the file: {review.new} new, {review.already_here} already here, {review.conflicts} that clash with yours, {review.refused} refused.</p>
            <div className="scroll"><table className="facts" aria-label="What is in the file">
              <thead><tr><th scope="col">Bring in</th><th scope="col">What</th><th scope="col">Kind</th><th scope="col">Reach</th><th scope="col">Result</th></tr></thead>
              <tbody>{review.entries.map((r) => {
                const can = r.status === "new" || r.status === "conflicts";
                return (
                  <tr key={r.index}>
                    <td><input type="checkbox" checked={picked.has(r.index)} disabled={!can || locked} onChange={() => flip(r.index)} aria-label={`Bring in: ${what(r)}`} /></td>
                    <td>{what(r)}</td><td>{KIND_WORDS[r.kind] ?? r.kind}</td><td>{r.scope}</td>
                    <td><strong>{STATUS_WORDS[r.status] ?? r.status}</strong>{r.message ? `. ${r.message}` : ""}</td>
                  </tr>);
              })}</tbody>
            </table></div>
            <p className="ctx-warn">The ones you choose will be added <strong>switched off</strong>.</p>
            <div className="actions">
              <button className="btn pri" disabled={picked.size === 0 || busy || locked} onClick={() => void apply()}>Add {picked.size} {picked.size === 1 ? "entry" : "entries"}, switched off</button>
              <button className="btn" onClick={() => { setReview(null); setPack(null); setFileName(""); }}>Cancel</button>
            </div>
          </div>
        )}
        <div aria-live="polite">{result && (
          <div className="ctx-note">
            <p>Added {result.added} {result.added === 1 ? "entry" : "entries"}, all switched off. {result.message}</p>
            <p>Turn each one on, one by one, to use it. <button className="btn sm" onClick={toList}>Go to what Sidekick knows</button></p>
          </div>)}</div>
      </div></div>
    </div>
  );
}
