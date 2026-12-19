import "server-only";
import { handle } from "./api";
import type { Services } from "./ports";

// Wire approved M2, M3 and M4 adapters here. No test fallback.
const services: Services = {};
export function run(
  request: Request,
  op: Parameters<typeof handle>[1],
  id?: string,
) {
  return handle(request, op, services, id);
}
