import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { ApiError, Stage, StageEvent } from "../../contracts";

export type StageTimelineProps = {
  label?: (text: string) => string;
  events: StageEvent[];
  stage: Stage;
  busy: boolean;
  error: ApiError | null;
};

export type TimelineCardState = "waiting" | "running" | "completed" | "failed";

export type TimelineCard = {
  key: "parse" | "extract" | "verify" | "correct" | "simplify" | "ready";
  label: string;
  state: TimelineCardState;
  message: string | null;
  elapsedMs: number | null;
};

const STAGE_ORDER: Record<Stage, number> = {
  parsed: 1,
  extracted: 2,
  verified: 3,
  ready: 4,
  failed: 0,
};

function findLatestEvent(
  events: StageEvent[],
  target: StageEvent["stage"],
): StageEvent | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i]?.stage === target) {
      return events[i];
    }
  }
  return undefined;
}

function deriveEventCardState(
  event: StageEvent | undefined,
  stage: Stage,
  minCompletedStageOrder: number,
): TimelineCardState {
  if (event) {
    if (event.state === "failed") return "failed";
    if (event.state === "completed") return "completed";
    if (event.state === "running") {
      return stage === "failed" ? "failed" : "running";
    }
  }
  if (STAGE_ORDER[stage] >= minCompletedStageOrder) {
    return "completed";
  }
  return "waiting";
}

export function buildTimelineCards(
  events: StageEvent[],
  stage: Stage,
): TimelineCard[] {
  const hasCorrect = events.some((e) => e.stage === "correct");

  const defs: Array<{
    key: Exclude<TimelineCard["key"], "ready">;
    label: string;
    minOrder: number;
  }> = [
    { key: "parse", label: "Parse", minOrder: 1 },
    { key: "extract", label: "Extract", minOrder: 2 },
    { key: "verify", label: "Verify", minOrder: 3 },
    ...(hasCorrect
      ? [{ key: "correct" as const, label: "Correct", minOrder: 3 }]
      : []),
    { key: "simplify", label: "Simplify", minOrder: 4 },
  ];

  const cards: TimelineCard[] = defs.map((def) => {
    const evt = findLatestEvent(events, def.key);
    return {
      key: def.key,
      label: def.label,
      state: deriveEventCardState(evt, stage, def.minOrder),
      message: evt?.message ?? null,
      elapsedMs: evt?.elapsedMs ?? null,
    };
  });

  const anyFailed = cards.some((c) => c.state === "failed");
  const readyState: TimelineCardState =
    stage === "ready"
      ? "completed"
      : stage === "failed" && !anyFailed
        ? "failed"
        : "waiting";

  cards.push({
    key: "ready",
    label: "Ready",
    state: readyState,
    message:
      stage === "ready"
        ? "Document summary and chat ready."
        : stage === "failed"
          ? "Processing stopped."
          : null,
    elapsedMs: null,
  });

  return cards;
}

function formatElapsed(elapsedMs: number): string {
  if (elapsedMs < 1000) {
    return `${elapsedMs} ms`;
  }
  return `${(elapsedMs / 1000).toFixed(2)}s`;
}

function stateBadgeText(state: TimelineCardState): string {
  switch (state) {
    case "completed":
      return "Completed";
    case "running":
      return "Running";
    case "failed":
      return "Failed";
    case "waiting":
      return "Waiting";
  }
}

function StateIcon({ state, isCorrect }: { state: TimelineCardState; isCorrect: boolean }) {
  if (state === "completed") {
    return (
      <CheckCircle2
        className="h-5 w-5 shrink-0 text-[#087F83]"
        aria-hidden="true"
      />
    );
  }
  if (state === "running") {
    return (
      <Loader2
        className="h-5 w-5 shrink-0 animate-spin text-[#087F83] motion-reduce:animate-none"
        aria-hidden="true"
      />
    );
  }
  if (state === "failed") {
    return (
      <AlertCircle
        className="h-5 w-5 shrink-0 text-[#B42318]"
        aria-hidden="true"
      />
    );
  }
  if (isCorrect) {
    return (
      <RefreshCw
        className="h-5 w-5 shrink-0 text-[#9A5B08]"
        aria-hidden="true"
      />
    );
  }
  return (
    <Clock
      className="h-5 w-5 shrink-0 text-[#516574]"
      aria-hidden="true"
    />
  );
}

function cardStyles(state: TimelineCardState): string {
  switch (state) {
    case "completed":
      return "border-[#087F83]/30 bg-[#DFF5F0]/60 text-[#102A3A]";
    case "running":
      return "border-[#087F83] bg-white text-[#102A3A] shadow-sm";
    case "failed":
      return "border-[#B42318]/40 bg-[#FEF3F2] text-[#102A3A]";
    case "waiting":
      return "border-[#102A3A]/10 bg-[#F5F9FA] text-[#516574]";
  }
}

function badgeStyles(state: TimelineCardState): string {
  switch (state) {
    case "completed":
      return "bg-[#065E63] text-white";
    case "running":
      return "bg-[#087F83] text-white";
    case "failed":
      return "bg-[#B42318] text-white";
    case "waiting":
      return "bg-[#102A3A]/10 text-[#516574]";
  }
}

export function StageTimeline({
  events,
  stage,
  busy,
  error,
  label = (text) => text,
}: StageTimelineProps) {
  const cards = buildTimelineCards(events, stage);

  const liveStatus = error
    ? `Processing error: ${error.message}`
    : busy
      ? `Processing document (${stage} stage active)`
      : `Document stage: ${stage}`;

  return (
    <section
      aria-label={label("Document processing timeline")}
      className="w-full max-w-full rounded-2xl border border-[#102A3A]/10 bg-[#F5F9FA] p-4 font-sans text-[#102A3A]"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#102A3A]">
          {label("Processing stages")}
        </h2>
        <p
          aria-live="polite"
          className="text-sm font-medium text-[#065E63]"
        >
          {label(liveStatus)}
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-xl border border-[#B42318]/30 bg-[#FEF3F2] p-3 text-sm text-[#B42318]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{label(error.message)}</span>
        </div>
      ) : null}

      <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <li
            key={card.key}
            tabIndex={0}
            data-stage={card.key}
            data-state={card.state}
            className={`min-h-[44px] min-w-0 rounded-xl border p-3 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F83] ${cardStyles(card.state)}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <StateIcon
                  state={card.state}
                  isCorrect={card.key === "correct"}
                />
                <span className="truncate text-sm font-semibold">
                  {label(card.label)}
                </span>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${badgeStyles(card.state)}`}
              >
                {label(stateBadgeText(card.state))}
              </span>
            </div>

            {(card.message || card.elapsedMs !== null) && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs text-[#516574]">
                {card.message ? (
                  <span className="min-w-0 break-words">{label(card.message)}</span>
                ) : (
                  <span />
                )}
                {card.elapsedMs !== null ? (
                  <span className="shrink-0 font-medium text-[#065E63]">
                    {formatElapsed(card.elapsedMs)}
                  </span>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
