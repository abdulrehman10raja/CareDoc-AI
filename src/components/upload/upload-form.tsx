"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, FileText, Loader2, UploadCloud } from "lucide-react";
import { z } from "zod";
import { LanguageSelect, useHydrated, useLanguage } from "@/components/layout/language";
import { DocView } from "@/contracts";
import { json, request, RequestError } from "@/lib/caredoc-client";

const limit = 3 * 1024 * 1024;
export function UploadForm({ initialSample }: { initialSample: boolean }) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const interactive = useHydrated();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [sample, setSample] = useState(initialSample);
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState("discharge_summary");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [canReset, setCanReset] = useState(false);

  function choose(next?: File) {
    setSample(false);
    setError("");
    if (next && (!/\.pdf$/i.test(next.name) || (next.type && next.type !== "application/pdf") || next.size > limit || !next.size)) {
      setFile(null);
      setError("Choose a nonempty PDF file no larger than 3 MB.");
    } else setFile(next ?? null);
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!interactive || (!file && !sample) || !confirmed || pending) return;
    setPending(true);
    setError("");
    setCanReset(false);
    try {
      let selected = file;
      if (sample) {
        const response = await fetch("/samples/riverside.pdf");
        if (!response.ok) throw new Error("The Riverside sample could not be loaded.");
        selected = new File([await response.blob()], "Riverside_Discharge_Summary.pdf", { type: "application/pdf" });
      }
      if (!selected) return;
      await request("/api/session", z.object({ expiresAt: z.string() }), json({}));
      const form = new FormData();
      form.set("file", selected.type ? selected : new File([selected], selected.name, { type: "application/pdf" }));
      form.set("type", sample ? "discharge_summary" : type);
      form.set("language", language);
      form.set("fictionalConfirmed", "true");
      const doc = await request("/api/documents", DocView, { method: "POST", body: form });
      router.push(`/document/${doc.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the document.");
      setCanReset(cause instanceof RequestError && cause.detail.code === "RESET_REQUIRED");
    } finally { setPending(false); }
  }

  async function reset() {
    setPending(true);
    try {
      await request("/api/session", z.object({ deleted: z.literal(true) }), { method: "DELETE" });
      setCanReset(false);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reset the session."); }
    finally { setPending(false); }
  }

  return (
    <form method="post" onSubmit={analyze} className="panel upload-panel">
      <input hidden ref={input} type="file" accept=".pdf,application/pdf" aria-label="PDF file" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      {!sample && !file && <div className="upload-target" data-dragging={dragging}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (!pending) choose(e.dataTransfer.files[0]); }}>
        <UploadCloud size={31} aria-hidden="true" />
        <h2>{t("Choose a PDF")}</h2><p>{t("Drag and drop here, or browse. Up to 3 MB and 10 pages.")}</p>
        <div className="actions centered">
          <button type="button" className="button secondary" disabled={pending || !interactive} onClick={() => input.current?.click()}>{t("Browse files")}</button>
          <button type="button" className="button quiet" disabled={pending} onClick={() => { setSample(true); setFile(null); setError(""); }}>{t("Use Riverside sample")}</button>
        </div>
      </div>}
      {(sample || file) && <div className="picked"><FileText size={20} aria-hidden="true" /><strong>{sample ? t("Fictional Riverside discharge summary") : file?.name}</strong>{file && <span>{Math.ceil(file.size / 1024)} KB</span>}<button type="button" className="text-button" disabled={pending} onClick={() => { setFile(null); setSample(false); if (input.current) input.current.value = ""; }}>{t("Remove")}</button></div>}
      <div className="field-row"><label>{t("Document type")}<select disabled={sample || pending} value={sample ? "discharge_summary" : type} onChange={(e) => setType(e.target.value)}><option value="discharge_summary">{t("Discharge summary")}</option><option value="prescription">{t("Prescription")}</option></select></label><div>{t("Language")}<LanguageSelect disabled={pending}/></div></div>
      <label className="check-label"><input type="checkbox" checked={confirmed} disabled={pending} onChange={(e) => setConfirmed(e.target.checked)} /> {t("I confirm this document is fictional and contains no real patient information.")}</label>
      {error && <p role="alert" className="alert">{t(error)}</p>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={!interactive || pending || !confirmed || (!file && !sample)}>{pending ? <><Loader2 size={18} className="spin" /> {t("Uploading…")}</> : <>{t("Analyze document")} <ArrowRight size={18} /></>}</button>
        {canReset && <button type="button" className="button secondary" onClick={reset} disabled={pending}>{t("Reset current session")}</button>}
      </div>
    </form>
  );
}
