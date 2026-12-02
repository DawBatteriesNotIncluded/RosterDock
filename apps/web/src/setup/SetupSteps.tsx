// Setting up a new company (docs/m7.md): the pages of its five steps, in place of the old name dialog. Its
// name, what it is for, the tools it connects, the models it thinks with, then Peter's draft of its
// departments, teammates, personas and tools. Each page is a view over props; SetupPage binds them to the
// board. Everything a step does is something Settings does too, and stays there afterwards.
import { ArrowLeft, Check, Globe, KeyRound, Plug } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type {
  CreateConnectionInput,
  CreateOpenApiConnectionInput,
  PlannerSettings,
} from "@rosterdock/shared";
import type {
  CatalogEntry,
  Company,
  Connection,
  Draft,
  DraftToolbox,
  Features,
  OpenApiScan,
  OrgProposal,
  PlannerInfo,
} from "../api/types.ts";
import {
  Avatar,
  Button,
  CardHeader,
  ChoiceTiles,
  Field,
  FormError,
  Pill,
  Segs,
  Thinking,
  Topbar,
} from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { POLICY_LABEL } from "../lib/format.ts";
import {
  AddMcpForm,
  AddOpenApiForm,
  clientIdHint,
  connectionSummary,
  privateFlag,
} from "../views/ConnectionsPanel.tsx";
import { plannerChoices, plannerHint, plannerLine } from "../views/TeammatesView.tsx";
import {
  connectorAsk,
  connectorForm,
  connectorProblem,
  draftedHow,
  grantLine,
  notConnected,
  ownConnections,
  plannerPreview,
  secretNameFor,
  SETUP_STEPS,
  stepBefore,
  type Added,
  type ConnectorForm,
  type SetupStep,
} from "./setup.ts";

/** The page around every step: what is being set up, where the person is in it, and the way out. */
export function SetupFrame({
  step,
  company,
  onGo,
  onLeave,
  children,
}: {
  step: SetupStep;
  /** Null until the first step has made it. */
  company: Pick<Company, "name"> | null;
  onGo(step: SetupStep): void;
  onLeave(): void;
  children: ReactNode;
}) {
  const at = SETUP_STEPS.findIndex((s) => s.step === step);
  return (
    <>
      <Topbar
        title={company ? `Set up ${company.name}` : "Set up a company"}
        subtitle={`Step ${at + 1} of ${SETUP_STEPS.length}`}
        right={<Button onClick={onLeave}>{company ? "Finish later" : "Cancel"}</Button>}
      />
      <div className="content">
        {/* A new scroller per step, so each step opens at its top however far the last was scrolled. */}
        <div className="company scroll" key={step}>
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5">
            <ol className="flex flex-wrap items-center gap-y-2" aria-label="Set-up steps">
              {SETUP_STEPS.map((s, i) => {
                const current = i === at;
                const done = i < at;
                // The name is settled once the company exists; every other step can be opened from here.
                const reachable = !!company && s.step !== "name" && !current;
                return (
                  <li key={s.step} className="flex items-center">
                    {i ? <span aria-hidden="true" className="mx-1.5 h-px w-4 bg-border" /> : null}
                    <button
                      type="button"
                      disabled={!reachable}
                      aria-current={current ? "step" : undefined}
                      onClick={() => onGo(s.step)}
                      className={cn(
                        "flex items-center gap-2 rounded-[6px] py-1 pr-1.5 text-[13px]",
                        current ? "font-semibold text-ink" : "text-muted",
                        reachable && "hover:text-ink",
                      )}
                    >
                      <span
                        className={cn(
                          "mono flex h-[22px] w-[22px] items-center justify-center rounded-full border text-[11px]",
                          current ? "border-btn bg-btn text-btn-ink" : "border-border bg-surface",
                        )}
                      >
                        {done ? <Check size={12} aria-label="done" /> : i + 1}
                      </span>
                      {s.label}
                    </button>
                  </li>
                );
              })}
            </ol>
            {children}
          </div>
        </div>
      </div>
    </>
  );
}

/** A step's head: what it asks, and a line on why, in the card head every section uses. */
function StepHead({ title, children }: { title: string; children: ReactNode }) {
  return <CardHeader title={title}>{children}</CardHeader>;
}

