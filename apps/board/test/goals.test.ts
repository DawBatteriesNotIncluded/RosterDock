// Peter's intake: a goal opens a project, on a repository when it names one,
// is planned (by heuristic, or by the model against recorded responses), asks
// at most one round of questions, hands off tasks with criteria, outputs,
// dependencies and assignees, starts the first ones, and stays within its
// caps; on a repository its approved build work opens a pull request. No
// model, no network, no git host.
import { renderNewFileDiff } from "@rosterdock/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveTool } from "../src/mcp/tools.js";
import { createGoal, planGoal, type PeterDeps } from "../src/peter/goals.js";
import type { PeterModel } from "../src/peter/model.js";
import { fakeAnthropic } from "./anthropic-fake.js";
import { fakeGitHub } from "./github-fake.js";
import {
  addProject,
  addTeammate,
  seatedPeter,
  seedCompany,
  startTestBoard,
  workerClaim,
  workerComplete,
  type Api,
  type TestBoard,
} from "./helpers.js";

let board: TestBoard;
let modelBoard: TestBoard;
const anthropic = fakeAnthropic();
const github = fakeGitHub();

beforeAll(async () => {
  board = await startTestBoard({}, { githubFetch: github.fetch });
  modelBoard = await startTestBoard({ anthropicApiKey: "test-key-by-name" }, { modelFetch: anthropic.fetch });
});
afterAll(async () => {
  await board.destroy();
  await modelBoard.destroy();
});

async function team(api: Api, base: string) {
  const ricky = await addTeammate(api, base, "Ricky", "researcher");
  const brody = await addTeammate(api, base, "Brody", "requirements");
  const cody = await addTeammate(api, base, "Cody", "n8n engineer");
  const verifier = await addTeammate(api, base, "Verifier", "reviewer");
  return { ricky, brody, cody, verifier };
}

