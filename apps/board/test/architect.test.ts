// Peter as architect: from a brief he proposes departments, teammates,
// toolboxes and policies as a draft; a person accepts it, the org is created
// and each teammate is granted the tools named that the company has
// connected. He audits a company for idle teammates,
// missing reviewers and leads, unseated teammates and wide sandboxes. Model
// against recorded responses, heuristic otherwise. No network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAnthropic } from "./anthropic-fake.js";
import {
  addProject,
  addTeammate,
  seatedPeter,
  seedCompany,
  startTestBoard,
  type TestBoard,
} from "./helpers.js";

let board: TestBoard;
let modelBoard: TestBoard;
const anthropic = fakeAnthropic();

beforeAll(async () => {
  board = await startTestBoard();
  modelBoard = await startTestBoard({ anthropicApiKey: "test-key-by-name" }, { modelFetch: anthropic.fetch });
});
afterAll(async () => {
  await board.destroy();
  await modelBoard.destroy();
});

describe("Peter as architect", () => {
  it("proposes a finance function from a brief as a draft, and accepting it creates the org", async () => {
    const { api, base } = await seedCompany(board, "a1@example.com");
    const peter = await seatedPeter(api, base);
    const res = await api.post(`${base}/drafts/org`, {
      brief: "I need a finance function that reconciles Xero weekly.",
    });
    expect(res.status).toBe(201);
    const draft = res.body;
    expect(draft.kind).toBe("org");
    expect(draft.status).toBe("proposed");
    expect(draft.planner).toBe("heuristic");
    expect(draft.createdBy).toEqual({ kind: "teammate", id: peter.id });
    expect(draft.proposal.departments).toHaveLength(1);
    const finance = draft.proposal.departments[0];
    expect(finance).toMatchObject({ name: "Finance", writePolicy: "ask", toolbox: ["xero"] });
    expect(finance.teammates.map((t: any) => [t.name, t.role, t.template, t.lead])).toEqual([
      ["Finn", "finance analyst", "Finn", true],
      ["Verifier", "reviewer", "Verifier", false],
    ]);
    // Nothing exists until a person accepts.
    expect((await api.get(`${base}/teammates`)).body).toHaveLength(1);
    expect((await api.get(`${base}/departments`)).body).toEqual([]);
    const accepted = await api.post(`${base}/drafts/${draft.id}/accept`, {});
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe("accepted");
    expect(accepted.body.outcome.departments.map((d: any) => d.name)).toEqual(["Finance"]);
    expect(accepted.body.outcome.teammates.map((t: any) => t.name)).toEqual(["Finn", "Verifier"]);
    const depts = (await api.get(`${base}/departments`)).body;
    expect(depts).toHaveLength(1);
    expect(depts[0].writePolicy).toBe("ask");
    expect(depts[0].members.map((m: any) => [m.name, m.isLead])).toEqual([
      ["Finn", true],
      ["Verifier", false],
    ]);
    const finn = (await api.get(`${base}/teammates`)).body.find((t: any) => t.name === "Finn");
    expect(finn.personaMd).toMatch(/finance analyst/);
    expect(finn.engine).toBe("claude_code");
    expect(finn.model).toBe("claude-opus-5-5");
    // The company has not connected Xero, so nobody is granted it: the teammate carries no tool.
    expect(JSON.stringify(finn)).not.toContain("xero");
    const events = (await api.get(`${base}/events`)).body.map((e: any) => e.type);
    expect(events).toContain("draft.proposed");
    expect(events).toContain("draft.accepted");
    expect(events.filter((t: string) => t === "teammate.created")).toHaveLength(3);
    // Once decided, a draft stays decided.
    expect((await api.post(`${base}/drafts/${draft.id}/accept`, {})).status).toBe(409);
    expect((await api.post(`${base}/drafts/${draft.id}/reject`, {})).status).toBe(409);
    expect((await api.get(`${base}/drafts`)).body).toHaveLength(1);
  });

  it("skips departments that exist, numbers taken names, refuses a stale draft, and viewers may not decide", async () => {
    const { api, base } = await seedCompany(board, "a2@example.com");
    await addTeammate(api, base, "Cody");
    await api.post(`${base}/departments`, { name: "Research" });
    const res = await api.post(`${base}/drafts/org`, {
      brief: "Research the market and build the n8n integration.",
    });
    const draft = res.body;
    expect(draft.proposal.departments.map((d: any) => d.name)).toEqual(["Engineering"]);
    const eng = draft.proposal.departments[0];
    expect(eng.teammates.map((t: any) => t.name)).toEqual(["Archy", "Cody 2", "Verifier"]);
    expect(eng.writePolicy).toBe("drafts");
    // Meanwhile someone hires Cody 2 by hand: the draft no longer fits.
    await addTeammate(api, base, "Cody 2");
    const stale = await api.post(`${base}/drafts/${draft.id}/accept`, {});
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/"Cody 2" is already taken/);
    expect((await api.post(`${base}/drafts/${draft.id}/reject`, {})).body.status).toBe("rejected");
    // A viewer neither asks nor decides.
    await api.post(`${base}/members`, { email: "viewer-a2@example.com", role: "viewer" });
    const viewer = board.api((await board.login("viewer-a2@example.com")).token);
    expect((await viewer.post(`${base}/drafts/org`, { brief: "x" })).status).toBe(403);
    expect((await viewer.get(`${base}/drafts`)).status).toBe(200);
    // A brief nothing matches gets the default pair.
    const dflt = (await api.post(`${base}/drafts/org`, { brief: "Make us better." })).body;
    expect(dflt.proposal.departments.map((d: any) => d.name)).toEqual(["Engineering"]);
    expect(dflt.proposal.summary).toContain("Accepting grants each teammate the tools named");
  });

  it("audits the company: idle and unseated teammates, no reviewer, no lead, a sandbox wider than its policy", async () => {
    const { api, base } = await seedCompany(board, "a3@example.com");
    const cody = await addTeammate(api, base, "Cody");
    const ricky = await addTeammate(api, base, "Ricky", "researcher");
    const finn = await addTeammate(api, base, "Finn", "finance analyst");
    const eng = (await api.post(`${base}/departments`, { name: "Engineering", memberTeammateIds: [cody.id] }))
      .body;
    const research = (
      await api.post(`${base}/departments`, {
        name: "Research",
        writePolicy: "readonly",
        leadTeammateId: ricky.id,
        sandbox: { allowedTools: ["Read(./**)", "Write(./**)", "Bash(*)"] },
      })
    ).body;
    // Cody is busy; Ricky and Finn are idle.
    const project = await addProject(api, base);
    await api.post(`${base}/tasks`, {
      projectId: project.id,
      title: "x",
      assignee: { kind: "teammate", id: cody.id },
    });
    const res = await api.post(`${base}/drafts/audit`, {});
    expect(res.status).toBe(201);
    const audit = res.body;
    expect(audit.kind).toBe("audit");
    const kinds = audit.proposal.findings.map((f: any) => [f.kind, f.subject?.name]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        ["idle_teammate", "Ricky"],
        ["idle_teammate", "Finn"],
        ["unseated", "Finn"],
        ["no_lead", "Engineering"],
        ["no_reviewer", "Engineering"],
        ["no_reviewer", "Research"],
        ["wide_sandbox", "Research"],
      ]),
    );
    expect(kinds).not.toContainEqual(["idle_teammate", "Cody"]);
    expect(kinds).not.toContainEqual(["idle_teammate", "Peter"]);
    expect(kinds).not.toContainEqual(["unseated", "Cody"]);
    const wide = audit.proposal.findings.find((f: any) => f.kind === "wide_sandbox");
    expect(wide.text).toContain("allows Bash(*)");
    expect(wide.text).not.toContain("Write");
    expect(audit.proposal.summary).toMatch(/^7 things to look at/);
    // Accepting an audit acknowledges it and creates nothing.
    const before = (await api.get(`${base}/teammates`)).body.length;
    expect((await api.post(`${base}/drafts/${audit.id}/accept`, {})).body.status).toBe("accepted");
    expect((await api.get(`${base}/teammates`)).body).toHaveLength(before);
    void eng;
    void research;
    void finn;
  });

  it("audits a Codex teammate seated, from before, where Codex cannot keep to the department's tool list", async () => {
    const { api, base, companyId } = await seedCompany(board, "a5@example.com");
    const dex = (
      await api.post(`${base}/teammates`, {
        name: "Dex",
        role: "automation engineer",
        engine: "codex",
        model: "gpt-6-astra",
      })
    ).body;
    const research = (
      await api.post(`${base}/departments`, {
        name: "Research",
        sandbox: { allowedTools: ["Read(./**)", "Write(./**)"] },
      })
    ).body;
    // The board refuses this seat now; one made before it, or by hand, is what the audit finds.
    await board.db.query(
      "INSERT INTO department_members (company_id, department_id, teammate_id, is_lead) VALUES ($1, $2, $3, false)",
      [companyId, research.id, dex.id],
    );
    const audit = (await api.post(`${base}/drafts/audit`, {})).body;
    expect(audit.proposal.findings.filter((f: any) => f.kind === "engine_mismatch")).toEqual([
      {
        kind: "engine_mismatch",
        subject: { kind: "teammate", id: dex.id, name: "Dex" },
        text: "Dex runs on Codex, which cannot keep to Research's tool list (it reads files and runs commands only through its shell, and the list leaves out Bash), so Dex's runs there do not start.",
        suggestion:
          "Name Bash on its own in Research's tool list, pick another engine for Dex, or take them out of Research.",
      },
    ]);
    expect(audit.proposal.summary).toContain("engine mismatch");
  });

  it("proposes with the model against a recorded response, and falls back when the proposal does not fit", async () => {
    const { api, base } = await seedCompany(modelBoard, "a4@example.com");
    anthropic.queue.push("org-proposal.json");
    const res = await api.post(`${base}/drafts/org`, {
      brief: "Staff a research agency for client Globex.",
    });
    expect(res.status).toBe(201);
    expect(res.body.planner).toBe("model:claude-opus-5");
    expect(res.body.proposal.departments.map((d: any) => d.name)).toEqual(["Research agency"]);
    expect(res.body.usage).toEqual({ inputTokens: 2100, outputTokens: 700, calls: 1 });
    const req = anthropic.requests.at(-1)!;
    expect(req.body.system).toContain("Global templates:");
    expect(req.body.system).toContain("- Ricky: researcher");
    expect(req.body.messages[0]!.content).toContain("Staff a research agency");
    expect(req.body.system).toContain("Connections the company has:\n- none yet");
    const accepted = (await api.post(`${base}/drafts/${res.body.id}/accept`, {})).body;
    expect(accepted.outcome.teammates.map((t: any) => t.name)).toEqual([
      "Ricky",
      "Brody",
      "Archy",
      "Verifier",
    ]);
    const archy = (await api.get(`${base}/teammates`)).body.find((t: any) => t.name === "Archy");
    expect(archy.personaMd).toContain("diagrams and notes");
    // The same proposal again names taken teammates: refused, heuristic instead.
    anthropic.queue.push("org-proposal.json");
    const again = (await api.post(`${base}/drafts/org`, { brief: "Another research agency." })).body;
    expect(again.planner).toMatch(
      /^heuristic \(the model's proposal was refused: department "Research agency" already exists/,
    );
  });

  // The draft Peter proposed on a live board on 2026-12-01 (fixtures/anthropic/README.md): three departments,
  // toolboxes web, hubspot and gmail. Accepted then, it granted nothing, and the first task had no web.
  it("grants every teammate the tools their department's draft names that the company has connected", async () => {
    const { api, base } = await seedCompany(modelBoard, "a6@example.com");
    await api.post(`${base}/connections`, { name: "web", kind: "web" });
    await api.post(`${base}/connections`, {
      name: "hubspot",
      catalogId: "hubspot",
      url: "https://mcp.hubspot.test/mcp",
      authEnvName: "HUBSPOT_MCP_TOKEN",
    });
    anthropic.queue.push("org-proposal-live.json");
    const draft = (await api.post(`${base}/drafts/org`, { brief: "The front end of a nootropics maker." }))
      .body;
    expect(draft.planner).toBe("model:claude-opus-5-5");
    // Peter is told what the company has connected, by the names a toolbox must use.
    expect(anthropic.requests.at(-1)!.body.system).toContain(
      "Connections the company has:\n- web: the board's own web reader\n- hubspot: HubSpot",
    );
    const accepted = await api.post(`${base}/drafts/${draft.id}/accept`, {});
    expect(accepted.status).toBe(200);
    const toolboxOf = async (name: string) =>
      (await api.get(`${base}/teammates`)).body.find((t: any) => t.name === name).toolbox;
    // A read-only department reads; the web connection has nothing that writes, so it is read everywhere.
    expect(await toolboxOf("Ricky 2")).toEqual([{ connection: "web", mode: "read" }]);
    expect(await toolboxOf("Sage")).toEqual([{ connection: "web", mode: "read" }]);
    // Business Development works on drafts: HubSpot's writes ask. Its reviewer gets the same tools.
    const business = [
      { connection: "web", mode: "read" },
      { connection: "hubspot", mode: "ask" },
    ];
    expect(await toolboxOf("Paige")).toEqual(business);
    expect(await toolboxOf("Verifier 3")).toEqual(business);
    // What was granted, and what the company has not connected, is on the draft's outcome.
    expect(accepted.body.outcome.toolboxes).toEqual([
      { department: "Ingredient Research", tools: [{ name: "web", connection: "web", mode: "read" }] },
      { department: "Formulation", tools: [{ name: "web", connection: "web", mode: "read" }] },
      {
        department: "Business Development",
        tools: [
          { name: "web", connection: "web", mode: "read" },
          { name: "hubspot", connection: "hubspot", mode: "ask" },
          { name: "gmail", connection: null, mode: null },
        ],
      },
    ]);
    // Peter is still not granted anything, and each hire's event carries its toolbox.
    expect(await toolboxOf("Peter")).toEqual([]);
    const hired = (await api.get(`${base}/events`)).body.filter(
      (e: any) => e.type === "teammate.created" && e.payload.name === "Paige",
    );
    expect(hired[0].payload.toolbox).toEqual(business);
    // The persona Peter wrote for this company is the hire's; the template beside it gives the brain.
    const mates = (await api.get(`${base}/teammates`)).body;
    const ricky = mates.find((t: any) => t.name === "Ricky 2");
    expect(ricky.personaMd).toMatch(/^You research nootropic ingredients from published evidence\./);
    expect([ricky.engine, ricky.model, ricky.avatar]).toEqual(["claude_code", "claude-sonnet-5-5", "R"]);
    expect(mates.find((t: any) => t.name === "Sage").personaMd).toMatch(
      /^You are the safety and regulatory reviewer for formulas\./,
    );
  });

  it("says on a draft what accepting it now would grant: by a connection's name, its catalog entry, or the web connection", async () => {
    const { api, base } = await seedCompany(modelBoard, "a7@example.com");
    await api.post(`${base}/connections`, { name: "reader", kind: "web" });
    anthropic.queue.push("org-proposal-live.json");
    const draft = (await api.post(`${base}/drafts/org`, { brief: "The front end of a nootropics maker." }))
      .body;
    const business = (d: any) => d.toolboxes.find((x: any) => x.department === "Business Development").tools;
    expect(draft.toolboxes.map((x: any) => x.department)).toEqual([
      "Ingredient Research",
      "Formulation",
      "Business Development",
    ]);
    expect(business(draft)).toEqual([
      { name: "web", connection: "reader", mode: "read" },
      { name: "hubspot", connection: null, mode: null },
      { name: "gmail", connection: null, mode: null },
    ]);
    // A connection added since is in the draft the next time it is read, and in what accepting grants.
    await api.post(`${base}/connections`, {
      name: "crm",
      catalogId: "hubspot",
      url: "https://mcp.hubspot.test/mcp",
      authEnvName: "HUBSPOT_MCP_TOKEN",
    });
    const read = async () => (await api.get(`${base}/drafts`)).body.find((d: any) => d.id === draft.id);
    const listed = await read();
    expect(business(listed)[1]).toEqual({ name: "hubspot", connection: "crm", mode: "ask" });
    // A connection switched off is not one the company has: nobody is granted it, and Peter is not told of
    // it, until it is switched on again.
    const crm = (await api.get(`${base}/connections`)).body.find((c: any) => c.name === "crm");
    await api.patch(`${base}/connections/${crm.id}`, { enabled: false });
    expect(business(await read())[1]).toEqual({ name: "hubspot", connection: null, mode: null });
    anthropic.queue.push("refusal.json");
    await api.post(`${base}/drafts/org`, { brief: "And a support desk." });
    const told = anthropic.requests.at(-1)!.body.system;
    expect(told).toContain("- reader: the board's own web reader");
    expect(told).not.toContain("- crm:");
    await api.patch(`${base}/connections/${crm.id}`, { enabled: true });
    // With every tool that writes switched off, what is left only reads, whatever the department allows.
    const writes = crm.tools.filter((t: any) => t.write).map((t: any) => ({ name: t.name, off: true }));
    expect(writes.length).toBeGreaterThan(0);
    await api.patch(`${base}/connections/${crm.id}`, { tools: writes });
    expect(business(await read())[1]).toEqual({ name: "hubspot", connection: "crm", mode: "read" });
    await api.patch(`${base}/connections/${crm.id}`, {
      tools: writes.map((t: any) => ({ name: t.name, off: false })),
    });
    expect(business(await read())[1]).toEqual({ name: "hubspot", connection: "crm", mode: "ask" });
    const accepted = (await api.post(`${base}/drafts/${draft.id}/accept`, {})).body;
    expect(business(accepted)).toEqual(business(listed));
    const paige = (await api.get(`${base}/teammates`)).body.find((t: any) => t.name === "Paige");
    expect(paige.toolbox).toEqual([
      { connection: "reader", mode: "read" },
      { connection: "crm", mode: "ask" },
    ]);
    // An audit proposes no toolbox.
    expect((await api.post(`${base}/drafts/audit`, {})).body.toolboxes).toEqual([]);
  });

  // Setting up a new company (docs/m7.md), as its steps call the board: what the company is for is kept on
  // it and is Peter's brief, and the team he drafts reads the web the company connected on the way.
  it("takes what the company is for as the brief, and its draft staffs a team that reads the web", async () => {
    const { api, base } = await seedCompany(modelBoard, "a8@example.com");
    // Nothing said yet: there is no brief to design from.
    const early = await api.post(`${base}/drafts/org`, {});
    expect(early.status).toBe(400);
    expect(early.body.error).toBe("say what the company is for first, or give a brief");
    const purpose =
      "The front end of a nootropics maker: research ingredients, design formulas, find a manufacturer.";
    const saved = await api.patch(base, { settings: { purpose: `  ${purpose}\n` } });
    expect(saved.status).toBe(200);
    expect(saved.body.settings.purpose).toBe(purpose);
    expect((await api.patch(base, { settings: { purpose: "x".repeat(4001) } })).status).toBe(400);
    expect((await api.post(`${base}/connections`, { name: "web", kind: "web" })).status).toBe(201);
    anthropic.queue.push("org-proposal-live.json");
    const draft = await api.post(`${base}/drafts/org`, {});
    expect(draft.status).toBe(201);
    expect(draft.body.brief).toBe(purpose);
    expect(anthropic.requests.at(-1)!.body.messages[0]!.content).toContain(`The owner asks:\n${purpose}`);
    // A brief given outright is still the brief.
    anthropic.queue.push("refusal.json");
    const other = await api.post(`${base}/drafts/org`, { brief: "Add a finance function." });
    expect(other.body.brief).toBe("Add a finance function.");
    expect((await api.post(`${base}/drafts/${draft.body.id}/accept`, {})).status).toBe(200);
    const mates = (await api.get(`${base}/teammates`)).body.filter((t: any) => t.name !== "Peter");
    expect(mates).toHaveLength(8);
    for (const t of mates) expect(t.toolbox).toContainEqual({ connection: "web", mode: "read" });
  });
});
