// Setting up a new company (docs/m7.md): the rules of its five steps, apart from their pages. Which step
// comes next, where a set-up left off in this browser, what each connector in the catalog asks a person
// for, and what Peter's draft grants when it is accepted.
import type {
  CreateConnectionInput,
  CreateOpenApiConnectionInput,
  PlannerSettings,
} from "@rosterdock/shared";
import type { CatalogEntry, Connection, Draft, DraftToolbox, Features, PlannerInfo } from "../api/types.ts";
import { stdioListed } from "../views/ConnectionsPanel.tsx";

export type SetupStep = "name" | "purpose" | "tools" | "models" | "team";

export const SETUP_STEPS: readonly { step: SetupStep; label: string }[] = [
  { step: "name", label: "Name" },
  { step: "purpose", label: "What it is for" },
  { step: "tools", label: "Tools" },
  { step: "models", label: "Models" },
  { step: "team", label: "Peter's draft" },
];

const ORDER = SETUP_STEPS.map((s) => s.step);

export function stepAfter(step: SetupStep): SetupStep | null {
  return ORDER[ORDER.indexOf(step) + 1] ?? null;
}

/** The step before. Nothing leads back to the name: the company exists once it has one. */
export function stepBefore(step: SetupStep): SetupStep | null {
  const i = ORDER.indexOf(step);
  return i > 1 ? ORDER[i - 1]! : null;
}

// Where a set-up left off is this browser's to remember, like the company last open: it is nobody else's
// business, and the board has no event to tell.
const SETUP_KEY = "rosterdock.setup";
type Kept = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): Kept | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function keptSteps(kept: Kept | null): Record<string, SetupStep> {
  try {
    const all: unknown = JSON.parse(kept?.getItem(SETUP_KEY) ?? "{}");
    if (!all || typeof all !== "object") return {};
    return Object.fromEntries(
      Object.entries(all).filter((e): e is [string, SetupStep] => ORDER.includes(e[1] as SetupStep)),
    );
  } catch {
    return {};
  }
}

/** The step a company's set-up is at in this browser; null when it has none open. */
export function setupStepOf(companyId: string, kept: Kept | null = browserStorage()): SetupStep | null {
  return keptSteps(kept)[companyId] ?? null;
}

/** Remember the step a company's set-up is at; null once it is finished or set aside for good. */
export function markSetup(
  companyId: string,
  step: SetupStep | null,
  kept: Kept | null = browserStorage(),
): void {
  const all = keptSteps(kept);
  if (step) all[companyId] = step;
  else delete all[companyId];
  try {
    kept?.setItem(SETUP_KEY, JSON.stringify(all));
  } catch {
    // a browser that keeps nothing: the set-up still runs, it only cannot be come back to
  }
}

// A set-up that sends the person to a connector's own site to sign in notes which company it was and when,
// so the way back carries on with that set-up and a sign-in started from Settings does not.
const SIGN_IN_KEY = "rosterdock.setup.signin";
const SIGN_IN_MINUTES = 15;

/** Note that this company's set-up is sending the person off to sign in to a connector. */
export function leftForSignIn(
  companyId: string,
  kept: Kept | null = browserStorage(),
  now: number = Date.now(),
): void {
  try {
    kept?.setItem(SIGN_IN_KEY, JSON.stringify({ companyId, at: now }));
  } catch {
    // a browser that keeps nothing: the person comes back to the company, and its banner leads back in
  }
}

/**
 * Back from signing in to a connector (the board returns to the root with `?oauth=` or `?oauth_error=`):
 * whether the company last open in this browser has a set-up open that sent the person there, not long ago.
 */
