import { ArrowRight, Eye, Hand, PenLine, Plus, Server, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { CompanyData, Department, Teammate } from "../api/types.ts";
import { Avatar, Button, CtaCard, Empty, Pill, SectionHeader, Topbar } from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { isOpenTask, POLICY_LABEL } from "../lib/format.ts";
import { DomainsField, domainsText } from "./WebDomains.tsx";

export type CellState = "none" | "member" | "lead";

export function cellState(d: Department, t: Teammate): CellState {
  if (d.leadTeammateId === t.id) return "lead";
  return d.members.some((m) => m.teammateId === t.id) ? "member" : "none";
}

/** Matrix cell cycle: none, member, lead, none. */
export function nextCellState(s: CellState): CellState {
  return s === "none" ? "member" : s === "member" ? "lead" : "none";
}

export interface DepartmentsViewProps {
  data: CompanyData;
  onNewDepartment(): void;
  onDissolve(id: string): Promise<void>;
  onOpenBoard(id: string): void;
  onCycleCell(departmentId: string, teammateId: string, from: CellState): Promise<void>;
  onHire(): void;
  onDesign(): void;
  /** Set the web sites this department's runs may read through the web connection; absent for people who may not. */
  onSaveWebDomains?(departmentId: string, domains: string[]): Promise<void>;
}

/** A department's write policy as a 12px icon in its pill: reads only, drafts on their own, or every write asks. */
const POLICY_ICON: Record<Department["writePolicy"], ReactNode> = {
  readonly: <Eye size={12} />,
  drafts: <PenLine size={12} />,
  ask: <Hand size={12} />,
};

export function DepartmentsView(p: DepartmentsViewProps) {
  const { data } = p;
  const web = data.connections.find((c) => c.kind === "web");
  // A new company starts from two cards; Ask Peter is then the screen's one primary, so the bar's add is ghost.
  const starting = data.departments.length === 0;
  return (
    <>
      <Topbar
        title="Departments"
        subtitle={`${data.company.name} · who sits where, and what each department may touch`}
        right={
          <>
            <Button variant="ghost" onClick={p.onDesign}>
              Ask Peter to design a team
            </Button>
            <Button variant={starting ? "ghost" : "primary"} onClick={p.onNewDepartment}>
              <Plus size={16} />
              <span>Create department</span>
            </Button>
          </>
        }
      />
      <div className="content">
        <div className="company scroll" style={{ gap: 32 }}>
          {starting ? (
            <div className="cta-grid">
              <CtaCard
                layout="tile"
                icon={<Users size={20} />}
                title="Ask Peter to design a team"
                description="Describe what the company needs; Peter drafts departments, teammates and toolboxes for you to accept."
                onClick={p.onDesign}
              />
              <CtaCard
                layout="tile"
                tone="quiet"
                icon={<Plus size={20} />}
                title="Create a department"
                description="Start from a template, pick a lead and members, and set what it may write."
                onClick={p.onNewDepartment}
              />
            </div>
          ) : (
            <div className="depts">
              {data.departments.map((d) => {
                const dt = data.tasks.filter((t) => t.departmentId === d.id);
                return (
                  <div key={d.id} className="card dept card-pad">
                    <h3 className="item-title">{d.name}</h3>
                    <div className="flex flex-wrap gap-1.5">
                      <Pill tone="muted">
                        {POLICY_ICON[d.writePolicy]}
                        {POLICY_LABEL[d.writePolicy]}
                      </Pill>
                      {d.sandbox?.pool ? (
                        <Pill tone="muted">
                          <Server size={12} />
                          {`Runs on ${d.sandbox.pool}`}
                        </Pill>
                      ) : null}
                    </div>
                    <div className="chips">
                      {d.members.map((m) => (
                        <span key={m.teammateId} className="chipmate">
                          <Avatar name={m.name} handle={m.handle} size="s" />
                          <span>
                            {m.name}
                            {m.isLead ? " · lead" : ""}
                          </span>
                        </span>
                      ))}
                      {d.members.length === 0 ? (
                        <span className="text-[12px] text-muted">
                          No teammates yet. Use the matrix below.
                        </span>
                      ) : null}
                    </div>
                    {web ? (
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="text-muted">Web sites</span>
                        {p.onSaveWebDomains ? (
                          <DomainsField
                            label={`${d.name} web sites`}
                            value={d.sandbox?.webDomains}
                            placeholder="as the company's"
                            onSave={(domains) => p.onSaveWebDomains!(d.id, domains)}
                          />
                        ) : (
                          <span>{domainsText(d.sandbox?.webDomains) || "as the company's"}</span>
                        )}
                      </div>
                    ) : null}
                    <div className="dept-foot">
                      <span className="text-muted">
                        {dt.filter((t) => isOpenTask(t.status)).length} open ·{" "}
                        {dt.filter((t) => t.status === "doing").length} running
                      </span>
                      <span className="flex items-center gap-2">
                        <Button size="sm" onClick={() => p.onOpenBoard(d.id)}>
                          <span>Board</span>
                          <ArrowRight size={14} />
                        </Button>
                        <span className="vr" />
                        <Button size="sm" variant="danger" onClick={() => void p.onDissolve(d.id)}>
                          Dissolve
                        </Button>
                      </span>
                    </div>
                  </div>
                );
              })}
              <CtaCard
                layout="tile"
                tone="quiet"
                icon={<Plus size={20} />}
                title="Create a department"
                onClick={p.onNewDepartment}
              />
            </div>
          )}
          <section className="page-section">
            <SectionHeader
              title="Who sits where"
              actions={
                <Button onClick={p.onHire}>
                  <Plus size={14} />
                  <span>Hire a teammate</span>
                </Button>
              }
            />
            {data.teammates.length === 0 || data.departments.length === 0 ? (
              <Empty variant="section">
                Hire a teammate and create a department, then click a cell to seat them: member, then lead,
                then out.
              </Empty>
            ) : (
              <div className="card overflow-x-auto">
                <table className="matrix">
                  <thead>
                    <tr>
                      <th>Teammate</th>
                      {data.departments.map((d) => (
                        <th key={d.id} style={{ textAlign: "center" }}>
                          {d.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.teammates.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <span className="flex items-center gap-2">
                            <Avatar name={t.name} handle={t.handle} size="l" />
                            <span className="font-semibold">{t.name}</span>
                            <span className="role">{t.role}</span>
                          </span>
                        </td>
                        {data.departments.map((d) => {
                          const s = cellState(d, t);
                          return (
                            <td key={d.id} className="cell">
                              <button
                                className={cn("cellbtn", s)}
                                onClick={() => void p.onCycleCell(d.id, t.id, s)}
                                aria-label={`${t.name} in ${d.name}: ${s === "none" ? "not seated" : s}`}
                                title="Click to cycle: member, lead, out"
                              >
                                {s === "lead" ? "Lead" : s === "member" ? "Member" : "—"}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <span className="footnote">
              Policy only narrows: a department policy tightens its members' toolboxes, never widens them.
              {web ? ` Its web sites narrow what ${web.name} reads for its tasks, the same way.` : ""}
            </span>
          </section>
        </div>
      </div>
    </>
  );
}
