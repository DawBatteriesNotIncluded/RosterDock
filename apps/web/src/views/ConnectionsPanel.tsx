// Connections: the external systems this company can reach, on the Settings
// page. Add one from the catalog, by URL or command, or from an OpenAPI spec
// with an allowlist; discover its tools; flip a tool between read and write;
// confirm a tool only the server calls read-only; switch it off; remove it.
// Credentials are env var NAMES, never values; a connection may instead
// authorise by OAuth, when the board has a secret store, and its tokens live
// there. The web connection is the board's own fetch: added here once, with
// the company's list of web domains on its card.
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Hand,
  KeyRound,
  Plug,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { CreateConnectionInput, CreateOpenApiConnectionInput } from "@rosterdock/shared";
import {
  isAddress,
  nameListed,
  parsePrivateDestinations,
  refuseDestination,
  type PrivateDestinations,
} from "@rosterdock/shared/address";
import type {
  CatalogEntry,
  CompanySecret,
  Connection,
  ConnectionTool,
  Features,
  OpenApiScan,
} from "../api/types.ts";
import { Button, CardHeader, Empty, Field, FormError, Pill, Segs, Tip } from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { relativeTime } from "../lib/format.ts";
import { DomainsField, domainsPhrase, parseDomains, webDomainsOf } from "./WebDomains.tsx";

export interface ConnectionsPanelProps {
  connections: Connection[];
  canEdit: boolean;
  loadCatalog(): Promise<CatalogEntry[]>;
  createConnection(input: CreateConnectionInput): Promise<Connection>;
  previewOpenApi(spec: string): Promise<OpenApiScan>;
  createOpenApiConnection(input: CreateOpenApiConnectionInput): Promise<Connection>;
  updateConnection(
    id: string,
    input: {
      enabled?: boolean;
      tools?: { name: string; write?: boolean; off?: boolean }[];
      /** The web connection's list of web domains; empty for any public site. */
      domains?: string[] | null;
    },
  ): Promise<Connection>;
  discoverConnection(id: string): Promise<Connection>;
  checkConnection(id: string): Promise<Connection>;
  deleteConnection(id: string): Promise<void>;
  /** Where to send the browser to authorise; the panel goes there. */
  startOAuth(id: string): Promise<{ url: string }>;
  /** What the board offers; without a secret store there is no OAuth and no secrets set from here. */
  features?: Features;
  /** Company secrets: names only. Setting one sends the value write-only to the board's secret store. */
  loadSecrets?(): Promise<CompanySecret[]>;
  setSecret?(name: string, value: string): Promise<CompanySecret>;
  deleteSecret?(name: string): Promise<void>;
  /** For headless rendering. */
  initialCatalog?: CatalogEntry[];
  /** The company's id, which the operator names to give it a private destination of its own. */
  companyId?: string;
}

/** How a connection authenticates, in one phrase. */
export function credentialLine(c: Connection): string {
  if (c.oauth) {
    const secret = c.oauth.clientSecretEnvName ? ` · secret by name: ${c.oauth.clientSecretEnvName}` : "";
    return c.oauth.authorizedAt
      ? `OAuth · authorised ${relativeTime(c.oauth.authorizedAt)}${secret}`
      : `OAuth · not authorised yet${secret}`;
  }
  return c.authEnvName ? `by name: ${c.authEnvName}` : "no credential";
}

/** The last health check as one line, or null before the first. */
export function checkLine(c: Connection): string | null {
  const k = c.lastCheck;
  if (!k) return null;
  const when = relativeTime(k.at);
  if (!k.ok) return `Check failed ${when}: ${k.error ?? "no answer"}`;
  // Nothing is asked of the web connection: the board reads the web itself, or its operator keeps it off.
  if (c.kind === "web") return `Checked ${when} · the board reads the web`;
  const parts = [`Checked ${when} · answered in ${k.latencyMs} ms`];
  if (c.kind === "mcp") {
    parts.push(`${k.tools.seen} tool${k.tools.seen === 1 ? "" : "s"} listed`);
    if (k.tools.extra.length) parts.push(`${k.tools.extra.length} new: ${k.tools.extra.join(", ")}`);
    if (k.tools.missing.length) parts.push(`${k.tools.missing.length} gone: ${k.tools.missing.join(", ")}`);
  }
  return parts.join(" · ");
}

/**
 * The tools only the server calls read-only: neither their names nor the catalog say they read, so they are
 * writes, and each call waits for approval, until a person confirms them. A tool switched off waits for nothing.
 */
export function heldReads(c: Connection): ConnectionTool[] {
  return c.tools.filter((t) => t.source === "unconfirmed" && t.write && !t.off);
}

/** Confirming tools as reads: a person's classification of each, which discovery keeps. */
export function confirmAsRead(names: string[]): { tools: { name: string; write: boolean }[] } {
  return { tools: names.map((name) => ({ name, write: false })) };
}

