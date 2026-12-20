import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  ChatAnswer,
  Summary,
  type StageEvent,
  type Evidence,
  type Lang,
  type ChatRequest,
} from "../../contracts";
import { localizedOutcome } from "../ai/translation";
import { Fault, safeError, requireThat } from "./core";
import type { Services, Repository } from "./ports";

export function completed(
  stage: StageEvent["stage"],
  start: number,
): StageEvent {
  return {
    id: randomUUID(),
    stage,
    state: "completed",
    message: stage + " completed",
    at: new Date().toISOString(),
    elapsedMs: Date.now() - start,
  };
}
async function timed<T>(
  services: Services,
  db: Repository,
  limit: number,
  chat: boolean,
  task: (a: import("./ports").Agents) => Promise<T>,
) {
  const { agents } = services;
  requireThat(agents, "CONFIG_MISSING");
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stageTimeoutMs = chat ? 30000 : 70000;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        ctrl.abort();
        reject(new Fault("STAGE_TIMEOUT"));
      },
      stageTimeoutMs,
    );
  });
  try {
    const ai = agents({
      signal: ctrl.signal,
      stageTimeoutMs,
      timeoutMs: chat ? 15000 : 20000,
      beforeProviderCall: async () => {
        ctrl.signal.throwIfAborted();
        requireThat(await db.reserveAiCall(limit), "AI_QUOTA");
        ctrl.signal.throwIfAborted();
      },
    });
    return await Promise.race([task(ai), deadline]);
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
function checkSummary(s: Summary, items: Evidence[]) {
  const summary = Summary.parse(s);
  function check(c: Summary["overview"][number], row?: string) {
    const refs = c.evidenceIds.map((id) => items.find((e) => e.id === id));
    requireThat(
      refs.every((e) => e && (!row || e.rowId === row)),
      "INTERNAL_ERROR",
    );
    if (c.status === "source_matched") {
      requireThat(
        refs.every((e) => e && !e.ambiguous),
        "INTERNAL_ERROR",
      );
      const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
      requireThat(
        c.value && refs.some((e) => e && norm(e.quote) === norm(c.value!)),
        "INTERNAL_ERROR",
      );
    } else
      requireThat(c.value === null && c.simplified === null, "INTERNAL_ERROR");
  }
  for (const c of [
    ...summary.overview,
    ...summary.followUps,
    ...summary.precautions,
    ...summary.otherCare,
  ])
    check(c);
  for (const m of summary.medications)
    for (const c of [m.name, m.dosage, m.frequency, m.duration])
      check(c, m.rowId);
  return summary;
}
export async function advance(
  s: Services,
  db: Repository,
  limit: number,
  owner: string,
  id: string,
  v: number,
) {
  requireThat(s.agents, "CONFIG_MISSING");
  const { leaseId, doc, attempt } = await db.claimStage(owner, id, v);
  try {
    const events: StageEvent[] = [];
    const patch = await timed(s, db, limit, false, async (ai) => {
      requireThat(
        doc.view.id === id && doc.view.version === v,
        "VERSION_CONFLICT",
      );
      const ev = doc.evidence;
      let start = Date.now();
      switch (doc.view.stage) {
        case "parsed": {
          const candidate = await ai.extract(ev);
          requireThat(candidate, "INTERNAL_ERROR");
          events.push(completed("extract", start));
          return { stage: "extracted" as const, candidate };
        }
        case "extracted": {
          requireThat(doc.candidate, "INTERNAL_ERROR");
          let result = await ai.verify(doc.candidate, ev);
          events.push(completed("verify", start));
          if (result.issues.length) {
            start = Date.now();
            const fixed = await ai.correct(doc.candidate, result.issues, ev);
            events.push(completed("correct", start));
            start = Date.now();
            result = await ai.verify(fixed, ev);
            events.push(completed("verify", start));
          }
          return {
            stage: "verified" as const,
            verified: checkSummary(result.summary, ev),
          };
        }
        case "verified": {
          const locked = checkSummary(Summary.parse(doc.verified), ev);
          const summary = checkSummary(
            await ai.simplify(structuredClone(locked), "en"),
            ev,
          );
          const strip = (value: Summary) =>
            JSON.parse(
              JSON.stringify(value, (k, x) => (k === "simplified" ? null : x)),
            );
          requireThat(
            isDeepStrictEqual(strip(locked), strip(summary)) &&
              isDeepStrictEqual(locked.medications, summary.medications),
            "INTERNAL_ERROR",
          );
          events.push(completed("simplify", start));
          return { stage: "ready" as const, summary };
        }
        default:
          throw new Fault("NOT_READY");
      }
    });
    return await db.commitStage(owner, id, leaseId, v, patch, events);
  } catch (e) {
    const error = safeError(e);
    await db.failStage(
      owner,
      id,
      leaseId,
      v,
      error,
      attempt >= 2 || !error.retryable,
    );
    throw e;
  }
}
const medicationFields = ["name", "dosage", "frequency", "duration"] as const;

function chatEvidence(summary: Summary, scoped: Evidence[], retrieved: Evidence[]): Evidence[] {
  const byId = new Map(scoped.map((item) => [item.id, item]));
  const names = new Map<string, Evidence>();
  const matched = new Set<string>();
  for (const medication of summary.medications) {
    for (const field of medicationFields) {
      const claim = medication[field];
      if (claim.status !== "source_matched") continue;
      for (const id of claim.evidenceIds) {
        const source = byId.get(id);
        if (!source || source.ambiguous || source.rowId !== medication.rowId ||
          source.field !== field || source.quote !== claim.value) continue;
        matched.add(id);
        if (field === "name") names.set(medication.rowId, source);
      }
    }
  }
  const result = new Map<string, Evidence>();
  for (const item of retrieved) {
    if (item.rowId === null) {
      result.set(item.id, item);
      continue;
    }
    const name = names.get(item.rowId);
    if (!name) continue;
    // Cite the verified name instead of exposing raw row text containing
    // unreviewed cells. Retain only fields confirmed by the verifier.
    result.set(name.id, name);
    if (matched.has(item.id)) result.set(item.id, item);
  }
  return [...result.values()].slice(0, 6);
}

export function translateDocument(
  services: Services, db: Repository, limit: number, summary: Summary, language: Exclude<Lang, "en">,
) {
  return timed(services, db, limit, false, (agents) => {
    requireThat(agents.translateSummary, "CONFIG_MISSING");
    return agents.translateSummary(summary, language);
  });
}

export async function chat(
  s: Services,
  db: Repository,
  limit: number,
  owner: string,
  id: string,
  { requestId, question, language }: ChatRequest,
) {
  const parser = s.parser;
  requireThat(parser && s.agents, "CONFIG_MISSING");
  const claim = await db.claimChat(owner, id, requestId, question);
  if ("existing" in claim) return ChatAnswer.parse(claim.existing);
  const { leaseId, doc } = claim;
  try {
    requireThat(doc.view.id === id && doc.view.stage === "ready", "NOT_READY");
    const answer = await timed(s, db, limit, true, async (ai) => {
      const reply = (kind: ChatAnswer["kind"], text: string): ChatAnswer => ({
        id: randomUUID(),
        kind,
        text: language && language !== "en" && kind !== "grounded" ? localizedOutcome[language][kind] : text,
        evidenceIds: [],
      });
      const target = language && language !== "en" ? language : undefined;
      const multilingual = target || /\p{Script=Arabic}|\b(?:kya|dawa|karoon|karun|kitni|kitna|mujhe|kab|barh|ilaaj)\b/iu.test(question);
      const normalized = multilingual && ai.normalizeQuestion ? await ai.normalizeQuestion(question) : undefined;
      const query = normalized?.english || question;
      const decision = normalized && normalized.kind !== "allow"
        ? normalized.kind : await ai.routeSafety(query);
      if (decision === "urgent")
        return reply(
          "urgent",
          "If you are experiencing severe or worsening symptoms, seek immediate local emergency help. Do not rely on CareDoc for urgent care.",
        );
      if (decision !== "allow")
        return reply(
          "refused",
          "I can explain what the document says, but cannot diagnose or advise changing treatment. Please check with a qualified clinician or pharmacist.",
        );
      const lastMessage = doc.view.chat.at(-1);
      // The chat claim persists the current user question before returning the document.
      const priorMessages = lastMessage?.role === "user" && lastMessage.text === question
        ? doc.view.chat.slice(0, -1) : doc.view.chat;
      const history = priorMessages.slice(-12);
      const hit = parser.retrieveEvidence(doc.evidence, query, history);
      if (!hit.sufficient || !hit.items.length)
        return reply(
          "not_found",
          "I couldn't find this information in the document.",
        );
      requireThat(
        hit.items.length <= 6 &&
          hit.items.every((x) =>
            doc.evidence.some((item) => isDeepStrictEqual(item, x)),
          ),
        "INTERNAL_ERROR",
      );
      requireThat(doc.view.summary, "INTERNAL_ERROR");
      const evidence = chatEvidence(doc.view.summary, doc.evidence, hit.items);
      if (!evidence.length) return reply("not_found", "I couldn't confirm this information in the document.");
      const a = ChatAnswer.parse(await ai.answer(query, evidence, history));
      requireThat(
        a.evidenceIds.every((ref) =>
          evidence.some((x) => x.id === ref && !x.ambiguous),
        ),
        "INTERNAL_ERROR",
      );
      if (target && a.kind !== "grounded") return reply(a.kind, a.text);
      if (target && ai.translateAnswer) {
        const maxSource = 1050;
        if (a.text.length <= maxSource) {
          try {
            const translated = await ai.translateAnswer(a.text, target);
            const locked = evidence.filter((item) => item.rowId !== null &&
              a.evidenceIds.includes(item.id) && a.text.includes(item.quote));
            if (translated && translated.length <= maxSource &&
              locked.every((item) => translated.includes(item.quote))) {
              return { ...a, text: translated, id: randomUUID() };
            }
          } catch { /* Preserve the supported English answer when translation is unavailable. */ }
        }
        const notice = target === "ur" ? "تصدیق شدہ ترجمہ دستیاب نہیں۔" : "Tasdeeq shuda tarjuma dastiyab nahi.";
        return { ...a, text: a.text.length + notice.length + 1 <= 1200 ? a.text + "\n" + notice : a.text, id: randomUUID() };
      }
      return { ...a, id: randomUUID() };
    });
    return ChatAnswer.parse(
      await db.commitChat(owner, id, requestId, leaseId, answer),
    );
  } catch (e) {
    await db.releaseChat(owner, id, requestId, leaseId, safeError(e));
    throw e;
  }
}
