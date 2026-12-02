// Client policies: what each project's client lets any teammate do with each
// connection. A matrix of projects by connections; a cell is the cap for that
// pair (or "as granted" to say nothing). Policy only narrows: a cap never
// widens a toolbox. With the web connection, a column of the web sites each
// client lets it read, which narrows the company's list the same way.
import { useState } from "react";
import type { ToolMode } from "@rosterdock/shared";
import type { CompanyData, Project } from "../api/types.ts";
import { Button, CardHeader, Empty, FormError } from "../components/ui.tsx";
import { DomainsField } from "./WebDomains.tsx";

export interface ClientPoliciesPanelProps {
  data: CompanyData;
  canEdit: boolean;
  saveClientPolicy(projectId: string, policy: Project["clientPolicy"]): Promise<void>;
}

export const MODE_LABEL: Record<ToolMode, string> = {
  off: "Off",
  read: "Read only",
  ask: "Reads, writes ask",
};

/** The cell shown for a project and a connection: the cap, or the default, or nothing. */
export function capFor(policy: Project["clientPolicy"], connection: string): ToolMode | "" {
  return policy.caps[connection] ?? "";
}

/** A policy that narrows something: a default, a cap, or a list of web sites. */
export function policyNarrows(policy: Project["clientPolicy"]): boolean {
  return !!(policy.default || Object.keys(policy.caps).length || policy.webDomains?.length);
}

/** The policy with this list of web sites; an empty one says nothing and is dropped. */
export function withWebDomains(policy: Project["clientPolicy"], domains: string[]): Project["clientPolicy"] {
  const { webDomains: _, ...rest } = policy;
  return domains.length ? { ...rest, webDomains: domains } : rest;
}

export function ClientPoliciesPanel(p: ClientPoliciesPanelProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connections = p.data.connections;
  const web = connections.find((c) => c.kind === "web");
  const set = async (
    project: Project,
    patch: (policy: Project["clientPolicy"]) => Project["clientPolicy"],
  ) => {
    setBusy(project.id);
    try {
      await p.saveClientPolicy(project.id, patch(project.clientPolicy));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const select = (
    value: ToolMode | "",
    onChange: (v: ToolMode | "") => void,
    disabled: boolean,
    label: string,
  ) => (
    <select
      className="select"
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(e.target.value as ToolMode | "")}
    >
      <option value="">As granted</option>
      <option value="ask">{MODE_LABEL.ask}</option>
      <option value="read">{MODE_LABEL.read}</option>
      <option value="off">{MODE_LABEL.off}</option>
    </select>
  );
  return (
    <section className="card card-pad flex flex-col gap-3" aria-labelledby="client-policies-title">
      <CardHeader id="client-policies-title" title="Client policies">
        What each project's client allows with each connection. A cap here only narrows a teammate's toolbox;
        it never widens it. "As granted" says nothing. The default applies to connections without a cap.
        {web
          ? ` Web sites narrows what ${web.name} may read for that client's work to these domains and the sites under them; empty says nothing.`
          : ""}
      </CardHeader>
      {error ? <FormError>{error}</FormError> : null}
      {connections.length === 0 ? (
        <Empty variant="section" title="Add a connection first." />
      ) : p.data.projects.length === 0 ? (
        <Empty variant="section" title="No projects yet.">
          Add a project on the Company page and its client gets a row here.
        </Empty>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="costs">
            <thead>
              <tr>
                <th>Project · client</th>
                <th>Default</th>
                {connections.map((c) => (
                  <th key={c.id} className="mono">
                    {c.name}
                  </th>
                ))}
                {web ? <th>Web sites</th> : null}
              </tr>
            </thead>
            <tbody>
              {p.data.projects.map((pr) => (
                <tr key={pr.id}>
                  <td>
                    <span className="font-semibold">{pr.name}</span>
                    <span className="hint"> · {pr.client}</span>
                  </td>
                  <td>
                    {select(
                      pr.clientPolicy.default ?? "",
                      (v) => void set(pr, (pol) => ({ ...pol, default: v === "" ? null : v })),
                      !p.canEdit || busy === pr.id,
                      `${pr.name} default`,
                    )}
                  </td>
                  {connections.map((c) => (
                    <td key={c.id}>
                      {select(
                        capFor(pr.clientPolicy, c.name),
                        (v) =>
                          void set(pr, (pol) => {
                            const caps = { ...pol.caps };
                            if (v === "") delete caps[c.name];
                            else caps[c.name] = v;
                            return { ...pol, caps };
                          }),
                        !p.canEdit || busy === pr.id,
                        `${pr.name} ${c.name}`,
                      )}
                    </td>
                  ))}
                  {web ? (
                    <td>
                      <DomainsField
                        label={`${pr.name} web sites`}
                        value={pr.clientPolicy.webDomains}
                        placeholder="as the company's"
                        disabled={!p.canEdit || busy === pr.id}
                        onSave={(domains) => set(pr, (pol) => withWebDomains(pol, domains))}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.canEdit && p.data.projects.some((pr) => policyNarrows(pr.clientPolicy)) ? (
        <div>
          <Button
            size="sm"
            onClick={() => {
              for (const pr of p.data.projects)
                if (policyNarrows(pr.clientPolicy)) void set(pr, () => ({ default: null, caps: {} }));
            }}
          >
            Clear every cap
          </Button>
        </div>
      ) : null}
    </section>
  );
}
