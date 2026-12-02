import { useCallback, useEffect, useRef, useState } from "react";

// A server projection of what needs the person (Today, Attention, Summary, a mission list, an approval's detail), kept true while its
// screen stays open. It is read when the screen opens and again:
//   * whenever what is known about what waits changes (`rev` of the one pending store: data/pending.ts);
//   * on a slow timer while the page is visible, and when the page is returned to (a reminder falls due, a host check changes);
//   * after a failed read, at each of the store's own reads, until one succeeds.
// The newest read wins, so an older answer that arrives late cannot put a decided item back. A failed read keeps what was last read and
// says `failed`: the screen must then not present it as current, and must never present it as "nothing needs you".

export const REFRESH_MS = 30_000;

export interface Live<T> {
  /** what was last read for this `read`, also after a later read failed */
  data: T | null;
  error: unknown;
  /** the latest read failed: `data` (if any) may be out of date */
  failed: boolean;
  /** when `data` was read (client clock), so that old numbers can be said to be old */
  at: number | null;
  reload: () => Promise<void>;
  /** the app's own answer to an action just taken; reads already in flight began before it and are dropped */
  set: (data: T) => void;
}

interface State<T> { of: unknown; data: T | null; error: unknown; failed: boolean; at: number | null }
const empty = <T,>(of: unknown): State<T> => ({ of, data: null, error: null, failed: false, at: null });

/** `read` must be stable (useCallback): a new function is a new thing to read. `null` reads nothing. */
export function useLiveRead<T>(read: (() => Promise<T>) | null, tick: { rev: number; readAt: number | null }, intervalMs = REFRESH_MS): Live<T> {
  const [state, setState] = useState<State<T>>(() => empty<T>(read));
  const seq = useRef(0);
  const inFlight = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const reload = useCallback(async () => {
    if (!read) return;
    const mine = ++seq.current;
    inFlight.current++;
    try {
      const data = await read();
      if (mounted.current && mine === seq.current) setState({ of: read, data, error: null, failed: false, at: Date.now() });
    } catch (error) {
      if (mounted.current && mine === seq.current) setState((s) => ({ of: read, data: s.of === read ? s.data : null, error, failed: true, at: s.of === read ? s.at : null }));
    } finally { inFlight.current--; }
  }, [read]);
  const set = useCallback((data: T) => { seq.current++; setState({ of: read, data, error: null, failed: false, at: Date.now() }); }, [read]);

  useEffect(() => { void reload(); }, [reload]);

  const seenRev = useRef(tick.rev);
  useEffect(() => { if (tick.rev !== seenRev.current) { seenRev.current = tick.rev; void reload(); } }, [tick.rev, reload]);

  const failed = state.of === read && state.failed;
  const seenRead = useRef(tick.readAt);
  useEffect(() => {
    if (tick.readAt === seenRead.current) return;
    seenRead.current = tick.readAt;
    if (failed && inFlight.current === 0) void reload();
  }, [tick.readAt, failed, reload]);

  useEffect(() => {
    if (!read) return;
    const again = () => { if (inFlight.current === 0 && (typeof document === "undefined" || document.visibilityState !== "hidden")) void reload(); };
    const t = intervalMs > 0 ? setInterval(again, intervalMs) : null;
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", again);
    if (typeof window !== "undefined") window.addEventListener("focus", again);
    return () => {
      if (t) clearInterval(t);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", again);
      if (typeof window !== "undefined") window.removeEventListener("focus", again);
    };
  }, [read, reload, intervalMs]);

  const here = state.of === read ? state : empty<T>(read);
  return { data: here.data, error: here.error, failed: here.failed, at: here.at, reload, set };
}
