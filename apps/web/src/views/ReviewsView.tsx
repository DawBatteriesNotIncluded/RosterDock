// Reviews: the queue, and one review as the prototype draws it: files on the
// left, the diff with numbered lines and comment threads in the middle,
// checks, reviewers and the decision on the right. Everything here is a
// projection of the review the board returns; every write goes through the
// callbacks.
import type { ActorRef, ReviewCommentInput } from "@rosterdock/shared";
import { AlertTriangle, ArrowLeft, Check, ExternalLink, Minus } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  CompanyData,
  DiffHunk,
  DiffLine,
  Review,
  ReviewComment,
  ReviewDetail,
  ReviewFile,
  Role,
} from "../api/types.ts";
import { Avatar, Button, Empty, FormError, Pill, Segs, Topbar } from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { actorInfo, relativeTime } from "../lib/format.ts";

export interface ReviewsViewProps {
  data: CompanyData;
  meId?: string;
  role: Role;
  /** The diff layout to start with; otherwise what the person chose last (localStorage). */
  initialLayout?: DiffLayout;
  selectedId: string | null;
  onSelect(id: string | null): void;
  loadReview(id: string): Promise<ReviewDetail>;
  onComment(reviewId: string, input: ReviewCommentInput): Promise<void>;
  onResolve(reviewId: string, commentId: string): Promise<void>;
  onScore(
    reviewId: string,
    scores: {
      criterion: number;
      score: number;
    }[],
  ): Promise<void>;
  onApprove(reviewId: string, summary?: string): Promise<void>;
  onRequestChanges(reviewId: string, summary?: string): Promise<void>;
  onVeto(reviewId: string, note: string): Promise<void>;
  onAssignReviewer(reviewId: string, reviewer: ActorRef | null): Promise<void>;
  onOpenTask(taskId: string): void;
  /** For headless rendering: the review to show without loading. */
  initial?: ReviewDetail | null;
}

export const REVIEW_LABEL: Record<Review["status"], string> = {
  open: "In review",
  changes_requested: "Changes requested",
  approved: "Approved",
};

export function reviewTone(status: Review["status"]): "info" | "warn" | "ok" {
  return status === "approved" ? "ok" : status === "changes_requested" ? "warn" : "info";
}

/** Reviews that need someone: open ones first, then sent back, then approved; newest first within. */
export function sortReviews(reviews: Review[]): Review[] {
  const rank: Record<Review["status"], number> = { open: 0, changes_requested: 1, approved: 2 };
  return [...reviews].sort(
    (a, b) => rank[a.status] - rank[b.status] || b.updatedAt.localeCompare(a.updatedAt),
  );
}

/** Checks that need you first: failing, then not run, then passing. */
const checkRank = (ok: boolean | null | undefined) => (ok === false ? 0 : ok == null ? 1 : 2);

type Anchor = { file: string; hunk: number; line?: number; oldLine?: number };

export type DiffLayout = "unified" | "split";
const LAYOUT_KEY = "rosterdock.review.layout";

function storedLayout(): DiffLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

function storeLayout(layout: DiffLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // a private window or a headless render: the choice lives for this page only
  }
}

/**
 * A hunk as side-by-side rows: context on both sides, a run of deletions
 * paired with the run of additions that follows it, the longer run's tail
 * alone. Comments keep their anchors: the new-side number, or the old for a
 * deleted line.
 */
export function splitRows(hunk: DiffHunk): { left: DiffLine | null; right: DiffLine | null }[] {
  const rows: { left: DiffLine | null; right: DiffLine | null }[] = [];
  let i = 0;
  const lines = hunk.lines;
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.kind === "ctx") {
      rows.push({ left: l, right: l });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") dels.push(lines[i++]!);
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "add") adds.push(lines[i++]!);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++)
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
  }
  return rows;
}

const sameAnchor = (c: ReviewComment, a: Anchor) =>
  c.file === a.file &&
  c.hunk === a.hunk &&
  (c.line ?? null) === (a.line ?? null) &&
  (c.oldLine ?? null) === (a.oldLine ?? null);

