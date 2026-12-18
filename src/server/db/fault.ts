import "server-only";

export const DB_FAULT_CODES = [
  "NOT_FOUND",
  "BUSY",
  "VERSION_CONFLICT",
  "RESET_REQUIRED",
  "NOT_READY",
  "RATE_LIMIT",
  "CONFIG_MISSING",
  "DB_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type DbFaultCode = (typeof DB_FAULT_CODES)[number];

export class DbFault extends Error {
  constructor(readonly code: DbFaultCode) {
    super(code);
    this.name = "DbFault";
  }
}

const VALID_CODES = new Set<string>(DB_FAULT_CODES);

function isConstraintOrValidationCode(code: string): boolean {
  return (
    code.startsWith("22") ||
    code.startsWith("23") ||
    code.startsWith("42") ||
    code.startsWith("PGRST1") ||
    code.startsWith("PGRST2")
  );
}

export function mapRpcError(err: unknown): DbFault {
  if (err instanceof DbFault) return err;

  if (err && typeof err === "object") {
    const record = err as { message?: unknown; code?: unknown };

    if (typeof record.message === "string" && record.message.startsWith("CAREDOC:")) {
      const code = record.message.slice("CAREDOC:".length).trim();
      if (VALID_CODES.has(code)) {
        return new DbFault(code as DbFaultCode);
      }
      return new DbFault("INTERNAL_ERROR");
    }

    if (typeof record.code === "string" && isConstraintOrValidationCode(record.code)) {
      return new DbFault("INTERNAL_ERROR");
    }
  }

  return new DbFault("DB_UNAVAILABLE");
}
