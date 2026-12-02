// Small presentational pieces shared by every view. The ones with behaviour
// (a dialog, a tooltip, a segmented control) sit on the shadcn-style
// primitives under ./ui; these are the manager-language wrappers the views use.
import { ArrowRight, CircleAlert } from "lucide-react";
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "../lib/cn.ts";
import { avatarTone, initialsOf } from "../lib/format.ts";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.tsx";
import { ChoiceGroup, ChoiceGroupItem, ToggleGroup, ToggleGroupItem } from "./ui/toggle-group.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";

export function Button({
  variant = "ghost",
  size,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger";
  size?: "sm";
}) {
  return <button className={cn("btn", variant, size, className)} {...rest} />;
}

export function Avatar({
  name,
  handle,
  size = "m",
  you = false,
}: {
  name: string;
  handle?: string;
  size?: "s" | "m" | "l" | "xl";
  you?: boolean;
}) {
  return (
    <span className={cn("av", size, you ? "you" : `tone-${avatarTone(handle ?? name)}`)} aria-hidden="true">
      {initialsOf(name).slice(0, name.includes(" ") ? 2 : 1)}
    </span>
  );
}

/**
 * A state in words. neutral: a setting that is on, a model that works, a connection that is authorised.
 * muted: off, unavailable, finished, or a policy label. ok (green): only Live and Running. warn: needs you.
 * bad: blocked or failed. info: in review or a mention. An icon inside is 12px; the words carry the state.
 */
export function Pill({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "info" | "bad" | "muted" | "neutral";
  children: ReactNode;
}) {
  return <span className={cn("pill", tone)}>{children}</span>;
}

export function Dot({ tone }: { tone: "ok" | "warn" | "info" | "bad" | "idle" }) {
  return <span className={cn("dot", tone)} />;
}

type FieldControl = ReactElement<{ id?: string }, "input" | "select" | "textarea">;

function isFieldControl(node: ReactNode): node is FieldControl {
  return (
    isValidElement(node) && (node.type === "input" || node.type === "select" || node.type === "textarea")
  );
}

/**
 * A label, its control and a one-line hint under it. When the control is a single input, select or textarea,
 * the label is tied to it (its own id, or one made here), so a screen reader announces the label.
 */
