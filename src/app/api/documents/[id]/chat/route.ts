import { run } from "@/server/platform/runtime";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return run(request, "chat", (await context.params).id);
}