/** A step's buttons: back on the left, what moves on to the right. */
function StepFoot({ onBack, children }: { onBack?: (() => void) | undefined; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {onBack ? (
        <Button type="button" onClick={onBack}>
          <ArrowLeft size={14} />
          <span>Back</span>
        </Button>
      ) : null}
      <span className="ml-auto flex flex-wrap items-center gap-2">{children}</span>
    </div>
  );
}

function Refusal({ children }: { children: ReactNode }) {
  return <FormError>{children}</FormError>;
}

/** Step 1. The only step that cannot be skipped: it makes the company, with Peter in it. */
export function NameStep({ onCreate }: { onCreate(name: string): Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreate(name.trim());
    } catch {
      // the board's refusal is already on screen
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card card-pad flex flex-col gap-4" onSubmit={submit}>
      <StepHead title="What is the company called?">
        It starts with Peter, its project manager. The next steps tell him what the company is for and what it
        can reach, and he drafts the rest of the team for you to accept.
      </StepHead>
      <Field label="Name">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Acme Studio"
          maxLength={120}
          autoFocus
        />
      </Field>
      <StepFoot>
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          Create and continue
        </Button>
      </StepFoot>
      <span className="hint">
        Starting from a company file instead? Create the company, choose Finish later, and import the file in
        Settings, Templates.
      </span>
    </form>
  );
}

/** Step 2. What the company is for, in the person's words: kept on the company, and Peter's brief. */
export function PurposeStep({
  company,
  saved,
  onSave,
  onSkip,
}: {
  company: Pick<Company, "name">;
  /** What the company already says it is for. */
  saved: string;
  onSave(purpose: string): Promise<void>;
  onSkip(): void;
}) {
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const purpose = text.trim();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (purpose.length < 3) return;
    setBusy(true);
    try {
      await onSave(purpose);
    } catch {
      // the board's refusal is already on screen
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card card-pad flex flex-col gap-4" onSubmit={submit}>
      <StepHead title={`What is ${company.name} for?`}>
        A few sentences in your own words: what it makes or does, for whom, and the work you want done first.
        Peter reads this when he drafts the team, so the departments and personas fit this company and not a
        template.
      </StepHead>
      <Field label="What it is for">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          maxLength={4000}
          placeholder="A small agency that builds automations for its clients: scope each request, build and test the workflow, and report every week what changed and what it saved."
          autoFocus
        />
      </Field>
      <StepFoot>
        <Button type="button" onClick={onSkip}>
          Skip for now
        </Button>
        <Button type="submit" variant="primary" disabled={busy || purpose.length < 3}>
          Save and continue
        </Button>
      </StepFoot>
    </form>
  );
}

/** What the board says about an address it may refuse, in a sentence; null when it has nothing to say. */
function addressNote(url: string, features: Features): string | null {
  if (features.privateDestinations === undefined) return null;
  const flag = privateFlag(url, features.privateDestinations);
  if (flag === "refused")
    return "The board refuses this address: it is not public, and its operator has not listed it (board.privateDestinations on the chart, or ROSTERDOCK_PRIVATE_DESTINATIONS).";
  if (flag === "unless-listed")
    return "This name looks private. The board refuses it if it resolves to a private address its operator has not listed (board.privateDestinations on the chart, or ROSTERDOCK_PRIVATE_DESTINATIONS).";
  return null;
}

/** How a connection the company already has stands, in a few words. */
function connectedLine(c: Connection): string {
  if (c.oauth) return c.oauth.authorizedAt ? "Connected and signed in" : "Added, not signed in yet";
  if (c.kind === "web") return "Connected";
  // The last time it was asked, it did not answer: added, and not yet something a teammate can use.
  if (c.lastCheck && !c.lastCheck.ok) return "Added, not answering yet";
  return c.authEnvName ? `Connected, token kept as ${c.authEnvName}` : "Connected";
}