function lineAnchor(file: string, hunk: number, l: DiffLine): Anchor {
  return l.kind === "del"
    ? { file, hunk, oldLine: l.old ?? undefined }
    : { file, hunk, line: l.new ?? undefined };
}

export function ReviewsView(p: ReviewsViewProps) {
  const [detail, setDetail] = useState<ReviewDetail | null>(p.initial ?? null);
  const [fileIndex, setFileIndex] = useState(0);
  const [layout, setLayoutState] = useState<DiffLayout>(p.initialLayout ?? storedLayout());
  const setLayout = (l: DiffLayout) => {
    setLayoutState(l);
    storeLayout(l);
  };
  const [composing, setComposing] = useState<Anchor | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  // A review that failed to load says so under its card; clicking the card again tries again.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const listed = p.selectedId ? p.data.reviews.find((r) => r.id === p.selectedId) : undefined;

  useEffect(() => {
    setLoadError(null);
    if (!p.selectedId) {
      setDetail(null);
      return;
    }
    if (p.initial && p.initial.id === p.selectedId) return;
    let alive = true;
    void p.loadReview(p.selectedId).then(
      (d) => alive && setDetail(d),
      (err: unknown) => alive && setLoadError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      alive = false;
    };
  }, [p.selectedId, listed?.updatedAt, p.loadReview, p.initial, attempt]);

  useEffect(() => {
    setFileIndex(0);
    setComposing(null);
    setNote("");
  }, [p.selectedId]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      if (p.selectedId && !p.initial) setDetail(await p.loadReview(p.selectedId));
    } finally {
      setBusy(false);
    }
  };
  // A decision carries the note; once it is recorded the note is spent, so the next decision starts empty.
  // One that fails keeps it.
  const decide = (send: (summary?: string) => Promise<void>) =>
    act(async () => {
      await send(note.trim() || undefined);
      setNote("");
    });

  const queue = useMemo(() => sortReviews(p.data.reviews), [p.data.reviews]);
  const canDecide = p.role === "owner" || p.role === "admin" || p.role === "reviewer";
  const canVeto = p.role === "owner" || p.role === "admin";

  if (!p.selectedId || !detail) {
    const card = (r: Review) => {
      const author = actorInfo(p.data, r.author, p.meId);
      const reviewer = r.reviewer ? actorInfo(p.data, r.reviewer, p.meId) : null;
      const failed = p.selectedId === r.id && !detail && loadError !== null;
      const loading = p.selectedId === r.id && !detail && !failed;
      return (
        <Fragment key={r.id}>
          <button
            className={cn("rcard", loading && "loading")}
            aria-busy={loading}
            onClick={() => (failed ? setAttempt((n) => n + 1) : p.onSelect(r.id))}
          >
            <span className="row">
              <span className="flex min-w-0 items-center gap-2">
                <span className="mono text-[12px] text-muted">#{r.taskNumber}</span>
                <span className="truncate font-semibold" title={r.taskTitle ?? undefined}>
                  {r.taskTitle}
                </span>
              </span>
              <Pill tone={reviewTone(r.status)}>{REVIEW_LABEL[r.status]}</Pill>
            </span>
            <span className="flex items-center gap-2 text-[13px] text-ink-2">
              {author ? (
                <Avatar name={author.name} handle={author.handle} size="s" you={author.isYou} />
              ) : null}
              <span>{author?.name ?? "someone"}</span>
              <span className="text-faint">→</span>
              {reviewer ? (
                <>
                  <Avatar name={reviewer.name} handle={reviewer.handle} size="s" you={reviewer.isYou} />
                  <span>{reviewer.name}</span>
                </>
              ) : (
                <span className="text-muted">a person</span>
              )}
            </span>
            <span className="foot">
              <span>
                round <span className="mono">{r.round}</span> · <span className="mono">{r.fileCount}</span>{" "}
                {r.fileCount === 1 ? "file" : "files"} <span className="plus mono">+{r.additions}</span>{" "}
                <span className="minus mono">−{r.deletions}</span>
              </span>
              <span>
                {r.openComments ? `${r.openComments} open · ` : ""}
                {loading ? <span>Loading review…</span> : relativeTime(r.updatedAt)}
              </span>
            </span>
          </button>
          {failed ? <FormError>Could not load the review: {loadError}</FormError> : null}
        </Fragment>
      );
    };
    // Waiting first, then sent back, then the history; a status with no reviews has no group.
    const groups = (["open", "changes_requested", "approved"] as const)
      .map((s) => ({ s, rs: queue.filter((r) => r.status === s) }))
      .filter((g) => g.rs.length > 0);
    return (
      <>
        <Topbar
          title="Reviews"
          subtitle={`${queue.filter((r) => r.status === "open").length} waiting · a review opens when a teammate's run finishes`}
        />
        <div className="content">
          <div className="rqueue scroll">
            {groups.map(({ s, rs }) => (
              <section key={s} className="rgroup">
                <div className="row px-0.5">
                  <span className="eyebrow">{REVIEW_LABEL[s]}</span>
                  <span className="mono text-[12px] text-muted">{rs.length}</span>
                </div>
                {rs.map(card)}
              </section>
            ))}
            {queue.length === 0 ? (
              <Empty variant="section" title="Nothing to review.">
                A review opens when a teammate's run finishes.
              </Empty>
            ) : null}
          </div>
        </div>
      </>
    );
  }

  const r = detail;
  const author = actorInfo(p.data, r.author, p.meId);
  const reviewer = r.reviewer ? actorInfo(p.data, r.reviewer, p.meId) : null;
  const file: ReviewFile | undefined = r.files[Math.min(fileIndex, Math.max(0, r.files.length - 1))];
  const current = r.comments.filter((c) => c.round === r.round);
  const openComments = current.filter((c) => !c.resolved).length;
  const project = p.data.projects.find((x) => x.id === r.projectId);
  // Build work on a project with a repository becomes a pull request; research documents stay on the board.
  const opensChange = !!project?.repoUrl && r.workKind === "build";
  const pr = r.pullRequests[0] ?? null;
  const decided = r.decisions.filter((d) => d.round === r.round);
  const myDecision = decided.filter((d) => d.by.kind === "user" && d.by.id === p.meId).at(-1) ?? null;
  const others = queue.filter((x) => x.status !== "approved").slice(0, 8);
  const done = r.status === "approved";

  const submitComment = async (e: FormEvent, anchor: Anchor, body: string) => {
    e.preventDefault();
    if (!body.trim()) return;
    await act(() => p.onComment(r.id, { ...anchor, body: body.trim() }));
    setComposing(null);
  };

  // In Split layout a line's thread sits under its own half: `side` says which.
  const renderThread = (anchor: Anchor, comments: ReviewComment[], side?: "old" | "new") => {
    if (!comments.length && !(composing && sameAnchorA(composing, anchor))) return null;
    const unresolved = comments.some((c) => !c.resolved);
    return (
      <Thread
        key={`${anchor.file}:${anchor.hunk}:${anchor.line ?? ""}:${anchor.oldLine ?? ""}`}
        side={side}
        data={p.data}
        meId={p.meId}
        comments={comments}
        resolved={comments.length > 0 && !unresolved}
        composing={!!composing && sameAnchorA(composing, anchor)}
        busy={busy || done}
        onSubmit={(e, body) => void submitComment(e, anchor, body)}
        onCancel={() => setComposing(null)}
        onResolve={
          unresolved
            ? () =>
                void act(() =>
                  Promise.all(comments.filter((c) => !c.resolved).map((c) => p.onResolve(r.id, c.id))).then(
                    () => {},
                  ),
                )
            : null
        }
      />
    );
  };

  const renderHunk = (h: DiffHunk) => {
    const path = file!.path;
    const hunkAnchor: Anchor = { file: path, hunk: h.index };
    return (
      <div key={h.index}>
        <div className="hunk">
          <span>{h.header}</span>
          <span>{h.section}</span>
          {!done ? (
            <button
              className="addc static"
              title="Comment on this hunk"
              onClick={() => setComposing(hunkAnchor)}
            >
              +
            </button>
          ) : null}
        </div>
        {renderThread(
          hunkAnchor,
          r.comments.filter(
            (c) => c.file === path && c.hunk === h.index && c.line === null && c.oldLine === null,
          ),
        )}
        {layout === "split"
          ? splitRows(h).map((row, i) => {
              const sides = [row.left, row.right].map((l, side) => {
                if (!l) return { l: null, anchor: null, here: [] as ReviewComment[], flag: false };
                // Context lines carry one anchor (the new side); a change carries its own.
                if (l.kind === "ctx" && side === 0)
                  return { l, anchor: null, here: [] as ReviewComment[], flag: false };
                const anchor = lineAnchor(path, h.index, l);
                const here = r.comments.filter((c) => sameAnchor(c, anchor));
                return { l, anchor, here, flag: here.some((c) => !c.resolved) };
              });
              const [left, right] = sides as [(typeof sides)[0], (typeof sides)[0]];
              return (
                <div key={i}>
                  <div className={cn("ln split", (left.flag || right.flag) && "flag")}>
                    <span className={cn("side", left.l?.kind === "del" && "del")}>
                      <span className="n">{left.l?.old ?? ""}</span>
                      <span className="c">{left.l?.text ?? ""}</span>
                      {!done && left.anchor ? (
                        <button
                          className="addc"
                          title="Comment on this line"
                          onClick={() => setComposing(left.anchor!)}
                        >
                          +
                        </button>
                      ) : null}
                    </span>
                    <span className={cn("side", right.l?.kind === "add" && "add")}>
                      <span className="n">{right.l?.new ?? ""}</span>
                      <span className="c">{right.l?.text ?? ""}</span>
                      {!done && right.anchor ? (
                        <button
                          className="addc"
                          title="Comment on this line"
                          onClick={() => setComposing(right.anchor!)}
                        >
                          +
                        </button>
                      ) : null}
                    </span>
                  </div>
                  {left.anchor ? renderThread(left.anchor, left.here, "old") : null}
                  {right.anchor ? renderThread(right.anchor, right.here, "new") : null}
                </div>
              );
            })
          : h.lines.map((l, i) => {
              const anchor = lineAnchor(path, h.index, l);
              const here = r.comments.filter((c) => sameAnchor(c, anchor));
              const flag = here.some((c) => !c.resolved);
              return (
                <div key={i}>
                  <div
                    className={cn("ln", l.kind === "add" && "add", l.kind === "del" && "del", flag && "flag")}
                  >
                    <span className="n">{l.old ?? ""}</span>
                    <span className="n">{l.new ?? ""}</span>
                    <span className="c">{l.text}</span>
                    {!done ? (
                      <button
                        className="addc"
                        title="Comment on this line"
                        onClick={() => setComposing(anchor)}
                      >
                        +
                      </button>
                    ) : null}
                  </div>
                  {renderThread(anchor, here)}
                </div>
              );
            })}
      </div>
    );
  };

  // What approving does, or what it did: after the decision while the review is open, first once it is done.
  const outcome = (
    <div className="note">
      <span className="eyebrow">{done ? "Approved" : "When approved"}</span>
      {pr ? (
        pr.status === "opened" ? (
          <span>
            Pull request{" "}
            <a
              href={pr.url ?? "#"}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold"
            >
              #{pr.number} <ExternalLink size={12} />
            </a>{" "}
            opened to <span className="mono text-[12px]">{pr.repo}</span> on{" "}
            <span className="mono text-[12px]">{pr.headBranch}</span>.
          </span>
        ) : pr.status === "closed" ? (
          <span className="text-[12px] text-muted">
            {pr.provider === "gitlab" ? "Merge request" : "Pull request"}{" "}
            <a className="link" href={pr.url ?? "#"} target="_blank" rel="noreferrer">
              {pr.provider === "gitlab" ? "!" : "#"}
              {pr.number}
            </a>{" "}
            to <span className="mono text-[12px]">{pr.repo}</span> was closed after the veto.
          </span>
        ) : pr.status === "failed" ? (
          <span>
            The pull request to <span className="mono text-[12px]">{pr.repo}</span> could not be opened:{" "}
            {pr.error}
          </span>
        ) : (
          <span>
            A pull request to <span className="mono text-[12px]">{pr.repo}</span> is proposed and waiting to
            be opened.
          </span>
        )
      ) : done ? (
        <span>
          #{r.taskNumber} is Done.{" "}
          {opensChange
            ? "No pull request was opened: the run recorded no base commit."
            : project?.repoUrl
              ? "Its documents stay on the board: research opens no pull request."
              : "This project has no repository, so there is no pull request."}
        </span>
      ) : (
        <span>
          Approving marks #{r.taskNumber} Done
          {opensChange ? (
            <>
              {" "}
              and opens a pull request to <span className="mono text-[12px]">{project.repoUrl}</span>
            </>
          ) : null}
          . Request changes sends {author?.name ?? "the author"} back with every comment in their pack.
        </span>
      )}
      {opensChange ? (
        <span className="chip warn" style={{ width: "fit-content", padding: "6px 10px", fontSize: 12 }}>
          <span className="dot warn" />
          Merging needs you
        </span>
      ) : null}
      {done && r.summary ? (
        <span className="text-[13px] leading-[1.5] text-ink-2">
          <span className="text-muted">Last note:</span> {r.summary}
        </span>
      ) : null}
    </div>
  );

  return (
    <>
      <Topbar
        title={r.taskTitle ?? "Review"}
        long
        back={
          <Button size="sm" onClick={() => p.onSelect(null)}>
            <ArrowLeft size={14} />
            <span>All reviews</span>
          </Button>
        }
        left={
          <>
            <span className="mono shrink-0 text-[13px] text-muted">#{r.taskNumber}</span>
            <Pill tone={reviewTone(r.status)}>{REVIEW_LABEL[r.status]}</Pill>
            <span className="round shrink-0 text-[12px] whitespace-nowrap text-muted">round {r.round}</span>
            {others.length > 1 ? (
              <Segs
                label="Review"
                value={r.id}
                onChange={(id) => p.onSelect(id)}
                options={others.map((x) => ({ value: x.id, label: `#${x.taskNumber}` }))}
              />
            ) : null}
          </>
        }
        right={
          <>
            <div
              className="rpeople flex items-center gap-2 text-[13px] text-ink-2"
              title={`${author?.name ?? "someone"} → ${reviewer ? `${reviewer.name} + ` : ""}You`}
            >
              {author ? (
                <Avatar name={author.name} handle={author.handle} size="s" you={author.isYou} />
              ) : null}
              <span className="name">{author?.name ?? "someone"}</span>
              <span className="text-muted">→</span>
              {reviewer ? (
                <>
                  <Avatar name={reviewer.name} handle={reviewer.handle} size="s" you={reviewer.isYou} />
                  <span className="name">{reviewer.name}</span>
                </>
              ) : null}
              <span className="text-muted">+</span>
              <Avatar name="You" size="s" you />
              <span className="name">You</span>
            </div>
            <Button size="sm" onClick={() => p.onOpenTask(r.taskId)}>
              Open task
            </Button>
          </>
        }
      />
      <div className="review">
        <div className="files">
          <div className="row files-h">
            <span className="eyebrow">
              {r.files.length} {r.files.length === 1 ? "file" : "files"}
            </span>
            <span className="mono text-[12px]">
              <span className="plus">+{r.additions}</span> <span className="minus">−{r.deletions}</span>
            </span>
          </div>
          {r.files.map((f, i) => (
            <button
              key={f.id}
              className={cn("file", i === fileIndex && "active")}
              onClick={() => setFileIndex(i)}
            >
              <span className="name mono" title={f.path}>
                {f.path}
              </span>
              <span className="mono shrink-0 text-[11px]">
                {f.binary ? (
                  "binary"
                ) : (
                  <>
                    <span className="plus">+{f.additions}</span>
                    {f.deletions ? (
                      <>
                        {" "}
                        <span className="minus">−{f.deletions}</span>
                      </>
                    ) : null}
                  </>
                )}
              </span>
            </button>
          ))}
          {r.files.length === 0 ? <Empty>The run produced no diff.</Empty> : null}
          {r.declaredOutputs.length ? (
            <div className="outputs mt-3 flex flex-col gap-1 border-t border-border px-2 pt-3 text-[12px] text-muted">
              <span className="font-semibold">Declared outputs</span>
              {r.declaredOutputs.map((o) => (
                <span key={o} className="mono [overflow-wrap:anywhere]">
                  {o}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="diffwrap">
          {file ? (
            <>
              <div className="diff-h">
                <span className="mono min-w-0 truncate text-[13px] font-medium" title={file.path}>
                  {file.path}
                </span>
                <span className="shrink-0 text-[12px] text-muted">
                  {file.status}
                  {file.binary ? " · binary, not shown" : ""}
                </span>
                <Segs
                  size="sm"
                  label="Diff layout"
                  className="ml-auto shrink-0"
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { value: "unified", label: "Unified" },
                    { value: "split", label: "Split" },
                  ]}
                />
              </div>
              <div className="diff">{file.hunks.map(renderHunk)}</div>
            </>
          ) : (
            <Empty>Nothing to show.</Empty>
          )}
        </div>
        <aside className="rpanel">
          {done ? outcome : null}
          <div className="flex flex-col gap-2">
            <span className="eyebrow">Checks</span>
            <div className="checks">
              {[...r.checks]
                .sort((a, b) => checkRank(a.ok) - checkRank(b.ok))
                .map((c) => (
                  <div key={c.id} className={cn("check", c.ok === false && "warn")}>
                    {c.ok === true ? (
                      <Check size={14} style={{ color: "var(--accent)" }} />
                    ) : c.ok === false ? (
                      <AlertTriangle size={14} style={{ color: "var(--warn)" }} />
                    ) : (
                      <Minus size={14} style={{ color: "var(--faint)" }} />
                    )}
                    <span>
                      {c.title.split(/(https?:\/\/\S+)/).map((part, i) =>
                        i % 2 ? (
                          <span key={i} className="mono text-[12px] break-all">
                            {part}
                          </span>
                        ) : (
                          part
                        ),
                      )}
                    </span>
                  </div>
                ))}
              {openComments ? (
                <div className="check warn">
                  <AlertTriangle size={14} style={{ color: "var(--warn)" }} />
                  <span>
                    {openComments} open {openComments === 1 ? "comment" : "comments"}
                  </span>
                </div>
              ) : null}
              {r.checks.length === 0 && !openComments ? (
                <span className="text-muted">No checks yet.</span>
              ) : null}
            </div>
          </div>
          {r.criteria.length ? (
            <Criteria
              criteria={r.criteria}
              scores={r.scores ?? []}
              canScore={canDecide && !done}
              busy={busy}
              onSave={(scores) => void act(() => p.onScore(r.id, scores))}
            />
          ) : null}
          <div className="flex flex-col gap-2">
            <span className="eyebrow">Reviewers</span>
            {canDecide && !done ? (
              <select
                className="input"
                aria-label="Reviewer"
                disabled={busy}
                value={r.reviewer ? `${r.reviewer.kind}:${r.reviewer.id}` : ""}
                onChange={(e) => {
                  const [kind, id] = e.target.value.split(":");
                  void act(() =>
                    p.onAssignReviewer(r.id, kind && id ? { kind: kind as ActorRef["kind"], id } : null),
                  );
                }}
              >
                <option value="">Nobody assigned; people decide</option>
                <optgroup label="Teammates">
                  {p.data.teammates
                    .filter((t) => !(r.author.kind === "teammate" && r.author.id === t.id))
                    .map((t) => (
                      <option key={t.id} value={`teammate:${t.id}`}>
                        {t.name} · {t.role}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="People">
                  {p.data.members
                    .filter(
                      (m) => m.role !== "viewer" && !(r.author.kind === "user" && r.author.id === m.userId),
                    )
                    .map((m) => (
                      <option key={m.userId} value={`user:${m.userId}`}>
                        {m.userId === p.meId ? "You" : m.name}
                      </option>
                    ))}
                </optgroup>
              </select>
            ) : null}
            {reviewer ? (
              <div className="reviewer">
                <span className="flex items-center gap-2">
                  <Avatar name={reviewer.name} handle={reviewer.handle} size="s" />
                  <span>{reviewer.name}</span>
                </span>
                <span
                  className="text-[12px] font-semibold"
                  style={{
                    color:
                      r.status === "changes_requested"
                        ? "var(--warn-ink)"
                        : r.status === "approved"
                          ? "var(--accent-ink)"
                          : "var(--info-ink)",
                  }}
                >
                  {decided.find((d) => d.by.kind === "teammate")?.decision === "approve"
                    ? "Approved"
                    : decided.find((d) => d.by.kind === "teammate")?.decision === "request_changes"
                      ? "Changes requested"
                      : "Reviewing"}
                </span>
              </div>
            ) : (
              <div className="reviewer">
                <span className="text-muted">No reviewer teammate; this one is yours.</span>
              </div>
            )}
            <div className="reviewer">
              <span className="flex items-center gap-2">
                <Avatar name="You" size="s" you />
                <span>You</span>
              </span>
              <span className="text-[12px] text-muted">
                {myDecision
                  ? myDecision.decision === "approve"
                    ? "Approved"
                    : myDecision.decision === "veto"
                      ? "Vetoed"
                      : "Changes requested"
                  : canDecide
                    ? "Optional"
                    : "Read only"}
              </span>
            </div>
          </div>
          {!done ? (
            <div className="decide flex flex-col gap-2">
              <label htmlFor="review-note" className="text-[13px] font-semibold text-ink-2">
                Note for the author (optional)
              </label>
              <textarea
                id="review-note"
                className="input"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                variant="primary"
                className="block"
                disabled={busy || !canDecide || r.taskStatus === "doing"}
                onClick={() => void decide((summary) => p.onApprove(r.id, summary))}
              >
                Approve
              </Button>
              <Button
                className="block"
                disabled={busy || !canDecide || r.status === "changes_requested"}
                onClick={() => void decide((summary) => p.onRequestChanges(r.id, summary))}
              >
                {r.status === "changes_requested" ? "Sent back to the author" : "Request changes"}
              </Button>
            </div>
          ) : null}
          {!done ? outcome : null}
          {!done && r.summary ? (
            <div className="text-[12px] text-muted">
              Last note: <span className="text-ink-2">{r.summary}</span>
            </div>
          ) : null}
          <div className="mt-auto flex flex-col gap-1 text-[12px] text-muted">
            <span>
              Round {r.round} · {r.fileCount} {r.fileCount === 1 ? "file" : "files"} · +{r.additions} −
              {r.deletions}
            </span>
            <span className="mono">diff {r.diffSha256.slice(0, 12)}</span>
            {r.decisions.length ? (
              <span>
                {r.decisions.length} {r.decisions.length === 1 ? "decision" : "decisions"} so far
              </span>
            ) : null}
          </div>
          {done && canVeto ? (
            <div className="border-t border-[var(--border-soft)] pt-4">
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => {
                  const why = window.prompt("Veto this approval? Say why; the task goes back to In review.");
                  if (why?.trim()) void act(() => p.onVeto(r.id, why.trim()));
                }}
              >
                Veto approval
              </Button>
            </div>
          ) : null}
        </aside>
      </div>
    </>
  );
}

const sameAnchorA = (a: Anchor, b: Anchor) =>
  a.file === b.file &&
  a.hunk === b.hunk &&
  (a.line ?? null) === (b.line ?? null) &&
  (a.oldLine ?? null) === (b.oldLine ?? null);

function Thread(p: {
  /** Split layout only: the half of the diff the thread's line is on. */
  side?: "old" | "new";
  data: CompanyData;
  meId?: string;
  comments: ReviewComment[];
  resolved: boolean;
  composing: boolean;
  busy: boolean;
  onSubmit(e: FormEvent, body: string): void;
  onCancel(): void;
  onResolve: (() => void) | null;
}) {
  const [body, setBody] = useState("");
  const round = p.comments[0]?.round;
  return (
    <div
      className={cn(
        "cthread",
        p.side && `split-${p.side}`,
        p.resolved && "resolved",
        p.comments.length === 0 && "new",
      )}
    >
      {p.comments.map((c) => {
        const a = actorInfo(p.data, c.author, p.meId);
        return (
          <div key={c.id} className="msg">
            <Avatar name={a?.name ?? c.author.name ?? "?"} handle={a?.handle} size="m" you={a?.isYou} />
            <div className="body">
              <div className="hd">
                <b>{a?.name ?? c.author.name ?? "someone"}</b>
                {c.round !== round ? <span className="pill muted">round {c.round}</span> : null}
                <span>{relativeTime(c.createdAt)}</span>
              </div>
              <p>{c.body}</p>
            </div>
          </div>
        );
      })}
      {!p.busy ? (
        <form
          className="foot"
          onSubmit={(e) => {
            p.onSubmit(e, body);
            setBody("");
          }}
        >
          <input
            className="input sm"
            placeholder={p.comments.length ? "Reply…" : "Comment…"}
            autoComplete="off"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button variant="primary" size="sm" type="submit" disabled={!body.trim()}>
            {p.comments.length ? "Reply" : "Comment"}
          </Button>
          {p.composing && !p.comments.length ? (
            <Button size="sm" type="button" onClick={p.onCancel}>
              Cancel
            </Button>
          ) : null}
          {p.onResolve ? (
            <Button size="sm" type="button" onClick={p.onResolve}>
              Resolve
            </Button>
          ) : p.resolved ? (
            <span className="px-2 text-[12px] text-muted">Resolved</span>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

function Criteria(p: {
  criteria: { text: string; weight: number }[];
  scores: { index: number; score: number; note: string | null }[];
  canScore: boolean;
  busy: boolean;
  onSave(scores: { criterion: number; score: number }[]): void;
}) {
  const [draft, setDraft] = useState<Record<number, string>>({});
  const value = (i: number) => draft[i] ?? String(p.scores.find((s) => s.index === i)?.score ?? "");
  const dirty = Object.keys(draft).length > 0;
  return (
    <div className="flex flex-col gap-2">
      <span className="eyebrow">Acceptance criteria</span>
      <div className="checks">
        {p.criteria.map((c, i) => (
          <div key={i} className="check justify-between">
            <span>
              {c.text} <span className="text-muted">({c.weight})</span>
            </span>
            {p.canScore ? (
              <input
                className="input sm mono text-right"
                aria-label={c.text}
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={value(i)}
                onChange={(e) => setDraft((d) => ({ ...d, [i]: e.target.value }))}
              />
            ) : (
              <span className="mono w-[72px] shrink-0 text-right text-[12px]">{value(i) || "—"}</span>
            )}
          </div>
        ))}
      </div>
      {p.canScore ? (
        <Button
          size="sm"
          className="self-start"
          disabled={!dirty || p.busy}
          onClick={() => {
            const scores = Object.entries(draft)
              .map(([i, v]) => ({ criterion: Number(i), score: Number(v) }))
              .filter((s) => Number.isFinite(s.score) && s.score >= 0 && s.score <= 1);
            if (scores.length) p.onSave(scores);
            setDraft({});
          }}
        >
          Save scores
        </Button>
      ) : null}
    </div>
  );
}
