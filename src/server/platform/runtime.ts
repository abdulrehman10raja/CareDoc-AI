import "server-only";
import { cookies } from "next/headers";
import { accountCookie, bindAccountToken, isAuthCookie, verifiedUser } from "../auth/session";
import { createAgents } from "../ai";
import { createRepository, DbFault } from "../db";
import { buildEvidence, EvidenceProcessingError } from "../evidence";
import { detectSections, extractMedicationTable, extractPdfText, PdfExtractionError } from "../pdf";
import { retrieveEvidence } from "../retrieval";
import { handle } from "./api";
import { Fault, failure } from "./core";
import type { Repository, Services } from "./ports";

// Repository methods initialize Supabase lazily. Translate the repository's
// public error codes at the API boundary without retaining backend messages.
const db = new Proxy(createRepository(), {
  get<K extends keyof Repository>(repository: Repository, key: K) {
    const method = repository[key];
    if (typeof method !== "function") return method;
    return async (...args: unknown[]) => {
      try {
        return await Reflect.apply(method, repository, args);
      } catch (error) {
        if (error instanceof DbFault) throw new Fault(error.code);
        throw error;
      }
    };
  },
});

const services: Services = {
  db,
  parser: {
    async parsePdf(bytes) {
      try {
        const extraction = await extractPdfText(bytes);
        const sections = detectSections(extraction);
        const medicationTable = extractMedicationTable(sections, extraction);
        return {
          pageCount: extraction.pageCount,
          evidence: buildEvidence({ extraction, sections, medicationTable }),
          warnings: medicationTable.warnings,
        };
      } catch (error) {
        if (error instanceof PdfExtractionError) throw new Fault(error.code);
        if (error instanceof EvidenceProcessingError) {
          if (error.code === "NO_TEXT" || error.code === "DOCUMENT_TOO_COMPLEX") throw new Fault(error.code);
          throw new Fault("INTERNAL_ERROR");
        }
        throw error;
      }
    },
    retrieveEvidence,
  },
  agents: createAgents,
};

export async function run(
  request: Request,
  op: Parameters<typeof handle>[1],
  id?: string,
) {
  try {
    // The original guest handlers and service tests do not need a Next cookie context.
    const hasAuth = request.headers.get("cookie")?.split(";")
      .some((part) => isAuthCookie(part.trim().split("=")[0]));
    const user = op !== "health" && hasAuth ? await verifiedUser() : null;
    if (hasAuth && op !== "health" && !user) {
      const jar = await cookies();
      if (jar.get(accountCookie)) return failure(new Fault("NOT_FOUND"));
    }
    return handle(request, op, services, id, process.env, user ? {
      cookieName: accountCookie, bind: (nonce) => bindAccountToken(user.id, nonce),
    } : undefined);
  } catch (error) { return failure(error); }
}
