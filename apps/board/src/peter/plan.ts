// Intake and decomposition. A goal becomes a plan: background, outcome, done
// definition, at most a few clarifying questions, and tasks with briefs,
// acceptance criteria, expected outputs, dependencies (a DAG by construction)
// and an assignee chosen by role and load. The model produces the plan when
// Peter has one; the heuristic produces it otherwise, and when the model
// declines or its call fails. A plan that does not validate goes back to the
// model once with the reasons; refused again, the goal waits for a person
// (goals.ts). Both are pure functions of the goal and the roster.
// The intake shape is the v1 prototype planner's task pack, with lanes
// replaced by teammates and departments.

import { z } from "zod";

export const MAX_PLAN_TASKS = 12;
export const MAX_QUESTIONS = 4;
/** Peter asks once; after the answers he plans. */
export const MAX_QUESTION_ROUNDS = 1;

export interface RosterMate {
  id: string;
  name: string;
  handle: string;
  role: string;
  /** Tasks not done that are assigned to this teammate. */
  load: number;
  departmentIds: string[];
  /** The connections in its toolbox that are switched on, each to read or to read and propose writes. */
  tools?: { connection: string; mode: "read" | "ask" }[];
}

export interface RosterDepartment {
  id: string;
  name: string;
  writePolicy: string;
}

export interface Roster {
  teammates: RosterMate[];
  departments: RosterDepartment[];
  /** The manager planning; never assigned work. */
  managerId: string;
}

export interface PlanInput {
  goal: string;
  /** Answered questions so far: [{text, answer}]. */
  answers: { text: string; answer: string }[];
  /** False once Peter has used his question round. */
  mayAsk: boolean;
  maxTasks: number;
  /** Route to this department only (a lead planning its own department). */
  departmentId: string | null;
  /** The project's repository and the branch its pull requests go to; null: there is no code to change. */
  repo: { url: string; branch: string } | null;
  /** Why the board did not accept the model's first plan; the second try reads it. */
  refused?: string[];
}

export const PlanTaskSchema = z.object({
  title: z.string().min(1).max(300),
  brief: z.string().max(20_000),
  /** @handle of the teammate to assign. */
  assignee: z.string().min(1).max(64),
  workKind: z.enum(["build", "research"]),
  /** Flat file names the run must produce. */
  outputs: z.array(z.string().min(1).max(200)).max(20),
  criteria: z.array(z.object({ text: z.string().min(1).max(500), weight: z.number() })).max(10),
  /** Zero-based indexes of EARLIER tasks this one waits on. */
  dependsOn: z.array(z.number().int()).max(10),
});

export const PlanSchema = z.object({
  /** Short project name. */
  title: z.string().min(1).max(120),
  background: z.string().max(4000),
  outcome: z.string().max(2000),
  doneDefinition: z.string().max(1000),
  /** Questions for the person; empty when the goal is clear enough to plan. */
  questions: z.array(z.string().min(1).max(500)).max(MAX_QUESTIONS),
  /** Department name the goal belongs to, or null. */
  department: z.string().nullable(),
  tasks: z.array(PlanTaskSchema).max(MAX_PLAN_TASKS),
});
export type Plan = z.infer<typeof PlanSchema>;
export type PlanTask = z.infer<typeof PlanTaskSchema>;

const OUTPUT_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;

/**
 * A plan must name teammates that exist (never the manager, never a
 * reviewer), form a DAG, stay within the cap, and use flat output names.
 * Without a repository there is no code to change, so build work names the
 * files it delivers. Returns the reasons it does not, empty when it does.
 */
