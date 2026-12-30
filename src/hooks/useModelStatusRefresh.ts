import { useEffect, useRef } from "react";
import { RETRY_MS } from "./useAutoRetry";

/** For a screen that shows the model status (Settings › Models, Your context, Summary, the Set up card): read the app's OWN status again
 *  (GET /api/model-egress and what the screen reads with it) when the page is returned to (focus, or the tab shown again) and, while the
 *  app's credential store is closed, every `ms` until it opens. Start & open opens the page before the launcher hands the store's key to
 *  the app, so a store opened after the page loaded must show without a reload (B8-01 N-L1). This never asks the model server anything:
 *  whether a model answers is said only by Test. A read still running is not started again. */
export function useModelStatusRefresh(refresh: (() => unknown) | null | undefined, storeClosed: boolean,
  { ms = RETRY_MS, poll }: { ms?: number; /** what the timer reads, when less than `refresh` (only the model status) */ poll?: () => unknown } = {}): void {
  const latest = useRef({ refresh, poll });
  latest.current = { refresh, poll };
  const busy = useRef(false);
  const on = !!refresh;
  useEffect(() => {
    if (!on) return;
    const again = async (which: "refresh" | "poll") => {
      const f = which === "poll" ? latest.current.poll ?? latest.current.refresh : latest.current.refresh;
      if (busy.current || !f) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      busy.current = true;
      try { await f(); } catch { /* the screen says what it could not read */ } finally { busy.current = false; }
    };
    const t = storeClosed ? setInterval(() => void again("poll"), ms) : null;
    const back = () => void again("refresh");
    if (typeof window !== "undefined") window.addEventListener("focus", back);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", back);
    return () => {
      if (t) clearInterval(t);
      if (typeof window !== "undefined") window.removeEventListener("focus", back);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", back);
    };
  }, [on, storeClosed, ms]);
}

/** the store is known to be closed (an app that does not report its store is never polled) */
export const storeClosed = (eg: { credentials?: { available?: boolean } } | null | undefined): boolean => eg?.credentials?.available === false;
