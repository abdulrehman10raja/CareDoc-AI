"use client";

import { useLanguage } from "@/components/layout/language";
import type { Lang } from "@/contracts";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, ArrowUpRight, MessagesSquare } from "lucide-react";
import { ChatAnswer, DocView, type DocView as Document } from "@/contracts";
import { json, request } from "@/lib/caredoc-client";

const prompts = ["What does the document say about Metformin?", "When is the primary care follow-up?"];

export function DocumentChat({ doc, setDoc, open }: { doc: Document; setDoc: (doc: Document) => void; open: (ids: string[]) => void }) {
  const { t, language } = useLanguage();
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sendAttempt, setSendAttempt] = useState<{ question: string; requestId: string; language: Lang } | null>(null);
  const [recent, setRecent] = useState<{ text: string; answer: ChatAnswer } | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const url = `/api/documents/${doc.id}`;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || pending) return;
    const payload = sendAttempt?.question === text && sendAttempt.language === language ? sendAttempt : { question: text, requestId: crypto.randomUUID(), language };
    setError("");
    setSendAttempt(payload);
    setPending(true);
    try {
      const answer = await request(`${url}/chat`, ChatAnswer, json(payload));
      setRecent({ text, answer });
      setQuestion("");
      setSendAttempt(null);
      try { setDoc(await request(url, DocView)); } catch { /* The returned answer remains visible. */ }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not send your question."); }
    finally { setPending(false); }
  }

  const messages = recent && !doc.chat.some((item) => item.id === recent.answer.id)
    ? [...doc.chat, { id: `question-${recent.answer.id}`, role: "user", text: recent.text, evidenceIds: [] }, { ...recent.answer, role: "assistant" }]
    : doc.chat;

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length]);

  return (
    <section id="chat" tabIndex={-1} className="panel chat-panel" aria-labelledby="chat-title">
      <div className="chat-heading"><MessagesSquare aria-hidden="true" size={22} /><div><h2 id="chat-title">{t("Ask this document")}</h2><p>{t("Answers are limited to the uploaded text.")}</p></div></div>
      {messages.length ? (
        <div ref={log} className="chat-log" role="log" aria-live="polite" aria-label="Document conversation" tabIndex={0}>
          {messages.map((item) => {
            const sources = new Set<string>(item.evidenceIds);
            const pages = [...new Set(doc.evidence.filter((e) => sources.has(e.id)).map((e) => e.page))];
            return (
              <div key={item.id} className={`message ${item.role}`} data-kind={"kind" in item ? item.kind : undefined}>
                <small>{item.role === "user" ? t("You") : "CareDoc AI"}</small>
                <p dir="auto">{item.text}</p>
                {item.evidenceIds.length > 0 && <button type="button" className="text-button citation" onClick={() => open(item.evidenceIds)}>
                  {t("View sources")} {pages.length > 0 && <span>· {t("Page")} {pages.join(", ")}</span>} <ArrowUpRight size={14} />
                </button>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="prompt-list">{prompts.map((prompt) => (
          <button type="button" key={prompt} onClick={() => { setQuestion(t(prompt)); input.current?.focus(); }} disabled={pending}>
            {t(prompt)} <ArrowUpRight size={17}/>
          </button>
        ))}</div>
      )}
      <form onSubmit={send}>
        <label htmlFor="document-question" className="sr-only">{t("Question about the document")}</label>
        <div className="chat-input"><textarea ref={input} id="document-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={600} rows={2} disabled={pending} placeholder={t("Ask about this document…")} dir="auto" /><button type="submit" className="button primary" aria-label={t("Send question")} disabled={pending || !question.trim()}><ArrowUp size={20} /></button></div>
        {pending && <p className="fine-print" role="status">{t("Checking the document…")}</p>}
        {error && <p className="alert" role="alert">{t(error)}</p>}
      </form>
      <p className="fine-print">{t("Fictional documents only. For demonstration, not medical advice.")}</p>
    </section>
  );
}
