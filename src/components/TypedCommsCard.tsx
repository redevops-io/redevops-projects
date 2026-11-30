import type { Descriptors } from "../data/integrations";
import { MODE_WORDS, ENV_WORDS, codeWords } from "../data/integrations";
import { money } from "../data/uiSchema";

// The approval card of a message to a person (`aos.approval-card/external-communication/v1`), written for the person deciding: who gets it (masked), through
// what, what it says, when, what it costs, whether they agreed to be written to, the provider's rules, and what allows this to go. The same facts are always
// also on the card's plain rows; this is the form that puts them where a person looks for them.
export const TYPED_COMMS = "aos.approval-card/external-communication/v1";

interface Typed {
  schema: string; channel?: string; recipient: { display: string }; message: { text: string | null; subject_line: string | null; message_class: string | null; template: { status?: string; required?: boolean } | null };
  binding: { provider: string; mode: string | null; environment: string | null; known?: boolean };
  cost: { estimate_minor: number; currency: string; metered_by: string; estimate_known: boolean };
  window: { applies: boolean; in_window: boolean | null; window_hours: number | null };
  delivery: { not_before_iso: string | null; send: string; quiet_hours: { start: string; end: string; timezone: string } | null; within_quiet_hours: boolean };
  consent: { status: string; reason: string; purpose: string; channel: string };
  provider_policy: { allowed: boolean; code: string; reason?: string };
  standing_authorization: { policy_id: string | null; covered: boolean; code: string | null; shadow?: boolean } | null;
  authorization: { kind: string; approving: string; standing: { policy_id: string | null; covered: boolean; code: string | null; reason: string | null }; shadow_policy_id: string | null };
  blocking: string[]; warnings: string[]; sendable_as_it_stands: boolean;
}

const labelOf = (s: string | null | undefined) => (s ? s.replace(/_/g, " ") : "");

export function isTypedComms(t: unknown): t is Typed {
  return !!t && typeof t === "object" && (t as { schema?: string }).schema === TYPED_COMMS;
}

export function TypedCommsCard({ t, d }: { t: Typed; d?: Descriptors | null }) {
  const channel = d?.channels.find((c) => c.id === t.channel)?.label ?? labelOf(t.channel) ?? "";
  const klass = t.message.message_class ? (d?.message_classes.find((m) => m.id === t.message.message_class)?.label ?? labelOf(t.message.message_class)) : "";
  const cost = !t.cost.estimate_known ? "Not known. The price was not stated, so a spending limit cannot be kept for it."
    : t.cost.estimate_minor === 0 && t.cost.metered_by === "none" ? "Nothing: the provider does not charge for this."
    : `${money(t.cost.estimate_minor, t.cost.currency)}, billed by ${labelOf(t.cost.metered_by)}.`;
  const consent = t.consent.status === "granted" ? `Yes. They agreed to ${labelOf(t.consent.purpose)} messages by ${channel.toLowerCase()}.`
    : t.consent.status === "not_applicable" ? "Not needed: this contacts nobody."
    : `No. ${codeWords(d ?? null, `consent_${t.consent.reason}`).label}.`;
  const when = t.delivery.not_before_iso && t.delivery.send === "scheduled" ? `Not before ${new Date(t.delivery.not_before_iso).toLocaleString()}.` : "As soon as you approve.";
  const windowWords = !t.window.applies ? "This provider has no reply window." : t.window.in_window ? `Inside the ${t.window.window_hours}-hour reply window.` : "Outside the provider's reply window.";
  const rules = t.provider_policy.allowed ? "Allowed." : `Not allowed: ${codeWords(d ?? null, t.provider_policy.code).label}.`;
  const sa = t.authorization.standing;
  const auth = sa.covered ? `A standing permission covers a message like this (${sa.policy_id}), so it would not need you.` : (sa.reason ?? "No standing permission covers it.");
  const rows: { label: string; value: string }[] = [
    { label: "To", value: t.recipient.display },
    { label: "By", value: `${channel}, through ${t.binding.provider.replace(/_/g, " ")} (${MODE_WORDS[t.binding.mode ?? ""] ?? labelOf(t.binding.mode)}, ${ENV_WORDS[t.binding.environment ?? ""] ?? labelOf(t.binding.environment)})` },
    ...(klass ? [{ label: "Kind of message", value: klass }] : []),
    { label: "When it goes", value: when },
    ...(t.delivery.quiet_hours ? [{ label: "Quiet hours", value: `${t.delivery.quiet_hours.start} to ${t.delivery.quiet_hours.end}${t.delivery.within_quiet_hours ? " (it would fall inside them)" : ""}` }] : []),
    { label: "What it costs", value: cost },
    { label: "Their consent", value: consent },
    { label: "The provider's rules", value: `${rules} ${windowWords}` },
    ...(t.message.template && t.message.template.status && t.message.template.status !== "not_required" ? [{ label: "Template", value: labelOf(t.message.template.status) }] : []),
    { label: "What allows this", value: `${t.authorization.kind === "per_action" ? "Your approval of this message only." : labelOf(t.authorization.kind)} ${auth}` },
  ];
  return (
    <div className="typed-card" data-typed="external-communication">
      <figure className="typed-msg">
        <figcaption className="eyebrow">What it says{t.message.subject_line ? ` · Subject: ${t.message.subject_line}` : ""}</figcaption>
        <blockquote>{t.message.text}</blockquote>
      </figure>
      <dl className="typed-facts" aria-label="About this message">
        {rows.map((r) => <div key={r.label} className="typed-row"><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
      </dl>
      {t.blocking.length > 0 && <div className="ctx-err" role="alert"><p>It cannot go as it stands:</p><ul>{t.blocking.map((b) => <li key={b}>{codeWords(d ?? null, b).label}</li>)}</ul></div>}
      {t.warnings.length > 0 && <div className="ctx-warn" role="note"><ul>{t.warnings.map((w) => <li key={w}>{codeWords(d ?? null, w).label}{codeWords(d ?? null, w).help ? `: ${codeWords(d ?? null, w).help}` : ""}</li>)}</ul></div>}
      <p className="s">Everything here is checked again at the moment it is sent.</p>
    </div>
  );
}
