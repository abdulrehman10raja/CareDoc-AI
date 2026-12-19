import { ApiError, type ApiError as ApiErrorData } from "@/contracts";
import type { z } from "zod";

const messages: Record<string, string> = {
  CONFIG_MISSING: "The server is missing its CareDoc configuration. Please try again after setup is complete.",
  DB_UNAVAILABLE: "The document service is temporarily unavailable. Please try again shortly.",
  PROVIDER_UNAVAILABLE: "The document assistant is temporarily unavailable. Please try again.",
  STAGE_TIMEOUT: "Analysis took longer than expected. You can retry this step.",
  AI_QUOTA: "The daily analysis limit has been reached. Please try again later.",
  RATE_LIMIT: "The request limit was reached. Please wait before trying again.",
  NOT_FOUND: "This document is unavailable or your session expired. Start a new session.",
  RESET_REQUIRED: "This session already contains a document. Reset it before starting a new one.",
  DEMO_FILE_ONLY: "This file is not approved for the demo. Use the fictional Riverside sample or ask the demo owner to approve your synthetic PDF.",
  FILE_TOO_LARGE: "Choose a PDF that is 3 MB or smaller.",
  NOT_PDF: "Choose a valid PDF file.",
  UNSUPPORTED_PDF: "This PDF could not be read. Use the fictional Riverside sample.",
  CORRUPT_PDF: "This PDF could not be opened. Use the fictional Riverside sample.",
  NO_TEXT: "No readable text was found. Scans and handwritten files are unsupported.",
  DOCUMENT_TOO_COMPLEX: "This PDF exceeds the demo's page or text limits.",
  INVALID_INPUT: "Check the requested information and try again.",
  NOT_READY: "Finish analyzing the document before asking questions.",
};

export class RequestError extends Error {
  constructor(readonly detail: ApiErrorData) {
    super(messages[detail.code] ?? "CareDoc could not complete the request. Please try again.");
  }
}

export async function request<T>(url: string, schema: z.ZodType<T>, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...options, cache: "no-store" });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new RequestError({ code: "NETWORK_ERROR", message: "", retryable: true });
  }
  const body = await response.json().catch(() => null);
  if (response.ok && body?.ok === true) {
    const result = schema.safeParse(body.data);
    if (result.success) return result.data;
  }
  const failure = ApiError.safeParse(body?.error);
  throw new RequestError(failure.success ? failure.data : {
    code: "NETWORK_ERROR", message: "", retryable: response.status >= 500,
  });
}

export const json = (body: object): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
