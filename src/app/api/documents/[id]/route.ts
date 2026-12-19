import { run } from "@/server/platform/runtime";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return run(request, "read", (await context.params).id);
}
