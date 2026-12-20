import { z } from "zod";
import type { Claim, Summary } from "../../../contracts";
import { simplifierPrompt } from "../prompts/instructions";
import type { StructuredProvider } from "../provider";
import { injection } from "../safety/router";

const glossary = {
  "primary care provider": "primary care clinician",
  "primary care physician": "primary care doctor",
  "blood glucose": "blood sugar",
  "orally": "by mouth",
  "ambulate": "walk",
  "shortness of breath": "trouble breathing",
  "prior to": "before",
  "subsequent to": "after",
} as const;
const replacements = Object.entries(glossary);
const simplified = z.strictObject({
  claims: z.array(z.strictObject({
    id: z.string().min(1).max(160),
    text: z.string().min(1).max(2000),
  })).max(160),
});
const normalizeSpacing = (value: string) => value.trim().replace(/\s+/g, " ");
function equivalent(source: string, candidate: string): boolean {
  // Canonicalize only reviewed equivalents, leaving all other words and punctuation locked.
  const canonical = (text: string) => replacements.reduce(
    (value, [original, replacement]) => value.replace(
      new RegExp(`\\b(?:${original}|${replacement})\\b`, "gi"), original,
    ),
    normalizeSpacing(text),
  );
  return canonical(source) === canonical(candidate);
}

export async function simplify(provider: StructuredProvider, verified: Summary): Promise<Summary> {
  const result = structuredClone(verified);
  const prose = [...result.overview, ...result.followUps, ...result.precautions, ...result.otherCare]
    .filter((claim): claim is Claim & { value: string } =>
      claim.status === "source_matched" && claim.value !== null && !injection.test(claim.value));
  if (!prose.length) return result;
  try {
    const output = await provider.generate(simplified, simplifierPrompt, {
      claims: prose.map(({ value }, index) => ({ id: String(index), value })),
      glossary,
    }, Math.min(16384, 512 + prose.reduce((n, claim) => n + claim.value.length + 16, 0)));
    for (const [index, claim] of prose.entries()) {
      const entries = output.claims.filter((item) => item.id === String(index));
      const suggestion = entries.length === 1 ? entries[0].text : claim.value;
      claim.simplified = equivalent(claim.value, suggestion) ? suggestion : claim.value;
    }
  } catch {
    for (const claim of prose) claim.simplified = claim.value;
  }
  return result;
}
