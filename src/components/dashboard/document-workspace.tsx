"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, BookOpen, CalendarDays, ChevronDown, FileText, Heart, Loader2, MessagesSquare, Pill, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useLanguage } from "@/components/layout/language";
import { DocView, type Claim, type DocView as Document } from "@/contracts";
import { EvidenceDrawer } from "@/components/evidence/EvidenceDrawer";
import { StageTimeline } from "@/components/stages/StageTimeline";
import { DocumentChat } from "@/components/chat/document-chat";
import { json, request, RequestError } from "@/lib/caredoc-client";

const sections = [["overview", "Overview"], ["followUps", "Follow-up"], ["precautions", "Precautions"], ["otherCare", "Other care"]] as const;
const icons = { overview: BookOpen, followUps: CalendarDays, precautions: TriangleAlert, otherCare: Heart };
const fields = [["dosage", "Dose"], ["frequency", "Schedule"], ["duration", "Duration"]] as const;

function ClaimValue({ claim, open, explanation }: { claim: Claim; open: (ids: string[]) => void; explanation?: string }) {
  const { t } = useLanguage();
  return (
    <div className="claim">
      <span dir="auto" className={claim.status === "uncertain" ? "review" : undefined}>{claim.status === "source_matched" ? explanation ?? claim.simplified ?? claim.value : claim.status === "uncertain" ? t("Needs review") : t("Not stated")}</span>
      {claim.reason && <small>{claim.reason}</small>}
      {claim.evidenceIds.length > 0 && <button className="text-button citation" type="button" onClick={() => open(claim.evidenceIds)}>{t("View source")} <ArrowUpRight size={14} /></button>}
    </div>
  );
}

