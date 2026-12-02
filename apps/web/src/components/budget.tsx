// A budget in words and as a meter, for Costs and Settings. On track reads muted with a neutral fill; amber
// is the 80% alert and red is over budget. Green stays for an agent working.
import { Pill } from "./ui.tsx";

export type BudgetTone = "ok" | "warn" | "bad";

export function budgetTone(percent: number): BudgetTone {
  return percent >= 100 ? "bad" : percent >= 80 ? "warn" : "ok";
}

/** How much of a budget is used: a bar 120px wide (or width), or as wide as its row with full. */
export function Meter({
  percent,
  tone,
  full,
  width = 120,
}: {
  percent: number;
  tone?: BudgetTone;
  full?: boolean;
  width?: number;
}) {
  const pc = Math.max(0, Math.min(100, percent));
  const color = tone === "bad" ? "var(--bad)" : tone === "warn" ? "var(--warn)" : "var(--ink-2)";
  return (
    <div className={full ? "meter meter-lg flex-1" : "meter"} style={full ? undefined : { width }}>
      <div style={{ width: percent > 0 ? `max(3px, ${pc.toFixed(0)}%)` : 0, background: color }} />
    </div>
  );
}

export function BudgetPill({ percent }: { percent: number }) {
  const tone = budgetTone(percent);
  return (
    <Pill tone={tone === "ok" ? "muted" : tone}>
      {tone === "bad" ? "Over budget" : tone === "warn" ? "80% alert" : "On track"}
    </Pill>
  );
}