/** One connector of the catalog: what it is, and a form that asks only for what it needs. */
function ConnectorRow({
  entry,
  connection,
  features,
  startOpen,
  onAdd,
  onSignIn,
}: {
  entry: CatalogEntry;
  /** The company's connection made from it, once there is one. */
  connection: Connection | undefined;
  features: Features;
  startOpen: boolean;
  onAdd: ToolsStepProps["onAdd"];
  onSignIn: ToolsStepProps["onSignIn"];
}) {
  const ask = connectorAsk(entry, features);
  const [open, setOpen] = useState(startOpen);
  const [form, setForm] = useState<ConnectorForm>(() => connectorForm(entry));
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const set = (patch: Partial<ConnectorForm>) => setForm((f) => ({ ...f, ...patch }));
  // Once the connection exists the pasted value has gone where it is kept; this page forgets it.
  const added = connection?.id;
  useEffect(() => {
    if (added) setSecret("");
  }, [added]);
  const problem = connectorProblem(entry, form, secret);
  const secretName = secretNameFor(entry, form);
  const note = ask.address ? addressNote(form.url, features) : null;
  const act = async (fn: () => Promise<string | null>, closes: boolean) => {
    setBusy(true);
    try {
      const why = await fn();
      setRefusal(why);
      if (!why && closes) setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-col gap-2.5 border-t border-border px-[18px] py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="item-title">{entry.name}</span>
        <span className="text-[12px] text-muted">{entry.category}</span>
        <span className="ml-auto flex items-center gap-2">
          {connection ? (
            <>
              <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
                <Check size={13} aria-hidden="true" />
                {connectedLine(connection)}
              </span>
              {connection.oauth && !connection.oauth.authorizedAt ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void act(() => onSignIn(connection), false)}
                >
                  <KeyRound size={13} />
                  <span>Sign in to {entry.name}</span>
                </Button>
              ) : null}
            </>
          ) : ask.blocked ? (
            <Pill tone="muted">{ask.where}</Pill>
          ) : open ? null : (
            <Button size="sm" aria-label={`Connect ${entry.name}`} onClick={() => setOpen(true)}>
              <Plug size={13} />
              <span>Connect</span>
            </Button>
          )}
        </span>
      </div>
      <span className="text-[13px] text-ink-2">{entry.description}</span>
      {!connection && ask.blocked ? <span className="hint">{ask.blocked}</span> : null}
      {!connection && !ask.blocked && open ? (
        <form
          className="flex flex-col gap-3 rounded-[8px] bg-surface-2 px-3.5 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) void act(() => onAdd(entry, form, secret), true);
          }}
        >
          {ask.address ? (
            <Field label="Address">
              <input
                value={form.url}
                onChange={(e) => set({ url: e.target.value })}
                placeholder="https://…/mcp"
                className="mono"
              />
            </Field>
          ) : null}
          {note ? <span className="hint">{note}</span> : null}
          {ask.access === "token" ? (
            <div className="grid2">
              <Field
                label="Kept under the name"
                hint={
                  features.oauth
                    ? "A name, never the token itself. Toolboxes and Settings show only this"
                    : `This board takes no token here: its operator provides it under this name${features.sharedEnvNames?.length ? ` (it shares ${features.sharedEnvNames.join(", ")})` : ""}`
                }
              >
                <input
                  value={form.tokenName}
                  onChange={(e) => set({ tokenName: e.target.value })}
                  className="mono"
                />
              </Field>
              {features.oauth ? (
                <Field
                  label="Token"
                  hint="Goes once into this company's secrets and is never shown again. Leave empty if it is already kept under that name"
                >
                  <input
                    type="password"
                    autoComplete="off"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder="paste the token"
                    className="mono"
                  />
                </Field>
              ) : null}
            </div>
          ) : null}
          {ask.access === "signin" ? (
            <span className="hint">
              You sign in on {entry.name}&apos;s own site once it is added; the board keeps the sign-in, and
              nobody sees it again.
            </span>
          ) : null}
          {ask.ownApp ? (
            <div className="grid2">
              <Field label="Client id" hint={clientIdHint(entry)}>
                <input
                  value={form.clientId}
                  onChange={(e) => set({ clientId: e.target.value })}
                  className="mono"
                />
              </Field>
              <Field
                label="Client secret"
                hint={`If the app has one. Goes once into this company's secrets as ${secretName || entry.clientSecretEnvExample} and is never shown again`}
              >
                <input
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="paste the secret"
                  className="mono"
                />
              </Field>
            </div>
          ) : null}
          {ask.access === "none" && !ask.address ? (
            <span className="hint">It needs nothing from you: the board runs it as its operator allows.</span>
          ) : null}
          {refusal ? <Refusal>{refusal}</Refusal> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {problem ? <span className="hint mr-auto">{problem}</span> : null}
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy || !!problem}>
              Add {entry.name}
            </Button>
          </div>
        </form>
      ) : null}
      {connection && refusal ? <Refusal>{refusal}</Refusal> : null}
    </li>
  );
}

