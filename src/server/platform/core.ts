import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { providerConfig } from "../ai/config";
import { UploadFields, type ApiError, type Result } from "../../contracts";

const statuses = {
  INVALID_INPUT: 400,
  AUTH_REJECTED: 401,
  EMAIL_UNCONFIRMED: 403,
  WEAK_PASSWORD: 422,
  AUTH_UNAVAILABLE: 503,
  NOT_PDF: 400,
  CORRUPT_PDF: 400,
  UNSUPPORTED_PDF: 400,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_TYPE: 415,
  DOCUMENT_TOO_COMPLEX: 422,
  NO_TEXT: 422,
  DEMO_FILE_ONLY: 422,
  NOT_FOUND: 404,
  BUSY: 409,
  VERSION_CONFLICT: 409,
  RESET_REQUIRED: 409,
  NOT_READY: 409,
  RATE_LIMIT: 429,
  AI_QUOTA: 429,
  CONFIG_MISSING: 503,
  DB_UNAVAILABLE: 503,
  PROVIDER_UNAVAILABLE: 503,
  STAGE_TIMEOUT: 504,
  INTERNAL_ERROR: 500,
} as const;
export type Code = keyof typeof statuses;
export class Fault extends Error {
  constructor(readonly code: Code, readonly retryAfter?: number) {
    super(code);
  }
}
export function requireThat(
  value: unknown,
  code: Code = "INVALID_INPUT",
): asserts value {
  if (!value) throw new Fault(code);
}
export function safeError(e: unknown): ApiError {
  const code =
    e instanceof Fault && Object.hasOwn(statuses, e.code)
      ? e.code
      : "INTERNAL_ERROR";
  return {
    code,
    message: code.toLowerCase().replaceAll("_", " "),
    retryable: [
      "BUSY",
      "VERSION_CONFLICT",
      "DB_UNAVAILABLE",
      "PROVIDER_UNAVAILABLE",
      "STAGE_TIMEOUT",
      "RATE_LIMIT",
    ].includes(code),
  };
}
export function send<T>(body: Result<T>, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
export function failure(e: unknown) {
  const error = safeError(e);
  const status = statuses[error.code as Code];
  const response = send({ ok: false, error }, status);
  if (error.code === "AI_QUOTA") {
    // The database reserves calls against the current UTC calendar date.
    const reset = new Date();
    reset.setUTCHours(24, 0, 0, 0);
    response.headers.set("Retry-After", reset.toUTCString());
  } else if (status === 429 || (status === 503 && error.retryable)) {
    const seconds = status === 429 && e instanceof Fault ? e.retryAfter : undefined;
    response.headers.set("Retry-After", String(seconds ?? 60));
  }
  return response;
}
export const sha256 = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");
export const newToken = () => randomBytes(32).toString("hex");
export const sampleHash =
  "f50df2953ca0d9da62062c554dd62ca5b420054b2024c27c88d1a63dc0f9a957";
export const maxPdf = 3 * 1024 * 1024;
export function config(env: NodeJS.ProcessEnv) {
  const parsed = z
    .object({
      SUPABASE_URL: z.url({ protocol: /^https$/ }),
      SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1),
      SESSION_TTL_SECONDS: z.literal("3600").default("3600"),
      MAX_DAILY_AI_CALLS: z.coerce.number().int().min(1).max(60).default(60),
    })
    .safeParse(env);
  requireThat(parsed.success && providerConfig.safeParse(env).success, "CONFIG_MISSING");
  // A recording day uses the same UTC boundary and shared DB counter as
  // ordinary traffic. Missing, malformed and expired dates leave the cap alone.
  if (env.AI_RECORDING_DAY_UTC === new Date().toISOString().slice(0, 10)) {
    return { ...parsed.data, MAX_DAILY_AI_CALLS: 100 };
  }
  return parsed.data;
}
export function checkOrigin(r: Request) {
  const origin = r.headers.get("origin");
  const target = new URL(r.url);
  requireThat(
    origin &&
      origin !== "null" &&
      origin ===
        target.protocol + "//" + (r.headers.get("host") ?? target.host) &&
      (!r.headers.has("sec-fetch-site") ||
        r.headers.get("sec-fetch-site") === "same-origin"),
  );
}
export function readToken(r: Request, name = "caredoc_session") {
  const entries = (r.headers.get("cookie") ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + "="));
  const token = entries[0]?.slice(name.length + 1);
  return entries.length === 1 && /^[a-f0-9]{64}$/.test(token)
    ? token
    : undefined;
}
export function cookie(token: string, expiry: number, secure: boolean, name = "caredoc_session") {
  const seconds = Math.max(
    0,
    Math.min(3600, Math.floor((expiry - Date.now()) / 1000)),
  );
  return (
    name + "=" +
    token +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    seconds +
    "; Expires=" +
    new Date(expiry).toUTCString() +
    (secure ? "; Secure" : "")
  );
}
export async function bounded(r: Request, max: number) {
  const length = r.headers.get("content-length");
  requireThat(!length || Number(length) <= max, "FILE_TOO_LARGE");
  const reader = r.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Fault("FILE_TOO_LARGE");
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}
export async function json<T>(r: Request, schema: z.ZodType<T>) {
  requireThat(
    /^application\/json(?:;|$)/i.test(r.headers.get("content-type") ?? ""),
    "UNSUPPORTED_TYPE",
  );
  const bytes = await bounded(r, 8192);
  try {
    return schema.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    throw new Fault("INVALID_INPUT");
  }
}
export async function upload(r: Request, env: NodeJS.ProcessEnv) {
  const content = r.headers.get("content-type") ?? "";
  requireThat(/^multipart\/form-data;/i.test(content), "UNSUPPORTED_TYPE");
  const bytes = await bounded(r, maxPdf + 16384);
  const form = await new Response(bytes, {
    headers: { "Content-Type": content },
  })
    .formData()
    .catch(() => {
      throw new Fault("INVALID_INPUT");
    });
  const file = form.get("file");
  requireThat([...form.keys()].length === 4 && file instanceof File);
  const fields = UploadFields.safeParse({
    type: form.get("type"),
    language: form.get("language"),
    fictionalConfirmed: form.get("fictionalConfirmed"),
  });
  requireThat(fields.success);
  requireThat(file.size <= maxPdf, "FILE_TOO_LARGE");
  requireThat(
    file.type === "application/pdf" &&
      /\.pdf$/i.test(file.name) &&
      file.name.length <= 255 &&
      !/[\\/\r\n]/.test(file.name),
    "UNSUPPORTED_TYPE",
  );
  const data = new Uint8Array(await file.arrayBuffer());
  requireThat(
    Buffer.from(data.subarray(0, 5)).toString("latin1") === "%PDF-",
    "NOT_PDF",
  );
  const fileHash = sha256(data);
  const local =
    env.VERCEL !== "1" &&
    env.NODE_ENV === "development" &&
    env.PUBLIC_DEMO === "false" &&
    env.ALLOW_LOCAL_SYNTHETIC === "true" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(r.url).hostname);
  const approvedHashes = (env.APPROVED_SYNTHETIC_PDF_SHA256 ?? "")
    .split(",")
    .map((hash) => hash.trim().toLowerCase())
    .filter(Boolean);
  requireThat(
    approvedHashes.length <= 32 && approvedHashes.every((hash) => /^[0-9a-f]{64}$/.test(hash)),
    "CONFIG_MISSING",
  );
  requireThat(local || fileHash === sampleHash || approvedHashes.includes(fileHash), "DEMO_FILE_ONLY");
  return {
    data,
    metadata: {
      fileHash,
      name: file.name,
      type: fields.data.type,
      language: fields.data.language,
    },
  };
}
