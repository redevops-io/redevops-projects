import { useEffect, useState } from "react";

// What a person is told while Sidekick is working and when it could not answer. The wording follows the real cause: an
// answer that is simply taking long is not the same as a runtime that cannot be reached.

/** After this long without a reply, the panel says it is still working. */
export const STILL_WORKING_AFTER_MS = 8_000;
export const STILL_WORKING = "Still working…";

export function sidekickFailureWords(e: unknown): string {
  const err = e as { status?: number; code?: string } | undefined;
  if (err?.status === 401 || err?.status === 403) return "This deployment did not accept the request. Check your sign-in, then ask again.";
  if (err?.code === "timeout") return "The answer is taking longer than expected, so I stopped waiting. Your question was not lost; ask again in a moment.";
  return "I could not reach the runtime, so I have no answer. Your question was not lost; ask again in a moment.";
}

/** True once a reply has been pending for `after` milliseconds. */
export function useStillWorking(pending: boolean, after = STILL_WORKING_AFTER_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), after);
    return () => clearTimeout(t);
  }, [pending, after]);
  return slow;
}