export interface ToolsStepProps {
  connections: Connection[];
  /** The catalog; null until the board has sent it. */
  catalog: CatalogEntry[] | null;
  features: Features;
  /** Each resolves null once done, or with why not, for the row it was asked on. */
  onAddWeb(): Promise<string | null>;
  onAdd(entry: CatalogEntry, form: ConnectorForm, secret: string): Promise<string | null>;
  onSignIn(connection: Connection): Promise<string | null>;
  /** The forms that add a server or an API of the person's own (OwnToolForms, bound to the board). */
  ownForms: ReactNode;
  onBack(): void;
  onContinue(): void;
  /** For headless rendering: the connector whose form starts open. */
  initialOpen?: string;
}

/** A connection the person added themselves: its name, where it is, and a sign-in it still needs. */
function OwnRow({ connection, onSignIn }: { connection: Connection; onSignIn: ToolsStepProps["onSignIn"] }) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <li className="flex flex-col gap-1.5 border-t border-border py-2.5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="item-title mono">{connection.name}</span>
        <span className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <Check size={13} aria-hidden="true" />
            {connectedLine(connection)}
          </span>
          {connection.oauth && !connection.oauth.authorizedAt ? (
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setRefusal(await onSignIn(connection));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <KeyRound size={13} />
              <span>Sign in to {connection.name}</span>
            </Button>
          ) : null}
        </span>
      </div>
      <span className="text-[12px] text-muted">{connectionSummary(connection)}</span>
      {refusal ? <Refusal>{refusal}</Refusal> : null}
    </li>
  );
}

/**
 * The forms for a tool of the person's own, as Settings, Connections has them: an MCP server by its address
 * (or a command the board's operator allows), or an API from its OpenAPI file with the operations to allow.
 */
export function OwnToolForms({
  features,
  onAddServer,
  onAddApi,
  onPreview,
  onSetSecret,
}: {
  features: Features;
  onAddServer(input: CreateConnectionInput): Promise<Added>;
  onAddApi(input: CreateOpenApiConnectionInput): Promise<Added>;
  onPreview(spec: string): Promise<OpenApiScan>;
  /** Sets a pasted value under its name; absent where the board keeps no values. */
  onSetSecret?: ((name: string, value: string) => Promise<boolean>) | undefined;
}) {
  const [kind, setKind] = useState<"mcp" | "openapi">("mcp");
  const [note, setNote] = useState<string | null>(null);
  /** Run an add, say what it came to, and tell the form whether to clear. */
  const add = async (fn: () => Promise<Added>): Promise<boolean> => {
    const done = await fn();
    setNote(done.note);
    return done.made;
  };
  return (
    <div className="flex flex-col gap-4">
      {/* Above the forms, next to the list it is about: why the last one was not added, or is not answering. */}
      {note ? <Refusal>{note}</Refusal> : null}
      <Segs
        label="Kind"
        value={kind}
        onChange={(next) => {
          setKind(next);
          setNote(null);
        }}
        options={[
          { value: "mcp", label: "MCP server" },
          { value: "openapi", label: "OpenAPI service" },
        ]}
      />
      {kind === "mcp" ? (
        <AddMcpForm
          catalog={[]}
          oauthOffered={features.oauth}
          {...(features.stdioCommands ? { stdioCommands: features.stdioCommands } : {})}
          {...(features.privateDestinations ? { privateDestinations: features.privateDestinations } : {})}
          {...(features.companyPrivateDestinations
            ? { ownPrivateDestinations: features.companyPrivateDestinations }
            : {})}
          onCreate={(input) => add(() => onAddServer(input))}
          {...(onSetSecret ? { onSetSecret } : {})}
        />
      ) : (
        <AddOpenApiForm
          {...(features.privateDestinations ? { privateDestinations: features.privateDestinations } : {})}
          {...(features.companyPrivateDestinations
            ? { ownPrivateDestinations: features.companyPrivateDestinations }
            : {})}
          onPreview={onPreview}
          onCreate={(input) => add(() => onAddApi(input))}
          {...(onSetSecret ? { onSetSecret } : {})}
        />
      )}
    </div>
  );
}

