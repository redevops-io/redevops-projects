import { describeFailure } from "../data/failures";

/** A screen, or a part of one, that could not be read: what could not be loaded and what that means for the person, what happened and
 *  what they can do, and a retry. The caller also keeps trying by itself until the source answers. */
export function CouldNotLoad({ what, meaning = "so it is not known whether anything needs you", error, onRetry }: { what: string; meaning?: string; error?: unknown; onRetry: () => void }) {
  const why = error === undefined || error === null ? null : describeFailure(error);
  return (
    <div className="card" role="alert" data-testid="could-not-load">
      <div className="bd">
        <div className="t">Couldn't load {what}, {meaning}.</div>
        {why && <div className="s">What happened: {why.cause}</div>}
        <div className="s">What you can do: {why ? why.action : "Press Try again."} I also keep trying, and this fills in by itself when it can be read.</div>
        <div className="actions"><button className="btn sm" onClick={onRetry}>Try again</button></div>
      </div>
    </div>
  );
}