export function validatePlan(
  plan: Plan,
  roster: Roster,
  maxTasks: number,
  project: { repository: boolean },
): string[] {
  const errors: string[] = [];
  const handles = new Map(roster.teammates.map((t) => [t.handle, t]));
  if (plan.questions.length === 0 && plan.tasks.length === 0) errors.push("no tasks and no questions");
  if (plan.tasks.length > maxTasks) errors.push(`${plan.tasks.length} tasks is over the cap of ${maxTasks}`);
  plan.tasks.forEach((t, i) => {
    const mate = handles.get(t.assignee.replace(/^@/, "").toLowerCase());
    if (!mate) errors.push(`task ${i + 1} names @${t.assignee.replace(/^@/, "")}, who is not on the roster`);
    else if (mate.id === roster.managerId) errors.push(`task ${i + 1} is assigned to the manager`);
    else if (isReviewer(mate.role))
      errors.push(`task ${i + 1} is assigned to @${mate.handle}, a reviewer: reviewers get no tasks`);
    for (const d of t.dependsOn) {
      if (d < 0 || d >= i) errors.push(`task ${i + 1} depends on task ${d + 1}, which is not earlier`);
    }
    for (const o of t.outputs)
      if (!OUTPUT_NAME.test(o)) errors.push(`task ${i + 1} output "${o}" is not a flat file name`);
    if (t.workKind === "build" && !t.outputs.length && !project.repository)
      errors.push(
        `task ${i + 1} is build work with no outputs, and the project has no repository to change: name the files it delivers`,
      );
    for (const c of t.criteria)
      if (!(c.weight > 0) || c.weight > 100)
        errors.push(`task ${i + 1} has a criterion with weight ${c.weight}`);
  });
  if (plan.department && !roster.departments.some((d) => d.name === plan.department))
    errors.push(`department "${plan.department}" does not exist`);
  return errors;
}

export function isReviewer(role: string): boolean {
  return /(review|verif|\bqa\b|quality)/i.test(role);
}
export function isManager(role: string): boolean {
  return /(project manager|\bpm\b|manager)/i.test(role);
}
function isResearcher(role: string): boolean {
  return /(research|analyst)/i.test(role);
}
function isRequirements(role: string): boolean {
  return /(requirement|product)/i.test(role);
}
function isBuilder(role: string): boolean {
  return /(engineer|developer|build|architect|programmer|ops)/i.test(role);
}

/** Fewest open tasks first, then seniority. Never the manager, never a reviewer. */
export function pickByLoad(
  mates: RosterMate[],
  roster: Roster,
  departmentId: string | null,
): RosterMate | null {
  const eligible = mates.filter(
    (m) => m.id !== roster.managerId && !isReviewer(m.role) && !isManager(m.role),
  );
  const inDept = departmentId ? eligible.filter((m) => m.departmentIds.includes(departmentId)) : [];
  const pool = inDept.length ? inDept : eligible;
  return [...pool].sort((a, b) => a.load - b.load)[0] ?? null;
}

function shortTitle(goal: string): string {
  const first = goal.split(/[.\n]/)[0]?.trim() ?? goal;
  return (first.length > 80 ? `${first.slice(0, 77)}…` : first) || "Goal";
}

/**
 * The model-free plan: research when there is a researcher, requirements when
 * there is one, then the build, each waiting on the previous. One task per
 * stage, assigned by load. A goal with no one to do it yields a question.
 */
