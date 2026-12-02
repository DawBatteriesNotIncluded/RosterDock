// Setting up a new company (docs/m7.md): the rules of its five steps, and each step's page rendered headless.
// No DOM, no network.
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CatalogEntry, Connection, Draft, Features, PlannerInfo } from "../src/api/types.ts";
import {
  ModelsStep,
  NameStep,
  OwnToolForms,
  PurposeStep,
  SetupBanner,
  SetupFrame,
  TeamStep,
  ToolsStep,
} from "../src/setup/SetupSteps.tsx";
import {
  addConnector,
  addOwnApi,
  addOwnServer,
  askPeterAgain,
  connectorAsk,
  connectorForm,
  connectorProblem,
  connectorRequest,
  createdLine,
  draftedHow,
  grantLine,
  leftForSignIn,
  markSetup,
  notConnected,
  ownConnections,
  plannerPreview,
  resumesAfterSignIn,
  secretNameFor,
  SETUP_STEPS,
  setupDraft,
  setupStepOf,
  stepAfter,
  stepBefore,
  type SetupBoard,
} from "../src/setup/setup.ts";
import { connectionFixtures, draftFixtures } from "./fixtures.ts";

const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({
  id: "slack",
  name: "Slack",
  description: "Read channels and threads; posting a message is a write that asks.",
  category: "Communication",
  kind: "mcp",
  transport: "http",
  urlExample: "https://mcp.slack.com/mcp",
  authEnvExample: "SLACK_MCP_TOKEN",
  reads: [],
  writes: [],
  ...over,
});
const hubspot = entry({
  id: "hubspot",
  name: "HubSpot",
  urlExample: "https://mcp.hubspot.com/",
  authEnvExample: undefined,
  auth: "oauth",
  clientSecretEnvExample: "HUBSPOT_MCP_CLIENT_SECRET",
});
const notion = entry({
  id: "notion",
  name: "Notion",
  urlExample: "https://mcp.notion.com/mcp",
  authEnvExample: undefined,
  auth: "oauth",
});
const xero = entry({
  id: "xero",
  name: "Xero",
  transport: "stdio",
  urlExample: undefined,
  commandExample: "npx -y @xeroapi/xero-mcp-server",
  authEnvExample: "XERO_CLIENT_SECRET",
});
const fetcher = entry({
  id: "fetch",
  name: "Fetch",
  transport: "stdio",
  urlExample: undefined,
  commandExample: "uvx mcp-server-fetch",
  authEnvExample: undefined,
});
const store: Features = { oauth: true, objectStore: false };
const bare: Features = { oauth: false, objectStore: false };

/** A browser's storage, for the step a set-up is at. */
function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
}

