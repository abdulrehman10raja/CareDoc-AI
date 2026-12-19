"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  X,
} from "lucide-react";
import type { Evidence } from "../../contracts";
import { formatEvidenceFieldLabel, resolveDrawerEvidence } from "./helpers";

export type EvidenceDrawerProps = {
  open: boolean;
  evidenceIds: string[];
  evidence: Evidence[];
  onClose: () => void;
  loading?: boolean;
  error?: string | null;
  title?: string;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

/**
 * Accessible side drawer for inspecting source PDF evidence citations linked to
 * an extracted claim or chat answer. Preserves original quotations, page
 * numbers, sections, medication row/field metadata, and ambiguity warnings.
 */
export function EvidenceDrawer({
  open,
  evidenceIds,
  evidence,
  onClose,
  loading = false,
  error = null,
  title = "Source Evidence",
  defaultExpanded = true,
  expanded: controlledExpanded,
  onExpandedChange,
}: EvidenceDrawerProps) {
  const headingId = useId();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [uncontrolledExpanded, setUncontrolledExpanded] =
    useState(defaultExpanded);
  const [inspectedIds, setInspectedIds] = useState<Record<string, boolean>>({});

  const isExpanded = controlledExpanded ?? uncontrolledExpanded;

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousActive =
      typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null;

    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousActive?.focus?.();
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const toggleDrawerExpanded = () => {
    const next = !isExpanded;
    if (controlledExpanded === undefined) {
      setUncontrolledExpanded(next);
    }
    onExpandedChange?.(next);
  };

  const toggleRecordInspect = (id: string) => {
    setInspectedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };

  const { items, missingIds } = resolveDrawerEvidence(evidenceIds, evidence);
  const ambiguousCount = items.filter((item) => item.ambiguous).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 transition-opacity"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onKeyDown={handleDialogKeyDown}
        className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-teal-200 bg-white text-slate-900 shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-teal-100 bg-teal-50/70 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-teal-800">
              <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h2
                id={headingId}
                className="truncate text-base font-semibold tracking-tight text-slate-900"
              >
                {title}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {loading
                ? "Loading source evidence..."
                : `${items.length} ${items.length === 1 ? "citation" : "citations"} from uploaded document`}
              {!loading && ambiguousCount > 0
                ? ` • ${ambiguousCount} flagged ambiguous`
                : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={toggleDrawerExpanded}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? "Collapse evidence list" : "Expand evidence list"}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {isExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Expand</span>
                </>
              )}
            </button>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close evidence drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {isExpanded ? (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {loading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-xl border border-teal-100 bg-teal-50/40 p-4 text-sm text-teal-900"
              >
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-teal-700"
                  aria-hidden="true"
                />
                <span>Retrieving source quotations...</span>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-700"
                  aria-hidden="true"
                />
                <p className="min-w-0 break-words">{error}</p>
              </div>
            ) : null}

            {!loading && missingIds.length > 0 ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <p className="min-w-0 break-words">
                  {missingIds.length} referenced{" "}
                  {missingIds.length === 1 ? "citation could" : "citations could"}{" "}
                  not be resolved within this document ({missingIds.join(", ")}).
                </p>
              </div>
            ) : null}

            {!loading && !error && items.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                <FileText
                  className="mx-auto h-6 w-6 text-slate-400"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  No source evidence available
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  No matching document quotations are attached to this selection.
                </p>
              </div>
            ) : null}

            {!loading && items.length > 0 ? (
              <ul className="space-y-3" aria-label="Evidence citations">
                {items.map((item) => {
                  const fieldLabel = formatEvidenceFieldLabel(item.field);
                  const isRecordInspected = Boolean(inspectedIds[item.id]);

                  return (
                    <li
                      key={item.id}
                      data-evidence-id={item.id}
                      data-ambiguous={item.ambiguous ? "true" : "false"}
                      className={
                        item.ambiguous
                          ? "rounded-xl border border-amber-300 bg-amber-50/70 p-4 shadow-xs"
                          : "rounded-xl border border-teal-200 bg-white p-4 shadow-xs"
                      }
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md bg-teal-700 px-2 py-0.5 text-xs font-semibold text-white">
                            Page {item.page}
                          </span>
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
                            {item.section}
                          </span>
                          {item.rowId ? (
                            <span className="inline-flex items-center rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-900">
                              Row {item.rowId}
                            </span>
                          ) : null}
                          {fieldLabel ? (
                            <span className="inline-flex items-center rounded-md border border-teal-200 bg-white px-2 py-0.5 text-xs font-medium text-teal-800">
                              {fieldLabel}
                            </span>
                          ) : null}
                        </div>

                        {item.ambiguous ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-950">
                            <AlertTriangle
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>Ambiguous source</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-800">
                            <FileText
                              className="h-3 w-3 shrink-0"
                              aria-hidden="true"
                            />
                            <span>Source excerpt</span>
                          </span>
                        )}
                      </div>

                      <blockquote dir="auto" className="mt-3 rounded-lg border border-slate-200/80 bg-white/90 px-3.5 py-2.5 font-sans text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-900 [overflow-wrap:anywhere]">
                        {item.quote}
                      </blockquote>

                      {item.ambiguous ? (
                        <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-300/80 bg-amber-100/70 px-3 py-2 text-xs text-amber-950">
                          <AlertTriangle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-800"
                            aria-hidden="true"
                          />
                          <p className="min-w-0 break-words">
                            <span className="font-semibold">Needs review: </span>
                            {item.ambiguityReason ??
                              "Original PDF boundaries or text around this excerpt were unclear."}
                          </p>
                        </div>
                      ) : null}

                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                        <span className="truncate font-mono text-[11px] text-slate-500">
                          ID: {item.id}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleRecordInspect(item.id)}
                          aria-expanded={isRecordInspected}
                          className="shrink-0 text-xs font-medium text-teal-700 hover:text-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                        >
                          {isRecordInspected ? "Hide details" : "Inspect details"}
                        </button>
                      </div>

                      {isRecordInspected ? (
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700">
                          <div>
                            <dt className="font-medium text-slate-500">Page</dt>
                            <dd>{item.page}</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-slate-500">
                              Characters
                            </dt>
                            <dd>{item.quote.length}</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-slate-500">
                              Row ID
                            </dt>
                            <dd>{item.rowId ?? "None"}</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-slate-500">Field</dt>
                            <dd>{item.field ?? "Prose / Row"}</dd>
                          </div>
                        </dl>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="px-5 py-3 text-xs text-slate-600">
            Drawer collapsed. Select Expand to review {items.length}{" "}
            {items.length === 1 ? "citation" : "citations"}.
          </div>
        )}

        <footer className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-[11px] text-slate-600">
          Excerpts reflect exact text extracted from the uploaded fictional PDF
          and do not represent clinical advice.
        </footer>
      </aside>
    </div>
  );
}