export function heuristicPlan(input: PlanInput, roster: Roster): Plan {
  const title = shortTitle(input.goal);
  const dept = input.departmentId
    ? (roster.departments.find((d) => d.id === input.departmentId) ?? null)
    : null;
  const byKind = (pred: (role: string) => boolean) =>
    pickByLoad(
      roster.teammates.filter((m) => pred(m.role)),
      roster,
      input.departmentId,
    );
  const researcher = byKind(isResearcher);
  const requirements = byKind(isRequirements);
  const builder = byKind(isBuilder);
  const anyone = pickByLoad(roster.teammates, roster, input.departmentId);
  const tasks: PlanTask[] = [];
  const answers = input.answers.length
    ? `\n\nAnswers from the owner:\n${input.answers.map((a) => `- ${a.text}\n  ${a.answer}`).join("\n")}`
    : "";
  const brief = (what: string) => `${what}\n\nGoal: ${input.goal}${answers}`;
  if (researcher) {
    tasks.push({
      title: `Research: ${title}`,
      brief: brief(
        "Find out what is already there and what the constraints are. Write research.md with findings, options and a Sources section that cites every source.",
      ),
      assignee: researcher.handle,
      workKind: "research",
      outputs: ["research.md"],
      criteria: [
        { text: "Findings answer the goal's questions with evidence", weight: 2 },
        { text: "Every claim cites a source", weight: 1 },
      ],
      dependsOn: [],
    });
  }
  if (requirements) {
    tasks.push({
      title: `Requirements: ${title}`,
      brief: brief(
        "Write requirements.md: the format, schedule, inputs, outputs and acceptance criteria a builder needs, with open questions listed at the end.",
      ),
      assignee: requirements.handle,
      workKind: "research",
      outputs: ["requirements.md"],
      criteria: [
        { text: "A builder can implement from this without asking", weight: 2 },
        { text: "Acceptance criteria are observable", weight: 1 },
      ],
      dependsOn: tasks.length ? [tasks.length - 1] : [],
    });
  }
  const worker = builder ?? (tasks.length ? null : anyone);
  if (worker) {
    tasks.push({
      title: `Build: ${title}`,
      brief: brief(
        input.repo
          ? "Implement the goal in the repository. Keep the change small and reviewable; do not commit, your diff is captured."
          : "Produce the deliverable for the goal in your working directory and describe it in the handover.",
      ),
      assignee: worker.handle,
      workKind: "build",
      outputs: input.repo ? [] : ["deliverable.md"],
      criteria: [
        { text: "The goal's outcome is met", weight: 3 },
        { text: "No credential values anywhere", weight: 1 },
      ],
      dependsOn: tasks.length ? [tasks.length - 1] : [],
    });
  }
  // Route the goal to the one department every assignee sits in, so its lead tends it from here on.
  const assigned = tasks
    .map((t) => roster.teammates.find((m) => m.handle === t.assignee))
    .filter((m): m is RosterMate => !!m);
  const shared = assigned.length
    ? roster.departments.find((d) => assigned.every((m) => m.departmentIds.includes(d.id)))
    : undefined;
  // The heuristic never asks: with nobody to do the work, the goal escalates to a person instead.
  return {
    title,
    background: `Handed to Peter as a goal: ${input.goal}`,
    outcome: input.answers[0]?.answer ?? `The goal is delivered and reviewed: ${title}`,
    doneDefinition: "Every task is approved in review; the last review's outputs answer the goal.",
    questions: [],
    department: dept?.name ?? shared?.name ?? null,
    tasks: tasks.slice(0, input.maxTasks),
  };
}

// --- Prompts for the model path ---------------------------------------------

/** A department's write policy as the planner reads it: what its teammates may do to a live system. */
const WRITE_POLICY_MEANS: Record<string, string> = {
  readonly: "read only: nothing its teammates produce is applied to a live system",
  drafts:
    "drafts: its teammates make drafts freely; a write to a live system is proposed with a tool, waits for a person to approve it, and is then carried out",
  ask: "every write asks: any write is proposed with a tool, waits for a person to approve it, and is then carried out",
};