describe("setting up a new company: its rules", () => {
  it("goes through five steps in order, and back as far as what the company is for", () => {
    expect(SETUP_STEPS.map((s) => s.label)).toEqual([
      "Name",
      "What it is for",
      "Tools",
      "Models",
      "Peter's draft",
    ]);
    expect(stepAfter("name")).toBe("purpose");
    expect(stepAfter("models")).toBe("team");
    expect(stepAfter("team")).toBeNull();
    expect(stepBefore("team")).toBe("models");
    // The company exists once it has a name, so nothing leads back to naming it.
    expect(stepBefore("purpose")).toBeNull();
    expect(stepBefore("name")).toBeNull();
  });

  it("remembers the step each company's set-up is at in this browser, and forgets a finished one", () => {
    const browser = memory();
    expect(setupStepOf("c1", browser)).toBeNull();
    markSetup("c1", "tools", browser);
    markSetup("c2", "purpose", browser);
    expect(setupStepOf("c1", browser)).toBe("tools");
    expect(setupStepOf("c2", browser)).toBe("purpose");
    markSetup("c1", null, browser);
    expect(setupStepOf("c1", browser)).toBeNull();
    expect(setupStepOf("c2", browser)).toBe("purpose");
    // Something else's text under the key, or a step that does not exist, is no set-up.
    browser.setItem("rosterdock.setup", "not json");
    expect(setupStepOf("c2", browser)).toBeNull();
    browser.setItem("rosterdock.setup", JSON.stringify({ c2: "payment" }));
    expect(setupStepOf("c2", browser)).toBeNull();
    // A browser with no storage has no set-up to come back to, and nothing throws.
    expect(setupStepOf("c2", null)).toBeNull();
    markSetup("c2", "tools", null);
  });

  it("carries on after a sign-in on a connector's own site, when the company last open was being set up", () => {
    const browser = memory();
    const noon = Date.parse("2026-12-02T12:00:00Z");
    const minutes = (n: number) => noon + n * 60_000;
    browser.setItem("rosterdock.company", "c1");
    expect(resumesAfterSignIn("?oauth=hubspot", browser, noon)).toBe(false);
    markSetup("c1", "tools", browser);
    // A set-up is open, but this sign-in was not started from it (Settings starts them too): the company
    // opens as usual, and its banner offers the way back in.
    expect(resumesAfterSignIn("?oauth=hubspot", browser, noon)).toBe(false);
    // Started from the set-up, it carries on, whether the person signed in or declined.
    leftForSignIn("c1", browser, noon);
    expect(resumesAfterSignIn("?oauth=hubspot", browser, minutes(2))).toBe(true);
    expect(resumesAfterSignIn("?oauth_error=denied", browser, minutes(2))).toBe(true);
    // Any other arrival opens the company as usual.
    expect(resumesAfterSignIn("", browser, minutes(2))).toBe(false);
    expect(resumesAfterSignIn("?auth_error=denied", browser, minutes(2))).toBe(false);
    // A sign-in left long ago and never finished does not claim a later one.
    expect(resumesAfterSignIn("?oauth=hubspot", browser, minutes(16))).toBe(false);
    // Another company was open: its set-up is not this one's.
    browser.setItem("rosterdock.company", "c2");
    markSetup("c2", "tools", browser);
    expect(resumesAfterSignIn("?oauth=hubspot", browser, minutes(2))).toBe(false);
    // A set-up finished in the meantime has nothing to carry on.
    browser.setItem("rosterdock.company", "c1");
    markSetup("c1", null, browser);
    expect(resumesAfterSignIn("?oauth=hubspot", browser, minutes(2))).toBe(false);
    expect(resumesAfterSignIn("?oauth=hubspot", null, noon)).toBe(false);
    leftForSignIn("c1", null, noon);
  });

  it("asks each connector only for what it needs", () => {
    // A token kept under a name, at an address.
    expect(connectorAsk(entry({}), store)).toEqual({
      blocked: null,
      where: null,
      address: true,
      access: "token",
      ownApp: false,
    });
    // A sign-in on the server's own site; HubSpot registers no apps, so a person brings one.
    expect(connectorAsk(notion, store)).toMatchObject({ blocked: null, access: "signin", ownApp: false });
    expect(connectorAsk(hubspot, store)).toMatchObject({ blocked: null, access: "signin", ownApp: true });
    // A program the board runs: no address, and nothing at all for one that takes no token.
    expect(connectorAsk(fetcher, store)).toEqual({
      blocked: null,
      where: null,
      address: false,
      access: "none",
      ownApp: false,
    });
    expect(connectorAsk(xero, store)).toMatchObject({ address: false, access: "token" });
  });

  it("says when the board's operator must allow a connector first", () => {
    // A sign-in needs somewhere to keep it.
    expect(connectorAsk(hubspot, bare).blocked).toBe(
      "HubSpot authorises by OAuth only, and this board has no secret store to keep the tokens in. Its operator turns one on (board.oauth.enabled on the chart, or ROSTERDOCK_SECRET_STORE).",
    );
    // A program runs inside the board, so only one its operator lists.
    expect(connectorAsk(xero, { ...store, stdioCommands: [] }).blocked).toBe(
      "Xero runs as a command inside the board, and its operator has not listed that command (board.stdioCommands on the chart, or ROSTERDOCK_STDIO_COMMANDS).",
    );
    expect(
      connectorAsk(xero, { ...store, stdioCommands: ["npx -y @xeroapi/xero-mcp-server"] }).blocked,
    ).toBeNull();
    // Before the board has said what it runs, nothing is ruled out here: the board refuses what it must.
    expect(connectorAsk(xero, store).blocked).toBeNull();
    // An API described by a file is added where the file can be read.
    expect(connectorAsk(entry({ kind: "openapi" }), store).blocked).toBe(
      "Slack is added from its OpenAPI file, under Your own, below.",
    );
  });

  it("makes the connection a connector's answers describe, under the connector's own name", () => {
    const slack = entry({});
    expect(connectorForm(slack)).toEqual({
      url: "https://mcp.slack.com/mcp",
      tokenName: "SLACK_MCP_TOKEN",
      clientId: "",
      clientSecretName: "",
    });
    expect(connectorRequest(slack, connectorForm(slack))).toEqual({
      name: "slack",
      catalogId: "slack",
      transport: "http",
      url: "https://mcp.slack.com/mcp",
      command: undefined,
      args: [],
      authEnvName: "SLACK_MCP_TOKEN",
      oauth: undefined,
    });
    expect(secretNameFor(slack, connectorForm(slack))).toBe("SLACK_MCP_TOKEN");
    // A sign-in carries no token name; with an app of the person's own, its id and its secret's name.
    const own = { ...connectorForm(hubspot), clientId: " abc123 " };
    expect(connectorRequest(hubspot, own)).toMatchObject({
      name: "hubspot",
      authEnvName: undefined,
      oauth: { clientId: "abc123", clientSecretEnvName: "HUBSPOT_MCP_CLIENT_SECRET" },
    });
    expect(secretNameFor(hubspot, own)).toBe("HUBSPOT_MCP_CLIENT_SECRET");
    expect(connectorRequest(notion, connectorForm(notion)).oauth).toEqual({
      clientId: undefined,
      clientSecretEnvName: undefined,
    });
    expect(secretNameFor(notion, connectorForm(notion))).toBe("");
    // A program: the catalog's command, split as the board takes it.
    expect(connectorRequest(xero, connectorForm(xero))).toMatchObject({
      transport: "stdio",
      url: undefined,
      command: "npx",
      args: ["-y", "@xeroapi/xero-mcp-server"],
      authEnvName: "XERO_CLIENT_SECRET",
    });
  });

  it("says what is still to fill in before a connector can be added", () => {
    const slack = entry({});
    expect(connectorProblem(slack, connectorForm(slack))).toBeNull();
    expect(connectorProblem(slack, { ...connectorForm(slack), url: " " })).toBe("Give its address.");
    expect(connectorProblem(slack, { ...connectorForm(slack), url: "mcp.slack.com" })).toBe(
      "Its address starts with https:// or http://.",
    );
    expect(connectorProblem(slack, { ...connectorForm(slack), tokenName: "slack token" })).toBe(
      "A token's name is letters, digits and underscores, like SLACK_MCP_TOKEN.",
    );
    // HubSpot registers no apps: the id of one made there is required.
    expect(connectorProblem(hubspot, connectorForm(hubspot))).toBe(
      "HubSpot needs the client id of an app you made there.",
    );
    expect(connectorProblem(hubspot, { ...connectorForm(hubspot), clientId: "abc123" })).toBeNull();
    expect(connectorProblem(notion, connectorForm(notion))).toBeNull();
    // A token pasted with no name to keep it under would go nowhere.
    expect(connectorProblem(slack, { ...connectorForm(slack), tokenName: "" }, "tok")).toBe(
      "Give the name the token is kept under.",
    );
    expect(connectorProblem(slack, { ...connectorForm(slack), tokenName: "" })).toBeNull();
    // An API described by a file is not something this board lacks: its row says where it is added.
    expect(connectorAsk(entry({ kind: "openapi" }), store).where).toBe("Under Your own");
    expect(connectorAsk(hubspot, bare).where).toBe("Not on this board yet");
    expect(connectorAsk(slack, store).where).toBeNull();
  });

  it("says what a choice of Peter's brain comes to on this board before it is saved", () => {
    const info: PlannerInfo = {
      choice: { via: "auto" },
      effective: "codex_cli",
      reason: "automatic: the Codex CLI",
      options: [
        { kind: "claude_cli", label: "Claude Code CLI", available: false, detail: "not installed" },
        { kind: "codex_cli", label: "Codex CLI", available: true, detail: "signed in" },
        { kind: "api", label: "Anthropic API", available: true, detail: "ANTHROPIC_API_KEY is set" },
      ],
    };
    // The saved choice is the board's own answer, untouched.
    expect(plannerPreview(info, "auto")).toBe(info);
    expect(plannerPreview(info, "api")).toMatchObject({ choice: { via: "api" }, effective: "api" });
    expect(plannerPreview(info, "claude_cli")).toMatchObject({
      choice: { via: "claude_cli" },
      effective: null,
    });
    expect(plannerPreview(info, "none").effective).toBeNull();
    // Automatic, from another choice: the first that works here, in the board's order.
    expect(plannerPreview({ ...info, choice: { via: "none" }, effective: null }, "auto").effective).toBe(
      "codex_cli",
    );
  });

  it("finds the draft the set-up is waiting on: the newest open one that staffs the company", () => {
    const org = draftFixtures[0]!;
    const audit = draftFixtures[1]!;
    const later: Draft = { ...org, id: "later", createdAt: "2027-01-01T00:00:00.000Z" };
    expect(setupDraft([audit])).toBeNull();
    expect(setupDraft([org, audit, later])?.id).toBe("later");
    expect(setupDraft([{ ...later, status: "accepted" }, org])?.id).toBe(org.id);
    expect(setupDraft([{ ...org, status: "rejected" }])).toBeNull();
  });

  it("says what accepting a draft grants, tool by tool, and what the company has not connected", () => {
    expect(grantLine({ name: "web", connection: "web", mode: "read" })).toBe("web · reads");
    expect(grantLine({ name: "hubspot", connection: "crm", mode: "ask" })).toBe(
      "crm · reads, and asks you before it writes",
    );
    expect(grantLine({ name: "gmail", connection: null, mode: null })).toBe("gmail · not connected");
    const draft: Draft = {
      ...draftFixtures[0]!,
      toolboxes: [
        { department: "Research", tools: [{ name: "web", connection: "web", mode: "read" }] },
        {
          department: "Sales",
          tools: [
            { name: "web", connection: "web", mode: "read" },
            { name: "hubspot", connection: null, mode: null },
            { name: "gmail", connection: null, mode: null },
          ],
        },
        { department: "Support", tools: [{ name: "gmail", connection: null, mode: null }] },
      ],
    };
    expect(notConnected(draft)).toEqual(["hubspot", "gmail"]);
    expect(notConnected(draftFixtures[0]!)).toEqual(["xero"]);
  });

  it("says what accepting a draft made, counting one of a thing as one", () => {
    expect(createdLine(3, 8)).toBe("Created 3 departments and 8 teammates.");
    expect(createdLine(1, 1)).toBe("Created 1 department and 1 teammate.");
  });

  it("says when Peter drafted by his rules instead of with a model, and why", () => {
    expect(draftedHow("model:claude-opus-5-5")).toBeNull();
    expect(draftedHow("heuristic")).toBe(
      "Peter drafted this by his rules, without a model, so it follows his stock roles.",
    );
    expect(draftedHow("heuristic (the model call failed: timed out after 120s)")).toBe(
      "Peter's model gave no draft he could use (the model call failed: timed out after 120s), so this one follows his rules and stock roles.",
    );
    expect(draftedHow(null)).toBeNull();
  });
});

