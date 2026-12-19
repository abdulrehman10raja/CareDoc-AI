import { run } from "@/server/platform/runtime";
export async function GET(request: Request) {
  return run(request, "health");
}