describe("goals by heuristic (no model configured)", () => {
  it("seats Peter with the company, plans a goal into a research → requirements → build chain and starts the first task", async () => {
    const { api, base } = await seedCompany(board, "g1@example.com");
    const peter = await seatedPeter(api, base);
    expect(peter.name).toBe("Peter");
    const { ricky, brody, cody } = await team(api, base);
    const res = await api.post(`${base}/goals`, {
      text: "Send a weekly digest of Gong calls with next steps to #sales every Friday.",
    });
    expect(res.status).toBe(201);
    const goal = res.body;
    expect(goal.status).toBe("active");
    expect(goal.planner).toBe("heuristic");
    expect(goal.title).toBe("Send a weekly digest of Gong calls with next steps to #sales every Friday");
    expect(
      goal.tasks.map((t: any) => [t.title.split(":")[0], t.assignee.id, t.workKind, t.declaredOutputs]),
    ).toEqual([
      ["Research", ricky.id, "research", ["research.md"]],
      ["Requirements", brody.id, "research", ["requirements.md"]],
      ["Build", cody.id, "build", ["deliverable.md"]],
    ]);
    // Dependencies chain, criteria are weighted, Peter is the creator.
    expect(goal.tasks[1].dependsOn).toEqual([goal.tasks[0].id]);
    expect(goal.tasks[2].dependsOn).toEqual([goal.tasks[1].id]);
    expect(goal.tasks[2].criteria[0]).toEqual({ text: "The goal's outcome is met", weight: 3 });
    expect(goal.tasks[0].createdBy).toEqual({ kind: "teammate", id: peter.id });
    // The first task started; the others wait on it.
    expect(goal.tasks.map((t: any) => t.status)).toEqual(["doing", "todo", "todo"]);
    const runs = (await api.get(`${base}/tasks/${goal.tasks[0].id}/runs`)).body;
    expect(runs).toHaveLength(1);
    expect(runs[0].createdBy).toEqual({ kind: "teammate", id: peter.id });
    // The project carries the goal.
    const project = (await api.get(`${base}/projects/${goal.projectId}`)).body;
    expect(project.goal).toContain("Done when:");
    // Spend is reported per goal.
    expect(goal.spend).toMatchObject({
      runs: 0,
      runTokens: 0,
      planningTokens: 0,
      totalTokens: 0,
      tokensCap: null,
    });
    const events = (await api.get(`${base}/events`)).body.map((e: any) => e.type);
    expect(events).toContain("goal.created");
    expect(events).toContain("goal.planned");
    const planned = (await api.get(`${base}/events`)).body.find((e: any) => e.type === "goal.planned");
    expect(planned.actor).toEqual({ kind: "teammate", id: peter.id });
    expect(planned.payload.assignees).toEqual(["Ricky", "Brody", "Cody"]);
    expect((await api.get(`${base}/goals`)).body).toHaveLength(1);
  });

  it("with nobody to do the work the goal needs you, and a stopped goal stays stopped", async () => {
    const { api, base } = await seedCompany(board, "g2@example.com");
    await addTeammate(api, base, "Verifier", "reviewer");
    const res = await api.post(`${base}/goals`, { text: "Reconcile Xero weekly." });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("needs_you");
    expect(res.body.attention).toMatch(/Hire a teammate/);
    expect(res.body.tasks).toEqual([]);
    const events = (await api.get(`${base}/events`)).body.map((e: any) => e.type);
    expect(events).toContain("goal.escalated");
    // An escalation is not a question: answers are refused.
    const answer = await api.post(`${base}/goals/${res.body.id}/answers`, { answers: ["ok"] });
    expect(answer.status).toBe(409);
    const stopped = await api.post(`${base}/goals/${res.body.id}/stop`, {});
    expect(stopped.body.status).toBe("stopped");
    expect((await api.post(`${base}/goals/${res.body.id}/stop`, {})).status).toBe(409);
  });

  it("opens the goal's project on the repository and branch it names, and the build changes its code", async () => {
    const { api, base } = await seedCompany(board, "g-repo@example.com");
    const { cody } = await team(api, base);
    const res = await api.post(`${base}/goals`, {
      text: "Add a weekly digest command to the app.",
      repoUrl: "https://github.com/acme/digest",
      defaultBranch: "develop",
    });
    expect(res.status).toBe(201);
    const project = (await api.get(`${base}/projects/${res.body.projectId}`)).body;
    expect(project).toMatchObject({ repoUrl: "https://github.com/acme/digest", defaultBranch: "develop" });
    // Research and requirements still deliver documents; the build is a change to the repository.
    const build = res.body.tasks[2];
    expect(build).toMatchObject({
      workKind: "build",
      declaredOutputs: [],
      assignee: { kind: "teammate", id: cody.id },
    });
    expect(build.description).toMatch(/^Implement the goal in the repository/);
    // A repository without a branch: its pull requests go to main.
    const onMain = (
      await api.post(`${base}/goals`, { text: "Fix the export.", repoUrl: "https://github.com/acme/digest" })
    ).body;
    expect((await api.get(`${base}/projects/${onMain.projectId}`)).body.defaultBranch).toBe("main");
    // A credential in the URL, or a branch with no repository, is refused before anything opens.
    const projects = (await api.get(`${base}/projects`)).body.length;
    for (const body of [
      { text: "Fix the export.", repoUrl: "https://deploy:hunter2@github.com/acme/digest" },
      { text: "Fix the export.", defaultBranch: "develop" },
    ])
      expect((await api.post(`${base}/goals`, body)).status).toBe(400);
    expect((await api.get(`${base}/projects`)).body).toHaveLength(projects);
  });

  it("caps what teammates can add to a goal: tasks per goal and depth", async () => {
    const { api, base } = await seedCompany(board, "g3@example.com");
    const { cody } = await team(api, base);
    const res = await api.post(`${base}/goals`, {
      text: "Build the thing.",
      caps: { maxTasks: 4, maxDepth: 1 },
    });
    expect(res.status).toBe(201);
    const goal = res.body;
    expect(goal.tasks).toHaveLength(3);
    // The research task is running; its run token files one follow-up (depth 1), which cannot file another (depth 2).
    const running = goal.tasks[0];
    const run = (await api.get(`${base}/tasks/${running.id}/runs`)).body[0];
    const job = (await board.db.query<{ job_id: string }>("SELECT job_id FROM runs WHERE id = $1", [run.id]))
      .rows[0]!;
    const claim = await board.app.inject({
      method: "POST",
      url: "/api/worker/claim",
      headers: { "x-rosterdock-worker-token": "test-worker-token" },
      payload: { runId: run.id, jobId: job.job_id, workerId: "w" },
    });
    const asRun = board.api(JSON.parse(claim.body).token);
    const { createTaskTool } = await import("../src/mcp/tools.js");
    const actor = {
      companyId: goal.companyId,
      teammateId: run.teammateId,
      teammateName: "Ricky",
      handle: "ricky",
      runId: run.id,
      taskId: running.id,
    };
    const deps = {
      db: board.db,
      queue: board.queue,
      hosts: { github: { fetch, token: null, apiBase: "" }, gitlab: null },
    };
    const child = await createTaskTool(deps, actor, { title: "Follow-up", assigneeHandle: "cody" });
    expect(child.parentTaskId).toBe(running.id);
    // The follow-up serves the goal its parent serves.
    expect(child.goalId).toBe(goal.id);
    // A fifth task is over the goal's cap of 4.
    await expect(createTaskTool(deps, actor, { title: "One too many" })).rejects.toThrow(/capped at 4 tasks/);
    void asRun;
    void cody;
    // With the cap raised, depth still limits: a task filed from the follow-up would be 2 deep.
    await board.db.query("UPDATE goals SET caps = caps || '{\"maxTasks\": 10}' WHERE id = $1", [goal.id]);
    await expect(createTaskTool(deps, { ...actor, taskId: child.id }, { title: "Too deep" })).rejects.toThrow(
      /1 deep/,
    );
    // A person is not capped.
    const byHand = await api.post(`${base}/tasks`, { projectId: goal.projectId, title: "By hand" });
    expect(byHand.status).toBe(201);
  });

  it("a goal's token cap becomes a lifetime budget on the goal that dispatch respects", async () => {
    const { api, base } = await seedCompany(board, "g4@example.com");
    await team(api, base);
    const res = await api.post(`${base}/goals`, { text: "Do it cheaply.", caps: { tokens: 1000 } });
    expect(res.body.spend.tokensCap).toBe(1000);
    const budgets = (await api.get(`${base}/budgets`)).body;
    expect(budgets).toEqual([
      expect.objectContaining({
        scopeKind: "goal",
        scopeId: res.body.id,
        tokensLimit: 1000,
        window: "goal",
        used: 0,
      }),
    ]);
    // Spend past the cap: the next task cannot start.
    const first = res.body.tasks[0];
    const run = (await api.get(`${base}/tasks/${first.id}/runs`)).body[0];
    await board.db.query(
      `INSERT INTO run_usage (company_id, run_id, task_id, teammate_id, project_id, model, input_tokens, output_tokens)
       VALUES ($1, $2, $3, $4, $5, 'claude-sonnet-5', 900, 200)`,
      [res.body.companyId, run.id, first.id, run.teammateId, res.body.projectId],
    );
    await api.post(`${base}/runs/${run.id}/stop`, {});
    const start = await api.post(`${base}/tasks/${first.id}/runs`, {});
    expect(start.status).toBe(409);
    expect(start.body.error).toMatch(/^the goal budget for Do it cheaply is spent: 1,100 of 1,000 tokens/);
    expect((await api.get(`${base}/goals/${res.body.id}`)).body.spend.runTokens).toBe(1100);
    // Another project is not affected.
    const other = await addProject(api, base, "Unrelated");
    const free = (
      await api.post(`${base}/tasks`, {
        projectId: other.id,
        title: "Elsewhere",
        assignee: { kind: "teammate", id: run.teammateId },
      })
    ).body;
    expect((await api.post(`${base}/tasks/${free.id}/runs`, {})).status).toBe(201);
  });

  it("a person changes a goal's caps after creation; the token cap moves the budget with it", async () => {
    const { api, base } = await seedCompany(board, "g6@example.com");
    const { ricky } = await team(api, base);
    const goal = (await api.post(`${base}/goals`, { text: "Change my caps.", caps: { tokens: 1000 } })).body;
    expect(goal.caps).toEqual({ maxTasks: 12, maxDepth: 2, tokens: 1000 });
    // The list carries the spend so the card can show money without a second request.
    const listed = (await api.get(`${base}/goals`)).body;
    expect(listed[0].spend).toMatchObject({ tokensCap: 1000, totalTokens: 0 });
    // Raise the task cap and the token cap: the project's lifetime budget follows.
    const raised = await api.patch(`${base}/goals/${goal.id}/caps`, { maxTasks: 20, tokens: 5000 });
    expect(raised.status).toBe(200);
    expect(raised.body.caps).toEqual({ maxTasks: 20, maxDepth: 2, tokens: 5000 });
    expect(raised.body.spend.tokensCap).toBe(5000);
    let budgets = (await api.get(`${base}/budgets`)).body;
    expect(budgets).toEqual([
      expect.objectContaining({ scopeKind: "goal", scopeId: goal.id, tokensLimit: 5000, window: "goal" }),
    ]);
    // Remove the token cap: the budget goes with it. Other caps stay.
    const freed = await api.patch(`${base}/goals/${goal.id}/caps`, { tokens: null });
    expect(freed.body.caps).toEqual({ maxTasks: 20, maxDepth: 2, tokens: null });
    budgets = (await api.get(`${base}/budgets`)).body;
    expect(budgets).toEqual([]);
    // Nothing to change, an empty body, and a number past the schema are refused.
    expect((await api.patch(`${base}/goals/${goal.id}/caps`, { maxTasks: 20 })).status).toBe(409);
    expect((await api.patch(`${base}/goals/${goal.id}/caps`, {})).status).toBe(400);
    expect((await api.patch(`${base}/goals/${goal.id}/caps`, { maxTasks: 500 })).status).toBe(400);
    // A teammate never widens a cap.
    const token = (await api.post(`${base}/teammates/${ricky.id}/tokens`, {})).body.token;
    expect((await board.api(token).patch(`${base}/goals/${goal.id}/caps`, { maxTasks: 30 })).status).toBe(
      403,
    );
    // The event says what moved.
    const events = (await api.get(`${base}/events`)).body.filter((e: any) => e.type === "goal.caps_changed");
    expect(events).toHaveLength(2);
    expect(events[0].payload).toMatchObject({ changed: ["tokens"], after: { tokens: null } });
    // A stopped goal keeps its caps.
    await api.post(`${base}/goals/${goal.id}/stop`, {});
    expect((await api.patch(`${base}/goals/${goal.id}/caps`, { maxTasks: 3 })).status).toBe(409);
  });

  it("dropping a goal stops the runs waiting for a worker and asks the live one to stop", async () => {
    const { api, base } = await seedCompany(board, "g7@example.com");
    const { cody } = await team(api, base);
    const goal = (await api.post(`${base}/goals`, { text: "Drop me." })).body;
    const first = goal.tasks[0];
    const queued = (await api.get(`${base}/tasks/${first.id}/runs`)).body[0];
    expect(queued.status).toBe("queued");
    // A worker claims it: that run is live. A hand-made task on the project waits for a worker.
    await workerClaim(board, queued.id);
    const byHand = (
      await api.post(`${base}/tasks`, {
        projectId: goal.projectId,
        title: "By hand",
        assignee: { kind: "teammate", id: cody.id },
      })
    ).body;
    const waiting = (await api.post(`${base}/tasks/${byHand.id}/runs`, {})).body;
    expect(waiting.status).toBe("queued");
    const dropped = await api.post(`${base}/goals/${goal.id}/stop`, {});
    expect(dropped.body.status).toBe("stopped");
    // The waiting run is stopped; the live one is asked to stop. What the goal left is cancelled, not
    // put back on the board, and a run that ends on a cancelled task leaves it cancelled.
    expect((await api.get(`${base}/runs/${waiting.id}`)).body.status).toBe("stopped");
    expect((await api.get(`${base}/runs/${queued.id}`)).body).toMatchObject({
      status: "running",
      stopRequested: true,
    });
    const tasks = (await api.get(`${base}/tasks?projectId=${goal.projectId}`)).body as any[];
    expect(tasks.map((t) => t.status)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled"]);
    const stopped = (await api.get(`${base}/events`)).body.find((e: any) => e.type === "goal.stopped");
    expect(stopped.payload).toMatchObject({
      runsStopped: [byHand.number],
      runsAsked: [first.number],
      tasksCancelled: [...goal.tasks.map((t: any) => t.number), byHand.number],
    });
    // A pass starts nothing on a stopped goal.
    const pass = (await api.post(`${base}/peter/pass`, {})).body;
    expect(pass.started).toEqual([]);
  });
});

describe("goals by model (recorded responses)", () => {
  it("asks one round of questions, plans after the answers, and never asks twice", async () => {
    const { api, base } = await seedCompany(modelBoard, "g5@example.com");
    const peter = await seatedPeter(api, base);
    const { ricky, brody, cody } = await team(api, base);
    await api.post(`${base}/departments`, {
      name: "Engineering",
      leadTeammateId: peter.id,
      memberTeammateIds: [cody.id],
    });
    anthropic.queue.push("plan-questions.json");
    const res = await api.post(`${base}/goals`, {
      text: "Send a weekly digest of Gong calls with next steps to #sales every Friday.",
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("needs_you");
    expect(res.body.questions.map((q: any) => q.answer)).toEqual([null, null]);
    expect(res.body.attention).toBe("Peter has 2 questions before planning.");
    expect(res.body.planningUsage).toEqual({ inputTokens: 1420, outputTokens: 310, calls: 1 });
    // The request: Peter's model, the roster in the system prompt, a structured output, no thinking budget.
    const req = anthropic.requests.at(-1)!;
    expect(req.path).toBe("/v1/messages");
    expect(req.headers["x-api-key"]).toBe("test-key-by-name");
    expect(req.body.model).toBe("claude-opus-5-5");
    expect(req.body.system).toContain("@cody (Cody), n8n engineer");
    expect(req.body.system).toContain("@ricky (Ricky), researcher");
    expect(req.body.system).not.toContain("@peter");
    expect(req.body.output_config?.format?.type).toBe("json_schema");
    expect(req.body.messages[0]!.content).toContain("If something essential is missing, ask now");

    // Too few answers is refused; the right number re-plans with the answers in the prompt.
    expect(
      (await api.post(`${base}/goals/${res.body.id}/answers`, { answers: ["#sales at 16:00"] })).status,
    ).toBe(422);
    anthropic.queue.push("plan-tasks.json");
    const answered = await api.post(`${base}/goals/${res.body.id}/answers`, {
      answers: ["#sales at 16:00", "All deals."],
    });
    expect(answered.status).toBe(200);
    expect(answered.body.status).toBe("active");
    expect(answered.body.planner).toBe("model:claude-opus-5");
    expect(answered.body.title).toBe("Weekly Gong digest to #sales");
    expect(anthropic.requests.at(-1)!.body.messages[0]!.content).toContain("A: #sales at 16:00");
    expect(anthropic.requests.at(-1)!.body.messages[0]!.content).toContain("questions must be empty");
    expect(answered.body.tasks.map((t: any) => [t.assignee.id, t.workKind, t.status])).toEqual([
      [ricky.id, "research", "doing"],
      [brody.id, "research", "todo"],
      [cody.id, "build", "todo"],
    ]);
    expect(answered.body.tasks[2].dependsOn).toEqual([answered.body.tasks[1].id]);
    expect(answered.body.tasks[2].declaredOutputs).toEqual(["gong-digest.workflow.json"]);
    expect(answered.body.planningUsage.calls).toBe(2);
    expect(answered.body.spend.planningTokens).toBe(1420 + 310 + 1690 + 940);
    // Routed to the department the model named.
    const depts = (await api.get(`${base}/departments`)).body;
    expect(answered.body.departmentId).toBe(depts[0].id);
    const events = (await api.get(`${base}/events`)).body.map((e: any) => e.type);
    expect(events).toContain("goal.questions");
    expect(events).toContain("goal.answered");
    expect(events).toContain("goal.planned");
  });

  it("with a model, a goal it could not plan waits for a person and starts nothing: refused, declined or unreachable", async () => {
    const { api, base } = await seedCompany(modelBoard, "g6@example.com");
    await team(api, base);
    // Refused twice: the model had the board's reasons for its second try. Nothing is planned by role in its place.
    anthropic.queue.push("plan-invalid.json", "plan-invalid.json");
    const bad = await api.post(`${base}/goals`, { text: "Build the digest." });
    expect(bad.body.status).toBe("needs_you");
    expect(bad.body.attention).toMatch(
      /^I could not make a plan the board accepts \(task 1 names @nobody, who is not on the roster; department "Engineering" does not exist\)\. Nothing has started\./,
    );
    expect(bad.body.tasks).toEqual([]);
    expect(bad.body.planningUsage.calls).toBe(2);
    anthropic.queue.push("refusal.json");
    // The model declines: a company with a model is not planned by role in its place, which would run a
    // smaller goal without saying so. A refusal names nothing to put right, so it is not asked again.
    const refused = await api.post(`${base}/goals`, { text: "Another one." });
    expect(refused.body.status).toBe("needs_you");
    expect(refused.body.attention).toBe(
      "My model declined to plan this. Nothing has started. Hand me the goal again in other words, or pick another brain for me under Teammates.",
    );
    expect(refused.body.tasks).toEqual([]);
    expect(refused.body.planner).toBeNull();
    expect(refused.body.planningUsage.calls).toBe(1);
    // The call fails (nothing queued: the fake answers 500): the same, with the reason.
    const failed = await api.post(`${base}/goals`, { text: "And a third." });
    expect(failed.body.status).toBe("needs_you");
    expect(failed.body.attention).toMatch(
      /^I could not reach my model \(.*no fixture queued.*\)\. Nothing has started\. Hand me the goal again when it answers, or pick another brain for me under Teammates\.$/,
    );
    expect(failed.body.tasks).toEqual([]);
    const said = (await api.get(`${base}/events`)).body.filter((e: any) => e.type === "goal.escalated");
    expect(said.map((e: any) => e.payload.reason)).toContain(refused.body.attention);
    // Once the board has refused a plan, nothing the second try does makes a smaller one by role: the model
    // declining, or its call failing, leaves the goal waiting with the reason the first plan was refused.
    anthropic.queue.push("plan-invalid.json", "refusal.json");
    const declined = await api.post(`${base}/goals`, { text: "A fourth." });
    expect(declined.body.status).toBe("needs_you");
    expect(declined.body.attention).toMatch(
      /^I could not make a plan the board accepts \(task 1 names @nobody, who is not on the roster/,
    );
    expect(declined.body.tasks).toEqual([]);
    expect(declined.body.planner).toBeNull();
    anthropic.queue.push("plan-invalid.json");
    const dropped = await api.post(`${base}/goals`, { text: "A fifth." });
    expect(dropped.body.status).toBe("needs_you");
    expect(dropped.body.attention).toMatch(/task 1 names @nobody, who is not on the roster/);
    expect(dropped.body.tasks).toEqual([]);
  });

  it("is told whether the project has a repository, and plans no change to code without one", async () => {
    const { api, base } = await seedCompany(modelBoard, "g-model-repo@example.com");
    const { ricky, cody } = await team(api, base);
    // A plan that changes code in a project with no repository goes back once with the reason; refused again,
    // the goal waits for a person.
    const before = anthropic.requests.length;
    anthropic.queue.push("plan-code-change.json", "plan-code-change.json");
    const none = (await api.post(`${base}/goals`, { text: "Build the pricing calculator." })).body;
    expect(none.status).toBe("needs_you");
    expect(none.attention).toContain(
      "task 2 is build work with no outputs, and the project has no repository to change",
    );
    expect(none.tasks).toEqual([]);
    const [firstTry, secondTry] = anthropic.requests.slice(before).map((r) => r.body.messages[0]!.content);
    expect(firstTry).toContain("The project has no repository, so there is no code to change");
    expect(secondTry).toMatch(/- task 2 is build work with no outputs/);
    // The same plan for a goal on a repository is accepted: its build task changes the code.
    anthropic.queue.push("plan-code-change.json");
    const onRepo = (
      await api.post(`${base}/goals`, {
        text: "Build the pricing calculator.",
        repoUrl: "https://github.com/acme/pricing",
        defaultBranch: "develop",
      })
    ).body;
    expect(onRepo.planner).toBe("model:claude-opus-5");
    expect(onRepo.tasks.map((t: any) => [t.assignee.id, t.workKind, t.declaredOutputs])).toEqual([
      [ricky.id, "research", ["pricing-research.md"]],
      [cody.id, "build", []],
    ]);
    expect(anthropic.requests.at(-1)!.body.messages[0]!.content).toContain(
      "The project's repository: https://github.com/acme/pricing, branch develop.",
    );
  });

  it("a plan the board cannot accept goes back to the model once, with the reasons", async () => {
    const { api, base } = await seedCompany(modelBoard, "g6b@example.com");
    const { cody } = await team(api, base);
    // The recorded plan names this department.
    await api.post(`${base}/departments`, { name: "Engineering", memberTeammateIds: [cody.id] });
    const before = anthropic.requests.length;
    anthropic.queue.push("plan-invalid.json", "plan-tasks.json");
    const goal = await api.post(`${base}/goals`, { text: "Build the digest." });
    expect(goal.body.status).toBe("active");
    expect(goal.body.planner).toBe("model:claude-opus-5");
    // Both calls are counted, and the second read why the first was not accepted.
    expect(goal.body.planningUsage.calls).toBe(2);
    const [firstTry, secondTry] = anthropic.requests.slice(before).map((r) => r.body.messages[0]!.content);
    expect(firstTry).not.toMatch(/did not accept/);
    expect(secondTry).toMatch(
      /The board did not accept your last plan for this goal:\n- task 1 names @nobody/,
    );
    expect(secondTry).toContain(firstTry);
  });
});

// The company Peter designed on a live board on 2026-12-01 and the goal handed to it that day
// (fixtures/anthropic/README.md): three departments, each with a reviewer he invented or took from a template.
// Its first plan gave a task to the safety reviewer, was refused twice, and the goal ran as one research
// task without saying so; the sentence at the goal's end was the workaround.
const LIVE_GOAL =
  "Design our first product for a brand client: a daytime focus formula. Research the published human evidence for four candidate ingredients (caffeine, L-theanine, bacopa monnieri and citicoline) with cited sources, then write a formula sheet with per-serving doses and safety notes, and a one-page pitch we could send to a prospective supplement brand. Deliver documents only; contact nobody. Give tasks only to Ricky 2, Fenna and Paige: Sage and the Verifiers review that work and get no tasks of their own.";

describe("goals in a company Peter designed (recorded responses)", () => {
  async function designedCompany(email: string) {
    const seeded = await seedCompany(modelBoard, email);
    anthropic.queue.push("org-proposal-live.json");
    const draft = (await seeded.api.post(`${seeded.base}/drafts/org`, { brief: "A nootropics maker." })).body;
    expect((await seeded.api.post(`${seeded.base}/drafts/${draft.id}/accept`, {})).status).toBe(200);
    return seeded;
  }

  // Live run, 2026-12-02: "Order 5 kg of L-theanine" was planned as a draft order in a document, the goal
  // closed as Done, and no approval was ever asked. Peter had been told a department's write policy as one
  // bare word ("drafts") and nothing about what its teammates can reach.
  it("tells the model what a write policy means and what each teammate can reach, so a live write is planned as one", async () => {
    const seeded = await seedCompany(modelBoard, "g-live3@example.com");
    const { api, base } = seeded;
    await api.post(`${base}/connections`, { name: "web", kind: "web" });
    await api.post(`${base}/connections`, {
      name: "hubspot",
      catalogId: "hubspot",
      url: "https://mcp.hubspot.test/mcp",
      authEnvName: "HUBSPOT_MCP_TOKEN",
    });
    anthropic.queue.push("org-proposal-live.json");
    const draft = (await api.post(`${base}/drafts/org`, { brief: "A nootropics maker." })).body;
    expect((await api.post(`${base}/drafts/${draft.id}/accept`, {})).status).toBe(200);
    anthropic.queue.push("refusal.json");
    await api.post(`${base}/goals`, { text: "Add our three warmest leads to HubSpot." });
    const system = anthropic.requests.at(-1)!.body.system!;
    // Each teammate with what it can reach, in the words of what happens when it uses it.
    expect(system).toMatch(
      /- @ricky2 \(Ricky 2\), [^\n]*, in Ingredient Research; can reach: web \(reads\)\n/,
    );
    expect(system).toMatch(
      /- @paige \(Paige\), [^\n]*, in Business Development; can reach: web \(reads\), hubspot \(reads, and proposes writes where the task's department allows\)\n/,
    );
    // Each department's write policy, said, not named.
    expect(system).toContain(
      "- Ingredient Research (read only: nothing its teammates produce is applied to a live system)",
    );
    expect(system).toContain(
      "- Business Development (drafts: its teammates make drafts freely; a write to a live system is proposed with a tool, waits for a person to approve it, and is then carried out)",
    );
    // And what to do with a goal that asks for something done in a live system.
    expect(system).toContain("plan a task whose brief says to propose that write with the tool");
    expect(system).toContain("Do not swap it for a draft in a document unless the owner asked for a draft");
    // Switched off, a connection is nothing a teammate can reach.
    const hubspot = (await api.get(`${base}/connections`)).body.find((c: any) => c.name === "hubspot");
    await api.patch(`${base}/connections/${hubspot.id}`, { enabled: false });
    anthropic.queue.push("refusal.json");
    await api.post(`${base}/goals`, { text: "And a fourth lead." });
    expect(anthropic.requests.at(-1)!.body.system).toMatch(
      /- @paige \(Paige\), [^\n]*, in Business Development; can reach: web \(reads\)\n/,
    );
  });

  it("plans a goal across the departments, and tells the model who reviews and gets no task", async () => {
    const { api, base } = await designedCompany("g-live1@example.com");
    anthropic.queue.push("plan-live.json");
    const goal = (await api.post(`${base}/goals`, { text: LIVE_GOAL })).body;
    expect(goal.status).toBe("active");
    expect(goal.planner).toBe("model:claude-opus-5-5");
    const mates = (await api.get(`${base}/teammates`)).body;
    const depts = (await api.get(`${base}/departments`)).body;
    const where = (t: any) => [
      mates.find((m: any) => m.id === t.assignee.id).name,
      depts.find((d: any) => d.id === t.departmentId).name,
    ];
    expect(goal.tasks.map(where)).toEqual([
      ...Array.from({ length: 5 }, () => ["Ricky 2", "Ingredient Research"]),
      ["Fenna", "Formulation"],
      ["Paige", "Business Development"],
    ]);
    // The team the model may give work to, and the reviewers apart from it.
    const system = anthropic.requests.at(-1)!.body.system!;
    const [team, reviewers] = system.split("\nReviewers (");
    expect(team).toContain("- @fenna (Fenna), formulator, 0 open tasks, in Formulation");
    expect(team).not.toMatch(/@sage|@verifier/);
    for (const line of [
      "- @verifier (Verifier), reviewer, in Ingredient Research",
      "- @sage (Sage), safety reviewer, in Formulation",
      "- @verifier3 (Verifier 3), reviewer, in Business Development",
    ])
      expect(reviewers).toContain(line);
    expect(reviewers).toContain("write it into the acceptance criteria of the task it checks");
  });

  it("a plan that gives a reviewer a task is refused twice, and the goal waits for a person instead of running smaller", async () => {
    const { api, base } = await seedCompany(modelBoard, "g-live2@example.com");
    // The recorded plan gives its sixth task to @fenna. Here Fenna is the safety reviewer, as Sage was on the
    // day, so the board refuses it as it refused that day's plan, which nothing kept.
    await addTeammate(api, base, "Ricky 2", "researcher");
    await addTeammate(api, base, "Fenna", "safety reviewer");
    await addTeammate(api, base, "Paige", "pitch lead");
    const before = anthropic.requests.length;
    anthropic.queue.push("plan-live.json", "plan-live.json");
    const res = await api.post(`${base}/goals`, { text: LIVE_GOAL });
    expect(res.status).toBe(201);
    const goal = res.body;
    // Planning by role would have run this as one research task for Ricky 2. Nothing starts instead.
    expect(goal.status).toBe("needs_you");
    expect(goal.tasks).toEqual([]);
    expect(goal.attention).toBe(
      "I could not make a plan the board accepts (task 6 is assigned to @fenna, a reviewer: reviewers get no tasks). Nothing has started. Hand me the goal again, saying who should do what.",
    );
    expect(goal.planner).toBeNull();
    expect(goal.planningUsage.calls).toBe(2);
    // The second try was told which task, whose, and why.
    const second = anthropic.requests.slice(before)[1]!.body.messages[0]!.content;
    expect(second).toContain("- task 6 is assigned to @fenna, a reviewer: reviewers get no tasks");
    const events = (await api.get(`${base}/events`)).body;
    expect(events.find((e: any) => e.type === "goal.escalated").payload.reason).toBe(goal.attention);
    expect(events.map((e: any) => e.type)).not.toContain("goal.planned");
    expect(events.map((e: any) => e.type)).not.toContain("run.queued");
  });
});

const BASE_SHA = "0253df7ed00df5f84097e01499f26e4be2f011cf";

/** The assignee's queued run delivers files (in a checkout of the branch when there is one) and completes. */
async function deliver(
  api: Api,
  base: string,
  task: { id: string },
  files: Record<string, string>,
  usage: { inputTokens: number; outputTokens: number } = { inputTokens: 0, outputTokens: 0 },
) {
  const run = (await api.get(`${base}/tasks/${task.id}/runs`)).body.find((r: any) => r.status === "queued");
  expect(run).toBeTruthy();
  const { token, api: asRun } = await workerClaim(board, run.id);
  for (const [path, content] of Object.entries(files))
    await asRun.post(`/api/worker/runs/${run.id}/artifacts`, {
      path,
      kind: path.endsWith(".md") ? "document" : "file",
      content,
    });
  await asRun.post(`/api/worker/runs/${run.id}/artifacts`, {
    path: "changes.diff",
    kind: "diff",
    content: Object.entries(files)
      .map(([path, content]) => renderNewFileDiff(path, content))
      .join(""),
  });
  await workerComplete(board, token, run.id, {
    status: "completed",
    summary: "Delivered.",
    baseSha: BASE_SHA,
    usage,
  });
  return (await api.get(`${base}/tasks/${task.id}/review`)).body;
}

describe("a goal on a repository (the M4 demo)", () => {
  for (const existing of [false, true])
    it(`one typed goal ${existing ? "in a project that exists on a repository" : "that opens its project on a repository"} ends in a reviewed pull request, and only its build work opens one`, async () => {
      const { api, base, companyId } = await seedCompany(board, `g-pr-${existing}@example.com`);
      const { verifier } = await team(api, base);
      const repo = { repoUrl: "https://github.com/acme/gtm-automations.git", defaultBranch: "develop" };
      const where = existing
        ? { projectId: (await api.post(`${base}/projects`, { name: "GTM automations", ...repo })).body.id }
        : repo;
      const created = await api.post(`${base}/goals`, {
        text: "Add a weekly digest of new deals to the app.",
        ...where,
      });
      expect(created.status).toBe(201);
      const goal = created.body;
      expect(goal.openedProject).toBe(!existing);
      const [research, requirements, build] = goal.tasks;
      const deps = {
        db: board.db,
        queue: board.queue,
        hosts: {
          github: { fetch: github.fetch, token: "ghs_test_token", apiBase: "https://api.github.test" },
          gitlab: null,
        },
      } as unknown as Parameters<typeof approveTool>[0];

      // The assignee's run delivers; the reviewer teammate approves through its board tool.
      const deliverAndApprove = async (task: any, files: Record<string, string>) => {
        const review = await deliver(api, base, task, files);
        expect(review.reviewer).toMatchObject({ kind: "teammate", id: verifier.id });
        return approveTool(
          deps,
          {
            companyId,
            teammateId: verifier.id,
            teammateName: "Verifier",
            handle: "verifier",
            runId: null,
            taskId: task.id,
          },
          { summary: "Meets the brief." },
        );
      };

      // Research and requirements are documents: approved, Done, and no pull request.
      const sources = "\n\n# Sources\n\n- https://example.com/deals-api\n";
      const researched = await deliverAndApprove(research, { "research.md": `# Deals${sources}` });
      expect(researched).toMatchObject({ status: "approved", taskStatus: "done", pullRequests: [] });
      await api.post(`${base}/peter/pass`, {});
      const required = await deliverAndApprove(requirements, {
        "requirements.md": `# Weekly digest${sources}`,
      });
      expect(required.pullRequests).toEqual([]);

      // The build is the change to the code: its approval opens the pull request to the branch.
      await api.post(`${base}/peter/pass`, {});
      github.requests.length = 0;
      const built = await deliverAndApprove(build, {
        "src/digest.ts": 'export const digest = (deals: string[]) => deals.join("\\n");\n',
      });
      expect(built.taskStatus).toBe("done");
      expect(built.pullRequests).toEqual([
        expect.objectContaining({
          provider: "github",
          repo: "acme/gtm-automations",
          baseBranch: "develop",
          headBranch: `rosterdock/task-${build.number}`,
          status: "opened",
          number: 42,
        }),
      ]);
      const pull = github.requests.find((r) => r.method === "POST" && r.path.endsWith("/pulls"))!.body;
      expect(pull).toMatchObject({
        base: "develop",
        head: `rosterdock/task-${build.number}`,
        title: `Task ${build.number}: ${build.title}`,
      });
      // Every task is Done: the next pass closes the goal, and merging stays with a person.
      await api.post(`${base}/peter/pass`, {});
      expect((await api.get(`${base}/goals/${goal.id}`)).body.status).toBe("done");
      const types = (await api.get(`${base}/events`)).body.map((e: any) => e.type);
      expect(types.filter((t: string) => t === "pr.opened")).toHaveLength(1);
      expect(types).toContain("goal.done");
    });
});

describe("a goal in a project that exists", () => {
  it("puts its tasks there and leaves the project, and the work filed by hand in it, alone", async () => {
    const { api, base } = await seedCompany(board, "g-shared@example.com");
    const { cody } = await team(api, base);
    const project = (
      await api.post(`${base}/projects`, {
        name: "RosterDock",
        goal: "The product's own repository.",
        repoUrl: "https://github.com/acme/rosterdock",
      })
    ).body;
    const byHand = (
      await api.post(`${base}/tasks`, {
        projectId: project.id,
        title: "Fix the typo",
        assignee: { kind: "teammate", id: cody.id },
      })
    ).body;
    expect(byHand.goalId).toBeNull();
    const res = await api.post(`${base}/goals`, {
      text: "Add a dark theme.",
      projectId: project.id,
      caps: { maxTasks: 3 },
    });
    expect(res.status).toBe(201);
    const goal = res.body;
    expect(goal).toMatchObject({ projectId: project.id, openedProject: false, status: "active" });
    // Peter's three tasks fit the goal's cap of three though the project holds other work, and its build
    // changes the project's repository.
    expect(goal.tasks.map((t: any) => [t.projectId, t.goalId])).toEqual(Array(3).fill([project.id, goal.id]));
    expect(goal.tasks[2]).toMatchObject({ workKind: "build", declaredOutputs: [] });
    // The project keeps its name and goal text; no project opened; the feed says where the goal went.
    expect((await api.get(`${base}/projects/${project.id}`)).body).toMatchObject({
      name: "RosterDock",
      goal: "The product's own repository.",
    });
    const events = (await api.get(`${base}/events`)).body;
    expect(events.filter((e: any) => e.type === "project.created")).toHaveLength(1);
    expect(events.find((e: any) => e.type === "goal.created").payload).toMatchObject({
      projectId: project.id,
      projectName: "RosterDock",
    });
    // Its runs read the goal, which the project's own text does not carry.
    const run = (await api.get(`${base}/tasks/${goal.tasks[0].id}/runs`)).body[0];
    const { pack } = await workerClaim(board, run.id);
    expect(pack).toMatch(/## Goal\n[^\n]+\n\nAdd a dark theme\.\n\nOutcome: /);
    // Work filed by hand afterwards stays outside it; a second goal in the project gets its own tasks.
    const later = (await api.post(`${base}/tasks`, { projectId: project.id, title: "Bump a dependency" }))
      .body;
    expect(later.goalId).toBeNull();
    const second = (
      await api.post(`${base}/goals`, { text: "Write the release notes.", projectId: project.id })
    ).body;
    expect(second.tasks.length).toBeGreaterThan(0);
    expect(second.tasks.every((t: any) => t.goalId === second.id)).toBe(true);
    expect((await api.get(`${base}/goals/${goal.id}`)).body.tasks.map((t: any) => t.id)).toEqual(
      goal.tasks.map((t: any) => t.id),
    );
    // Stopping the first goal cancels its own tasks only.
    await api.post(`${base}/goals/${goal.id}/stop`, {});
    const tasks = (await api.get(`${base}/tasks?projectId=${project.id}`)).body as any[];
    const status = (id: string) => tasks.find((t) => t.id === id).status;
    expect(goal.tasks.map((t: any) => status(t.id))).toEqual(["cancelled", "cancelled", "cancelled"]);
    expect([byHand, later, ...second.tasks].some((t: any) => status(t.id) === "cancelled")).toBe(false);
    // A project in another company is not one to go into; nor are a project and a repository at once.
    const other = await seedCompany(board, "g-shared-other@example.com");
    const theirs = await addProject(other.api, other.base, "Theirs");
    expect((await api.post(`${base}/goals`, { text: "Into theirs.", projectId: theirs.id })).status).toBe(
      422,
    );
    expect(
      (
        await api.post(`${base}/goals`, {
          text: "Both at once.",
          projectId: project.id,
          repoUrl: "https://github.com/acme/elsewhere",
        })
      ).status,
    ).toBe(400);
  });

  it("closes when its own tasks are done, and counts only its own runs against its spend and cap", async () => {
    const { api, base } = await seedCompany(board, "g-shared-close@example.com");
    const ricky = await addTeammate(api, base, "Ricky", "researcher");
    const project = (await api.post(`${base}/projects`, { name: "Shared" })).body;
    // Work in the project before the goal, open and already spent past what the goal's cap allows.
    const open = (
      await api.post(`${base}/tasks`, {
        projectId: project.id,
        title: "Still open",
        assignee: { kind: "teammate", id: ricky.id },
      })
    ).body;
    const run = (await api.post(`${base}/tasks/${open.id}/runs`, {})).body;
    await board.db.query(
      `INSERT INTO run_usage (company_id, run_id, task_id, teammate_id, project_id, model, input_tokens, output_tokens)
       VALUES ($1, $2, $3, $4, $5, 'claude-sonnet-5', 4000, 1000)`,
      [open.companyId, run.id, open.id, ricky.id, project.id],
    );
    await api.post(`${base}/runs/${run.id}/stop`, {});
    // The goal's one research task starts: the project's spend is not the goal's.
    const goal = (
      await api.post(`${base}/goals`, {
        text: "Write one research note.",
        projectId: project.id,
        caps: { tokens: 1000 },
      })
    ).body;
    expect(goal.tasks.map((t: any) => t.status)).toEqual(["doing"]);
    expect(goal.spend).toMatchObject({ runTokens: 0, tokensCap: 1000 });
    const review = await deliver(
      api,
      base,
      goal.tasks[0],
      { "research.md": "# Note\n\n# Sources\n\n- https://example.com/a\n" },
      { inputTokens: 300, outputTokens: 100 },
    );
    expect((await api.get(`${base}/goals/${goal.id}`)).body.spend.runTokens).toBe(400);
    const budget = (await api.get(`${base}/budgets`)).body.find((b: any) => b.scopeId === goal.id);
    expect(budget).toMatchObject({ scopeKind: "goal", used: 400, percent: 40 });
    // Approved: the goal's every task is Done, so it closes with the hand-filed task still open.
    expect((await api.post(`${base}/reviews/${review.id}/approve`, {})).body.taskStatus).toBe("done");
    expect((await api.post(`${base}/peter/pass`, {})).body.closed).toEqual([goal.id]);
    expect((await api.get(`${base}/goals/${goal.id}`)).body.status).toBe("done");
    expect((await api.get(`${base}/tasks/${open.id}`)).body.status).not.toBe("done");
  });
});

describe("one planner per goal", () => {
  it("plans a goal once when two passes reach it together, and a dead planner's claim runs out", async () => {
    const { owner, api, base, companyId } = await seedCompany(board, "claim@example.com");
    await seatedPeter(api, base);
    await team(api, base);
    // A model as slow as a CLI call, counting how often it is asked.
    let calls = 0;
    const slow: PeterModel = {
      available: true,
      async complete(req) {
        calls++;
        await new Promise((r) => setTimeout(r, 300));
        const output = {
          title: "Claimed once",
          background: "",
          outcome: "One research note.",
          doneDefinition: "The note exists.",
          questions: [],
          department: null,
          tasks: [
            {
              title: "Research it",
              brief: "Write the note.",
              assignee: "@ricky",
              workKind: "research" as const,
              outputs: ["note.md"],
              criteria: [{ text: "The note answers the goal", weight: 1 }],
              dependsOn: [],
            },
          ],
        };
        return {
          output: output as never,
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          model: req.model,
        };
      },
    };
    const deps: PeterDeps = {
      db: board.db,
      queue: board.queue,
      github: { fetch, token: null, apiBase: "" } as unknown as PeterDeps["github"],
      model: slow,
    };
    const actor = { kind: "user" as const, id: owner.userId };
    const tasksOf = async (goalId: string) =>
      (
        await board.db.query(
          "SELECT count(*)::int AS n FROM tasks t JOIN goals g ON g.project_id = t.project_id WHERE g.id = $1",
          [goalId],
        )
      ).rows[0].n;

    // The request and the loop at once: one model call, one set of tasks; the other pass leaves the goal alone.
    const goal = await createGoal(deps, companyId, actor, { text: "Write one research note." });
    const [a, b] = await Promise.all([planGoal(deps, goal.id), planGoal(deps, goal.id)]);
    expect(calls).toBe(1);
    expect([a.status, b.status].sort()).toEqual(["active", "planning"]);
    expect(await tasksOf(goal.id)).toBe(1);
    const after = (await board.db.query("SELECT status, planning_since FROM goals WHERE id = $1", [goal.id]))
      .rows[0];
    expect(after).toEqual({ status: "active", planning_since: null });

    // A claim that is still fresh is respected; one older than any model call is a planner that died.
    const held = await createGoal(deps, companyId, actor, { text: "Another note, held." });
    await board.db.query("UPDATE goals SET planning_since = now() WHERE id = $1", [held.id]);
    expect((await planGoal(deps, held.id)).status).toBe("planning");
    expect(calls).toBe(1);
    await board.db.query("UPDATE goals SET planning_since = now() - interval '11 minutes' WHERE id = $1", [
      held.id,
    ]);
    expect((await planGoal(deps, held.id)).status).toBe("active");
    expect(calls).toBe(2);
    expect(await tasksOf(held.id)).toBe(1);
  });
});