export function resumesAfterSignIn(
  search: string,
  kept: Kept | null = browserStorage(),
  now: number = Date.now(),
): boolean {
  const q = new URLSearchParams(search);
  if (!q.has("oauth") && !q.has("oauth_error")) return false;
  try {
    // The key the store keeps the open company under (state/store.tsx).
    const companyId = kept?.getItem("rosterdock.company") ?? null;
    if (!companyId || setupStepOf(companyId, kept) === null) return false;
    const left = JSON.parse(kept?.getItem(SIGN_IN_KEY) ?? "null") as { companyId?: unknown; at?: unknown };
    return (
      left?.companyId === companyId &&
      typeof left.at === "number" &&
      now - left.at >= 0 &&
      now - left.at <= SIGN_IN_MINUTES * 60_000
    );
  } catch {
    // no storage, or something else's text under the key: no set-up to come back to
    return false;
  }
}

/** What a connector asks a person for before it can be added. */
export interface ConnectorAsk {
  /** Why it cannot be added from here yet; null when it can. */
  blocked: string | null;
  /** With a reason: in two or three words, whether this board lacks something or it is added elsewhere. */
  where: string | null;
  /** It is reached over the network, so its address is asked for. */
  address: boolean;
  /** How it lets the board in: a token kept under a name, a sign-in on its own site, or nothing. */
  access: "token" | "signin" | "none";
  /** With a sign-in: the server registers no apps itself, so a person brings the id of one made there. */
  ownApp: boolean;
}

export function connectorAsk(entry: CatalogEntry, features: Features): ConnectorAsk {
  const access = entry.auth === "oauth" ? "signin" : entry.authEnvExample ? "token" : "none";
  const blocked =
    entry.kind === "openapi"
      ? `${entry.name} is added from its OpenAPI file, under Your own, below.`
      : entry.transport === "stdio" &&
          features.stdioCommands &&
          !stdioListed(features.stdioCommands, entry.commandExample ?? "")
        ? `${entry.name} runs as a command inside the board, and its operator has not listed that command (board.stdioCommands on the chart, or ROSTERDOCK_STDIO_COMMANDS).`
        : access === "signin" && !features.oauth
          ? `${entry.name} authorises by OAuth only, and this board has no secret store to keep the tokens in. Its operator turns one on (board.oauth.enabled on the chart, or ROSTERDOCK_SECRET_STORE).`
          : null;
  return {
    blocked,
    where: !blocked ? null : entry.kind === "openapi" ? "Under Your own" : "Not on this board yet",
    address: entry.transport === "http",
    access,
    ownApp: access === "signin" && !!entry.clientSecretEnvExample,
  };
}

/** A connector's answers as a person types them. */
export interface ConnectorForm {
  url: string;
  /** The NAME a token is kept under; never the token. */
  tokenName: string;
  clientId: string;
  /** The NAME the secret of a person's own app is kept under. */
  clientSecretName: string;
}

/** The form as it opens: the catalog's address and names, which the person corrects. */
export function connectorForm(entry: CatalogEntry): ConnectorForm {
  return {
    url: entry.urlExample ?? "",
    tokenName: entry.auth === "oauth" ? "" : (entry.authEnvExample ?? ""),
    clientId: "",
    clientSecretName: "",
  };
}

const ownAppSecretName = (entry: CatalogEntry, form: ConnectorForm): string =>
  form.clientId.trim() ? form.clientSecretName.trim() || (entry.clientSecretEnvExample ?? "") : "";

