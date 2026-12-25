export type Urgency = "urgent" | "maybe" | "normal" | "unknown";

// Missing an emergency is far worse than a false alarm, so the bars are low.
// Prism is also more cautious in Indian languages, which pulls real
// emergencies below the usual 0.9.
const URGENT_AT = 0.6;
const MAYBE_AT = 0.2;

/** `probability` is Prism's chance that the note is urgent; null if the check failed. */
export function urgencyFrom(probability: number | null): Urgency {
  if (probability === null || !Number.isFinite(probability)) return "unknown";
  if (probability >= URGENT_AT) return "urgent";
  if (probability >= MAYBE_AT) return "maybe";
  return "normal";
}
