// Costs: tokens to money for the company over a window. API billing (the
// per-model price table) next to seat billing (per teammate per month), by
// department, model, teammate and project, with the budget and a forecast.
// Peter's own model calls (planning) count with the runs, under him.
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { BudgetWindow, CompanyData, CostReport, MonthlyReport } from "../api/types.ts";
import { BudgetPill, budgetTone, Meter } from "../components/budget.tsx";
import { Avatar, CtaCard, Empty, Segs, Topbar } from "../components/ui.tsx";
import { ENGINE_LABEL } from "../lib/format.ts";
import { fmtTokens } from "./RunPanel.tsx";

export type CostMode = "api" | "seat";

/** A model as Costs names it: the stub's runs by the engine's own name, since they call no model. */
export function modelLabel(model: string): string {
  return model === "stub" ? (ENGINE_LABEL.stub ?? model) : model;
}

/** What a line counts: its runs, and the planning calls a manager made, when there are any. */
export function workCount(line: { runs: number; calls: number }): string {
  const runs = `${line.runs} run${line.runs === 1 ? "" : "s"}`;
  return line.calls ? `${runs} · ${line.calls} planning call${line.calls === 1 ? "" : "s"}` : runs;
}

export function money(minorUnits: number | null, currency: string): string {
  if (minorUnits === null) return "—";
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minorUnits / 100);
  } catch {
    return `${(minorUnits / 100).toFixed(2)} ${currency}`;
  }
}

const WINDOW_LABEL: Record<BudgetWindow, string> = {
  day: "today",
  week: "this week, Monday to today",
  month: "this month",
};
const WINDOW_END: Record<BudgetWindow, string> = { day: "midnight", week: "Sunday", month: "month end" };

/** With no prices, why the money is missing and the one step that fixes it, first on the page. */
function PricesCta({ onOpenSettings }: { onOpenSettings(): void }) {
  return (
    <div className="cta-grid">
      <CtaCard
        layout="row"
        icon={<Plus size={20} />}
        title="Add list prices in Settings"
        description="No prices set yet: tokens are counted, money is not."
        onClick={onOpenSettings}
      />
    </div>
  );
}

/** The page's downloads: the first row of the page, at its right edge, in both the weekly and monthly views. */
function ExportRow({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>;
}

/** A figure counted in tokens, where there is no price to make it money. */
function Tokens({ n }: { n: number }) {
  return (
    <>
      {fmtTokens(n)}
      <span className="text-[13px] font-medium text-muted"> tokens</span>
    </>
  );
}

/** YYYY-MM for a date, UTC. */
/**
 * The last 14 days, oldest first, each with its tokens: the report names only the days that had any, so
 * a company that began today drew one bar across the whole card. Days are UTC, as the board groups them.
 */
export function fourteenDays(
  daily: { day: string; tokens: number; costMinorUnits: number | null }[],
  today: Date = new Date(),
): { day: string; tokens: number; costMinorUnits: number | null }[] {
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (13 - i)));
    const day = d.toISOString().slice(0, 10);
    return daily.find((x) => x.day === day) ?? { day, tokens: 0, costMinorUnits: null };
  });
}

export function monthOf(d: Date = new Date()): string {
  return d.toISOString().slice(0, 7);
}

