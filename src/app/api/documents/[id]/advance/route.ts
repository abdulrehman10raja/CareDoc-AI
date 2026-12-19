import { run } from "@/server/platform/runtime";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return run(request, "advance", (await context.params).id);
}
