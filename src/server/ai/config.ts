import { z } from "zod";

export const providerConfig = z.object({
  GROQ_API_KEY: z.string().trim().regex(/^gsk_[a-zA-Z0-9_-]+$/),
  GROQ_MODEL: z.enum(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]).default("openai/gpt-oss-20b"),
});

export type GroqConfig = z.infer<typeof providerConfig>;
