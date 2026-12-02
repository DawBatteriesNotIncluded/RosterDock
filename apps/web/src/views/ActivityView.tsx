import type { CompanyData } from "../api/types.ts";
import { Empty, Topbar } from "../components/ui.tsx";
import { describeEvent, opensSomething, stillNeedsYou, type Sentence } from "../lib/format.ts";
import { FeedRow } from "./FeedRow.tsx";

export function ActivityView({
  data,
  meId,
  onOpen,
}: {
  data: CompanyData;
  meId?: string;
  onOpen(go: Sentence["go"]): void;
}) {
  return (
    <>
      <Topbar title="Activity" subtitle={`${data.company.name} · everything the team did, newest first`} />
      <div className="content">
        <div className="activity scroll">
          <div className="feed">
            {data.events.map((ev) => {
              const s = describeEvent(ev, data, meId);
              const opens = opensSomething(s.go);
              return (
                <FeedRow
                  key={ev.id}
                  ev={ev}
                  data={data}
                  meId={meId}
                  text={s.text}
                  attention={!!s.attention && stillNeedsYou(ev, data)}
                  onOpen={opens ? () => onOpen(s.go) : undefined}
                  chevron={opens}
                />
              );
            })}
            {data.events.length === 0 ? (
              <Empty variant="section" title="No activity in this company yet." />
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