const render = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const noop = () => undefined;
const done = async () => null;
const acme = { name: "Acme Studio" };

const catalog = [hubspot, entry({}), xero];
const web: Connection = {
  ...connectionFixtures[0]!,
  id: "web-1",
  name: "web",
  catalogId: null,
  kind: "web",
  url: null,
  authEnvName: null,
  tools: [{ name: "fetch", description: "Read a page", write: false, source: "catalog" }],
};
const toolsProps = {
  connections: [],
  ownForms: null,
  catalog,
  features: store,
  onAddWeb: done,
  onAdd: done,
  onSignIn: done,
  onBack: noop,
  onContinue: noop,
};
const plannerInfo: PlannerInfo = {
  choice: { via: "auto" },
  effective: "claude_cli",
  reason: "automatic: the Claude Code CLI",
  options: [
    { kind: "claude_cli", label: "Claude Code CLI", available: true, detail: "signed in (claude.ai, max)" },
    {
      kind: "codex_cli",
      label: "Codex CLI",
      available: false,
      detail: "installed, not signed in: run codex login where the board runs",
    },
    { kind: "api", label: "Anthropic API", available: false, detail: "no ANTHROPIC_API_KEY on the board" },
  ],
};
/** A draft as Peter makes one with a model: two departments, a persona he wrote, three tools named. */
const teamDraft: Draft = {
  ...draftFixtures[0]!,
  planner: "model:claude-opus-5-5",
  proposal: {
    summary: "Two departments: one finds the evidence, one sells on it.",
    departments: [
      {
        name: "Ingredient Research",
        writePolicy: "readonly",
        policy: "Reads published evidence; writes nothing outside its tasks.",
        toolbox: ["web"],
        teammates: [
          {
            name: "Ricky 2",
            role: "ingredient researcher",
            template: "Ricky",
            personaMd: "You research nootropic ingredients from published evidence.",
            lead: true,
          },
          { name: "Verifier", role: "reviewer", template: "Verifier", personaMd: "", lead: false },
        ],
      },
      {
        name: "Business Development",
        writePolicy: "drafts",
        policy: "Drafts outreach; anything sent asks first.",
        toolbox: ["web", "hubspot", "gmail"],
        teammates: [{ name: "Paige", role: "partnerships", template: null, personaMd: "", lead: true }],
      },
    ],
  },
  toolboxes: [
    { department: "Ingredient Research", tools: [{ name: "web", connection: "web", mode: "read" }] },
    {
      department: "Business Development",
      tools: [
        { name: "web", connection: "web", mode: "read" },
        { name: "hubspot", connection: "hubspot", mode: "ask" },
        { name: "gmail", connection: null, mode: null },
      ],
    },
  ],
};
const teamProps = {
  company: acme,
  purpose: "The front end of a nootropics maker.",
  connected: ["web"],
  draft: null,
  asking: false,
  accepting: false,
  refusal: null,
  onAsk: noop,
  onAccept: noop,
  onGo: noop,
  onFinishWithout: noop,
};