/** The monthly report: the chargeback table first, then the rest of the month, and the CSVs. */
export function MonthlyView(p: {
  month: string;
  report: MonthlyReport | null;
  error: string | null;
  usageCsvUrl: string;
  chargebackCsvUrl: string;
  onOpenProject(id: string): void;
  /** How many prices the company has set (from the week's report), or null before it loads. */
  pricesSet: number | null;
  onOpenSettings(): void;
}) {
  const r = p.report;
  const exports = (
    <ExportRow>
      <span className="eyebrow">Export</span>
      <a className="btn ghost sm" href={p.chargebackCsvUrl} download>
        Chargeback CSV
      </a>
      <a className="btn ghost sm" href={p.usageCsvUrl} download>
        Usage as CSV
      </a>
    </ExportRow>
  );
  if (!r)
    return (
      <div className="company scroll" style={{ gap: 22 }}>
        {exports}
        <Empty>{p.error ? `Could not load the month: ${p.error}` : "Adding up…"}</Empty>
      </div>
    );
  const cur = r.currency;
  return (
    <div className="company scroll" style={{ gap: 22 }}>
      {exports}
      {p.pricesSet === 0 ? <PricesCta onOpenSettings={p.onOpenSettings} /> : null}
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <div className="card card-pad flex flex-col gap-1.5">
          <span className="eyebrow">API spend in {r.month}</span>
          <span className="t-figure">{money(r.totals.costMinorUnits, cur)}</span>
          <span className="hint">
            {fmtTokens(r.totals.tokens.total)} tokens · {workCount(r.totals)}
          </span>
        </div>
        <div className="card card-pad flex flex-col gap-1.5">
          <span className="eyebrow">Seats for the month</span>
          <span className="t-figure">{money(r.totals.seatMinorUnits, cur)}</span>
          <span className="hint">
            {r.totals.teammates} teammate{r.totals.teammates === 1 ? "" : "s"} on the roster
          </span>
        </div>
      </div>
      <div className="card overflow-hidden p-0">
        <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">
          Chargeback by project
        </div>
        <table className="costs">
          <thead>
            <tr>
              <th>Project</th>
              <th>Tag</th>
              <th className="text-right">Tokens</th>
              <th className="text-right">Cost</th>
            </tr>
          </thead>
          <tbody>
            {r.byProject.map((pr) => (
              <tr key={pr.id} className="cursor-pointer" onClick={() => p.onOpenProject(pr.id)}>
                <td>
                  <button type="button" className="link">
                    {pr.name}
                  </button>{" "}
                  <span className="hint">· {pr.client}</span>
                  <div className="hint">{workCount(pr)}</div>
                </td>
                <td className="mono">{pr.chargebackTag ?? <span className="hint">untagged</span>}</td>
                <td className="mono text-right">{fmtTokens(pr.tokens.total)}</td>
                <td className="mono text-right">{money(pr.costMinorUnits, cur)}</td>
              </tr>
            ))}
            {r.byProject.length === 0 ? (
              <tr>
                <td className="hint" colSpan={4}>
                  No projects yet
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {/* Four cards: four across, or two by two, never three and one left over. */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="card overflow-hidden p-0">
          <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">
            By chargeback tag
          </div>
          <table className="costs">
            <tbody>
              {r.byChargebackTag.map((t) => (
                <tr key={t.tag ?? "-"}>
                  <td>
                    <span className="mono font-semibold">{t.tag ?? "untagged"}</span>
                    <div className="hint">
                      {t.projects} project{t.projects === 1 ? "" : "s"} · {fmtTokens(t.tokens.total)} tokens
                    </div>
                  </td>
                  <td className="mono text-right">{money(t.costMinorUnits, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-hidden p-0">
          <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">By department</div>
          <table className="costs">
            <tbody>
              {r.byDepartment.map((d) => (
                <tr key={d.id ?? "-"}>
                  <td>
                    <span className="font-semibold">{d.name}</span>
                    <div className="hint">
                      {fmtTokens(d.tokens.total)} tokens · seats {money(d.seatMinorUnits, cur)}
                    </div>
                  </td>
                  <td className="mono text-right">{money(d.costMinorUnits, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-hidden p-0">
          <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">By teammate</div>
          <table className="costs">
            <tbody>
              {r.byTeammate.map((t) => (
                <tr key={t.id}>
                  <td>
                    <span className="font-semibold">{t.name}</span>{" "}
                    <span className="hint">
                      · <span className="mono">{modelLabel(t.model)}</span>
                    </span>
                    <div className="hint">
                      {fmtTokens(t.tokens.total)} tokens · {workCount(t)}
                    </div>
                  </td>
                  <td className="mono text-right">{money(t.costMinorUnits, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-hidden p-0">
          <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">By model</div>
          <table className="costs">
            <tbody>
              {r.byModel.map((m) => (
                <tr key={`${m.model} ${m.providerId ?? ""}`}>
                  <td>
                    <span className="mono font-semibold">{modelLabel(m.model)}</span>
                    {m.providerId ? <span className="hint"> · {m.provider}</span> : null}
                    <div className="hint">{fmtTokens(m.tokens.total)} tokens</div>
                  </td>
                  <td className="mono text-right">{money(m.costMinorUnits, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <span className="footnote">
        Priced with the table as it stands now. Seats are the monthly seat price of every teammate on the
        roster, not pro-rated. The chargeback CSV is one line per project and provider; the usage CSV is one
        line per run or planning call.
      </span>
    </div>
  );
}

export interface CostsViewProps {
  data: CompanyData;
  loadCosts(window: BudgetWindow): Promise<CostReport>;
  /** The monthly report for a YYYY-MM (M6). */
  loadMonthly(month: string): Promise<MonthlyReport>;
  usageCsvUrl(window: BudgetWindow): string;
  chargebackCsvUrl(month: string): string;
  /** Server-rendered tests pass the report in; the browser loads it. */
  initial?: CostReport | null;
  initialMonthly?: MonthlyReport | null;
  onOpenTeammate(id: string): void;
  onOpenProject(id: string): void;
  onOpenSettings(): void;
}

export function CostsView(p: CostsViewProps) {
  const [window, setWindow] = useState<BudgetWindow>("week");
  const [mode, setMode] = useState<CostMode>("api");
  const [loaded, setReport] = useState<CostReport | null>(p.initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [monthly, setMonthly] = useState(!!p.initialMonthly);
  const [month, setMonth] = useState(p.initialMonthly?.month ?? monthOf());
  const [monthReport, setMonthReport] = useState<MonthlyReport | null>(p.initialMonthly ?? null);
  const [monthError, setMonthError] = useState<string | null>(null);
  const latestSeq = p.data.events[0]?.seq ?? 0;
  // Only this period's report: another period's numbers never show under this period's labels.
  const report = loaded?.window === window ? loaded : null;

  useEffect(() => {
    if (!monthly) return;
    setMonthError(null);
    let alive = true;
    p.loadMonthly(month)
      .then((r) => alive && setMonthReport(r))
      .catch((err: Error) => alive && setMonthError(err.message));
    return () => {
      alive = false;
    };
  }, [monthly, month, latestSeq, p.loadMonthly]);

  useEffect(() => {
    setError(null);
    let alive = true;
    p.loadCosts(window)
      .then((r) => alive && setReport(r))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // A new event (a run finished, a price changed) refreshes the report.
  }, [window, latestSeq, p.loadCosts]);

  // The period is a filter: it sits beside the title and scrolls sideways when the bar is narrow, so the
  // title and the billing toggle keep their room. The monthly report's month sits beside it.
  const period = (
    <>
      <Segs<BudgetWindow | "monthly">
        label="Period"
        value={monthly ? "monthly" : window}
        onChange={(v) => {
          if (v === "monthly") return setMonthly(true);
          setMonthly(false);
          setWindow(v);
        }}
        options={[
          { value: "day", label: "Today" },
          { value: "week", label: "This week" },
          { value: "month", label: "This month" },
          { value: "monthly", label: "Monthly report" },
        ]}
      />
      {monthly ? (
        <input
          type="month"
          className="select mono"
          value={month}
          max={monthOf()}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          aria-label="Month"
        />
      ) : null}
    </>
  );
  const billing = (
    <Segs
      label="Billing"
      value={mode}
      onChange={setMode}
      options={[
        { value: "api", label: "API billing" },
        { value: "seat", label: "Seat billing" },
      ]}
    />
  );
  // The weekly view's download; the monthly view has its own two.
  const exports = (
    <ExportRow>
      <a className="btn ghost sm" href={p.usageCsvUrl(window)} download>
        Export CSV
      </a>
    </ExportRow>
  );

  if (monthly) {
    return (
      <>
        <Topbar title="Costs" subtitle={`${p.data.company.name} · ${month}`} left={period} right={billing} />
        <div className="content">
          <MonthlyView
            month={month}
            report={monthReport?.month === month ? monthReport : null}
            error={monthError}
            usageCsvUrl={`${p.usageCsvUrl("month").split("?")[0]}?month=${month}`}
            chargebackCsvUrl={p.chargebackCsvUrl(month)}
            onOpenProject={p.onOpenProject}
            pricesSet={loaded?.prices ?? null}
            onOpenSettings={p.onOpenSettings}
          />
        </div>
      </>
    );
  }

  if (!report) {
    return (
      <>
        <Topbar
          title="Costs"
          subtitle={`${p.data.company.name} · ${WINDOW_LABEL[window]}`}
          left={period}
          right={billing}
        />
        <div className="content">
          <div className="company scroll" style={{ gap: 22 }}>
            {exports}
            <Empty>{error ? `Could not load costs: ${error}` : "Adding up…"}</Empty>
          </div>
        </div>
      </>
    );
  }

  const cur = report.currency;
  const val = (line: { costMinorUnits: number | null; seatMinorUnits?: number }) =>
    mode === "api" ? line.costMinorUnits : (line.seatMinorUnits ?? 0);
  const spend = mode === "api" ? report.totals.costMinorUnits : report.totals.seatMinorUnits;
  const otherWay = mode === "api" ? report.totals.seatMinorUnits : report.totals.costMinorUnits;
  const forecast = mode === "api" ? report.forecast.costMinorUnits : report.forecast.seatMinorUnits;
  const budget = report.budget;
  const maxDay = Math.max(1, ...report.daily.map((d) => d.tokens));
  // Without department budgets the meter and pill columns would stand empty, pushing the money off the right edge.
  const anyDeptBudget = report.byDepartment.some((d) => d.budget);
  const teammateOf = (id: string) => p.data.teammates.find((t) => t.id === id);
  // Money forecast past the token budget: the figure turns red and the card says so in words.
  const overrun = forecast !== null && !!budget && report.forecast.tokens > budget.tokensLimit;
  // A headline card's label, figure and foot sit on rows shared across the row of cards, so the figures stay
  // level when one label wraps (the budget's, beside its pill).
  const headline = "card card-pad row-span-3 grid grid-rows-subgrid gap-1.5";

  const card = (
    label: string,
    big: React.ReactNode,
    foot: React.ReactNode,
    bigStyle?: React.CSSProperties,
  ) => (
    <div className={headline}>
      <span className="eyebrow">{label}</span>
      <span className="t-figure whitespace-nowrap" style={bigStyle}>
        {big}
      </span>
      <span className="hint">{foot}</span>
    </div>
  );

  return (
    <>
      <Topbar
        title="Costs"
        subtitle={`${p.data.company.name} · ${WINDOW_LABEL[window]}`}
        left={period}
        right={billing}
      />
      <div className="content">
        <div className="company scroll" style={{ gap: 22 }}>
          {exports}
          {report.prices === 0 ? <PricesCta onOpenSettings={p.onOpenSettings} /> : null}
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            {card(
              "Spend so far",
              spend === null ? <Tokens n={report.totals.tokens.total} /> : money(spend, cur),
              `${fmtTokens(report.totals.tokens.total)} tokens · ${workCount(report.totals)} · ${report.byTeammate.length} teammate${report.byTeammate.length === 1 ? "" : "s"}`,
            )}
            {budget ? (
              <div className={headline}>
                <span className="flex items-start justify-between gap-2">
                  <span className="eyebrow">Budget · {budget.window}</span>
                  {/* The pill overhangs the eyebrow's first line rather than making the row taller. */}
                  <span className="-my-[3px] flex shrink-0">
                    <BudgetPill percent={budget.percent} />
                  </span>
                </span>
                <span className="t-figure whitespace-nowrap">
                  <Tokens n={budget.tokensLimit} />
                </span>
                <span className="flex items-center gap-2.5">
                  <Meter full percent={budget.percent} tone={budgetTone(budget.percent)} />
                  <span className="whitespace-nowrap text-[13px] text-ink-2">{budget.percent}% used</span>
                </span>
              </div>
            ) : (
              card("Budget", "None", "Set a company budget in Settings for alerts at 80% and 100%.")
            )}
            {card(
              `Forecast to ${WINDOW_END[window]}`,
              forecast === null ? <Tokens n={report.forecast.tokens} /> : money(forecast, cur),
              <span className="flex flex-col gap-0.5">
                <span>
                  {mode === "seat"
                    ? "Seats cost the same however much they run."
                    : forecast === null
                      ? "No per-token prices yet."
                      : `At this pace · ${fmtTokens(report.forecast.tokens)} tokens`}
                </span>
                {overrun ? (
                  <span className="font-semibold text-bad-ink">Will exceed budget at this pace</span>
                ) : null}
              </span>,
              overrun ? { color: "var(--bad)" } : undefined,
            )}
            {card(
              "If billed the other way",
              money(otherWay, cur),
              mode === "api" ? "Same work on subscription seats" : "Same work on API tokens",
            )}
          </div>

          {report.daily.length ? (
            <div className="card flex flex-col gap-2 px-[18px] py-3.5">
              <span className="eyebrow">Last 14 days · tokens per day</span>
              {/* A baseline, the busiest day's mark and its figure at the top: a bar reads without hovering,
                  and a quiet day is a gap on the baseline. */}
              <div
                className="relative flex items-end gap-1.5 border-b border-[var(--faint)]"
                style={{ height: 88 }}
              >
                <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-[var(--border)]" />
                <span className="mono absolute left-0 top-1 z-[1] text-[11px] text-muted">
                  {fmtTokens(maxDay)}
                </span>
                {fourteenDays(report.daily).map((d) => (
                  <div
                    key={d.day}
                    title={`${d.day}: ${fmtTokens(d.tokens)} tokens${d.costMinorUnits !== null ? ` · ${money(d.costMinorUnits, cur)}` : ""}`}
                    className="relative flex-1 rounded-t-sm"
                    style={{
                      height: d.tokens ? `${Math.max(4, (d.tokens / maxDay) * 100)}%` : 0,
                      background: d.tokens ? "var(--ink-2)" : undefined,
                      minWidth: 6,
                    }}
                  />
                ))}
              </div>
              <div className="flex justify-between text-[11px] text-muted">
                <span className="mono">{fourteenDays(report.daily)[0]!.day}</span>
                <span>today</span>
              </div>
            </div>
          ) : null}

          {/* Side by side only when the department table (name, 120px meter, money, budget pill) fits its
              card; narrower, the two cards stack. */}
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))" }}>
            <div className="card overflow-hidden p-0">
              <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">
                By department
              </div>
              <div className="overflow-x-auto">
                <table className="costs">
                  <tbody>
                    {report.byDepartment.map((d) => (
                      <tr key={d.id ?? "none"}>
                        <td>
                          <span className="font-semibold">{d.name}</span>
                          <div className="hint">
                            {d.teammates} teammate{d.teammates === 1 ? "" : "s"} · {fmtTokens(d.tokens.total)}{" "}
                            tokens
                          </div>
                        </td>
                        {anyDeptBudget ? (
                          <td>
                            {d.budget ? (
                              <Meter percent={d.budget.percent} tone={budgetTone(d.budget.percent)} />
                            ) : null}
                          </td>
                        ) : null}
                        <td className="mono text-right">
                          {money(val(d), cur)}
                          {d.budget ? (
                            <div className="hint">of {fmtTokens(d.budget.tokensLimit)} tokens</div>
                          ) : null}
                        </td>
                        {anyDeptBudget ? (
                          <td className="text-right">
                            {d.budget ? <BudgetPill percent={d.budget.percent} /> : null}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {report.byDepartment.length === 0 ? (
                      <tr>
                        <td className="hint" colSpan={anyDeptBudget ? 4 : 2}>
                          No departments yet
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
            {/* With no lines and no prices (the CTA above says so), there is nothing to show under it. */}
            {(mode === "api" ? report.byModel : report.bySeat).length || report.prices > 0 ? (
              <div className="card overflow-hidden p-0">
                <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">
                  By {mode === "api" ? "model" : "seat"}
                </div>
                <table className="costs">
                  <tbody>
                    {mode === "api"
                      ? report.byModel.map((m) => (
                          <tr key={`${m.model} ${m.providerId ?? ""}`}>
                            <td>
                              <span className="mono font-semibold">{modelLabel(m.model)}</span>
                              {m.providerId ? <span className="hint"> · {m.provider}</span> : null}
                              <div className="hint">
                                {m.teammates} teammate{m.teammates === 1 ? "" : "s"} ·{" "}
                                {fmtTokens(m.tokens.total)} tokens · {workCount(m)}
                              </div>
                            </td>
                            <td className="mono text-right">{money(m.costMinorUnits, cur)}</td>
                          </tr>
                        ))
                      : report.bySeat.map((s) => (
                          <tr key={s.key}>
                            <td>
                              <span className="font-semibold">{s.key}</span>
                              <div className="hint">
                                {s.teammates} seat{s.teammates === 1 ? "" : "s"}
                              </div>
                            </td>
                            <td className="mono text-right">{money(s.seatMinorUnits, cur)}</td>
                          </tr>
                        ))}
                    {report.prices > 0 ? (
                      <tr>
                        <td className="hint" colSpan={2}>
                          {`${report.prices} price${report.prices === 1 ? "" : "s"} set. `}
                          <button type="button" className="link text-[12px]" onClick={p.onOpenSettings}>
                            Model prices in Settings
                          </button>
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          {report.byProvider.some((x) => x.id !== null) ? (
            <div className="card overflow-hidden p-0">
              <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">By provider</div>
              <table className="costs">
                <tbody>
                  {report.byProvider.map((x) => (
                    <tr key={x.id ?? "board"}>
                      <td>
                        <span className="font-semibold">{x.name}</span>
                        <div className="hint">
                          {fmtTokens(x.tokens.total)} tokens · {workCount(x)}
                        </div>
                      </td>
                      <td className="mono text-right">{money(x.costMinorUnits, cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="card overflow-hidden p-0">
            <div className="flex items-center justify-between border-b border-[var(--border-soft)] px-[18px] py-3.5">
              <span className="eyebrow">By teammate</span>
              <span className="hint">Click a row to open the teammate</span>
            </div>
            <div className="overflow-x-auto">
              <table className="costs" style={{ minWidth: 720 }}>
                <thead>
                  <tr>
                    <th className="sticky-start">Teammate</th>
                    <th>{mode === "api" ? "Model" : "Engine"}</th>
                    <th className="text-right">Input</th>
                    <th className="text-right">Output</th>
                    <th className="text-right">Cached</th>
                    <th className="text-right">Runs</th>
                    <th className="sticky-end text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byTeammate.map((m) => {
                    const t = teammateOf(m.id);
                    return (
                      <tr key={m.id} className="cursor-pointer" onClick={() => p.onOpenTeammate(m.id)}>
                        <td className="sticky-start">
                          <span className="inline-flex items-center gap-2">
                            <Avatar name={m.name} handle={m.handle} />
                            <span>
                              <button type="button" className="link">
                                {m.name}
                              </button>
                              {m.departmentName ? <span className="hint"> · {m.departmentName}</span> : null}
                            </span>
                          </span>
                        </td>
                        <td className={mode === "api" ? "mono" : undefined}>
                          {mode === "api"
                            ? modelLabel(m.model)
                            : (ENGINE_LABEL[t?.engine ?? m.engine] ?? t?.engine ?? m.engine)}
                        </td>
                        <td className="mono text-right">{fmtTokens(m.tokens.input)}</td>
                        <td className="mono text-right">{fmtTokens(m.tokens.output)}</td>
                        <td className="mono text-right">
                          {fmtTokens(m.tokens.cacheRead + m.tokens.cacheWrite)}
                        </td>
                        <td className="mono text-right">
                          {m.runs}
                          {m.calls ? (
                            <div className="hint font-sans">
                              {m.calls} planning call{m.calls === 1 ? "" : "s"}
                            </div>
                          ) : null}
                        </td>
                        <td className="sticky-end mono text-right">{money(val(m), cur)}</td>
                      </tr>
                    );
                  })}
                  {report.byTeammate.length === 0 ? (
                    <tr>
                      <td className="hint" colSpan={7}>
                        No teammates yet
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card overflow-hidden p-0">
            <div className="eyebrow border-b border-[var(--border-soft)] px-[18px] py-3.5">By project</div>
            <table className="costs">
              <tbody>
                {report.byProject.map((pr) => (
                  <tr key={pr.id} className="cursor-pointer" onClick={() => p.onOpenProject(pr.id)}>
                    <td>
                      <button type="button" className="link">
                        {pr.name}
                      </button>{" "}
                      <span className="hint">· {pr.client}</span>
                      <div className="hint">
                        {fmtTokens(pr.tokens.total)} tokens · {workCount(pr)}
                      </div>
                    </td>
                    <td className="mono text-right">
                      {money(mode === "api" ? pr.costMinorUnits : null, cur)}
                    </td>
                  </tr>
                ))}
                {report.byProject.length === 0 ? (
                  <tr>
                    <td className="hint">No projects yet</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <span className="footnote">
            Prices are per million tokens in the company currency; seats are per teammate per month, pro-rated
            to the window. Cost lines show a dash when a model has no per-token price.
          </span>
        </div>
      </div>
    </>
  );
}
