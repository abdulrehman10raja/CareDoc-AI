import "server-only";
import { createAgents } from "../ai";
import { createRepository, DbFault } from "../db";
import { buildEvidence, EvidenceProcessingError } from "../evidence";
import { detectSections, extractMedicationTable, extractPdfText, PdfExtractionError } from "../pdf";
import { retrieveEvidence } from "../retrieval";
import { handle } from "./api";
import { Fault } from "./core";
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

export function run(
  request: Request,
  op: Parameters<typeof handle>[1],
  id?: string,
) {
  return handle(request, op, services, id);
}
