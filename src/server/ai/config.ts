import { z } from "zod";

// Existing installations keep Gemini until the operator explicitly switches.
export const providerConfig = z.union([
  z.object({
    AI_PROVIDER: z.literal("gemini").default("gemini"),
    GEMINI_API_KEY: z.string().trim().min(1).refine((key) => !key.startsWith("gsk_")),
    GEMINI_MODEL: z.string().trim().min(1),
  }),
  z.object({
    AI_PROVIDER: z.literal("groq"),
    GROQ_API_KEY: z.string().trim().regex(/^gsk_[a-zA-Z0-9_-]+$/),
    GROQ_MODEL: z.enum(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]),
  }),
]);

export type GroqConfig = Extract<z.infer<typeof providerConfig>, { AI_PROVIDER: "groq" }>;