/** Step 3. The board's own web connection first, then the catalog, then tools of the person's own. */
export function ToolsStep(p: ToolsStepProps) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const web = p.connections.find((c) => c.kind === "web");
  const madeFrom = (e: CatalogEntry) =>
    p.connections.find((c) => c.kind !== "web" && (c.catalogId === e.id || c.name === e.id));
  const own = ownConnections(p.connections, p.catalog);
  const addWeb = async () => {
    setBusy(true);
    try {
      setRefusal(await p.onAddWeb());
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="card card-pad flex flex-col gap-4">
        <StepHead title="What can the team reach?">
          Connect what the work needs. Peter sees what is connected and gives each teammate only the tools
          their work calls for. Reads run by themselves; anything that writes to a live system waits for you
          in Approvals.
        </StepHead>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] border border-border px-3.5 py-3">
          <Globe size={18} aria-hidden="true" className="text-muted" />
          <div className="flex min-w-[220px] flex-1 flex-col gap-0.5">
            <span className="item-title">The web</span>
            <span className="text-[13px] text-ink-2">
              The board reads public web pages for the teammates who are given it. It only reads, and every
              page is recorded in Activity.
              {p.features.web === false
                ? " This board's operator keeps it off the web, so for now it reads no page."
                : ""}
            </span>
          </div>
          {web ? (
            <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
              <Check size={13} aria-hidden="true" />
              Connected
            </span>
          ) : (
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void addWeb()}>
              Connect the web
            </Button>
          )}
          {refusal ? <Refusal>{refusal}</Refusal> : null}
        </div>
      </div>
      <div className="card flex flex-col">
        <div className="flex flex-col gap-1 px-[18px] pt-4 pb-3">
          <span className="eyebrow">From the catalog</span>
          <span className="hint">
            Each asks only for what it needs. A token goes once into this company&apos;s secrets and is kept
            by name. Everything added in this step is in Settings, Connections afterwards.
          </span>
        </div>
        {p.catalog === null ? (
          <span className="hint px-[18px] pb-4">Asking the board for its catalog…</span>
        ) : (
          <ul className="flex flex-col border-t border-border">
            {p.catalog.map((e) => (
              <ConnectorRow
                key={e.id}
                entry={e}
                connection={madeFrom(e)}
                features={p.features}
                startOpen={p.initialOpen === e.id}
                onAdd={p.onAdd}
                onSignIn={p.onSignIn}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="card card-pad flex flex-col gap-4">
        <CardHeader as="h3" title="Your own">
          A tool that is not in the catalog: an MCP server at an address of your own, or an API described by
          an OpenAPI file, of which you pick the operations teammates may call. Peter can give a teammate
          anything added here, by its name.
        </CardHeader>
        {own.length ? (
          <ul className="flex flex-col">
            {own.map((c) => (
              <OwnRow key={c.id} connection={c} onSignIn={p.onSignIn} />
            ))}
          </ul>
        ) : null}
        {p.ownForms}
      </div>
      <StepFoot onBack={p.onBack}>
        <Button variant="primary" onClick={p.onContinue}>
          Continue
        </Button>
      </StepFoot>
    </div>
  );
}

/** Step 4. What this board thinks with, and which of it Peter plans with. */
export function ModelsStep({
  info,
  error,
  via,
  busy,
  onPick,
  onCheckAgain,
  onBack,
  onContinue,
  ownProviders,
}: {
  /** What the board has and whether each works where it runs; null until it has said. */
  info: PlannerInfo | null;
  error: string | null;
  /** The company's choice of what Peter plans with. */
  via: PlannerSettings["via"];
  busy: boolean;
  onPick(via: PlannerSettings["via"]): void;
  onCheckAgain(): void;
  onBack(): void;
  onContinue(): void;
  /** Settings, Models as it is, for a company that brings its own accounts. */
  ownProviders: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="card card-pad flex flex-col gap-4">
        <StepHead title="What does the team think with?">
          This board&apos;s own models: the Claude Code and Codex CLIs, signed in where the board runs, and an
          Anthropic API key. Teammates run on the CLIs on the board&apos;s workers. Peter plans on the board
          itself, with the one you pick here.
        </StepHead>
        <div className="flex items-center gap-2">
          <span className="text-[13px]">
            {info ? plannerLine(plannerPreview(info, via)) : (error ?? "Asking the board what it has…")}
          </span>
          <Button size="sm" className="ml-auto" disabled={busy} onClick={onCheckAgain}>
            Check again
          </Button>
        </div>
        <ChoiceTiles
          label="What Peter plans with"
          value={via}
          onChange={onPick}
          options={plannerChoices(info, via).map(([value, label]) => {
            const option = info?.options.find((o) => o.kind === value);
            return {
              value,
              label: (
                // Every tile reads the same way down: its name, whether it works here, then the detail.
                <span className="flex min-w-0 flex-col items-start gap-1 self-start">
                  <span className="item-title">{option?.label ?? label}</span>
                  {option ? (
                    <Pill tone="muted">{option.available ? "works here" : "not available here"}</Pill>
                  ) : null}
                  <span className="hint font-normal">{plannerHint(info, value)}</span>
                </span>
              ),
            };
          })}
        />
        <span className="hint">
          Each teammate&apos;s own model is on its page under Teammates once the team exists, Peter&apos;s
          included.
        </span>
      </div>
      <details className="card card-pad">
        <summary className="cursor-pointer text-[14px] font-semibold">Your own model accounts</summary>
        <div className="flex flex-col gap-4 pt-3">
          <span className="hint">
            A company can add its own provider and key here, as in Settings, Models. Teammates do not think
            with them yet: until that is built, every teammate and Peter use this board&apos;s own models.
          </span>
          {ownProviders}
        </div>
      </details>
      <StepFoot onBack={onBack}>
        <Button variant="primary" disabled={busy} onClick={onContinue}>
          Continue
        </Button>
      </StepFoot>
    </div>
  );
}

/** What a department's tools come to when its draft is accepted: each connected one, and each that is not. */
export function DraftGrants({ tools }: { tools: DraftToolbox["tools"] }) {
  if (!tools.length) return <span className="text-[12px] text-muted">No tools named.</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[12px] text-muted">On accept, each gets</span>
      {tools.map((t) => (
        <span
          key={t.name}
          className={cn("tag", !t.connection && "border-dashed text-muted")}
          title={t.connection ? undefined : "Connect it and the draft grants it; nobody gets it until then"}
        >
          {grantLine(t)}
        </span>
      ))}
    </div>
  );
}

/** Peter's draft in full: every department with its people, their personas and what accepting grants. */
export function DraftedTeam({ draft }: { draft: Draft }) {
  const proposal = draft.proposal as OrgProposal;
  const how = draftedHow(draft.planner);
  return (
    <div className="flex flex-col gap-3">
      <span className="text-[13px] leading-[1.55] text-ink-2">{proposal.summary}</span>
      {how ? <span className="hint">{how}</span> : null}
      {proposal.departments.map((d) => (
        <div key={d.name} className="draft-dept" style={{ gap: 10 }}>
          <div className="row">
            <span className="item-title">{d.name}</span>
            <Pill tone="muted">{POLICY_LABEL[d.writePolicy] ?? d.writePolicy}</Pill>
          </div>
          <span className="text-[12px] text-muted">{d.policy}</span>
          <ul className="flex flex-col gap-2">
            {d.teammates.map((t) => (
              <li key={t.name} className="flex items-start gap-2.5">
                <Avatar name={t.name} size="s" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[13px]">
                    <span className="font-semibold">{t.name}</span>
                    <span className="text-muted">
                      {" "}
                      · {t.role}
                      {t.lead ? " · lead" : ""}
                    </span>
                  </span>
                  {t.personaMd.trim() ? (
                    <details>
                      <summary className="cursor-pointer text-[12px] text-muted">
                        The persona Peter wrote
                      </summary>
                      <p className="pt-1 text-[12px] leading-[1.55] whitespace-pre-wrap text-ink-2">
                        {t.personaMd.trim()}
                      </p>
                    </details>
                  ) : t.template ? (
                    <span className="text-[12px] text-muted">Persona from the {t.template} template</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <DraftGrants tools={draft.toolboxes.find((b) => b.department === d.name)?.tools ?? []} />
        </div>
      ))}
    </div>
  );
}

function listed(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Step 5. Peter reads what the company is for and what it has connected, and drafts its team. */
export function TeamStep({
  company,
  purpose,
  connected,
  draft,
  asking,
  accepting,
  refusal,
  onAsk,
  onAccept,
  onGo,
  onFinishWithout,
}: {
  company: Pick<Company, "name">;
  /** What the company is for; empty when the person skipped saying. */
  purpose: string;
  /** The names of the company's connections. */
  connected: string[];
  /** The open draft, once Peter has made one. */
  draft: Draft | null;
  asking: boolean;
  accepting: boolean;
  refusal: string | null;
  onAsk(): void;
  onAccept(): void;
  onGo(step: SetupStep): void;
  /** End the set-up with Peter alone in the company. */
  onFinishWithout(): void;
}) {
  const missing = draft ? notConnected(draft) : [];
  const one = missing.length === 1;
  const it = one ? "it" : "them";
  const back = stepBefore("team")!;
  return (
    <div className="flex flex-col gap-4">
      <div className="card card-pad flex flex-col gap-4">
        <StepHead title="Peter's draft of the team">
          Peter reads what {company.name} is for and what it has connected, and proposes its departments,
          teammates, their personas and their tools. Nothing exists until you accept it, and accepting gives
          each teammate the connected tools their department names.
        </StepHead>
        {asking ? (
          <div className="flex flex-col gap-1">
            <Thinking>Peter is reading what {company.name} is for and drafting its team</Thinking>
            <span className="hint">With a model this takes a minute or two. Keep this page open.</span>
          </div>
        ) : draft ? (
          <>
            <DraftedTeam draft={draft} />
            {missing.length ? (
              <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border px-3.5 py-2.5">
                <span className="min-w-[200px] flex-1 text-[13px] text-ink-2">
                  {listed(missing)} {one ? "is" : "are"} not connected, so nobody gets {it}. Connect {it} now
                  and this draft grants {it}; there is no need to ask Peter again.
                </span>
                <Button size="sm" onClick={() => onGo("tools")}>
                  <Plug size={13} />
                  <span>Connect tools</span>
                </Button>
              </div>
            ) : null}
          </>
        ) : purpose ? (
          <div className="flex flex-col gap-1 text-[13px] text-ink-2">
            <span>
              {connected.length
                ? `He will see ${listed(connected)} as connected.`
                : "Nothing is connected yet, so his draft can name tools but nobody will be granted them."}
            </span>
          </div>
        ) : (
          <span className="text-[13px] text-ink-2">
            Peter drafts from what the company is for, and that is not written yet.
          </span>
        )}
        {refusal ? <Refusal>{refusal}</Refusal> : null}
      </div>
      <StepFoot onBack={asking ? undefined : () => onGo(back)}>
        {asking ? null : draft ? (
          <>
            <Button disabled={accepting} onClick={onAsk}>
              Ask Peter again
            </Button>
            <Button variant="primary" disabled={accepting} onClick={onAccept}>
              Accept and create the team
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onFinishWithout}>Finish without a team</Button>
            {purpose ? (
              <Button variant="primary" onClick={onAsk}>
                Ask Peter for a draft
              </Button>
            ) : (
              <Button variant="primary" onClick={() => onGo("purpose")}>
                Say what it is for
              </Button>
            )}
          </>
        )}
      </StepFoot>
    </div>
  );
}

/** Above a company's pages while its set-up is open in this browser: the way back in. */
export function SetupBanner({
  company,
  step,
  onContinue,
  onDismiss,
}: {
  company: Pick<Company, "name">;
  step: SetupStep;
  onContinue(): void;
  onDismiss(): void;
}) {
  const next: Record<SetupStep, string> = {
    name: "its name",
    purpose: "what it is for",
    tools: "its tools",
    models: "its models",
    team: "Peter's draft of the team",
  };
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-7 py-2.5 text-[13px]"
      role="status"
    >
      <span className="min-w-[220px] flex-1">
        <span className="font-semibold">{company.name} is not set up yet.</span>{" "}
        <span className="text-muted">Next: {next[step]}.</span>
      </span>
      <Button size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
      <Button size="sm" variant="primary" onClick={onContinue}>
        Continue setting up
      </Button>
    </div>
  );
}