describe("setting up a new company: its pages", () => {
  it("frames every step with what is being set up, where the person is, and the way out", () => {
    const naming = render(
      <SetupFrame step="name" company={null} onGo={noop} onLeave={noop}>
        <NameStep onCreate={async () => undefined} />
      </SetupFrame>,
    );
    expect(naming).toContain("Set up a company");
    expect(naming).toContain("Step 1 of 5");
    expect(naming).toContain("What is the company called?");
    expect(naming).toContain("Create and continue");
    expect(naming).toContain(">Cancel<");
    // No company yet, so no step can be jumped to.
    expect(naming.match(/<button[^>]*disabled=""[^>]*>/g)?.length).toBeGreaterThanOrEqual(5);
    const tools = render(
      <SetupFrame step="tools" company={acme} onGo={noop} onLeave={noop}>
        <span>the step</span>
      </SetupFrame>,
    );
    expect(tools).toContain("Set up Acme Studio");
    expect(tools).toContain("Step 3 of 5");
    expect(tools).toContain(">Finish later<");
    for (const label of ["Name", "What it is for", "Tools", "Models", "Peter&#x27;s draft"])
      expect(tools).toContain(label);
    // The step the person is on is marked for a screen reader, and only that one.
    expect(tools.match(/aria-current="step"/g)).toHaveLength(1);
    expect(tools).toMatch(/aria-current="step"[^>]*>.*?Tools/);
  });

  it("asks what the company is for, keeps what was said, and lets the step be skipped", () => {
    const html = render(
      <PurposeStep
        company={acme}
        saved="We build automations for clients."
        onSave={async () => undefined}
        onSkip={noop}
      />,
    );
    expect(html).toContain("What is Acme Studio for?");
    expect(html).toContain("We build automations for clients.");
    expect(html).toContain("Peter reads this when he drafts the team");
    expect(html).toContain("Skip for now");
    expect(html).toContain("Save and continue");
  });

  it("offers the web first, then the catalog, each connector asking only for what it needs", () => {
    const empty = render(<ToolsStep {...toolsProps} />);
    expect(empty).toContain("Connect the web");
    expect(empty).toContain("It only reads, and every page is recorded in Activity.");
    expect(empty.indexOf("The web")).toBeLessThan(empty.indexOf("From the catalog"));
    for (const name of ["HubSpot", "Slack", "Xero"]) expect(empty).toContain(name);
    expect(empty).not.toContain("Not on this board yet");
    // Until asked, a connector shows no form.
    expect(empty).not.toContain("Kept under the name");
    // A token: its address, the name it is kept under, and the token itself, once, in a password field.
    const slack = render(<ToolsStep {...toolsProps} initialOpen="slack" />);
    expect(slack).toContain('value="https://mcp.slack.com/mcp"');
    expect(slack).toContain("Kept under the name");
    expect(slack).toContain('value="SLACK_MCP_TOKEN"');
    expect(slack).toMatch(/type="password"[^>]*placeholder="paste the token"/);
    expect(slack).toContain("Goes once into this company&#x27;s secrets and is never shown again");
    expect(slack).toContain("Add Slack");
    // A sign-in: nothing to paste but the app HubSpot does not register itself.
    const signin = render(<ToolsStep {...toolsProps} initialOpen="hubspot" />);
    expect(signin).toContain("You sign in on HubSpot&#x27;s own site once it is added");
    expect(signin).toContain("Client id");
    expect(signin).toContain("HubSpot needs the client id of an app you made there.");
    expect(signin).not.toContain("Kept under the name");
  });

  it("says what the operator must allow first, and takes no token on a board with nowhere to keep one", () => {
    const html = render(
      <ToolsStep
        {...toolsProps}
        features={{ ...bare, web: false, stdioCommands: [], sharedEnvNames: ["SLACK_MCP_TOKEN"] }}
        initialOpen="slack"
      />,
    );
    expect(html).toContain("This board&#x27;s operator keeps it off the web, so for now it reads no page.");
    expect(html).toContain("HubSpot authorises by OAuth only");
    expect(html).toContain("Xero runs as a command inside the board");
    expect(html.match(/Not on this board yet/g)).toHaveLength(2);
    expect(html).toContain("This board takes no token here: its operator provides it under this name");
    expect(html).toContain("it shares SLACK_MCP_TOKEN");
    expect(html).not.toContain('type="password"');
    // An address the board would refuse says so before the person adds it.
    const local = render(
      <ToolsStep
        {...toolsProps}
        catalog={[entry({ id: "n8n", name: "n8n", urlExample: "http://localhost:5678/mcp-server/http" })]}
        features={{ ...store, privateDestinations: [] }}
        initialOpen="n8n"
      />,
    );
    expect(local).toContain("This name looks private.");
  });

  it("shows what is connected, and the sign-in a connector still needs", () => {
    const html = render(
      <ToolsStep
        {...toolsProps}
        connections={[
          web,
          {
            ...connectionFixtures[0]!,
            authEnvName: null,
            oauth: {
              authorizationServer: null,
              clientId: null,
              registered: false,
              scopes: [],
              clientSecretEnvName: null,
              authorizedAt: null,
            },
          },
          {
            ...connectionFixtures[0]!,
            id: "s1",
            name: "slack",
            catalogId: "slack",
            authEnvName: "SLACK_MCP_TOKEN",
          },
        ]}
      />,
    );
    expect(html).not.toContain("Connect the web");
    expect(html).toContain("Added, not signed in yet");
    expect(html).toContain("Sign in to HubSpot");
    expect(html).toContain("Connected, token kept as SLACK_MCP_TOKEN");
    // Xero is the one left to connect.
    expect(html.match(/>Connect</g)).toHaveLength(1);
    expect(html).toContain('aria-label="Connect Xero"');
    // One that did not answer when it was added is not called connected.
    const silent = render(
      <ToolsStep
        {...toolsProps}
        connections={[
          {
            ...connectionFixtures[0]!,
            name: "slack",
            catalogId: "slack",
            lastCheck: { ...connectionFixtures[0]!.lastCheck!, ok: false, error: "no answer" },
          },
        ]}
      />,
    );
    expect(silent).toContain("Added, not answering yet");
    expect(silent).not.toContain("Connected, token kept as");
    // While the catalog loads, the web can already be connected.
    const loading = render(<ToolsStep {...toolsProps} catalog={null} />);
    expect(loading).toContain("Asking the board for its catalog…");
    expect(loading).toContain("Connect the web");
  });

  it("shows what the board thinks with and whether each works here, and lets Peter's be picked", () => {
    const props = {
      info: plannerInfo,
      error: null,
      via: "auto" as const,
      busy: false,
      onPick: noop,
      onCheckAgain: noop,
      onBack: noop,
      onContinue: noop,
      ownProviders: <span>the providers panel</span>,
    };
    const html = render(<ModelsStep {...props} />);
    expect(html).toContain("Peter plans with the Claude Code CLI, chosen automatically.");
    expect(html).toContain("Claude Code CLI");
    expect(html).toContain("signed in (claude.ai, max)");
    expect(html).toContain("works here");
    expect(html.match(/not available here/g)).toHaveLength(2);
    expect(html).toContain("no ANTHROPIC_API_KEY on the board");
    expect(html).toContain("No model (plans by role)");
    expect(html.match(/role="radio"/g)).toHaveLength(5);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    // A company's own accounts are Settings, Models as it is, and the step says they are not used yet.
    expect(html).toContain("Your own model accounts");
    expect(html).toContain("the providers panel");
    expect(html).toContain("Teammates do not think");
    // A choice that does not work here says what that comes to.
    const api = render(<ModelsStep {...props} via="api" />);
    expect(api).toContain(
      "The Anthropic API does not work on this board, so Peter plans by role until it does.",
    );
    // Before the board has answered, or when it cannot be asked.
    expect(render(<ModelsStep {...props} info={null} />)).toContain("Asking the board what it has…");
    expect(render(<ModelsStep {...props} info={null} error="the board did not answer" />)).toContain(
      "the board did not answer",
    );
  });

  it("asks Peter for a draft from what the company is for and what it has connected", () => {
    const ready = render(<TeamStep {...teamProps} />);
    expect(ready).toContain("Peter&#x27;s draft of the team");
    expect(ready).toContain("He will see web as connected.");
    expect(ready).toContain("Ask Peter for a draft");
    expect(ready).toContain("Finish without a team");
    expect(render(<TeamStep {...teamProps} connected={[]} />)).toContain(
      "Nothing is connected yet, so his draft can name tools but nobody will be granted them.",
    );
    // With nothing said about the company, the step leads back to saying it.
    const unsaid = render(<TeamStep {...teamProps} purpose="" />);
    expect(unsaid).toContain("that is not written yet");
    expect(unsaid).toContain("Say what it is for");
    expect(unsaid).not.toContain("Ask Peter for a draft");
    // While Peter thinks, nothing else can be pressed.
    const asking = render(<TeamStep {...teamProps} asking />);
    expect(asking).toContain("Peter is reading what Acme Studio is for and drafting its team");
    expect(asking).not.toContain("<button");
    expect(
      render(<TeamStep {...teamProps} refusal="this company has no project manager teammate" />),
    ).toContain("this company has no project manager teammate");
  });

  it("shows Peter's draft with every persona and what accepting grants, tool by tool", () => {
    const html = render(<TeamStep {...teamProps} draft={teamDraft} />);
    expect(html).toContain("Two departments: one finds the evidence, one sells on it.");
    expect(html).toContain("Ingredient Research");
    expect(html).toContain("Read only");
    expect(html).toContain("Drafts auto, live writes ask");
    expect(html).toContain("Ricky 2");
    expect(html).toContain("ingredient researcher · lead");
    expect(html).toContain("You research nootropic ingredients from published evidence.");
    expect(html).toContain("Persona from the Verifier template");
    expect(html.match(/On accept, each gets/g)).toHaveLength(2);
    expect(html.match(/web · reads/g)).toHaveLength(2);
    expect(html).toContain("hubspot · reads, and asks you before it writes");
    expect(html).toContain("gmail · not connected");
    expect(html).toContain("gmail is not connected, so nobody gets it.");
    expect(html).toContain("Connect tools");
    expect(html).toContain("Ask Peter again");
    expect(html).toContain("Accept and create the team");
    // A draft made without a model says so; one with everything connected has nothing to chase.
    const byRule = render(
      <TeamStep
        {...teamProps}
        draft={{ ...teamDraft, planner: "heuristic", toolboxes: [teamDraft.toolboxes[0]!] }}
      />,
    );
    expect(byRule).toContain("Peter drafted this by his rules, without a model");
    expect(byRule).not.toContain("Connect tools");
  });

  it("leads back into a set-up left open, from above the company's pages", () => {
    const html = render(<SetupBanner company={acme} step="team" onContinue={noop} onDismiss={noop} />);
    expect(html).toContain("Acme Studio is not set up yet.");
    expect(html).toContain("Next: Peter&#x27;s draft of the team.");
    expect(html).toContain("Continue setting up");
    expect(html).toContain("Dismiss");
  });
});

