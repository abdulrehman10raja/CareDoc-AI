"use client";

import { useState, type FormEvent } from "react";
import { ArrowUp, ArrowUpRight, MessagesSquare } from "lucide-react";
import { ChatAnswer, DocView, type DocView as Document } from "@/contracts";
import { json, request } from "@/lib/caredoc-client";

const prompts = ["What does the document say about Metformin?", "When is the primary care follow-up?"];

export function DocumentChat({ doc, setDoc, open }: { doc: Document; setDoc: (doc: Document) => void; open: (ids: string[]) => void }) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sendAttempt, setSendAttempt] = useState<{ question: string; requestId: string } | null>(null);
  const [recent, setRecent] = useState<{ text: string; answer: ChatAnswer } | null>(null);
  const url = `/api/documents/${doc.id}`;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || pending) return;
    const payload = sendAttempt?.question === text ? sendAttempt : { question: text, requestId: crypto.randomUUID() };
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

  return (
    <section className="panel chat-panel" aria-labelledby="chat-title">
      <div className="chat-heading"><MessagesSquare aria-hidden="true" size={22} /><div><h2 id="chat-title">Ask this document</h2><p>Answers are limited to the uploaded text.</p></div></div>
      {messages.length ? <div className="chat-log" role="log" aria-live="polite" aria-label="Document conversation">{messages.map((item) => <div key={item.id} className={`message ${item.role}`}><small>{item.role === "user" ? "You" : "CareDoc AI"}</small><p>{item.text}</p>{item.evidenceIds.length > 0 && <button type="button" className="text-button citation" onClick={() => open(item.evidenceIds)}>View sources <ArrowUpRight size={14} /></button>}</div>)}</div> : <div className="prompt-list">{prompts.map((prompt) => <button type="button" key={prompt} onClick={() => setQuestion(prompt)} disabled={pending}>{prompt}</button>)}</div>}
      <form onSubmit={send}>
        <label htmlFor="document-question" className="sr-only">Question about the document</label>
        <div className="chat-input"><textarea id="document-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={600} rows={2} disabled={pending} placeholder="Ask about this document…" /><button type="submit" className="button primary" aria-label="Send question" disabled={pending || !question.trim()}><ArrowUp size={20} /></button></div>
        {pending && <p className="fine-print" role="status">Checking the document…</p>}
        {error && <p className="alert" role="alert">{error}</p>}
      </form>
    </section>
  );
}