/** The name a pasted value is kept under: the secret of a person's own app, or the token's; empty for none. */
export function secretNameFor(entry: CatalogEntry, form: ConnectorForm): string {
  return entry.auth === "oauth" ? ownAppSecretName(entry, form) : form.tokenName.trim();
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What is still to fill in, in a sentence; null when the connector can be added. `secret` is a pasted value. */
export function connectorProblem(entry: CatalogEntry, form: ConnectorForm, secret = ""): string | null {
  if (entry.transport === "http") {
    if (!form.url.trim()) return "Give its address.";
    if (!/^https?:\/\/\S+$/i.test(form.url.trim())) return "Its address starts with https:// or http://.";
  }
  if (entry.auth === "oauth") {
    if (entry.clientSecretEnvExample && !form.clientId.trim())
      return `${entry.name} needs the client id of an app you made there.`;
  } else if (form.tokenName.trim() && !ENV_NAME.test(form.tokenName.trim())) {
    return `A token's name is letters, digits and underscores, like ${entry.authEnvExample ?? "ACME_TOKEN"}.`;
  }
  if (secret.trim() && !secretNameFor(entry, form)) return "Give the name the token is kept under.";
  return null;
}

/** The connection the answers make, under the connector's own name, which is what a toolbox names. */
export function connectorRequest(entry: CatalogEntry, form: ConnectorForm): CreateConnectionInput {
  const [command, ...args] = (entry.commandExample ?? "").trim().split(/\s+/).filter(Boolean);
  const stdio = entry.transport === "stdio";
  const signin = entry.auth === "oauth";
  return {
    name: entry.id,
    catalogId: entry.id,
    transport: entry.transport,
    url: stdio ? undefined : form.url.trim() || undefined,
    command: stdio ? command : undefined,
    args: stdio ? args : [],
    authEnvName: signin ? undefined : form.tokenName.trim() || undefined,
    oauth: signin
      ? {
          clientId: form.clientId.trim() || undefined,
          clientSecretEnvName: ownAppSecretName(entry, form) || undefined,
        }
      : undefined,
  };
}

/** The board as a set-up calls it for one company: each a call Settings or the Company page already makes. */
export interface SetupBoard {
  createConnection(input: CreateConnectionInput): Promise<Connection>;
  /** The one call that carries a value: write-only, under its name (`PUT /secrets/:name`). */
  setSecret(name: string, value: string): Promise<unknown>;
  checkConnection(connectionId: string): Promise<Connection>;
  discoverConnection(connectionId: string): Promise<Connection>;
  createOpenApiConnection(input: CreateOpenApiConnectionInput): Promise<Connection>;
  /** Peter drafts the team from what the company is for. */
  proposeOrg(): Promise<Draft>;
  rejectDraft(draftId: string): Promise<Draft>;
}

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Add a connector: null once it is added and answering, or why not. The connection is made first, so a
 * refusal keeps no token; then a pasted value goes under its name, where the board keeps values at all
 * (`keepsSecrets`). A server that needs no sign-in is then asked whether it answers and, when it does, for
 * its tools, so a draft's grants are exact; one that does not answer stays added, and the reason comes back.
 */
export async function addConnector(
  board: SetupBoard,
  entry: CatalogEntry,
  form: ConnectorForm,
  secret: string,
  keepsSecrets: boolean,
): Promise<string | null> {
  try {
    const made = await board.createConnection(connectorRequest(entry, form));
    const name = secretNameFor(entry, form);
    if (keepsSecrets && name && secret.trim()) await board.setSecret(name, secret);
    if (made.oauth || made.kind !== "mcp") return null;
    const checked = await board.checkConnection(made.id);
    if (!checked.lastCheck?.ok) return silent(entry.name, checked);
    await board.discoverConnection(made.id);
    return null;
  } catch (err) {
    return reason(err);
  }
}

/**
 * The connections a person added themselves: not the web, and not made from a connector of the catalog. None
 * until the catalog has loaded, since any of them may yet prove to be a connector's.
 */
export function ownConnections(
  connections: readonly Connection[],
  catalog: readonly CatalogEntry[] | null,
): Connection[] {
  if (!catalog) return [];
  const ids = new Set(catalog.map((e) => e.id));
  return connections.filter(
    (c) => c.kind !== "web" && !(c.catalogId && ids.has(c.catalogId)) && !ids.has(c.name),
  );
}

/** What adding a connection of the person's own came to: whether it exists now, and anything to tell them. */
export interface Added {
  made: boolean;
  /** Why it was not added, or, when it was, why it is not answering yet; null when all is well. */
  note: string | null;
}

const silent = (name: string, c: Connection): string =>
  `${name} is added, but it did not answer (${c.lastCheck?.error ?? "no reason given"}). Check it again in Settings, Connections.`;

/**
 * Add an MCP server of the person's own, by its address or a command the operator allows. One that needs no
 * sign-in is asked whether it answers and, when it does, for its tools; one that does not answer stays added.
 */
export async function addOwnServer(board: SetupBoard, input: CreateConnectionInput): Promise<Added> {
  let made: Connection;
  try {
    made = await board.createConnection(input);
  } catch (err) {
    return { made: false, note: reason(err) };
  }
  try {
    if (made.oauth || made.kind !== "mcp") return { made: true, note: null };
    const checked = await board.checkConnection(made.id);
    if (!checked.lastCheck?.ok) return { made: true, note: silent(input.name, checked) };
    await board.discoverConnection(made.id);
    return { made: true, note: null };
  } catch (err) {
    return { made: true, note: reason(err) };
  }
}

/** Add an API from its OpenAPI file, with the operations the person allowed, and ask whether it answers. */
export async function addOwnApi(board: SetupBoard, input: CreateOpenApiConnectionInput): Promise<Added> {
  let made: Connection;
  try {
    made = await board.createOpenApiConnection(input);
  } catch (err) {
    return { made: false, note: reason(err) };
  }
  try {
    const checked = await board.checkConnection(made.id);
    return { made: true, note: checked.lastCheck?.ok ? null : silent(input.name, checked) };
  } catch (err) {
    return { made: true, note: reason(err) };
  }
}

/**
 * Ask Peter for a draft: null once there is a new one, or why not. The draft that was open is declined only
 * then, so the Company page keeps one open draft, and a failure loses nothing.
 */
export async function askPeterAgain(
  board: SetupBoard,
  open: Pick<Draft, "id"> | null,
): Promise<string | null> {
  try {
    await board.proposeOrg();
    if (open) await board.rejectDraft(open.id);
    return null;
  } catch (err) {
    return reason(err);
  }
}

/**
 * What Peter would plan with if the company chose `via`, before that choice is saved: the board's own answer
 * for the choice it has, and for any other the brain picked when it works here (Automatic: the first that
 * does, in the board's order), or none.
 */
export function plannerPreview(info: PlannerInfo, via: PlannerSettings["via"]): PlannerInfo {
  if (via === info.choice.via) return info;
  const works = info.options.filter((o) => o.available);
  const effective =
    via === "none" ? null : via === "auto" ? works[0]?.kind : works.find((o) => o.kind === via)?.kind;
  return { ...info, choice: { via }, effective: effective ?? null };
}

/** What accepting a draft made, in a sentence that counts one of a thing as one. */
export function createdLine(departments: number, teammates: number): string {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `Created ${count(departments, "department")} and ${count(teammates, "teammate")}.`;
}

/** The draft a set-up waits on: the newest open one that staffs the company. */
export function setupDraft(drafts: readonly Draft[]): Draft | null {
  return (
    drafts
      .filter((d) => d.kind === "org" && d.status === "proposed")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
  );
}

/** One tool a draft names, as accepting it grants it: the connection and what a teammate may do with it. */
export function grantLine(tool: DraftToolbox["tools"][number]): string {
  if (!tool.connection) return `${tool.name} · not connected`;
  return `${tool.connection} · ${tool.mode === "ask" ? "reads, and asks you before it writes" : "reads"}`;
}

/** The tools a draft names that the company has not connected, each once, in the draft's order. */
export function notConnected(draft: Pick<Draft, "toolboxes">): string[] {
  const names = draft.toolboxes.flatMap((b) => b.tools.filter((t) => !t.connection).map((t) => t.name));
  return [...new Set(names)];
}

/** When Peter drafted by his rules instead of with a model, the sentence that says so; null otherwise. */
export function draftedHow(planner: string | null): string | null {
  if (!planner || !planner.startsWith("heuristic")) return null;
  const why = /^heuristic \((.+)\)$/.exec(planner)?.[1];
  return why
    ? `Peter's model gave no draft he could use (${why}), so this one follows his rules and stock roles.`
    : "Peter drafted this by his rules, without a model, so it follows his stock roles.";
}