/** The board as the set-up calls it for one company, recording each call in order. */
function fakeBoard(over: Partial<SetupBoard> = {}) {
  const calls: string[] = [];
  const made = { ...connectionFixtures[0]!, id: "c-new", name: "slack", catalogId: "slack", oauth: null };
  const board: SetupBoard = {
    createConnection: async (input) => {
      calls.push(`create ${input.name}`);
      return made;
    },
    setSecret: async (name) => {
      calls.push(`secret ${name}`);
    },
    checkConnection: async () => {
      calls.push("check");
      return made;
    },
    discoverConnection: async () => {
      calls.push("discover");
      return made;
    },
    createOpenApiConnection: async (input) => {
      calls.push(`create api ${input.name}`);
      return { ...connectionFixtures[1]!, name: input.name };
    },
    proposeOrg: async () => {
      calls.push("propose");
      return draftFixtures[0]!;
    },
    rejectDraft: async (id) => {
      calls.push(`decline ${id}`);
      return draftFixtures[0]!;
    },
    ...over,
  };
  return { board, calls };
}

describe("setting up a new company: what it asks of the board", () => {
  const slack = entry({});

  it("adds a connector before its token, then asks whether it answers and for its tools", async () => {
    const { board, calls } = fakeBoard();
    expect(await addConnector(board, slack, connectorForm(slack), "tok", true)).toBeNull();
    expect(calls).toEqual(["create slack", "secret SLACK_MCP_TOKEN", "check", "discover"]);
  });

  it("keeps no token when the board refuses the connection", async () => {
    const { board, calls } = fakeBoard({
      createConnection: async () => {
        throw new Error("the board refuses this address");
      },
    });
    expect(await addConnector(board, slack, connectorForm(slack), "tok", true)).toBe(
      "the board refuses this address",
    );
    expect(calls).toEqual([]);
  });

  it("sets no token where the board has nowhere to keep one, or when none was pasted", async () => {
    const bare = fakeBoard();
    await addConnector(bare.board, slack, connectorForm(slack), "tok", false);
    expect(bare.calls).toEqual(["create slack", "check", "discover"]);
    const empty = fakeBoard();
    await addConnector(empty.board, slack, connectorForm(slack), "  ", true);
    expect(empty.calls).toEqual(["create slack", "check", "discover"]);
  });

  it("leaves a connector added when it does not answer, and says why", async () => {
    const silent = {
      ...connectionFixtures[0]!,
      oauth: null,
      lastCheck: { ...connectionFixtures[0]!.lastCheck!, ok: false, error: "SLACK_MCP_TOKEN is not set" },
    };
    const { board, calls } = fakeBoard({ checkConnection: async () => silent });
    expect(await addConnector(board, slack, connectorForm(slack), "", true)).toBe(
      "Slack is added, but it did not answer (SLACK_MCP_TOKEN is not set). Check it again in Settings, Connections.",
    );
    expect(calls).toEqual(["create slack"]);
  });

  it("asks a connector that signs in for nothing until the person has signed in", async () => {
    const waiting = {
      ...connectionFixtures[0]!,
      authEnvName: null,
      oauth: {
        authorizationServer: null,
        clientId: "abc123",
        registered: false,
        scopes: [],
        clientSecretEnvName: "HUBSPOT_MCP_CLIENT_SECRET",
        authorizedAt: null,
      },
    };
    const { board, calls } = fakeBoard({
      createConnection: async (input) => {
        calls.push(`create ${input.name}`);
        return waiting;
      },
    });
    const form = { ...connectorForm(hubspot), clientId: "abc123" };
    expect(await addConnector(board, hubspot, form, "app-secret", true)).toBeNull();
    expect(calls).toEqual(["create hubspot", "secret HUBSPOT_MCP_CLIENT_SECRET"]);
  });

  it("asks Peter again without losing the draft that is open until there is a new one", async () => {
    const open = draftFixtures[0]!;
    const fresh = fakeBoard();
    expect(await askPeterAgain(fresh.board, open)).toBeNull();
    expect(fresh.calls).toEqual(["propose", `decline ${open.id}`]);
    // The first time there is nothing to decline.
    const first = fakeBoard();
    expect(await askPeterAgain(first.board, null)).toBeNull();
    expect(first.calls).toEqual(["propose"]);
    // Peter cannot be asked: the open draft stays.
    const failing = fakeBoard({
      proposeOrg: async () => {
        throw new Error("say what the company is for first, or give a brief");
      },
    });
    expect(await askPeterAgain(failing.board, open)).toBe(
      "say what the company is for first, or give a brief",
    );
    expect(failing.calls).toEqual([]);
  });
});