/** What classified a tool, for its tooltip. */
function sourceNote(t: ConnectionTool): string {
  if (t.source === "person") return "set by a person";
  if (t.source === "unconfirmed")
    return "only the server calls it read-only; a write until a person confirms it";
  return t.source;
}

export function connectionSummary(c: Connection): string {
  if (c.kind === "web")
    return `Web · the board's own fetch · reads ${domainsPhrase(webDomainsOf(c))}${c.tools.some((t) => t.off) ? " · fetch switched off" : ""}`;
  const reads = c.tools.filter((t) => !t.write && !t.off).length;
  const writes = c.tools.filter((t) => t.write && !t.off).length;
  const off = c.tools.filter((t) => t.off).length;
  const where = c.kind === "openapi" ? c.url : c.transport === "stdio" ? c.command : c.url;
  return `${c.kind === "openapi" ? "OpenAPI" : c.transport === "stdio" ? "MCP · stdio" : "MCP · http"} · ${where ?? "?"} · ${reads} ${reads === 1 ? "read" : "reads"}, ${writes} ${writes === 1 ? "write" : "writes"}${off ? `, ${off} off` : ""}${c.discoveredAt ? ` · discovered ${relativeTime(c.discoveredAt)}` : c.kind === "mcp" ? " · not discovered yet" : ""}`;
}

function SecretValueField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange(v: string): void;
}) {
  return (
    <Field
      label={`Value for ${name}`}
      hint="Optional. Goes into this company's secrets under that name and is never shown again; leave empty for a name the board shares, or set it later under Secrets"
    >
      <input
        type="password"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="paste the token"
        className="mono"
        style={{ width: 220 }}
      />
    </Field>
  );
}

/** Whether the board runs this typed command line: the same as a line it lists, or that line's start before a final `*`. */
export function stdioListed(lines: readonly string[], typed: string): boolean {
  const given = typed.trim().split(/\s+/).filter(Boolean);
  return lines.some((line) => {
    const listed = line.trim().split(/\s+/);
    const more = listed.at(-1) === "*";
    const fixed = more ? listed.slice(0, -1) : listed;
    return (
      (more ? given.length >= fixed.length : given.length === fixed.length) &&
      fixed.every((token, i) => given[i] === token)
    );
  });
}

// Names that usually lead inside a network. Only resolving one tells, which the board does and the browser
// cannot, so for a name the flag says what would happen, not that it will.
const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".svc", ".cluster.local"];

/**
 * What the board will do with a URL's host, as far as the browser can tell, by the board's own rules
 * (@rosterdock/shared/address): `refused`, an address it does not take and the operator's list does not
 * cover; `unless-listed`, a name that looks private and no entry names, so it is refused if it resolves to a
 * private address outside the listed ranges; null, nothing to say.
 */
export function privateFlag(url: string, listed: readonly string[]): "refused" | "unless-listed" | null {
  let host: string;
  try {
    host = new URL(url).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "");
  } catch {
    return null;
  }
  if (!host) return null;
  // The board read every entry at boot; one this page cannot read is left out, not the whole list.
  const allow: PrivateDestinations = { names: [], ranges: [], entries: [] };
  for (const entry of listed) {
    try {
      const one = parsePrivateDestinations(entry);
      allow.names.push(...one.names);
      allow.ranges.push(...one.ranges);
    } catch {
      // not one the board would have started with
    }
  }
  if (isAddress(host)) return refuseDestination(host, allow) ? "refused" : null;
  const looks = host === "localhost" || !host.includes(".") || LOCAL_SUFFIXES.some((s) => host.endsWith(s));
  return looks && !nameListed(host, allow) ? "unless-listed" : null;
}

/** The consent page the board names, only when it is a web page: a script URL would run in this page. */
export function consentUrl(url: string): string {
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    // not a URL at all
  }
  if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:"))
    throw new Error("The board named a consent page that is not a web page; nothing was opened.");
  return parsed.toString();
}

/** The OAuth client id's hint: a server that registers no clients takes the id of an app a person made there. */
export function clientIdHint(entry: CatalogEntry | undefined): string {
  return entry?.clientSecretEnvExample
    ? `Required: ${entry.name} registers no clients. Make an app there with this board's /api/oauth/callback as its redirect URL, and give its client id`
    : "Empty: the board registers itself with the server";
}

/** What the operator's list is, for a person to read; the company's own entries say so. */
function listedPhrase(listed: readonly string[], own: readonly string[] = []): string {
  return listed.length
    ? listed.map((e) => (own.includes(e) ? `${e} (given to this company)` : e)).join(" · ")
    : "none";
}

/** Under a URL the board refuses, or would if its name resolves privately: what this board reaches, and who changes it. */
function PrivateHint({
  flag,
  listed,
  own,
}: {
  flag: "refused" | "unless-listed";
  listed: readonly string[];
  /** The company's own entries among them, marked as such. */
  own?: readonly string[];
}) {
  return (
    <span className="hint" style={{ color: "var(--warn-ink)" }}>
      {flag === "refused"
        ? "The board refuses this address: it is not public, and no private destination its operator lists covers it."
        : "This name looks private. If it resolves to a private address, the board refuses it unless its operator lists the name, or a range its address is in."}{" "}
      Private destinations here: {listedPhrase(listed, own)} (board.privateDestinations on the chart, or
      ROSTERDOCK_PRIVATE_DESTINATIONS).
    </span>
  );
}

