import { run } from "@/server/platform/runtime";

export async function POST(request: Request, { params }: RouteContext<"/api/documents/[id]/translate">) {
  return run(request, "translate", (await params).id);
}