// One row of the event feed, for Activity and the Company rail: who did it in bold, what they did, and when
// (the exact time on hover). A row that still waits on a person says "Needs you" in words, not by tint alone.
import type { EventRecord } from "@rosterdock/shared";
import { ChevronRight } from "lucide-react";
import type { CompanyData } from "../api/types.ts";
import { Avatar, Pill } from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { actorName, relativeTime } from "../lib/format.ts";

export function FeedRow({
  ev,
  data,
  meId,
  text,
  attention,
  onOpen,
  chevron = false,
}: {
  ev: EventRecord;
  data: Pick<CompanyData, "teammates" | "members">;
  meId?: string | undefined;
  /** The event's sentence (describeEvent). */
  text: string;
  /** It still needs a person. */
  attention: boolean;
  /** Without it the row is plain text: no pointer, no hover, not in the tab order. */
  onOpen?: (() => void) | undefined;
  /** An arrow at the end, on a row that opens something of its own. */
  chevron?: boolean;
}) {
  const actor = ev.actor;
  const teammate = actor?.kind === "teammate" ? data.teammates.find((t) => t.id === actor.id) : undefined;
  const name = teammate?.name ?? data.members.find((m) => m.userId === actor?.id)?.name ?? "RosterDock";
  const lead = actorName(ev, data, meId);
  const body = (
    <>
      <Avatar name={name} handle={teammate?.handle} you={actor?.kind === "user" && actor.id === meId} />
      <div className="min-w-0">
        <div className="txt">
          {text.startsWith(`${lead} `) ? (
            <>
              <b className="font-semibold">{lead}</b>
              {text.slice(lead.length)}
            </>
          ) : (
            text
          )}
        </div>
        <div className="meta">
          {attention ? <Pill tone="warn">Needs you</Pill> : null}
          <time dateTime={ev.createdAt} title={new Date(ev.createdAt).toLocaleString()}>
            {relativeTime(ev.createdAt)}
          </time>
        </div>
      </div>
      {chevron ? <ChevronRight size={14} className="go" aria-hidden="true" /> : null}
    </>
  );
  return onOpen ? (
    <button type="button" className={cn("feed-item", attention && "attention")} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className={cn("feed-item", attention && "attention", "static")}>{body}</div>
  );
}
