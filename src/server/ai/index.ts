import "server-only";
import { normalizeQuestion, translate, translateSummary } from "./translation";
import type { Agents } from "../platform/ports";
import { correct, extract, verify } from "./agents/analysis";
import { answer } from "./agents/chat";
import { simplify } from "./agents/simplifier";
import { createGeminiProvider, type AgentContext, type ProviderOptions } from "./provider";
import { routeSafety } from "./safety/router";

export function createAgents(context: AgentContext, options?: ProviderOptions): Agents {
  const provider = createGeminiProvider(context, options);
  return {
    translateSummary: (summary, language) => translateSummary(provider, summary, language),
    normalizeQuestion: (question) => normalizeQuestion(provider, question),
    translateAnswer: async (text, language) => (await translate(provider, [{ id: "answer", text }], language)).answer,
    extract: (items) => extract(provider, items),
    verify: (candidate, items) => verify(provider, candidate, items),
    correct: (candidate, issues, items) => correct(provider, candidate, issues, items),
    simplify: (summary) => simplify(provider, summary),
    routeSafety: (question) => routeSafety(question, provider),
    answer: (question, items, history) => answer(provider, question, items, history),
  };
}
