import { useEffect, useRef } from "react";

/** For a screen with its own load function: while the last load has failed, try again on a timer and when the page is returned to,
 *  so the screen recovers by itself once the source answers. */
export const RETRY_MS = 5_000;

export function useAutoRetry(failed: boolean, retry: () => unknown, ms = RETRY_MS): void {
  const latest = useRef(retry);
  latest.current = retry;
  useEffect(() => {
    if (!failed) return;
    const again = () => { if (typeof document === "undefined" || document.visibilityState !== "hidden") void latest.current(); };
    const t = setInterval(again, ms);
    if (typeof window !== "undefined") window.addEventListener("focus", again);
    return () => { clearInterval(t); if (typeof window !== "undefined") window.removeEventListener("focus", again); };
  }, [failed, ms]);
}
