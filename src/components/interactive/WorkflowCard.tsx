import { useEffect, useRef, useState } from "react";
import type { DataClient } from "../../data/client";
import type { SidekickContext, ViewQuestion, ViewRef } from "../../data/types";
import { valid, viewCard, closeWorkspace } from "./workflow";
import "./workflow.css";

function recognized(ref?: ViewRef): ref is ViewRef {
  return !!ref && ref.schema === "aos.interactive-view/v1" && ["case", "run"].includes(ref.kind)
    && [ref.view_id, ref.thread_id].every(id => /^[a-f0-9]{32}$/.test(id));
}

type Props = {
  client: DataClient; ctx: SidekickContext; surface: string;
  ask: (text: string, event: ViewQuestion) => void;
  source?: ViewRef; onResume?: () => void;
};

// Restore only the opaque origin from this browser tab. Never cache messages, rows or permission.
export function WorkflowCard({ client, ctx, surface, source, ask, onResume }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const restore = useRef(onResume);
  restore.current = onResume;
  const send = useRef(ask);
  send.current = ask;
  const key = "aos.view." + ctx.projectId + "." + surface;
  const [resume] = useState<ViewRef | undefined>(() => {
    if (source) return;
    try { return JSON.parse(sessionStorage.getItem(key) || "null"); } catch { return; }
  });
  const ref = source || resume;
  const project = ctx.projectId;
  useEffect(() => {
    const el = root.current;
    if (!el || !client.getInteractive || !recognized(ref)) return;
    let active = true;
    let native: string | undefined;
    const read = async () => {
      const view = await client.getInteractive!(ref, project);
      if (!valid(view) || view.view_id !== ref.view_id || view.origin.thread_id !== ref.thread_id) throw Error("Unavailable");
      native = undefined;
      if (view.native_url) {
        const url = new URL(view.native_url);
        const suffix = (ref.kind === "case" ? "/ui/cases/" : "/ui/runs/") + view.origin.ref;
        if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password &&
            !url.search && !url.hash && url.pathname.endsWith(suffix)) native = url.href;
      }
      try { sessionStorage.setItem(key, JSON.stringify({ schema: ref.schema, view_id: ref.view_id, thread_id: ref.thread_id, kind: ref.kind })); }
      catch { /* A disabled storage API never blocks a current read. */ }
      return view;
    };
    const install = () => {
      if (!active) return;
      const route = new URLSearchParams(location.search).get("workflow");
      if (!source && route?.startsWith(ref.view_id + ".")) restore.current?.();
      const label = !source ? "Resume review" : ref.step_id ? "Return to step" : ref.kind === "case" ? "Investigate case" : "Review release";
      el.replaceChildren(viewCard(label, read, {
        route: ref.view_id, initialStep: ref.step_id,
        actions: { native: { label: "Open in source console", run: () => {
          if (native) window.open(native, "_blank", "noopener,noreferrer");
        } } },
        ask: event => send.current(event.question, { ...event, thread_id: ref.thread_id }),
      }));
    };
    if (source) install();
    else void read().then(install, () => { if (active) el.textContent = "Previous review unavailable."; });
    return () => { active = false; const card = el.querySelector("button"); if (card) closeWorkspace(card); el.replaceChildren(); };
  }, [client, key, project, ref, source]);
  return client.getInteractive && recognized(ref) ? <div ref={root} /> : null;
}
