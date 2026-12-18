import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { ApiError, StageEvent } from "../../src/contracts";
import {
  buildTimelineCards,
  StageTimeline,
} from "../../src/components/stages";

// Synthetic test data only
const baseEvents: StageEvent[] = [
  {
    id: "evt-parse",
    stage: "parse",
    state: "completed",
    at: "2026-12-18T10:00:00.000Z",
    message: "parse completed",
    elapsedMs: 140,
  },
  {
    id: "evt-extract-run",
    stage: "extract",
    state: "running",
    at: "2026-12-18T10:00:01.000Z",
    message: "extract started",
    elapsedMs: null,
  },
];

describe("buildTimelineCards (test data)", () => {
  test("omits Correct card when no correct event exists", () => {
    const cards = buildTimelineCards(baseEvents, "parsed");
    expect(cards.map((c) => c.key)).toEqual([
      "parse",
      "extract",
      "verify",
      "simplify",
      "ready",
    ]);
    expect(cards[0]?.state).toBe("completed");
    expect(cards[1]?.state).toBe("running");
    expect(cards[2]?.state).toBe("waiting");
    expect(cards[3]?.state).toBe("waiting");
    expect(cards[4]?.state).toBe("waiting");
  });

  test("includes Correct card only when a correct event exists", () => {
    const eventsWithCorrect: StageEvent[] = [
      ...baseEvents,
      {
        id: "evt-extract-done",
        stage: "extract",
        state: "completed",
        at: "2026-12-18T10:00:03.000Z",
        message: "extract completed",
        elapsedMs: 2100,
      },
      {
        id: "evt-verify-1",
        stage: "verify",
        state: "completed",
        at: "2026-12-18T10:00:04.000Z",
        message: "verify completed",
        elapsedMs: 950,
      },
      {
        id: "evt-correct",
        stage: "correct",
        state: "completed",
        at: "2026-12-18T10:00:05.000Z",
        message: "correct completed",
        elapsedMs: 800,
      },
    ];

    const cards = buildTimelineCards(eventsWithCorrect, "verified");
    expect(cards.map((c) => c.key)).toEqual([
      "parse",
      "extract",
      "verify",
      "correct",
      "simplify",
      "ready",
    ]);
    expect(cards.find((c) => c.key === "correct")?.state).toBe("completed");
  });

  test("marks Ready completed when stage is ready", () => {
    const cards = buildTimelineCards(
      [
        {
          id: "evt-1",
          stage: "parse",
          state: "completed",
          at: "2026-12-18T10:00:00.000Z",
          message: "parse completed",
          elapsedMs: 100,
        },
        {
          id: "evt-2",
          stage: "extract",
          state: "completed",
          at: "2026-12-18T10:00:02.000Z",
          message: "extract completed",
          elapsedMs: 1500,
        },
        {
          id: "evt-3",
          stage: "verify",
          state: "completed",
          at: "2026-12-18T10:00:04.000Z",
          message: "verify completed",
          elapsedMs: 1200,
        },
        {
          id: "evt-4",
          stage: "simplify",
          state: "completed",
          at: "2026-12-18T10:00:06.000Z",
          message: "simplify completed",
          elapsedMs: 900,
        },
      ],
      "ready",
    );

    expect(cards.every((c) => c.state === "completed")).toBe(true);
  });
});

describe("StageTimeline component (test data)", () => {
  test("renders semantic list, aria-live status, real elapsedMs, and no percentages", () => {
    const html = renderToStaticMarkup(
      <StageTimeline
        events={baseEvents}
        stage="parsed"
        busy={true}
        error={null}
      />,
    );

    expect(html).toContain("<ol");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("140 ms");
    expect(html).toContain("min-h-[44px]");
    expect(html).toContain("motion-reduce:animate-none");
    expect(html).not.toContain("%");
    expect(html).not.toContain("Correct");
    expect(html).not.toContain("Clinically approved");
  });

  test("renders failed state and error message plainly", () => {
    const err: ApiError = {
      code: "STAGE_TIMEOUT",
      message: "stage timeout",
      retryable: true,
    };
    const failedEvents: StageEvent[] = [
      baseEvents[0]!,
      {
        id: "evt-extract-fail",
        stage: "extract",
        state: "failed",
        at: "2026-12-18T10:00:20.000Z",
        message: "stage timeout",
        elapsedMs: null,
      },
    ];

    const html = renderToStaticMarkup(
      <StageTimeline
        events={failedEvents}
        stage="failed"
        busy={false}
        error={err}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("stage timeout");
    expect(html).toContain('data-state="failed"');
  });
});
