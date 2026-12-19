import { run } from "@/server/platform/runtime";
export async function POST(request: Request) {
  return run(request, "upload");
}