describe("setting up a new company: tools of your own", () => {
  const ownServer = { name: "ledger", transport: "http" as const, url: "https://mcp.ledger.example/mcp" };
  const ownApi = {
    name: "billing",
    url: "https://api.billing.example",
    spec: "{}",
    allow: ["listInvoices"],
  };

  it("tells the connections a person added themselves from the catalog's and the web's", () => {
    const own = { ...connectionFixtures[0]!, id: "o1", name: "ledger", catalogId: null };
    const api = connectionFixtures[1]!;
    const fromCatalog = connectionFixtures[0]!;
    const renamed = { ...connectionFixtures[0]!, id: "c2", name: "crm-prod", catalogId: "hubspot" };
    const webOne = {
      ...connectionFixtures[0]!,
      id: "w1",
      name: "web",
      catalogId: null,
      kind: "web" as const,
    };
    expect(ownConnections([fromCatalog, own, api, renamed, webOne], [hubspot]).map((c) => c.name)).toEqual([
      "ledger",
      "crm",
    ]);
    // Before the catalog has loaded, nothing is called the person's own: it may yet prove to be a connector.
    expect(ownConnections([fromCatalog, own], null)).toEqual([]);
  });

  it("adds a server of the person's own, asks whether it answers and for its tools", async () => {
    const { board, calls } = fakeBoard();
    expect(await addOwnServer(board, ownServer)).toEqual({ made: true, note: null });
    expect(calls).toEqual(["create ledger", "check", "discover"]);
  });

  it("says a server is added when it does not answer yet, and that nothing was added when the board refuses", async () => {
    const silent = {
      ...connectionFixtures[0]!,
      name: "ledger",
      oauth: null,
      lastCheck: { ...connectionFixtures[0]!.lastCheck!, ok: false, error: "connect ECONNREFUSED" },
    };
    const quiet = fakeBoard({ checkConnection: async () => silent });
    expect(await addOwnServer(quiet.board, ownServer)).toEqual({
      made: true,
      note: "ledger is added, but it did not answer (connect ECONNREFUSED). Check it again in Settings, Connections.",
    });
    const refusing = fakeBoard({
      createConnection: async () => {
        throw new Error("a connection named ledger already exists");
      },
    });
    expect(await addOwnServer(refusing.board, ownServer)).toEqual({
      made: false,
      note: "a connection named ledger already exists",
    });
    expect(refusing.calls).toEqual([]);
  });

  it("adds an API from its OpenAPI file with the operations the person allowed, and asks whether it answers", async () => {
    const { board, calls } = fakeBoard();
    expect(await addOwnApi(board, ownApi)).toEqual({ made: true, note: null });
    expect(calls).toEqual(["create api billing", "check"]);
    const refusing = fakeBoard({
      createOpenApiConnection: async () => {
        throw new Error("the spec has no operation listInvoices");
      },
    });
    expect(await addOwnApi(refusing.board, ownApi)).toEqual({
      made: false,
      note: "the spec has no operation listInvoices",
    });
  });

  it("lists what the person added and holds the forms to add more, under the catalog", () => {
    const own = {
      ...connectionFixtures[0]!,
      id: "o1",
      name: "ledger",
      catalogId: null,
      url: "https://mcp.ledger.example/mcp",
      authEnvName: "LEDGER_TOKEN",
    };
    const html = render(
      <ToolsStep {...toolsProps} connections={[own]} ownForms={<span>the forms of your own</span>} />,
    );
    expect(html.indexOf("From the catalog")).toBeLessThan(html.indexOf("Your own"));
    expect(html).toContain("ledger");
    expect(html).toContain("Connected, token kept as LEDGER_TOKEN");
    expect(html).toContain("the forms of your own");
    // The catalog no longer sends a person to Settings for a server or an API of their own.
    expect(html).not.toContain("is added in Settings, Connections");
    // A sign-in a server of the person's own still needs is asked for on its row.
    const waiting = render(
      <ToolsStep
        {...toolsProps}
        ownForms={null}
        connections={[
          {
            ...own,
            authEnvName: null,
            oauth: {
              authorizationServer: null,
              clientId: null,
              registered: false,
              scopes: [],
              clientSecretEnvName: null,
              authorizedAt: null,
            },
          },
        ]}
      />,
    );
    expect(waiting).toContain("Sign in to ledger");
  });

  it("offers a server by its address or command, or an API from its OpenAPI file", () => {
    const html = render(
      <OwnToolForms
        features={store}
        onAddServer={async () => ({ made: true, note: null })}
        onAddApi={async () => ({ made: true, note: null })}
        onPreview={async () => ({ operations: [], errors: [] })}
        onSetSecret={async () => true}
      />,
    );
    expect(html).toContain("MCP server");
    expect(html).toContain("OpenAPI service");
    // The server form opens first: a name toolboxes use, where it is, and how it lets the board in.
    expect(html).toContain("Lowercase, no spaces; toolboxes use it");
    expect(html).toContain("https://…/mcp");
    expect(html).toContain("Add connection");
    // It is not the catalog's form: nothing here picks a connector.
    expect(html).not.toContain("From the catalog");
  });
});