export function Field({
  label,
  children,
  hint,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: string;
  className?: string;
}) {
  const ownId = useId();
  const control = isFieldControl(children) ? children : null;
  const id = control ? (control.props.id ?? ownId) : undefined;
  return (
    <div className={cn("field", className)}>
      <label htmlFor={id}>{label}</label>
      {control ? cloneElement(control, { id }) : children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

/**
 * What went wrong, next to the field or above the form's footer, read out when it appears. inline: 12px words
 * with no box, on a line of their own under a small control (a list of web domains).
 */
export function FormError({ children, variant }: { children: ReactNode; variant?: "inline" }) {
  return (
    <div className={cn("form-error", variant)} role="alert">
      <CircleAlert size={14} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** A modal with a title. Escape, a click outside and the caller's own buttons close it; focus stays inside. */
export function Modal({
  title,
  onClose,
  children,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** "wide": 640px, for a modal whose main choice is a grid of cards. */
  className?: string;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined} className={className}>
        <DialogTitle>{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** A short explanation on hover or focus, where a title attribute used to be. */
export function Tip({
  text,
  children,
  side,
  className,
}: {
  text: string;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className={className}>
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The segmented control: one of a few choices, always one chosen. 36px tall, or 32px with size "sm". A kind
 * picker in an add form (Add a provider) is a row of small cards instead: className "choice-row" and
 * itemClassName "choice-tile", the same keys and behaviour.
 */
export function Segs<T extends string>({
  value,
  onChange,
  options,
  label,
  size,
  className,
  itemClassName,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
  size?: "sm";
  className?: string;
  itemClassName?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      aria-label={label}
      className={cn(size, className)}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} className={itemClassName}>
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * Pick one from cards (.choice-tile), when each choice needs more than a word. Arrow keys move between the
 * cards, Space or Enter picks one, and the chosen card stays chosen when pressed again.
 */
export function ChoiceTiles<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
  className?: string;
}) {
  return (
    <ChoiceGroup
      type="single"
      value={value}
      aria-label={label}
      className={className}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
    >
      {options.map((o) => (
        <ChoiceGroupItem key={o.value} value={o.value}>
          {o.label}
        </ChoiceGroupItem>
      ))}
    </ChoiceGroup>
  );
}

/**
 * An empty place. pane (the default): centred, for loading messages and whole panes. section: a box aligned
 * with its section, a first line in ink, the rest muted, and an optional ghost Button as its action. When the
 * empty place's next step is the screen's main action, use a CtaCard instead. A section empty split into a
 * title and a body reuses the existing sentence: its first sentence is the title, the rest the body.
 */
export function Empty({
  title,
  children,
  action,
  variant = "pane",
}: {
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  variant?: "pane" | "section";
}) {
  return (
    <div className={cn("empty", variant)}>
      {title ? <span className="empty-title">{title}</span> : null}
      {children ? <span className="empty-body">{children}</span> : null}
      {action}
    </div>
  );
}

/**
 * The main next step of a screen or an empty place: a whole-card button with an ink icon tile, a title, one
 * muted line and an arrow. At most one primary CtaCard per screen.
 * - tone primary always has its one muted line (description).
 * - tone quiet is a secondary add (dashed border, panel tile). As a tile in a grid that already has items it
 *   has no description, title and arrow only; a quiet row with nothing beside it may have a line.
 * - layout row spans its grid row, tile takes one grid track, stack is for narrow columns.
 * - icon: a lucide icon at 20px, stroke 2 (18px in a stack); the card sizes it either way.
 * - A file action (Settings > Templates: export as a link, import as a label around a file input) takes the
 *   card's classes on its own element and leaves the arrow out: it acts on a file, it goes nowhere.
 */
export function CtaCard({
  icon,
  title,
  description,
  onClick,
  layout = "row",
  tone = "primary",
  disabled,
  className,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  onClick(): void;
  layout?: "row" | "tile" | "stack";
  tone?: "primary" | "quiet";
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className={cn("cta-card", layout, tone === "quiet" && "quiet", className)}
      aria-labelledby={`${id}t`}
      aria-describedby={description ? `${id}d` : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="cta-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="cta-text">
        <span id={`${id}t`} className="cta-title">
          {title}
        </span>
        {description ? (
          <span id={`${id}d`} className="cta-desc">
            {description}
          </span>
        ) : null}
      </span>
      <ArrowRight size={16} className="cta-go" aria-hidden="true" />
    </button>
  );
}

/**
 * The head of a page section: an h2 in the section-title role, muted meta beside it, the line that says what
 * the section is for under it (children, as text or inline content), and ghost Buttons at the default height
 * on the right, which drop under the title when the row is narrow. Sits first in a section.page-section.
 */
export function SectionHeader({
  title,
  meta,
  actions,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="section-h">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="section-h-title">
          <h2 className="section-title">{title}</h2>
          {meta ? <span className="section-meta">{meta}</span> : null}
        </div>
        {children ? <p className="desc">{children}</p> : null}
      </div>
      {actions ? <div className="section-actions">{actions}</div> : null}
    </div>
  );
}

/** The same head for a card that is itself a section: its first child, 12px above the card's body. */
export function CardHeader({
  title,
  meta,
  actions,
  as: Heading = "h2",
  id,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  as?: "h2" | "h3" | "h4";
  /** The heading's id, for a card that is a section labelled by it. */
  id?: string;
  children?: ReactNode;
}) {
  return (
    <div className="card-h">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="section-h-title">
          <Heading id={id} className="section-title">
            {title}
          </Heading>
          {meta ? <span className="section-meta">{meta}</span> : null}
        </div>
        {children ? <p className="desc">{children}</p> : null}
      </div>
      {actions ? <div className="section-actions">{actions}</div> : null}
    </div>
  );
}

/** Minutes and seconds since something started: 0:07, 2:41. */
export function elapsedLabel(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Someone is working on it: a spinner, what they are doing, and how long it has taken so far. */
export function Thinking({ children }: { children: ReactNode }) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="thinking">
      <span className="spin" />
      <span>{children}</span>
      <span className="mono text-[12px]">{elapsedLabel(now - start)}</span>
    </div>
  );
}

/** What waits on the person (the approvals pending) and the way to it. The Shell provides it; null outside one. */
export const NeedsYouContext = createContext<{ count: number; open(): void } | null>(null);

/** A page's bar: the title and the line that says what the page is for, then its filters, with its actions on
 *  the right. In a narrow pane the line wraps under the title and the filters take a row of their own. When
 *  something needs the person, the bar's first action is the Needs you chip that opens Approvals. */
export function Topbar({
  title,
  subtitle,
  back,
  left,
  right,
  long = false,
}: {
  title: string;
  subtitle?: string;
  /** A way back, before the title. */
  back?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  /** A task's title, not a page's: it gives way to the rest of the bar, cut short and whole on hover. */
  long?: boolean;
}) {
  const needsYou = useContext(NeedsYouContext);
  return (
    <div className={cn("topbar", long && "long")}>
      <div className="topbar-l">
        {back}
        {long ? (
          <>
            <h1 className="title" title={title}>
              {title}
            </h1>
            {subtitle ? <span className="subtitle">{subtitle}</span> : null}
            {left}
          </>
        ) : (
          <>
            <div className="topbar-head">
              <h1 className="title" title={title}>
                {title}
              </h1>
              {subtitle ? (
                <span className="subtitle" title={subtitle}>
                  {subtitle}
                </span>
              ) : null}
            </div>
            {left ? <div className="topbar-filters">{left}</div> : null}
          </>
        )}
      </div>
      <div className="topbar-r">
        {needsYou && needsYou.count > 0 ? (
          <button className="chip warn" onClick={needsYou.open}>
            <Dot tone="warn" />
            Needs you · {needsYou.count}
          </button>
        ) : null}
        {right}
      </div>
    </div>
  );
}
