/** A screen, or a part of one, that could not be read: it says so in plain words (never the transport's own error text), says what that
 *  means for the person, offers to try again, and the caller keeps trying by itself until the source answers (hooks/useLiveRead.ts). */
export function CouldNotLoad({ what, meaning = "so it is not known whether anything needs you", onRetry }: { what: string; meaning?: string; onRetry: () => void }) {
  return (
    <div className="card" role="alert" data-testid="could-not-load">
      <div className="bd">
        <div className="t">Couldn't load {what}, {meaning}.</div>
        <div className="s">I keep trying, and this fills in by itself when it can be read again.</div>
        <div className="actions"><button className="btn sm" onClick={onRetry}>Try again</button></div>
      </div>
    </div>
  );
}
