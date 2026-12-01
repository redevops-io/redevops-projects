// A failure in words a person can use: what happened, and what they can do. Never the transport's, the parser's or the server
// framework's own text. (A refusal the app itself words, such as why a decision was not accepted, is shown where the action was taken.)
export interface Failure { cause: string; action: string }

const TRY = "Press Try again. If it keeps failing, restart the app from its window (Stop, then Start & open).";

export function describeFailure(e: unknown): Failure {
  const err = e as { status?: number; code?: string; name?: string } | null | undefined;
  const status = typeof err?.status === "number" ? err.status : undefined;
  if (err?.code === "timeout") return { cause: "The app did not answer within 15 seconds.", action: TRY };
  if (err?.code === "unreadable" || err?.name === "SyntaxError") return { cause: "The app's answer could not be read.", action: TRY };
  if (status === 0) return { cause: "The app did not answer. It may have stopped.", action: "Check that the app is running; in its window press Start & open. Then press Try again." };
  if (status === 401) return { cause: "The app did not accept this window's sign-in (error 401).", action: "Open a fresh window from the app's window with Start & open." };
  if (status === 403) return { cause: "The app refused this request (error 403).", action: "Open a fresh window from the app's window with Start & open. If it is still refused, this account may not see this." };
  if (status === 404 || status === 501) return { cause: `This version of the app did not provide it (error ${status}).`, action: "Press Try again. If it stays like this, update or restart the app." };
  if (status !== undefined && status >= 500) return { cause: `The app had an internal error (error ${status}).`, action: TRY };
  if (status !== undefined) return { cause: `The app could not do this (error ${status}).`, action: TRY };
  return { cause: "The app's answer was not what this screen expected.", action: TRY };
}