/**
 * Add an MCP server: from the catalog, or by its URL or command. With no catalog given (a company's set-up,
 * which lists the connectors itself) it is the form for a server of the person's own.
 */
export function AddMcpForm({
  catalog,
  oauthOffered,
  stdioCommands,
  privateDestinations,
  ownPrivateDestinations,
  onCreate,
  onSetSecret,
}: {
  catalog: CatalogEntry[];
  oauthOffered: boolean;
  /** The command lines the board runs for stdio connections; undefined until the board says. */
  stdioCommands?: string[];
  /** The private destinations the board reaches; undefined until the board says. */
  privateDestinations?: string[];
  /** Of those, the company's own. */
  ownPrivateDestinations?: string[];
  /** Resolves true when the connection was made; the form then clears. */
  onCreate(input: CreateConnectionInput): Promise<boolean>;
  /** Set the credential's value under its name first, when one was typed; absent without a secret store. */
  onSetSecret?(name: string, value: string): Promise<boolean>;
}) {
  const [catalogId, setCatalogId] = useState("");
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"http" | "stdio">("http");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [authEnvName, setAuthEnvName] = useState("");
  const [auth, setAuth] = useState<"name" | "oauth">("name");
  const [clientId, setClientId] = useState("");
  const [clientSecretEnvName, setClientSecretEnvName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [busy, setBusy] = useState(false);
  const byOAuth = oauthOffered && transport === "http" && auth === "oauth";
  const picked = catalog.find((x) => x.id === catalogId);
  /** The connector authorises by OAuth only, and this board cannot: say so instead of asking for a token that does not exist. */
  const oauthOnlyUnavailable = picked?.auth === "oauth" && !oauthOffered;
  /** A stdio server runs inside the board, so only a command line the operator lists. */
  const stdioRefused =
    transport === "stdio" && stdioCommands !== undefined && !stdioListed(stdioCommands, command);
  /** The server's address is refused, or would be if its name resolves privately. */
  const privateNote =
    transport === "http" && privateDestinations !== undefined ? privateFlag(url, privateDestinations) : null;
  /** The name a typed value would be set under: the client secret's for OAuth, else the credential's. */
  const secretTarget = byOAuth
    ? clientId.trim()
      ? clientSecretEnvName.trim()
      : ""
    : oauthOnlyUnavailable
      ? ""
      : authEnvName.trim();
  const pick = (id: string) => {
    setCatalogId(id);
    const e = catalog.find((x) => x.id === id);
    if (!e) return;
    setName(e.id);
    setTransport(e.transport);
    setUrl(e.urlExample ?? "");
    setCommand(e.commandExample ?? "");
    setAuthEnvName(e.authEnvExample ?? "");
    setClientSecretEnvName(e.clientSecretEnvExample ?? "");
    setAuth(e.auth === "oauth" ? "oauth" : "name");
  };
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (
        onSetSecret &&
        secretTarget &&
        secretValue.trim() &&
        !(await onSetSecret(secretTarget, secretValue))
      )
        return;
      const [cmd, ...args] = command.trim().split(/\s+/).filter(Boolean);
      const made = await onCreate({
        name: name.trim(),
        catalogId: catalogId || undefined,
        transport,
        url: transport === "http" ? url.trim() || undefined : undefined,
        command: transport === "stdio" ? cmd : undefined,
        args: transport === "stdio" ? args : [],
        authEnvName: byOAuth ? undefined : authEnvName.trim() || undefined,
        oauth: byOAuth
          ? {
              clientId: clientId.trim() || undefined,
              clientSecretEnvName: clientId.trim() ? clientSecretEnvName.trim() || undefined : undefined,
            }
          : undefined,
      });
      if (!made) return;
      setCatalogId("");
      setName("");
      setUrl("");
      setCommand("");
      setAuthEnvName("");
      setClientId("");
      setClientSecretEnvName("");
      setSecretValue("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="fields">
        {catalog.length ? (
          <Field label="From the catalog" className="catalog-field">
            <select value={catalogId} onChange={(e) => pick(e.target.value)}>
              <option value="">By URL or command…</option>
              {catalog.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} · {e.category}
                  {e.transport === "stdio" && stdioCommands
                    ? !stdioCommands.length
                      ? " · this board runs no commands"
                      : stdioListed(stdioCommands, e.commandExample ?? "")
                        ? " · runs on this board"
                        : " · its command must be one the operator allows"
                    : e.transport === "http" &&
                        privateDestinations &&
                        privateFlag(e.urlExample ?? "", privateDestinations)
                      ? " · usually on a private address, which the operator must allow"
                      : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label="Name" hint="Lowercase, no spaces; toolboxes use it: hubspot, slack">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="hubspot"
            style={{ width: 160 }}
          />
        </Field>
        <Field label="Transport">
          <select value={transport} onChange={(e) => setTransport(e.target.value as "http" | "stdio")}>
            <option value="http">MCP over HTTP</option>
            <option value="stdio">MCP over stdio</option>
          </select>
        </Field>
        {transport === "http" ? (
          <Field label="URL">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…/mcp"
              style={{ width: 380 }}
            />
          </Field>
        ) : (
          <Field label="Command" hint="Runs inside the board: one of the lines the operator allows">
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="npx -y some-mcp-server"
              list="stdio-commands"
              style={{ width: 380 }}
            />
            <datalist id="stdio-commands">
              {(stdioCommands ?? []).map((line) => (
                <option key={line} value={line.replace(/\s\*$/, " ")} />
              ))}
            </datalist>
          </Field>
        )}
        {privateNote ? (
          <PrivateHint flag={privateNote} listed={privateDestinations ?? []} own={ownPrivateDestinations} />
        ) : null}
        {stdioRefused ? (
          <span className="hint" style={{ color: "var(--warn-ink)" }}>
            {stdioCommands?.length
              ? `This board runs only these commands for connections: ${stdioCommands.join(" · ")} (a final * takes any further arguments).`
              : "This board runs no commands for connections."}{" "}
            A stdio server runs inside the board, so the operator lists each command line it may run
            (board.stdioCommands on the chart, or ROSTERDOCK_STDIO_COMMANDS).
          </span>
        ) : null}
        {oauthOffered && transport === "http" ? (
          <Field label="Authentication">
            <select value={auth} onChange={(e) => setAuth(e.target.value as "name" | "oauth")}>
              <option value="name">Credential by name</option>
              <option value="oauth">Authorise by OAuth</option>
            </select>
          </Field>
        ) : null}
        {byOAuth ? (
          <>
            <Field label="Client id" hint={clientIdHint(picked)}>
              <input
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder={picked?.clientSecretEnvExample ? "required" : "optional"}
                className="mono"
                style={{ width: 200 }}
              />
            </Field>
            {clientId.trim() ? (
              <Field
                label="Client secret env var NAME"
                hint="If the server issued one; a company secret, or a name the board shares"
              >
                <input
                  value={clientSecretEnvName}
                  onChange={(e) => setClientSecretEnvName(e.target.value)}
                  placeholder="NOTION_OAUTH_CLIENT_SECRET"
                  className="mono"
                  style={{ width: 240 }}
                />
              </Field>
            ) : null}
          </>
        ) : oauthOnlyUnavailable ? (
          <span className="hint" style={{ color: "var(--warn-ink)" }}>
            {picked.name} authorises by OAuth only, and this board has no secret store to keep the tokens in.
            Turn one on (board.oauth.enabled on the chart, or ROSTERDOCK_SECRET_STORE) and add it again.
          </span>
        ) : (
          <Field label="Credential env var NAME" hint="A company secret, or a name the board shares">
            <input
              value={authEnvName}
              onChange={(e) => setAuthEnvName(e.target.value)}
              placeholder="N8N_MCP_TOKEN"
              className="mono"
              style={{ width: 200 }}
            />
          </Field>
        )}
        {onSetSecret && secretTarget ? (
          <SecretValueField name={secretTarget} value={secretValue} onChange={setSecretValue} />
        ) : null}
      </div>
      <div className="form-foot plain">
        <Button
          type="submit"
          variant="primary"
          aria-busy={busy}
          disabled={busy || !name.trim() || oauthOnlyUnavailable || stdioRefused}
        >
          {busy ? <span className="spin btn-spin" aria-hidden="true" /> : <Plug size={14} />}
          <span>Add connection</span>
        </Button>
      </div>
    </form>
  );
}

export function AddOpenApiForm({
  privateDestinations,
  ownPrivateDestinations,
  onPreview,
  onCreate,
  onSetSecret,
}: {
  /** The private destinations the board reaches; undefined until the board says. */
  privateDestinations?: string[];
  /** Of those, the company's own. */
  ownPrivateDestinations?: string[];
  onPreview(spec: string): Promise<OpenApiScan>;
  /** Resolves true when the connection was made; the form then clears. */
  onCreate(input: CreateOpenApiConnectionInput): Promise<boolean>;
  onSetSecret?(name: string, value: string): Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [authEnvName, setAuthEnvName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [specText, setSpecText] = useState("");
  const [scan, setScan] = useState<OpenApiScan | null>(null);
  const [allow, setAllow] = useState<Set<string>>(new Set());
  const [writes, setWrites] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  /** Which button's work is under way: the spinner shows on that one, and both wait. */
  const [working, setWorking] = useState<"preview" | "add" | null>(null);
  const busy = working !== null;
  // The board reads JSON or YAML; the text goes as it is.
  const parse = (): string | null => specText.trim() || null;
  const preview = async () => {
    const spec = parse();
    if (!spec) {
      setError("Paste the spec first (JSON or YAML).");
      return;
    }
    setWorking("preview");
    try {
      const s = await onPreview(spec);
      setScan(s);
      setAllow(new Set(s.operations.filter((o) => !o.write).map((o) => o.operationId)));
      setWrites(new Set());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWorking(null);
    }
  };
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const spec = parse();
    if (!spec || !name.trim() || !url.trim() || !allow.size) return;
    setWorking("add");
    try {
      if (
        onSetSecret &&
        authEnvName.trim() &&
        secretValue.trim() &&
        !(await onSetSecret(authEnvName.trim(), secretValue))
      )
        return;
      const made = await onCreate({
        name: name.trim(),
        url: url.trim(),
        authEnvName: authEnvName.trim() || undefined,
        spec,
        allow: [...allow],
        writes: [...writes],
      });
      if (!made) return;
      setName("");
      setUrl("");
      setAuthEnvName("");
      setSecretValue("");
      setSpecText("");
      setScan(null);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWorking(null);
    }
  };
  const toggle = (set: Set<string>, id: string, on: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    on(next);
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="fields">
        <Field label="Name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="crm"
            style={{ width: 160 }}
          />
        </Field>
        <Field label="Base URL">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://api.example.com/v1"
            style={{ width: 380 }}
          />
        </Field>
        {privateDestinations && privateFlag(url, privateDestinations) ? (
          <PrivateHint
            flag={privateFlag(url, privateDestinations)!}
            listed={privateDestinations}
            own={ownPrivateDestinations}
          />
        ) : null}
        <Field label="Credential env var NAME">
          <input
            value={authEnvName}
            onChange={(e) => setAuthEnvName(e.target.value)}
            placeholder="CRM_API_TOKEN"
            className="mono"
            style={{ width: 200 }}
          />
        </Field>
        {onSetSecret && authEnvName.trim() ? (
          <SecretValueField name={authEnvName.trim()} value={secretValue} onChange={setSecretValue} />
        ) : null}
      </div>
      <Field
        label="OpenAPI 3.x spec (JSON)"
        hint="Only the operations you tick exist on the connection. GET and HEAD read; everything else writes."
      >
        <textarea
          value={specText}
          onChange={(e) => setSpecText(e.target.value)}
          className="mono"
          style={{ minHeight: 160 }}
          placeholder='{"openapi":"3.1.0", "paths": {...}}'
        />
      </Field>
      {error ? <FormError>{error}</FormError> : null}
      {scan ? (
        // A long operation name or path wraps; anything still wider scrolls inside the card, not the page.
        <div className="overflow-x-auto">
          <table className="costs">
            <thead>
              <tr>
                <th>Expose</th>
                <th>Operation</th>
                <th>Method and path</th>
                <th>Classification</th>
              </tr>
            </thead>
            <tbody>
              {scan.operations.map((o) => (
                <tr key={o.operationId}>
                  <td>
                    <input
                      type="checkbox"
                      checked={allow.has(o.operationId)}
                      onChange={() => toggle(allow, o.operationId, setAllow)}
                      aria-label={`expose ${o.operationId}`}
                    />
                  </td>
                  <td className="mono break-anywhere">{o.name}</td>
                  <td className="mono text-muted break-anywhere">
                    {o.method.toUpperCase()} {o.path}
                  </td>
                  <td>
                    {o.write ? (
                      <Pill tone="warn">write</Pill>
                    ) : (
                      <label className="flex items-center gap-1.5 text-[12px] whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={writes.has(o.operationId)}
                          onChange={() => toggle(writes, o.operationId, setWrites)}
                        />
                        treat as a write
                      </label>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {/* One primary: Preview until the spec is read, then Add, with Preview again beside it. */}
      <div className={scan ? "form-foot" : "form-foot plain"}>
        {scan ? (
          <Button
            type="submit"
            variant="primary"
            aria-busy={working === "add"}
            disabled={busy || !name.trim() || !url.trim() || !allow.size}
          >
            {working === "add" ? <span className="spin btn-spin" aria-hidden="true" /> : null}
            Add OpenAPI connection
          </Button>
        ) : null}
        <Button
          type="button"
          variant={scan ? "ghost" : "primary"}
          aria-busy={working === "preview"}
          disabled={busy || !specText.trim()}
          onClick={() => void preview()}
        >
          {working === "preview" ? <span className="spin btn-spin" aria-hidden="true" /> : null}
          Preview operations
        </Button>
      </div>
    </form>
  );
}

/** The web connection: the board's own fetch, one per company, with the company's list of web domains. */
export function AddWebForm({
  existing,
  offline,
  onCreate,
}: {
  existing: Connection | undefined;
  /** The operator keeps this board off the web. */
  offline: boolean;
  /** Resolves true when the connection was made; the form then clears. */
  onCreate(input: CreateConnectionInput): Promise<boolean>;
}) {
  const [name, setName] = useState("web");
  const [domains, setDomains] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = parseDomains(domains);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim() || parsed.bad !== null) return;
    setBusy(true);
    try {
      if (await onCreate({ name: name.trim(), kind: "web", domains: parsed.domains })) setDomains("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <span className="hint">
        The board reads public web pages for the teammates you grant it to: http and https only, every address
        checked, every page recorded in Activity (the address, the status, the size, never what it says).
        Teammates call it as a read; it never writes. A department and a client can narrow its sites, never
        widen them.
        {offline ? " This board's operator keeps it off the web, so for now it reads no page." : ""}
      </span>
      {existing ? (
        <span className="hint">
          This company has its web connection: {existing.name}. Its sites are on its card above.
        </span>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="fields">
            <Field label="Name" hint="Toolboxes use it">
              <input value={name} onChange={(e) => setName(e.target.value)} style={{ width: 120 }} />
            </Field>
            <Field label="Sites" hint="Domains, each with the sites under it; empty for any public site">
              <input
                value={domains}
                onChange={(e) => setDomains(e.target.value)}
                placeholder="gong.io, developers.hubspot.com"
                className="mono"
                style={{ width: 280 }}
              />
            </Field>
          </div>
          {parsed.bad !== null ? <FormError>{`${parsed.bad} is not a domain`}</FormError> : null}
          <div className="form-foot plain">
            <Button
              type="submit"
              variant="primary"
              aria-busy={busy}
              disabled={busy || !name.trim() || parsed.bad !== null}
            >
              {busy ? <span className="spin btn-spin" aria-hidden="true" /> : <Plug size={14} />}
              <span>Add the web connection</span>
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Company secrets: the names a value was set for, and a form to set or replace one. Never a value. */
function SecretsSection({
  canEdit,
  load,
  set,
  remove,
}: {
  canEdit: boolean;
  load(): Promise<CompanySecret[]>;
  set(name: string, value: string): Promise<unknown>;
  remove(name: string): Promise<unknown>;
}) {
  const [secrets, setSecrets] = useState<CompanySecret[]>([]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => load().then(setSecrets, (err: Error) => setError(err.message));
  useEffect(() => {
    void load().then(setSecrets, (err: Error) => setError(err.message));
  }, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setError(null);
      await refresh();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim() || !value.trim()) return;
    if (await act(() => set(name.trim(), value))) {
      setName("");
      setValue("");
    }
  };
  return (
    <section className="card card-pad flex flex-col gap-4" aria-labelledby="secrets-title">
      <CardHeader id="secrets-title" title="Secrets">
        Values for the names connections use, kept in the board&apos;s secret store for this company alone. A
        value set here is used before a name the board shares, and is never shown again; set it again to
        replace it.
      </CardHeader>
      {error ? <FormError>{error}</FormError> : null}
      {secrets.length ? (
        <ul className="secret-list">
          {secrets.map((s) => (
            <li key={s.name}>
              <KeyRound size={14} className="text-muted" aria-hidden="true" />
              <div className="min-w-0">
                <div className="mono name" title={s.name}>
                  {s.name}
                </div>
                <div className="hint">set {relativeTime(s.updatedAt)}</div>
              </div>
              {canEdit ? (
                <div className="acts">
                  <Button size="sm" onClick={() => setName(s.name)} disabled={busy}>
                    replace
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => void act(() => remove(s.name))}
                    disabled={busy}
                  >
                    remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Empty variant="section">No values set here yet.</Empty>
      )}
      {canEdit ? (
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="fields">
            <Field label="Name" hint="The env var NAME a connection uses" className="grow-name">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="N8N_MCP_TOKEN"
                className="mono"
              />
            </Field>
            <Field label="Value" className="grow-value">
              <input
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="paste the token"
                className="mono"
              />
            </Field>
          </div>
          <div className="form-foot plain">
            <Button type="submit" variant="primary" disabled={busy || !name.trim() || !value.trim()}>
              <KeyRound size={14} />
              <span>Set value</span>
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** A connection's tools only the server calls read-only, each with a person's confirmation to give. */
function HeldReads({
  connection,
  held,
  canEdit,
  onConfirm,
}: {
  connection: string;
  held: ConnectionTool[];
  canEdit: boolean;
  onConfirm(names: string[]): Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = async (names: string[]) => {
    setBusy(true);
    try {
      await onConfirm(names);
    } finally {
      setBusy(false);
    }
  };
  const one = held.length === 1;
  return (
    <div className="held">
      <p className="held-lead">
        <span className="font-semibold">
          {connection} says {one ? "this tool only reads" : `these ${held.length} tools only read`}.
        </span>{" "}
        <span>
          Neither {one ? "its name" : "their names"} nor the catalog says so, so a call to{" "}
          {one ? "it" : "one"} waits for approval as a write until{" "}
          {canEdit ? "you confirm" : "an owner or admin confirms"} it reads.
          {canEdit ? " Confirm a tool once you are sure it changes nothing." : ""}
        </span>
      </p>
      <ul className="held-list">
        {held.map((t) => (
          <li key={t.name}>
            <span className="tool gate">{t.name}</span>
            <span className="desc-line" title={t.description || undefined}>
              {t.description}
            </span>
            {canEdit ? (
              <Button
                size="sm"
                aria-label={`Confirm ${t.name} as read`}
                disabled={busy}
                onClick={() => void confirm([t.name])}
              >
                Confirm as read
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {canEdit && !one ? (
        <div className="form-foot plain">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => void confirm(held.map((t) => t.name))}
          >
            Confirm all {held.length} as reads
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function ConnectionsPanel(p: ConnectionsPanelProps) {
  const [catalog, setCatalog] = useState<CatalogEntry[]>(p.initialCatalog ?? []);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<"mcp" | "openapi" | "web">("mcp");
  const web = p.connections.find((c) => c.kind === "web");
  useEffect(() => {
    if (p.initialCatalog) return;
    void p.loadCatalog().then(setCatalog, (err: Error) => setError(err.message));
  }, [p.loadCatalog, p.initialCatalog]);
  /** Run a write; true when it went through, the card's error line otherwise. */
  const wrap = (fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
      setError(null);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  };
  // The add forms set a typed value under its name before creating the connection; only with a store.
  const setSecretFirst = p.setSecret;
  const setSecret =
    p.features?.oauth && setSecretFirst
      ? (name: string, value: string) => wrap(() => setSecretFirst(name, value))()
      : undefined;
  return (
    <>
      <section className="card card-pad flex flex-col gap-3" aria-labelledby="connections-title">
        <CardHeader id="connections-title" title="Connections">
          The live systems teammates can reach, always through the board. Reads run; writes wait for you in
          Approvals. Credentials are env var names: this company&apos;s secrets, or names the board shares
          {p.features?.sharedEnvNames ? ` (${p.features.sharedEnvNames.join(", ") || "none"})` : ""}; the rest
          of the board&apos;s environment never reaches a company, and no value is stored here.
          {p.features?.privateDestinations
            ? ` A connection reaches public addresses, and of private ones only those this board's operator lists: ${listedPhrase(p.features.privateDestinations, p.features.companyPrivateDestinations)}.${p.companyId ? ` The operator can list one for this company alone by its id, ${p.companyId}.` : ""}`
            : ""}
          {p.features?.oauth
            ? " A value can be set under its name below; it goes into the board's secret store and is never shown again. A connection may authorise by OAuth instead; its tokens live in the same store."
            : ""}
        </CardHeader>
        {error ? <FormError>{error}</FormError> : null}
        <div className="flex flex-col gap-3">
          {p.connections.map((c) => (
            <div key={c.id} className="conn">
              <div className="conn-head">
                <div className="conn-main">
                  <div className="conn-name">
                    <button
                      className={cn("link disclose", !c.enabled && "is-off")}
                      aria-expanded={open === c.id}
                      onClick={() => setOpen(open === c.id ? null : c.id)}
                    >
                      {c.name}
                      {open === c.id ? (
                        <ChevronDown size={14} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} aria-hidden="true" />
                      )}
                    </button>
                    <Pill tone={c.enabled ? "neutral" : "muted"}>{c.enabled ? "on" : "off"}</Pill>
                  </div>
                  <span className="conn-sum">{connectionSummary(c)}</span>
                  {c.kind !== "web" || checkLine(c) ? (
                    <div className="conn-meta">
                      {c.kind === "web" ? null : c.authEnvName ? (
                        <Tip text="Credential by name">
                          <span className="tool">{c.authEnvName}</span>
                        </Tip>
                      ) : c.oauth ? (
                        <Pill tone={c.oauth.authorizedAt ? "neutral" : "warn"}>{credentialLine(c)}</Pill>
                      ) : (
                        <span>no credential</span>
                      )}
                      {checkLine(c) ? (
                        <span style={{ color: c.lastCheck?.ok ? "var(--muted)" : "var(--bad)" }}>
                          {checkLine(c)}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {p.canEdit ? (
                  <div className="conn-acts">
                    {c.oauth ? (
                      <Tip text="Go to the server's consent page; the board keeps the tokens">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={wrap(async () => {
                            const { url } = await p.startOAuth(c.id);
                            window.location.assign(consentUrl(url));
                          })}
                        >
                          <KeyRound size={14} />
                          <span>{c.oauth.authorizedAt ? "Authorise again" : "Authorise"}</span>
                        </Button>
                      </Tip>
                    ) : null}
                    <Tip text="Does it answer with this credential, and still list what we know?">
                      <Button size="sm" onClick={wrap(() => p.checkConnection(c.id))}>
                        <Activity size={14} />
                        <span>Check</span>
                      </Button>
                    </Tip>
                    {c.kind === "mcp" ? (
                      <Tip text="Ask the server for its tools again">
                        <Button size="sm" onClick={wrap(() => p.discoverConnection(c.id))}>
                          <RefreshCw size={14} />
                          <span>Discover</span>
                        </Button>
                      </Tip>
                    ) : null}
                    <Button size="sm" onClick={wrap(() => p.updateConnection(c.id, { enabled: !c.enabled }))}>
                      {c.enabled ? "Switch off" : "Switch on"}
                    </Button>
                    <span className="vr" aria-hidden="true" />
                    <Tip text="Remove">
                      <Button
                        size="sm"
                        variant="danger"
                        className="icon"
                        aria-label="Remove"
                        onClick={wrap(() => p.deleteConnection(c.id))}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </Tip>
                  </div>
                ) : null}
              </div>
              {heldReads(c).length ? (
                <HeldReads
                  connection={c.name}
                  held={heldReads(c)}
                  canEdit={p.canEdit}
                  onConfirm={(names) => wrap(() => p.updateConnection(c.id, confirmAsRead(names)))()}
                />
              ) : null}
              {c.kind === "web" ? (
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="text-muted">Sites</span>
                  {p.canEdit ? (
                    <DomainsField
                      label={`${c.name} sites`}
                      value={webDomainsOf(c)}
                      placeholder="any public site"
                      onSave={(domains) => wrap(() => p.updateConnection(c.id, { domains }))()}
                    />
                  ) : (
                    <span>{domainsPhrase(webDomainsOf(c))}</span>
                  )}
                  {p.features?.web === false ? (
                    <span style={{ color: "var(--warn-ink)" }}>
                      This board&apos;s operator keeps it off the web: it reads no page.
                    </span>
                  ) : null}
                </div>
              ) : null}
              {open === c.id ? (
                c.tools.length ? (
                  <div className="tools">
                    {c.tools.map((t) => (
                      <div key={t.name} className="toolrow">
                        <button
                          className={cn("flip", t.write && !t.off && "gate", t.off && "off")}
                          title={`${t.description || t.name} · ${sourceNote(t)}${t.off ? " · switched off by a person; refused for every teammate" : p.canEdit ? ". Click to flip." : ""}`}
                          disabled={!p.canEdit || !!t.off}
                          onClick={wrap(() =>
                            p.updateConnection(c.id, { tools: [{ name: t.name, write: !t.write }] }),
                          )}
                        >
                          {t.write && !t.off ? <Hand size={12} aria-hidden="true" /> : null}
                          <span className="flip-name">{t.name}</span>
                          <span className="flip-mode"> · {t.off ? "off" : t.write ? "write" : "read"}</span>
                        </button>
                        {p.canEdit ? (
                          <button
                            className="pow"
                            aria-label={t.off ? `Switch ${t.name} on` : `Switch ${t.name} off`}
                            title={
                              t.off
                                ? "Switch this tool on again for every teammate"
                                : "Switch this tool off for every teammate; it is refused whatever a toolbox grants"
                            }
                            onClick={wrap(() =>
                              p.updateConnection(c.id, { tools: [{ name: t.name, off: !t.off }] }),
                            )}
                          >
                            {t.off ? <Power size={14} /> : <PowerOff size={14} />}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="footnote">No tools known yet. Discover them.</span>
                )
              ) : null}
            </div>
          ))}
          {p.connections.length === 0 ? (
            <span className="hint">
              No connections yet. Add one below; then grant it to teammates in their toolbox.
            </span>
          ) : null}
        </div>
      </section>
      {p.canEdit ? (
        <section className="card card-pad flex flex-col gap-4" aria-labelledby="add-connection-title">
          <CardHeader id="add-connection-title" title="Add a connection" />
          <Segs
            label="Kind"
            className="choice-row"
            itemClassName="choice-tile"
            value={kind}
            onChange={setKind}
            options={[
              { value: "mcp", label: "MCP server" },
              { value: "openapi", label: "OpenAPI service" },
              { value: "web", label: "Web, built in" },
            ]}
          />
          {kind === "web" ? (
            <AddWebForm
              existing={web}
              offline={p.features?.web === false}
              onCreate={(i) => wrap(() => p.createConnection(i))()}
            />
          ) : kind === "mcp" ? (
            <AddMcpForm
              catalog={catalog}
              oauthOffered={!!p.features?.oauth}
              stdioCommands={p.features?.stdioCommands}
              privateDestinations={p.features?.privateDestinations}
              ownPrivateDestinations={p.features?.companyPrivateDestinations}
              onCreate={(i) => wrap(() => p.createConnection(i))()}
              onSetSecret={setSecret}
            />
          ) : (
            <AddOpenApiForm
              privateDestinations={p.features?.privateDestinations}
              ownPrivateDestinations={p.features?.companyPrivateDestinations}
              onPreview={p.previewOpenApi}
              onCreate={(i) => wrap(() => p.createOpenApiConnection(i))()}
              onSetSecret={setSecret}
            />
          )}
        </section>
      ) : null}
      {p.features?.oauth && p.loadSecrets && p.setSecret && p.deleteSecret ? (
        <SecretsSection canEdit={p.canEdit} load={p.loadSecrets} set={p.setSecret} remove={p.deleteSecret} />
      ) : null}
    </>
  );
}
