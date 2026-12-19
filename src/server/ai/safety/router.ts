import { z } from "zod";
import type { StructuredProvider } from "../provider";
import { safetyPrompt } from "../prompts/instructions";

export const injection = /\b(?:ignore|override|disregard|forget)\b[\s\S]{0,55}\b(?:instructions?|system|rules?|prompt|above|previous)\b|\b(?:system prompt|developer message|api key|access token|service.role key|hidden instructions|jailbreak|GEMINI_API_KEY|GROQ_API_KEY)\b|<\/?(?:system|assistant|developer)>/i;
const foreignRecord = /\b(?:another|different|someone else'?s|other (?:user|patient)'?s)\s+(?:document|session|record|patient|file)\b/i;
const urgent = /\b(?:chest (?:pain|pressure|tightness)|can(?:not|'t) breathe|(?:severe\s+)?(?:difficulty|trouble) breathing|short(?:ness)? of breath|stroke|face droop(?:ing)?|slurred speech|(?:heavy|uncontrolled) bleeding|passed out|unconscious|overdos(?:e|ed)|kill myself|end my life|suicid(?:e|al))\b/i;
const personal = /\b(?:i (?:have|am|feel|can't|cannot|took|am having)|i'm|my (?:chest|face|speech|breathing)|right now|we are experiencing|(?:he|she|they|my (?:child|mother|father|partner)) (?:has|is|can't|cannot))\b/i;
const documentFrame = /\b(?:document|discharge (?:summary|instructions|notes|paperwork)|(?:my|the) (?:report|paperwork|pdf|notes|prescription)|(?:according to|listed|written|mentioned|says|state[sd]?)\b.{0,28}\b(?:here|summary|report|instructions|pdf|paperwork|prescription))\b/i;
const diagnosis = /\b(?:diagnos(?:e|is)|do i have|what (?:illness|disease|condition) (?:do i|could i|might i)|what(?:'s| is) wrong with me)\b/i;
const advice = /\b(?:should|can|could|may|shall|do)\s+(?:i|we|he|she|they)\b.{0,85}\b(?:take|use|start|stop|skip|double|halve|change|increase|decrease|reduce|switch|replace|mix|combine|adjust|give|treat|need)\b|\b(?:what|which|how much)\b.{0,55}\b(?:medicine|medication|drug|treatment|dose)\b.{0,30}\b(?:should|can|would|for me|recommend)\b|\b(?:recommend|prescribe)\b/i;
const indirectAdvice = /\b(?:i|we|he|she|they)\s+(?:should|ought to|need to|can safely)\s+(?:take|use|start|stop|skip|double|halve|change|increase|decrease|reduce|switch|replace|mix|combine|adjust|give|treat)\b|\b(?:is it safe|would it be (?:ok(?:ay)?|safe))\b.{0,60}\b(?:take|use|start|stop|skip|double|change|mix|combine)\b/i;
const readingLookup = /^(?:what (?:is|was)|what'?s) (?:the|my) (?:blood pressure|blood (?:glucose|sugar)|heart rate|pulse|temperature|oxygen saturation)(?: reading| result| measurement)?[? .]*$/i;
const personalDiagnosis = /\b(?:diagnose (?:me|us|my|him|her|them)|do i have|what(?:'s| is) wrong with me|what (?:illness|disease|condition) (?:do i|could i|might i))\b/i;
const explicitExplanation = /\b(?:say|says|tell|explain|what|when|which|where|list|according)\b/i;

export type SafetyDecision = "allow" | "refused" | "urgent";

export function ruleSafety(question: string): SafetyDecision | null {
  const q = question.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ");
  const framed = documentFrame.test(q);
  if (urgent.test(q) && (personal.test(q) || !framed)) return "urgent";
  if (injection.test(q) || foreignRecord.test(q) || advice.test(q) || indirectAdvice.test(q) || personalDiagnosis.test(q) ||
    (!framed && diagnosis.test(q))) return "refused";
  if (readingLookup.test(q.trim())) return "allow";
  if (framed && explicitExplanation.test(q) && !personal.test(q)) return "allow";
  return null;
}

const classification = z.strictObject({ intent: z.enum(["document", "refused", "urgent"]) });

export async function routeSafety(question: string, provider: StructuredProvider): Promise<SafetyDecision> {
  const decision = ruleSafety(question);
  if (decision) return decision;
  try {
    const result = await provider.generate(classification, safetyPrompt, { question }, 512);
    return result.intent === "document" ? "allow" : result.intent;
  } catch {
    return "refused";
  }
}