export function plannerSystemPrompt(roster: Roster): string {
  const seats = (m: RosterMate) =>
    m.departmentIds.length
      ? `, in ${m.departmentIds.map((d) => roster.departments.find((x) => x.id === d)?.name ?? d).join("/")}`
      : "";
  const others = roster.teammates.filter((m) => m.id !== roster.managerId);
  // What a teammate can reach, as what happens when it uses it. A grant to write counts for nothing where
  // every department the teammate sits in is read only.
  const readOnly = (m: RosterMate) =>
    m.departmentIds.length > 0 &&
    m.departmentIds.every((d) => roster.departments.find((x) => x.id === d)?.writePolicy === "readonly");
  const reach = (m: RosterMate) =>
    m.tools?.length
      ? `; can reach: ${m.tools
          .map(
            (t) =>
              `${t.connection} (${t.mode === "ask" && !readOnly(m) ? "reads, and proposes writes for a person to approve" : "reads"})`,
          )
          .join(", ")}`
      : "";
  // The reviewers are listed apart: a role like "safety reviewer" reads as someone to hand the safety work to.
  const team = others
    .filter((m) => !isReviewer(m.role))
    .map(
      (m) =>
        `- @${m.handle} (${m.name}), ${m.role}, ${m.load} open task${m.load === 1 ? "" : "s"}${seats(m)}${reach(m)}`,
    )
    .join("\n");
  const reviewers = others
    .filter((m) => isReviewer(m.role))
    .map((m) => `- @${m.handle} (${m.name}), ${m.role}${seats(m)}`)
    .join("\n");
  const depts =
    roster.departments
      .map((d) => `- ${d.name} (${WRITE_POLICY_MEANS[d.writePolicy] ?? d.writePolicy})`)
      .join("\n") || "- none";
  return [
    "You are Peter, the project manager of an AI company on the RosterDock board. You plan; you never execute.",
    "Turn the owner's goal into a plan the team can run without you: background, the required outcome, a verifiable done definition, and tasks.",
    "",
    "The team you give work to (assign by role, prefer the least loaded; never assign yourself):",
    team || "- nobody yet",
    "",
    "Reviewers (never give one a task: every task is reviewed automatically, by a reviewer in its department first):",
    reviewers || "- none: a person reviews",
    "A check the goal needs (safety, accuracy, compliance, sign-off) is a review, not a task: write it into the acceptance criteria of the task it checks, and that task's reviewer scores it.",
    "",
    "Departments:",
    depts,
    "",
    "Rules:",
    `- At most ${MAX_PLAN_TASKS} tasks. Each task has a brief the assignee can act on alone, 1 to 4 weighted acceptance criteria the reviewer scores, and expected outputs as flat file names (research and documents as .md; code tasks in a repository leave outputs empty, their diff is reviewed).`,
    "- workKind is research for documents with sources, build for code or deliverables.",
    "- dependsOn lists zero-based indexes of EARLIER tasks only; the first task has none. Keep chains short so work runs in parallel where it can.",
    `- Ask at most ${MAX_QUESTIONS} clarifying questions, and only when the answer changes the plan. When you ask, leave tasks empty. When you have enough, questions is empty and tasks is full.`,
    "- When the goal asks for something to be done in a live system (an order placed, a message sent, a record changed) and a teammate can reach a tool that does it, plan a task whose brief says to propose that write with the tool: the board holds it until a person approves it and then carries it out, and the task is done when the write has gone through. Do not swap it for a draft in a document unless the owner asked for a draft. When nobody can reach such a tool, or the department is read only, plan the draft and say in the done definition that a person must carry it out.",
    "- Never include credential values; refer to credentials by name.",
    "- department is one of the department names above, or null.",
  ].join("\n");
}

export function plannerUserPrompt(input: PlanInput): string {
  const lines = [`Goal from the owner:\n${input.goal}`];
  lines.push(
    input.repo
      ? `\nThe project's repository: ${input.repo.url}, branch ${input.repo.branch}. A build task changes its code: it starts from a fresh checkout, its diff is reviewed, and an approved review opens a pull request to ${input.repo.branch}. Research documents are reviewed on the board and open no pull request.`
      : "\nThe project has no repository, so there is no code to change: a build task delivers the files it names as outputs.",
  );
  if (input.answers.length) {
    lines.push("\nYou asked, and the owner answered:");
    for (const a of input.answers) lines.push(`Q: ${a.text}\nA: ${a.answer}`);
  }
  lines.push(
    input.mayAsk
      ? "\nIf something essential is missing, ask now (questions non-empty, tasks empty). Otherwise plan."
      : "\nYou have asked your questions. Plan now with what you have; questions must be empty.",
  );
  lines.push(`\nPlan at most ${input.maxTasks} tasks.`);
  if (input.refused?.length) {
    lines.push(
      "\nThe board did not accept your last plan for this goal:",
      ...input.refused.map((p) => `- ${p}`),
      "Plan again with exactly that put right; keep what was sound.",
    );
  }
  return lines.join("\n");
}