export function DocumentWorkspace({ id }: { id: string }) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const [doc, setDoc] = useState<Document | null>(null);
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [active, setActive] = useState(true);
  const [source, setSource] = useState<string[]>([]);
  const stop = useRef<AbortController | null>(null);
  const [translations, setTranslations] = useState<Record<string, { texts: Record<string, string>; fallback: boolean }>>({});
  const requested = useRef(new Set<string>());
  const isReady = doc?.stage === "ready";
  const translation = translations[language];
  const url = `/api/documents/${id}`;

  useEffect(() => {
    const controller = new AbortController();
    stop.current = controller;
    const { signal } = controller;
    const read = () => request(url, DocView, { signal });
    async function process() {
      setActive(true);
      setProblem(null);
      try {
        let next = await read();
        for (let steps = 0; steps < 75 && !signal.aborted; steps++) {
          setDoc(next);
          if (next.stage === "ready" || next.stage === "failed") return;
          try {
            if (!next.busy) {
              next = await request(`${url}/advance`, DocView, { ...json({ expectedVersion: next.version }), signal });
              continue;
            }
          } catch (error) {
            if (!(error instanceof RequestError) || !["BUSY", "VERSION_CONFLICT"].includes(error.detail.code)) {
              if (!signal.aborted) {
                try { setDoc(await read()); } catch { /* Retain the original failure. */ }
              }
              throw error;
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 1100));
          if (signal.aborted) return;
          next = await read();
        }
        if (!signal.aborted) {
          setDoc(next);
          setProblem({ message: "Processing is still in progress. Check the document again.", retry: true });
        }
      } catch (error) {
        if (signal.aborted) return;
        setProblem({ message: error instanceof Error ? error.message : "Could not open this document.", retry: error instanceof RequestError && error.detail.retryable });
      } finally { if (!signal.aborted) setActive(false); }
    }
    void process();
    return () => controller.abort();
  }, [url, attempt]);

  useEffect(() => {
    if (!isReady || language === "en" || requested.current.has(language)) return;
    requested.current.add(language);
    const schema = z.object({ texts: z.record(z.string(), z.string()), fallback: z.boolean() });
    request(url + "/translate", schema, json({ language })).then(
      (result) => setTranslations((previous) => ({ ...previous, [language]: result })),
      () => setTranslations((previous) => ({ ...previous, [language]: { texts: {}, fallback: true } })),
    );
  }, [isReady, language, url]);

  async function reset() {
    if (resetting) return;
    setResetting(true);
    stop.current?.abort();
    try {
      await request("/api/session", z.object({ deleted: z.literal(true) }), { method: "DELETE" });
      router.replace("/upload");
    } catch (error) {
      setProblem({ message: error instanceof Error ? error.message : "Could not reset the session.", retry: true });
      setResetting(false);
      setActive(false);
    }
  }

  const stageError = doc?.error && { ...doc.error, message: new RequestError(doc.error).message };
  const timeline = doc && (
    <StageTimeline label={(text) => {
      if (text === "parse completed") return t("Text extracted");
      if (text === "ai quota") return t("Daily limit reached");
      return t(text);
    }} events={doc.events} stage={doc.stage} busy={doc.busy}
      error={stageError ?? null} />
  );
  const checkAgain = () => setAttempt((value) => value + 1);
  return (
    <main id="main" className="shell workspace">
      <div className="workspace-top"><Link className="back-link" href="/"><ArrowLeft size={17} /> {t("Home")}</Link><button className="button secondary" type="button" onClick={reset} disabled={resetting}><RotateCcw size={16} />{t(resetting ? "Resetting…" : "Reset session")}</button></div>
      <div className="page-heading">
        <h1>{t(isReady ? "Document summary" : "Document analysis")}</h1>
        {doc && <p className="document-name"><FileText size={18}/><bdi>{doc.name}</bdi></p>}
      </div>
      {!doc && !problem && <p role="status" className="inline-status"><Loader2 size={18} className="spin" /> {t("Opening your document…")}</p>}
      {problem && (isReady || problem.retry || problem.message !== stageError?.message) && (
        <div className="alert" role="alert">
          <p>{t(problem.message)}</p>
          {problem.retry && !active && <button type="button" className="button secondary" onClick={checkAgain}>{t("Retry")}</button>}
        </div>
      )}
      {doc && (isReady ? (
        <details className="timeline-panel">
          <summary>{t("Processing stages")}<ChevronDown size={17}/></summary>
          {timeline}
        </details>
      ) : (
        <div className="timeline-panel">
          {timeline}
          {doc.error?.code === "AI_QUOTA" && doc.stage === "failed" &&
            <p className="quota-note">{t("The shared demo limit resets at 00:00 UTC. After that, reset the session and upload the sample again.")}</p>}
          {active && doc.stage !== "failed" && <p className="inline-status" role="status"><Loader2 size={16} className="spin" /> {t("Checking the next analysis step…")}</p>}
        </div>
      ))}
      {doc?.summary && !resetting && (
        <>
        <nav className="summary-nav" aria-label={t("Summary sections")}>
          <a href="#medications"><Pill size={16}/>{t("Medications")}</a>
          {sections.map(([key, title]) => {
            const Icon = icons[key];
            return <a key={key} href={"#" + key}><Icon size={16}/>{t(title)}</a>;
          })}
          <a className="jump-chat" href="#chat"><MessagesSquare size={16}/>{t("Ask this document")}</a>
        </nav>
        <div className="workspace-grid">
          <div className="summary-column">
            {language !== "en" && (!translation || translation.fallback) && <p role="status" className="fine-print">{!translation ? t("Translating the verified summary…") : translation.fallback ? t("Some verified wording is shown in the original language because a safe translation was unavailable.") : ""}</p>}
            <p className="fine-print">{t("Source matched means the text supports the detail. Use this fictional demo for document explanation only.")}</p>
            <section id="medications" className="panel summary-panel"><h2><Pill size={22}/>{t("Medications")}</h2>{!doc.summary.medications.length && <p>{t("No medications were extracted.")}</p>}
              <div className="med-grid">{doc.summary.medications.map((med) => <article key={med.id} className="med-card"><div className="med-name"><ClaimValue claim={med.name} open={setSource} /></div><dl>{fields.map(([field, label]) => <div key={field}><dt>{t(label)}</dt><dd><ClaimValue claim={med[field]} open={setSource} /></dd></div>)}</dl></article>)}</div>
            </section>
            {sections.map(([key, label]) => {
              const Icon = icons[key];
              const claims = doc.summary![key];
              return (
                <section id={key} className={`panel summary-panel ${key}`} key={key}>
                  <h2><Icon size={22}/>{t(label)}</h2>
                  {claims.length ? <ul className="claim-list">{claims.map((claim) => (
                    <li key={claim.id}>
                      <ClaimValue claim={claim} open={setSource} explanation={language === "en" ? undefined : translation?.texts[claim.id]} />
                    </li>
                  ))}</ul> : <p>{t("No information found in this section.")}</p>}
                </section>
              );
            })}
          </div>
          <DocumentChat doc={doc} setDoc={setDoc} open={setSource} />
        </div>
        </>
      )}
      {doc && <EvidenceDrawer open={source.length > 0} evidenceIds={source} evidence={doc.evidence} title={t("Source Evidence")} onClose={() => setSource([])} />}
    </main>
  );
}
